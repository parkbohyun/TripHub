import type { KmaDay } from './kma-fcst';
import type { RegionKeys } from './kma-warn';

/**
 * 기상청 **예보구역 기반 단기예보** (`typ01/url/fct_afs_dl.php`).
 *
 * 격자 기반 `getVilageFcst` 가 있으면 그쪽이 낫다(5km 격자·시간별·강수량 mm).
 * 하지만 apihub 는 API 별로 활용신청이 갈려서, 격자 API 는 미승인이고 이쪽만 열린 상태를
 * 실제로 겪었다. 그래서 **구역 기반도 지원**한다 — 12시간 구간(오전/오후)이지만
 * 일 최저·최고와 강수확률·하늘상태는 그대로 얻을 수 있다.
 *
 * 실제 응답 (`disp=1`, EUC-KR):
 * ```
 * # REG_ID TM_FC        TM_EF        MOD NE STN C MAN_ID MAN_FC W1 T W2 TA ST SKY  PREP WF
 * 11D20403,202607301100,202607310000,A02,1,105,2,fls***,박수진,W,1,NW,27,0,DB01,0,맑음,=
 * ```
 * `TM_EF` 의 시각이 `0000` 이면 오전(00~12시), `1200` 이면 오후(12~24시)다.
 */

export interface RegionRow {
  id: string;
  /** 특성 — `C` 도시, `B` 육상국지, `A` 육상광역, 나머지는 해상·고속도로 등 */
  sp: string;
  name: string;
}

/** 예보구역 목록(`fct_shrt_reg.php`) 파싱 */
export function parseRegionList(text: string): RegionRow[] {
  const out: RegionRow[] = [];
  for (const line of text.split(/\r?\n/)) {
    const row = line.trim();
    if (!row || row.startsWith('#')) continue;
    const f = row.split(/\s+/).filter(Boolean);
    // REG_ID TM_ST TM_ED REG_SP REG_NAME…
    if (f.length < 5) continue;
    const [id, , , sp, ...name] = f;
    if (!id || !sp) continue;
    out.push({ id, sp, name: name.join(' ').trim() });
  }
  return out;
}

/** `양양군` → `양양`, `부산광역시` → `부산` — 기상청 구역명은 접미사를 뗀 형태다 */
function shortName(name: string): string {
  return name
    .replace(/(특별자치도|특별자치시|특별시|광역시|자치도|자치시)$/, '')
    .replace(/(시|군|구|도)$/, '');
}

/**
 * 여행지 주소 → 예보구역코드.
 *
 * **도시(`C`) 구역을 우선**한다. 같은 이름이 고속도로(`E`)·항로(`M`) 구역에도 있어서
 * (`부산-경주`, `여수-거문도`) 특성을 안 보면 엉뚱한 구역을 잡는다.
 */
export function pickRegionId(rows: RegionRow[], keys: RegionKeys): string | null {
  const candidates = [keys.city, keys.province].filter(Boolean).map((n) => shortName(n!));

  for (const want of candidates) {
    for (const sp of ['C', 'B', 'A']) {
      const hit = rows.find((r) => r.sp === sp && r.name === want);
      if (hit) return hit.id;
    }
  }
  // 이름이 완전히 같지 않을 때만 포함 검색으로 한 번 더 (예: `제주` ↔ `제주북부`)
  for (const want of candidates) {
    const hit = rows.find((r) => r.sp === 'C' && r.name.startsWith(want));
    if (hit) return hit.id;
  }
  return null;
}

export interface AfsRow {
  tmFc: string;
  tmEf: string;
  /** 기온 */
  ta: number | null;
  /** 강수확률 % */
  st: number | null;
  /** 하늘상태 코드 `DB01`~`DB04` */
  sky: string;
  /** 강수유무 코드 `0`~`4` */
  prep: string;
}

/** 동네예보(`fct_afs_dl.php`) 파싱. 헤더에서 열 위치를 읽는다. */
export function parseAfsDl(text: string): AfsRow[] {
  const lines = text.split(/\r?\n/);

  let cols: Map<string, number> | null = null;
  for (const line of lines) {
    if (!line.startsWith('#')) continue;
    const tokens = line.replace(/^#+/, '').trim().split(/[\s,]+/);
    if (tokens.includes('TM_EF') && tokens.includes('TA') && tokens.includes('SKY')) {
      cols = new Map(tokens.map((t, i) => [t, i]));
      break;
    }
  }
  if (!cols) return [];

  const iEf = cols.get('TM_EF');
  const iFc = cols.get('TM_FC');
  const iTa = cols.get('TA');
  const iSt = cols.get('ST');
  const iSky = cols.get('SKY');
  const iPrep = cols.get('PREP');
  if (iEf === undefined || iTa === undefined || iSky === undefined) return [];

  const num = (v: string | undefined): number | null => {
    const n = Number(v);
    return v !== undefined && v !== '' && Number.isFinite(n) ? n : null;
  };

  const out: AfsRow[] = [];
  for (const line of lines) {
    const row = line.trim();
    if (!row || row.startsWith('#')) continue;
    const f = row.split(',').map((c) => c.trim());
    const tmEf = f[iEf];
    if (!tmEf || !/^\d{12}$/.test(tmEf)) continue;
    out.push({
      tmFc: (iFc !== undefined ? f[iFc] : '') ?? '',
      tmEf,
      ta: num(f[iTa]),
      st: iSt !== undefined ? num(f[iSt]) : null,
      sky: f[iSky] ?? '',
      prep: (iPrep !== undefined ? f[iPrep] : '0') ?? '0',
    });
  }
  return out;
}

/** 하늘상태·강수유무 코드 → WMO 코드 (화면이 쓰는 축으로 맞춘다) */
export function afsToWmo(sky: string, prep: string): number {
  switch (prep) {
    case '1':
      return 61; // 비
    case '2':
      return 68; // 비/눈
    case '3':
      return 71; // 눈
    case '4':
      return 80; // 소나기
    default:
      break;
  }
  switch (sky) {
    case 'DB01':
      return 0; // 맑음
    case 'DB02':
      return 1; // 구름조금
    case 'DB03':
      return 2; // 구름많음
    case 'DB04':
      return 3; // 흐림
    default:
      return 0;
  }
}

/**
 * 12시간 구간 → 하루.
 *
 * **오전·오후가 모두 있는 날만** 돌려준다. 오늘 오후에 조회하면 오전 구간이 이미 지나가서
 * 한쪽만 남는데, 그걸로 최저·최고를 채우면 `35~35°` 같은 거짓 정보가 된다.
 * 그런 날은 이 함수가 비우고, 호출부가 글로벌 모델 값을 그대로 쓴다.
 *
 * 강수량(mm)은 이 API 에 없다 → 0 으로 둔다. 화면은 강수확률로 비를 강조하므로 문제없다.
 */
export function foldAfsDays(rows: AfsRow[]): KmaDay[] {
  if (rows.length === 0) return [];

  // 발표가 섞여 오면 가장 최신 발표만 쓴다 (낡은 예보와 겹치면 값이 흔들린다)
  const latest = rows.reduce((max, r) => (r.tmFc > max ? r.tmFc : max), '');
  const fresh = latest ? rows.filter((r) => r.tmFc === latest) : rows;

  interface Acc {
    am?: AfsRow;
    pm?: AfsRow;
  }
  const byDate = new Map<string, Acc>();

  for (const r of fresh) {
    const date = r.tmEf.slice(0, 8);
    const hour = r.tmEf.slice(8, 10);
    const acc = byDate.get(date) ?? {};
    if (hour === '00') acc.am = r;
    else if (hour === '12') acc.pm = r;
    byDate.set(date, acc);
  }

  const out: KmaDay[] = [];
  for (const [ymd, { am, pm }] of [...byDate.entries()].sort()) {
    if (!am || !pm || am.ta == null || pm.ta == null) continue;

    // 오후가 더 나쁜 날씨면 그것을 대표로 (오전 맑음 + 오후 비 → 비)
    const worse = Number(pm.prep) > 0 || pm.sky > am.sky ? pm : am;

    out.push({
      date: `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`,
      code: afsToWmo(worse.sky, Number(pm.prep) > 0 ? pm.prep : am.prep),
      tempMin: Math.min(am.ta, pm.ta),
      tempMax: Math.max(am.ta, pm.ta),
      rainChance: Math.max(am.st ?? 0, pm.st ?? 0),
      rainMm: 0,
      snowCm: 0,
    });
  }
  return out;
}
