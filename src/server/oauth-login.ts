import { nonce, safeEqual } from '@/lib/ids';
import { rejectCrossOriginNavigation } from '@/lib/origin-guard';
import { APP_CALLBACK, isValidChallenge, redeemHandoff, signHandoff } from './app-handoff';
import { getCurrentUser } from './auth';
import { env } from './env';
/** `safeReturnTo` 는 프로바이더와 무관하다 — 카카오가 먼저 필요해서 그 파일에 있다 */
import { safeReturnTo } from './kakao-login';
import {
  authorizeUrl,
  exchangeCodeForToken,
  fetchProfile,
  isConfigured,
  type OAuthProfile,
  type OAuthProviderId,
} from './oauth';
import { linkOAuthToUser } from './repo/link-oauth';
import { upsertUserByOAuth } from './repo/members';
import { setOAuthState, setSessionCookie, takeOAuthState } from './session';

/**
 * 네이버 · 구글 로그인의 **세 라우트 본체** (0024).
 *
 * 라우트 파일(`api/auth/naver/*`, `api/auth/google/*`)은 여기 함수를 부르는 세 줄이다.
 * 프로바이더마다 복사하지 않는 이유: "이미 로그인했으면 새 계정 대신 연결" 같은 규칙이
 * 한쪽에만 고쳐지면 네이버와 구글이 다르게 동작한다 (`kakao-login.ts` 와 같은 판단).
 *
 * ## state 쿠키를 카카오와 함께 쓴다
 *
 * `th_oauth_state` 하나를 세 프로바이더가 돌려 쓴다. 프로바이더 이름을 쿠키에 따로 적지
 * 않은 이유: **섞여도 로그인되지 않는다.** 네이버 코드를 구글 교환구에 넣으면 구글 토큰
 * 엔드포인트가 거절한다(`invalid_grant`). 쿠키를 하나 더 두면 "다른 탭에서 다른
 * 프로바이더를 눌렀다" 는 드문 경우의 **오류 문구만** 조금 또렷해지는데, 그 대가로
 * 카카오가 쓰는 공용 코드(`session.ts`)를 건드려야 한다.
 */

/** 설정되지 않은 프로바이더의 주소는 **존재하지 않는다** (`env.ts` 주석) */
const notConfigured = () => new Response(null, { status: 404 });

/** 로그인 화면으로 돌려보낼 때 어느 프로바이더였는지 함께 알린다 (문구에 이름을 넣는다) */
const loginError = (provider: OAuthProviderId, reason: string) =>
  Response.redirect(
    `${env.appOrigin}/login?e=${encodeURIComponent(reason)}&p=${provider}`,
    302,
  );

/**
 * 인가 화면으로 보낸다.
 * `?next=` 로 로그인 후 돌아갈 경로를 받는다 (초대 링크 → 로그인 → 초대 수락 복귀).
 *
 * `?app=ios&challenge=…` 는 iOS 앱이 이 주소를 시스템 인증 창으로 열 때 붙인다
 * (`ios/App/App/SocialAuthPlugin.swift`). 웹에서는 붙지 않는다.
 */
export async function startOAuth(provider: OAuthProviderId, req: Request): Promise<Response> {
  if (!isConfigured(provider)) return notConfigured();

  const url = new URL(req.url);
  const returnTo = safeReturnTo(url.searchParams.get('next'));

  const challenge = url.searchParams.get('challenge');
  const appChallenge =
    url.searchParams.get('app') === 'ios' && isValidChallenge(challenge) ? challenge : undefined;

  const state = nonce();
  await setOAuthState(state, returnTo, appChallenge);

  return Response.redirect(authorizeUrl(provider, state), 302);
}

/**
 * 콜백. 실패해도 사용자에게는 로그인 화면으로 돌려보내고 원인은 서버 로그에만 남긴다
 * (오류 코드가 URL 에 남으면 공유할 때 노출된다).
 *
 * **iOS 앱에서 시작한 로그인**(state 쿠키에 PKCE challenge 가 있다)이면 여기서 로그인을
 * 끝내지 않는다. 이 요청은 시스템 인증 창에서 왔고 그 창의 쿠키는 앱 웹뷰와 다르다 —
 * 일회용 코드를 앱 스킴으로 돌려주고, 앱이 웹뷰에서 `app-complete` 로 바꾼다.
 */
export async function oauthCallback(
  provider: OAuthProviderId,
  req: Request,
): Promise<Response> {
  if (!isConfigured(provider)) return notConfigured();

  const url = new URL(req.url);
  const code = url.searchParams.get('code');
  const stateParam = url.searchParams.get('state');
  const providerError = url.searchParams.get('error');

  const { state: stateCookie, returnTo, appChallenge } = await takeOAuthState();

  const fail = (reason: string, detail?: unknown) => {
    console.error(`[${provider}-callback]`, reason, detail ?? '');
    // 앱이면 인증 창을 닫고 앱 웹뷰에서 로그인 화면을 띄우게 한다 (창 안에 로그인 화면이 뜨면 갇힌다)
    if (appChallenge) {
      return Response.redirect(`${APP_CALLBACK}?error=${encodeURIComponent(reason)}`, 302);
    }
    return loginError(provider, reason);
  };

  if (providerError) return fail('denied', providerError);
  if (!code) return fail('no_code');
  if (!stateParam || !stateCookie || !safeEqual(stateParam, stateCookie)) {
    return fail('bad_state');
  }

  try {
    const accessToken = await exchangeCodeForToken(provider, code);
    const profile = await fetchProfile(provider, accessToken);

    if (appChallenge) {
      const handoff = await signHandoff(
        {
          identity: {
            provider,
            sub: profile.sub,
            nickname: profile.nickname,
            avatarUrl: profile.avatarUrl,
          },
          returnTo,
          challenge: appChallenge,
        },
        env.sessionSecret,
      );
      return Response.redirect(`${APP_CALLBACK}?code=${encodeURIComponent(handoff)}`, 302);
    }

    return await finishOAuthLogin(profile, returnTo);
  } catch (err) {
    return fail('exchange_failed', err instanceof Error ? err.message : err);
  }
}

/**
 * iOS 앱의 마지막 단계 — **앱 웹뷰가 연다.**
 *
 * 시스템 인증 창이 `kr.dhub.triphub://auth?code=…` 로 돌려준 일회용 코드와, 앱만 아는
 * PKCE verifier 를 받아 **앱 웹뷰의 쿠키 저장소에** 세션을 심는다 (`app-handoff.ts`).
 *
 * `GET` 이지만 **상태를 바꾼다** — 세션을 심고, 이미 로그인한 사람이면 계정을 연결한다.
 * 그래서 교차 출처 검사를 직접 부른다 (아래 주석).
 */
export async function completeOAuthInApp(
  provider: OAuthProviderId,
  req: Request,
): Promise<Response> {
  if (!isConfigured(provider)) return notConfigured();

  /**
   * **남의 사이트가 보낸 이동이면 여기서 끊는다** (보안 검토 G-01).
   *
   * 이게 없으면: 공격자가 `start?app=ios&challenge=…` 로 **자기 소셜 계정의** 코드를
   * 받아 두고(커스텀 스킴이라 브라우저는 못 열지만 `Location` 헤더에 그대로 보인다),
   * 로그인한 피해자에게 그 주소를 열게 한다. `finishOAuthLogin` 이 피해자의 세션 쿠키를
   * 읽고 **공격자의 소셜 계정을 피해자 계정에 연결한다.** 그 뒤 공격자는 "구글로
   * 계속하기" 로 피해자 계정에 들어간다.
   *
   * PKCE 는 이걸 못 막는다 — 공격자가 코드를 가로채는 게 아니라 **자기 코드를 자기가
   * 발급받으므로** verifier 를 쥐고 있다. `SameSite=Lax` 도 못 막는다 — Lax 는 top-level
   * `GET` 이동에 쿠키를 보낸다(그게 Lax 의 정의이고, 초대 링크 때문에 고른 값이다).
   *
   * 웹 콜백(`oauthCallback`)에는 같은 구멍이 없다. 거기는 `state` 쿠키와 대조하는데
   * 그 값은 피해자 브라우저에만 있어 공격자가 맞출 수 없다. 즉 이 라우트는
   * **state 를 PKCE 로 바꾸면서 교차 출처 방어까지 같이 내려놓은 자리**다.
   *
   * **코드를 소비하기 전에** 검사한다 — 막힌 요청이 1회용 코드를 태워버리면,
   * 막는 동작 자체가 정상 로그인을 방해하는 수단이 된다.
   */
  const blocked = rejectCrossOriginNavigation(req);
  if (blocked) {
    console.warn(`[${provider}-app-complete]`, 'cross_origin_blocked');
    return blocked;
  }

  const url = new URL(req.url);
  const code = url.searchParams.get('code') ?? '';
  const verifier = url.searchParams.get('verifier') ?? '';

  // 네 번째 인자가 **이 라우트의 프로바이더**다 — 다른 프로바이더의 코드는 거절된다
  const result = await redeemHandoff(code, verifier, env.sessionSecret, provider);
  if (!result.ok) {
    console.error(`[${provider}-app-complete]`, result.reason);
    return loginError(provider, result.reason);
  }

  const { identity, returnTo } = result.value;

  try {
    return await finishOAuthLogin(
      {
        provider,
        sub: identity.sub,
        nickname: identity.nickname,
        avatarUrl: identity.avatarUrl,
      },
      returnTo,
    );
  } catch (err) {
    console.error(
      `[${provider}-app-complete]`,
      'finish_failed',
      err instanceof Error ? err.message : err,
    );
    return loginError(provider, 'exchange_failed');
  }
}

/**
 * 프로필을 받은 뒤의 마무리 — **웹 콜백과 iOS 앱 교환이 함께 쓴다.**
 *
 * 반드시 **세션 쿠키가 있는 쪽에서** 불러야 한다. 앱에서는 시스템 인증 창이 아니라
 * 앱 웹뷰가 연 `app-complete` 에서 부른다 (`app-handoff.ts` 주석).
 */
async function finishOAuthLogin(
  profile: OAuthProfile,
  returnTo: string | undefined,
): Promise<Response> {
  /**
   * **이미 로그인한 상태면 새 계정을 만들지 않고 연결한다** (`kakao-login.ts` 와 같은 규칙).
   *
   * 여기서 늘 새 계정을 만들면, 설정에서 "구글 연결" 을 누른 사람이 그 순간 지금 쓰던
   * 여행과 분리된 빈 계정으로 갈아타게 된다.
   *
   * 계정을 **합치지는 않는다.** 그 계정이 다른 TripHub 계정에 있으면 안내만 하고 아무것도
   * 바꾸지 않는다 (`link-oauth.ts` 주석 — 남의 정산 근거를 건드리는 일이다).
   */
  const current = await getCurrentUser();
  if (current) {
    const result = await linkOAuthToUser(current.id, profile.provider, profile.sub);
    const dest = safeReturnTo(returnTo) ?? '/settings';
    const sep = dest.includes('?') ? '&' : '?';
    return Response.redirect(
      `${env.appOrigin}${dest}${sep}${profile.provider}=${result.kind}`,
      302,
    );
  }

  const user = await upsertUserByOAuth({
    provider: profile.provider,
    sub: profile.sub,
    nickname: profile.nickname,
    avatarUrl: profile.avatarUrl,
  });
  await setSessionCookie({ sub: user.id, ver: user.tokenVersion });

  return Response.redirect(`${env.appOrigin}${safeReturnTo(returnTo) ?? '/'}`, 302);
}
