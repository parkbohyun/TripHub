import { safeEqual } from '@/lib/ids';
import { env } from '@/server/env';
import { getCurrentUser } from '@/server/auth';
import { linkKakaoToUser } from '@/server/repo/link-kakao';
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

    /**
     * **이미 로그인한 상태면 새 계정을 만들지 않고 연결한다.**
     *
     * 이메일·비밀번호로 가입한 사람에게는 비밀번호 재설정이 없다 (확인 메일은
     * 보내지만 재설정은 아직 없다 — `0014`). 그래서 카카오 연결이 유일한 복구
     * 경로인데, 여기서 늘 새 계정을
     * 만들면 그 경로를 만들 수가 없다 — 카카오를 누르는 순간 지금 쓰던 여행과
     * 분리된 빈 계정으로 갈아타게 된다.
     *
     * 계정을 **합치지는 않는다.** 그 카카오가 다른 계정에 있으면 안내만 하고 아무것도
     * 바꾸지 않는다 (`link-kakao.ts` 주석 — 남의 정산 근거를 건드리는 일이다).
     */
    const current = await getCurrentUser();
    if (current) {
      const result = await linkKakaoToUser(current.id, profile.kakaoId);
      const dest = returnTo && /^\/(?!\/)/.test(returnTo) ? returnTo : '/settings';
      const sep = dest.includes('?') ? '&' : '?';
      return Response.redirect(`${env.appOrigin}${dest}${sep}kakao=${result.kind}`, 302);
    }

    const user = await upsertUserByKakao(profile);
    await setSessionCookie({ sub: user.id, ver: user.tokenVersion });

    const dest = returnTo && /^\/(?!\/)/.test(returnTo) ? returnTo : '/';
    return Response.redirect(`${env.appOrigin}${dest}`, 302);
  } catch (err) {
    return fail('exchange_failed', err instanceof Error ? err.message : err);
  }
}
