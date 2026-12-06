import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { trips } from '@/db/schema';
import { diffDays, todayInSeoul } from '@/lib/dates';
import { notFound } from '@/lib/errors';
import type { TripContext } from './auth';
import { type KmaSkipReason, type KmaWarning, kmaShortTerm, kmaWarnings } from './kma';

/**
 * 여행지 날씨.
 *
 * **Open-Meteo** 를 쓴다. 이유
 *  - API 키가 없다 → 콘솔 설정·키 관리·재발급 절차가 전부 사라진다
 *  - 전 세계를 지원한다 (기상청 API 는 국내만이라 해외 여행에 쓸 수 없다)
 *  - 지오코딩도 같은 곳에서 무료로 제공하고 한국어 검색이 된다
 *
 * 좌표는 여행에 캐시한다. 목적지 텍스트("오사카")만으로는 날씨를 볼 수 없고,
 * 매 요청마다 지오코딩을 부르면 외부 API 를 낭비한다.
 *
 * 예보는 과거로 갈 수 없고 미래도 약 16일까지다. 여행이 그 범위를 벗어나면
 * **없는 데이터를 지어내지 않고** 범위 밖이라고 알린다.
 */

const GEOCODE_URL = 'https://geocoding-api.open-meteo.com/v1/search';
const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
const TIMEOUT_MS = 8000;

/** 예보는 자주 바뀌지 않는다. 같은 좌표를 30분간 재사용해 외부 호출을 줄인다. */
const CACHE_TTL_MS = 30 * 60 * 1000;
const cache = new Map<string, { at: number; days: WeatherDay[] }>();

export interface WeatherDay {
  date: string;
  /** WMO weather code */
  code: number;
  label: string;
  icon: string;
  tempMin: number;
  tempMax: number;
  /** 강수 확률 % */
  rainChance: number;
  /** 강수량 mm */
  rainMm: number;
  /** 어디서 온 값인지 — 화면에 출처를 적어 숫자의 근거를 밝힌다 */
  source: 'kma' | 'model';
}

export interface WeatherResult {
  /** 좌표를 못 찾았거나 예보 범위를 벗어나면 days 가 빈 배열이다 */
  days: WeatherDay[];
  /** 지오코딩이 찾은 지명 — 화면에 노출해 엉뚱한 곳인지 확인할 수 있게 한다 */
  placeName: string | null;
  timezone: string | null;
  /** 데이터가 없을 때의 이유 — 사용자에게 그대로 보여줄 수 있는 문장 */
  reason: string | null;
  /** 현재 발효 중인 기상특보 (국내·여행이 임박했을 때만) */
  warnings: KmaWarning[];
  /**
   * 기상청 단기예보를 **왜 쓰지 못했는지** (`null` = 썼다).
   *
   * 진단용이다 — 날씨 자체는 모델 예보로 정상 표시되고, 각 날짜의 출처는 이미
   * `day.source` 에 있다. 없는 것은 **"왜 기상청이 아닌가"** 였다. 그게 없어서
   * 스모크의 "국내 임박 예보는 기상청 값이다" 가 실패할 때마다 기상청 API 를 직접
   * 찔러보는 조사를 손으로 해야 했다.
   *
   * 화면에는 쓰지 않는다. 사용자에게 "napping" 같은 말을 보여줄 이유가 없다.
   */
  kmaSkipped: KmaSkipReason | null;
}

/**
 * WMO weather code → 한국어 + 이모지.
 * https://open-meteo.com/en/docs 의 코드 표를 묶음 단위로 정리했다.
 */
function describe(code: number): { label: string; icon: string } {
  if (code === 0) return { label: '맑음', icon: '☀️' };
  if (code === 1) return { label: '대체로 맑음', icon: '🌤️' };
  if (code === 2) return { label: '구름 조금', icon: '⛅' };
  if (code === 3) return { label: '흐림', icon: '☁️' };
  if (code === 45 || code === 48) return { label: '안개', icon: '🌫️' };
  if (code >= 51 && code <= 57) return { label: '이슬비', icon: '🌦️' };
  if (code >= 61 && code <= 65) return { label: '비', icon: '🌧️' };
  if (code === 66 || code === 67) return { label: '어는 비', icon: '🌧️' };
  // 68·69 는 기상청 PTY '비/눈'(진눈깨비)을 옮겨 담는 자리다
  if (code === 68 || code === 69) return { label: '비/눈', icon: '🌨️' };
  if (code >= 71 && code <= 77) return { label: '눈', icon: '🌨️' };
  if (code >= 80 && code <= 82) return { label: '소나기', icon: '🌦️' };
  if (code === 85 || code === 86) return { label: '소낙눈', icon: '🌨️' };
  if (code === 95) return { label: '천둥번개', icon: '⛈️' };
  if (code === 96 || code === 99) return { label: '우박·뇌우', icon: '⛈️' };
  return { label: '알 수 없음', icon: '•' };
}

interface GeoHit {
  lat: number;
  lng: number;
  name: string;
  timezone: string;
}

/**
 * 지오코딩 결과를 **세 가지로 구분**한다.
 *
 * `none`(그런 지명이 없다)과 `error`(지금 못 물어봤다)를 섞으면 안 된다.
 * 일시적인 타임아웃을 "없음"으로 캐시해버리면, 그 여행은 목적지를 고칠 때까지
 * 영원히 "위치를 찾지 못했습니다"가 남는다. 실제로 Open-Meteo 지오코더가
 * 특정 질의에서만 8초 타임아웃을 내는 상황을 겪었다.
 */
type GeoResult =
  | { status: 'found'; hit: GeoHit }
  | { status: 'none' }
  | { status: 'error' };

/** 지오코딩은 화면 렌더 경로에 있다 — 예보보다 짧게 끊고 나중에 다시 시도한다. */
const GEOCODE_TIMEOUT_MS = 4000;

const KAKAO_ADDRESS_URL = 'https://dapi.kakao.com/v2/local/search/address.json';

/**
 * 국내 목적지는 **카카오 주소 검색**으로 먼저 찾는다.
 *
 * Open-Meteo 지오코더는 한국 지명을 자주 틀린다. 실측:
 *   부산 → 경상북도의 작은 마을, 강릉 → 북한 황해북도, 제주·경주 → 아예 없음.
 * 엉뚱한 곳의 날씨를 조용히 보여주는 것이 최악이므로 국내는 카카오를 쓴다.
 *
 * 주소 검색은 **행정구역·주소만** 매칭한다 — 그래서 "오사카" 같은 해외 지명은
 * 결과가 비고(가게 이름에 걸리지 않는다) 자연스럽게 Open-Meteo 로 넘어간다.
 * 키워드 검색을 쓰면 "오사카"가 서울의 일식집에 매칭되므로 쓰지 않는다.
 */
async function geocodeKakao(query: string): Promise<GeoResult> {
  const key = process.env.KAKAO_REST_API_KEY;
  if (!key) return { status: 'none' };

  const url = new URL(KAKAO_ADDRESS_URL);
  url.searchParams.set('query', query);
  url.searchParams.set('size', '1');

  const res = await fetch(url, {
    headers: { Authorization: `KakaoAK ${key}` },
    cache: 'no-store',
    signal: AbortSignal.timeout(GEOCODE_TIMEOUT_MS),
  });
  if (!res.ok) return { status: 'error' };

  const data = (await res.json()) as {
    documents?: { address_name: string; x: string; y: string }[];
  };
  const hit = data.documents?.[0];
  if (!hit) return { status: 'none' };

  const lat = Number(hit.y);
  const lng = Number(hit.x);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return { status: 'none' };

  return { status: 'found', hit: { lat, lng, name: hit.address_name, timezone: 'Asia/Seoul' } };
}

/** 목적지 텍스트 → 좌표 (해외) */
async function geocodeOpenMeteo(query: string): Promise<GeoResult> {
  const url = new URL(GEOCODE_URL);
  url.searchParams.set('name', query);
  url.searchParams.set('count', '1');
  url.searchParams.set('language', 'ko');

  const res = await fetch(url, {
    cache: 'no-store',
    signal: AbortSignal.timeout(GEOCODE_TIMEOUT_MS),
  });
  if (!res.ok) return { status: 'error' };

  const data = (await res.json()) as {
    results?: {
      latitude: number;
      longitude: number;
      name: string;
      country?: string;
      admin1?: string;
      timezone: string;
    }[];
  };
  const hit = data.results?.[0];
  if (!hit) return { status: 'none' };

  return {
    status: 'found',
    hit: {
      lat: hit.latitude,
      lng: hit.longitude,
      // 어디를 찾았는지 사람이 판단할 수 있을 만큼 적는다
      name: [hit.name, hit.admin1, hit.country].filter(Boolean).join(', '),
      timezone: hit.timezone,
    },
  };
}

/** 국내(카카오) → 해외(Open-Meteo) 순서. 한쪽이 죽어도 다른 쪽은 시도한다. */
async function geocode(query: string): Promise<GeoResult> {
  let transient = false;
  try {
    const kakao = await geocodeKakao(query);
    if (kakao.status === 'found') return kakao;
    if (kakao.status === 'error') transient = true;
  } catch {
    transient = true; // 카카오가 죽어도 해외 지오코더는 시도한다
  }

  try {
    const abroad = await geocodeOpenMeteo(query);
    // 카카오가 일시 오류였다면 "없음" 이라고 단정하지 않는다 (국내 지명일 수 있다)
    if (abroad.status === 'none' && transient) return { status: 'error' };
    return abroad;
  } catch {
    return { status: 'error' };
  }
}

/**
 * 최근에 일시 실패한 여행 — 잠시 다시 부르지 않는다.
 *
 * DB 에 기록하지 않는 이유: 일시 실패는 **잊혀야** 한다.
 * `geocoded_at` 에 박으면 목적지를 고칠 때까지 영원히 "못 찾음"으로 남는다.
 */
const geocodeNap = new Map<string, number>();
const GEOCODE_NAP_MS = 10 * 60 * 1000;

/**
 * 여행의 좌표를 확보한다. 이미 캐시돼 있으면 그대로 쓰고,
 * 없으면 한 번 지오코딩해서 저장한다.
 *
 * **"그런 지명이 없음" 은 `geocoded_at` 에 박아 캐시**한다 — 안 그러면 못 찾는 목적지에서
 * 화면을 열 때마다 외부 API 를 두드린다.
 * **일시 실패는 박지 않는다** — 10분 뒤 다시 시도한다(위 `geocodeNap`).
 */
async function resolveLocation(
  tripId: string,
): Promise<{ hit: GeoHit | null; transient: boolean }> {
  const [trip] = await db
    .select({
      destination: trips.destination,
      lat: trips.lat,
      lng: trips.lng,
      geoTimezone: trips.geoTimezone,
      geoName: trips.geoName,
      geocodedAt: trips.geocodedAt,
    })
    .from(trips)
    .where(eq(trips.id, tripId))
    .limit(1);

  if (!trip) throw notFound('여행을 찾을 수 없습니다');

  if (trip.lat != null && trip.lng != null) {
    return {
      hit: {
        lat: trip.lat,
        lng: trip.lng,
        name: trip.geoName ?? '',
        timezone: trip.geoTimezone ?? 'auto',
      },
      transient: false,
    };
  }
  // 없는 지명이라고 확인된 여행은 다시 부르지 않는다
  if (trip.geocodedAt) return { hit: null, transient: false };
  if (!trip.destination?.trim()) return { hit: null, transient: false };

  const napUntil = geocodeNap.get(tripId);
  if (napUntil && Date.now() < napUntil) return { hit: null, transient: true };

  let result: GeoResult;
  try {
    result = await geocode(trip.destination.trim());
  } catch {
    result = { status: 'error' };
  }

  if (result.status === 'error') {
    // 지금 못 물어본 것이지 없는 곳이 아니다 → DB 에 박지 않고 조금 쉰다
    geocodeNap.set(tripId, Date.now() + GEOCODE_NAP_MS);
    return { hit: null, transient: true };
  }

  const hit = result.status === 'found' ? result.hit : null;
  geocodeNap.delete(tripId);

  await db
    .update(trips)
    .set({
      lat: hit?.lat ?? null,
      lng: hit?.lng ?? null,
      geoTimezone: hit?.timezone ?? null,
      geoName: hit?.name ?? null,
      geocodedAt: new Date(),
    })
    .where(eq(trips.id, tripId));

  return { hit, transient: false };
}

/**
 * 목적지를 바꾸면 좌표 캐시를 버린다 (updateTrip 에서 호출).
 * 일시 실패 휴식도 함께 푼다 — 목적지를 고쳐 넣은 사람은 바로 결과를 보고 싶다.
 */
export async function clearLocationCache(tripId: string): Promise<void> {
  geocodeNap.delete(tripId);
  await db
    .update(trips)
    .set({ lat: null, lng: null, geoTimezone: null, geoName: null, geocodedAt: null })
    .where(eq(trips.id, tripId));
}

async function fetchForecast(hit: GeoHit): Promise<WeatherDay[]> {
  const key = `${hit.lat.toFixed(3)},${hit.lng.toFixed(3)}`;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.days;

  const url = new URL(FORECAST_URL);
  url.searchParams.set('latitude', String(hit.lat));
  url.searchParams.set('longitude', String(hit.lng));
  url.searchParams.set(
    'daily',
    'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum',
  );
  // 현지 날짜 기준으로 받아야 일정 날짜와 맞물린다
  url.searchParams.set('timezone', hit.timezone || 'auto');
  url.searchParams.set('forecast_days', '16');

  const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`forecast ${res.status}`);

  const data = (await res.json()) as {
    daily?: {
      time: string[];
      weather_code: number[];
      temperature_2m_max: number[];
      temperature_2m_min: number[];
      precipitation_probability_max: (number | null)[];
      precipitation_sum: (number | null)[];
    };
  };

  const daily = data.daily;
  if (!daily) return [];

  const days: WeatherDay[] = daily.time.map((date, i) => {
    const code = daily.weather_code[i] ?? 0;
    const { label, icon } = describe(code);
    return {
      date,
      code,
      label,
      icon,
      tempMin: Math.round(daily.temperature_2m_min[i] ?? 0),
      tempMax: Math.round(daily.temperature_2m_max[i] ?? 0),
      rainChance: Math.round(daily.precipitation_probability_max[i] ?? 0),
      rainMm: Math.round((daily.precipitation_sum[i] ?? 0) * 10) / 10,
      source: 'model',
    };
  });

  cache.set(key, { at: Date.now(), days });
  return days;
}

/**
 * 여행 기간의 날씨. 기간이 없으면 오늘부터 5일을 돌려준다.
 * 예보 범위를 벗어난 날짜는 **빼고** 준다 — 없는 값을 채워 보여주면 안 된다.
 */
export async function tripWeather(ctx: TripContext): Promise<WeatherResult> {
  const [trip] = await db
    .select({
      destination: trips.destination,
      startDate: trips.startDate,
      endDate: trips.endDate,
    })
    .from(trips)
    .where(eq(trips.id, ctx.tripId))
    .limit(1);

  if (!trip) throw notFound('여행을 찾을 수 없습니다');

  if (!trip.destination?.trim()) {
    return {
      days: [],
      placeName: null,
      timezone: null,
      reason: '목적지를 입력하면 날씨를 보여드립니다',
      warnings: [],
      kmaSkipped: null,
    };
  }

  const { hit, transient } = await resolveLocation(ctx.tripId);
  if (!hit) {
    return {
      days: [],
      placeName: null,
      timezone: null,
      // 일시 실패와 "없는 지명" 은 사용자가 할 일이 다르다 — 문구도 달라야 한다
      reason: transient
        ? '날씨 위치를 확인하지 못했습니다. 잠시 후 다시 열어보세요.'
        : `“${trip.destination}” 위치를 찾지 못했습니다. 목적지를 도시 이름으로 적어보세요.`,
      warnings: [],
      kmaSkipped: null,
    };
  }

  const now = Date.now();

  // 특보·국내 단기예보는 **여행 화면을 막지 않는다.** 실패하면 그냥 없는 것으로 둔다.
  const [all, kma, warnings] = await Promise.all([
    fetchForecast(hit).catch(() => null),
    kmaShortTerm(hit.lat, hit.lng, hit.name, now).catch((e) => {
      console.error('[weather] 기상청 단기예보 실패', e);
      return { days: [], skipped: 'error' as const };
    }),
    warningsIfSoon(hit.name, trip.startDate, trip.endDate, now),
  ]);

  if (!all) {
    return {
      days: [],
      placeName: hit.name || null,
      timezone: hit.timezone,
      reason: '날씨를 가져오지 못했습니다. 잠시 후 다시 시도해 주세요.',
      warnings,
      kmaSkipped: kma.skipped,
    };
  }

  const merged = mergeKma(all, kma.days);

  // 여행 기간과 겹치는 날만 남긴다
  const days =
    trip.startDate && trip.endDate
      ? merged.filter((d) => d.date >= trip.startDate! && d.date <= trip.endDate!)
      : merged.slice(0, 5);

  if (days.length === 0) {
    const first = merged[0]?.date;
    const last = merged.at(-1)?.date;
    return {
      days: [],
      placeName: hit.name || null,
      timezone: hit.timezone,
      // 왜 비어 있는지 정확히 알려준다 (지난 여행인지, 너무 먼 미래인지)
      reason:
        trip.endDate && first && trip.endDate < first
          ? '이미 지난 여행이라 예보가 없습니다'
          : `예보는 ${last ?? ''} 까지만 제공됩니다. 여행이 가까워지면 표시됩니다.`,
      warnings,
      kmaSkipped: kma.skipped,
    };
  }

  return {
    days,
    placeName: hit.name || null,
    timezone: hit.timezone,
    reason: null,
    warnings,
    kmaSkipped: kma.skipped,
  };
}

/**
 * 국내 단기예보(0~3일)로 해당 날짜를 **덮어쓴다.** 4일 이후는 글로벌 모델을 그대로 둔다.
 *
 * 기온이 비어 있는 날은 덮어쓰지 않는다 — 예보 끝단에서 `TMN`/`TMX` 가 없을 수 있고,
 * 그때 0°를 채우면 모델 값보다 나쁘다.
 */
function mergeKma(model: WeatherDay[], kma: { date: string; code: number; tempMin: number | null; tempMax: number | null; rainChance: number; rainMm: number }[]): WeatherDay[] {
  if (kma.length === 0) return model;

  const byDate = new Map(model.map((d) => [d.date, d]));
  for (const k of kma) {
    if (k.tempMin == null || k.tempMax == null) continue;
    const { label, icon } = describe(k.code);
    byDate.set(k.date, {
      date: k.date,
      code: k.code,
      label,
      icon,
      tempMin: Math.round(k.tempMin),
      tempMax: Math.round(k.tempMax),
      rainChance: k.rainChance,
      rainMm: k.rainMm,
      source: 'kma',
    });
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * 특보는 **지금 발효 중인 것**이다. 두 달 뒤 여행 화면에 오늘의 폭염경보를 띄우면 소음이다.
 * 여행이 오늘부터 3일 안에 시작하거나 이미 진행 중일 때만 가져온다.
 */
async function warningsIfSoon(
  placeName: string | null,
  startDate: string | null,
  endDate: string | null,
  nowMs: number,
): Promise<KmaWarning[]> {
  const today = todayInSeoul();
  if (startDate) {
    const untilStart = diffDays(today, startDate);
    const untilEnd = endDate ? diffDays(today, endDate) : untilStart;
    if (untilStart > 3 || untilEnd < 0) return [];
  }
  try {
    return await kmaWarnings(placeName, nowMs);
  } catch (e) {
    console.error('[weather] 기상특보 조회 실패', e);
    return [];
  }
}
