import { handler, json } from '@/lib/errors';
import { parseBody, signupSchema } from '@/lib/validators';
import { getCurrentUser } from '@/server/auth';
import { createLoginGuard } from '@/server/login-guard';
import { signupWithEmail } from '@/server/repo/credentials';
import { setSessionCookie } from '@/server/session';

export const dynamic = 'force-dynamic';

/**
 * 가입 경로에도 횟수 제한을 둔다.
 *
 * 로그인만 막으면 **가입 응답으로 계정 존재를 열거**할 수 있다 — 중복이면 409,
 * 아니면 201 이라서 응답 코드 자체가 신호다. 문구는 어느 쪽인지 알 수 없게 맞춰
 * 뒀지만(`credentials.ts`), 코드 차이는 숨길 수 없으므로 **속도로 막는다.**
 */
const guard = createLoginGuard();

export const POST = handler(async (req: Request) => {
  guard.assertAllowed(req);

  /**
   * 이미 로그인한 사람이 가입을 누르면 **새 계정을 만들지 않는다.**
   * 그러면 지금 쓰던 여행·정산에서 떨어져 나간 빈 계정이 생기고, 사용자는
   * "내 여행이 사라졌다" 로 받아들인다. 비밀번호를 추가하려는 것이라면
   * 설정의 비밀번호 설정(`/api/me/password`)이 맞는 경로다.
   */
  const current = await getCurrentUser();
  if (current) {
    return json(
      { error: '이미 로그인되어 있습니다. 비밀번호 추가는 설정에서 할 수 있습니다.' },
      { status: 409 },
    );
  }

  const body = await parseBody(req, signupSchema);

  try {
    const user = await signupWithEmail({
      email: body.email,
      password: body.password,
      nickname: body.nickname,
    });
    await setSessionCookie({ sub: user.id, ver: user.tokenVersion });
    guard.ok(req);
    /**
     * 가입 직후 바로 로그인된 상태로 둔다 — 확인 메일을 보낼 수단이 없으므로
     * 여기서 끊으면 사용자가 다시 로그인해야 하고, 그 단계에 얻는 것이 없다.
     */
    return json({ ok: true, next: '/welcome' }, { status: 201 });
  } catch (err) {
    // 중복 이메일(409)도 실패로 센다 — 열거 시도를 느리게 만드는 것이 목적이다
    guard.fail(req);
    throw err;
  }
});
