import type { TravelMode } from './travel';

/**
 * 외부 지도 앱 길찾기 링크.
 *
 * 왜 필요한가: 실제 소요 시간을 REST 로 받을 수 있는 건 **자동차뿐**이다
 * (카카오모빌리티 도보·대중교통 길찾기는 사업 제휴가 필요하다).
 * 도보·자전거·대중교통은 우리가 직선거리로 추정할 수밖에 없는데, 정확한 값이 필요할 때
 * **그 계산을 이미 하고 있는 앱으로 넘긴다.** 우리가 없는 숫자를 만들지 않으면서
 * 사용자는 한 번 탭으로 정확한 시간을 본다.
 *
 * 세 앱의 능력이 다르다 — 그 차이를 숨기지 않고 `note` 로 화면에 적는다.
 *
 * | 앱 | 출발→도착 | 이동수단 | 근거 |
 * |---|---|---|---|
 * | 카카오맵 | O | O (4종) | 공식 문서 (앱 스킴 + 웹 주소) |
 * | 네이버지도 | O | O (4종) | 공식 문서 (ncloud, `appname` 필수) |
 * | T맵 | **X (도착지만)** | **X** | **공식 문서 없음** |
 *
 * T맵은 출발지를 받는 파라미터가 문서화돼 있지 않다. 그래서 "1번 → 2번" 이 아니라
 * **"현재 위치 → 2번"** 이 된다. 그걸 말없이 열면 사용자는 다른 구간의 시간을 보게 되므로
 * 반드시 안내 문구를 함께 보여준다.
 */

export type MapProvider = 'kakao' | 'naver' | 'tmap';

export interface Point {
  lat: number;
  lng: number;
  /** 앱에 표시될 이름 (없으면 좌표만) */
  name?: string | null;
}

export interface RouteLink {
  provider: MapProvider;
  label: string;
  /** 앱 스킴 — 앱이 없으면 아무 일도 일어나지 않는다 (감지 불가) */
  url: string;
  /** 앱이 없을 때 열 수 있는 웹 주소. 카카오만 문서화돼 있다. */
  webUrl?: string;
  /** 이 앱의 한계 — 화면에 그대로 보여준다 */
  note?: string;
}

/** 카카오맵 `by` 값 (공식 문서) */
const KAKAO_BY: Record<TravelMode, string> = {
  car: 'car',
  transit: 'publictransit',
  walk: 'foot',
  bike: 'bicycle',
};

/** 네이버지도 경로 종류 (공식 문서: `nmap://route/{종류}`) */
const NAVER_PATH: Record<TravelMode, string> = {
  car: 'car',
  transit: 'public',
  walk: 'walk',
  bike: 'bicycle',
};

const q = (v: string | number) => encodeURIComponent(String(v));

/** 좌표는 소수 6자리까지만 — 그 이상은 앱이 무시하고 URL 만 길어진다 (6자리 ≈ 0.1m) */
const coord = (v: number) => Number(v.toFixed(6));

export function kakaoRouteLink(from: Point, to: Point, mode: TravelMode): RouteLink {
  const by = KAKAO_BY[mode];
  const params = `sp=${coord(from.lat)},${coord(from.lng)}&ep=${coord(to.lat)},${coord(to.lng)}&by=${by}`;
  return {
    provider: 'kakao',
    label: '카카오맵',
    url: `kakaomap://route?${params}`,
    // 문서에 웹 주소가 함께 있다 — PC 나 앱이 없는 기기에서도 열린다
    webUrl: `https://m.map.kakao.com/scheme/route?${params}`,
  };
}

/**
 * 네이버지도. **`appname` 이 모든 URL 에 필수**다 (공식 문서).
 * 우리 도메인을 식별자로 넘긴다.
 */
export function naverRouteLink(
  from: Point,
  to: Point,
  mode: TravelMode,
  appName: string,
): RouteLink {
  const params = [
    `slat=${coord(from.lat)}`,
    `slng=${coord(from.lng)}`,
    `sname=${q(from.name ?? '출발')}`,
    `dlat=${coord(to.lat)}`,
    `dlng=${coord(to.lng)}`,
    `dname=${q(to.name ?? '도착')}`,
    `appname=${q(appName)}`,
  ].join('&');
  return {
    provider: 'naver',
    label: '네이버지도',
    url: `nmap://route/${NAVER_PATH[mode]}?${params}`,
    note: '앱이 설치돼 있어야 열립니다',
  };
}

/**
 * T맵. **도착지만 넘길 수 있다** — 출발지 파라미터가 문서화돼 있지 않다.
 *
 * iOS 와 안드로이드가 서로 다른 이름을 쓴다는 보고가 있어(`rGoX` vs `goalx`) **둘 다 넣는다.**
 * 모르는 파라미터는 보통 무시되므로 같이 넣는 쪽이 안전하다.
 * 공식 문서가 없으므로 **언제든 깨질 수 있다** — 그래서 카카오·네이버를 먼저 놓는다.
 */
export function tmapRouteLink(to: Point): RouteLink {
  const name = q(to.name ?? '목적지');
  const x = coord(to.lng);
  const y = coord(to.lat);
  const params = [
    `goalx=${x}`,
    `goaly=${y}`,
    `goalname=${name}`,
    `rGoX=${x}`,
    `rGoY=${y}`,
    `rGoName=${name}`,
  ].join('&');
  return {
    provider: 'tmap',
    label: 'T맵',
    url: `tmap://route?${params}`,
    note: '도착지만 전달됩니다 (현재 위치에서 출발)',
  };
}

/**
 * 한 구간에 대한 외부 앱 링크 묶음.
 *
 * 순서가 의미를 갖는다: **출발지와 이동수단을 그대로 전달할 수 있는 앱을 먼저** 놓는다.
 * T맵은 둘 다 못 하므로 마지막이다.
 */
export function routeLinks(input: {
  from: Point;
  to: Point;
  mode: TravelMode;
  appName: string;
}): RouteLink[] {
  const { from, to, mode, appName } = input;
  return [
    kakaoRouteLink(from, to, mode),
    naverRouteLink(from, to, mode, appName),
    tmapRouteLink(to),
  ];
}

/** 지난번에 쓴 앱을 기억한다 — 지도 앱은 **기기**에 딸린 값이라 서버에 저장하지 않는다 */
const STORAGE_KEY = 'th_map_app';

export function rememberProvider(provider: MapProvider): void {
  try {
    localStorage.setItem(STORAGE_KEY, provider);
  } catch {
    // 사파리 프라이빗 모드 등에서 던진다 — 기억하지 못해도 기능은 그대로 동작한다
  }
}

export function lastProvider(): MapProvider | null {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return v === 'kakao' || v === 'naver' || v === 'tmap' ? v : null;
  } catch {
    return null;
  }
}
