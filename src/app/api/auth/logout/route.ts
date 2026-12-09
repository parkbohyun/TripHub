import { cookies } from 'next/headers';
import { handler } from '@/lib/errors';
import { env } from '@/server/env';
import { APNS_COOKIE, removeApnsDevice } from '@/server/push';
import { clearSessionCookie } from '@/server/session';

export const dynamic = 'force-dynamic';

/**
 * 로그아웃. **JSON 이 아니라 리다이렉트를 돌려준다** —
 * 화면의 로그아웃은 평범한 `<form method="post">` 이고, JSON 을 주면
 * 브라우저가 `{"ok":true}` 를 그대로 화면에 띄운다.
 *
 * 303 을 쓰는 이유: POST 를 GET 으로 바꿔 따라가게 해서 새로고침 시 재전송을 막는다.
 * 기기에 남은 화면 캐시는 서비스 워커가 이 응답을 보고 비운다 (public/sw.js).
 */
export const POST = handler(async () => {
  /**
   * iOS 앱이면 이 기기의 알림 등록을 지운다 (0021). 로그아웃한 폰에 앞 계정의 정산 알림
   * (금액·이름)이 계속 뜨면 안 된다. 다시 로그인하면 앱이 토큰을 새로 등록한다.
   */
  const jar = await cookies();
  const apnsToken = jar.get(APNS_COOKIE)?.value;
  if (apnsToken) {
    await removeApnsDevice(apnsToken).catch((e) => console.warn('[logout] APNs 해제 실패', e));
    jar.set(APNS_COOKIE, '', { path: '/', maxAge: 0 });
  }
  await clearSessionCookie();
  return new Response(null, {
    status: 303,
    headers: { Location: `${env.appOrigin}/`, 'Cache-Control': 'no-store' },
  });
});
