/**
 * 숙소 예약을 **일정 화면의 날짜**에 붙인다.
 *
 * 예약에는 체크인·체크아웃 시각이 이미 저장돼 있었는데(`bookings.check_in/out`),
 * 그 정보가 예약 화면에만 있었다. 일정 화면에서 "이 날 어디서 자는지" 를 보려면
 * 탭을 옮겨야 했고, 2박 3일 숙소가 중간 날짜에는 아예 보이지 않았다.
 *
 * **왜 별도 함수인가 — 타임존이 하루를 밀기 때문이다.**
 * `check_in` 은 `timestamptz` 이고 일정 날짜는 `YYYY-MM-DD` 문자열(KST 기준)이다.
 * `new Date(checkIn).toISOString().slice(0,10)` 으로 비교하면 **KST 오전 9시 이전
 * 체크인이 전날로 밀린다** — 오후 3시 체크인은 괜찮지만 자정 넘어 들어가는 숙소
 * (심야 도착)에서 바로 틀어진다. 한국은 서머타임이 없으므로 UTC+9 고정 산술이
 * 정확하고 런타임 로케일에 의존하지 않는다 (`lib/dates.ts` 와 같은 이유).
 */

/** KST 기준 `YYYY-MM-DD`. `Intl` 을 쓰지 않는 이유는 `dates.ts` 주석 참고. */
export function toSeoulDate(value: Date | string): string | null {
  const ms = value instanceof Date ? value.getTime() : Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms + 9 * 60 * 60_000).toISOString().slice(0, 10);
}

export interface StayInput {
  id: string;
  name: string;
  checkIn: Date | string | null;
  checkOut: Date | string | null;
  address?: string | null;
}

export interface StayOnDay {
  id: string;
  name: string;
  address: string | null;
  /** 이 날짜가 숙박 구간에서 어떤 날인가 */
  position: 'in' | 'middle' | 'out' | 'single';
  /** `HH:MM` — 그 날 의미 있는 시각만 준다 (체크인 날은 입실, 체크아웃 날은 퇴실) */
  time: string | null;
  /** 총 몇 박인가 (0 = 당일) */
  nights: number;
}

const timeOf = (value: Date | string): string => {
  const ms = value instanceof Date ? value.getTime() : Date.parse(value);
  return new Date(ms + 9 * 60 * 60_000).toISOString().slice(11, 16);
};

const dayDiff = (fromISO: string, toISO: string): number => {
  const utc = (s: string) =>
    Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)));
  return Math.round((utc(toISO) - utc(fromISO)) / 86_400_000);
};

/**
 * 이 날짜에 묵는(또는 들어가고 나오는) 숙소들.
 *
 * **체크아웃 날도 포함한다.** 그 날 아침에 그 숙소에 있고, 몇 시에 나가야 하는지가
 * 그 날 일정에서 가장 먼저 필요한 정보다. 구간에서 빼면 "마지막 날 숙소가 사라진" 것으로 보인다.
 *
 * 체크인 시각만 있고 체크아웃이 없으면 **그 날 하루**로 본다 — 끝을 모르는데
 * 여행 끝까지 묵는 것으로 그리면 없는 사실을 만드는 것이다.
 */
export function staysOnDay(stays: StayInput[], dayISO: string): StayOnDay[] {
  const out: StayOnDay[] = [];

  for (const stay of stays) {
    if (!stay.checkIn) continue; // 체크인조차 없으면 어느 날에 붙일지 알 수 없다
    const inDay = toSeoulDate(stay.checkIn);
    if (!inDay) continue;

    const outDay = stay.checkOut ? toSeoulDate(stay.checkOut) : null;
    // 체크아웃이 체크인보다 앞이면 입력이 잘못된 것이다 — 당일로 축소해 다룬다
    const lastDay = outDay && dayDiff(inDay, outDay) >= 0 ? outDay : inDay;
    const nights = Math.max(0, dayDiff(inDay, lastDay));

    const fromStart = dayDiff(inDay, dayISO);
    if (fromStart < 0 || dayDiff(dayISO, lastDay) < 0) continue; // 구간 밖

    const isIn = fromStart === 0;
    const isOut = dayISO === lastDay;
    const position: StayOnDay['position'] =
      isIn && isOut ? 'single' : isIn ? 'in' : isOut ? 'out' : 'middle';

    out.push({
      id: stay.id,
      name: stay.name,
      address: stay.address ?? null,
      position,
      /**
       * 중간 날에는 시각을 주지 않는다. 그 날은 들어가거나 나오는 날이 아니라
       * "계속 묵는 날" 이고, 체크인 시각을 또 보여주면 그 날 그 시간에 뭔가 해야 하는
       * 것처럼 읽힌다.
       */
      time:
        position === 'middle'
          ? null
          : position === 'out'
            ? stay.checkOut
              ? timeOf(stay.checkOut)
              : null
            : timeOf(stay.checkIn),
      nights,
    });
  }

  // 같은 날 숙소가 둘이면(옮기는 날) 나가는 것 → 들어가는 것 순서가 실제 순서다
  const rank = { out: 0, single: 1, middle: 2, in: 3 } as const;
  return out.sort((a, b) => rank[a.position] - rank[b.position] || a.name.localeCompare(b.name));
}

/** 화면에 적는 한 줄. "체크인 15:00 · 3박" 처럼 그 날 할 일이 먼저 오게 한다. */
export function stayLabel(stay: StayOnDay): string {
  const nights = stay.nights > 0 ? `${stay.nights}박` : '당일';
  switch (stay.position) {
    case 'in':
      return `체크인${stay.time ? ` ${stay.time}` : ''} · ${nights}`;
    case 'out':
      return `체크아웃${stay.time ? ` ${stay.time}` : ''}`;
    case 'single':
      return stay.time ? `체크인 ${stay.time} · 당일` : '당일';
    case 'middle':
      return `숙박 중 · ${nights}`;
  }
}
