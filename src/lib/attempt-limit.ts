/**
 * 로그인 실패 횟수 제한.
 *
 * **왜 필요한가**: 심사용 로그인은 아이디가 **하나로 고정**돼 있다. 즉 공격자는 아이디를
 * 추측할 필요 없이 비밀번호만 계속 넣어보면 된다. 카카오 로그인에는 없던 표면이므로
 * 횟수 제한이 이 기능의 전제 조건이다.
 *
 * **시계를 인자로 받는다.** 모듈 안에서 `Date.now()` 를 부르면 테스트가 실제 시간에
 * 의존하게 되고, 만료 경계(정확히 blockMs 지난 순간)를 검증할 수 없다.
 */
export interface AttemptLimitOptions {
  /** 이 횟수만큼 실패하면 잠근다 */
  maxFails: number;
  /** 잠금 유지 시간 (ms) */
  blockMs: number;
}

interface Entry {
  fails: number;
  /** 마지막 실패 시각 — 이 시점부터 blockMs 동안 잠긴다 */
  lastFailMs: number;
}

/**
 * 이 개수를 넘으면 `recordFail` 이 만료분을 한 번 훑어 지운다 (성능 검토 P10).
 *
 * ## 왜 필요한가 — "다시 오는 키" 전제가 IP 에서는 성립하지 않는다
 *
 * 아래 `blockedForMs` 는 **그 키로 다시 물어볼 때** 만료분을 지운다. 청소 타이머를
 * 두지 않으려는 설계이고, 키가 다시 온다는 전제 위에 서 있다. 그런데 실제 키는
 * **클라이언트 IP** 다(`server/login-guard.ts`) — 한 번 실패하고 다시 오지 않는 IP 는
 * 영원히 남는다. 로그인 스캐너는 IP 를 바꿔 가며 때리는 게 기본이라 정확히 그 패턴을
 * 만든다. NAS 의 node 프로세스는 재시작 없이 오래 살고, 컨테이너 RAM 은 넉넉하지 않다.
 *
 * **상한을 두고 오래된 것부터 버리는 방식(LRU)은 쓰지 않는다.** 그러면 공격자가
 * 쓰레기 키로 Map 을 채워 **정상 사용자의 잠금을 밀어낼 수 있다** — 잠금 장치가
 * 잠금을 푸는 수단이 된다. 만료된 것만 지우면 그 성질이 바뀌지 않는다.
 */
const SWEEP_THRESHOLD = 10_000;

export class AttemptLimiter {
  private readonly entries = new Map<string, Entry>();

  constructor(private readonly opts: AttemptLimitOptions) {}

  /**
   * 잠금이 풀린 항목을 전부 지운다. `recordFail` 이 가끔 부른다 (상환 비용).
   *
   * 지우는 기준은 `blockedForMs` 와 **같다** — 잠금 시간이 지났으면 횟수도 리셋이다.
   * 두 곳이 다른 기준을 쓰면 "청소가 사용자를 일찍 풀어주는" 버그가 된다.
   */
  private sweep(nowMs: number): void {
    for (const [key, e] of this.entries) {
      if (e.lastFailMs + this.opts.blockMs - nowMs <= 0) this.entries.delete(key);
    }
  }

  /**
   * 남은 잠금 시간(ms). 0 이면 시도해도 된다.
   *
   * 잠금이 풀린 항목은 여기서 지운다 — 따로 청소 타이머를 두지 않기 위해서다.
   */
  blockedForMs(key: string, nowMs: number): number {
    const e = this.entries.get(key);
    if (!e) return 0;

    const remain = e.lastFailMs + this.opts.blockMs - nowMs;
    if (remain <= 0) {
      // 잠금 시간이 지났으면 횟수도 함께 리셋한다.
      // 남겨두면 다음 실패 한 번에 곧바로 다시 잠겨 정상 사용자가 영구히 갇힌다.
      this.entries.delete(key);
      return 0;
    }
    return e.fails >= this.opts.maxFails ? remain : 0;
  }

  /** 실패를 기록한다. 반환값은 기록 후 남은 잠금 시간(ms). */
  recordFail(key: string, nowMs: number): number {
    // 먼저 만료를 정리해야 오래된 실패가 누적되지 않는다
    this.blockedForMs(key, nowMs);
    /**
     * 표가 너무 커졌으면 만료분을 한 번 훑는다. **새 키가 들어오기 직전에만** 본다 —
     * 표가 자라는 경로가 여기뿐이라, 조회(`blockedForMs`)에 비용을 얹지 않는다.
     */
    if (this.entries.size >= SWEEP_THRESHOLD && !this.entries.has(key)) this.sweep(nowMs);
    const e = this.entries.get(key) ?? { fails: 0, lastFailMs: nowMs };
    e.fails += 1;
    e.lastFailMs = nowMs;
    this.entries.set(key, e);
    return this.blockedForMs(key, nowMs);
  }

  /** 성공했으면 지운다 */
  reset(key: string): void {
    this.entries.delete(key);
  }

  /** 테스트·진단용 */
  get size(): number {
    return this.entries.size;
  }
}
