/**
 * 메일 확인 — 토큰 발급 · 발송 · 확인.
 *
 * ## 이 파일이 지키는 것
 *
 * 1. **확인은 로그인 조건이 아니다.** 미확인 계정도 전부 쓸 수 있다. 메일이 스팸함에
 *    들어갔거나 발송이 실패한 사람이 자기 계정에서 잠기면, 얻는 것보다 잃는 것이 크다
 *    (근거는 `0014` 주석).
 * 2. **발급은 이전 토큰을 죽인다.** 메일함에 쌓인 옛 링크가 계속 동작하면, 메일 계정이
 *    뚫렸을 때 몇 달 전 메일로도 확인이 통과한다. DB 의 부분 유니크 인덱스
 *    (`email_verifications_live_uq`)가 이걸 **구조로** 강제한다.
 * 3. **토큰 발급 당시의 주소로만 확인된다.** 확인 중에 이메일을 바꾸면 옛 주소로 간
 *    링크는 죽는다 — 안 그러면 A 로 메일을 받고 B 로 바꾼 뒤 A 링크를 눌러
 *    **B 의 주인이 아닌데 B 가 확인된다.**
 * 4. **실패 이유를 토큰 조회로 알려주지 않는다.** 없는 토큰은 404 하나로 답한다 —
 *    "그 토큰은 만료됐다" 는 답은 토큰이 존재했다는 정보를 준다.
 */
import { and, count, desc, eq, gt, isNull } from 'drizzle-orm';
import { db } from '@/db';
import { emailVerifications, users } from '@/db/schema';
import {
  hashToken,
  looksLikeToken,
  MAX_SENDS_PER_DAY,
  newToken,
  resendGate,
  SEND_WINDOW_MS,
  tokenState,
  VERIFY_TTL_MS,
} from '@/lib/email-token';
import { badRequest, conflict, gone, isUniqueViolation, notFound, tooMany } from '@/lib/errors';
import { env } from '@/server/env';
import { sendMail } from '@/server/mail/postmark';
import { verificationMail } from '@/server/mail/templates';

/** 확인 페이지 경로 — 메일 링크가 가리키는 곳 */
export const VERIFY_PATH = '/verify-email';

/* ───────────────────────────── 상태 조회 ───────────────────────────── */

export interface VerificationStatus {
  email: string | null;
  verified: boolean;
  /** 마지막 발송 시각 (없으면 null) */
  lastSentAt: Date | null;
  /** 지금 보낼 수 있는가 */
  canSend: boolean;
  /** 못 보내면 언제부터 되는가 (하루 한도는 특정할 수 없어 null) */
  retryAt: Date | null;
  /** 발송 수단 자체가 설정돼 있는가 */
  mailerEnabled: boolean;
}

/**
 * 내 확인 상태. 설정·배너가 "확인됨 / 미확인 · 다시 보내기" 를 그리는 데 쓴다.
 */
export async function verificationStatus(userId: string): Promise<VerificationStatus> {
  const [me] = await db
    .select({
      email: users.email,
      emailVerifiedAt: users.emailVerifiedAt,
      deletedAt: users.deletedAt,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (!me || me.deletedAt) throw notFound('계정을 찾을 수 없습니다');

  const history = await sendHistory(userId);
  const gate = resendGate(history);

  return {
    email: me.email,
    verified: me.emailVerifiedAt !== null,
    lastSentAt: history.sentAt,
    canSend: me.email !== null && me.emailVerifiedAt === null && gate.allowed,
    retryAt: gate.allowed ? null : gate.retryAt,
    mailerEnabled: env.postmarkToken !== null,
  };
}

/** 쿨다운·하루 한도 계산에 필요한 발송 이력 */
async function sendHistory(userId: string): Promise<{ sentAt: Date | null; sentInWindow: number }> {
  const since = new Date(Date.now() - SEND_WINDOW_MS);

  const [last] = await db
    .select({ createdAt: emailVerifications.createdAt })
    .from(emailVerifications)
    .where(eq(emailVerifications.userId, userId))
    .orderBy(desc(emailVerifications.createdAt))
    .limit(1);

  const [windowed] = await db
    .select({ n: count() })
    .from(emailVerifications)
    .where(
      and(eq(emailVerifications.userId, userId), gt(emailVerifications.createdAt, since)),
    );

  return { sentAt: last?.createdAt ?? null, sentInWindow: Number(windowed?.n ?? 0) };
}

/* ───────────────────────────── 발급 ───────────────────────────── */

export interface IssuedVerification {
  token: string;
  email: string;
  nickname: string;
  expiresAt: Date;
}

/**
 * 토큰을 발급한다. **이전에 살아있던 토큰은 모두 죽는다.**
 *
 * 한도 검사를 여기서 하는 이유: 라우트마다 따로 세면 한 곳을 빠뜨리는 순간
 * 그 경로로 무제한 발송이 된다. 발급이 한 군데라서 여기에 두면 전부 걸린다.
 *
 * 반환값에 **원본 토큰이 들어 있다** — 저장되지 않는 유일한 사본이다. 호출부는 이것을
 * 메일 본문에만 쓰고 로그·응답에 넣지 않는다.
 */
export async function issueVerification(userId: string): Promise<IssuedVerification> {
  const [me] = await db
    .select({
      email: users.email,
      emailVerifiedAt: users.emailVerifiedAt,
      nickname: users.nickname,
      deletedAt: users.deletedAt,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (!me || me.deletedAt) throw notFound('계정을 찾을 수 없습니다');
  if (!me.email) throw badRequest('먼저 이메일을 등록해 주세요');
  if (me.emailVerifiedAt) throw conflict('이미 확인된 이메일입니다');

  const gate = resendGate(await sendHistory(userId));
  if (!gate.allowed) {
    if (gate.reason === 'quota') {
      throw tooMany(
        `확인 메일은 하루 ${MAX_SENDS_PER_DAY}번까지 보낼 수 있습니다. 메일이 오지 않으면 스팸함을 확인해 주세요.`,
      );
    }
    const secs = Math.max(1, Math.ceil((gate.retryAt!.getTime() - Date.now()) / 1000));
    throw tooMany(`방금 보냈습니다. ${secs}초 후 다시 시도해 주세요.`, {
      retryAt: gate.retryAt,
    });
  }

  const token = newToken();
  const expiresAt = new Date(Date.now() + VERIFY_TTL_MS);

  try {
    await db.transaction(async (tx) => {
      // 살아있는 토큰을 먼저 죽인다 — 아래 INSERT 가 부분 유니크 인덱스에 걸리지 않도록
      await tx
        .update(emailVerifications)
        .set({ invalidatedAt: new Date() })
        .where(
          and(
            eq(emailVerifications.userId, userId),
            isNull(emailVerifications.consumedAt),
            isNull(emailVerifications.invalidatedAt),
          ),
        );

      await tx.insert(emailVerifications).values({
        userId,
        email: me.email!,
        tokenHash: hashToken(token),
        expiresAt,
      });
    });
  } catch (err) {
    /**
     * 동시에 두 번 눌렀다. `email_verifications_live_uq` 가 하나만 통과시킨다 —
     * **그게 맞는 결과다**(한 번만 보내야 한다). 사용자에게는 쿨다운과 같은 말을 한다.
     */
    if (isUniqueViolation(err)) throw tooMany('방금 보냈습니다. 잠시 후 다시 시도해 주세요.');
    throw err;
  }

  return { token, email: me.email, nickname: me.nickname, expiresAt };
}

/* ───────────────────────────── 발송 ───────────────────────────── */

export type SendOutcome =
  /** 메일이 발송됐다 */
  | { sent: true }
  /**
   * 토큰은 만들었지만 메일이 나가지 않았다.
   *
   * - `disabled` — 발송 수단이 설정되지 않았다 (로컬 개발)
   * - `undeliverable` — 보내면 확실히 반송되는 주소 (테스트용 예약 도메인)
   * - `rejected` — Postmark 가 거절했다 (비활성 수신자 등). 다시 눌러도 같다
   * - `network` — 일시적 실패. 다시 시도하면 될 수 있다
   */
  | { sent: false; reason: 'disabled' | 'undeliverable' | 'rejected' | 'network' };

/**
 * 토큰을 발급하고 확인 메일을 보낸다.
 *
 * **발송 실패로 던지지 않는다.** 가입 경로에서 호출되는데, 거기서 예외가 나면
 * 계정은 만들어졌는데 가입이 실패한 것으로 보인다 — 사용자는 다시 가입을 시도하고
 * 중복 오류를 만난다. 결과를 값으로 돌려주고 화면이 "다시 보내기" 를 제공한다.
 *
 * 토큰 발급 **자체의 실패**(한도 초과·이미 확인됨)는 던진다 — 그건 사용자가 알아야
 * 하는 상태이고, 호출부가 그 문구를 그대로 보여준다.
 */
export async function sendVerificationMail(userId: string): Promise<SendOutcome> {
  const issued = await issueVerification(userId);

  const url = `${env.appOrigin}${VERIFY_PATH}?token=${encodeURIComponent(issued.token)}`;
  const mail = verificationMail({ nickname: issued.nickname, url });

  const result = await sendMail({ ...mail, to: issued.email });
  if (result.ok) return { sent: true };

  /**
   * 발송에 실패한 토큰을 **지우지 않는다.** 지우면 "보내지 못했습니다" 를 본 사용자가
   * 바로 다시 누를 때 쿨다운 계산의 근거가 사라져 무제한 재시도가 된다. 살아 있는
   * 토큰은 다음 발급이 알아서 죽인다.
   */
  return { sent: false, reason: result.reason };
}

/* ───────────────────────────── 확인 ───────────────────────────── */

export interface ConsumeResult {
  userId: string;
  email: string;
}

/**
 * 토큰을 써서 이메일을 확인한다.
 *
 * **로그인을 요구하지 않는다.** 메일을 다른 기기(회사 PC·다른 브라우저)에서 열 수
 * 있고, 거기서 로그인을 요구하면 확인을 못 한다. 토큰 자체가 256비트 무작위라
 * 그것만으로 충분한 증명이다.
 *
 * 오류를 구분하는 기준:
 * - **404** — 그런 토큰이 없다 (주소가 잘렸거나 틀렸다) → 다시 확인
 * - **410** — 있었지만 죽었다 (사용됨·만료·밀려남) → 다시 받아라
 *
 * 404 와 410 을 합치지 않는 이유: 사용자가 할 일이 다르다. 반대로 410 안에서
 * 세부 이유는 전부 알려 준다 — 이미 끝난 것인지(할 일 없음) 다시 받아야 하는지가
 * 달라서다.
 */
export async function consumeVerification(rawToken: string): Promise<ConsumeResult> {
  // 모양부터 틀린 값으로 DB 를 치지 않는다 (그것만으로도 부하가 된다)
  if (!looksLikeToken(rawToken)) throw notFound('확인 링크가 올바르지 않습니다');

  const [row] = await db
    .select({
      id: emailVerifications.id,
      userId: emailVerifications.userId,
      email: emailVerifications.email,
      expiresAt: emailVerifications.expiresAt,
      consumedAt: emailVerifications.consumedAt,
      invalidatedAt: emailVerifications.invalidatedAt,
    })
    .from(emailVerifications)
    .where(eq(emailVerifications.tokenHash, hashToken(rawToken)))
    .limit(1);

  if (!row) throw notFound('확인 링크가 올바르지 않습니다');

  const state = tokenState(row);
  if (state === 'consumed') throw gone('이미 확인이 끝난 링크입니다. 더 하실 일은 없습니다.');
  if (state === 'invalidated') {
    throw gone('더 최근에 보낸 확인 메일이 있습니다. 가장 마지막 메일의 링크를 열어 주세요.');
  }
  if (state === 'expired') {
    throw gone('확인 링크가 만료되었습니다. 새로 보내 주세요.');
  }

  /**
   * 토큰을 만든 **그때의 주소**가 지금도 이 계정의 주소인가.
   *
   * 다르면 확인하지 않는다 — 옛 주소로 간 링크가 새 주소를 확인해 주면,
   * 주소를 A 로 적어 메일을 받고 B 로 바꾼 뒤 A 링크를 눌러 **B 의 주인이 아닌데
   * B 가 확인된 계정**이 된다. `setPassword` 가 이메일 변경 시 토큰을 무효화하지만,
   * 여기서 한 번 더 본다 (경로가 하나 더 생겨도 이 성질은 깨지지 않는다).
   */
  const [me] = await db
    .select({ email: users.email, deletedAt: users.deletedAt })
    .from(users)
    .where(eq(users.id, row.userId))
    .limit(1);

  if (!me || me.deletedAt) throw gone('계정을 찾을 수 없습니다');
  if (me.email !== row.email) {
    throw gone('그 사이 이메일이 변경되었습니다. 현재 주소로 확인 메일을 다시 받아 주세요.');
  }

  const now = new Date();
  await db.transaction(async (tx) => {
    /**
     * **사용 처리를 조건부로 한다** (`consumed_at IS NULL`). 같은 링크를 두 번
     * 동시에 열면(메일 앱 미리보기 + 사용자 클릭) 둘 다 여기 도달할 수 있다.
     * 영향 행이 0이면 다른 쪽이 먼저 썼다는 뜻이고, 그때도 결과는 같다(확인됨)
     * — 그래서 오류로 만들지 않는다.
     */
    await tx
      .update(emailVerifications)
      .set({ consumedAt: now })
      .where(and(eq(emailVerifications.id, row.id), isNull(emailVerifications.consumedAt)));

    /**
     * **이미 확인된 계정이면 덮어쓰지 않는다** (`email_verified_at IS NULL`).
     * 처음 확인한 시각을 남겨 두는 편이 기록으로 쓸모 있다.
     */
    await tx
      .update(users)
      .set({ emailVerifiedAt: now })
      .where(and(eq(users.id, row.userId), isNull(users.emailVerifiedAt)));
  });

  return { userId: row.userId, email: row.email };
}

/* ───────────────────────────── 무효화 ───────────────────────────── */

/**
 * 이 계정의 살아있는 토큰을 모두 죽인다.
 *
 * **이메일이 바뀔 때와 탈퇴할 때 반드시 호출한다.** 안 하면 옛 주소로 간 링크가
 * 살아 있어서, 그 주소를 쥔 사람이 **지금 주소를 확인된 것으로 만들 수 있다.**
 * (`consumeVerification` 이 주소를 한 번 더 비교해 막지만, 죽은 토큰을 남겨 두지
 * 않는 것이 먼저다)
 *
 * 트랜잭션 안에서 불러야 하는 경우가 있어 실행기를 받는다 — 이메일 변경과 토큰
 * 무효화가 **한 트랜잭션**이어야 한다. 따로 커밋되면 그 사이에 옛 링크가 통과한다.
 */
export async function invalidateVerifications(
  tx: { update: typeof db.update },
  userId: string,
): Promise<void> {
  await tx
    .update(emailVerifications)
    .set({ invalidatedAt: new Date() })
    .where(
      and(
        eq(emailVerifications.userId, userId),
        isNull(emailVerifications.consumedAt),
        isNull(emailVerifications.invalidatedAt),
      ),
    );
}
