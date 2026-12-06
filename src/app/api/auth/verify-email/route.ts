import { handler, json } from '@/lib/errors';
import { parseBody, verifyEmailSchema } from '@/lib/validators';
import { createLoginGuard } from '@/server/login-guard';
import { consumeVerification } from '@/server/repo/email-verification';

export const dynamic = 'force-dynamic';

/**
 * **로그인을 요구하지 않는다.** 확인 메일을 회사 PC·다른 브라우저에서 열 수 있고,
 * 거기서 로그인을 요구하면 확인 자체를 못 한다. 토큰이 256비트 무작위라 그것만으로
 * 충분한 증명이다 (`lib/email-token.ts`).
 *
 * 그래서 **횟수 제한을 둔다.** 로그인하지 않고도 때릴 수 있는 경로이고, 토큰 추측이
 * 이론적으로는 가능하다(실제로는 2^256 이라 불가능하지만, 그 가정에만 의존하지 않는다).
 * `createLoginGuard` 를 재사용한다 — 같은 성질의 문제다.
 */
const guard = createLoginGuard();

/**
 * 토큰을 써서 이메일을 확인한다.
 *
 * ## 왜 GET 이 아니라 POST 인가 — 메일 링크는 GET 인데
 *
 * 메일 링크는 `/verify-email?token=…` **페이지**로 가고, 그 페이지는 토큰을 쓰지
 * 않는다. 버튼을 눌러야 이 POST 가 나간다. 클릭이 한 번 늘어나지만:
 *
 * - **메일 보안 검사기가 링크를 먼저 열어 본다** (Outlook SafeLinks, 백신, 메신저
 *   미리보기). GET 에서 바로 소비하면 사용자가 누르기 전에 토큰이 쓰여서,
 *   정작 사용자는 "이미 사용된 링크" 를 본다. 그게 가장 흔한 실제 고장이다.
 * - 되돌릴 수 없는 상태 변경을 GET 으로 두지 않는다는 원칙과도 맞는다.
 */
export const POST = handler(async (req: Request) => {
  guard.assertAllowed(req);
  const { token } = await parseBody(req, verifyEmailSchema);

  try {
    const result = await consumeVerification(token);
    guard.ok(req);
    /**
     * 주소를 돌려준다. 토큰을 쥔 사람은 **이미 그 주소의 주인임을 증명**했으므로
     * 알려줘도 새로 새는 정보가 없고, 화면이 "무엇이 확인됐는지" 를 적을 수 있다.
     */
    return json({ ok: true, email: result.email });
  } catch (err) {
    // 틀린·죽은 토큰은 실패로 센다 (대입 시도를 느리게 만드는 것이 목적이다)
    guard.fail(req);
    throw err;
  }
});
