import { describe, expect, it } from 'vitest';
import {
  activeOnly,
  computeShares,
  minimalTransfers,
  netBalances,
  SettlementError,
  summarize,
  type Transfer,
  type UserId,
} from './settlement';

/**
 * 계획서 11-1 의 T1~T14 대응 테스트.
 * userId 는 사전순 tie-break 를 확인할 수 있도록 의도적으로 a < b < c … 로 둔다.
 */
const A = 'u-a';
const B = 'u-b';
const C = 'u-c';
const D = 'u-d';
const E = 'u-e';

const equal = (amountBase: number, members: UserId[], payer: UserId) =>
  computeShares({
    amountBase,
    method: 'equal',
    participants: members.map((userId) => ({ userId })),
    payerUserId: payer,
  });

const sum = (m: Map<UserId, number>) => [...m.values()].reduce((a, b) => a + b, 0);

describe('T1 3인 균등 10,000원', () => {
  it('결제자가 잔여 1원을 부담하고 합계가 정확히 일치한다', () => {
    const { shares } = equal(10_000, [A, B, C], A);
    expect(shares.get(A)).toBe(3_334);
    expect(shares.get(B)).toBe(3_333);
    expect(shares.get(C)).toBe(3_333);
    expect(sum(shares)).toBe(10_000);
  });

  it('결제자가 B면 잔여 1원은 B가 부담한다', () => {
    const { shares } = equal(10_000, [A, B, C], B);
    expect(shares.get(B)).toBe(3_334);
    expect(shares.get(A)).toBe(3_333);
    expect(sum(shares)).toBe(10_000);
  });
});

describe('T2 잔여가 2 이상인 경우', () => {
  it('10,001원 / 3인 → 결제자 우선으로 1원씩 배분', () => {
    const { shares, explain } = equal(10_001, [A, B, C], A);
    expect(shares.get(A)).toBe(3_334);
    expect(shares.get(B)).toBe(3_334);
    expect(shares.get(C)).toBe(3_333);
    expect(sum(shares)).toBe(10_001);
    expect(explain).toContain('잔여 2');
  });

  it('7원 / 5인 → 5명 중 2명만 1원씩 더 낸다', () => {
    const { shares } = equal(7, [A, B, C, D, E], C);
    expect(sum(shares)).toBe(7);
    expect([...shares.values()].filter((v) => v === 2)).toHaveLength(2);
    expect(shares.get(C)).toBe(2); // 결제자 우선
  });
});

describe('T3 결정성', () => {
  it('같은 입력을 100번 계산해도 결과가 동일하다', () => {
    const first = JSON.stringify([...equal(100_003, [A, B, C, D, E], D).shares]);
    for (let i = 0; i < 100; i += 1) {
      expect(JSON.stringify([...equal(100_003, [A, B, C, D, E], D).shares])).toBe(first);
    }
  });

  it('참가자 배열 순서가 바뀌어도 결과가 동일하다', () => {
    const a = equal(10_001, [A, B, C], A).shares;
    const b = equal(10_001, [C, A, B], A).shares;
    expect([...a].sort()).toEqual([...b].sort());
  });
});

describe('T4 일부 멤버 제외', () => {
  it('5인 여행에서 4명만 분담하면 제외자는 share가 없다', () => {
    const { shares } = equal(40_000, [A, B, C, D], A);
    expect(shares.has(E)).toBe(false);
    expect(shares.size).toBe(4);
    expect(sum(shares)).toBe(40_000);
    expect(shares.get(A)).toBe(10_000);
  });

  it('weight 0 은 분담 대상에서 제외된다', () => {
    const { shares } = computeShares({
      amountBase: 30_000,
      method: 'weight',
      participants: [
        { userId: A, weight: 1 },
        { userId: B, weight: 1 },
        { userId: C, weight: 0 },
      ],
      payerUserId: A,
    });
    expect(shares.has(C)).toBe(false);
    expect(shares.get(A)).toBe(15_000);
    expect(sum(shares)).toBe(30_000);
  });
});

describe('T5 가중/비율 분담', () => {
  it('2:1:1 가중 → 총액을 정확히 소진한다', () => {
    const { shares } = computeShares({
      amountBase: 10_000,
      method: 'weight',
      participants: [
        { userId: A, weight: 2 },
        { userId: B, weight: 1 },
        { userId: C, weight: 1 },
      ],
      payerUserId: A,
    });
    expect(shares.get(A)).toBe(5_000);
    expect(shares.get(B)).toBe(2_500);
    expect(shares.get(C)).toBe(2_500);
    expect(sum(shares)).toBe(10_000);
  });

  it('나누어 떨어지지 않는 가중치도 합계가 일치한다', () => {
    const { shares } = computeShares({
      amountBase: 10_000,
      method: 'weight',
      participants: [
        { userId: A, weight: 1 },
        { userId: B, weight: 1 },
        { userId: C, weight: 1 },
        { userId: D, weight: 4 },
      ],
      payerUserId: B,
    });
    expect(sum(shares)).toBe(10_000);
    expect(shares.get(D)).toBe(5_714); // floor(10000*4/7)=5714
  });

  it('percent 합계가 100이 아니면 거부한다', () => {
    expect(() =>
      computeShares({
        amountBase: 10_000,
        method: 'percent',
        participants: [
          { userId: A, weight: 50 },
          { userId: B, weight: 40 },
        ],
        payerUserId: A,
      }),
    ).toThrow(SettlementError);
  });

  it('percent 50/30/20 은 정상 처리된다', () => {
    const { shares } = computeShares({
      amountBase: 10_000,
      method: 'percent',
      participants: [
        { userId: A, weight: 50 },
        { userId: B, weight: 30 },
        { userId: C, weight: 20 },
      ],
      payerUserId: A,
    });
    expect(shares.get(A)).toBe(5_000);
    expect(shares.get(B)).toBe(3_000);
    expect(shares.get(C)).toBe(2_000);
  });
});

describe('T6 직접 입력', () => {
  it('합계가 총액과 다르면 저장을 거부한다', () => {
    expect(() =>
      computeShares({
        amountBase: 10_000,
        method: 'exact',
        participants: [
          { userId: A, exact: 5_000 },
          { userId: B, exact: 4_000 },
        ],
        payerUserId: A,
      }),
    ).toThrow(/합계가 총액과 다릅니다/);
  });

  it('합계가 맞으면 그대로 저장한다', () => {
    const { shares } = computeShares({
      amountBase: 10_000,
      method: 'exact',
      participants: [
        { userId: A, exact: 7_000 },
        { userId: B, exact: 3_000 },
        { userId: C, exact: 0 },
      ],
      payerUserId: A,
    });
    expect(shares.get(A)).toBe(7_000);
    expect(shares.has(C)).toBe(false);
    expect(sum(shares)).toBe(10_000);
  });
});

describe('T7 결제자가 여러 명', () => {
  it('순잔액의 총합은 항상 0이다', () => {
    const members = [A, B, C];
    const expenses = [
      { payerUserId: A, amountBase: 30_000 },
      { payerUserId: B, amountBase: 15_000 },
      { payerUserId: C, amountBase: 6_000 },
    ];
    const shares = expenses.flatMap((e) =>
      [...equal(e.amountBase, members, e.payerUserId).shares].map(([userId, shareAmount]) => ({
        userId,
        shareAmount,
      })),
    );
    const net = netBalances({ members, expenses, shares });
    expect(sum(net)).toBe(0);
    expect(net.get(A)).toBeGreaterThan(0);
    expect(net.get(C)).toBeLessThan(0);
  });
});

describe('T8 최소 송금 건수', () => {
  it('5인이면 송금은 4건 이하다', () => {
    const net = new Map<UserId, number>([
      [A, 40_000],
      [B, 25_000],
      [C, -30_000],
      [D, -20_000],
      [E, -15_000],
    ]);
    const transfers = minimalTransfers(net);
    expect(transfers.length).toBeLessThanOrEqual(4);
    expect(totalOf(transfers)).toBe(65_000);
    expectConsistent(net, transfers);
  });

  it('한 사람이 전부 결제한 흔한 경우는 n-1건이 된다', () => {
    const net = new Map<UserId, number>([
      [A, 30_000],
      [B, -10_000],
      [C, -10_000],
      [D, -10_000],
    ]);
    const transfers = minimalTransfers(net);
    expect(transfers).toHaveLength(3);
    expect(transfers.every((t) => t.to === A)).toBe(true);
  });

  it('아무도 빚이 없으면 송금이 없다', () => {
    expect(minimalTransfers(new Map([[A, 0], [B, 0]]))).toEqual([]);
  });
});

describe('T9 부분 정산 후 재계산', () => {
  it('확인 완료된 송금만 순잔액에 반영된다', () => {
    const members = [A, B, C];
    const expenses = [{ payerUserId: A, amountBase: 30_000 }];
    const shares = [...equal(30_000, members, A).shares].map(([userId, shareAmount]) => ({
      userId,
      shareAmount,
    }));

    const before = netBalances({ members, expenses, shares });
    expect(before.get(A)).toBe(20_000);

    const after = netBalances({
      members,
      expenses,
      shares,
      confirmedTransfers: [{ fromUser: B, toUser: A, amount: 10_000 }],
    });
    expect(after.get(A)).toBe(10_000);
    expect(after.get(B)).toBe(0);
    expect(after.get(C)).toBe(-10_000);
    expect(sum(after)).toBe(0);

    const transfers = minimalTransfers(after);
    expect(transfers).toEqual([{ from: C, to: A, amount: 10_000 }]);
  });

  it('전액 정산되면 송금 목록이 비고 settled=true 가 된다', () => {
    const members = [A, B];
    const expenses = [{ payerUserId: A, amountBase: 10_000 }];
    const shares = [...equal(10_000, members, A).shares].map(([userId, shareAmount]) => ({
      userId,
      shareAmount,
    }));
    const s = summarize({
      members,
      expenses,
      shares,
      confirmedTransfers: [{ fromUser: B, toUser: A, amount: 5_000 }],
    });
    expect(s.transfers).toEqual([]);
    expect(s.settled).toBe(true);
  });
});

describe('T10 반올림 단위', () => {
  it('100원 단위로 맞추고 오차는 최대 채권자가 흡수한다', () => {
    const net = new Map<UserId, number>([
      [A, 33_367],
      [B, -16_684],
      [C, -16_683],
    ]);
    const transfers = minimalTransfers(net, 100);
    for (const t of transfers) expect(t.amount % 100).toBe(0);
    // 채무자가 내는 총액과 채권자가 받는 총액이 일치해야 한다
    expectConsistent(net, transfers, 100);
  });

  it('1,000원 단위에서 소액 잔액은 정산 대상에서 사라진다', () => {
    const net = new Map<UserId, number>([
      [A, 400],
      [B, -400],
    ]);
    expect(minimalTransfers(net, 1_000)).toEqual([]);
  });

  it('반올림 단위가 0 이하면 거부한다', () => {
    expect(() => minimalTransfers(new Map([[A, 1]]), 0)).toThrow(SettlementError);
  });
});

describe('T11 삭제된 지출', () => {
  it('activeOnly 가 soft delete 행을 완전히 걷어낸다', () => {
    const rows = [
      { payerUserId: A, amountBase: 10_000, deletedAt: null },
      { payerUserId: A, amountBase: 99_000, deletedAt: new Date('2026-07-29') },
      { payerUserId: B, amountBase: 5_000 },
    ];
    const active = activeOnly(rows);
    expect(active).toHaveLength(2);
    expect(active.reduce((a, e) => a + e.amountBase, 0)).toBe(15_000);
  });
});

describe('T12 탈퇴 멤버', () => {
  it('탈퇴한 멤버도 과거 지출의 정산 대상으로 남는다', () => {
    const members = [A, B, C]; // C는 이후 탈퇴했지만 정산에는 포함
    const expenses = [{ payerUserId: A, amountBase: 30_000 }];
    const shares = [...equal(30_000, members, A).shares].map(([userId, shareAmount]) => ({
      userId,
      shareAmount,
    }));
    const s = summarize({ members, expenses, shares });
    expect(s.members.find((m) => m.userId === C)?.owed).toBe(10_000);
    expect(s.transfers.some((t) => t.from === C)).toBe(true);
  });
});

describe('요약 값', () => {
  it('총액·평균·개인별 paid/owed/net 이 맞물린다', () => {
    const members = [A, B, C, D];
    const expenses = [
      { payerUserId: A, amountBase: 120_000 },
      { payerUserId: B, amountBase: 40_000 },
    ];
    const shares = [
      ...[...equal(120_000, members, A).shares],
      ...[...equal(40_000, members, B).shares],
    ].map(([userId, shareAmount]) => ({ userId, shareAmount }));

    const s = summarize({ members, expenses, shares });
    expect(s.total).toBe(160_000);
    expect(s.average).toBe(40_000);
    expect(s.members.find((m) => m.userId === A)?.paid).toBe(120_000);
    expect(s.members.find((m) => m.userId === A)?.net).toBe(80_000);
    expect(s.members.every((m) => m.paid - m.owed === m.net)).toBe(true);
    expect(s.members.reduce((a, m) => a + m.net, 0)).toBe(0);
  });
});

describe('입력 방어', () => {
  it('금액이 0 이하면 거부한다', () => {
    expect(() => equal(0, [A, B], A)).toThrow(SettlementError);
    expect(() => equal(-100, [A, B], A)).toThrow(SettlementError);
  });

  it('소수 금액은 거부한다 (최소 단위 정수만 허용)', () => {
    expect(() => equal(100.5, [A, B], A)).toThrow(/정수/);
  });

  it('분담 대상이 비면 거부한다', () => {
    expect(() => equal(1_000, [], A)).toThrow(/분담 대상이 없습니다/);
  });

  it('분담 대상 중복은 거부한다', () => {
    expect(() => equal(1_000, [A, A], A)).toThrow(/중복/);
  });
});

/* ── 테스트 보조 ── */

function totalOf(transfers: Transfer[]): number {
  return transfers.reduce((a, t) => a + t.amount, 0);
}

/** 송금 목록을 적용하면 모든 잔액이 (반올림 오차 범위에서) 해소되는지 확인 */
function expectConsistent(net: Map<UserId, number>, transfers: Transfer[], unit = 1): void {
  const after = new Map(net);
  for (const t of transfers) {
    after.set(t.from, (after.get(t.from) ?? 0) + t.amount);
    after.set(t.to, (after.get(t.to) ?? 0) - t.amount);
  }
  for (const [, v] of after) expect(Math.abs(v)).toBeLessThan(unit);
}
