import { handler } from '@/lib/errors';
import { newNonce } from '@/server/apple';
import { setAppleNonce } from '@/server/session';

export const dynamic = 'force-dynamic';

/**
 * 애플 로그인 창을 띄우기 직전에 부른다. 원본 nonce 를 쿠키에 두고 같은 값을 돌려준다 —
 * 앱은 이 값의 SHA-256 을 애플 요청에 싣는다 (`server/apple.ts` 주석).
 *
 * POST 인 이유: 쿠키를 심는 요청을 GET 으로 두면 프리페치·캐시가 끼어든다.
 */
export const POST = handler(async () => {
  const nonce = newNonce();
  await setAppleNonce(nonce);
  return Response.json({ nonce }, { headers: { 'Cache-Control': 'no-store' } });
});
