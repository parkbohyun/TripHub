import { redeemHandoff } from '@/server/app-handoff';
import { env } from '@/server/env';
import { finishKakaoLogin } from '@/server/kakao-login';

export const dynamic = 'force-dynamic';

/**
 * iOS 앱의 카카오 로그인 마지막 단계 — **앱 웹뷰가 연다.**
 *
 * 시스템 인증 창이 `kr.dhub.triphub://auth?code=…` 로 돌려준 일회용 코드와, 앱만 아는
 * PKCE verifier 를 받아 **앱 웹뷰의 쿠키 저장소에** 세션을 심는다 (`app-handoff.ts`).
 *
 * GET 인 이유: 앱이 웹뷰에 주소를 여는 것이 가장 단순하고, 302 와 Set-Cookie 를 웹뷰가
 * 그대로 처리한다. 코드는 2분 · 1회용이고 verifier 없이는 못 쓴다.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get('code') ?? '';
  const verifier = url.searchParams.get('verifier') ?? '';

  const result = await redeemHandoff(code, verifier, env.sessionSecret, 'kakao');
  if (!result.ok) {
    console.error('[kakao-app-complete]', result.reason);
    return Response.redirect(`${env.appOrigin}/login?e=${result.reason}`, 302);
  }

  const { identity, returnTo } = result.value;

  try {
    return await finishKakaoLogin(
      {
        // 문자열로 실려 온 회원번호를 되돌린다 (`app-handoff.ts` 의 `HandoffIdentity` 주석)
        kakaoId: Number(identity.sub),
        nickname: identity.nickname,
        avatarUrl: identity.avatarUrl,
      },
      returnTo,
    );
  } catch (err) {
    console.error('[kakao-app-complete]', 'finish_failed', err instanceof Error ? err.message : err);
    return Response.redirect(`${env.appOrigin}/login?e=exchange_failed`, 302);
  }
}
