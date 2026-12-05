import { describe, expect, it } from 'vitest';
import { AmountError, decimalsOf, formatAmount, parseAmount, toBase } from './money';

describe('금액 파싱', () => {
  it('KRW는 소수 없이 정수로 다룬다', () => {
    expect(parseAmount('12345', 'KRW')).toBe(12_345);
    expect(parseAmount('12,345', 'KRW')).toBe(12_345);
    expect(parseAmount('₩12,345', 'KRW')).toBe(12_345);
    expect(decimalsOf('KRW')).toBe(0);
  });

  it('USD는 센트 단위 정수로 변환한다', () => {
    expect(parseAmount('12.34', 'USD')).toBe(1_234);
    expect(parseAmount('12', 'USD')).toBe(1_200);
    expect(parseAmount('12.3', 'USD')).toBe(1_230);
  });

  it('부동소수점 오차가 끼지 않는다', () => {
    expect(parseAmount('0.29', 'USD')).toBe(29);
    expect(parseAmount('1.10', 'USD')).toBe(110);
    expect(parseAmount('19.99', 'USD')).toBe(1_999);
  });

  it('잘못된 입력은 거부한다', () => {
    expect(() => parseAmount('abc', 'KRW')).toThrow(AmountError);
    expect(() => parseAmount('', 'KRW')).toThrow(AmountError);
    expect(() => parseAmount('1.2.3', 'KRW')).toThrow(AmountError);
  });
});

describe('금액 표시', () => {
  it('천 단위 구분과 소수 자리를 통화에 맞춘다', () => {
    expect(formatAmount(1_284_000, 'KRW')).toBe('1,284,000');
    expect(formatAmount(1_999, 'USD')).toBe('19.99');
    expect(formatAmount(-32_000, 'KRW')).toBe('-32,000');
    expect(formatAmount(0, 'KRW')).toBe('0');
  });
});

describe('T13 다중 통화 환산', () => {
  it('JPY 지출을 KRW 기준으로 환산한다', () => {
    // 12,800엔 × 9.3 = 119,040원
    expect(toBase(12_800, 'JPY', 'KRW', 9.3)).toBe(119_040);
  });

  it('USD(센트) → KRW(원) 자리수 변환이 맞다', () => {
    // $19.99 × 1,380 = 27,586.2 → 27,586원
    expect(toBase(1_999, 'USD', 'KRW', 1_380)).toBe(27_586);
  });

  it('같은 통화면 환율을 무시하고 그대로 둔다', () => {
    expect(toBase(50_000, 'KRW', 'KRW', 999)).toBe(50_000);
  });

  it('환율이 0 이하면 거부한다', () => {
    expect(() => toBase(100, 'JPY', 'KRW', 0)).toThrow(AmountError);
  });

  it('환산 결과는 저장 시점에 고정되므로 나중에 환율이 바뀌어도 과거 값은 불변이다', () => {
    const stored = toBase(10_000, 'JPY', 'KRW', 9.3); // 지출 시점
    const laterRate = 10.5; // 환율이 올랐다
    expect(stored).toBe(93_000);
    expect(stored).not.toBe(toBase(10_000, 'JPY', 'KRW', laterRate));
    // 저장된 값을 쓰는 한 과거 정산은 변하지 않는다
  });
});
