import { type KmaDay, type KmaFcstItem, baseSlot, foldDays } from '@/lib/kma-fcst';
import { decodeEucKr } from '@/lib/euckr';
import { isDomestic, toGrid } from '@/lib/kma-grid';
import {
  type RegionRow,
  foldAfsDays,
  parseAfsDl,
  parseRegionList,
  pickRegionId,
} from '@/lib/kma-reg';
import { parseWarnings, regionKeys, warnTimeLabel, warningsFor } from '@/lib/kma-warn';

/**
 * 기상청 연동.
 *
 * **국내 단기예보(0~3일)** 와 **기상특보** 두 가지만 쓴다.
 *  - 국내 1~3일 강수 유무는 글로벌 모델보다 기상청이 낫다(5km 격자 + 실황 반영).
 *  - 특보(태풍·폭염·호우)는 Open-Meteo 에 아예 없는데, 여행에서는 예보보다 중요할 때가 있다.
 *
 * 4일 이후·해외는 Open-Meteo 를 계속 쓴다. 기상청 단기예보는 3일까지고 중기예보는
 * 광역·텍스트라 같은 화면에 섞으면 해상도가 들쭉날쭉해진다.
 *
 * **키가 없으면 조용히 비활성**된다 — 날씨는 부가 정보이므로 키 하나로 여행 화면이 죽으면 안 된다.
 *
 * ## 두 종류의 키 (실측으로 확인)
 * | 발급처 | 키 모양 | 호스트 | 파라미터 |
 * |---|---|---|---|
 * | `apihub.kma.go.kr` (기상청 API 허브) | 22자 영숫자 | `apihub.kma.go.kr` | `authKey` |
 * | `data.go.kr` (공공데이터포털) | 44자 이상, `+/=` 또는 `%XX` | `apis.data.go.kr` | `serviceKey` |
 *
 * 키를 반대쪽에 넣으면 apihub 는 403, 포털은 **본문 `Unauthorized` 평문**을 준다.
 * 그래서 키 모양으로 판별한다 — 사용자가 어느 쪽에서 받아도 동작한다.
 */

const TYP01 = 'https://apihub.kma.go.kr/api/typ01/url';

const TIMEOUT_MS = 8000;
/** 단기예보는 3시간마다 발표된다. 같은 발표를 30분 재사용해도 최신성을 잃지 않는다. */
const FCST_TTL_MS = 30 * 60 * 1000;
/** 특보는 수시로 바뀌므로 짧게 잡는다. */
const WARN_TTL_MS = 10 * 60 * 1000;

const fcstCache = new Map<string, { at: number; days: KmaDay[] }>();
const warnCache = new Map<string, { at: number; warnings: KmaWarning[] }>();

/**
 * 실패 후 잠시 쉰다.
 *
 * 키가 아직 **활용신청 승인 전**이면 매 요청이 403 이다. 그대로 두면 여행 화면을 열 때마다
 * 외부 호출을 한 번씩 낭비하고, 호출 한도까지 깎는다. 10분 쉬면 승인 직후에도 곧 살아난다.
 */
const BACKOFF_MS = 10 * 60 * 1000;

/**
 * 백오프는 **기능별로 따로** 잡는다.
 * 실제로 한쪽만 활용신청이 승인된 상태를 겪었다 — 하나의 타이머를 공유하면
 * 미승인 API 의 403 이 승인된 API 까지 10분간 막아버린다.
 */
type Feature = 'fcst' | 'fcstReg' | 'warn';
const sleepUntil: Record<Feature, number> = { fcst: 0, fcstReg: 0, warn: 0 };

function napping(which: Feature, nowMs: number): boolean {
  return nowMs < sleepUntil[which];
}

function nap(which: Feature, nowMs: number): void {
  sleepUntil[which] = nowMs + BACKOFF_MS;
}

export interface KmaWarning {
  /** 예: `폭염경보` */
  title: string;
  /** 예: `강원` */
  region: string;
  /** 예: `8/1 12:00 발효` */
  detail: string | null;
}

function apiKey(): string {
  return process.env.KMA_API_KEY?.trim() ?? '';
}

export function kmaEnabled(): boolean {
  return apiKey().length > 0;
}

/** apihub 키인지 (22자 안팎의 영숫자). 아니면 공공데이터포털 키로 본다. */
function isApiHubKey(key: string): boolean {
  return key.length <= 32 && /^[A-Za-z0-9_-]+$/.test(key);
}

/** 단기예보 요청 URL. 발급처에 따라 호스트·인증 파라미터가 다르다. */
function vilageFcstUrl(params: Record<string, string>): string {
  const key = apiKey();
  const qs = new URLSearchParams(params).toString();

  if (isApiHubKey(key)) {
    return `https://apihub.kma.go.kr/api/typ02/openApi/VilageFcstInfoService_2.0/getVilageFcst?${qs}&authKey=${key}`;
  }
  // 포털 키는 이미 퍼센트 인코딩된 형태(Encoding 키)일 수 있다.
  // 그대로 URLSearchParams 에 넣으면 `%2B` 가 `%252B` 로 이중 인코딩되어 인증이 깨진다.
  const serviceKey = /%[0-9A-Fa-f]{2}/.test(key) ? key : encodeURIComponent(key);
  return `https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0/getVilageFcst?serviceKey=${serviceKey}&${qs}`;
}

/**
 * 응답 읽기. 두 게이트웨이 모두 **오류를 정상 응답처럼** 준다:
 *  - 포털: HTTP 200 + `<OpenAPI_ServiceResponse><returnAuthMsg>…` XML, 또는 401 + 평문 `Unauthorized`
 *  - apihub: HTTP 403 + `{"result":{"status":403,"message":"활용신청이 필요한 API 입니다."}}`
 *
 * 그냥 JSON.parse 하면 "날씨 없음"으로만 보이고 원인을 못 찾는다. 그래서 메시지를 살려 던진다.
 */
async function fetchJsonItems(url: string): Promise<Record<string, string>[]> {
  const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) });
  const text = await res.text();
  const head = text.trimStart();

  if (head.startsWith('<')) {
    const msg = /<returnAuthMsg>(.*?)<\/returnAuthMsg>/.exec(text)?.[1];
    throw new Error(`기상청(포털) 오류: ${msg ?? 'XML 응답'}`);
  }
  if (!head.startsWith('{') && !head.startsWith('[')) {
    throw new Error(`기상청 오류: HTTP ${res.status} ${text.trim().slice(0, 60)}`);
  }

  const data = JSON.parse(text) as {
    result?: { status?: number; message?: string };
    response?: {
      header?: { resultCode?: string; resultMsg?: string };
      body?: { items?: { item?: Record<string, string>[] } | string };
    };
  };

  // apihub 의 오류 형식
  if (data.result?.status && data.result.status !== 200) {
    throw new Error(`기상청(apihub) 오류 ${data.result.status}: ${data.result.message ?? ''}`);
  }

  const header = data.response?.header;
  // 03 = NO_DATA. 자료가 없는 것은 오류가 아니라 "없음"이다.
  if (header?.resultCode === '03') return [];
  if (header && header.resultCode !== '00') {
    throw new Error(`기상청 응답 오류: ${header.resultMsg ?? '알 수 없음'}`);
  }

  const bag = data.response?.body?.items;
  const items = bag && typeof bag === 'object' ? bag.item : undefined;
  return Array.isArray(items) ? items : [];
}

/**
 * 국내 단기예보. 오늘부터 최대 3일치.
 * 국내가 아니면 호출하지 않는다 — 격자 변환은 한반도 밖에서도 숫자를 뱉는다.
 */
export async function kmaShortTerm(
  lat: number,
  lng: number,
  addressName: string | null,
  nowMs: number,
): Promise<KmaDay[]> {
  if (!kmaEnabled() || !isDomestic(lat, lng)) return [];

  // 1순위: 격자(5km·시간별·강수량 mm). 미승인이면 403 → 백오프하고 구역 예보로 넘어간다.
  const grid = await gridForecast(lat, lng, nowMs).catch((e) => {
    console.error('[kma] 격자 단기예보 실패 (구역 예보로 대체)', e);
    return [];
  });
  if (grid.length > 0) return grid;

  // 2순위: 예보구역(12시간 구간). apihub 는 API 별로 활용신청이 갈려서 한쪽만 열릴 수 있다.
  return regionForecast(addressName, nowMs).catch((e) => {
    console.error('[kma] 구역 단기예보 실패', e);
    return [];
  });
}

/** 격자 기반 `getVilageFcst` */
async function gridForecast(lat: number, lng: number, nowMs: number): Promise<KmaDay[]> {
  const { nx, ny } = toGrid(lat, lng);
  const { baseDate, baseTime } = baseSlot(nowMs);
  const key = `${nx},${ny},${baseDate}${baseTime}`;

  const cached = fcstCache.get(key);
  if (cached && nowMs - cached.at < FCST_TTL_MS) return cached.days;
  if (napping('fcst', nowMs)) return [];

  let items: Record<string, string>[];
  try {
    items = await fetchJsonItems(
      vilageFcstUrl({
        pageNo: '1',
        // 3일치 × 12카테고리 × 시간별이면 800줄을 넘는다. 페이지를 나누면 하루가 잘린다.
        numOfRows: '1000',
        dataType: 'JSON',
        base_date: baseDate,
        base_time: baseTime,
        nx: String(nx),
        ny: String(ny),
      }),
    );
  } catch (e) {
    nap('fcst', nowMs);
    throw e;
  }

  const days = foldDays(items as unknown as KmaFcstItem[]);
  fcstCache.set(key, { at: nowMs, days });
  return days;
}

/**
 * 예보구역 기반 `fct_afs_dl`.
 *
 * 구역 목록은 거의 바뀌지 않으므로 하루 캐시한다 — 예보를 볼 때마다 30KB 를 다시 받을 이유가 없다.
 */
const REGION_LIST_TTL_MS = 24 * 60 * 60 * 1000;
let regionList: { at: number; rows: RegionRow[] } | null = null;

async function fetchEucKrText(url: string, which: 'fcstReg' | 'warn', nowMs: number): Promise<string> {
  const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) });
  const bytes = new Uint8Array(await res.arrayBuffer());

  // 오류는 UTF-8 JSON 으로 온다. 정상 응답은 EUC-KR 텍스트다.
  if (bytes[0] === 0x7b /* '{' */) {
    nap(which, nowMs);
    const msg = (JSON.parse(new TextDecoder().decode(bytes)) as { result?: { message?: string } })
      .result?.message;
    throw new Error(`기상청 오류: ${msg ?? '알 수 없음'}`);
  }
  return decodeEucKr(bytes);
}

async function regionForecast(addressName: string | null, nowMs: number): Promise<KmaDay[]> {
  const keys = regionKeys(addressName);
  if (!keys.city && !keys.province) return [];
  if (napping('fcstReg', nowMs)) return [];

  if (!regionList || nowMs - regionList.at > REGION_LIST_TTL_MS) {
    const text = await fetchEucKrText(
      `${TYP01}/fct_shrt_reg.php?tmfc=0&disp=1&help=1&authKey=${apiKey()}`,
      'fcstReg',
      nowMs,
    );
    regionList = { at: nowMs, rows: parseRegionList(text) };
  }

  const regId = pickRegionId(regionList.rows, keys);
  if (!regId) return [];

  const cached = fcstCache.get(regId);
  if (cached && nowMs - cached.at < FCST_TTL_MS) return cached.days;

  const text = await fetchEucKrText(
    `${TYP01}/fct_afs_dl.php?reg=${regId}&tmfc=0&disp=1&help=1&mode=0&authKey=${apiKey()}`,
    'fcstReg',
    nowMs,
  );
  const days = foldAfsDays(parseAfsDl(text));
  fcstCache.set(regId, { at: nowMs, days });
  return days;
}

/**
 * 현재 발효 중인 기상특보.
 *
 * apihub 의 `wrn_now_data.php` 는 **지금 발효 중인 것만** 준다 — 발표 이력을 훑어
 * 해제分을 걸러내는 것보다 안전하다. 포털 키만 있는 경우 이 엔드포인트가 없어 건너뛴다
 * (특보를 억지로 다른 서비스에서 짜맞추면 잘못된 특보를 띄울 위험이 있다).
 */
export async function kmaWarnings(
  addressName: string | null,
  nowMs: number,
): Promise<KmaWarning[]> {
  const key = apiKey();
  if (!key || !isApiHubKey(key)) return [];

  const keys = regionKeys(addressName);
  if (!keys.province && !keys.city) return []; // 국내 주소가 아니다

  const cacheKey = `${keys.province ?? ''}|${keys.city ?? ''}`;
  const cached = warnCache.get(cacheKey);
  if (cached && nowMs - cached.at < WARN_TTL_MS) return cached.warnings;
  if (napping('warn', nowMs)) return [];

  // 기상청 특보는 EUC-KR 고정이다 (`charset=utf-8` 을 붙여도 무시된다 — 실측)
  const text = await fetchEucKrText(
    `${TYP01}/wrn_now_data.php?fe=f&tm=&disp=0&help=1&authKey=${key}`,
    'warn',
    nowMs,
  );
  const rows = parseWarnings(text);
  const warnings = warningsFor(rows, keys).map((r) => ({
    title: r.title,
    region: r.region || r.parentRegion,
    detail: r.effectiveAt ? `${warnTimeLabel(r.effectiveAt)} 발효` : null,
  }));

  warnCache.set(cacheKey, { at: nowMs, warnings });
  return warnings;
}

/** 테스트·진단용 캐시 비우기 */
export function clearKmaCache(): void {
  fcstCache.clear();
  warnCache.clear();
  sleepUntil.fcst = 0;
  sleepUntil.fcstReg = 0;
  sleepUntil.warn = 0;
  regionList = null;
}
