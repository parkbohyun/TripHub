import { handler, json } from '@/lib/errors';
import { parseBody, passwordResetRequestSchema } from '@/lib/validators';
import { createLoginGuard } from '@/server/login-guard';
import { requestPasswordReset } from '@/server/repo/password-reset';

export const dynamic = 'force-dynamic';

/**
 * 재설정 요청 경로의 횟수 제한.
 *
 * 이 경로는 **로그인 없이** 임의의 주소를 넣을 수 있다. 막지 않으면
 *  - 주소 목록을 넣어가며 "누가 가입했는지" 를 훑을 수 있고(응답은 같지만, 메일이
 *    실제로 가는지는 받는 쪽이 안다 — 자기 주소를 넣어 보면 확인된다),
 *  - 남의 주소로 재설정 메일을 **대량 발송**시켜 괴롭힐 수 있다. 그건 우리 발송
 *    평판에도 그대로 해가 된다(스팸 신고).
 *
 * 계정별 쿨다운·하루 한도는 저장소가 따로 본다. 둘 다 필요하다 — 계정별 한도만
 * 두면 존재하지 않는 주소로는 무제한 요청이 가능하다.
 */
const guard = createLoginGuard();

/**
 * 비밀번호 재설정 메일을 요청한다.
 *
 * **언제나 같은 응답을 준다.** 가입된 주소인지, 비밀번호가 있는지, 확인된 주소인지에
 * 따라 응답이 달라지면 이 기능이 "이 서비스에 누가 가입했는지" 확인하는 도구가 된다.
 *
 * 그래서 `requestPasswordReset` 은 아무것도 돌려주지 않고 던지지도 않는다 —
 * 여기서 분기할 수 있는 정보가 애초에 없게 만들었다.
 */
export const POST = handler(async (req: Request) => {
  guard.assertAllowed(req);
  const { email } = await parseBody(req, passwordResetRequestSchema);

  await requestPasswordReset({ email, ip: clientIp(req) });

  /**
   * 성공으로 세지 않는다 (`guard.ok` 를 부르지 않는다). 이 경로에는 "성공" 이
   * 없다 — 모든 요청이 같은 응답이므로 카운터를 비울 근거가 없고, 비우면
   * 한 번 유효한 요청을 섞어 한도를 계속 초기화할 수 있다.
   */
  guard.fail(req);

  return json({
    ok: true,
    message:
      '가입된 주소이고 이메일 확인이 끝났다면 재설정 메일을 보냈습니다. 메일함과 스팸함을 확인해 주세요.',
  });
});

/** `login-guard` 와 같은 규칙 — 프록시 뒤라서 `X-Forwarded-For` 의 첫 값이 실제 클라이언트다 */
function clientIp(req: Request): string | null {
  const xff = req.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0]!.trim() || null;
  return req.headers.get('x-real-ip')?.trim() || null;
}
