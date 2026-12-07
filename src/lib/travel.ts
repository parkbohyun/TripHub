/**
 * 지점 사이 이동 거리·시간.
 *
 * **자동차만 실제 경로를 받을 수 있다.** 카카오모빌리티 길찾기(`v1/directions`)는 자동차 전용이고,
 * 도보·자전거·대중교통 공개 API 는 없다. 그래서 두 종류가 섞인다:
 *
 *  - `kakao`    : 실제 도로 경로 (거리·시간이 하나의 값)
 *  - `estimate` : **직선거리에 우회 계수를 곱한 추정** (범위로 보여준다)
 *
 * 추정을 하나의 값처럼 보여주면 안 된다 — 이 앱에서 반복해서 문제가 됐던 부분이다
 * (부분 데이터로 만든 `27~27°`, 일시 실패를 영구 캐시한 지오코딩). 추정은 **범위와 근거**를
 * 함께 내보내고, 화면이 "추정"이라고 말한다.
 */

import type { IconName } from '@/components/icons';

export type TravelMode = 'walk' | 'bike' | 'transit' | 'car';

export const TRAVEL_MODES: TravelMode[] = ['walk', 'bike', 'transit', 'car'];

export const MODE_LABEL: Record<TravelMode, string> = {
  walk: '도보',
  bike: '자전거',
  transit: '대중교통',
  car: '자동차',
};

/**
 * 이동수단 아이콘. `string` 이 아니라 `IconName` 인 이유는 `lib/trip-tabs.ts` 와 같다 —
 * `string` 이었을 때 여기에 이모지가 들어가 있었고, 그래서 지도 칩만 탭바와 다른 세트였다.
 *
 * 타입만 가져오므로(`import type`) `lib/` → `components/` 런타임 의존은 생기지 않는다.
 */
export const MODE_ICON: Record<TravelMode, IconName> = {
  walk: 'walk',
  bike: 'bike',
  transit: 'bus',
  car: 'car',
};

/**
 * 이동수단별 속도(km/h)와 우회 계수.
 *
 * 우회 계수: 직선거리 대비 실제 이동거리의 배수. 도심은 격자 도로라 1.2~1.4 사이다.
 * 속도는 **문 앞에서 문 앞까지**(대기·환승·주차 포함) 기준이라 순수 주행 속도보다 낮다.
 * 정확한 값이 아니라 **자릿수를 맞추기 위한 계수**다 — 그래서 결과를 범위로 낸다.
 */
const PROFILE: Record<TravelMode, { kmh: number; detour: number }> = {
  walk: { kmh: 4.5, detour: 1.25 },
  bike: { kmh: 14, detour: 1.2 },
  // 대기·환승 때문에 실효 속도가 크게 떨어진다. 노선에 따라 편차가 가장 큰 수단이다.
  transit: { kmh: 18, detour: 1.3 },
  // 실제 경로를 못 받았을 때만 쓰는 폴백 (도심 정체 포함)
  car: { kmh: 25, detour: 1.35 },
};

export interface LatLng {
  lat: number;
  lng: number;
}

const R = 6_371_000; // 지구 반지름 (m)
const rad = (d: number) => (d * Math.PI) / 180;

/** 두 좌표의 대권거리(m). 하버사인 — 짧은 거리에서 오차가 무시할 만하다. */
export function haversine(a: LatLng, b: LatLng): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const lat1 = rad(a.lat);
  const lat2 = rad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface Leg {
  /** 이동 거리(m). `estimate` 면 직선거리 × 우회 계수. */
  meters: number;
  /** 예상 소요(초). `estimate` 면 범위의 중앙값. */
  seconds: number;
  /** 추정일 때만 있다 — 화면은 이 범위를 보여준다 */
  range?: { lowSeconds: number; highSeconds: number };
  source: 'kakao' | 'estimate';
}

/**
 * 직선거리 기반 추정.
 *
 * 범위는 ±25% 로 둔다. 실측 근거가 있는 값이 아니라 **"이 정도 자릿수"** 라는 뜻이고,
 * 그걸 하나의 숫자로 보여주면 사용자가 정확한 값으로 오해한다.
 */
export function estimateLeg(from: LatLng, to: LatLng, mode: TravelMode): Leg {
  const profile = PROFILE[mode];
  const straight = haversine(from, to);
  const meters = Math.round(straight * profile.detour);
  const seconds = Math.round((meters / 1000 / profile.kmh) * 3600);
  return {
    meters,
    seconds,
    range: { lowSeconds: Math.round(seconds * 0.8), highSeconds: Math.round(seconds * 1.25) },
    source: 'estimate',
  };
}

/** "8분" / "1시간 20분" / "1분 미만" */
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '—';
  const minutes = Math.round(seconds / 60);
  if (minutes < 1) return '1분 미만';
  if (minutes < 60) return `${minutes}분`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h}시간` : `${h}시간 ${m}분`;
}

/**
 * 추정 범위 문구. 반올림해서 두 끝이 같아지면 **범위로 쓰지 않는다** —
 * "약 8~8분" 은 범위인 척하는 단일값이라 더 나쁘다.
 */
export function formatRange(range: { lowSeconds: number; highSeconds: number }): string {
  const low = Math.max(1, Math.round(range.lowSeconds / 60));
  const high = Math.max(1, Math.round(range.highSeconds / 60));
  if (low === high) return `약 ${formatDuration(low * 60)}`;
  if (high < 60) return `약 ${low}~${high}분`;
  return `약 ${formatDuration(low * 60)}~${formatDuration(high * 60)}`;
}

/** "600m" / "6.4km" */
export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return '—';
  if (meters < 1000) return `${Math.round(meters / 10) * 10}m`;
  return `${(meters / 1000).toFixed(1)}km`;
}

/**
 * 화면에 쓰는 한 줄 — 추정이면 범위로, 실제 경로면 단일값으로.
 *
 * **이동수단은 여기 들어가지 않는다.** 전에는 앞에 이모지를 붙였는데, 이건 글자를 돌려주는
 * 함수라 아이콘으로 바꿀 수가 없다(문장 한가운데의 인라인 SVG 는 줄 높이를 흔든다).
 * 수단은 구간 목록 바로 위의 칩이 이미 말하고 있고 — 여행 전체에 하나로 적용되는 값이다 —
 * 구간마다 같은 그림을 반복하는 것은 구분에 도움이 안 된다(`icons.tsx` 5번 이유).
 *
 * 그래서 `mode` 인자도 받지 않는다. 안 쓰는 인자를 남겨두면 다음 사람이 "수단에 따라
 * 달라지는 값" 으로 읽는다.
 */
export function legLabel(leg: Leg): string {
  const time = leg.source === 'kakao' || !leg.range
    ? formatDuration(leg.seconds)
    : formatRange(leg.range);
  return `${time} · ${formatDistance(leg.meters)}`;
}

/** 화면에 보이는 거리(m)로 반올림. `formatDistance` 와 같은 자리수를 쓴다. */
export function displayMeters(meters: number): number {
  if (!Number.isFinite(meters) || meters < 0) return 0;
  // 1km 미만은 10m 단위, 그 이상은 0.1km(100m) 단위로 보여준다
  return meters < 1000 ? Math.round(meters / 10) * 10 : Math.round(meters / 100) * 100;
}

export interface LegSum {
  meters: number;
  seconds: number;
  range?: { lowSeconds: number; highSeconds: number };
  /** 하나라도 추정이 섞였으면 합계도 추정이다 */
  estimated: boolean;
}

/**
 * 구간 합계.
 *
 * **화면에 보이는 값들의 합**으로 계산한다. 원본 초·미터를 더해 마지막에 한 번만 반올림하면
 * 소수점까지는 더 정확하지만, 화면에 찍힌 부분들을 더한 값과 달라진다 —
 * `7시간 17분 + 2시간 57분 + 1시간 25분` 인데 합계가 `11시간 39분`이 아니라 `11시간 40분`으로
 * 보이면 사용자는 어느 쪽이 틀렸는지 알 수 없다. 실제로 그렇게 어긋나 있었다.
 * (정산 엔진에서 "분담액 합계 = 총액"을 못 박는 것과 같은 이유다)
 */
export function sumLegs(legs: Leg[]): LegSum {
  const minute = (s: number) => Math.round(s / 60) * 60;
  let meters = 0;
  let seconds = 0;
  let low = 0;
  let high = 0;
  let estimated = false;

  for (const leg of legs) {
    meters += displayMeters(leg.meters);
    seconds += minute(leg.seconds);
    if (leg.range) {
      estimated = true;
      // 범위도 화면과 같은 규칙으로 (최소 1분) 반올림해서 더한다
      low += Math.max(60, minute(leg.range.lowSeconds));
      high += Math.max(60, minute(leg.range.highSeconds));
    } else {
      low += minute(leg.seconds);
      high += minute(leg.seconds);
    }
  }

  return {
    meters,
    seconds,
    ...(estimated ? { range: { lowSeconds: low, highSeconds: high } } : {}),
    estimated,
  };
}

/**
 * 좌표가 사실상 같은 두 지점인지. 같은 건물 안의 두 일정(체크인·조식)에
 * "1분 미만 · 0m" 를 붙이면 잡음만 늘어난다 → 호출부가 이걸로 건너뛴다.
 */
export function isSamePlace(a: LatLng, b: LatLng): boolean {
  return haversine(a, b) < 30;
}
