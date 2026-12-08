import { describe, expect, it } from 'vitest';
import {
  canEditMoney,
  canTransition,
  type DuesMemberState,
  dueLabel,
  duesContributionTargets,
  duesProgress,
  isOverdue,
} from './dues';

const m = (
  userId: string,
  amount: number,
  status: DuesMemberState['status'],
): DuesMemberState => ({ userId, amount, status });

describe('duesProgress', () => {
  it('아무도 안 냈으면 목표만 있다', () => {
    const p = duesProgress([m('a', 30_000, 'unpaid'), m('b', 30_000, 'unpaid')]);
    expect(p).toMatchObject({
      target: 60_000,
      collected: 0,
      outstanding: 60_000,
      pending: 0,
      total: 2,
      paidCount: 0,
      unpaidCount: 2,
      done: false,
    });
  });

  /**
   * **이 테스트가 이 파일의 핵심이다.** 토스는 이체 결과를 알려주지 않으므로
   * "보냈어요" 를 납부로 세면 그건 우리가 만들어낸 기록이다.
   */
  it('"보냈어요"(sent) 는 모인 돈에 넣지 않는다 — 확인 대기로만 센다', () => {
    const p = duesProgress([m('a', 30_000, 'sent'), m('b', 30_000, 'unpaid')]);
    expect(p.collected).toBe(0);
    expect(p.pending).toBe(30_000);
    expect(p.outstanding).toBe(60_000);
    expect(p.sentCount).toBe(1);
    expect(p.paidCount).toBe(0);
  });

  it('확인된 납부만 모인 돈이 된다', () => {
    const p = duesProgress([m('a', 30_000, 'paid'), m('b', 30_000, 'sent'), m('c', 20_000, 'unpaid')]);
    expect(p.collected).toBe(30_000);
    expect(p.pending).toBe(30_000);
    expect(p.outstanding).toBe(50_000);
    expect(p).toMatchObject({ paidCount: 1, sentCount: 1, unpaidCount: 1, total: 3 });
  });

  it('전원 확인되면 done', () => {
    const p = duesProgress([m('a', 10_000, 'paid'), m('b', 10_000, 'paid')]);
    expect(p.done).toBe(true);
    expect(p.outstanding).toBe(0);
  });

  /** 대상자가 없는 회비는 "완료" 가 아니다 — 아무것도 걷지 않은 상태다 */
  it('대상자가 없으면 done 이 아니다', () => {
    expect(duesProgress([]).done).toBe(false);
    expect(duesProgress([]).target).toBe(0);
  });

  /**
   * 금액을 줄인 뒤 더 많이 받은 경우 음수가 될 수 있다. 화면에 "미납 −5,000원" 이
   * 뜨면 읽는 사람이 해석할 수 없다 — 0 에서 멈춘다.
   */
  it('더 많이 걷혀도 미납이 음수가 되지 않는다', () => {
    const p = duesProgress([m('a', 10_000, 'paid'), m('b', 10_000, 'paid')]);
    expect(p.outstanding).toBe(0);
    // 금액이 서로 다른 경우에도 음수가 나오지 않는다
    expect(duesProgress([m('a', 1, 'paid')]).outstanding).toBe(0);
  });

  it('사람별 금액이 달라도 합이 맞는다', () => {
    const p = duesProgress([m('a', 30_000, 'paid'), m('b', 15_000, 'paid'), m('c', 5000, 'unpaid')]);
    expect(p.target).toBe(50_000);
    expect(p.collected).toBe(45_000);
    expect(p.outstanding).toBe(5000);
  });
});

describe('canTransition', () => {
  const owner = { isOwner: true, isSelf: false };
  const self = { isOwner: false, isSelf: true };
  const selfOwner = { isOwner: true, isSelf: true };
  const other = { isOwner: false, isSelf: false };

  it('본인은 자기 납부를 보냈어요로 바꿀 수 있다', () => {
    expect(canTransition('unpaid', 'sent', self, 'open')).toEqual({ allowed: true });
  });

  it('본인은 자기 "보냈어요" 를 취소할 수 있다', () => {
    expect(canTransition('sent', 'unpaid', self, 'open')).toEqual({ allowed: true });
  });

  /**
   * **이 금지가 기능의 근거다.** 본인이 확인까지 할 수 있으면 납부 확인이 자기
   * 신고가 되고, 총무 장부가 아무것도 보증하지 못한다.
   */
  it('본인은 자기 입금을 확인할 수 없다', () => {
    const r = canTransition('sent', 'paid', self, 'open');
    expect(r.allowed).toBe(false);
    if (r.allowed) throw new Error('unreachable');
    expect(r.reason).toMatch(/총무만/);
  });

  it('총무는 입금을 확인할 수 있다', () => {
    expect(canTransition('sent', 'paid', owner, 'open')).toEqual({ allowed: true });
  });

  /** 현금으로 받은 경우 — sent 를 거치지 않고 바로 확인 */
  it('총무는 미납에서 바로 확인으로 갈 수 있다', () => {
    expect(canTransition('unpaid', 'paid', owner, 'open')).toEqual({ allowed: true });
  });

  it('총무는 잘못 확인한 것을 되돌릴 수 있다', () => {
    expect(canTransition('paid', 'unpaid', owner, 'open')).toEqual({ allowed: true });
  });

  it('본인은 확인된 납부를 되돌릴 수 없다', () => {
    const r = canTransition('paid', 'unpaid', self, 'open');
    expect(r.allowed).toBe(false);
    if (r.allowed) throw new Error('unreachable');
    expect(r.reason).toMatch(/총무만 되돌릴/);
  });

  it('남의 납부 상태는 총무가 아니면 못 바꾼다', () => {
    const r = canTransition('unpaid', 'sent', other, 'open');
    expect(r.allowed).toBe(false);
    if (r.allowed) throw new Error('unreachable');
    expect(r.reason).toMatch(/내 납부 상태 또는 총무/);
  });

  it('총무는 남의 납부도 대신 표시할 수 있다', () => {
    expect(canTransition('unpaid', 'sent', owner, 'open')).toEqual({ allowed: true });
  });

  /** 종료된 회비는 아무도 바꿀 수 없다 — 총무도 포함 (다시 열고 고쳐야 한다) */
  it('종료된 회비는 총무도 바꿀 수 없다', () => {
    const r = canTransition('unpaid', 'paid', selfOwner, 'closed');
    expect(r.allowed).toBe(false);
    if (r.allowed) throw new Error('unreachable');
    expect(r.reason).toMatch(/종료된/);
  });

  it('같은 상태로 바꾸는 것은 거부한다 (의미 없는 쓰기를 막는다)', () => {
    expect(canTransition('paid', 'paid', owner, 'open').allowed).toBe(false);
  });
});

describe('canEditMoney', () => {
  it('아무도 안 냈으면 고칠 수 있다', () => {
    expect(canEditMoney([m('a', 10_000, 'unpaid'), m('b', 10_000, 'unpaid')])).toEqual({
      allowed: true,
    });
  });

  it('대상자가 없어도 고칠 수 있다', () => {
    expect(canEditMoney([]).allowed).toBe(true);
  });

  /**
   * 계좌를 고치면 이미 보낸 사람은 **옛 계좌로 보낸 것**이 되고 화면은 새 계좌를
   * 가리킨다 — 그 상태에서는 무엇이 맞는지 아무도 모른다.
   */
  it('누군가 보냈다고 표시만 해도 금액·계좌를 못 고친다', () => {
    const r = canEditMoney([m('a', 10_000, 'sent'), m('b', 10_000, 'unpaid')]);
    expect(r.allowed).toBe(false);
    if (r.allowed) throw new Error('unreachable');
    expect(r.reason).toMatch(/새 회비를 만들어/);
  });

  it('확인된 납부가 있으면 못 고친다', () => {
    expect(canEditMoney([m('a', 10_000, 'paid')]).allowed).toBe(false);
  });
});

describe('dueLabel', () => {
  it('마감일이 없으면 null', () => {
    expect(dueLabel(null, '2026-12-06')).toBeNull();
  });

  it('오늘이면 "오늘까지"', () => {
    expect(dueLabel('2026-12-06', '2026-12-06')).toBe('오늘까지');
  });

  it('내일이면 "내일까지"', () => {
    expect(dueLabel('2026-12-07', '2026-12-06')).toBe('내일까지');
  });

  it('남은 날은 일수로', () => {
    expect(dueLabel('2026-12-20', '2026-12-06')).toBe('14일 남음');
  });

  it('지난 날은 지난 일수로', () => {
    expect(dueLabel('2026-12-05', '2026-12-06')).toBe('1일 지남');
    expect(dueLabel('2026-12-01', '2026-12-06')).toBe('5일 지남');
  });

  /** 월·연 경계에서 날짜 산술이 깨지지 않아야 한다 */
  it('월을 넘어도 맞는다', () => {
    expect(dueLabel('2027-01-01', '2026-12-31')).toBe('내일까지');
    expect(dueLabel('2026-12-31', '2027-01-01')).toBe('1일 지남');
  });

  it('모양이 틀린 날짜는 null (화면이 깨지지 않게)', () => {
    expect(dueLabel('이상한값', '2026-12-06')).toBeNull();
  });
});

describe('isOverdue', () => {
  it('마감일이 없으면 지나지 않았다', () => {
    expect(isOverdue(null, '2026-12-06')).toBe(false);
  });

  /** 마감일 **당일은 지나지 않았다** — 그날 자정까지는 낼 수 있어야 한다 */
  it('마감 당일은 지난 것이 아니다', () => {
    expect(isOverdue('2026-12-06', '2026-12-06')).toBe(false);
  });

  it('하루라도 지나면 지난 것', () => {
    expect(isOverdue('2026-12-05', '2026-12-06')).toBe(true);
  });

  it('아직 남았으면 아니다', () => {
    expect(isOverdue('2026-12-20', '2026-12-06')).toBe(false);
  });
});

/* ────────────────────────── 정산 반영 (0017) ────────────────────────── */

describe('duesContributionTargets', () => {
  /**
   * **이 테스트가 지키는 것이 이 기능의 전부다.** 잘못 고르면 받지도 않은 돈이
   * 잔액에서 빠지거나(= 확인 안 된 납부를 센 경우), 뜻 없는 기록이 생긴다.
   */
  it('입금 확인(paid)된 사람만 반영한다', () => {
    const out = duesContributionTargets(
      [m('a', 30_000, 'paid'), m('b', 30_000, 'sent'), m('c', 30_000, 'unpaid')],
      'owner',
    );
    expect(out).toEqual([{ fromUser: 'a', amount: 30_000 }]);
  });

  /**
   * `sent` 는 본인이 "보냈다" 고 말한 것일 뿐 총무가 확인하지 않았다. 토스는 이체
   * 결과를 알려주지 않으므로 확인은 사람만 할 수 있다 — `duesProgress` 가 `collected`
   * 에 `sent` 를 더하지 않는 것과 같은 규칙이고, 스모크도 같은 것을 못 박는다.
   */
  it('"보냈어요"(sent)는 반영하지 않는다', () => {
    expect(duesContributionTargets([m('a', 10_000, 'sent')], 'owner')).toEqual([]);
  });

  /** 받는 사람 본인의 몫은 `from === to` 라 뜻이 없고 `addContribution` 도 거부한다 */
  it('받는 사람 자신은 건너뛴다', () => {
    const out = duesContributionTargets([m('a', 30_000, 'paid'), m('owner', 30_000, 'paid')], 'owner');
    expect(out).toEqual([{ fromUser: 'a', amount: 30_000 }]);
  });

  it('대상이 없으면 빈 배열', () => {
    expect(duesContributionTargets([], 'owner')).toEqual([]);
    expect(duesContributionTargets([m('owner', 30_000, 'paid')], 'owner')).toEqual([]);
  });

  /** 사람마다 금액이 다를 수 있다 (대상자별 금액은 행에 따로 있다) */
  it('각자의 금액을 그대로 쓴다', () => {
    const out = duesContributionTargets([m('a', 30_000, 'paid'), m('b', 50_000, 'paid')], 'owner');
    expect(out).toEqual([
      { fromUser: 'a', amount: 30_000 },
      { fromUser: 'b', amount: 50_000 },
    ]);
  });

  it('0원 이하는 적지 않는다', () => {
    expect(duesContributionTargets([m('a', 0, 'paid')], 'owner')).toEqual([]);
  });
});
