import { createHash } from 'node:crypto';
import { jwtVerify, SignJWT } from 'jose';
import { nonce, safeEqual } from '@/lib/ids';
import type { KakaoProfile } from './kakao';

/**
 * iOS 앱의 카카오 로그인 — **시스템 인증 창에서 앱 웹뷰로 로그인을 넘기는 일회용 코드.**
 *
 * ## 왜 필요한가 (`docs/appstore-release.md` 3-3)
 *
 * 앱은 App-Bound Domains 를 켠다(웹뷰에서 서비스 워커를 살리려면 필요하다). 그러면 웹뷰가
 * `kauth.kakao.com` 으로 나갈 수 없어서, 카카오 로그인은 `ASWebAuthenticationSession`
 * (사파리와 쿠키를 공유하는 시스템 인증 창)에서 돈다. 그런데 **그 창의 쿠키 저장소는 앱 웹뷰와
 * 다르다** — 콜백에서 세션 쿠키를 심어도 앱에는 로그인이 안 된다.
 *
 * 그래서 콜백은 쿠키 대신 **이 코드를** `kr.dhub.triphub://auth?code=…` 로 앱에 돌려주고,
 * 앱이 웹뷰로 `/api/auth/kakao/app-complete` 를 열어 코드를 세션 쿠키로 바꾼다.
 *
 * ## 안전장치
 *
 * - **PKCE(S256)**: 앱이 만든 verifier 의 해시(challenge)를 시작 때 넘기고, 교환 때 verifier
 *   원문을 내야 한다. 코드만 가로채서는 쓸 수 없다.
 * - **2분 만료 · 1회 사용**: 재사용은 프로세스 메모리로 막는다. NAS 단일 프로세스라 충분하고,
 *   재시작으로 기록이 지워져도 PKCE 와 만료가 남는다.
 * - 코드에는 **카카오 프로필만** 싣는다(서명만 하고 암호화하지 않는다). 계정 생성·연결은 교환
 *   시점에 **앱 웹뷰의 쿠키로** 판단해야 하기 때문이다 — 이미 로그인한 사람이 설정에서
 *   "카카오 연결" 을 누른 경우, 시스템 인증 창에는 그 로그인이 없다.
 */

const AUDIENCE = 'triphub:app-handoff';
const ISSUER = 'triphub';
const TTL_SEC = 120;

/** 앱의 커스텀 스킴 — `ios/App/App/KakaoAuthPlugin.swift` 의 `callbackScheme` 과 같아야 한다 */
export const APP_CALLBACK = 'kr.dhub.triphub://auth';

/** RFC 7636: verifier 는 43~128자, challenge 는 SHA-256 의 base64url(43자) */
const CHALLENGE_RE = /^[A-Za-z0-9_-]{43}$/;
const VERIFIER_RE = /^[A-Za-z0-9._~-]{43,128}$/;

export function isValidChallenge(value: string | null | undefined): value is string {
  return typeof value === 'string' && CHALLENGE_RE.test(value);
}

export function challengeOf(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}

export interface HandoffPayload {
  profile: KakaoProfile;
  returnTo?: string;
}

export async function signHandoff(
  payload: HandoffPayload & { challenge: string },
  secret: Uint8Array,
): Promise<string> {
  return new SignJWT({
    kid: payload.profile.kakaoId,
    nn: payload.profile.nickname,
    av: payload.profile.avatarUrl,
    rt: payload.returnTo ?? null,
    ch: payload.challenge,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setJti(nonce())
    .setIssuedAt()
    .setExpirationTime(`${TTL_SEC}s`)
    .sign(secret);
}

/** 이미 쓴 코드의 jti → 만료 시각(ms). 만료된 항목은 검사할 때 치운다 */
const used = new Map<string, number>();

function sweep(now: number): void {
  for (const [jti, exp] of used) if (exp <= now) used.delete(jti);
}

/**
 * 코드를 검증하고 **소비한다.** 실패 사유는 로그용이다 — 이용자에게는 구분해 보여주지 않는다.
 */
export async function redeemHandoff(
  code: string,
  verifier: string,
  secret: Uint8Array,
): Promise<{ ok: true; value: HandoffPayload } | { ok: false; reason: string }> {
  if (!VERIFIER_RE.test(verifier)) return { ok: false, reason: 'bad_verifier' };

  let claims: Record<string, unknown>;
  try {
    ({ payload: claims } = await jwtVerify(code, secret, { issuer: ISSUER, audience: AUDIENCE }));
  } catch {
    return { ok: false, reason: 'bad_code' };
  }

  const { jti, exp, kid, nn, av, rt, ch } = claims;
  if (typeof jti !== 'string' || typeof exp !== 'number' || typeof ch !== 'string') {
    return { ok: false, reason: 'bad_code' };
  }
  if (!safeEqual(challengeOf(verifier), ch)) return { ok: false, reason: 'pkce_mismatch' };

  const now = Date.now();
  sweep(now);
  if (used.has(jti)) return { ok: false, reason: 'replayed' };
  used.set(jti, exp * 1000);

  if (typeof kid !== 'number' || typeof nn !== 'string') return { ok: false, reason: 'bad_code' };
  return {
    ok: true,
    value: {
      profile: { kakaoId: kid, nickname: nn, avatarUrl: typeof av === 'string' ? av : null },
      returnTo: typeof rt === 'string' ? rt : undefined,
    },
  };
}
