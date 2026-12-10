/**
 * 이메일·비밀번호 자격증명.
 *
 * 카카오 로그인만 있던 시절에는 이 파일이 필요 없었다 — 신원 확인을 카카오가 했다.
 * 직접 받기 시작하면 우리가 책임져야 하는 것이 생긴다. 이 파일이 그 경계다.
 *
 * ## 이 파일이 지키는 것
 *
 * 1. **계정 존재를 알려주지 않는다.** 로그인 실패도, 가입 중복도 같은 모양으로 답한다
 *    (호출부가 그렇게 쓰도록 오류 문구를 맞춰 뒀다).
 * 2. **응답 시간으로도 알려주지 않는다.** 이메일이 없을 때도 더미 해시로 scrypt 를
 *    돌린다 — 건너뛰면 "없는 계정" 쪽이 눈에 띄게 빨라져 그게 신호가 된다.
 * 3. **비밀번호를 바꾸면 다른 기기가 끊긴다.** `token_version` 을 올린다.
 * 4. **탈퇴 계정은 비밀번호로도 들어올 수 없다.** 조회에서 `deleted_at` 을 보고,
 *    탈퇴 처리가 `password_hash` 를 비운다(`account.ts`) — 두 겹으로 막는다.
 */
import { and, eq, isNull } from 'drizzle-orm';
import { sql as raw } from 'drizzle-orm';
import { db } from '@/db';
import { users } from '@/db/schema';
import { assertUsablePassword, normalizeEmail } from '@/lib/account-policy';
import { badRequest, conflict, isUniqueViolation, notFound } from '@/lib/errors';
import { hashPassword, needsRehash, verifyPassword } from '@/lib/password-hash';
import { invalidateVerifications } from './email-verification';
import { invalidateResets } from './password-reset';

/**
 * 이메일이 없을 때 비교에 쓰는 더미 해시.
 *
 * **모듈 로드 시점에 한 번 만든다.** 요청마다 만들면 그 생성 비용이 "없는 계정" 경로에만
 * 붙어서 오히려 시간 차이가 생긴다. 값 자체는 아무도 모르는 무작위라 맞을 수 없다.
 *
 * `await` 를 쓰지 않는 이유: 모듈 최상위 await 는 이 모듈을 import 하는 모든 요청 경로를
 * 지연시킨다. 프라미스를 들고 있다가 첫 비교 때 기다린다.
 */
const dummyHash = hashPassword(
  // 길이만 실제 비밀번호 범위에 맞춘 무작위 문자열
  Array.from({ length: 24 }, () => Math.random().toString(36).slice(2, 3)).join(''),
);

export interface SignupInput {
  email: string;
  password: string;
  nickname: string;
}

/**
 * 이메일 가입.
 *
 * **중복을 "이미 있는 이메일입니다" 로 알려주지 않는다.** 그러면 이 앱에 누가 가입했는지
 * 확인하는 도구가 된다(계정 열거). 같은 이메일이 오면 가입 자체는 실패시키되 문구는
 * 어느 쪽인지 알 수 없게 둔다 — 호출부(`/api/auth/signup`)가 그 문구를 만든다.
 *
 * 경쟁 조건은 **부분 유니크 인덱스**가 막는다(`users_email_active_uq`). 사전 조회로
 * 걸러도 두 요청이 동시에 통과할 수 있어서, 거기서 나는 23505 를 잡아 같은 오류로 바꾼다.
 */
export async function signupWithEmail(
  input: SignupInput,
): Promise<{ id: string; tokenVersion: number }> {
  const email = normalizeEmail(input.email);
  const nickname = input.nickname.trim();
  if (!nickname) throw badRequest('이름을 입력해 주세요');
  assertUsablePassword(input.password, email);

  const passwordHash = await hashPassword(input.password);
  const now = new Date();

  try {
    const [row] = await db
      .insert(users)
      .values({
        email,
        passwordHash,
        passwordUpdatedAt: now,
        // 가입 화면에서 약관·개인정보처리방침에 동의해야 여기까지 온다
        termsAgreedAt: now,
        nickname,
        lastSeenAt: now,
      })
      .returning({ id: users.id, tokenVersion: users.tokenVersion });

    if (!row) throw new Error('계정 생성 실패');
    return row;
  } catch (err) {
    // Drizzle 이 드라이버 오류를 감싸므로 `err.code` 만 보면 안 된다 (`isUniqueViolation` 주석)
    if (isUniqueViolation(err)) throw conflict('가입할 수 없는 이메일입니다');
    throw err;
  }
}

/**
 * 이메일 로그인.
 *
 * 실패 이유를 **구분해서 돌려주지 않는다.** `null` 하나다 — 호출부가 "이메일 또는
 * 비밀번호가 올바르지 않습니다" 로 답한다. 구분해 주면 이메일을 먼저 맞추고
 * 비밀번호만 공격할 수 있다.
 */
export async function verifyEmailLogin(
  emailInput: string,
  password: string,
): Promise<{ id: string; tokenVersion: number } | null> {
  const email = normalizeEmail(emailInput);

  const [row] = await db
    .select({
      id: users.id,
      tokenVersion: users.tokenVersion,
      passwordHash: users.passwordHash,
    })
    .from(users)
    .where(and(eq(users.email, email), isNull(users.deletedAt)))
    .limit(1);

  /**
   * **해시 비교를 건너뛰지 않는다.** 계정이 없거나 비밀번호가 없는 계정(카카오 전용)이어도
   * 더미 해시로 scrypt 를 돌린다. 건너뛰면 그 경로가 100ms 쯤 빨라지고, 그 차이로
   * "이 이메일은 가입돼 있다" 를 알 수 있다.
   */
  const stored = row?.passwordHash ?? (await dummyHash);
  const ok = await verifyPassword(password, stored);

  if (!row || !row.passwordHash || !ok) return null;

  /**
   * **약한 파라미터로 저장된 해시를 지금 기준으로 다시 저장한다** (보안 검토 R10).
   *
   * scrypt 의 `N` 을 2^15 → 2^16 으로 올렸는데, 이미 저장된 해시는 옛 비용 그대로다.
   * 원문을 모르니 일괄 변환은 불가능하지만 **지금 이 순간에는 원문이 손에 있다** —
   * 쓰는 계정부터 한 명씩 옮긴다.
   *
   * `token_version` 은 올리지 않는다. 비밀번호가 바뀐 게 아니라 **저장 방식만** 바뀐 것이고,
   * 올리면 로그인했다는 이유로 다른 기기가 전부 끊긴다.
   *
   * 실패해도 로그인은 성공이다. 재해시는 부가 작업이고, 여기서 던지면 비밀번호가 맞는데도
   * 로그인이 실패한다 — 그게 훨씬 나쁘다. 다음 로그인에 다시 시도된다.
   */
  const fields: { lastSeenAt: Date; passwordHash?: string } = { lastSeenAt: new Date() };
  if (needsRehash(row.passwordHash)) {
    try {
      fields.passwordHash = await hashPassword(password);
    } catch {
      // 무시 — 다음 로그인에 다시 시도한다
    }
  }

  await db.update(users).set(fields).where(eq(users.id, row.id));
  return { id: row.id, tokenVersion: row.tokenVersion };
}

/**
 * 비밀번호 설정 / 변경.
 *
 * - 카카오로만 쓰던 사람이 **비밀번호를 추가**하는 경우: 이메일을 함께 받는다
 *   (이메일이 곧 아이디다 — DB CHECK `users_password_needs_email_chk`).
 * - 이미 비밀번호가 있는 사람이 **바꾸는** 경우: **현재 비밀번호를 확인한다.**
 *   확인 없이 바꾸게 하면 세션을 탈취한 사람이 비밀번호를 갈아 계정을 가져간다.
 *
 * 성공하면 `token_version` 을 올려 **다른 기기의 세션을 끊는다.** 비밀번호를 바꾸는
 * 이유 중 하나가 "누가 내 계정에 들어왔다" 이고, 그때 다른 기기가 살아 있으면 의미가 없다.
 * (호출한 기기는 새 쿠키를 받으므로 그대로 쓸 수 있다)
 */
export async function setPassword(
  userId: string,
  input: { email?: string; password: string; currentPassword?: string },
): Promise<{ tokenVersion: number; emailChanged: boolean }> {
  const [me] = await db
    .select({
      email: users.email,
      passwordHash: users.passwordHash,
      emailVerifiedAt: users.emailVerifiedAt,
      deletedAt: users.deletedAt,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (!me || me.deletedAt) throw notFound('계정을 찾을 수 없습니다');

  if (me.passwordHash) {
    const current = input.currentPassword ?? '';
    // 현재 비밀번호가 비어 있어도 비교는 한다 (시간 차이를 만들지 않는다)
    const ok = await verifyPassword(current, me.passwordHash);
    if (!ok) throw badRequest('현재 비밀번호가 올바르지 않습니다');
  }

  const email = input.email ? normalizeEmail(input.email) : me.email;
  if (!email) throw badRequest('비밀번호를 쓰려면 이메일이 필요합니다');
  assertUsablePassword(input.password, email);

  const passwordHash = await hashPassword(input.password);

  /**
   * **이메일이 바뀌면 확인 상태를 되돌린다** (0014).
   *
   * 안 되돌리면 "A 를 확인했다" 는 기록이 **B 에 그대로 붙는다** — 확인한 적 없는
   * 주소가 확인된 것으로 보이고, 나중에 비밀번호 재설정이 그 기록을 믿는다.
   *
   * 옛 주소로 간 확인 링크도 함께 죽인다. 안 죽이면 A 를 쥔 사람이 그 링크로
   * **B 를 확인된 상태로 만들 수 있다.** 두 작업은 **한 트랜잭션**이어야 한다 —
   * 따로 커밋되면 그 틈에 옛 링크가 통과한다.
   */
  const emailChanged = email !== me.email;

  try {
    const row = await db.transaction(async (tx) => {
      const [updated] = await tx
        .update(users)
        .set({
          email,
          passwordHash,
          passwordUpdatedAt: new Date(),
          ...(emailChanged ? { emailVerifiedAt: null } : {}),
          // 다른 기기 세션 무효화 — 이 값이 세션 토큰의 `ver` 와 비교된다
          tokenVersion: raw`${users.tokenVersion} + 1`,
        })
        .where(eq(users.id, userId))
        .returning({ tokenVersion: users.tokenVersion });

      if (!updated) throw notFound('계정을 찾을 수 없습니다');
      if (emailChanged) await invalidateVerifications(tx, userId);
      /**
       * **살아있는 재설정 링크를 죽인다** (0015). 비밀번호를 여기서 바꿨는데 옛
       * 재설정 링크가 남아 있으면 이런 일이 생긴다: 공격자가 재설정을 요청해 둔다 →
       * 주인이 눈치채고 설정에서 비밀번호를 바꾼다 → **공격자의 링크가 아직
       * 살아 있어서** 그걸로 다시 바꿔 계정을 가져간다. 주인의 조치를 무력화하는
       * 경로라서, 이메일이 바뀌었는지와 무관하게 **항상** 지운다.
       */
      await invalidateResets(tx, userId);
      return updated;
    });

    /**
     * `emailChanged` 를 돌려주는 이유: 주소가 새로 생겼거나 바뀌었으면 **확인 메일을
     * 보내야 한다.** 그 발송을 여기서 하지 않는 것은 이 함수가 트랜잭션을 막 닫았고,
     * 메일 발송(네트워크 왕복)을 저장소 함수 안에 두면 DB 작업과 외부 호출의 경계가
     * 흐려지기 때문이다. 호출부(`api/me/password`)가 보낸다.
     */
    return { ...row, emailChanged };
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict('사용할 수 없는 이메일입니다');
    throw err;
  }
}

export interface LoginMethods {
  /** 카카오 연결이 있는가 */
  kakao: boolean;
  /** Sign in with Apple 연결이 있는가 (0020) */
  apple: boolean;
  /** 네이버 · 구글 연결이 있는가 (0024) */
  naver: boolean;
  google: boolean;
  /** 비밀번호가 설정돼 있는가 */
  password: boolean;
  email: string | null;
  /** 그 주소가 **확인된** 주소인가 (0014). 미확인이면 화면이 확인을 재촉한다. */
  emailVerified: boolean;
  passwordUpdatedAt: Date | null;
}

/**
 * 내 로그인 수단. 설정 화면이 **무엇이 연결돼 있는지** 보여주는 데 쓴다.
 *
 * 왜 보여주는가: 비밀번호를 잊었을 때 복구 경로가 카카오 연결뿐이다. 그 사실을
 * "지금 내 계정이 어떤 상태인지" 와 함께 보여주지 않으면 알 수가 없다.
 */
export async function loginMethods(userId: string): Promise<LoginMethods> {
  const [row] = await db
    .select({
      kakaoId: users.kakaoId,
      appleSub: users.appleSub,
      naverSub: users.naverSub,
      googleSub: users.googleSub,
      email: users.email,
      emailVerifiedAt: users.emailVerifiedAt,
      passwordHash: users.passwordHash,
      passwordUpdatedAt: users.passwordUpdatedAt,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (!row) throw notFound('계정을 찾을 수 없습니다');

  return {
    kakao: row.kakaoId !== null,
    apple: row.appleSub !== null,
    naver: row.naverSub !== null,
    google: row.googleSub !== null,
    password: row.passwordHash !== null,
    email: row.email,
    emailVerified: row.emailVerifiedAt !== null,
    passwordUpdatedAt: row.passwordUpdatedAt,
  };
}
