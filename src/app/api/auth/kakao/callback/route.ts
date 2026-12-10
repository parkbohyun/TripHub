import { safeEqual } from '@/lib/ids';
import { APP_CALLBACK, signHandoff } from '@/server/app-handoff';
import { env } from '@/server/env';
import { exchangeCodeForToken, fetchProfile } from '@/server/kakao';
import { finishKakaoLogin } from '@/server/kakao-login';
import { takeOAuthState } from '@/server/session';

export const dynamic = 'force-dynamic';

/**
 * 카카오 콜백. 실패해도 사용자에게는 로그인 화면으로 돌려보내고
 * 원인은 서버 로그에만 남긴다 (오류 코드가 URL에 남으면 카톡 공유 시 노출된다).
 *
 * **iOS 앱에서 시작한 로그인**(state 쿠키에 PKCE challenge 가 있다)이면 여기서 로그인을
 * 끝내지 않는다. 이 요청은 시스템 인증 창에서 왔고 그 창의 쿠키는 앱 웹뷰와 다르다 —
 * 일회용 코드를 앱 스킴으로 돌려주고, 앱이 웹뷰에서 `app-complete` 로 바꾼다.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get('code');
  const stateParam = url.searchParams.get('state');
  const kakaoError = url.searchParams.get('error');

  const { state: stateCookie, returnTo, appChallenge } = await takeOAuthState();

  const fail = (reason: string, detail?: unknown) => {
    console.error('[kakao-callback]', reason, detail ?? '');
    // 앱이면 인증 창을 닫고 앱 웹뷰에서 로그인 화면을 띄우게 한다 (창 안에 로그인 화면이 뜨면 갇힌다)
    const target = appChallenge
      ? `${APP_CALLBACK}?error=${encodeURIComponent(reason)}`
      : `${env.appOrigin}/login?e=${encodeURIComponent(reason)}`;
    return Response.redirect(target, 302);
  };

  if (kakaoError) return fail('denied', kakaoError);
  if (!code) return fail('no_code');
  if (!stateParam || !stateCookie || !safeEqual(stateParam, stateCookie)) {
    return fail('bad_state');
  }

  try {
    const accessToken = await exchangeCodeForToken(code);
    const profile = await fetchProfile(accessToken);

    if (appChallenge) {
      const handoff = await signHandoff(
        {
          // 코드의 `sub` 는 문자열이다 (`app-handoff.ts` 의 `HandoffIdentity` 주석) —
          // 카카오 회원번호는 여기서 문자열로, `app-complete` 에서 숫자로 돌아간다
          identity: {
            provider: 'kakao',
            sub: String(profile.kakaoId),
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

    return await finishKakaoLogin(profile, returnTo);
  } catch (err) {
    return fail('exchange_failed', err instanceof Error ? err.message : err);
  }
}
