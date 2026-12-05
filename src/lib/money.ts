/**
 * 금액은 **최소 화폐 단위의 정수**로만 다룬다.
 *
 * KRW는 1원 = 최소 단위이므로 그대로 정수. JPY도 동일.
 * USD/EUR 처럼 소수 2자리인 통화는 센트 단위 정수로 저장한다.
 * 부동소수점으로 돈을 계산하면 0.1 + 0.2 문제가 정산 분쟁으로 돌아온다.
 */

export type Minor = number; // 최소 단위 정수 (원, 엔, 센트…)

const DECIMALS: Record<string, number> = {
  KRW: 0,
  JPY: 0,
  VND: 0,
  USD: 2,
  EUR: 2,
  GBP: 2,
  AUD: 2,
  CNY: 2,
  TWD: 2,
  THB: 2,
  SGD: 2,
  HKD: 2,
  PHP: 2,
  MYR: 2,
};

export function decimalsOf(currency: string): number {
  return DECIMALS[currency.toUpperCase()] ?? 2;
}

/** "12,345.67" 같은 사용자 입력 → 최소 단위 정수 */
export function parseAmount(input: string, currency: string): Minor {
  const cleaned = input.replace(/[,\s￦₩$€£¥]/g, '');
  if (!/^\d*\.?\d*$/.test(cleaned) || cleaned === '' || cleaned === '.') {
    throw new AmountError(`금액 형식이 올바르지 않습니다: ${input}`);
  }
  const scale = 10 ** decimalsOf(currency);
  // 문자열로 자리수를 맞춰 부동소수점 오차를 피한다
  const [intPart = '0', fracRaw = ''] = cleaned.split('.');
  const decimals = decimalsOf(currency);
  const frac = (fracRaw + '0'.repeat(decimals)).slice(0, decimals);
  const value = Number(intPart) * scale + (decimals > 0 ? Number(frac) : 0);
  if (!Number.isSafeInteger(value)) throw new AmountError('금액이 너무 큽니다');
  return value;
}

/** 최소 단위 정수 → 표시용 문자열 ("12,345" / "12,345.67") */
export function formatAmount(minor: Minor, currency: string): string {
  const decimals = decimalsOf(currency);
  const sign = minor < 0 ? '-' : '';
  const abs = Math.abs(minor);
  const scale = 10 ** decimals;
  const int = Math.floor(abs / scale);
  const grouped = int.toLocaleString('ko-KR');
  if (decimals === 0) return `${sign}${grouped}`;
  const frac = String(abs % scale).padStart(decimals, '0');
  return `${sign}${grouped}.${frac}`;
}

/**
 * 외화 → 기준 통화 환산. 환율은 지출 시점 값으로 고정 저장한다.
 * fxRate = 기준통화 1단위당 외화가 아니라, **외화 1단위 = 기준통화 몇 단위** 로 정의한다.
 * 예) JPY→KRW 라면 fxRate ≈ 9.3
 */
export function toBase(
  amount: Minor,
  currency: string,
  baseCurrency: string,
  fxRate: number,
): Minor {
  if (currency.toUpperCase() === baseCurrency.toUpperCase()) return amount;
  if (!(fxRate > 0)) throw new AmountError('환율이 올바르지 않습니다');
  const from = 10 ** decimalsOf(currency);
  const to = 10 ** decimalsOf(baseCurrency);
  return Math.round((amount / from) * fxRate * to);
}

export class AmountError extends Error {
  readonly code = 'AMOUNT';
}
