import { handler, HttpError, json } from '@/lib/errors';
import { loginSchema, parseBody } from '@/lib/validators';
import { createLoginGuard } from '@/server/login-guard';
import { verifyEmailLogin } from '@/server/repo/credentials';
import { setSessionCookie } from '@/server/session';

export const dynamic = 'force-dynamic';

const guard = createLoginGuard();

/**
 * 이메일·비밀번호 로그인.
 *
 * **실패 이유를 구분해 주지 않는다.** 이메일이 없는 것과 비밀번호가 틀린 것이 같은
 * 401·같은 문구다. 구분해 주면 이메일을 먼저 맞추고 비밀번호만 공격할 수 있다.
 * 응답 **시간**으로도 구분되지 않게 `verifyEmailLogin` 이 더미 해시로 scrypt 를 돌린다.
 *
 * 로그에도 입력값을 남기지 않는다. 남겨야 하는 것은 "언제 어디서 몇 번 실패했는지" 이고,
 * 이메일·비밀번호는 거기에 필요하지 않다.
 */
export const POST = handler(async (req: Request) => {
  guard.assertAllowed(req);

  const body = await parseBody(req, loginSchema);
  const user = await verifyEmailLogin(body.email, body.password);

  if (!user) {
    guard.fail(req);
    throw new HttpError(401, '이메일 또는 비밀번호가 올바르지 않습니다');
  }

  guard.ok(req);
  await setSessionCookie({ sub: user.id, ver: user.tokenVersion });
  return json({ ok: true });
});
