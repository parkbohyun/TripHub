import { describe, expect, it } from 'vitest';
import { enabledTabs, isOptionalTab, normalizeTabs, OPTIONAL_TAB_KEYS } from './trip-tabs';

describe('enabledTabs', () => {
  /** NULL = 전부 켜짐. 기존 여행을 백필하지 않기 위한 설계다(`0012`). */
  it('NULL 이면 전부 켜짐', () => {
    expect([...enabledTabs(null)].sort()).toEqual([...OPTIONAL_TAB_KEYS].sort());
  });

  it('undefined 도 전부 켜짐', () => {
    expect(enabledTabs(undefined).size).toBe(OPTIONAL_TAB_KEYS.length);
  });

  /**
   * 빈 배열과 NULL 을 같게 다루면 **탭을 전부 끈 여행이 다음 조회에서 전부 켜져서 돌아온다.**
   * 저장은 됐는데 반영이 안 되는 것으로 보인다.
   */
  it('빈 배열은 전부 꺼짐 — NULL 과 다르다', () => {
    expect(enabledTabs([]).size).toBe(0);
  });

  it('고른 것만 켜진다', () => {
    const on = enabledTabs(['plan', 'pack']);
    expect(on.has('plan')).toBe(true);
    expect(on.has('pack')).toBe(true);
    expect(on.has('map')).toBe(false);
    expect(on.has('booking')).toBe(false);
  });

  /** 탭을 지운 뒤에도 과거 설정에 그 키가 남아 있을 수 있다 */
  it('모르는 값은 버린다', () => {
    const on = enabledTabs(['plan', 'plans', '', 'settle']);
    expect([...on]).toEqual(['plan']);
  });
});

describe('normalizeTabs', () => {
  it('모르는 값을 걸러낸다', () => {
    expect(normalizeTabs(['plan', 'nope', 'settle'])).toEqual(['plan']);
  });

  it('중복을 걷어낸다 (DB CHECK 로는 표현할 수 없어 여기서 막는다)', () => {
    expect(normalizeTabs(['plan', 'plan', 'map', 'map'])).toEqual(['plan', 'map']);
  });

  /** 탭 위치는 손가락이 기억하는 것이라 여행마다 바뀌면 안 된다 */
  it('고른 순서와 무관하게 정의 순서로 정렬한다', () => {
    expect(normalizeTabs(['booking', 'plan', 'pack', 'map'])).toEqual([
      'plan',
      'map',
      'pack',
      'booking',
    ]);
    expect(normalizeTabs(['map', 'plan'])).toEqual(['plan', 'map']);
  });

  it('빈 입력은 빈 배열 (전부 끔)', () => {
    expect(normalizeTabs([])).toEqual([]);
  });

  it('전부 고르면 전체 목록', () => {
    expect(normalizeTabs([...OPTIONAL_TAB_KEYS])).toEqual([...OPTIONAL_TAB_KEYS]);
  });
});

describe('isOptionalTab', () => {
  it('끌 수 있는 탭만 참이다', () => {
    expect(isOptionalTab('plan')).toBe(true);
    expect(isOptionalTab('booking')).toBe(true);
  });

  /** 지출·정산은 끌 수 없다 — 이 앱의 존재 이유다 */
  it('지출·정산·홈·차수는 선택 대상이 아니다', () => {
    for (const key of ['expense', 'settle', 'home', '', 'drink']) {
      expect(isOptionalTab(key)).toBe(false);
    }
  });
});
