import { describe, expect, it } from 'vitest';
import { baseSlot, foldDays, parsePrecip, toWmo } from './kma-fcst';
import { decodeWithTable, encodeEucKr } from './euckr';
import { isDomestic, toGrid, toLatLng } from './kma-grid';
import { afsToWmo, foldAfsDays, parseAfsDl, parseRegionList, pickRegionId } from './kma-reg';
import { parseWarnings, regionKeys, warnTimeLabel, warningsFor } from './kma-warn';

describe('격자 변환 (기상청 동네예보)', () => {
  /**
   * 기상청 격자표에 **널리 공개된 값과 일치하는 지점만** 기대값으로 쓴다.
   * 기억으로 적은 기대값(강릉·대구·양양)은 실제로 틀렸다 —
   * 검증 못 한 숫자를 테스트에 박으면 코드가 맞는데 테스트가 거짓으로 실패한다.
   */
  const CASES: [string, number, number, number, number][] = [
    ['서울시청', 37.5665, 126.978, 60, 127],
    ['부산시청', 35.1798, 129.0751, 98, 76],
    ['제주시청', 33.4996, 126.5312, 53, 38],
    ['대전시청', 36.3504, 127.3845, 67, 100],
    ['광주시청', 35.1595, 126.8526, 58, 74],
  ];

  for (const [name, lat, lng, nx, ny] of CASES) {
    it(`${name} → ${nx},${ny}`, () => {
      expect(toGrid(lat, lng)).toEqual({ nx, ny });
    });
  }

  it('격자 → 좌표 → 격자 왕복이 같은 격자로 돌아온다', () => {
    const spots: [number, number][] = [
      [37.5665, 126.978], // 서울
      [38.0755, 128.6191], // 양양
      [37.7521, 128.8759], // 강릉
      [35.8714, 128.6014], // 대구
      [33.4996, 126.5312], // 제주
      [34.7601, 127.6707], // 여수
    ];
    for (const [lat, lng] of spots) {
      const g = toGrid(lat, lng);
      const center = toLatLng(g.nx, g.ny);
      expect(toGrid(center.lat, center.lng)).toEqual(g);
      // 격자 중심은 입력에서 5km(≈0.045°) 안쪽이어야 한다 — 격자 간격이 5km 다
      expect(Math.abs(center.lat - lat)).toBeLessThan(0.05);
      expect(Math.abs(center.lng - lng)).toBeLessThan(0.06);
    }
  });

  it('동쪽으로 갈수록 nx 가 커지고, 북쪽으로 갈수록 ny 가 커진다', () => {
    const seoul = toGrid(37.5665, 126.978);
    const gangneung = toGrid(37.7521, 128.8759); // 서울보다 동쪽·조금 북쪽
    const yangyang = toGrid(38.0755, 128.6191); // 강릉보다 서쪽·북쪽
    const busan = toGrid(35.1798, 129.0751); // 가장 남쪽

    expect(gangneung.nx).toBeGreaterThan(seoul.nx);
    expect(yangyang.nx).toBeLessThan(gangneung.nx);
    expect(yangyang.ny).toBeGreaterThan(gangneung.ny);
    expect(busan.ny).toBeLessThan(seoul.ny);
  });

  it('국내 판정', () => {
    expect(isDomestic(37.5665, 126.978)).toBe(true); // 서울
    expect(isDomestic(33.24, 126.56)).toBe(true); // 제주 남단
    expect(isDomestic(34.6937, 135.5011)).toBe(false); // 오사카
    expect(isDomestic(43.06, 141.35)).toBe(false); // 삿포로
    expect(isDomestic(13.75, 100.5)).toBe(false); // 방콕
  });
});

describe('발표 시각(base_time) 선택', () => {
  const kst = (iso: string) => new Date(iso).getTime() - 9 * 60 * 60_000; // 인자를 KST 벽시계로 읽는다

  it('05:20 에는 0500 발표를 쓴다', () => {
    expect(baseSlot(kst('2026-08-01T05:20:00Z'))).toEqual({
      baseDate: '20260801',
      baseTime: '0500',
    });
  });

  it('발표 직후 10분 안에는 이전 발표를 쓴다 (낡은 예보가 오는 것이 더 위험하다)', () => {
    expect(baseSlot(kst('2026-08-01T05:05:00Z'))).toEqual({
      baseDate: '20260801',
      baseTime: '0200',
    });
  });

  it('자정~02:15 에는 전날 23시 발표를 쓴다', () => {
    expect(baseSlot(kst('2026-08-01T00:30:00Z'))).toEqual({
      baseDate: '20260731',
      baseTime: '2300',
    });
  });

  it('월 경계에서도 전날로 넘어간다', () => {
    expect(baseSlot(kst('2026-08-01T01:00:00Z'))).toEqual({
      baseDate: '20260731',
      baseTime: '2300',
    });
  });

  it('23:59 에는 2300 발표를 쓴다', () => {
    expect(baseSlot(kst('2026-08-01T23:59:00Z'))).toEqual({
      baseDate: '20260801',
      baseTime: '2300',
    });
  });
});

describe('강수량 문자열 파싱', () => {
  it('없음은 0', () => {
    expect(parsePrecip('강수없음')).toBe(0);
    expect(parsePrecip('적설없음')).toBe(0);
    expect(parsePrecip('-')).toBe(0);
    expect(parsePrecip('')).toBe(0);
    expect(parsePrecip(undefined)).toBe(0);
  });

  it('"1mm 미만"은 0 이 아니다 (0 으로 깎으면 비를 없는 것으로 만든다)', () => {
    expect(parsePrecip('1mm 미만')).toBe(0.5);
    expect(parsePrecip('1.0mm 미만')).toBe(0.5);
  });

  it('숫자는 그대로', () => {
    expect(parsePrecip('1.5mm')).toBe(1.5);
    expect(parsePrecip('12.0mm')).toBe(12);
    expect(parsePrecip('3.0cm')).toBe(3);
  });

  it('범위는 하한을 쓴다', () => {
    expect(parsePrecip('30.0~50.0mm')).toBe(30);
    expect(parsePrecip('50.0mm 이상')).toBe(50);
  });
});

describe('SKY/PTY → WMO 코드', () => {
  it('강수형태가 하늘상태를 이긴다', () => {
    expect(toWmo('1', '1')).toBe(61); // 맑음인데 비 → 비
    expect(toWmo('4', '3')).toBe(71); // 눈
    expect(toWmo('1', '4')).toBe(80); // 소나기
  });

  it('강수가 없으면 하늘상태를 쓴다', () => {
    expect(toWmo('1', '0')).toBe(0);
    expect(toWmo('3', '0')).toBe(2);
    expect(toWmo('4', '0')).toBe(3);
  });

  it('값이 없어도 죽지 않는다', () => {
    expect(toWmo(undefined, undefined)).toBe(0);
  });
});

describe('시간별 → 하루 접기', () => {
  /** 기상청 응답의 실제 모양(카테고리별 평평한 목록)을 그대로 흉내낸다 */
  const item = (date: string, time: string, category: string, fcstValue: string) => ({
    fcstDate: date,
    fcstTime: time,
    category,
    fcstValue,
  });

  it('TMN/TMX 가 있으면 그것을 일최저·일최고로 쓴다', () => {
    const days = foldDays([
      item('20260801', '0600', 'TMN', '24'),
      item('20260801', '1500', 'TMX', '33'),
      item('20260801', '0900', 'TMP', '28'),
      item('20260801', '1200', 'SKY', '1'),
      item('20260801', '1200', 'PTY', '0'),
      item('20260801', '0900', 'POP', '20'),
      item('20260801', '1500', 'POP', '60'),
    ]);
    expect(days).toHaveLength(1);
    expect(days[0]).toMatchObject({
      date: '2026-08-01',
      tempMin: 24,
      tempMax: 33,
      rainChance: 60, // 최대치 — 평균 내면 우산을 안 챙긴다
      code: 0,
    });
  });

  it('TMN/TMX 가 없으면 시간별 기온의 최소·최대로 채운다', () => {
    const days = foldDays([
      item('20260803', '0900', 'TMP', '26'),
      item('20260803', '1500', 'TMP', '31'),
      item('20260803', '2100', 'TMP', '27'),
    ]);
    expect(days[0]).toMatchObject({ tempMin: 26, tempMax: 31 });
  });

  it('하루 중 한 시각이라도 비면 그 날은 비다', () => {
    const days = foldDays([
      item('20260802', '0900', 'SKY', '1'),
      item('20260802', '1200', 'SKY', '1'),
      item('20260802', '0900', 'PTY', '0'),
      item('20260802', '1800', 'PTY', '1'),
      item('20260802', '1800', 'PCP', '2.5mm'),
      item('20260802', '2100', 'PCP', '1mm 미만'),
    ]);
    expect(days[0]!.code).toBe(61);
    expect(days[0]!.rainMm).toBe(3); // 2.5 + 0.5
  });

  it('정오 하늘상태를 대표로 쓴다 (새벽 흐림에 하루가 끌려가지 않게)', () => {
    const days = foldDays([
      item('20260804', '0300', 'SKY', '4'),
      item('20260804', '1200', 'SKY', '1'),
    ]);
    expect(days[0]!.code).toBe(0);
  });

  it('여러 날이 날짜 순으로 나온다', () => {
    const days = foldDays([
      item('20260803', '1200', 'SKY', '1'),
      item('20260801', '1200', 'SKY', '1'),
      item('20260802', '1200', 'SKY', '1'),
    ]);
    expect(days.map((d) => d.date)).toEqual(['2026-08-01', '2026-08-02', '2026-08-03']);
  });

  it('빈 응답에도 빈 배열을 준다', () => {
    expect(foldDays([])).toEqual([]);
  });
});


describe('EUC-KR 디코더', () => {
  /**
   * NAS 의 Node 18 은 small-icu 라 `TextDecoder('euc-kr')` 가 없다.
   * 그래서 **표 기반 경로(`decodeWithTable`)를 직접** 검증한다 —
   * `decodeEucKr` 만 부르면 개발 머신에서는 내장 디코더로 빠져 운영 코드가 검증되지 않는다.
   *
   * 바이트는 손으로 적지 않고 표에서 역인코딩한다. 손으로 적었더니 `b1 ba` 를
   * '보'로 착각해 테스트가 거짓으로 실패했다.
   */
  it('한국어를 왕복한다', () => {
    for (const s of ['폭염경보', '열대야주의보', '강원특별자치도 양양군평지', '호우주의보']) {
      expect(decodeWithTable(encodeEucKr(s))).toBe(s);
    }
  });

  it('ASCII 는 그대로 읽는다 (지역코드·시각이 여기 해당한다)', () => {
    expect(decodeWithTable(encodeEucKr('L1022300, 202607281600'))).toBe('L1022300, 202607281600');
  });

  it('실제 응답 한 줄을 읽는다', () => {
    const line = 'L1022300, 양양군, L1022310, 양양군평지, 202607281600, 폭염, 경보, 변경,  ,=';
    expect(decodeWithTable(encodeEucKr(line))).toBe(line);
  });

  it('내장 디코더가 있는 환경에서는 결과가 같다', () => {
    let builtin: TextDecoder;
    try {
      builtin = new TextDecoder('euc-kr');
    } catch {
      return; // small-icu 환경이면 비교할 대상이 없다
    }
    const bytes = encodeEucKr('폭염경보 강원도 양양군 열대야주의보');
    expect(decodeWithTable(bytes)).toBe(builtin.decode(bytes));
  });

  it('깨진 바이트에도 죽지 않는다', () => {
    expect(decodeWithTable(new Uint8Array([0xc6]))).toBe('?'); // 후행 바이트 없음
    expect(decodeWithTable(new Uint8Array([0xff, 0xff]))).toBe('??');
    expect(decodeWithTable(new Uint8Array())).toBe('');
  });
});

describe('기상특보 파싱 (실제 응답 형식)', () => {
  /**
   * `scripts/kma-probe.mjs` 로 받은 **실물 그대로**다.
   * 처음엔 `WRN=H, LVL=2` 같은 코드일 거라 짐작했는데 한국어 값이었다 —
   * 그래서 이 테스트는 실측 형식을 고정하는 역할을 한다.
   */
  const real = [
    '#START7777',
    '# REG_UP  REG_UP_KO-------------------------------  REG_ID    REG_KO----------------------------------  TM_FC         TM_EF         WRN     LVL       CMD   ED_TM',
    'L1022300, 양양군                                 , L1022310, 양양군평지                              , 202607281600, 202607291100, 폭염  , 경보    , 변경,  ,=',
    'L1022300, 양양군                                 , L1022320, 양양군산지                              , 202607291600, 202607291800, 열대야, 주의    , 발표,  ,=',
    'L1020000, 강원도                                 , L1021600, 춘천시                                  , 202607281600, 202607291100, 폭염  , 경보    , 변경,  ,=',
    'L1080000, 경상남도                               , L1080600, 창원시                                  , 202607291600, 202607301100, 폭염  , 중대경보, 변경,  ,=',
    '#7777END',
  ].join('\n');

  it('한국어 값을 특보명으로 합친다', () => {
    const rows = parseWarnings(real);
    expect(rows).toHaveLength(4);
    expect(rows[0]).toMatchObject({
      title: '폭염경보',
      region: '양양군평지',
      parentRegion: '양양군',
      effectiveAt: '202607291100',
    });
  });

  it('LVL "주의" 는 공식 표기인 "주의보" 로 옮긴다', () => {
    expect(parseWarnings(real)[1]!.title).toBe('열대야주의보');
  });

  it('"중대경보" 등급도 그대로 살린다', () => {
    expect(parseWarnings(real).map((r) => r.title)).toContain('폭염중대경보');
  });

  it('헤더 열 이름의 채움용 - 를 떼고 읽는다', () => {
    // 헤더가 없으면 아무것도 못 읽는다 → 위 결과가 나온 것 자체가 증거지만 명시해 둔다
    const noHeader = real.split('\n').filter((l) => !l.includes('REG_UP_KO')).join('\n');
    expect(parseWarnings(noHeader)).toEqual([]);
  });

  it('해제된 특보는 버린다', () => {
    const released = real.replaceAll('변경,  ,=', '해제,  ,=');
    expect(parseWarnings(released).map((r) => r.title)).not.toContain('폭염경보');
  });

  describe('여행지에 해당하는 특보만 고른다', () => {
    const rows = parseWarnings(real);

    it('시·군이 맞으면 그 시·군 것만 (같은 도의 다른 시 특보를 띄우면 안 된다)', () => {
      const picked = warningsFor(rows, regionKeys('강원특별자치도 양양군'));
      expect(picked.map((r) => r.title).sort()).toEqual(['열대야주의보', '폭염경보']);
      expect(picked.every((r) => r.parentRegion === '양양군')).toBe(true);
    });

    it('시·군 특보가 없으면 광역으로 넓힌다', () => {
      const picked = warningsFor(rows, regionKeys('강원특별자치도 철원군'));
      expect(picked.map((r) => r.title)).toEqual(['폭염경보']); // 강원도 행
    });

    it('평지·산지처럼 같은 특보가 여러 줄이면 최근 발효만 남긴다', () => {
      const dup = parseWarnings(
        [
          '# REG_UP  REG_UP_KO  REG_ID  REG_KO  TM_FC  TM_EF  WRN  LVL  CMD  ED_TM',
          'L1022300, 양양군, L1022310, 양양군평지, 202607281600, 202607281800, 폭염, 경보, 발표,  ,=',
          'L1022300, 양양군, L1022320, 양양군산지, 202607291600, 202607291800, 폭염, 경보, 변경,  ,=',
        ].join('\n'),
      );
      const picked = warningsFor(dup, regionKeys('강원특별자치도 양양군'));
      expect(picked).toHaveLength(1);
      expect(picked[0]!.effectiveAt).toBe('202607291800');
    });

    it('해외 주소면 아무 특보도 고르지 않는다', () => {
      expect(warningsFor(rows, regionKeys('오사카 시, 오사카 부, 일본'))).toEqual([]);
    });
  });
});

describe('카카오 주소 → 기상청 구역 이름', () => {
  it('기상청의 옛 표기로 옮긴다 (강원특별자치도 → 강원도)', () => {
    expect(regionKeys('강원특별자치도 양양군')).toEqual({ province: '강원도', city: '양양군' });
    expect(regionKeys('전북특별자치도 전주시')).toEqual({ province: '전북자치도', city: '전주시' });
    expect(regionKeys('제주특별자치도')).toEqual({ province: '제주도', city: null });
  });

  it('줄임 표기도 받는다', () => {
    expect(regionKeys('경북 경주시')).toEqual({ province: '경상북도', city: '경주시' });
    expect(regionKeys('경기 가평군')).toEqual({ province: '경기도', city: '가평군' });
  });

  it('광역시는 시·군이 없어도 된다', () => {
    expect(regionKeys('부산')).toEqual({ province: '부산광역시', city: null });
    expect(regionKeys('서울')).toEqual({ province: '서울특별시', city: null });
  });

  it('해외 주소는 비어서 나온다', () => {
    expect(regionKeys('오사카 시, 오사카 부, 일본').province).toBeNull();
    expect(regionKeys(null)).toEqual({ province: null, city: null });
  });

  it('발효 시각을 사람이 읽는 형식으로 바꾼다', () => {
    expect(warnTimeLabel('202608011200')).toBe('8/1 12:00');
    expect(warnTimeLabel(null)).toBeNull();
    expect(warnTimeLabel('이상한값')).toBe('이상한값');
  });
});

describe('같은 종류의 특보가 여러 단계로 걸릴 때', () => {
  const multi = parseWarnings(
    [
      '# REG_UP  REG_UP_KO  REG_ID  REG_KO  TM_FC  TM_EF  WRN  LVL  CMD  ED_TM',
      'L1022300, 양양군, L1022310, 양양군평지, 202607281600, 202607291100, 폭염, 경보, 변경,  ,=',
      'L1022300, 양양군, L1022320, 양양군산지, 202607261600, 202607261800, 폭염, 주의, 발표,  ,=',
      'L1022300, 양양군, L1022320, 양양군산지, 202607291600, 202607291800, 열대야, 주의, 발표,  ,=',
    ].join('\n'),
  );

  it('가장 높은 단계만 남긴다 (경보 + 주의보 → 경보)', () => {
    const picked = warningsFor(multi, regionKeys('강원특별자치도 양양군'));
    expect(picked.map((r) => r.title).sort()).toEqual(['열대야주의보', '폭염경보']);
  });

  it('중대경보가 경보를 이긴다', () => {
    const rows = parseWarnings(
      [
        '# REG_UP  REG_UP_KO  REG_ID  REG_KO  TM_FC  TM_EF  WRN  LVL  CMD  ED_TM',
        'L1150000, 부산광역시, L1082600, 부산중부, 202607291600, 202607301100, 폭염, 중대경보, 변경,  ,=',
        'L1150000, 부산광역시, L1082700, 부산동부, 202607291600, 202607301100, 폭염, 경보, 변경,  ,=',
      ].join('\n'),
    );
    expect(warningsFor(rows, regionKeys('부산')).map((r) => r.title)).toEqual(['폭염중대경보']);
  });
});

describe('예보구역 기반 단기예보 (typ01 fct_afs_dl)', () => {
  /**
   * apihub 는 API 별로 활용신청이 갈린다. 격자 API(`getVilageFcst`)는 미승인이고
   * 이 구역 API 만 열린 상태를 실제로 겪어서 두 경로를 다 지원한다.
   * 아래 샘플은 `kma-probe` 로 받은 실물이다.
   */
  const REG_LIST = [
    '#  1. REG_ID   : 예보구역코드',
    '# REG_ID TM_ST        TM_ED        REG_SP REG_NAME',
    '11000000 199001010000 210012310000 A      육상 ',
    '11B10100 201501221100 210012310000 B      서울(국지) ',
    '11B10101 201610131800 210012310000 C      서울 ',
    '11D20403 201610131800 210012310000 C      양양 ',
    '11H20201 201610131800 210012310000 C      부산 ',
    '11H000E1 201610131800 210012310000 E      부산-경주 ',
    '11G00201 201610131800 210012310000 C      제주 ',
    '12B000M8 201610131800 210012310000 M      부산-제주 ',
  ].join('\n');

  it('구역 목록을 읽는다', () => {
    const rows = parseRegionList(REG_LIST);
    expect(rows).toHaveLength(8);
    expect(rows.find((r) => r.id === '11D20403')).toEqual({
      id: '11D20403',
      sp: 'C',
      name: '양양',
    });
  });

  it('도시(C) 구역을 고른다 — 고속도로·항로 구역에 같은 이름이 있다', () => {
    const rows = parseRegionList(REG_LIST);
    expect(pickRegionId(rows, regionKeys('부산'))).toBe('11H20201'); // 부산-경주(E)·부산-제주(M) 아님
    expect(pickRegionId(rows, regionKeys('강원특별자치도 양양군'))).toBe('11D20403');
    expect(pickRegionId(rows, regionKeys('제주특별자치도'))).toBe('11G00201');
    expect(pickRegionId(rows, regionKeys('서울'))).toBe('11B10101'); // 서울(국지)(B) 아님
  });

  it('모르는 지역이면 null (없는 구역을 억지로 찍지 않는다)', () => {
    const rows = parseRegionList(REG_LIST);
    expect(pickRegionId(rows, regionKeys('오사카 시, 오사카 부, 일본'))).toBeNull();
  });

  const AFS = [
    '# REG_ID TM_FC        TM_EF        MOD NE STN C MAN_ID       MAN_FC     W1 T W2  TA  ST SKY  PREP WF',
    '11D20403,202607301100,202607301200,A02,0,105,2,fls****,박수진,SW,1,W,36,0,DB01,0,맑음,=',
    '11D20403,202607301100,202607310000,A02,1,105,2,fls****,박수진,W,1,NW,27,0,DB01,0,맑음,=',
    '11D20403,202607301100,202607311200,A02,2,105,2,fls****,박수진,W,1,NW,35,0,DB01,0,맑음,=',
    '11D20403,202607301100,202608010000,A02,3,105,2,fls****,박수진,W,1,NW,27,20,DB03,0,구름많음,=',
    '11D20403,202607301100,202608011200,A02,4,105,2,fls****,박수진,W,1,NW,35,60,DB04,1,비,=',
  ].join('\n');

  it('12시간 구간을 하루로 접는다 (오전 최저 · 오후 최고)', () => {
    const days = foldAfsDays(parseAfsDl(AFS));
    expect(days.map((d) => d.date)).toEqual(['2026-07-31', '2026-08-01']);
    expect(days[0]).toMatchObject({ tempMin: 27, tempMax: 35, rainChance: 0, code: 0 });
  });

  it('강수확률은 오전·오후 중 최대, 비가 오면 비로 표시한다', () => {
    const days = foldAfsDays(parseAfsDl(AFS));
    expect(days[1]).toMatchObject({ tempMin: 27, tempMax: 35, rainChance: 60, code: 61 });
  });

  it('한쪽 구간만 남은 날은 버린다 (35~35° 같은 거짓 정보를 만들지 않는다)', () => {
    // 첫 줄(오늘 오후)만 있는 7/30 은 결과에 없어야 한다
    expect(foldAfsDays(parseAfsDl(AFS)).some((d) => d.date === '2026-07-30')).toBe(false);
  });

  it('발표가 섞여 오면 최신 발표만 쓴다', () => {
    const mixed = [
      '# REG_ID TM_FC        TM_EF        MOD NE STN C MAN_ID MAN_FC W1 T W2 TA ST SKY PREP WF',
      '11D20403,202607300500,202607310000,A02,1,105,2,x,y,W,1,NW,20,80,DB04,1,비,=',
      '11D20403,202607300500,202607311200,A02,2,105,2,x,y,W,1,NW,25,80,DB04,1,비,=',
      '11D20403,202607301100,202607310000,A02,1,105,2,x,y,W,1,NW,27,0,DB01,0,맑음,=',
      '11D20403,202607301100,202607311200,A02,2,105,2,x,y,W,1,NW,35,0,DB01,0,맑음,=',
    ].join('\n');
    const days = foldAfsDays(parseAfsDl(mixed));
    expect(days).toHaveLength(1);
    expect(days[0]).toMatchObject({ tempMin: 27, tempMax: 35, rainChance: 0 }); // 11시 발표
  });

  it('하늘상태 코드를 WMO 로 옮긴다', () => {
    expect(afsToWmo('DB01', '0')).toBe(0);
    expect(afsToWmo('DB03', '0')).toBe(2);
    expect(afsToWmo('DB04', '0')).toBe(3);
    expect(afsToWmo('DB01', '4')).toBe(80); // 맑음인데 소나기 → 소나기
    expect(afsToWmo('DB04', '3')).toBe(71); // 눈
  });

  it('헤더가 없거나 빈 응답이면 빈 배열', () => {
    expect(parseAfsDl('')).toEqual([]);
    expect(parseAfsDl('그냥 텍스트')).toEqual([]);
    expect(foldAfsDays([])).toEqual([]);
  });
});

describe('격자 예보의 끝단·부분 데이터', () => {
  const item = (date: string, time: string, category: string, fcstValue: string) => ({
    fcstDate: date,
    fcstTime: time,
    category,
    fcstValue,
  });

  it('예보 끝단(새벽 몇 시간만)은 기온을 만들지 않는다', () => {
    // 실측: base 20260730 1400 조회 시 8/3 은 00~06시만 와서 27~27° 가 됐다
    const days = foldDays([
      item('20260803', '0000', 'TMP', '27'),
      item('20260803', '0300', 'TMP', '27'),
      item('20260803', '0600', 'TMP', '27'),
      item('20260803', '0000', 'POP', '0'),
    ]);
    expect(days[0]).toMatchObject({ date: '2026-08-03', tempMin: null, tempMax: null });
  });

  it('오늘 오후에 조회해 저녁만 남은 날도 기온을 만들지 않는다', () => {
    const days = foldDays([
      item('20260730', '1500', 'TMP', '35'),
      item('20260730', '1800', 'TMP', '32'),
      item('20260730', '2100', 'TMP', '28'),
      item('20260730', '1500', 'TMX', '35'), // TMX 만 있고 TMN 은 이미 지나갔다
    ]);
    expect(days[0]!.tempMin).toBeNull();
    expect(days[0]!.tempMax).toBeNull();
  });

  it('오전·오후가 다 있으면 시간별로 채운다', () => {
    const days = foldDays([
      item('20260801', '0600', 'TMP', '25'),
      item('20260801', '1500', 'TMP', '33'),
      item('20260801', '2100', 'TMP', '28'),
    ]);
    expect(days[0]).toMatchObject({ tempMin: 25, tempMax: 33 });
  });

  it('TMN/TMX 가 둘 다 있으면 표본이 적어도 그것을 쓴다 (기상청 공식값)', () => {
    const days = foldDays([
      item('20260802', '0600', 'TMN', '24'),
      item('20260802', '1500', 'TMX', '34'),
      item('20260802', '1500', 'TMP', '34'),
    ]);
    expect(days[0]).toMatchObject({ tempMin: 24, tempMax: 34 });
  });
});
