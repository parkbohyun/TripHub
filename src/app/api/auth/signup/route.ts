import { handler, json, safeErrorLog } from '@/lib/errors';
import { parseBody, signupSchema } from '@/lib/validators';
import { getCurrentUser } from '@/server/auth';
import { createLoginGuard } from '@/server/login-guard';
import { signupWithEmail } from '@/server/repo/credentials';
import { sendVerificationMail } from '@/server/repo/email-verification';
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
     * 확인 메일을 보낸다 (0014).
     *
     * **실패해도 가입은 성공이다.** 여기서 던지면 계정은 만들어졌는데 가입이
     * 실패한 것으로 보이고, 사용자는 다시 가입을 시도해 중복 오류를 만난다 —
     * 그 상태에서는 로그인도 가입도 안 되는 것처럼 느껴진다.
     *
     * `await` 하는 이유: 응답에 **보냈는지 여부**를 담아야 한다. 화면이
     * "메일을 보냈습니다" 와 "보내지 못했습니다 · 다시 보내기" 를 구분해 띄운다.
     * 백그라운드로 던져두면 그 구분을 할 수 없다 (Postmark 는 보통 1초 안에 답하고,
     * 10초 상한이 걸려 있다 — `server/mail/postmark.ts`).
     */
    let mailed = false;
    try {
      const outcome = await sendVerificationMail(user.id);
      mailed = outcome.sent;
    } catch (mailErr) {
      // 발송 경로의 문제로 가입을 깨지 않는다. 화면에는 "다시 보내기" 가 남는다.
      console.error('[signup] 확인 메일 발송 실패', safeErrorLog(mailErr));
    }

    /**
     * 가입 직후 바로 로그인된 상태로 둔다 — 확인을 로그인 조건으로 걸지 않는다
     * (`0014` 주석). 여기서 끊으면 메일이 스팸함에 들어간 사람이 자기 계정에
     * 들어갈 수 없다.
     */
    return json({ ok: true, next: '/welcome', mailed }, { status: 201 });
  } catch (err) {
    // 중복 이메일(409)도 실패로 센다 — 열거 시도를 느리게 만드는 것이 목적이다
    guard.fail(req);
    throw err;
  }
});
