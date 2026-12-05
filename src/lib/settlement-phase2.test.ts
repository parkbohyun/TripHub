import { describe, expect, it } from 'vitest';
import {
  minimalTransfers,
  netBalances,
  primaryPayer,
  resolvePayers,
  SettlementError,
  summarize,
  transfersVia,
  type UserId,
} from './settlement';

/**
 * Phase 2 — 다중 결제자 · 보낸 돈(회비) · 정산 받을 사람 지정.
 *
 * 기존 `settlement.test.ts` 는 건드리지 않는다. 그 파일은 계획서 T1~T14 와 1:1로 묶여 있어서
 * 새 기능을 끼워 넣으면 어느 테스트가 어느 규칙을 지키는지 알 수 없게 된다.
 */
const A = 'u-a';
const B = 'u-b';
const C = 'u-c';
const D = 'u-d';

const netOf = (m: Map<UserId, number>) => Object.fromEntries(m);
const sumNet = (m: Map<UserId, number>) => [...m.values()].reduce((a, b) => a + b, 0);

/* ─────────────────────── 다중 결제자 ─────────────────────── */

describe('resolvePayers', () => {
  it('목록이 없으면 대표 결제자가 전액을 낸 것으로 본다', () => {
    expect(resolvePayers({ payerUserId: A, amountBase: 30_000 })).toEqual([
      { userId: A, paidAmount: 30_000 },
    ]);
  });

  it('빈 배열도 단일 결제자와 같게 다룬다', () => {
    expect(resolvePayers({ payerUserId: A, amountBase: 100, payers: [] })).toEqual([
      { userId: A, paidAmount: 100 },
    ]);
  });

  it('합계가 총액과 같으면 그대로 돌려준다', () => {
    const payers = [
      { userId: A, paidAmount: 20_000 },
      { userId: B, paidAmount: 10_000 },
    ];
    expect(resolvePayers({ payerUserId: A, amountBase: 30_000, payers })).toEqual(payers);
  });

  it('합계가 총액과 다르면 거부한다 — 조용히 맞추지 않는다', () => {
    expect(() =>
      resolvePayers({
        payerUserId: A,
        amountBase: 30_000,
        payers: [
          { userId: A, paidAmount: 20_000 },
          { userId: B, paidAmount: 9_000 },
        ],
      }),
    ).toThrow(SettlementError);
  });

  it('0원·음수 결제는 거부한다', () => {
    expect(() =>
      resolvePayers({
        payerUserId: A,
        amountBase: 10_000,
        payers: [
          { userId: A, paidAmount: 10_000 },
          { userId: B, paidAmount: 0 },
        ],
      }),
    ).toThrow(SettlementError);
  });

  it('같은 사람이 두 번 들어가면 거부한다', () => {
    expect(() =>
      resolvePayers({
        payerUserId: A,
        amountBase: 10_000,
        payers: [
          { userId: A, paidAmount: 5_000 },
          { userId: A, paidAmount: 5_000 },
        ],
      }),
    ).toThrow(SettlementError);
  });

  it('소수 금액은 거부한다 (최소 화폐 단위 정수만)', () => {
    expect(() =>
      resolvePayers({
        payerUserId: A,
        amountBase: 100,
        payers: [{ userId: A, paidAmount: 100.5 }],
      }),
    ).toThrow(SettlementError);
  });
});

describe('primaryPayer', () => {
  it('가장 많이 낸 사람을 고른다', () => {
    expect(
      primaryPayer([
        { userId: A, paidAmount: 10_000 },
        { userId: B, paidAmount: 20_000 },
      ]),
    ).toBe(B);
  });

  it('동액이면 userId 사전순 — 같은 입력은 항상 같은 결과다', () => {
    const payers = [
      { userId: B, paidAmount: 15_000 },
      { userId: A, paidAmount: 15_000 },
    ];
    expect(primaryPayer(payers)).toBe(A);
    expect(primaryPayer([...payers].reverse())).toBe(A);
  });

  it('원본 배열을 바꾸지 않는다', () => {
    const payers = [
      { userId: A, paidAmount: 1_000 },
      { userId: B, paidAmount: 9_000 },
    ];
    primaryPayer(payers);
    expect(payers[0]!.userId).toBe(A);
  });
});

describe('다중 결제자 순잔액', () => {
  it('낸 사람 각자에게 낸 만큼 잡힌다', () => {
    const net = netBalances({
      members: [A, B, C],
      expenses: [
        {
          payerUserId: A,
          amountBase: 30_000,
          payers: [
            { userId: A, paidAmount: 20_000 },
            { userId: B, paidAmount: 10_000 },
          ],
        },
      ],
      shares: [
        { userId: A, shareAmount: 10_000 },
        { userId: B, shareAmount: 10_000 },
        { userId: C, shareAmount: 10_000 },
      ],
    });

    expect(netOf(net)).toEqual({ [A]: 10_000, [B]: 0, [C]: -10_000 });
    expect(sumNet(net)).toBe(0);
  });

  it('결제자를 나눠도 순잔액 총합은 0 이다', () => {
    const net = netBalances({
      members: [A, B, C, D],
      expenses: [
        {
          payerUserId: C,
          amountBase: 100_001,
          payers: [
            { userId: C, paidAmount: 50_001 },
            { userId: D, paidAmount: 50_000 },
          ],
        },
      ],
      shares: [
        { userId: A, shareAmount: 25_001 },
        { userId: B, shareAmount: 25_000 },
        { userId: C, shareAmount: 25_000 },
        { userId: D, shareAmount: 25_000 },
      ],
    });
    expect(sumNet(net)).toBe(0);
  });

  it('summarize 의 paid 도 사람별로 쪼개진다', () => {
    const s = summarize({
      members: [A, B],
      expenses: [
        {
          payerUserId: A,
          amountBase: 10_000,
          payers: [
            { userId: A, paidAmount: 6_000 },
            { userId: B, paidAmount: 4_000 },
          ],
        },
      ],
      shares: [
        { userId: A, shareAmount: 5_000 },
        { userId: B, shareAmount: 5_000 },
      ],
    });
    expect(s.members.find((m) => m.userId === A)!.paid).toBe(6_000);
    expect(s.members.find((m) => m.userId === B)!.paid).toBe(4_000);
    expect(s.total).toBe(10_000);
  });
});

/* ─────────────────────── 보낸 돈 (회비·선입금) ─────────────────────── */

describe('보낸 돈 — 회비를 미리 모으는 경우', () => {
  /**
   * 회비는 새로운 계산 규칙이 아니다. "미리 보낸 돈" 이고, 기존 엔진은 확정된 송금을
   * 이미 순잔액에 반영한다. 이 테스트는 그 사실을 고정한다 — 회비용 별도 경로를 만들면
   * 정산 규칙이 두 벌이 되고 그게 분쟁거리가 된다.
   */
  it('부족분만 남는다 — 회비보다 지출이 크면 차액만 정산된다', () => {
    // B·C 가 총무 A 에게 30,000 씩 미리 보냈고(회비 60,000), A 가 90,000 을 썼다
    const net = netBalances({
      members: [A, B, C],
      expenses: [{ payerUserId: A, amountBase: 90_000 }],
      shares: [
        { userId: A, shareAmount: 30_000 },
        { userId: B, shareAmount: 30_000 },
        { userId: C, shareAmount: 30_000 },
      ],
      confirmedTransfers: [
        { fromUser: B, toUser: A, amount: 30_000 },
        { fromUser: C, toUser: A, amount: 30_000 },
      ],
    });

    // 회비로 각자 몫을 이미 냈으므로 더 보낼 돈이 없다
    expect(netOf(net)).toEqual({ [A]: 0, [B]: 0, [C]: 0 });
    expect(minimalTransfers(net)).toEqual([]);
  });

  it('회비가 남으면 환급 송금이 생긴다 (총무 → 멤버)', () => {
    // 각 30,000 씩 걷었는데(60,000) 60,000 중 45,000 만 썼다
    const net = netBalances({
      members: [A, B, C],
      expenses: [{ payerUserId: A, amountBase: 45_000 }],
      shares: [
        { userId: A, shareAmount: 15_000 },
        { userId: B, shareAmount: 15_000 },
        { userId: C, shareAmount: 15_000 },
      ],
      confirmedTransfers: [
        { fromUser: B, toUser: A, amount: 30_000 },
        { fromUser: C, toUser: A, amount: 30_000 },
      ],
    });

    /**
     * A 는 60,000 을 걷어 45,000 을 썼다. 남은 15,000 이 그대로 돌려줄 돈은 **아니다** —
     * A 의 몫 15,000 은 A 가 내야 하는 돈이므로 걷은 돈에서 빠지지 않는다.
     * B·C 는 각각 몫 15,000 에 30,000 을 냈으니 15,000 씩 돌려받고, A 가 30,000 을 토해낸다.
     */
    expect(net.get(A)).toBe(-30_000);
    expect(net.get(B)).toBe(15_000);
    expect(net.get(C)).toBe(15_000);

    const transfers = minimalTransfers(net);
    expect(transfers.every((t) => t.from === A)).toBe(true);
    expect(transfers.reduce((s, t) => s + t.amount, 0)).toBe(30_000);
  });

  it('회비가 부족하면 모자란 만큼만 더 보낸다', () => {
    const net = netBalances({
      members: [A, B],
      expenses: [{ payerUserId: A, amountBase: 100_000 }],
      shares: [
        { userId: A, shareAmount: 50_000 },
        { userId: B, shareAmount: 50_000 },
      ],
      confirmedTransfers: [{ fromUser: B, toUser: A, amount: 20_000 }],
    });
    expect(minimalTransfers(net)).toEqual([{ from: B, to: A, amount: 30_000 }]);
  });

  it('보낸 돈과 결제한 돈을 요약에서 구분해 보여준다', () => {
    const s = summarize({
      members: [A, B],
      expenses: [{ payerUserId: A, amountBase: 10_000 }],
      shares: [
        { userId: A, shareAmount: 5_000 },
        { userId: B, shareAmount: 5_000 },
      ],
      confirmedTransfers: [{ fromUser: B, toUser: A, amount: 5_000 }],
    });

    const a = s.members.find((m) => m.userId === A)!;
    const b = s.members.find((m) => m.userId === B)!;
    expect(a.paid).toBe(10_000);
    expect(a.sent).toBe(0);
    expect(a.received).toBe(5_000);
    expect(b.paid).toBe(0); // 결제한 건 없다
    expect(b.sent).toBe(5_000); // 보낸 건 있다
    expect(a.net + b.net).toBe(0);
    expect(s.settled).toBe(true);
  });
});

/* ─────────────────────── 정산 받을 사람 지정 ─────────────────────── */

describe('transfersVia — 한 사람에게 모으기', () => {
  const net4 = () =>
    netBalances({
      members: [A, B, C, D],
      expenses: [{ payerUserId: A, amountBase: 40_000 }],
      shares: [
        { userId: A, shareAmount: 10_000 },
        { userId: B, shareAmount: 10_000 },
        { userId: C, shareAmount: 10_000 },
        { userId: D, shareAmount: 10_000 },
      ],
    });

  it('보낼 사람은 전원 허브에게 보낸다', () => {
    const t = transfersVia(net4(), A);
    expect(t).toEqual([
      { from: B, to: A, amount: 10_000 },
      { from: C, to: A, amount: 10_000 },
      { from: D, to: A, amount: 10_000 },
    ]);
  });

  it('허브가 채권자가 아니어도 된다 — 받을 사람에게 허브가 보낸다', () => {
    // B 를 허브로 고르면: C·D 는 B 에게, B 는 A 에게
    const t = transfersVia(net4(), B);
    expect(t).toEqual([
      { from: B, to: A, amount: 30_000 },
      { from: C, to: B, amount: 10_000 },
      { from: D, to: B, amount: 10_000 },
    ]);
  });

  /**
   * 허브를 거치면 허브가 받은 돈과 보낸 돈이 같지 **않다** — 차액이 정확히 허브 자신의
   * 잔액이어야 한다. B 가 10,000 을 내야 하는 상황이면 20,000 을 받아 30,000 을 보낸다.
   * 이 등식이 깨지면 허브가 남의 돈을 더 내거나 챙기게 된다.
   */
  it('허브의 보낸 합 − 받은 합 = 허브 자신이 내야 할 돈', () => {
    const net = net4();
    const t = transfersVia(net, B);
    const into = t.filter((x) => x.to === B).reduce((s, x) => s + x.amount, 0);
    const outOf = t.filter((x) => x.from === B).reduce((s, x) => s + x.amount, 0);
    expect(outOf - into).toBe(-net.get(B)!);
  });

  it('허브가 채권자면 받은 합 − 보낸 합 = 허브가 받을 돈', () => {
    const net = net4();
    const t = transfersVia(net, A); // A 는 +30,000
    const into = t.filter((x) => x.to === A).reduce((s, x) => s + x.amount, 0);
    const outOf = t.filter((x) => x.from === A).reduce((s, x) => s + x.amount, 0);
    expect(into - outOf).toBe(net.get(A)!);
  });

  it('모든 송금에 허브가 한쪽으로 들어간다', () => {
    const t = transfersVia(net4(), C);
    expect(t.every((x) => x.from === C || x.to === C)).toBe(true);
  });

  it('잔액이 0인 사람은 송금 목록에 넣지 않는다', () => {
    const net = netBalances({
      members: [A, B, C],
      expenses: [{ payerUserId: A, amountBase: 20_000 }],
      shares: [
        { userId: A, shareAmount: 10_000 },
        { userId: B, shareAmount: 10_000 },
      ],
    });
    const t = transfersVia(net, A);
    expect(t).toEqual([{ from: B, to: A, amount: 10_000 }]);
  });

  it('전원 정산 완료면 빈 목록이다', () => {
    const net = netBalances({
      members: [A, B],
      expenses: [{ payerUserId: A, amountBase: 10_000 }],
      shares: [
        { userId: A, shareAmount: 5_000 },
        { userId: B, shareAmount: 5_000 },
      ],
      confirmedTransfers: [{ fromUser: B, toUser: A, amount: 5_000 }],
    });
    expect(transfersVia(net, A)).toEqual([]);
  });

  it('멤버가 아닌 사람을 지정하면 예외다 — 조용히 그리디로 돌아가지 않는다', () => {
    expect(() => transfersVia(net4(), 'u-zzz')).toThrow(SettlementError);
  });

  it('반올림 단위가 올바르지 않으면 예외다', () => {
    expect(() => transfersVia(net4(), A, 0)).toThrow(SettlementError);
  });

  it('결과 순서가 고정이다 — 같은 입력은 항상 같은 목록', () => {
    expect(transfersVia(net4(), A)).toEqual(transfersVia(net4(), A));
  });

  it('100원 단위 반올림에서도 각 멤버 금액이 단위에 맞는다', () => {
    const net = netBalances({
      members: [A, B, C],
      expenses: [{ payerUserId: A, amountBase: 10_000 }],
      shares: [
        { userId: A, shareAmount: 3_334 },
        { userId: B, shareAmount: 3_333 },
        { userId: C, shareAmount: 3_333 },
      ],
    });
    const t = transfersVia(net, A, 100);
    expect(t.every((x) => x.amount % 100 === 0)).toBe(true);
  });
});

describe('summarize — 받을 사람 지정', () => {
  const base = {
    members: [A, B, C],
    expenses: [{ payerUserId: A, amountBase: 30_000 }],
    shares: [
      { userId: A, shareAmount: 10_000 },
      { userId: B, shareAmount: 10_000 },
      { userId: C, shareAmount: 10_000 },
    ],
  };

  it('지정하지 않으면 그리디이고 방식을 그렇게 적는다', () => {
    const s = summarize(base);
    expect(s.transferMode).toBe('minimal');
    expect(s.payeeUserId).toBeUndefined();
  });

  it('지정하면 허브 방식이고 그 사람을 함께 돌려준다', () => {
    const s = summarize({ ...base, payeeUserId: B });
    expect(s.transferMode).toBe('via');
    expect(s.payeeUserId).toBe(B);
    expect(s.transfers.every((t) => t.from === B || t.to === B)).toBe(true);
  });

  it('두 방식의 금액 합계는 같다 — 경로만 다르다', () => {
    const greedy = summarize(base);
    const via = summarize({ ...base, payeeUserId: B });
    const moved = (ts: { amount: number }[]) => ts.reduce((s, t) => s + t.amount, 0);
    // 허브를 거치면 같은 돈이 두 번 움직일 수 있으므로 "각자의 순잔액" 으로 비교한다
    expect(greedy.members.map((m) => m.net)).toEqual(via.members.map((m) => m.net));
    expect(moved(via.transfers)).toBeGreaterThanOrEqual(moved(greedy.transfers));
  });
});
