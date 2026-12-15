/**
 * 로그인 경로의 공통 방어 — **횟수 제한**.
 *
 * 심사용 로그인(`api/auth/review`)이 이 패턴을 먼저 만들었다. 일반 로그인이 생기면서
 * 같은 코드가 두 벌이 됐고, 두 벌이 되면 한쪽만 고치게 된다 — 그래서 떼어냈다.
 *
 * **그리고 실제로 그렇게 됐다** (보안 검토 G-02·G-03). 떼어내고 `clientIp` 를 export
 * 까지 해 뒀는데 정작 `api/auth/review` 와 `api/auth/password-reset` 이 갈아타지 않아
 * `X-Forwarded-For` 를 **왼쪽부터 읽는 옛 사본이 두 벌 더** 남아 있었다. 그중 하나는
 * 주석에 "`login-guard` 와 같은 규칙" 이라며 정반대를 적고 있었다. 2026-12-15 에
 * 셋을 여기 하나로 모았다 — **이 파일 밖에 `clientIp` 를 또 만들지 않는다.**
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

/**
 * 한도를 **인자로 받는** 이유 (보안 검토 G-02).
 *
 * 심사용 로그인은 5/100 을 쓴다. 그 숫자에는 근거가 적혀 있고
 * (`api/auth/review/route.ts` — 아이디가 하나로 고정돼 있어 성질이 다르다),
 * 공용 함수로 옮기면서 숫자를 8/300 으로 **조용히 바꾸지 않는다.**
 * 그래서 옮기는 쪽이 자기 숫자를 들고 온다.
 */
export interface LoginGuardLimits {
  /** 한 IP 가 이만큼 실패하면 잠근다 */
  perIpMax?: number;
  /** 전역 합계 한도 */
  globalMax?: number;
}

export interface LoginGuard {
  /** 잠겨 있으면 429 를 던진다 */
  assertAllowed(req: Request, now?: number): void;
  /** 실패 기록 */
  fail(req: Request, now?: number): void;
  /** 성공 — 그 IP 의 카운터를 비운다 */
  ok(req: Request): void;
}

/**
 * 클라이언트 IP — **오른쪽부터 센다** (보안 검토 R9).
 *
 * ## 고치기 전에는 왼쪽 끝을 썼고, 그건 공격자가 쓰는 값이었다
 *
 * 체인은 `클라이언트 → Cloudflare → DSM nginx → node` 다. 두 프록시 모두
 * `X-Forwarded-For` 를 **덮어쓰지 않고 덧붙인다.** 그래서 공격자가 요청에
 * `X-Forwarded-For: 1.2.3.4` 를 실어 보내면 node 가 보는 값은
 *
 *     1.2.3.4, <진짜 클라이언트>, <cloudflare>
 *      ↑ 공격자가 지어낸 값
 *
 * 가 된다. 첫 값을 믿으면 **공격자가 매 요청마다 자기 카운터 칸을 골라 바꿀 수 있고**,
 * IP별 한도(8회)는 그 순간 사라진다. 남는 것은 전역 한도(300회)뿐인데, 전역 한도는
 * 서비스 거부로 쓰이지 않게 일부러 넉넉히 잡아 둔 값이라 방어선이 못 된다.
 *
 * ## 그래서 어떻게 세는가
 *
 * 1. **`CF-Connecting-IP` 를 가장 먼저 본다.** Cloudflare 는 이 헤더를 클라이언트가
 *    보낸 값과 무관하게 **덮어쓴다** — 체인에서 유일하게 위조할 수 없는 값이다.
 * 2. 없으면 `X-Forwarded-For` 를 **오른쪽에서** `TRUSTED_PROXY_HOPS` 만큼 들어간 값.
 *    오른쪽 끝은 우리 nginx 가 직접 본 상대(= Cloudflare)라 위조가 불가능하고,
 *    거기서 신뢰하는 프록시 수만큼만 왼쪽으로 간다. 공격자가 아무리 긴 목록을 앞에
 *    붙여도 우리가 읽는 위치는 **끝에서부터** 정해지므로 영향을 받지 않는다.
 * 3. 그래도 없으면 `X-Real-IP`(nginx 가 직접 넣는다) → 마지막으로 `unknown`.
 *
 * **기본값은 1 이다** — "오른쪽 끝" 이고, 어떤 구성에서도 위조되지 않는다.
 * 운영(Cloudflare + nginx)에서는 `CF-Connecting-IP` 로 처리되므로 이 값이 쓰이지 않지만,
 * Cloudflare 를 걷어내거나 프록시 단수를 바꾸면 `TRUSTED_PROXY_HOPS` 를 맞춰야 한다.
 * 늘려 잡는 것은 **그만큼 위조를 허용한다는 뜻**이라 기본값을 늘리지 않는다.
 *
 * ## 남는 한계 — 적어 두고 간다
 *
 * Cloudflare 를 우회해 오리진에 직접 붙으면 `CF-Connecting-IP` 를 지어낼 수 있다.
 * 그 경우 공격자는 **자기 카운터를 분산시키는 것뿐**이고 전역 카운터가 그걸 받는다 —
 * 고치기 전과 같은 수준이지, 나빠지지는 않는다. 오리진을 Cloudflare 에서만 받도록
 * 막는 것은 저장소가 아니라 네트워크 설정의 일이다(계획서 10장 범위 밖).
 */
const DEFAULT_TRUSTED_HOPS = 1;

function trustedHops(): number {
  const n = Number(process.env.TRUSTED_PROXY_HOPS);
  return Number.isInteger(n) && n >= 1 ? n : DEFAULT_TRUSTED_HOPS;
}

function clientIp(req: Request): string {
  const cf = req.headers.get('cf-connecting-ip')?.trim();
  if (cf) return cf;

  const xff = req.headers.get('x-forwarded-for');
  if (xff) {
    const parts = xff
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length > 0) {
      // 목록이 신뢰 홉 수보다 짧으면 **가장 왼쪽**에서 멈춘다 (그 이상 갈 곳이 없다)
      const idx = Math.max(0, parts.length - trustedHops());
      return parts[idx] ?? parts[0]!;
    }
  }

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
export function createLoginGuard(limits: LoginGuardLimits = {}): LoginGuard {
  const perIp = new AttemptLimiter({
    maxFails: limits.perIpMax ?? PER_IP_MAX,
    blockMs: BLOCK_MS,
  });
  const global = new AttemptLimiter({
    maxFails: limits.globalMax ?? GLOBAL_MAX,
    blockMs: BLOCK_MS,
  });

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
