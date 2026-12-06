import { handler, json, safeErrorLog } from '@/lib/errors';
import { parseBody, setPasswordSchema } from '@/lib/validators';
import { requireUser } from '@/server/auth';
import { loginMethods, setPassword } from '@/server/repo/credentials';
import { sendVerificationMail } from '@/server/repo/email-verification';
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

  const { tokenVersion, emailChanged } = await setPassword(user.id, {
    ...(body.email ? { email: body.email } : {}),
    password: body.password,
    ...(body.currentPassword ? { currentPassword: body.currentPassword } : {}),
  });

  await setSessionCookie({ sub: user.id, ver: tokenVersion });

  /**
   * 주소가 새로 생겼거나 바뀌었으면 **확인 메일을 보낸다** (0014).
   *
   * 여기서 자동으로 보내는 이유: 사용자가 방금 주소를 적었고, 다음에 할 일은
   * 그 주소를 확인하는 것이다. 버튼을 한 번 더 누르게 할 이유가 없다.
   *
   * **실패해도 비밀번호 저장은 성공이다.** 이미 커밋됐고 세션 쿠키도 새로 심었다 —
   * 여기서 던지면 저장된 변경을 실패로 보여주게 된다. 못 보냈으면 설정 화면의
   * 확인 줄에 "확인 메일" 버튼이 남는다.
   */
  let mailed = false;
  if (emailChanged) {
    try {
      const outcome = await sendVerificationMail(user.id);
      mailed = outcome.sent;
    } catch (mailErr) {
      console.error('[password] 확인 메일 발송 실패', safeErrorLog(mailErr));
    }
  }

  return json({ ok: true, otherDevicesSignedOut: true, emailChanged, mailed });
});
