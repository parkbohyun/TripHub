import { describe, expect, it } from 'vitest';
import { AttemptLimiter } from './attempt-limit';

const OPTS = { maxFails: 3, blockMs: 60_000 };
const T = 1_000_000; // 임의의 고정 시각 — 실제 시계에 의존하지 않는다

describe('AttemptLimiter', () => {
  it('처음에는 잠기지 않는다', () => {
    const l = new AttemptLimiter(OPTS);
    expect(l.blockedForMs('ip', T)).toBe(0);
  });

  it('maxFails 직전까지는 통과시킨다', () => {
    const l = new AttemptLimiter(OPTS);
    l.recordFail('ip', T);
    l.recordFail('ip', T);
    expect(l.blockedForMs('ip', T)).toBe(0);
  });

  it('maxFails 에 도달하면 잠근다', () => {
    const l = new AttemptLimiter(OPTS);
    l.recordFail('ip', T);
    l.recordFail('ip', T);
    expect(l.recordFail('ip', T)).toBe(60_000);
    expect(l.blockedForMs('ip', T)).toBe(60_000);
  });

  it('잠긴 뒤 시간이 지나면서 남은 시간이 줄어든다', () => {
    const l = new AttemptLimiter(OPTS);
    for (let i = 0; i < 3; i++) l.recordFail('ip', T);
    expect(l.blockedForMs('ip', T + 20_000)).toBe(40_000);
  });

  it('blockMs 가 지나면 풀린다 (경계 포함)', () => {
    const l = new AttemptLimiter(OPTS);
    for (let i = 0; i < 3; i++) l.recordFail('ip', T);
    // 정확히 blockMs 지난 순간은 이미 풀린 것으로 본다
    expect(l.blockedForMs('ip', T + 60_000)).toBe(0);
  });

  it('풀리면 실패 횟수도 함께 리셋된다', () => {
    const l = new AttemptLimiter(OPTS);
    for (let i = 0; i < 3; i++) l.recordFail('ip', T);
    l.blockedForMs('ip', T + 60_000); // 만료 정리

    // 여기서 횟수가 남아 있으면 한 번 실패에 곧바로 다시 잠겨 영구히 갇힌다
    expect(l.recordFail('ip', T + 60_000)).toBe(0);
    expect(l.blockedForMs('ip', T + 60_000)).toBe(0);
  });

  it('마지막 실패 시각을 기준으로 잠금이 연장된다', () => {
    const l = new AttemptLimiter(OPTS);
    for (let i = 0; i < 3; i++) l.recordFail('ip', T);
    // 잠긴 상태에서 또 시도해 실패하면 그 시점부터 다시 blockMs
    l.recordFail('ip', T + 30_000);
    expect(l.blockedForMs('ip', T + 30_000)).toBe(60_000);
  });

  it('키가 다르면 서로 영향을 주지 않는다', () => {
    const l = new AttemptLimiter(OPTS);
    for (let i = 0; i < 3; i++) l.recordFail('a', T);
    expect(l.blockedForMs('a', T)).toBe(60_000);
    expect(l.blockedForMs('b', T)).toBe(0);
  });

  it('성공하면 리셋된다', () => {
    const l = new AttemptLimiter(OPTS);
    for (let i = 0; i < 3; i++) l.recordFail('ip', T);
    l.reset('ip');
    expect(l.blockedForMs('ip', T)).toBe(0);
    expect(l.size).toBe(0);
  });

  it('만료된 항목은 조회할 때 정리된다 (메모리 누적 방지)', () => {
    const l = new AttemptLimiter(OPTS);
    l.recordFail('ip', T);
    expect(l.size).toBe(1);
    l.blockedForMs('ip', T + 60_001);
    expect(l.size).toBe(0);
  });

  it('오래된 실패는 누적되지 않는다', () => {
    const l = new AttemptLimiter(OPTS);
    // 잠금 시간보다 긴 간격으로 띄엄띄엄 실패하면 잠기지 않아야 한다
    l.recordFail('ip', T);
    l.recordFail('ip', T + 70_000);
    l.recordFail('ip', T + 140_000);
    expect(l.blockedForMs('ip', T + 140_000)).toBe(0);
  });

  /**
   * 다시 오지 않는 키(= IP 를 바꿔 가며 때리는 스캐너)가 표를 무한히 키우지 않는지.
   * 조회로만 정리하는 설계는 "키가 다시 온다" 를 전제하는데 IP 는 그렇지 않다.
   */
  it('다시 오지 않는 키가 쌓여도 만료되면 정리된다', () => {
    const l = new AttemptLimiter(OPTS);
    for (let i = 0; i < 10_000; i++) l.recordFail(`ip-${i}`, T);
    expect(l.size).toBe(10_000);

    // 전부 만료된 뒤 새 키가 들어오면 그 시점에 한 번 훑는다
    l.recordFail('late', T + 60_001);
    expect(l.size).toBe(1);
  });

  it('정리가 아직 안 잠긴 항목을 지우지는 않는다', () => {
    const l = new AttemptLimiter(OPTS);
    for (let i = 0; i < 9_999; i++) l.recordFail(`old-${i}`, T);
    // 임계치 직전에 **최근** 실패를 하나 넣어 청소를 유발한다
    l.recordFail('fresh', T + 59_000);
    l.recordFail('trigger', T + 60_001);

    // 만료된 9,999개는 사라지고, 아직 유효한 둘은 남는다
    expect(l.size).toBe(2);
    expect(l.blockedForMs('fresh', T + 60_001)).toBe(0); // 1회 실패라 잠기진 않는다
  });
});
