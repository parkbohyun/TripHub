import { cookies } from 'next/headers';
import { z } from 'zod';
import { handler, json } from '@/lib/errors';
import { parseBody } from '@/lib/validators';
import { requireUser } from '@/server/auth';
import { env } from '@/server/env';
import { APNS_COOKIE, countSubscriptions, removeApnsDevice, saveApnsDevice } from '@/server/push';

export const dynamic = 'force-dynamic';

/** APNs 기기 토큰 — 32바이트를 16진수로 쓴 64자가 보통이다. DB CHECK 와 같은 모양 */
const tokenSchema = z.object({
  token: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[0-9a-f]{32,200}$/, '기기 토큰이 올바르지 않습니다'),
});

/**
 * iOS 앱의 기기 토큰 등록 (`components/native-push.tsx`).
 *
 * 토큰을 **httpOnly 쿠키에도 둔다** — 로그아웃할 때 서버가 이 기기를 알아보고 지우기 위해서다
 * (`api/auth/logout`). 안 지우면 로그아웃한 폰에 앞 계정의 정산 알림이 계속 뜬다.
 */
export const POST = handler(async (req: Request) => {
  const user = await requireUser();
  const { token } = await parseBody(req, tokenSchema);
  await saveApnsDevice(user.id, token);

  (await cookies()).set(APNS_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.isProd,
    path: '/',
    maxAge: 60 * 60 * 24 * 365,
  });
  return json({ ok: true, devices: await countSubscriptions(user.id) });
});

/**
 * 이 기기 해제. **로그인 없이도 된다** (`removeApnsDevice` 주석) — 토큰은 그 기기만 아는 값이다.
 */
export const DELETE = handler(async (req: Request) => {
  const { token } = await parseBody(req, tokenSchema);
  await removeApnsDevice(token);
  (await cookies()).set(APNS_COOKIE, '', { path: '/', maxAge: 0 });
  return json({ ok: true });
});
