import { jwtVerify, SignJWT } from 'jose';
import { cookies } from 'next/headers';
import { env } from './env';

const COOKIE = 'th_session';
const ISSUER = 'triphub';
const MAX_AGE_SEC = 60 * 60 * 24 * 30; // 30일
/** 만료 7일 이내면 접근 시 자동 재발급 (롤링 세션) */
const RENEW_WITHIN_SEC = 60 * 60 * 24 * 7;

export interface SessionPayload {
  /** users.id */
  sub: string;
  /** users.token_version — 값이 어긋나면 강제 로그아웃 */
  ver: number;
}

export async function signSession(payload: SessionPayload): Promise<string> {
  return new SignJWT({ ver: payload.ver })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(payload.sub)
    .setIssuer(ISSUER)
    .setIssuedAt()
    .setExpirationTime(`${MAX_AGE_SEC}s`)
    .sign(env.sessionSecret);
}

/**
 * `algorithms` 를 고정하는 이유 (보안 검토 G-05).
 *
 * **지금 이게 없어도 뚫리지는 않는다** — 비밀이 `Uint8Array` 라 jose 가 HMAC 계열만
 * 받아들이고 `alg: none` 은 거부한다. 즉 공격자는 여전히 비밀을 알아야 한다.
 * 그래도 적는 이유는 두 가지다:
 *
 *  1. **같은 저장소에서 `apple.ts` 는 고정한다**(`algorithms: ['RS256']`). 한쪽만 하는
 *     상태가 남아 있으면 다음 사람이 "여기는 안 해도 되는 자리" 로 읽는다.
 *  2. 비밀의 **형**이 바뀌는 날(예: 비대칭 키로 옮기거나 `KeyObject` 를 쓰는 날)
 *     jose 가 허용하는 알고리즘 집합이 넓어진다. 그때 이 줄이 없으면 알고리즘 혼동이
 *     조용히 열린다 — 변경하는 사람은 그 연결을 보지 못한다.
 *
 * HS512 로 서명한 토큰이 여기서 거절되는지는 테스트로 고정해 두었다.
 */
const ALGORITHMS = ['HS256'] as const;

export async function readSession(
  token: string,
): Promise<(SessionPayload & { expSec: number }) | null> {
  try {
    const { payload } = await jwtVerify(token, env.sessionSecret, {
      issuer: ISSUER,
      algorithms: [...ALGORITHMS],
    });
    if (!payload.sub || typeof payload.ver !== 'number' || !payload.exp) return null;
    return { sub: payload.sub, ver: payload.ver, expSec: payload.exp };
  } catch {
    return null;
  }
}

const cookieOptions = () =>
  ({
    httpOnly: true,
    sameSite: 'lax' as const,
    // 초대 링크를 카톡에서 열면 최초 진입이 top-level navigation 이므로 lax 로 충분하다.
    secure: env.isProd,
    path: '/',
    maxAge: MAX_AGE_SEC,
  }) satisfies Parameters<Awaited<ReturnType<typeof cookies>>['set']>[2];

export async function setSessionCookie(payload: SessionPayload): Promise<void> {
  const jar = await cookies();
  jar.set(COOKIE, await signSession(payload), cookieOptions());
}

/**
 * 갱신 시도. **서버 컴포넌트에서는 쿠키를 수정할 수 없다**
 * (Next: "Cookies can only be modified in a Server Action or Route Handler").
 * 렌더링 중에 갱신을 시도했다가 페이지 전체가 500 이 되면 안 되므로 조용히 넘긴다.
 *
 * 갱신은 Route Handler 경로에서 자연히 일어난다 — 앱을 쓰는 동안 클라이언트가
 * `/api/trips/[id]/changes` 를 5초마다 부르고, 그때 같은 코드가 실행된다.
 * 그래서 이 실패는 기능 손실이 아니라 "이번 렌더에서는 갱신을 건너뛴다"는 뜻이다.
 */
export async function trySetSessionCookie(payload: SessionPayload): Promise<void> {
  try {
    await setSessionCookie(payload);
  } catch {
    // 서버 컴포넌트 렌더링 중 — 무시
  }
}

export async function clearSessionCookie(): Promise<void> {
  const jar = await cookies();
  jar.set(COOKIE, '', { ...cookieOptions(), maxAge: 0 });
}

export async function getSessionCookie(): Promise<string | undefined> {
  return (await cookies()).get(COOKIE)?.value;
}

/** 만료가 가까우면 쿠키를 조용히 갱신한다. */
export function needsRenewal(expSec: number): boolean {
  return expSec - Math.floor(Date.now() / 1000) < RENEW_WITHIN_SEC;
}

/* ── OAuth state / returnTo (짧은 수명의 임시 쿠키) ── */

const STATE_COOKIE = 'th_oauth_state';
const RETURN_COOKIE = 'th_return_to';
/**
 * iOS 앱에서 시작한 로그인이면 PKCE challenge 가 여기 있다 (`app-handoff.ts`).
 * 이 쿠키는 **시스템 인증 창(사파리 쪽 저장소)** 에 심어지고 콜백도 같은 창에서 읽는다.
 */
const APP_CHALLENGE_COOKIE = 'th_app_challenge';

export async function setOAuthState(
  state: string,
  returnTo?: string,
  appChallenge?: string,
): Promise<void> {
  const jar = await cookies();
  const base = {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: env.isProd,
    path: '/',
    maxAge: 600, // 10분
  };
  jar.set(STATE_COOKIE, state, base);
  if (returnTo) jar.set(RETURN_COOKIE, returnTo, base);
  // 없을 때도 지운다 — 앱에서 시작했다가 그만둔 뒤 사파리에서 로그인하면 남은 값이 섞인다
  if (appChallenge) jar.set(APP_CHALLENGE_COOKIE, appChallenge, base);
  else jar.set(APP_CHALLENGE_COOKIE, '', { path: '/', maxAge: 0 });
}

export async function takeOAuthState(): Promise<{
  state?: string;
  returnTo?: string;
  appChallenge?: string;
}> {
  const jar = await cookies();
  const state = jar.get(STATE_COOKIE)?.value;
  const returnTo = jar.get(RETURN_COOKIE)?.value;
  const appChallenge = jar.get(APP_CHALLENGE_COOKIE)?.value || undefined;
  // 한 번 쓰면 즉시 폐기한다 (재사용 공격 차단)
  jar.set(STATE_COOKIE, '', { path: '/', maxAge: 0 });
  jar.set(RETURN_COOKIE, '', { path: '/', maxAge: 0 });
  jar.set(APP_CHALLENGE_COOKIE, '', { path: '/', maxAge: 0 });
  return { state, returnTo, appChallenge };
}

/* ── Sign in with Apple nonce (`server/apple.ts`) ── */

const APPLE_NONCE_COOKIE = 'th_apple_nonce';

/** 원본 nonce 는 이 기기의 httpOnly 쿠키에만 둔다. 애플 창이 떠 있는 동안만 필요하다 */
export async function setAppleNonce(nonce: string): Promise<void> {
  (await cookies()).set(APPLE_NONCE_COOKIE, nonce, {
    httpOnly: true,
    sameSite: 'strict',
    secure: env.isProd,
    path: '/api/auth/apple',
    maxAge: 600,
  });
}

/** 한 번 쓰면 지운다 — 같은 신원 토큰을 다시 보내도 통과하지 못한다 */
export async function takeAppleNonce(): Promise<string | undefined> {
  const jar = await cookies();
  const nonce = jar.get(APPLE_NONCE_COOKIE)?.value || undefined;
  jar.set(APPLE_NONCE_COOKIE, '', { path: '/api/auth/apple', maxAge: 0 });
  return nonce;
}
