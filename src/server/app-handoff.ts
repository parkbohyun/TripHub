import { createHash } from 'node:crypto';
import { jwtVerify, SignJWT } from 'jose';
import { nonce, safeEqual } from '@/lib/ids';
import { isOAuthProviderId } from './oauth';

/**
 * iOS 앱의 소셜 로그인 — **시스템 인증 창에서 앱 웹뷰로 로그인을 넘기는 일회용 코드.**
 *
 * ## 왜 필요한가 (`docs/appstore-release.md` 3-3)
 *
 * 앱은 App-Bound Domains 를 켠다(웹뷰에서 서비스 워커를 살리려면 필요하다). 그러면 웹뷰가
 * `kauth.kakao.com`·`nid.naver.com`·`accounts.google.com` 으로 나갈 수 없어서, 소셜 로그인은
 * `ASWebAuthenticationSession` (사파리와 쿠키를 공유하는 시스템 인증 창)에서 돈다. 그런데
 * **그 창의 쿠키 저장소는 앱 웹뷰와 다르다** — 콜백에서 세션 쿠키를 심어도 앱에는 로그인이 안 된다.
 *
 * 그래서 콜백은 쿠키 대신 **이 코드를** `kr.dhub.triphub://auth?code=…` 로 앱에 돌려주고,
 * 앱이 웹뷰로 `/api/auth/<프로바이더>/app-complete` 를 열어 코드를 세션 쿠키로 바꾼다.
 *
 * 구글이 이 방식을 요구하기도 한다 — 구글은 **임베디드 웹뷰의 인가 요청을 거절한다**
 * (`disallowed_useragent`). `ASWebAuthenticationSession` 은 시스템 브라우저라 허용된다.
 *
 * ## 안전장치
 *
 * - **PKCE(S256)**: 앱이 만든 verifier 의 해시(challenge)를 시작 때 넘기고, 교환 때 verifier
 *   원문을 내야 한다. 코드만 가로채서는 쓸 수 없다.
 * - **2분 만료 · 1회 사용**: 재사용은 프로세스 메모리로 막는다. NAS 단일 프로세스라 충분하고,
 *   재시작으로 기록이 지워져도 PKCE 와 만료가 남는다.
 * - 코드에는 **프로필만** 싣는다(서명만 하고 암호화하지 않는다). 계정 생성·연결은 교환
 *   시점에 **앱 웹뷰의 쿠키로** 판단해야 하기 때문이다 — 이미 로그인한 사람이 설정에서
 *   "카카오 연결" 을 누른 경우, 시스템 인증 창에는 그 로그인이 없다.
 * - **프로바이더를 코드에 적어 서명한다**(`pv`). 교환하는 라우트가 자기 프로바이더인지
 *   확인하므로, 네이버 코드를 구글 교환구에 넣어 쓰는 일이 생길 수 없다.
 */

const AUDIENCE = 'triphub:app-handoff';
const ISSUER = 'triphub';
const TTL_SEC = 120;

/** 앱의 커스텀 스킴 — `ios/App/App/SocialAuthPlugin.swift` 의 `callbackScheme` 과 같아야 한다 */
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

/** 카카오(`0001`~)·네이버·구글(`0024`). 애플은 이 경로를 쓰지 않는다 — 네이티브 SDK 로 받는다 */
export type HandoffProvider = 'kakao' | 'naver' | 'google';

function isHandoffProvider(value: unknown): value is HandoffProvider {
  return typeof value === 'string' && (value === 'kakao' || isOAuthProviderId(value));
}

/**
 * 코드에 실리는 신원.
 *
 * **`sub` 는 문자열이다** — 카카오 회원번호만 정수지만(`users.kakao_id` 는 bigint),
 * 네이버는 영숫자 해시이고 구글은 21자리 숫자 문자열이다. 세 벌의 코드 형식을 두는 대신
 * 여기서는 문자열로 통일하고, **카카오 쪽 경계에서만** 숫자로 되돌린다
 * (`kakao/callback` 과 `kakao/app-complete`). 카카오 회원번호는 2^53 을 넘지 않아
 * 문자열 왕복으로 값이 바뀌지 않는다.
 */
export interface HandoffIdentity {
  provider: HandoffProvider;
  sub: string;
  nickname: string;
  avatarUrl: string | null;
}

export interface HandoffPayload {
  identity: HandoffIdentity;
  returnTo?: string;
}

/**
 * **이 페이로드에 `sub`(`setSubject`)와 `ver` 를 더하지 말 것** (보안 검토 G-05).
 *
 * 이 코드는 세션 쿠키와 **같은 비밀·같은 `issuer`** 로 서명된다. 지금 둘을 가르는 것은
 * 사실상 클레임 이름 하나다 — 핸드오프는 사용자 식별에 `sub` 가 아니라 `sb` 를 쓰고,
 * `readSession` 은 `sub` 와 숫자 `ver` 를 **요구한다.** 그래서 핸드오프 코드를 세션 쿠키
 * 자리에 넣으면 `null` 이 된다.
 *
 * 즉 **"`sub` 대신 `sb` 를 쓴다" 는 사실 하나가 세션 위조를 막고 있다.** 누군가 여기에
 * `.setSubject(...)` 와 `ver` 를 더하는 날 — 예를 들어 "코드에 세션 정보를 싣자" 고
 * 결정하는 날 — **핸드오프 코드가 그대로 세션 쿠키가 된다.**
 *
 * 설계로 가르는 방법은 세션에 `audience`(`triphub:session`)를 주는 것인데, 기존 쿠키가
 * 전부 검증에 떨어져 **전원이 한 번 로그아웃된다.** 배포 시점을 고르는 문제라 별도
 * 작업으로 둔다 (`docs/security-review-2026-12-15.md` G-05 의 1번). 그때까지는 이
 * 주석과, 두 토큰이 서로의 자리에서 거절되는지 보는 테스트가 그 자리를 지킨다.
 */
export async function signHandoff(
  payload: HandoffPayload & { challenge: string },
  secret: Uint8Array,
): Promise<string> {
  return new SignJWT({
    pv: payload.identity.provider,
    sb: payload.identity.sub,
    nn: payload.identity.nickname,
    av: payload.identity.avatarUrl,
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
 *
 * `expect` 를 주면 **그 프로바이더의 코드가 아니면 거절한다.** 교환 라우트는 자기
 * 프로바이더를 알고 있으므로 늘 넘긴다 (`wrong_provider`).
 */
export async function redeemHandoff(
  code: string,
  verifier: string,
  secret: Uint8Array,
  expect?: HandoffProvider,
): Promise<{ ok: true; value: HandoffPayload } | { ok: false; reason: string }> {
  if (!VERIFIER_RE.test(verifier)) return { ok: false, reason: 'bad_verifier' };

  let claims: Record<string, unknown>;
  try {
    // `algorithms` 고정의 근거는 `session.ts` 의 ALGORITHMS 주석에 한 번만 적어 둔다
    ({ payload: claims } = await jwtVerify(code, secret, {
      issuer: ISSUER,
      audience: AUDIENCE,
      algorithms: ['HS256'],
    }));
  } catch {
    return { ok: false, reason: 'bad_code' };
  }

  const { jti, exp, pv, sb, nn, av, rt, ch } = claims;
  if (typeof jti !== 'string' || typeof exp !== 'number' || typeof ch !== 'string') {
    return { ok: false, reason: 'bad_code' };
  }
  if (!safeEqual(challengeOf(verifier), ch)) return { ok: false, reason: 'pkce_mismatch' };

  const now = Date.now();
  sweep(now);
  if (used.has(jti)) return { ok: false, reason: 'replayed' };
  used.set(jti, exp * 1000);

  if (!isHandoffProvider(pv) || typeof sb !== 'string' || typeof nn !== 'string') {
    return { ok: false, reason: 'bad_code' };
  }
  if (expect && pv !== expect) return { ok: false, reason: 'wrong_provider' };

  return {
    ok: true,
    value: {
      identity: {
        provider: pv,
        sub: sb,
        nickname: nn,
        avatarUrl: typeof av === 'string' ? av : null,
      },
      returnTo: typeof rt === 'string' ? rt : undefined,
    },
  };
}
