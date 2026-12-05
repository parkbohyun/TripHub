/**
 * 기상청 단기예보 응답을 화면이 쓰는 하루 단위로 접는 순수 로직.
 *
 * 기상청은 **시간별 항목이 카테고리별로 평평하게** 온다.
 * `{fcstDate:'20260801', fcstTime:'0900', category:'TMP', fcstValue:'27'}` 가 하루에 수백 개.
 * 일 최고/최저, 그날의 대표 하늘 상태, 강수확률 최대치는 우리가 직접 접어야 한다.
 *
 * 네트워크와 분리해 둔 이유: 이 접기 규칙이 틀리면 "비 오는 날을 안 비 오는 날로" 보여준다.
 * 그건 눈으로 검증하기 어려우니 테스트로 못 박는다.
 */

/** 기상청 단기예보 item 한 줄 (필요한 필드만) */
export interface KmaFcstItem {
  fcstDate: string; // YYYYMMDD
  fcstTime: string; // HHmm
  category: string; // TMP, TMN, TMX, POP, PTY, SKY, PCP, SNO …
  fcstValue: string;
}

export interface KmaDay {
  /** YYYY-MM-DD */
  date: string;
  code: number;
  tempMin: number | null;
  tempMax: number | null;
  rainChance: number;
  rainMm: number;
  snowCm: number;
}

/**
 * 단기예보 발표 시각. 02·05·08·11·14·17·20·23시에 발표하고 **약 10분 뒤부터** 조회된다.
 * 발표 직후에 옛 시각을 물으면 `NO_DATA` 가 아니라 **낡은 예보**가 와서 더 위험하다.
 * 그래서 10분 여유를 두고 직전 발표를 고른다.
 */
const BASE_HOURS = [2, 5, 8, 11, 14, 17, 20, 23] as const;
const PUBLISH_DELAY_MIN = 15;

export interface KmaBase {
  baseDate: string; // YYYYMMDD
  baseTime: string; // HH00
}

/** 지금(ms, epoch) 기준으로 조회에 쓸 base_date/base_time */
export function baseSlot(nowMs: number): KmaBase {
  // 한국은 서머타임이 없으므로 UTC+9 고정 산술이 정확하다 (Intl 은 NAS small-icu 에서 못 믿는다)
  const kst = new Date(nowMs + 9 * 60 * 60_000);
  const minutesOfDay = kst.getUTCHours() * 60 + kst.getUTCMinutes();

  const ymd = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, '');

  for (let i = BASE_HOURS.length - 1; i >= 0; i -= 1) {
    const h = BASE_HOURS[i]!;
    if (minutesOfDay >= h * 60 + PUBLISH_DELAY_MIN) {
      return { baseDate: ymd(kst), baseTime: `${String(h).padStart(2, '0')}00` };
    }
  }
  // 02:15 이전 → 전날 23시 발표가 가장 최신이다
  const prev = new Date(kst.getTime() - 86_400_000);
  return { baseDate: ymd(prev), baseTime: '2300' };
}

/**
 * 강수량 문자열 → mm.
 *
 * 기상청은 숫자가 아니라 **사람이 읽는 문자열**을 준다:
 * `강수없음`, `1mm 미만`, `1.5mm`, `30.0~50.0mm`, `50.0mm 이상`.
 * 범위는 **하한**을 쓴다 — 과장해서 겁주지 않고, 0 으로 깎지도 않는다.
 */
export function parsePrecip(raw: string | undefined): number {
  const v = (raw ?? '').trim();
  if (!v || v === '-' || v.startsWith('강수없음') || v.startsWith('적설없음')) return 0;
  if (v.includes('미만')) return 0.5; // "1mm 미만" — 0 이 아니라는 사실이 중요하다
  const m = /(\d+(?:\.\d+)?)/.exec(v);
  return m ? Number(m[1]) : 0;
}

/**
 * 기상청 SKY(하늘상태) · PTY(강수형태) → WMO 코드.
 * 화면(`describe()`)이 이미 WMO 코드를 쓰므로 같은 축으로 옮겨 UI 를 하나로 유지한다.
 */
export function toWmo(sky: string | undefined, pty: string | undefined): number {
  switch (pty) {
    case '1':
      return 61; // 비
    case '2':
      return 68; // 비/눈
    case '3':
      return 71; // 눈
    case '4':
      return 80; // 소나기
    case '5':
      return 51; // 빗방울
    case '6':
      return 68; // 빗방울·눈날림
    case '7':
      return 71; // 눈날림
    default:
      break;
  }
  if (sky === '1') return 0; // 맑음
  if (sky === '3') return 2; // 구름많음
  if (sky === '4') return 3; // 흐림
  return 0;
}

/** `20260801` → `2026-08-01` */
function isoDate(yyyymmdd: string): string {
  return `${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6, 8)}`;
}

/**
 * 시간별 item 목록 → 날짜별 하루 요약.
 *
 * 접는 규칙
 * - 기온: `TMN`/`TMX` 가 있으면 그것을 쓴다(기상청이 계산한 공식 일최저·일최고).
 *   없으면 `TMP` 로 대신하지만 **오전·오후 표본이 모두 있어야** 한다 — 예보 끝단의
 *   몇 시간으로 최저·최고를 만들면 `27~27°` 같은 없는 사실이 된다.
 * - 강수확률: 그날 최대치. "오후에 80%" 를 평균해서 30% 로 만들면 우산을 안 챙긴다.
 * - 대표 날씨: **비가 오는 시각이 하루 중 하나라도 있으면 그 강수형태**를 대표로 쓴다.
 *   맑음/구름은 평균을 내도 되지만, 비는 평균을 내면 사라진다.
 * - 강수량: 시간별 합.
 */
export function foldDays(items: KmaFcstItem[]): KmaDay[] {
  interface Acc {
    tmn: number | null;
    tmx: number | null;
    temps: number[];
    /** 오전(≤09시) 표본이 있었는지 — 하루의 최저를 말할 수 있는지 판단용 */
    morning: boolean;
    /** 오후(≥15시) 표본이 있었는지 */
    afternoon: boolean;
    pop: number;
    rain: number;
    snow: number;
    skyAtNoon?: string;
    sky?: string;
    pty?: string;
  }
  const acc = new Map<string, Acc>();

  const get = (date: string): Acc => {
    let a = acc.get(date);
    if (!a) {
      a = { tmn: null, tmx: null, temps: [], morning: false, afternoon: false, pop: 0, rain: 0, snow: 0 };
      acc.set(date, a);
    }
    return a;
  };

  for (const it of items) {
    if (!it.fcstDate) continue;
    const a = get(it.fcstDate);
    const num = Number(it.fcstValue);

    switch (it.category) {
      case 'TMN':
        if (Number.isFinite(num)) a.tmn = num;
        break;
      case 'TMX':
        if (Number.isFinite(num)) a.tmx = num;
        break;
      case 'TMP': {
        if (!Number.isFinite(num)) break;
        a.temps.push(num);
        const hour = Number(it.fcstTime.slice(0, 2));
        if (hour <= 9) a.morning = true;
        if (hour >= 15) a.afternoon = true;
        break;
      }
      case 'POP':
        if (Number.isFinite(num)) a.pop = Math.max(a.pop, num);
        break;
      case 'PCP':
        a.rain += parsePrecip(it.fcstValue);
        break;
      case 'SNO':
        a.snow += parsePrecip(it.fcstValue);
        break;
      case 'SKY':
        // 정오 값을 그 날의 대표로 쓴다 (새벽 흐림 때문에 하루가 흐림이 되지 않게)
        if (it.fcstTime === '1200') a.skyAtNoon = it.fcstValue;
        a.sky ??= it.fcstValue;
        break;
      case 'PTY':
        // 비/눈은 한 시각이라도 있으면 그날의 대표다
        if (it.fcstValue !== '0' && !a.pty) a.pty = it.fcstValue;
        break;
      default:
        break;
    }
  }

  return [...acc.entries()]
    .map(([ymd, a]) => {
      /**
       * 하루의 최저·최고를 **말할 수 있을 때만** 채운다.
       *
       * 기상청이 계산한 `TMN`/`TMX` 가 둘 다 있으면 그걸 쓴다. 없으면 시간별 기온으로
       * 대신하는데, **오전·오후 표본이 모두 있어야** 한다.
       * 예보 끝단(+3일)에는 새벽 몇 시간만 오고, 오늘 오후에 조회하면 저녁만 남는다.
       * 그 몇 개로 최저·최고를 만들면 `27~27°` 처럼 **없는 사실**이 된다.
       * 그런 날은 null 로 두고, 호출부가 글로벌 모델 값을 그대로 쓴다.
       */
      const spansDay = a.morning && a.afternoon;
      const official = a.tmn != null && a.tmx != null;
      const tempMin = official ? a.tmn : spansDay ? Math.min(...a.temps) : null;
      const tempMax = official ? a.tmx : spansDay ? Math.max(...a.temps) : null;

      return {
        date: isoDate(ymd),
        code: toWmo(a.skyAtNoon ?? a.sky, a.pty),
        tempMin,
        tempMax,
        rainChance: Math.round(a.pop),
        rainMm: Math.round(a.rain * 10) / 10,
        snowCm: Math.round(a.snow * 10) / 10,
      };
    })
    .sort((x, y) => x.date.localeCompare(y.date));
}
