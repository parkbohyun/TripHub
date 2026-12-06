/**
 * 비밀번호 재설정.
 *
 * ## 이 파일이 지키는 것
 *
 * 1. **계정 존재를 알려주지 않는다.** 요청 결과는 언제나 같다 — 가입된 주소인지,
 *    비밀번호가 있는지, 확인된 주소인지에 따라 응답이 달라지면 이 기능이
 *    **"이 서비스에 누가 가입했는지" 확인하는 도구**가 된다.
 * 2. **응답 시간으로도 알려주지 않는다.** 메일 발송을 기다리지 않는다 — 기다리면
 *    "보낸 경우" 만 Postmark 왕복(수백 ms)이 붙어서 그 차이가 곧 신호가 된다.
 *    DB 작업만 하고 돌려준다.
 * 3. **확인된 주소에만 보낸다** (`email_verified_at`). 근거는 `0015` 주석 —
 *    미확인 주소로 보내면 재설정이 "그 주소를 쥔 사람에게 계정을 주는 기능" 이 된다.
 * 4. **새 비밀번호를 정하면 모든 기기에서 로그아웃된다** (`token_version` 증가).
 *    재설정을 하는 이유 중 하나가 "누가 내 계정에 들어왔다" 이고, 그때 다른 기기
 *    세션이 살아 있으면 의미가 없다.
 * 5. **살아있는 토큰은 계정당 하나.** 새로 요청하면 이전 링크가 죽는다
 *    (DB 부분 유니크 인덱스가 강제한다).
 */
import { and, count, desc, eq, gt, isNull, sql as raw } from 'drizzle-orm';
import { db } from '@/db';
import { passwordResets, users } from '@/db/schema';
import {
  hashToken,
  looksLikeToken,
  MAX_SENDS_PER_DAY,
  newToken,
  RESEND_COOLDOWN_MS,
  resendGate,
  RESET_TTL_MS,
  SEND_WINDOW_MS,
  tokenState,
} from '@/lib/email-token';
import { assertUsablePassword, normalizeEmail } from '@/lib/account-policy';
import { gone, notFound, safeErrorLog } from '@/lib/errors';
import { hashPassword } from '@/lib/password-hash';
import { env } from '@/server/env';
import { sendMail } from '@/server/mail/postmark';
import { passwordResetMail } from '@/server/mail/templates';

/** 재설정 페이지 경로 — 메일 링크가 가리키는 곳 */
export const RESET_PATH = '/reset-password';

/** 한 계정이 24시간에 요청할 수 있는 재설정 메일 수 (확인 메일과 같은 값) */
const RESET_LIMITS = { cooldownMs: RESEND_COOLDOWN_MS, maxInWindow: MAX_SENDS_PER_DAY };

/* ───────────────────────────── 요청 ───────────────────────────── */

/**
 * 재설정 메일을 요청한다.
 *
 * **아무것도 돌려주지 않고, 아무 조건에서도 던지지 않는다.** 호출부는 결과를 모르는
 * 채로 항상 같은 응답을 내려야 한다 (그게 이 함수의 요점이다).
 *
 * 보내지 않는 경우 — 모두 조용히 끝낸다:
 * - 그런 주소의 활성 계정이 없다
 * - 비밀번호가 없는 계정이다 (카카오 전용 — 재설정할 비밀번호가 없다)
 * - **주소가 확인되지 않았다** (`0015` 주석)
 * - 쿨다운(60초) 또는 하루 한도(5회)에 걸렸다
 *
 * 마지막 항목을 조용히 넘기는 이유: 429 를 돌려주면 **그 주소에 계정이 있다는 뜻**이
 * 된다 (없는 주소는 한도에 걸릴 일이 없으므로). 속도 제한 자체는 라우트의
 * IP 단위 가드가 담당한다.
 */
export async function requestPasswordReset(input: {
  email: string;
  ip?: string | null;
}): Promise<void> {
  const email = normalizeEmail(input.email);

  const [me] = await db
    .select({
      id: users.id,
      nickname: users.nickname,
      passwordHash: users.passwordHash,
      emailVerifiedAt: users.emailVerifiedAt,
    })
    .from(users)
    .where(and(eq(users.email, email), isNull(users.deletedAt)))
    .limit(1);

  if (!me || !me.passwordHash || !me.emailVerifiedAt) return;

  const since = new Date(Date.now() - SEND_WINDOW_MS);
  const [last] = await db
    .select({ createdAt: passwordResets.createdAt })
    .from(passwordResets)
    .where(eq(passwordResets.userId, me.id))
    .orderBy(desc(passwordResets.createdAt))
    .limit(1);
  const [windowed] = await db
    .select({ n: count() })
    .from(passwordResets)
    .where(and(eq(passwordResets.userId, me.id), gt(passwordResets.createdAt, since)));

  const gate = resendGate(
    { sentAt: last?.createdAt ?? null, sentInWindow: Number(windowed?.n ?? 0) },
    new Date(),
    RESET_LIMITS,
  );
  if (!gate.allowed) return;

  const token = newToken();

  try {
    await db.transaction(async (tx) => {
      // 살아있는 토큰을 먼저 죽인다 — 메일함에 재설정 링크가 여러 개 살아 있으면 안 된다
      await tx
        .update(passwordResets)
        .set({ invalidatedAt: new Date() })
        .where(
          and(
            eq(passwordResets.userId, me.id),
            isNull(passwordResets.consumedAt),
            isNull(passwordResets.invalidatedAt),
          ),
        );

      await tx.insert(passwordResets).values({
        userId: me.id,
        email,
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + RESET_TTL_MS),
        requestedIp: input.ip ?? null,
      });
    });
  } catch (err) {
    // 동시에 두 번 눌렀다 — 하나만 통과하는 것이 맞는 결과다. 조용히 끝낸다.
    console.error('[reset] 토큰 발급 실패', safeErrorLog(err));
    return;
  }

  const url = `${env.appOrigin}${RESET_PATH}?token=${encodeURIComponent(token)}`;
  const mail = passwordResetMail({ nickname: me.nickname, url });

  /**
   * **기다리지 않는다.** 기다리면 "보낸 경우" 에만 Postmark 왕복이 붙어서
   * 응답 시간이 계정 존재를 알려준다. 실패는 로그에만 남긴다 — 사용자에게
   * 알려줄 수도 없고(계정 존재를 숨겨야 하므로), 다시 누르면 재발송된다.
   */
  void sendMail({ ...mail, to: email })
    .then((result) => {
      if (!result.ok) console.error('[reset] 발송 실패', { reason: result.reason });
    })
    .catch((err) => console.error('[reset] 발송 오류', safeErrorLog(err)));
}

/* ───────────────────────────── 확인 (상태만) ───────────────────────────── */

/**
 * 토큰이 지금 쓸 수 있는 것인지만 본다. **아무것도 바꾸지 않는다.**
 *
 * 재설정 화면이 열릴 때 쓴다 — 죽은 링크라면 비밀번호를 **입력하기 전에** 알려야
 * 한다. 다 치고 나서 "만료됐습니다" 를 보는 것은 두 번 일하게 만드는 것이다.
 *
 * 주소를 돌려주지 않는다. 토큰만으로 그 계정의 이메일을 알려주면, 유출된 링크 하나가
 * 주소까지 알려주는 셈이 된다 — 화면에 주소를 적을 이유도 없다.
 */
export async function checkResetToken(rawToken: string): Promise<{ valid: boolean }> {
  if (!looksLikeToken(rawToken)) return { valid: false };

  const [row] = await db
    .select({
      expiresAt: passwordResets.expiresAt,
      consumedAt: passwordResets.consumedAt,
      invalidatedAt: passwordResets.invalidatedAt,
    })
    .from(passwordResets)
    .where(eq(passwordResets.tokenHash, hashToken(rawToken)))
    .limit(1);

  return { valid: row !== undefined && tokenState(row) === 'live' };
}

/* ───────────────────────────── 재설정 ───────────────────────────── */

/**
 * 토큰으로 새 비밀번호를 정한다.
 *
 * 성공하면 **모든 기기에서 로그아웃된다** (`token_version` 증가). 호출부는 새
 * 세션을 심지 않는다 — 새 비밀번호로 다시 로그인하게 한다. "모든 기기가 끊겼다" 는
 * 사실과 "이 기기는 그대로" 가 동시에 참이면 사용자가 상태를 오해한다.
 *
 * 오류 구분은 메일 확인과 같다: **404** 그런 토큰 없음(주소가 잘렸다),
 * **410** 있었지만 죽었다(다시 받아야 한다).
 */
export async function consumePasswordReset(
  rawToken: string,
  newPassword: string,
): Promise<{ email: string }> {
  if (!looksLikeToken(rawToken)) throw notFound('재설정 링크가 올바르지 않습니다');

  const [row] = await db
    .select({
      id: passwordResets.id,
      userId: passwordResets.userId,
      email: passwordResets.email,
      expiresAt: passwordResets.expiresAt,
      consumedAt: passwordResets.consumedAt,
      invalidatedAt: passwordResets.invalidatedAt,
    })
    .from(passwordResets)
    .where(eq(passwordResets.tokenHash, hashToken(rawToken)))
    .limit(1);

  if (!row) throw notFound('재설정 링크가 올바르지 않습니다');

  const state = tokenState(row);
  if (state === 'consumed') {
    throw gone('이 링크로는 이미 비밀번호를 바꿨습니다. 새 비밀번호로 로그인해 주세요.');
  }
  if (state === 'invalidated') {
    throw gone('더 최근에 요청한 재설정 메일이 있습니다. 가장 마지막 메일의 링크를 열어 주세요.');
  }
  if (state === 'expired') {
    throw gone('재설정 링크가 만료되었습니다. 다시 요청해 주세요.');
  }

  /**
   * 토큰을 만든 **그때의 주소**가 지금도 이 계정의 주소인가. 다르면 거부한다 —
   * 안 그러면 A 로 링크를 받고 주소를 B 로 바꾼 뒤 A 링크로 비밀번호를 바꿀 수 있다.
   * (`setPassword` 가 주소 변경 시 토큰을 무효화하지만 여기서 한 번 더 본다)
   */
  const [me] = await db
    .select({ email: users.email, deletedAt: users.deletedAt })
    .from(users)
    .where(eq(users.id, row.userId))
    .limit(1);

  if (!me || me.deletedAt) throw gone('계정을 찾을 수 없습니다');
  if (me.email !== row.email) {
    throw gone('그 사이 이메일이 변경되었습니다. 현재 주소로 다시 요청해 주세요.');
  }

  // 길이·사전 단어 검사는 **여기서 다시 한다** — 클라이언트 판정을 믿지 않는다
  assertUsablePassword(newPassword, row.email);
  const passwordHash = await hashPassword(newPassword);
  const now = new Date();

  await db.transaction(async (tx) => {
    /**
     * **조건부로 사용 처리한다** (`consumed_at IS NULL`). 같은 링크를 두 번 눌러
     * 두 요청이 동시에 여기 오면, 영향 행이 0인 쪽은 비밀번호를 **덮어쓰지 않고**
     * 끝나야 한다 — 두 요청의 비밀번호가 다를 수 있다(두 탭에서 각자 입력).
     */
    const used = await tx
      .update(passwordResets)
      .set({ consumedAt: now })
      .where(and(eq(passwordResets.id, row.id), isNull(passwordResets.consumedAt)))
      .returning({ id: passwordResets.id });

    if (used.length === 0) {
      throw gone('이 링크로는 이미 비밀번호를 바꿨습니다. 새 비밀번호로 로그인해 주세요.');
    }

    await tx
      .update(users)
      .set({
        passwordHash,
        passwordUpdatedAt: now,
        // 모든 기기 로그아웃 — 이 값이 세션 토큰의 `ver` 와 비교된다
        tokenVersion: raw`${users.tokenVersion} + 1`,
      })
      .where(eq(users.id, row.userId));
  });

  return { email: row.email };
}

/* ───────────────────────────── 무효화 ───────────────────────────── */

/**
 * 이 계정의 살아있는 재설정 토큰을 모두 죽인다.
 *
 * **비밀번호가 다른 경로로 바뀔 때 반드시 호출한다** (설정에서 변경 · 탈퇴).
 * 안 하면 이런 일이 생긴다: 공격자가 재설정을 요청해 둔다 → 주인이 눈치채고
 * 설정에서 비밀번호를 바꾼다 → **공격자의 링크가 아직 살아 있어서** 그걸로 다시
 * 비밀번호를 바꿔 계정을 가져간다. 주인이 할 수 있는 조치를 무력화하는 경로다.
 */
export async function invalidateResets(
  tx: { update: typeof db.update },
  userId: string,
): Promise<void> {
  await tx
    .update(passwordResets)
    .set({ invalidatedAt: new Date() })
    .where(
      and(
        eq(passwordResets.userId, userId),
        isNull(passwordResets.consumedAt),
        isNull(passwordResets.invalidatedAt),
      ),
    );
}
