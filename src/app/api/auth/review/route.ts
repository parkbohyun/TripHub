import { badRequest, handler, HttpError, notFound } from '@/lib/errors';
import { safeEqual } from '@/lib/ids';
import { parseHash, verifyPassword } from '@/lib/password-hash';
import { env } from '@/server/env';
import { clientIp, createLoginGuard } from '@/server/login-guard';
import { getOrCreateReviewUser } from '@/server/review-account';
import { setSessionCookie } from '@/server/session';

export const dynamic = 'force-dynamic';

/**
 * 아이디가 **하나로 고정**돼 있으므로 IP 만 제한하면 IP 를 바꿔가며 계속 시도할 수 있다.
 * 그래서 전체 합계도 함께 잠근다.
 *
 * **한도를 넉넉히 잡는 이유**: 전체 잠금은 공격자가 일부러 채워서 **심사자를 잠글 수 있다**
 * (서비스 거부). 한도를 낮게 잡으면 그게 쉬워진다. 비밀번호가 12자 이상이라 IP당 5회로도
 * 추측은 사실상 불가능하므로, 전체 한도는 "무한 자동화를 막는" 정도로만 두는 게 맞다.
 * 그래도 잠기는 일이 실제로 생기면 대응은 잠금 완화가 아니라 **비밀번호 교체**다.
 *
 * ## 카운터를 직접 만들지 않는다 (보안 검토 G-02)
 *
 * 이 라우트가 이 패턴을 **먼저** 만들었고 `login-guard.ts` 가 거기서 떼어져 나왔다.
 * 그런데 떼어낸 뒤에도 여기는 자기 사본을 계속 썼고, 그 사본의 `clientIp` 는
 * `X-Forwarded-For` 를 **왼쪽부터** 읽고 있었다 — 즉 **요청자가 지어낸 값**을 카운터
 * 키로 쓰고 있었다. 공격자가 매 요청마다 헤더를 바꾸면 IP별 한도(5회)는 사라진다.
 * 숫자는 위 근거 그대로 두고, 세는 코드만 공용 함수로 옮긴다.
 *
 * 한도가 일반 로그인(8/300)과 다르므로 `createLoginGuard` 에 **인자로** 넘긴다.
 * 카운터가 경로별로 독립인 성질도 그대로다 (`login-guard.ts` 의 `createLoginGuard` 주석) —
 * 여기서 전역 한도가 차도 일반 로그인은 잠기지 않는다.
 */
const guard = createLoginGuard({ perIpMax: 5, globalMax: 100 });

/**
 * 심사용 로그인 (구글 플레이 심사자 전용).
 *
 * **환경변수가 없으면 404 다.** "기능이 꺼져 있습니다" 같은 문구를 돌려주면 켜기만 하면
 * 되는 문이 있다고 알려주는 셈이다.
 * (완전히 숨기지는 못한다 — `GET` 은 Next 가 405 를 주므로 경로 자체는 드러난다.
 * 숨김에 기대지 않고, 켜져 있어도 자격증명 없이는 통과할 수 없게 만드는 것이 방어다.)
 *
 * 실패 응답은 아이디가 틀렸는지 비밀번호가 틀렸는지 구분하지 않는다 —
 * 구분해 주면 아이디를 먼저 맞추고 비밀번호만 공격할 수 있다.
 */
export const POST = handler(async (req: Request) => {
  const conf = env.reviewLogin;
  if (!conf) throw notFound();

  guard.assertAllowed(req);
  /** 로그용으로만 쓴다 — 세는 것은 `guard` 가 같은 함수로 한다 */
  const ip = clientIp(req);

  const body = (await req.json().catch(() => null)) as { id?: unknown; password?: unknown } | null;
  const id = typeof body?.id === 'string' ? body.id.trim() : '';
  const password = typeof body?.password === 'string' ? body.password : '';
  if (!id || !password) throw badRequest('아이디와 비밀번호를 입력해 주세요');

  // 아이디가 틀려도 비밀번호 파생을 건너뛰지 않는다 —
  // 건너뛰면 응답 시간이 눈에 띄게 짧아져 아이디가 맞는지 알려주는 신호가 된다.
  const idOk = safeEqual(id, conf.id);
  const pwOk = await verifyPassword(password, conf.hash);

  if (!idOk || !pwOk) {
    guard.fail(req);
    // 어느 쪽이 틀렸는지는 **서버 로그에만** 남긴다 (응답으로는 구분해 주지 않는다).
    // 값은 찍지 않는다 — 길이와 참/거짓만으로도 원인 파악에는 충분하다.
    console.warn('[review-login] 실패', {
      ip,
      idOk,
      pwOk,
      hashParsed: parseHash(conf.hash) !== null,
      hashLen: conf.hash.length,
      idLen: conf.id.length,
    });
    throw new HttpError(401, '아이디 또는 비밀번호가 올바르지 않습니다');
  }

  /**
   * 성공하면 그 IP 의 카운터만 비운다.
   *
   * **전역 카운터는 비우지 않는다** — 고치기 전에는 비웠다. 성공은 자격증명을 이미
   * 가진 사람만 만들 수 있으므로 공격자가 쓸 수 있는 지렛대는 아니었지만, 일반
   * 로그인(`login-guard` 의 `ok`)은 처음부터 전역을 비우지 않았다. 두 경로가 같은
   * 함수를 쓰는 편이 **한쪽만 고치게 되는 일**을 막는다는 것이 이 수정의 요지라,
   * 여기서만 다르게 두지 않는다. 전역 한도(100)가 차면 15분 뒤에 풀린다.
   */
  guard.ok(req);

  const user = await getOrCreateReviewUser();
  await setSessionCookie({ sub: user.id, ver: user.tokenVersion });
  console.info('[review-login] 성공', { ip, userId: user.id });

  return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
});
