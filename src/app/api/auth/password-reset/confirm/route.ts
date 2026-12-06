import { handler, json } from '@/lib/errors';
import { parseBody, passwordResetConfirmSchema } from '@/lib/validators';
import { createLoginGuard } from '@/server/login-guard';
import { consumePasswordReset } from '@/server/repo/password-reset';

export const dynamic = 'force-dynamic';

/** 토큰 대입을 막는다 — 로그인 없이 때릴 수 있는 경로다 (`verify-email` 과 같은 성질) */
const guard = createLoginGuard();

/**
 * 토큰으로 새 비밀번호를 정한다.
 *
 * ## 성공해도 **로그인시키지 않는다**
 *
 * 재설정은 `token_version` 을 올려 **모든 기기에서 로그아웃**시킨다. 그 상태에서
 * 이 기기에만 새 세션을 심으면 "모든 기기에서 로그아웃됐다" 와 "이 기기는 그대로다"
 * 가 동시에 참이 되어 사용자가 상태를 오해한다. 새 비밀번호로 다시 로그인하게 한다 —
 * 방금 정한 비밀번호를 한 번 쓰게 되는 것도 나쁘지 않다.
 *
 * (설정에서 바꾸는 경로는 반대다 — 거기서는 요청한 기기에 새 쿠키를 심는다.
 *  그 사람은 이미 로그인된 상태였고, 바꾼 직후 로그아웃되면 사고처럼 보인다.)
 */
export const POST = handler(async (req: Request) => {
  guard.assertAllowed(req);
  const { token, password } = await parseBody(req, passwordResetConfirmSchema);

  try {
    const { email } = await consumePasswordReset(token, password);
    guard.ok(req);
    /**
     * 주소를 돌려준다 — 토큰을 쥔 사람은 그 주소의 메일을 읽었으므로 새로 새는
     * 정보가 없고, 다음 화면이 "어느 계정으로 로그인하면 되는지" 를 적을 수 있다.
     */
    return json({ ok: true, email, allDevicesSignedOut: true });
  } catch (err) {
    // 틀린·죽은 토큰, 약한 비밀번호 모두 실패로 센다 (대입을 느리게 만든다)
    guard.fail(req);
    throw err;
  }
});
