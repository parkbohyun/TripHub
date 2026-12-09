import { describe, expect, it } from 'vitest';
import { potBalance, splitPotTransfers } from './pot';
import { summarize, type UserId } from './settlement';

/**
 * 모임통장을 **장부의 참여자**로 다룰 때의 테스트 (0019).
 *
 * 숫자는 `docs/settle-pot-ledger-plan-2026-12-09.md` §7 의 검증 기준을 그대로 쓴다 —
 * 운영 DB에서 실제로 틀렸던 그 모임이다(여행 이름은 공개 저장소에 적지 않는다 — R2). 그래서 이 파일이 통과하면
 * "그 화면이 맞게 나온다" 는 뜻이고, 숫자를 고치려면 먼저 그 문서를 고쳐야 한다.
 *
 * 구성: 6명 + 통장 하나.
 *   회비  1인 100,000 · 6명 전원 납부 → 전부 통장으로 반영 (600,000)
 *   지출① 숙소   181,300 · **통장 결제**        · 6명 분담
 *   지출② 렌트카 182,721 · **홍길동 개인카드**  · 6명 분담
 */
const POT = 'u-pot';
const ME = 'u-me-홍길동';
const B = 'u-b';
const C = 'u-c';
const D = 'u-d';
const E = 'u-e';
const F = 'u-f';

const PEOPLE = [ME, B, C, D, E, F];
const MEMBERS = [...PEOPLE, POT];

/** 분담액 — 2건을 각각 6으로 나눈 결과의 합 (1원 잔여가 결제자 우선으로 배분된다) */
const STAY = 181_300;
const CAR = 182_721;

/**
 * 실제 저장되는 모양을 손으로 만든다. `computeShares` 를 다시 돌리지 않는 이유:
 * 이 테스트가 검증하려는 것은 **통장이 장부에 있을 때의 합계**이고, 분담 계산은
 * `settlement.test.ts` 가 이미 지킨다.
 */
function sharesOf(total: number, payer: UserId) {
  const base = Math.floor(total / PEOPLE.length);
  let remainder = total - base * PEOPLE.length;
  // 결제자 우선 → userId 사전순 (`computeShares` 와 같은 순서)
  const order = [...PEOPLE].sort((a, b) => {
    if (a === payer && b !== payer) return -1;
    if (b === payer && a !== payer) return 1;
    return a < b ? -1 : 1;
  });
  const extra = new Set<UserId>();
  for (const id of order) {
    if (remainder <= 0) break;
    extra.add(id);
    remainder -= 1;
  }
  return PEOPLE.map((userId) => ({
    userId,
    shareAmount: base + (extra.has(userId) ? 1 : 0),
  }));
}

/** 통장이 결제한 지출은 **통장이 분담 잔여의 기준**이 아니다 — 통장은 분담자가 아니다 */
const stayShares = sharesOf(STAY, POT);
const carShares = sharesOf(CAR, ME);

const owedOf = (userId: UserId) =>
  (stayShares.find((s) => s.userId === userId)?.shareAmount ?? 0) +
  (carShares.find((s) => s.userId === userId)?.shareAmount ?? 0);

function runSummary(opts: { payeeUserId?: UserId } = {}) {
  return summarize({
    members: MEMBERS,
    potUserId: POT,
    expenses: [
      // 통장이 낸 숙소비 — 사람이 아니라 통장이 결제자다
      { payerUserId: POT, amountBase: STAY },
      // 개인카드 대납
      { payerUserId: ME, amountBase: CAR },
    ],
    shares: [...stayShares, ...carShares],
    // 회비 반영: 6명 전원 → 통장
    confirmedTransfers: PEOPLE.map((userId) => ({
      fromUser: userId,
      toUser: POT,
      amount: 100_000,
    })),
    ...opts,
  });
}

describe('통장이 장부의 참여자일 때 — 운영 데이터 재현', () => {
  it('순잔액 총합이 0이다 (불변식은 깨지지 않는다)', () => {
    const summary = runSummary();
    const sum = summary.members.reduce((a, m) => a + m.net, 0);
    expect(sum).toBe(0);
  });

  it('통장이 잔액을 가진다 — 걷은 돈에서 통장이 쓴 돈을 뺀 만큼', () => {
    const summary = runSummary();
    const pot = summary.members.find((m) => m.userId === POT)!;

    expect(pot.paid).toBe(STAY); // 통장이 결제한 숙소비
    expect(pot.owed).toBe(0); // **통장은 분담하지 않는다**
    expect(pot.received).toBe(600_000); // 회비 6명분
    // 음수 = 돌려줘야 할 돈. 600,000 − 181,300
    expect(pot.net).toBe(-(600_000 - STAY));
    expect(pot.net).toBe(-418_700);
  });

  it('개인카드 대납이 대납한 사람의 한 줄로 풀린다', () => {
    const summary = runSummary();
    const me = summary.members.find((m) => m.userId === ME)!;

    expect(me.paid).toBe(CAR);
    expect(me.sent).toBe(100_000);
    expect(me.net).toBe(CAR - owedOf(ME) + 100_000);
    /**
     * 문서 §1 의 기대값 **±1원.**
     *
     * 1원까지 못 박지 않는 이유: 숙소비의 잔여 1원을 누가 지는지가 바뀌었다.
     * `0018` 에서는 결제자가 홍길동(담당자)이라 "결제자 우선" 으로 그 사람이 졌고,
     * 지금은 **통장이 결제자이고 통장은 분담자가 아니라서** 잔여가 userId 사전순
     * 첫 사람에게 간다. 합계는 그대로이고 1원 분산은 의도된 동작이다 (문서 §2.4).
     */
    expect(Math.abs(me.net - 222_050)).toBeLessThanOrEqual(1);
  });

  it('통장 역할을 떠맡았던 사람의 잔액에 공금이 섞이지 않는다', () => {
    const summary = runSummary();
    const b = summary.members.find((m) => m.userId === B)!;

    // 0018 모델에서는 이 사람이 −560,670 이었다 (회비 500,000 + 본인 몫)
    expect(b.received).toBe(0);
    expect(b.net).toBe(100_000 - owedOf(B));
    expect(b.net).toBeGreaterThan(0);
    expect(Math.abs(b.net - 39_330)).toBeLessThanOrEqual(1);
  });

  it('1인 평균이 **6명 기준**이다 — 통장을 세면 7로 나뉜다', () => {
    const summary = runSummary();

    expect(summary.memberCount).toBe(6);
    expect(summary.total).toBe(STAY + CAR);
    expect(summary.average).toBe(Math.round((STAY + CAR) / 6));
    // 문서 §7: 364,021 ÷ 6 ≈ 60,670
    expect(summary.average).toBe(60_670);
  });

  it('송금 경로가 통장에서 각자에게로 나간다 — 나가는 합 = 통장 잔액', () => {
    const summary = runSummary();
    const { refunds, topUps, between } = splitPotTransfers(summary.transfers, POT);

    expect(topUps).toHaveLength(0);
    expect(between).toHaveLength(0);
    // 6명 전원이 통장에서 돌려받는다
    expect(refunds).toHaveLength(6);
    // 나가는 돈의 합은 **정확히** 통장 잔액이다 — 1원도 남거나 모자라지 않는다
    expect(refunds.reduce((a, t) => a + t.amount, 0)).toBe(418_700);
    // 개인 몫은 잔여 1원 배분에 따라 ±1 (위 주석)
    expect(Math.abs(refunds.find((t) => t.to === ME)!.amount - 222_050)).toBeLessThanOrEqual(1);
  });

  it('potBalance 는 통장에 남은 돈을 **양수로** 돌려준다', () => {
    const summary = runSummary();
    expect(potBalance(summary.members, POT)).toBe(418_700);
  });
});

describe('통장을 인원수에서 빼는 것', () => {
  it('potUserId 를 주지 않으면 통장이 사람으로 세어진다 (회귀 방지)', () => {
    const withPot = runSummary();
    const withoutFlag = summarize({
      members: MEMBERS,
      expenses: [
        { payerUserId: POT, amountBase: STAY },
        { payerUserId: ME, amountBase: CAR },
      ],
      shares: [...stayShares, ...carShares],
      confirmedTransfers: PEOPLE.map((userId) => ({
        fromUser: userId,
        toUser: POT,
        amount: 100_000,
      })),
    });

    expect(withPot.memberCount).toBe(6);
    expect(withoutFlag.memberCount).toBe(7);
    // 평균이 한 명분만큼 작아진다 — 이게 "통장을 사람으로 센" 증상이다
    expect(withoutFlag.average).toBeLessThan(withPot.average);
  });

  it('통장이 없는 여행에서는 아무것도 바뀌지 않는다', () => {
    const summary = summarize({
      members: [ME, B],
      expenses: [{ payerUserId: ME, amountBase: 10_000 }],
      shares: [
        { userId: ME, shareAmount: 5_000 },
        { userId: B, shareAmount: 5_000 },
      ],
    });

    expect(summary.memberCount).toBe(2);
    expect(summary.potUserId).toBeUndefined();
    expect(potBalance(summary.members, undefined)).toBe(0);
    expect(splitPotTransfers(summary.transfers, undefined)).toEqual({
      refunds: [],
      topUps: [],
      between: summary.transfers,
    });
  });
});

describe('회비가 부족한 모임 — 통장으로 더 걷어야 한다', () => {
  /** 1인 10,000씩 걷었는데 통장에서 60,000을 썼다 → 통장이 받을 돈이 있다 */
  const summary = summarize({
    members: [ME, B, POT],
    potUserId: POT,
    expenses: [{ payerUserId: POT, amountBase: 60_000 }],
    shares: [
      { userId: ME, shareAmount: 30_000 },
      { userId: B, shareAmount: 30_000 },
    ],
    confirmedTransfers: [
      { fromUser: ME, toUser: POT, amount: 10_000 },
      { fromUser: B, toUser: POT, amount: 10_000 },
    ],
  });

  it('통장 잔액이 음수로 나온다 (모자란 돈)', () => {
    expect(potBalance(summary.members, POT)).toBe(-40_000);
  });

  it('멤버 → 통장 방향의 송금이 생긴다', () => {
    const { refunds, topUps } = splitPotTransfers(summary.transfers, POT);
    expect(refunds).toHaveLength(0);
    expect(topUps).toHaveLength(2);
    expect(topUps.reduce((a, t) => a + t.amount, 0)).toBe(40_000);
  });

  it('총합은 여전히 0이다', () => {
    expect(summary.members.reduce((a, m) => a + m.net, 0)).toBe(0);
  });
});

describe('통장과 사람 송금이 섞인 경우', () => {
  /**
   * 통장에 남은 돈이 있고, 동시에 사람끼리 오갈 돈도 있는 모양.
   * `splitPotTransfers` 가 셋을 제대로 가르는지 본다 — 화면이 통장 카드와 송금 경로
   * 섹션에 각각 무엇을 깔지가 여기에 달려 있다.
   */
  it('refunds · topUps · between 으로 갈린다', () => {
    const split = splitPotTransfers(
      [
        { from: POT, to: ME, amount: 5_000 },
        { from: B, to: POT, amount: 3_000 },
        { from: C, to: D, amount: 1_000 },
      ],
      POT,
    );

    expect(split.refunds).toEqual([{ from: POT, to: ME, amount: 5_000 }]);
    expect(split.topUps).toEqual([{ from: B, to: POT, amount: 3_000 }]);
    expect(split.between).toEqual([{ from: C, to: D, amount: 1_000 }]);
  });
});
