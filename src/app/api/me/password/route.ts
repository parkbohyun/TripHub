import { handler, json } from '@/lib/errors';
import { parseBody, setPasswordSchema } from '@/lib/validators';
import { requireUser } from '@/server/auth';
import { loginMethods, setPassword } from '@/server/repo/credentials';
import { setSessionCookie } from '@/server/session';

export const dynamic = 'force-dynamic';

/** 내 로그인 수단 — 설정 화면이 "무엇이 연결돼 있는지" 를 보여주는 데 쓴다 */
export const GET = handler(async () => {
  const user = await requireUser();
  return json(await loginMethods(user.id));
});

/**
 * 비밀번호 설정 / 변경.
 *
 * 성공하면 `token_version` 이 올라가 **다른 기기의 세션이 끊긴다**. 그래서 이 요청을
 * 보낸 기기에는 **새 쿠키를 다시 심어야 한다** — 안 그러면 비밀번호를 바꾼 사람이
 * 그 자리에서 로그아웃된다.
 */
export const PATCH = handler(async (req: Request) => {
  const user = await requireUser();
  const body = await parseBody(req, setPasswordSchema);

  const { tokenVersion } = await setPassword(user.id, {
    ...(body.email ? { email: body.email } : {}),
    password: body.password,
    ...(body.currentPassword ? { currentPassword: body.currentPassword } : {}),
  });

  await setSessionCookie({ sub: user.id, ver: tokenVersion });
  return json({ ok: true, otherDevicesSignedOut: true });
});
