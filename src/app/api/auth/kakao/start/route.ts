import { nonce } from '@/lib/ids';
import { isValidChallenge } from '@/server/app-handoff';
import { authorizeUrl } from '@/server/kakao';
import { safeReturnTo } from '@/server/kakao-login';
import { setOAuthState } from '@/server/session';

export const dynamic = 'force-dynamic';

/**
 * 카카오 인가 화면으로 보낸다.
 * `?next=` 로 로그인 후 돌아갈 경로를 받는다 (초대 링크 → 로그인 → 초대 수락 복귀).
 *
 * `?app=ios&challenge=…` 는 iOS 앱이 이 주소를 시스템 인증 창으로 열 때 붙인다
 * (`ios/App/App/SocialAuthPlugin.swift`). 웹에서는 붙지 않는다.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const returnTo = safeReturnTo(url.searchParams.get('next'));

  const challenge = url.searchParams.get('challenge');
  const appChallenge =
    url.searchParams.get('app') === 'ios' && isValidChallenge(challenge) ? challenge : undefined;

  const state = nonce();
  await setOAuthState(state, returnTo, appChallenge);

  return Response.redirect(authorizeUrl(state), 302);
}
