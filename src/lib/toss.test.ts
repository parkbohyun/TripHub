import { describe, expect, it } from 'vitest';
import {
  accountLabel,
  isTossSupported,
  isValidAccountNo,
  maskAccountNo,
  normalizeAccountNo,
  TOSS_BANK_GROUPS,
  TOSS_BANKS,
  tossSendUrl,
} from './toss';

/**
 * 딥링크 테스트는 **인코딩된 문자열을 손으로 적지 않는다.**
 * EUC-KR 테이블에서 손으로 쓴 기대값이 틀렸던 적이 있다(`b1 ba` 는 '보'가 아니라 '군'이었다).
 * 대신 만든 URL 을 **다시 파싱해서** 값을 비교한다. 그러면 기대값을 내가 꾸며낼 수 없다.
 */
function parse(url: string): { scheme: string; params: Record<string, string> } {
  const [scheme, query = ''] = url.split('?');
  const params: Record<string, string> = {};
  for (const pair of query.split('&')) {
    const eq = pair.indexOf('=');
    params[pair.slice(0, eq)] = decodeURIComponent(pair.slice(eq + 1));
  }
  return { scheme: scheme!, params };
}

const kakao = { bankName: '카카오뱅크', accountNo: '3333-01-1234567' };

describe('normalizeAccountNo', () => {
  it('하이픈·공백을 빼고 숫자만 남긴다', () => {
    expect(normalizeAccountNo('3333-01-1234567')).toBe('3333011234567');
    expect(normalizeAccountNo('110 123 456789')).toBe('110123456789');
    expect(normalizeAccountNo(' 1002-345-678901 ')).toBe('1002345678901');
  });

  it('숫자가 없으면 빈 문자열', () => {
    expect(normalizeAccountNo('계좌번호')).toBe('');
    expect(normalizeAccountNo('---')).toBe('');
  });
});

describe('isValidAccountNo', () => {
  it('6~20자리 숫자만 통과시킨다', () => {
    expect(isValidAccountNo('123456')).toBe(true);
    expect(isValidAccountNo('3333011234567')).toBe(true);
    expect(isValidAccountNo('12345')).toBe(false);
    expect(isValidAccountNo('1'.repeat(21))).toBe(false);
    expect(isValidAccountNo('')).toBe(false);
  });
});

describe('tossSendUrl', () => {
  it('스킴과 파라미터 세 개를 만든다', () => {
    const url = tossSendUrl({ account: kakao, amountMinor: 12_000, currency: 'KRW' });
    expect(url).not.toBeNull();
    const { scheme, params } = parse(url!);
    expect(scheme).toBe('supertoss://send');
    expect(params).toEqual({
      amount: '12000',
      bank: '카카오뱅크',
      accountNo: '3333011234567',
    });
  });

  it('한글 은행명을 퍼센트 인코딩한다 (원문이 URL 에 그대로 남지 않는다)', () => {
    const url = tossSendUrl({ account: kakao, amountMinor: 1000, currency: 'KRW' })!;
    expect(url).not.toContain('카카오뱅크');
    expect(url).toContain('bank=%');
    // 그래도 되돌리면 원래 이름이어야 한다
    expect(parse(url).params.bank).toBe('카카오뱅크');
  });

  it('금액에 천단위 구분기호를 넣지 않는다', () => {
    const url = tossSendUrl({ account: kakao, amountMinor: 1_234_000, currency: 'KRW' })!;
    expect(parse(url).params.amount).toBe('1234000');
    expect(url).not.toContain(',');
  });

  it('계좌번호는 정규화된 숫자로 들어간다', () => {
    const url = tossSendUrl({
      account: { bankName: '국민', accountNo: '123-45-6789012' },
      amountMinor: 500,
      currency: 'KRW',
    })!;
    expect(parse(url).params.accountNo).toBe('123456789012');
  });

  /**
   * 원화가 아니면 반드시 null 이어야 한다.
   * `amountMinor` 가 엔/센트인데 원으로 넘기면 100달러가 100원이 된다.
   */
  it('원화가 아니면 null', () => {
    for (const currency of ['JPY', 'USD', 'EUR', 'krw']) {
      expect(tossSendUrl({ account: kakao, amountMinor: 12_000, currency })).toBeNull();
    }
  });

  it('계좌가 없으면 null', () => {
    expect(tossSendUrl({ account: null, amountMinor: 12_000, currency: 'KRW' })).toBeNull();
    expect(tossSendUrl({ account: undefined, amountMinor: 12_000, currency: 'KRW' })).toBeNull();
  });

  it('금액이 0 이하거나 정수가 아니면 null', () => {
    for (const amountMinor of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(tossSendUrl({ account: kakao, amountMinor, currency: 'KRW' })).toBeNull();
    }
  });

  it('계좌번호·은행명이 비어 있거나 짧으면 null', () => {
    expect(
      tossSendUrl({
        account: { bankName: '국민', accountNo: '12345' },
        amountMinor: 100,
        currency: 'KRW',
      }),
    ).toBeNull();
    expect(
      tossSendUrl({
        account: { bankName: '   ', accountNo: '3333011234567' },
        amountMinor: 100,
        currency: 'KRW',
      }),
    ).toBeNull();
  });

  it('목록의 모든 은행명으로 링크가 만들어지고 되돌려진다', () => {
    for (const bankName of TOSS_BANKS) {
      const url = tossSendUrl({
        account: { bankName, accountNo: '3333011234567' },
        amountMinor: 1000,
        currency: 'KRW',
      });
      expect(url, bankName).not.toBeNull();
      expect(parse(url!).params.bank, bankName).toBe(bankName);
    }
  });
});

describe('TOSS_BANK_GROUPS — 화면의 묶음', () => {
  const grouped = TOSS_BANK_GROUPS.flatMap((g) => g.banks as readonly string[]);

  /**
   * **이게 없으면 고를 수 없는 은행이 생긴다.** 평면 목록과 그룹이 따로 있으므로,
   * 은행을 하나 더할 때 `TOSS_BANKS` 에만 넣고 그룹에서 빠뜨리기 쉽다. 그러면 그 은행은
   * 딥링크로는 되는데 화면에서는 고를 수 없다 — 눈으로는 30개 중 하나가 없는 걸 못 본다.
   */
  it('그룹의 합집합이 평면 목록과 정확히 같다', () => {
    expect([...grouped].sort()).toEqual([...TOSS_BANKS].sort());
  });

  it('같은 은행이 두 그룹에 들어가지 않는다', () => {
    expect(grouped.length).toBe(new Set(grouped).size);
  });
});

describe('isTossSupported', () => {
  it('KRW 만 지원', () => {
    expect(isTossSupported('KRW')).toBe(true);
    expect(isTossSupported('JPY')).toBe(false);
  });
});

describe('accountLabel / maskAccountNo', () => {
  it('표시용 문자열은 정규화된 계좌번호를 쓴다', () => {
    expect(accountLabel(kakao)).toBe('카카오뱅크 3333011234567');
  });

  it('뒤 4자리만 남긴다', () => {
    expect(maskAccountNo('3333-01-1234567')).toBe('••••••••4567');
    expect(maskAccountNo('123456')).toBe('••3456');
    expect(maskAccountNo('1234')).toBe('1234');
    expect(maskAccountNo('12')).toBe('12');
  });

  it('가린 문자열에는 앞자리가 남지 않는다', () => {
    const masked = maskAccountNo('3333011234567');
    expect(masked).not.toContain('333301');
    expect(masked.endsWith('4567')).toBe(true);
  });
});
