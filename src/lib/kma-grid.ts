/**
 * 위경도 → 기상청 동네예보 격자(nx, ny) 변환.
 *
 * 기상청 단기예보 API 는 좌표를 받지 않는다. 5km 격자 번호만 받는다.
 * 변환식은 기상청이 배포하는 Lambert Conformal Conic 투영 코드와 같은 상수를 쓴다.
 *
 * 순수 함수로 분리한 이유: 네트워크 없이 검증할 수 있어야 한다.
 * 격자를 하나 틀리면 옆 동네 날씨가 조용히 나오는데, 그건 눈으로 알아채기 어렵다.
 */

const RE = 6371.00877; // 지구 반경 (km)
const GRID = 5.0; // 격자 간격 (km)
const SLAT1 = 30.0; // 표준 위도 1
const SLAT2 = 60.0; // 표준 위도 2
const OLON = 126.0; // 기준점 경도
const OLAT = 38.0; // 기준점 위도
const XO = 43; // 기준점 X 격자
const YO = 136; // 기준점 Y 격자

const DEGRAD = Math.PI / 180.0;

// 투영 상수는 입력과 무관하므로 한 번만 계산한다
const re = RE / GRID;
const slat1 = SLAT1 * DEGRAD;
const slat2 = SLAT2 * DEGRAD;
const olon = OLON * DEGRAD;
const olat = OLAT * DEGRAD;

const sn =
  Math.log(Math.cos(slat1) / Math.cos(slat2)) /
  Math.log(
    Math.tan(Math.PI * 0.25 + slat2 * 0.5) / Math.tan(Math.PI * 0.25 + slat1 * 0.5),
  );
const sf = (Math.tan(Math.PI * 0.25 + slat1 * 0.5) ** sn * Math.cos(slat1)) / sn;
const ro = (re * sf) / Math.tan(Math.PI * 0.25 + olat * 0.5) ** sn;

export interface KmaGrid {
  nx: number;
  ny: number;
}

/** 위경도 → 격자. 한반도 밖 좌표를 넣으면 격자 범위를 벗어나므로 호출부가 국내인지 먼저 판단해야 한다. */
export function toGrid(lat: number, lng: number): KmaGrid {
  const ra = (re * sf) / Math.tan(Math.PI * 0.25 + lat * DEGRAD * 0.5) ** sn;

  let theta = lng * DEGRAD - olon;
  if (theta > Math.PI) theta -= 2.0 * Math.PI;
  if (theta < -Math.PI) theta += 2.0 * Math.PI;
  theta *= sn;

  return {
    nx: Math.floor(ra * Math.sin(theta) + XO + 0.5),
    ny: Math.floor(ro - ra * Math.cos(theta) + YO + 0.5),
  };
}

/**
 * 격자 → 그 격자의 중심 위경도. 기상청 배포 코드의 역변환이다.
 *
 * 예보에 쓰지는 않는다. **왕복 검증용**이다 —
 * 격자 기대값을 손으로 적으면 틀린 숫자를 테스트에 박아 넣게 된다(실제로 그렇게 됐다).
 */
export function toLatLng(nx: number, ny: number): { lat: number; lng: number } {
  const xn = nx - XO;
  const yn = ro - ny + YO;
  let ra = Math.sqrt(xn * xn + yn * yn);
  if (sn < 0) ra = -ra;

  const alat = 2.0 * Math.atan((re * sf / ra) ** (1.0 / sn)) - Math.PI * 0.5;

  let theta = 0;
  if (Math.abs(xn) > 0) {
    theta = Math.abs(yn) <= 0 ? (xn < 0 ? -Math.PI * 0.5 : Math.PI * 0.5) : Math.atan2(xn, yn);
  }

  return { lat: alat / DEGRAD, lng: (theta / sn + olon) / DEGRAD };
}

/**
 * 국내 좌표인지. 격자 변환은 한반도 밖에서도 숫자를 뱉기 때문에 이 검사가 필요하다.
 * 범위는 넉넉히 잡는다 — 제주 남단(33.1)·독도(131.9)까지 포함해야 한다.
 */
export function isDomestic(lat: number, lng: number): boolean {
  return lat >= 33.0 && lat <= 38.7 && lng >= 124.5 && lng <= 132.0;
}

/**
 * 기상특보 지점번호(stnId). 기상청은 특보를 광역 단위로 발표한다.
 *
 * 카카오 지오코딩이 돌려준 주소(`강원특별자치도 양양군`)의 앞부분으로 고른다 —
 * 좌표로 광역을 다시 판정하는 것보다 정확하고, 이미 저장해 둔 값이다.
 */
const WARNING_STATIONS: { match: RegExp; stnId: string; label: string }[] = [
  { match: /^(서울|인천|경기)/, stnId: '109', label: '서울·인천·경기' },
  { match: /^(강원)/, stnId: '105', label: '강원' },
  { match: /^(대전|세종|충남|충청남)/, stnId: '133', label: '대전·세종·충남' },
  { match: /^(충북|충청북)/, stnId: '131', label: '충북' },
  { match: /^(광주|전남|전라남)/, stnId: '156', label: '광주·전남' },
  { match: /^(전북|전라북)/, stnId: '146', label: '전북' },
  { match: /^(대구|경북|경상북)/, stnId: '143', label: '대구·경북' },
  { match: /^(부산|울산|경남|경상남)/, stnId: '159', label: '부산·울산·경남' },
  { match: /^(제주)/, stnId: '184', label: '제주' },
];

/** 주소 문자열 → 특보 지점번호. 못 찾으면 전국(108). */
export function warningStation(addressName: string | null): { stnId: string; label: string } {
  const head = (addressName ?? '').trim();
  for (const s of WARNING_STATIONS) {
    if (s.match.test(head)) return { stnId: s.stnId, label: s.label };
  }
  return { stnId: '108', label: '전국' };
}
