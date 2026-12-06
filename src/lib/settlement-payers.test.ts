import { describe, expect, it } from 'vitest';
import { isEvenPayment, primaryPayer, resolvePayers, splitPaymentEvenly } from './settlement';

/** 사전순이 분명한 id — 잔여 배분 순서를 눈으로 확인할 수 있게 */
const A = 'aaaa';
const B = 'bbbb';
const C = 'cccc';

describe('splitPaymentEvenly', () => {
  it('한 명이면 전액', () => {
    expect(splitPaymentEvenly(10_000, [A])).toEqual([{ userId: A, paidAmount: 10_000 }]);
  });

  it('나누어 떨어지면 똑같이', () => {
    expect(splitPaymentEvenly(10_000, [A, B])).toEqual([
      { userId: A, paidAmount: 5000 },
      { userId: B, paidAmount: 5000 },
    ]);
  });

  /** 핵심 불변식 — 합계가 총액과 **정확히** 같아야 한다 (DB 트리거가 이걸 본다) */
  it('나누어 떨어지지 않아도 합계가 총액과 같다', () => {
    const payers = splitPaymentEvenly(10_000, [A, B, C]);
    expect(payers.reduce((s, p) => s + p.paidAmount, 0)).toBe(10_000);
  });

  it('잔여 1은 사전순 첫 사람이 1원 더 낸다', () => {
    expect(splitPaymentEvenly(10_000, [A, B, C])).toEqual([
      { userId: A, paidAmount: 3334 },
      { userId: B, paidAmount: 3333 },
      { userId: C, paidAmount: 3333 },
    ]);
  });

  it('잔여 2는 앞의 두 사람이 1원씩', () => {
    const payers = splitPaymentEvenly(10_001, [A, B, C]);
    expect(payers).toEqual([
      { userId: A, paidAmount: 3334 },
      { userId: B, paidAmount: 3334 },
      { userId: C, paidAmount: 3333 },
    ]);
    expect(payers.reduce((s, p) => s + p.paidAmount, 0)).toBe(10_001);
  });

  /**
   * **누른 순서가 결과를 바꾸면 안 된다.** 바뀌면 지출을 열었다 저장만 해도
   * 숫자가 달라지고, 그 변화가 감사 로그에 남는다.
   */
  it('입력 순서가 달라도 사람별 금액은 같다', () => {
    const one = splitPaymentEvenly(10_000, [C, A, B]);
    const two = splitPaymentEvenly(10_000, [A, B, C]);
    const asMap = (ps: typeof one) => Object.fromEntries(ps.map((p) => [p.userId, p.paidAmount]));
    expect(asMap(one)).toEqual(asMap(two));
  });

  /** 화면은 고른 순서대로 보여줘야 한다 — 반환 순서는 입력 순서를 지킨다 */
  it('반환 순서는 입력 순서를 지킨다', () => {
    expect(splitPaymentEvenly(10_000, [C, A, B]).map((p) => p.userId)).toEqual([C, A, B]);
  });

  it('1원을 한 명이 내는 것도 된다', () => {
    expect(splitPaymentEvenly(1, [A])).toEqual([{ userId: A, paidAmount: 1 }]);
  });

  /** 0원 결제자는 결제자가 아니다 (`resolvePayers` 가 0 이하를 거부한다) */
  it('총액이 인원보다 작으면 던진다 (0원 결제자를 만들지 않는다)', () => {
    expect(() => splitPaymentEvenly(2, [A, B, C])).toThrow(/작아/);
  });

  it('인원과 총액이 같으면 1원씩', () => {
    expect(splitPaymentEvenly(3, [A, B, C])).toEqual([
      { userId: A, paidAmount: 1 },
      { userId: B, paidAmount: 1 },
      { userId: C, paidAmount: 1 },
    ]);
  });

  it.each([
    ['빈 목록', 0, []],
    ['금액 0', 0, [A]],
    ['음수 금액', -1, [A]],
    ['소수 금액', 1.5, [A]],
  ])('%s 는 던진다', (_label, amount, ids) => {
    expect(() => splitPaymentEvenly(amount, ids)).toThrow();
  });

  it('중복 결제자는 던진다', () => {
    expect(() => splitPaymentEvenly(10_000, [A, A])).toThrow(/중복/);
  });

  /** 만든 결과가 서버 검증을 그대로 통과해야 한다 — 두 함수가 어긋나면 저장이 실패한다 */
  it('결과가 resolvePayers 를 통과한다', () => {
    // 3명이므로 총액은 3 이상이어야 한다 (그 아래는 0원 결제자가 생겨 거부된다)
    for (const total of [3, 4, 5, 10_000, 10_001, 99_999]) {
      const payers = splitPaymentEvenly(total, [A, B, C]);
      expect(() =>
        resolvePayers({
          amountBase: total,
          payerUserId: primaryPayer(payers),
          payers,
        }),
      ).not.toThrow();
    }
  });

  /** 대표 결제자는 1원 더 낸 사람이 된다 — 결정론적이면 그걸로 충분하다 */
  it('대표 결제자가 결정론적으로 정해진다', () => {
    expect(primaryPayer(splitPaymentEvenly(10_000, [C, B, A]))).toBe(A);
  });
});

describe('isEvenPayment', () => {
  it('균등하게 나눈 것을 알아본다', () => {
    expect(isEvenPayment(splitPaymentEvenly(10_000, [A, B, C]), 10_000)).toBe(true);
  });

  it('한 명 전액도 균등이다 (1명으로 나눈 것)', () => {
    expect(isEvenPayment([{ userId: A, paidAmount: 10_000 }], 10_000)).toBe(true);
  });

  it('손으로 적은 불균등 금액은 아니라고 본다', () => {
    expect(
      isEvenPayment(
        [
          { userId: A, paidAmount: 7000 },
          { userId: B, paidAmount: 3000 },
        ],
        10_000,
      ),
    ).toBe(false);
  });

  /** 잔여가 **다른 사람**에게 가 있으면 우리가 만든 결과가 아니다 */
  it('잔여가 사전순과 다르게 붙어 있으면 아니라고 본다', () => {
    expect(
      isEvenPayment(
        [
          { userId: A, paidAmount: 3333 },
          { userId: B, paidAmount: 3333 },
          { userId: C, paidAmount: 3334 },
        ],
        10_000,
      ),
    ).toBe(false);
  });

  it('합계가 총액과 다르면 아니라고 본다', () => {
    expect(isEvenPayment([{ userId: A, paidAmount: 9999 }], 10_000)).toBe(false);
  });

  it('빈 목록은 아니라고 본다', () => {
    expect(isEvenPayment([], 10_000)).toBe(false);
  });

  /** 나눌 수 없는 입력에서 던지지 않고 false 를 돌려줘야 한다 (화면 판정에 쓰인다) */
  it('나눌 수 없는 조합에도 던지지 않는다', () => {
    expect(() => isEvenPayment([{ userId: A, paidAmount: 2 }], 2)).not.toThrow();
  });
});
