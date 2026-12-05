/**
 * 기상특보 파싱 — 기상청 API 허브 `typ01/url/wrn_now_data.php` (현재 발효 중인 특보).
 *
 * **실제 응답을 보고 쓴 코드다** (`scripts/kma-probe.mjs`). 처음엔 문서 기억대로
 * `WRN=H, LVL=2` 같은 코드일 거라 짐작했는데, 실물은 **한국어 값**이었다:
 *
 * ```
 * # REG_UP  REG_UP_KO---------  REG_ID    REG_KO---------  TM_FC         TM_EF         WRN     LVL       CMD   ED_TM
 * L1022300, 양양군            , L1022310, 양양군평지     , 202607281600, 202607291100, 폭염  , 경보    , 변경,  ,=
 * ```
 *
 * - 쉼표 구분, 11열, 줄 끝에 `,=`
 * - 헤더 열 이름에 채움용 `-` 가 붙는다 (`REG_UP_KO------`)
 * - `LVL` 은 `주의` / `경보` / `중대경보` — 공식 표기는 "주의보" 이므로 `주의`→`주의보` 로 옮긴다
 * - `REG_UP_KO` 가 항상 광역은 아니다. 강원 산지·평지처럼 **시·군이 상위로 오는** 구역이 있다
 *   (`REG_UP_KO=양양군`, `REG_KO=양양군평지`) → 지역 매칭은 두 열을 모두 본다
 *
 * 열 순서는 **헤더에서 읽는다.** 기상청이 열을 추가해도 조용히 어긋나지 않게.
 */

/** `주의` 는 공식 표기가 `주의보` 다 */
const LEVEL_LABEL: Record<string, string> = {
  주의: '주의보',
  주의보: '주의보',
  경보: '경보',
  중대경보: '중대경보',
};

/** 해제된 특보는 화면에 띄우면 안 된다 */
const RELEASED = new Set(['해제']);

/** 심각도 — 같은 종류가 여러 단계로 걸려 있으면 가장 높은 것만 보여준다 */
const SEVERITY: Record<string, number> = { 주의보: 1, 경보: 2, 중대경보: 3 };

export interface WarnRow {
  /** 예: `폭염경보` */
  title: string;
  /** 특보 종류 (예: `폭염`) */
  kind: string;
  /** 등급 (예: `경보`) */
  level: string;
  /** 특보 구역명 (예: `양양군평지`) */
  region: string;
  /** 상위 구역명 (예: `양양군`, `강원도`) */
  parentRegion: string;
  /** 발효 시각 `YYYYMMDDHHmm` — 없으면 null */
  effectiveAt: string | null;
}

/** 헤더 주석에서 열 이름 → 인덱스. 채움용 `-` 를 떼고 읽는다. */
function columnIndex(lines: string[]): Map<string, number> | null {
  for (const line of lines) {
    if (!line.startsWith('#')) continue;
    const tokens = line
      .replace(/^#+/, '')
      .trim()
      .split(/[\s,]+/)
      .map((t) => t.replace(/-+$/, ''));
    if (tokens.includes('WRN') && tokens.includes('LVL')) {
      return new Map(tokens.map((t, i) => [t, i]));
    }
  }
  return null;
}

/** 특보 텍스트 → 발효 중인 특보 목록 (지역 필터는 호출부에서 한다) */
export function parseWarnings(text: string): WarnRow[] {
  const lines = text.split(/\r?\n/);
  const cols = columnIndex(lines);
  if (!cols) return [];

  const iWrn = cols.get('WRN');
  const iLvl = cols.get('LVL');
  if (iWrn === undefined || iLvl === undefined) return [];
  const iReg = cols.get('REG_KO');
  const iUp = cols.get('REG_UP_KO');
  const iCmd = cols.get('CMD');
  const iEf = cols.get('TM_EF');

  const out: WarnRow[] = [];

  for (const line of lines) {
    const row = line.trim();
    if (!row || row.startsWith('#')) continue;

    const f = row.split(',').map((c) => c.trim());
    const kind = f[iWrn];
    const level = LEVEL_LABEL[f[iLvl] ?? ''];
    if (!kind || !level) continue;
    if (iCmd !== undefined && RELEASED.has(f[iCmd] ?? '')) continue;

    out.push({
      title: `${kind}${level}`,
      kind,
      level,
      region: (iReg !== undefined ? f[iReg] : '') ?? '',
      parentRegion: (iUp !== undefined ? f[iUp] : '') ?? '',
      effectiveAt: iEf !== undefined && /^\d{12}$/.test(f[iEf] ?? '') ? f[iEf]! : null,
    });
  }

  return out;
}

/**
 * 카카오 주소(`강원특별자치도 양양군`) → 기상청 특보 구역명과 맞출 후보들.
 *
 * 기상청은 `강원도`·`전북자치도`·`제주도` 처럼 옛 표기를 쓰고, 카카오는 `강원특별자치도`·
 * `전북특별자치도` 를 준다. 광역 이름을 그대로 비교하면 하나도 안 맞는다.
 */
const PROVINCE_ALIAS: [RegExp, string][] = [
  [/^서울/, '서울특별시'],
  [/^인천/, '인천광역시'],
  [/^경기/, '경기도'],
  [/^강원/, '강원도'],
  [/^(충청북도|충북)/, '충청북도'],
  [/^(충청남도|충남)/, '충청남도'],
  [/^세종/, '세종특별자치시'],
  [/^대전/, '대전광역시'],
  [/^(전라북도|전북)/, '전북자치도'],
  [/^(전라남도|전남)/, '전라남도'],
  [/^광주/, '광주광역시'],
  [/^(경상북도|경북)/, '경상북도'],
  [/^대구/, '대구광역시'],
  [/^(경상남도|경남)/, '경상남도'],
  [/^부산/, '부산광역시'],
  [/^울산/, '울산광역시'],
  [/^제주/, '제주도'],
];

export interface RegionKeys {
  /** 기상청 광역 구역명 (예: `강원도`) — 못 알아보면 null */
  province: string | null;
  /** 시·군·구 이름 (예: `양양군`) — 없으면 null */
  city: string | null;
}

export function regionKeys(addressName: string | null): RegionKeys {
  const text = (addressName ?? '').replace(/,/g, ' ').trim();
  if (!text) return { province: null, city: null };

  const head = text.split(/\s+/)[0] ?? '';
  const province = PROVINCE_ALIAS.find(([re]) => re.test(head))?.[1] ?? null;

  // 시·군·구는 접미사로 찾는다 — 주소 어디에 있어도 잡힌다
  const city = /([가-힣]{2,10}(?:시|군|구))/.exec(text.slice(head.length))?.[1] ?? null;

  return { province, city };
}

/**
 * 여행지에 해당하는 특보만 고른다.
 *
 * 시·군이 맞는 특보가 있으면 **그것만** 쓴다 — 같은 광역의 다른 시·군 특보를 같이 띄우면
 * "우리 동네 일"인지 알 수 없어진다. 시·군 매칭이 없을 때만 광역 단위로 넓힌다.
 */
export function warningsFor(rows: WarnRow[], keys: RegionKeys): WarnRow[] {
  const inCity = keys.city
    ? rows.filter((r) => r.region.startsWith(keys.city!) || r.parentRegion.startsWith(keys.city!))
    : [];

  const picked =
    inCity.length > 0
      ? inCity
      : keys.province
        ? rows.filter((r) => r.parentRegion === keys.province)
        : [];

  /**
   * 같은 종류가 구역별로 여러 줄 온다 (양양군평지 폭염경보 + 양양군산지 폭염주의보).
   * **종류별로 가장 높은 단계만** 남긴다 — 한 종류를 두 단계로 같이 띄우면
   * 결국 어느 쪽을 믿어야 하는지 알 수 없다. 같은 단계면 최근 발효를 쓴다.
   */
  const best = new Map<string, WarnRow>();
  for (const r of picked) {
    const prev = best.get(r.kind);
    if (!prev) {
      best.set(r.kind, r);
      continue;
    }
    const rank = (w: WarnRow) => SEVERITY[w.level] ?? 0;
    if (
      rank(r) > rank(prev) ||
      (rank(r) === rank(prev) && (r.effectiveAt ?? '') > (prev.effectiveAt ?? ''))
    ) {
      best.set(r.kind, r);
    }
  }
  return [...best.values()];
}

/** `202608011200` → `8/1 12:00`. 형식이 다르면 원문을 그대로 둔다. */
export function warnTimeLabel(raw: string | null): string | null {
  if (!raw || !/^\d{12}$/.test(raw)) return raw;
  return `${Number(raw.slice(4, 6))}/${Number(raw.slice(6, 8))} ${raw.slice(8, 10)}:${raw.slice(10, 12)}`;
}
