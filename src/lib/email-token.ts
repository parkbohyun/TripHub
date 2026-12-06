/**
 * 메일 확인 토큰 — 만들기 · 해시 · 상태 판정.
 *
 * DB 접근이 없는 순수 부분만 여기 둔다. 테스트가 가능해지고(DB 없이), 토큰 규칙이
 * 한 파일에 모여 "유효기간이 어디서 정해지는가" 를 찾아다니지 않아도 된다.
 *
 * ## 토큰 설계
 *
 * **32바이트 무작위(256비트).** 이 값 하나만으로 "이 주소의 주인이다" 를 인정하므로
 * 추측 가능성이 0에 가까워야 한다. 짧은 6자리 코드를 쓰지 않는 이유: 메일 링크는
 * 복사·붙여넣기가 아니라 클릭으로 쓰므로 길어도 불편하지 않고, 짧으면 전수 대입이
 * 현실적인 공격이 된다.
 *
 * **DB 에는 SHA-256 해시만 저장한다.** DB 가 유출되거나 로그에 쿼리가 찍혀도 그걸로
 * 링크를 만들 수 없다. 비밀번호처럼 scrypt 같은 느린 해시를 쓰지 않는 이유는
 * **원본이 이미 256비트 무작위**라서다 — 사전 공격의 대상이 아니고, 느린 해시는
 * 확인 요청마다 비용만 더한다. (비밀번호는 사람이 만들어서 반대다)
 *
 * **한 번만 쓰이고, 새로 보내면 이전 것이 죽는다.** 메일함에 남은 옛 링크가 계속
 * 동작하면, 메일 계정이 뚫렸을 때 몇 달 전 메일로도 확인이 통과한다.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** 토큰 바이트 수 — base64url 로 43자가 된다 */
export const TOKEN_BYTES = 32;

/**
 * 유효기간 24시간.
 *
 * 하루로 잡은 이유: 메일을 저녁에 받아 다음 아침에 여는 사람을 막지 않을 만큼 길고,
 * 메일함에 묻힌 링크가 몇 달 뒤에 되살아나지 않을 만큼 짧다. 만료되면 화면에서
 * **바로 다시 보낼 수 있으므로**(`/verify-email`) 짧은 쪽의 비용이 거의 없다.
 */
export const VERIFY_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * 재발송 간격 60초.
 *
 * "안 왔다" 며 버튼을 연타하는 것이 정상 행동이다. 그걸 그대로 보내면 같은 메일이
 * 다섯 통 가고(스팸 신고로 이어진다) 발송 평판이 깎인다. 막되, **왜 못 누르는지와
 * 언제 다시 되는지**를 화면에 적는다.
 */
export const RESEND_COOLDOWN_MS = 60 * 1000;

/** 24시간 동안 한 계정에 보낼 수 있는 확인 메일 수 */
export const MAX_SENDS_PER_DAY = 5;
export const SEND_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * 비밀번호 재설정 링크의 유효기간 — **1시간.** 확인 메일(24시간)보다 짧다.
 *
 * 둘의 힘이 다르다: 확인 링크는 "이 주소가 내 것" 을 말할 뿐이지만, 재설정 링크는
 * **계정 자체를 넘긴다.** 메일함이 열려 있는 시간, 전달된 메일이 돌아다니는 시간,
 * 공용 PC 에 로그인된 메일 계정 — 노출 창을 짧게 두는 것이 그대로 이득이다.
 *
 * 1시간으로 잡은 이유: 비밀번호를 잊은 사람은 **지금 들어가려는 중**이라 메일을 바로
 * 연다. 24시간이 필요한 상황이 떠오르지 않고, 만료되면 화면에서 바로 다시 받을 수 있다.
 */
export const RESET_TTL_MS = 60 * 60 * 1000;

/** 새 토큰. 메일 링크에 들어가는 **원본**이고, 이 값은 저장하지 않는다. */
export function newToken(): string {
  return randomBytes(TOKEN_BYTES).toString('base64url');
}

/** DB 에 저장·조회할 형태 (소문자 16진수 64자) */
export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** 저장된 해시의 모양 — DB CHECK 와 같은 조건을 코드에서도 쓴다 */
export function isTokenHash(value: string): boolean {
  return /^[0-9a-f]{64}$/.test(value);
}

/**
 * 토큰 문자열이 **모양부터 틀렸는가.** DB 를 치기 전에 걸러낸다 —
 * 길이가 맞지 않는 값으로 조회를 반복하는 것만으로도 부하가 된다.
 */
export function looksLikeToken(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{32,64}$/.test(value);
}

/**
 * 해시 두 개를 **길이에 무관하게 상수 시간으로** 비교한다.
 *
 * 조회를 인덱스로 하므로 실제 비교는 Postgres 가 하고 이 함수는 쓰이지 않을 수도 있다.
 * 코드에서 직접 비교해야 하는 자리가 생겼을 때 `===` 를 쓰지 않도록 남겨 둔다.
 */
export function hashEquals(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

export interface TokenRow {
  expiresAt: Date;
  consumedAt: Date | null;
  invalidatedAt: Date | null;
}

export type TokenState =
  /** 지금 쓸 수 있다 */
  | 'live'
  /** 이미 확인에 사용됐다 */
  | 'consumed'
  /** 더 새 메일을 보내서, 또는 이메일이 바뀌어서 죽었다 */
  | 'invalidated'
  /** 유효기간이 지났다 */
  | 'expired';

/**
 * 토큰의 현재 상태. **순서가 의미를 만든다** — 사용됨 → 무효화 → 만료 순으로 본다.
 *
 * 왜 이 순서인가: 세 조건이 동시에 참일 수 있고(쓴 뒤 하루가 지나면 사용됨+만료),
 * 그때 사용자에게 설명해야 하는 것은 **가장 먼저 일어난 일**이다. "만료됐습니다" 보다
 * "이미 확인이 끝났습니다" 가 맞는 안내다 — 후자는 아무것도 더 할 필요가 없다는 뜻이다.
 */
export function tokenState(row: TokenRow, now: Date = new Date()): TokenState {
  if (row.consumedAt) return 'consumed';
  if (row.invalidatedAt) return 'invalidated';
  if (row.expiresAt.getTime() <= now.getTime()) return 'expired';
  return 'live';
}

/**
 * 지금 다시 보낼 수 있는가. 못 보내면 **언제부터 되는지**를 함께 돌려준다.
 *
 * 한도를 인자로 받는 이유: 확인 메일과 재설정 메일이 **같은 규칙을 쓰지만 같은 상수를
 * 쓸 이유는 없다.** 기본값은 확인 메일 기준이라 기존 호출부는 그대로 동작한다.
 */
export function resendGate(
  last: { sentAt: Date | null; sentInWindow: number },
  now: Date = new Date(),
  limits: { cooldownMs: number; maxInWindow: number } = {
    cooldownMs: RESEND_COOLDOWN_MS,
    maxInWindow: MAX_SENDS_PER_DAY,
  },
): { allowed: true } | { allowed: false; retryAt: Date | null; reason: 'cooldown' | 'quota' } {
  if (last.sentInWindow >= limits.maxInWindow) {
    // 하루 한도는 "언제" 를 말해주기 어렵다 (창이 미끄러진다) — null 로 두고 화면이 하루로 안내한다
    return { allowed: false, retryAt: null, reason: 'quota' };
  }
  if (last.sentAt) {
    const next = last.sentAt.getTime() + limits.cooldownMs;
    if (next > now.getTime()) {
      return { allowed: false, retryAt: new Date(next), reason: 'cooldown' };
    }
  }
  return { allowed: true };
}

/** 만료 시각을 한국어로. 메일 본문에 "언제까지" 를 적는다. */
export function expiryLabel(hours = VERIFY_TTL_MS / 3600000): string {
  return `${hours}시간`;
}
