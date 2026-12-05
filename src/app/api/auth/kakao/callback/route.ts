import { safeEqual } from '@/lib/ids';
import { env } from '@/server/env';
import { exchangeCodeForToken, fetchProfile } from '@/server/kakao';
import { upsertUserByKakao } from '@/server/repo/members';
import { setSessionCookie, takeOAuthState } from '@/server/session';

export const dynamic = 'force-dynamic';

/**
 * 카카오 콜백. 실패해도 사용자에게는 로그인 화면으로 돌려보내고
 * 원인은 서버 로그에만 남긴다 (오류 코드가 URL에 남으면 카톡 공유 시 노출된다).
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get('code');
  const stateParam = url.searchParams.get('state');
  const kakaoError = url.searchParams.get('error');

  const { state: stateCookie, returnTo } = await takeOAuthState();

  const fail = (reason: string, detail?: unknown) => {
    console.error('[kakao-callback]', reason, detail ?? '');
    return Response.redirect(`${env.appOrigin}/login?e=${encodeURIComponent(reason)}`, 302);
  };

  if (kakaoError) return fail('denied', kakaoError);
  if (!code) return fail('no_code');
  if (!stateParam || !stateCookie || !safeEqual(stateParam, stateCookie)) {
    return fail('bad_state');
  }

  try {
    const accessToken = await exchangeCodeForToken(code);
    const profile = await fetchProfile(accessToken);
    const user = await upsertUserByKakao(profile);

    await setSessionCookie({ sub: user.id, ver: user.tokenVersion });

    const dest = returnTo && /^\/(?!\/)/.test(returnTo) ? returnTo : '/';
    return Response.redirect(`${env.appOrigin}${dest}`, 302);
  } catch (err) {
    return fail('exchange_failed', err instanceof Error ? err.message : err);
  }
}
