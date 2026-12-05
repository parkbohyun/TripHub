import { AttemptLimiter } from '@/lib/attempt-limit';
import { badRequest, handler, HttpError, notFound } from '@/lib/errors';
import { safeEqual } from '@/lib/ids';
import { parseHash, verifyPassword } from '@/lib/password-hash';
import { env } from '@/server/env';
import { getOrCreateReviewUser } from '@/server/review-account';
import { setSessionCookie } from '@/server/session';

export const dynamic = 'force-dynamic';

const MAX_FAILS = 5;
const BLOCK_MS = 15 * 60_000;

/**
 * 아이디가 **하나로 고정**돼 있으므로 IP 만 제한하면 IP 를 바꿔가며 계속 시도할 수 있다.
 * 그래서 전체 합계도 함께 잠근다.
 *
 * **한도를 넉넉히 잡는 이유**: 전체 잠금은 공격자가 일부러 채워서 **심사자를 잠글 수 있다**
 * (서비스 거부). 한도를 낮게 잡으면 그게 쉬워진다. 비밀번호가 12자 이상이라 IP당 5회로도
 * 추측은 사실상 불가능하므로, 전체 한도는 "무한 자동화를 막는" 정도로만 두는 게 맞다.
 * 그래도 잠기는 일이 실제로 생기면 대응은 잠금 완화가 아니라 **비밀번호 교체**다.
 */
const GLOBAL_KEY = '*';
const GLOBAL_MAX_FAILS = 100;

const perIp = new AttemptLimiter({ maxFails: MAX_FAILS, blockMs: BLOCK_MS });
const global = new AttemptLimiter({ maxFails: GLOBAL_MAX_FAILS, blockMs: BLOCK_MS });

const tooMany = (ms: number) =>
  new HttpError(429, `시도가 너무 많습니다. ${Math.ceil(ms / 60_000)}분 후 다시 시도해 주세요`);

/** 프록시 뒤에 있으므로 X-Forwarded-For 의 **첫 번째** 값이 실제 클라이언트다 */
function clientIp(req: Request): string {
  const xff = req.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0]!.trim();
  return req.headers.get('x-real-ip')?.trim() || 'unknown';
}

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

  const now = Date.now();
  const ip = clientIp(req);

  for (const [limiter, key] of [[global, GLOBAL_KEY], [perIp, ip]] as const) {
    const blocked = limiter.blockedForMs(key, now);
    if (blocked > 0) throw tooMany(blocked);
  }

  const body = (await req.json().catch(() => null)) as { id?: unknown; password?: unknown } | null;
  const id = typeof body?.id === 'string' ? body.id.trim() : '';
  const password = typeof body?.password === 'string' ? body.password : '';
  if (!id || !password) throw badRequest('아이디와 비밀번호를 입력해 주세요');

  // 아이디가 틀려도 비밀번호 파생을 건너뛰지 않는다 —
  // 건너뛰면 응답 시간이 눈에 띄게 짧아져 아이디가 맞는지 알려주는 신호가 된다.
  const idOk = safeEqual(id, conf.id);
  const pwOk = await verifyPassword(password, conf.hash);

  if (!idOk || !pwOk) {
    perIp.recordFail(ip, now);
    global.recordFail(GLOBAL_KEY, now);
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

  perIp.reset(ip);
  global.reset(GLOBAL_KEY);

  const user = await getOrCreateReviewUser();
  await setSessionCookie({ sub: user.id, ver: user.tokenVersion });
  console.info('[review-login] 성공', { ip, userId: user.id });

  return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
});
