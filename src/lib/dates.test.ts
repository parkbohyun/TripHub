import { afterEach, describe, expect, it, vi } from 'vitest';
import { ddayLabel, dayLabel, diffDays, periodLabel, todayInSeoul, tripDays } from './dates';

/**
 * 이 파일이 존재하는 이유: NAS 의 Node 18 이 **small-icu** 라
 * `Intl.DateTimeFormat('sv-SE')` 가 `en-US` 로 폴백해 `"07/30/2026"` 을 내놓았다.
 * 그 결과 운영에서 D-day 배지가 사라지고 "오늘 일정"이 항상 비어 있었다.
 * 그래서 날짜 계산은 **런타임 로케일에 의존하지 않아야** 한다.
 */

afterEach(() => {
  vi.useRealTimers();
});

/** 특정 UTC 시각으로 시계를 고정 */
function at(iso: string) {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(iso));
}

describe('todayInSeoul', () => {
  it('한국 시간 자정 직후에는 그 날짜다', () => {
    at('2026-07-29T15:00:00Z'); // = 7/30 00:00 KST
    expect(todayInSeoul()).toBe('2026-07-30');
  });

  it('한국 시간 자정 1분 전에는 아직 전날이다', () => {
    at('2026-07-29T14:59:00Z'); // = 7/29 23:59 KST
    expect(todayInSeoul()).toBe('2026-07-29');
  });

  it('UTC 로 날이 바뀌어도 KST 날짜를 유지한다', () => {
    at('2026-07-30T00:30:00Z'); // = 7/30 09:30 KST
    expect(todayInSeoul()).toBe('2026-07-30');
  });

  it('항상 YYYY-MM-DD 형식이다 (로케일 폴백에 영향받지 않는다)', () => {
    at('2026-01-05T22:00:00Z');
    expect(todayInSeoul()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(todayInSeoul()).toBe('2026-01-06');
  });

  it('월·연 경계를 넘긴다', () => {
    at('2026-12-31T15:00:00Z'); // = 2027-01-01 00:00 KST
    expect(todayInSeoul()).toBe('2027-01-01');
  });
});

describe('diffDays', () => {
  it('일수 차를 준다', () => {
    expect(diffDays('2026-07-30', '2026-08-01')).toBe(2);
    expect(diffDays('2026-08-01', '2026-07-30')).toBe(-2);
    expect(diffDays('2026-07-30', '2026-07-30')).toBe(0);
  });

  it('연 경계도 정확하다', () => {
    expect(diffDays('2026-12-30', '2027-01-02')).toBe(3);
  });
});

describe('ddayLabel', () => {
  it('여행 전에는 D-n', () => {
    at('2026-07-29T15:00:00Z'); // 7/30 KST
    expect(ddayLabel('2026-08-01', '2026-08-03')).toBe('D-2');
  });

  it('출발일에는 "오늘 출발"', () => {
    at('2026-08-01T02:00:00Z');
    expect(ddayLabel('2026-08-01', '2026-08-03')).toBe('오늘 출발');
  });

  it('여행 중에는 n일차', () => {
    at('2026-08-02T02:00:00Z');
    expect(ddayLabel('2026-08-01', '2026-08-03')).toBe('2일차');
  });

  it('끝난 여행에는 배지가 없다', () => {
    at('2026-08-05T02:00:00Z');
    expect(ddayLabel('2026-08-01', '2026-08-03')).toBeNull();
  });

  it('기간이 없으면 배지가 없다', () => {
    expect(ddayLabel(null, null)).toBeNull();
  });
});

describe('오늘 일정 / 다음 일정 비교', () => {
  it('오늘 날짜 문자열이 일정의 dayDate 와 그대로 맞물린다', () => {
    at('2026-07-30T02:00:00Z');
    const today = todayInSeoul();
    const items = [
      { dayDate: '2026-07-29' },
      { dayDate: '2026-07-30' },
      { dayDate: '2026-08-01' },
    ];
    expect(items.filter((i) => i.dayDate === today)).toHaveLength(1);
    // 지난 일정이 "다음 일정"에 섞이면 안 된다 (형식이 깨지면 문자열 비교가 무너진다)
    expect(items.filter((i) => i.dayDate > today).map((i) => i.dayDate)).toEqual(['2026-08-01']);
  });
});

describe('표시 문자열', () => {
  it('dayLabel 은 요일까지 준다', () => {
    expect(dayLabel('2026-07-30')).toBe('07/30 (목)');
  });

  it('periodLabel', () => {
    expect(periodLabel('2026-10-17', '2026-10-20')).toBe('10.17 ~ 10.20');
    expect(periodLabel('2026-10-17', null)).toBe('10.17');
    expect(periodLabel(null, null)).toBeNull();
  });

  it('tripDays 는 기간의 모든 날짜를 준다', () => {
    expect(tripDays('2026-07-30', '2026-08-02')).toEqual([
      '2026-07-30',
      '2026-07-31',
      '2026-08-01',
      '2026-08-02',
    ]);
  });
});
