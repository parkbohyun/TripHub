import { nonce } from '@/lib/ids';
import { authorizeUrl } from '@/server/kakao';
import { setOAuthState } from '@/server/session';

export const dynamic = 'force-dynamic';

/**
 * 카카오 인가 화면으로 보낸다.
 * `?next=` 로 로그인 후 돌아갈 경로를 받는다 (초대 링크 → 로그인 → 초대 수락 복귀).
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const next = url.searchParams.get('next');

  // 오픈 리다이렉트 방지: 같은 사이트 내부 경로만 허용한다.
  const returnTo = next && /^\/(?!\/)/.test(next) ? next : undefined;

  const state = nonce();
  await setOAuthState(state, returnTo);

  return Response.redirect(authorizeUrl(state), 302);
}
