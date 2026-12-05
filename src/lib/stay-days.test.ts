import { describe, expect, it } from 'vitest';
import { stayLabel, staysOnDay, toSeoulDate, type StayInput } from './stay-days';

/** KST 시각을 UTC ISO 로 — 테스트가 읽기 쉬우라고 둔다 (KST = UTC+9) */
const kst = (iso: string, hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  const utcHour = (h ?? 0) - 9;
  return new Date(
    Date.UTC(
      Number(iso.slice(0, 4)),
      Number(iso.slice(5, 7)) - 1,
      Number(iso.slice(8, 10)),
      utcHour,
      m ?? 0,
    ),
  );
};

const hotel = (over: Partial<StayInput> = {}): StayInput => ({
  id: 'h1',
  name: '난바 호텔',
  checkIn: kst('2026-12-10', '15:00'),
  checkOut: kst('2026-12-13', '11:00'),
  address: '오사카 난바',
  ...over,
});

describe('toSeoulDate', () => {
  /**
   * 이게 이 파일의 존재 이유다. `toISOString().slice(0,10)` 으로 비교하면
   * KST 오전 9시 이전 시각이 **전날로 밀린다.**
   */
  it('KST 00:30 체크인이 전날로 밀리지 않는다', () => {
    expect(toSeoulDate(kst('2026-12-10', '00:30'))).toBe('2026-12-10');
  });

  it('KST 23:59 도 그 날이다', () => {
    expect(toSeoulDate(kst('2026-12-10', '23:59'))).toBe('2026-12-10');
  });

  it('문자열도 받는다', () => {
    expect(toSeoulDate('2026-12-10T06:00:00Z')).toBe('2026-12-10');
  });

  it('깨진 값은 null (던지지 않는다)', () => {
    expect(toSeoulDate('아무것도아님')).toBeNull();
  });
});

describe('staysOnDay', () => {
  it('체크인 날은 입실 시각과 박수를 준다', () => {
    const [s] = staysOnDay([hotel()], '2026-12-10');
    expect(s?.position).toBe('in');
    expect(s?.time).toBe('15:00');
    expect(s?.nights).toBe(3);
  });

  /** 2박 3일 숙소가 중간 날짜에 아예 보이지 않던 것이 원래 문제다 */
  it('중간 날짜에도 보인다', () => {
    expect(staysOnDay([hotel()], '2026-12-11')[0]?.position).toBe('middle');
    expect(staysOnDay([hotel()], '2026-12-12')[0]?.position).toBe('middle');
  });

  it('중간 날에는 시각을 주지 않는다 — 그 시간에 뭘 해야 하는 것처럼 읽힌다', () => {
    expect(staysOnDay([hotel()], '2026-12-11')[0]?.time).toBeNull();
  });

  /** 그 날 아침에 그 숙소에 있고, 몇 시에 나가야 하는지가 먼저 필요한 정보다 */
  it('체크아웃 날도 포함하고 퇴실 시각을 준다', () => {
    const [s] = staysOnDay([hotel()], '2026-12-13');
    expect(s?.position).toBe('out');
    expect(s?.time).toBe('11:00');
  });

  it('구간 밖 날짜에는 없다', () => {
    expect(staysOnDay([hotel()], '2026-12-09')).toEqual([]);
    expect(staysOnDay([hotel()], '2026-12-14')).toEqual([]);
  });

  it('체크인만 있으면 그 날 하루로 본다 — 끝을 모르는데 늘려 그리지 않는다', () => {
    const stays = [hotel({ checkOut: null })];
    expect(staysOnDay(stays, '2026-12-10')[0]?.position).toBe('single');
    expect(staysOnDay(stays, '2026-12-11')).toEqual([]);
  });

  it('체크인이 없으면 어느 날에도 붙지 않는다', () => {
    expect(staysOnDay([hotel({ checkIn: null })], '2026-12-10')).toEqual([]);
  });

  it('체크아웃이 체크인보다 앞서면(잘못된 입력) 당일로 줄인다', () => {
    const stays = [
      hotel({ checkIn: kst('2026-12-13', '15:00'), checkOut: kst('2026-12-10', '11:00') }),
    ];
    expect(staysOnDay(stays, '2026-12-13')[0]?.position).toBe('single');
    expect(staysOnDay(stays, '2026-12-11')).toEqual([]);
  });

  it('같은 날 체크인·체크아웃이면 당일이다', () => {
    const stays = [
      hotel({ checkIn: kst('2026-12-10', '15:00'), checkOut: kst('2026-12-10', '20:00') }),
    ];
    const [s] = staysOnDay(stays, '2026-12-10');
    expect(s?.position).toBe('single');
    expect(s?.nights).toBe(0);
  });

  /** 숙소를 옮기는 날 — 나가는 쪽을 먼저 보여주는 게 실제 순서다 */
  it('숙소를 옮기는 날은 체크아웃이 먼저 온다', () => {
    const list = staysOnDay(
      [
        hotel({ id: 'a', name: '첫 숙소' }),
        hotel({
          id: 'b',
          name: '두 번째 숙소',
          checkIn: kst('2026-12-13', '16:00'),
          checkOut: kst('2026-12-15', '10:00'),
        }),
      ],
      '2026-12-13',
    );
    expect(list.map((s) => s.position)).toEqual(['out', 'in']);
    expect(list[0]?.name).toBe('첫 숙소');
  });

  it('자정 넘어 체크인하는 숙소도 그 날에 붙는다', () => {
    const stays = [
      hotel({ checkIn: kst('2026-12-10', '01:00'), checkOut: kst('2026-12-11', '11:00') }),
    ];
    expect(staysOnDay(stays, '2026-12-10')[0]?.position).toBe('in');
    expect(staysOnDay(stays, '2026-12-10')[0]?.time).toBe('01:00');
  });
});

describe('stayLabel', () => {
  it('체크인 날은 입실 시각과 박수', () => {
    const [s] = staysOnDay([hotel()], '2026-12-10');
    expect(stayLabel(s!)).toBe('체크인 15:00 · 3박');
  });

  it('체크아웃 날은 퇴실 시각', () => {
    const [s] = staysOnDay([hotel()], '2026-12-13');
    expect(stayLabel(s!)).toBe('체크아웃 11:00');
  });

  it('중간 날은 숙박 중', () => {
    const [s] = staysOnDay([hotel()], '2026-12-11');
    expect(stayLabel(s!)).toBe('숙박 중 · 3박');
  });

  it('당일은 당일로 적는다', () => {
    const [s] = staysOnDay([hotel({ checkOut: null })], '2026-12-10');
    expect(stayLabel(s!)).toBe('체크인 15:00 · 당일');
  });
});
