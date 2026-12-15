import { handler, json } from '@/lib/errors';
import { parseBody, passwordResetRequestSchema } from '@/lib/validators';
import { clientIp, createLoginGuard } from '@/server/login-guard';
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

  await requestPasswordReset({ email, ip: requestedIp(req) });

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

/**
 * `password_reset.requested_ip` 에 남길 값 (보안 검토 G-03).
 *
 * 고치기 전에는 **여기에 자기 사본이 있었고**, 그 주석은 "`login-guard` 와 같은 규칙" 이라
 * 적어 두고 정반대를 했다 — `X-Forwarded-For` 를 **왼쪽부터** 읽었다. 그 값은 요청자가
 * 지어낼 수 있으므로, **남용을 추적하려고 남기는 기록이 남용자가 쓰는 값**이 됐다.
 * (같은 파일의 `guard` 는 멀쩡했다. 즉 막는 기능은 안 뚫렸고 기록만 못 믿게 돼 있었다.)
 *
 * 이제 세는 쪽과 **같은 함수**를 쓴다. 차이는 하나뿐이다: `clientIp` 는 알 수 없을 때
 * `'unknown'` 을 주는데(카운터 키로는 그게 맞다 — 키가 없으면 셀 수 없다), 감사
 * 컬럼에는 `null` 을 넣는다. "모른다" 를 `'unknown'` 이라는 **문자열로 남기면** 나중에
 * 그게 IP 인 줄 알고 집계에 섞인다.
 */
function requestedIp(req: Request): string | null {
  const ip = clientIp(req);
  return ip === 'unknown' ? null : ip;
}
