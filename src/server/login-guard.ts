/**
 * 로그인 경로의 공통 방어 — **횟수 제한**.
 *
 * 심사용 로그인(`api/auth/review`)이 이 패턴을 먼저 만들었다. 일반 로그인이 생기면서
 * 같은 코드가 두 벌이 됐고, 두 벌이 되면 한쪽만 고치게 된다 — 그래서 떼어냈다.
 *
 * ## 왜 두 단계로 세는가
 *
 * **IP 별**: 한 사람이 한 계정의 비밀번호를 반복 추측하는 것을 막는다.
 * **전역 합계**: IP 를 바꿔가며 시도하는 것을 막는다.
 *
 * 전역 한도를 넉넉히 두는 이유: 전역 잠금은 공격자가 일부러 채워서 **모두를 잠글 수 있다**
 * (서비스 거부). 한도를 낮게 잡으면 그게 쉬워진다. 비밀번호 최소 길이와 느린 해시(scrypt)가
 * 추측 자체를 이미 비싸게 만들므로, 전역은 "무한 자동화를 막는" 정도로만 둔다.
 *
 * ## 프로세스 메모리에 둔다 (한계를 알고 쓴다)
 *
 * 이 앱은 NAS 에서 **단일 노드 프로세스**로 돌아간다(`run.sh`). 그래서 메모리 카운터로
 * 충분하다. 다중 인스턴스가 되면 이 보호는 인스턴스 수만큼 느슨해지므로, 그때는
 * DB·Redis 로 옮겨야 한다 — 늘리기 전에 이 주석을 보게 여기에 적어 둔다.
 * 재시작하면 카운터가 비는 것도 같은 성질이다(공격자가 재시작을 유발할 수는 없다).
 */
import { AttemptLimiter } from '@/lib/attempt-limit';
import { HttpError } from '@/lib/errors';

/** 한 IP 가 이만큼 실패하면 잠근다 */
const PER_IP_MAX = 8;
const BLOCK_MS = 15 * 60_000;
/** 전역 합계 — 서비스 거부로 쓰이지 않게 넉넉히 */
const GLOBAL_MAX = 300;
const GLOBAL_KEY = '*';

export interface LoginGuard {
  /** 잠겨 있으면 429 를 던진다 */
  assertAllowed(req: Request, now?: number): void;
  /** 실패 기록 */
  fail(req: Request, now?: number): void;
  /** 성공 — 그 IP 의 카운터를 비운다 */
  ok(req: Request): void;
}

/**
 * **프록시 뒤에 있으므로 `X-Forwarded-For` 의 첫 번째 값**이 실제 클라이언트다.
 * 헤더 자체는 위조할 수 있지만, 그러면 공격자가 자기 카운터를 분산시키는 것뿐이고
 * 전역 카운터가 그걸 받는다. 첫 값을 쓰는 이유는 우리 nginx 가 뒤에 덧붙이기 때문이다.
 */
function clientIp(req: Request): string {
  const xff = req.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0]!.trim();
  return req.headers.get('x-real-ip')?.trim() || 'unknown';
}

const tooMany = (ms: number) =>
  new HttpError(429, `시도가 너무 많습니다. ${Math.ceil(ms / 60_000)}분 후 다시 시도해 주세요`);

/**
 * 경로별로 독립된 카운터를 만든다.
 *
 * 왜 공유하지 않는가: 심사용 로그인은 아이디가 **하나로 고정**돼 있어 성질이 다르다.
 * 거기서 누군가 전역 한도를 채우면 일반 로그인까지 잠기는데, 그건 공격자에게 공짜로
 * 주는 지렛대다.
 */
export function createLoginGuard(): LoginGuard {
  const perIp = new AttemptLimiter({ maxFails: PER_IP_MAX, blockMs: BLOCK_MS });
  const global = new AttemptLimiter({ maxFails: GLOBAL_MAX, blockMs: BLOCK_MS });

  return {
    assertAllowed(req, now = Date.now()) {
      const ip = clientIp(req);
      for (const [limiter, key] of [
        [global, GLOBAL_KEY],
        [perIp, ip],
      ] as const) {
        const blocked = limiter.blockedForMs(key, now);
        if (blocked > 0) throw tooMany(blocked);
      }
    },
    fail(req, now = Date.now()) {
      perIp.recordFail(clientIp(req), now);
      global.recordFail(GLOBAL_KEY, now);
    },
    ok(req) {
      perIp.reset(clientIp(req));
    },
  };
}

export { clientIp };
