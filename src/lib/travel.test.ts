import { describe, expect, it } from 'vitest';
import {
  displayMeters,
  estimateLeg,
  formatDistance,
  formatDuration,
  formatRange,
  haversine,
  isSamePlace,
  legLabel,
  sumLegs,
  TRAVEL_MODES,
  type TravelMode,
} from './travel';

/**
 * 거리 기대값은 **손으로 만들지 않는다.** 공개된 지점의 좌표를 쓰고
 * 알려진 거리와 대조하거나, 성질(대칭성·삼각부등식·단조성)로 검증한다.
 * 예전에 손으로 쓴 격자 좌표·EUC-KR 바이트가 전부 틀렸던 적이 있다.
 */
const 경복궁 = { lat: 37.5796, lng: 126.977 };
const 남산타워 = { lat: 37.5512, lng: 126.9883 };
const 부산역 = { lat: 35.1151, lng: 129.0413 };

describe('haversine', () => {
  it('같은 점은 0', () => {
    expect(haversine(경복궁, 경복궁)).toBe(0);
  });

  it('대칭이다', () => {
    expect(haversine(경복궁, 부산역)).toBeCloseTo(haversine(부산역, 경복궁), 6);
  });

  /**
   * 서울–부산 직선거리는 약 325km 로 알려져 있다 (실제 도로는 400km 남짓).
   * 넉넉한 범위로 자릿수만 확인한다 — 정확한 값을 단언하면 그게 또 지어낸 기대값이다.
   */
  it('서울–부산이 알려진 자릿수와 맞는다 (300~350km)', () => {
    const km = haversine(경복궁, 부산역) / 1000;
    expect(km).toBeGreaterThan(300);
    expect(km).toBeLessThan(350);
  });

  it('경복궁–남산타워는 3~4km 대다', () => {
    const km = haversine(경복궁, 남산타워) / 1000;
    expect(km).toBeGreaterThan(3);
    expect(km).toBeLessThan(4.5);
  });

  it('삼각부등식을 만족한다', () => {
    const direct = haversine(경복궁, 부산역);
    const via = haversine(경복궁, 남산타워) + haversine(남산타워, 부산역);
    expect(via).toBeGreaterThanOrEqual(direct - 1);
  });
});

describe('estimateLeg', () => {
  it('추정 거리는 직선거리보다 길다 (우회 계수)', () => {
    const straight = haversine(경복궁, 남산타워);
    for (const mode of TRAVEL_MODES) {
      expect(estimateLeg(경복궁, 남산타워, mode).meters, mode).toBeGreaterThan(straight);
    }
  });

  it('빠른 수단이 더 짧게 걸린다', () => {
    const t = (m: TravelMode) => estimateLeg(경복궁, 남산타워, m).seconds;
    expect(t('walk')).toBeGreaterThan(t('bike'));
    expect(t('bike')).toBeGreaterThan(t('transit'));
  });

  it('항상 추정임을 표시하고 범위를 함께 준다', () => {
    for (const mode of TRAVEL_MODES) {
      const leg = estimateLeg(경복궁, 남산타워, mode);
      expect(leg.source, mode).toBe('estimate');
      expect(leg.range, mode).toBeDefined();
      expect(leg.range!.lowSeconds).toBeLessThan(leg.seconds);
      expect(leg.range!.highSeconds).toBeGreaterThan(leg.seconds);
    }
  });

  it('같은 점이면 0m 0초', () => {
    const leg = estimateLeg(경복궁, 경복궁, 'walk');
    expect(leg.meters).toBe(0);
    expect(leg.seconds).toBe(0);
  });

  it('거리가 멀어지면 시간도 단조 증가한다', () => {
    const near = estimateLeg(경복궁, 남산타워, 'car').seconds;
    const far = estimateLeg(경복궁, 부산역, 'car').seconds;
    expect(far).toBeGreaterThan(near);
  });
});

describe('formatDuration', () => {
  it('분 단위로 읽는다', () => {
    expect(formatDuration(0)).toBe('1분 미만');
    expect(formatDuration(29)).toBe('1분 미만');
    expect(formatDuration(60)).toBe('1분');
    expect(formatDuration(8 * 60)).toBe('8분');
    expect(formatDuration(59 * 60)).toBe('59분');
  });

  it('한 시간을 넘으면 시간과 분으로 쪼갠다', () => {
    expect(formatDuration(60 * 60)).toBe('1시간');
    expect(formatDuration(80 * 60)).toBe('1시간 20분');
    expect(formatDuration(125 * 60)).toBe('2시간 5분');
  });

  it('이상값은 대시', () => {
    expect(formatDuration(Number.NaN)).toBe('—');
    expect(formatDuration(-1)).toBe('—');
  });
});

describe('formatRange', () => {
  it('두 끝이 다르면 범위로 쓴다', () => {
    expect(formatRange({ lowSeconds: 8 * 60, highSeconds: 12 * 60 })).toBe('약 8~12분');
  });

  /** "약 8~8분" 은 범위인 척하는 단일값이라 더 나쁘다 */
  it('반올림해서 같아지면 범위로 쓰지 않는다', () => {
    expect(formatRange({ lowSeconds: 118, highSeconds: 122 })).toBe('약 2분');
  });

  it('1분 미만도 최소 1분으로 읽는다 (0분~0분 을 만들지 않는다)', () => {
    expect(formatRange({ lowSeconds: 5, highSeconds: 10 })).toBe('약 1분');
  });

  it('한 시간을 넘으면 시간 표기를 쓴다', () => {
    expect(formatRange({ lowSeconds: 3600, highSeconds: 5400 })).toBe('약 1시간~1시간 30분');
  });
});

describe('formatDistance', () => {
  it('1km 미만은 10m 단위 m', () => {
    expect(formatDistance(0)).toBe('0m');
    expect(formatDistance(614)).toBe('610m');
    expect(formatDistance(999)).toBe('1000m');
  });

  it('1km 이상은 소수 한 자리 km', () => {
    expect(formatDistance(1000)).toBe('1.0km');
    expect(formatDistance(6415)).toBe('6.4km');
  });

  it('이상값은 대시', () => {
    expect(formatDistance(Number.NaN)).toBe('—');
    expect(formatDistance(-5)).toBe('—');
  });
});

describe('legLabel', () => {
  it('실제 경로는 단일값으로 쓴다', () => {
    const label = legLabel({ meters: 6415, seconds: 1838, source: 'kakao' });
    expect(label).toBe('31분 · 6.4km');
  });

  it('추정은 범위로 쓴다 (단일값처럼 보이지 않게)', () => {
    const leg = estimateLeg(경복궁, 남산타워, 'walk');
    const label = legLabel(leg);
    expect(label).toContain('약');
    expect(label).toContain('~');
  });

  /**
   * 이동수단은 이 문자열에 **들어가지 않는다.** 전에는 앞에 이모지가 붙었고, 그 때문에
   * 지도 화면만 아이콘 세트 밖에 있었다. 수단은 구간 목록 위의 칩이 말한다.
   */
  it('이동수단 기호를 섞지 않는다', () => {
    const label = legLabel({ meters: 6415, seconds: 1838, source: 'kakao' });
    expect(label).not.toMatch(/[\u{1F300}-\u{1FAFF}]/u);
    expect(label.startsWith('3')).toBe(true);
  });
});

describe('sumLegs — 부분의 합 = 전체', () => {
  /**
   * 이게 이 파일에서 가장 중요한 성질이다. 화면에 `31분`, `12분` 이 보이는데
   * 합계가 `44분` 이면 사용자는 어느 숫자를 믿어야 할지 모른다.
   */
  it('실제 경로: 표시된 분들의 합이 합계와 같다', () => {
    const legs = [
      { meters: 6415, seconds: 1838, source: 'kakao' as const }, // 31분
      { meters: 2100, seconds: 700, source: 'kakao' as const }, // 12분
    ];
    const total = sumLegs(legs);
    const shownMinutes = legs.map((l) => Math.round(l.seconds / 60));
    expect(Math.round(total.seconds / 60)).toBe(shownMinutes[0]! + shownMinutes[1]!);
    expect(total.estimated).toBe(false);
    expect(total.range).toBeUndefined();
  });

  it('추정: 범위 양 끝도 표시된 값들의 합이다', () => {
    const legs = [
      estimateLeg(경복궁, 남산타워, 'transit'),
      estimateLeg(남산타워, 부산역, 'transit'),
    ];
    const total = sumLegs(legs);
    expect(total.estimated).toBe(true);
    const lows = legs.map((l) => Math.max(1, Math.round(l.range!.lowSeconds / 60)));
    const highs = legs.map((l) => Math.max(1, Math.round(l.range!.highSeconds / 60)));
    expect(Math.round(total.range!.lowSeconds / 60)).toBe(lows[0]! + lows[1]!);
    expect(Math.round(total.range!.highSeconds / 60)).toBe(highs[0]! + highs[1]!);
  });

  it('거리도 표시된 값들의 합이다', () => {
    const legs = [
      { meters: 164_040, seconds: 100, source: 'kakao' as const }, // 164.0km
      { meters: 66_249, seconds: 100, source: 'kakao' as const }, // 66.2km
    ];
    const total = sumLegs(legs);
    // 164.0 + 66.2 = 230.2 (원본을 더해 한 번 반올림하면 230.3 이 되어 화면과 어긋난다)
    expect(formatDistance(total.meters)).toBe('230.2km');
  });

  it('실제 경로와 추정이 섞이면 합계도 추정이다', () => {
    const total = sumLegs([
      { meters: 1000, seconds: 600, source: 'kakao' },
      estimateLeg(경복궁, 남산타워, 'walk'),
    ]);
    expect(total.estimated).toBe(true);
    expect(total.range).toBeDefined();
  });

  it('구간이 없으면 0', () => {
    const total = sumLegs([]);
    expect(total).toEqual({ meters: 0, seconds: 0, estimated: false });
  });
});

describe('displayMeters', () => {
  it('1km 미만은 10m 단위', () => {
    expect(displayMeters(614)).toBe(610);
    expect(displayMeters(0)).toBe(0);
  });

  it('1km 이상은 100m 단위 (0.1km 표기와 일치)', () => {
    expect(displayMeters(164_040)).toBe(164_000);
    expect(displayMeters(66_249)).toBe(66_200);
  });

  it('이상값은 0', () => {
    expect(displayMeters(Number.NaN)).toBe(0);
    expect(displayMeters(-5)).toBe(0);
  });
});

describe('isSamePlace', () => {
  it('30m 미만이면 같은 곳으로 본다', () => {
    expect(isSamePlace(경복궁, 경복궁)).toBe(true);
    expect(isSamePlace(경복궁, { lat: 37.5796, lng: 126.9772 })).toBe(true);
  });

  it('다른 곳은 아니다', () => {
    expect(isSamePlace(경복궁, 남산타워)).toBe(false);
  });
});
