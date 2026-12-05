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

export class AttemptLimiter {
  private readonly entries = new Map<string, Entry>();

  constructor(private readonly opts: AttemptLimitOptions) {}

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
