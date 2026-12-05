import { describe, expect, it } from 'vitest';
import { ALL_DAYS, type DayPoint, pickInitialDay } from './map-day';

const at = (dayDate: string | null, mapped = true): DayPoint => ({
  dayDate,
  lat: mapped ? 37.5 : null,
  lng: mapped ? 127 : null,
});

describe('pickInitialDay', () => {
  /** 이게 이 파일의 핵심 — 시간이 나오는 날로 열어야 사용자가 기능을 발견한다 */
  it('구간이 생기는 가장 이른 날을 고른다', () => {
    expect(
      pickInitialDay([at('2026-08-02'), at('2026-08-02'), at('2026-08-01'), at('2026-08-01')]),
    ).toBe('2026-08-01');
  });

  it('좌표가 두 개 이상인 날만 고른다 (한 곳뿐인 날은 건너뛴다)', () => {
    // 08-01 은 한 곳뿐 → 구간이 없다. 08-03 이 두 곳이므로 그쪽을 골라야 한다.
    expect(
      pickInitialDay([at('2026-08-01'), at('2026-08-03'), at('2026-08-03')]),
    ).toBe('2026-08-03');
  });

  it('좌표 없는 일정은 세지 않는다', () => {
    // 08-01 에 일정이 셋이지만 좌표는 하나뿐 → 구간이 안 생긴다
    expect(
      pickInitialDay([at('2026-08-01'), at('2026-08-01', false), at('2026-08-01', false)]),
    ).toBe(ALL_DAYS);
  });

  it('구간이 생기는 날이 없으면 전체', () => {
    expect(pickInitialDay([])).toBe(ALL_DAYS);
    expect(pickInitialDay([at('2026-08-01')])).toBe(ALL_DAYS);
    expect(pickInitialDay([at('2026-08-01', false), at('2026-08-02', false)])).toBe(ALL_DAYS);
  });

  /** 날짜 미정은 순서를 말할 수 없어 "1→2" 가 의미를 갖지 않는다 */
  it('날짜 미정만 있으면 전체', () => {
    expect(pickInitialDay([at(null), at(null), at(null)])).toBe(ALL_DAYS);
  });

  it('날짜 미정이 섞여 있어도 날짜가 있는 날을 고른다', () => {
    expect(pickInitialDay([at(null), at(null), at('2026-08-05'), at('2026-08-05')])).toBe(
      '2026-08-05',
    );
  });

  /** 입력 순서가 결과를 바꾸면 안 된다 (목록 정렬이 바뀌어도 같은 날로 열려야 한다) */
  it('입력 순서와 무관하다', () => {
    const items = [at('2026-08-03'), at('2026-08-03'), at('2026-08-01'), at('2026-08-01')];
    const expected = pickInitialDay(items);
    expect(pickInitialDay([...items].reverse())).toBe(expected);
    expect(expected).toBe('2026-08-01');
  });

  /** 연·월 경계에서 문자열 비교가 무너지지 않는지 (YYYY-MM-DD 는 사전순 = 시간순) */
  it('연말 경계에서도 이른 날을 고른다', () => {
    expect(
      pickInitialDay([
        at('2027-01-02'),
        at('2027-01-02'),
        at('2026-12-31'),
        at('2026-12-31'),
      ]),
    ).toBe('2026-12-31');
  });

  it('전체 표식은 날짜 문자열과 겹치지 않는다', () => {
    expect(/^\d{4}-\d{2}-\d{2}$/.test(ALL_DAYS)).toBe(false);
  });
});
