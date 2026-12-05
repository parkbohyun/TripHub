import {
  estimateLeg,
  type LatLng,
  type Leg,
  type TravelMode,
} from '@/lib/travel';

/**
 * 카카오모빌리티 길찾기 (자동차 전용).
 *
 * 실측으로 확인한 것 (`scripts/directions-probe.mjs`):
 *   GET https://apis-navi.kakaomobility.com/v1/directions?origin=lng,lat&destination=lng,lat
 *   Authorization: KakaoAK {REST_API_KEY}
 *   → 200, routes[0].result_code = 0, routes[0].summary = { distance(m), duration(초), fare, … }
 *   경복궁 → 남산서울타워 = 6415m / 1838초 (31분)
 *
 * **좌표 순서가 `경도,위도`** 다. 위도·경도를 뒤집으면 조용히 엉뚱한 경로가 나온다
 * (오류가 아니라 그럴듯한 숫자가 돌아오므로 알아차리기 어렵다).
 *
 * 도보·자전거·대중교통은 공개 API 가 없다 → `lib/travel.ts` 의 직선거리 추정을 쓴다.
 */

const DIRECTIONS_URL = 'https://apis-navi.kakaomobility.com/v1/directions';
const TIMEOUT_MS = 4000;

/** 경로는 잘 바뀌지 않는다. 같은 구간을 매 렌더마다 다시 묻지 않는다. */
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const cache = new Map<string, { at: number; leg: Leg }>();

/**
 * 연속 실패 시 쉰다. 쿼터 초과·서비스 미활성일 때 매 요청마다 4초씩 기다리면
 * 지도 화면 전체가 느려진다 (기상청에서 같은 문제를 겪었다).
 */
let sleepUntil = 0;
const BACKOFF_MS = 10 * 60 * 1000;

/** 소수 5자리 ≈ 1m — 같은 지점을 다른 키로 캐시하지 않게 자른다 */
const key = (a: LatLng, b: LatLng) =>
  `${a.lat.toFixed(5)},${a.lng.toFixed(5)}>${b.lat.toFixed(5)},${b.lng.toFixed(5)}`;

function enabled(): boolean {
  return Boolean(process.env.KAKAO_REST_API_KEY) && Date.now() >= sleepUntil;
}

async function carRoute(from: LatLng, to: LatLng): Promise<Leg | null> {
  const cached = cache.get(key(from, to));
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.leg;
  if (!enabled()) return null;

  const url = new URL(DIRECTIONS_URL);
  // 경도,위도 순서다 (실측 확인)
  url.searchParams.set('origin', `${from.lng},${from.lat}`);
  url.searchParams.set('destination', `${to.lng},${to.lat}`);

  try {
    const res = await fetch(url, {
      headers: { Authorization: `KakaoAK ${process.env.KAKAO_REST_API_KEY}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      // 401/403(미활성·키 문제)·429(쿼터)는 바로 낫지 않는다 → 잠시 쉰다
      if (res.status === 401 || res.status === 403 || res.status === 429) {
        sleepUntil = Date.now() + BACKOFF_MS;
      }
      return null;
    }
    const data = (await res.json()) as {
      routes?: { result_code?: number; summary?: { distance?: number; duration?: number } }[];
    };
    const route = data.routes?.[0];
    // result_code 0 이 아니면 경로를 못 찾은 것이다 (섬↔내륙 등). 숫자를 만들어내지 않는다.
    if (!route || route.result_code !== 0) return null;
    const meters = route.summary?.distance;
    const seconds = route.summary?.duration;
    if (!Number.isFinite(meters) || !Number.isFinite(seconds)) return null;

    const leg: Leg = { meters: meters!, seconds: seconds!, source: 'kakao' };
    cache.set(key(from, to), { at: Date.now(), leg });
    return leg;
  } catch {
    return null;
  }
}

/**
 * 지점 목록의 연속 구간들. `points[i] → points[i+1]` 순서로 `points.length - 1` 개를 돌려준다.
 *
 * 자동차는 실제 경로를 시도하고 **실패하면 추정으로 물러난다** — 지도에 아무것도 안 뜨는 것보다
 * "추정"이라고 적힌 값이 낫다. 나머지 수단은 처음부터 추정이다.
 *
 * 구간이 많아도 한 번에 다 부르지 않는다: 한 날의 일정은 보통 3~6곳이지만
 * 누군가 20곳을 넣으면 20번 외부 호출이 된다 → 상한을 둔다.
 */
const MAX_ROUTED_LEGS = 12;

export async function legsFor(
  points: LatLng[],
  mode: TravelMode,
): Promise<Leg[]> {
  const out: Leg[] = [];
  if (points.length < 2) return out;

  const pairs: [LatLng, LatLng][] = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    pairs.push([points[i]!, points[i + 1]!]);
  }

  if (mode !== 'car') {
    return pairs.map(([a, b]) => estimateLeg(a, b, mode));
  }

  // 자동차: 상한 안에서만 실제 경로를 묻고, 나머지는 추정으로 채운다
  const routed = await Promise.all(
    pairs.map(([a, b], i) => (i < MAX_ROUTED_LEGS ? carRoute(a, b) : Promise.resolve(null))),
  );

  for (let i = 0; i < pairs.length; i += 1) {
    const [a, b] = pairs[i]!;
    out.push(routed[i] ?? estimateLeg(a, b, 'car'));
  }
  return out;
}
