/**
 * 날짜 표시 유틸. 여행 앱은 "며칠 남았나 / 지금 몇 일차인가"가 첫 화면의 정보다.
 *
 * 날짜는 전부 `YYYY-MM-DD` 문자열로 다룬다. Date 객체로 바꿔 계산하면
 * 타임존 때문에 하루가 밀린다 — 여행 앱에서 그건 치명적이다.
 */

/**
 * 오늘 (Asia/Seoul 기준, YYYY-MM-DD)
 *
 * **`Intl` 을 쓰지 않는다.** NAS 의 Node 18 은 small-icu 로 빌드돼 있어서
 * `sv-SE`·`en-CA` 같은 로케일이 전부 `en-US` 로 폴백한다 → `"07/30/2026"` 이 나온다.
 * 그러면 `diffDays` 가 NaN 이 되어 D-day 배지가 사라지고, `dayDate === today` 비교가
 * 영원히 거짓이 되어 "오늘 일정"이 빈다. 실제로 운영에서 그렇게 동작하고 있었다.
 *
 * 한국은 서머타임이 없으므로 UTC+9 고정 산술이 정확하고 런타임에 의존하지 않는다.
 */
export function todayInSeoul(): string {
  return new Date(Date.now() + 9 * 60 * 60_000).toISOString().slice(0, 10);
}

/** toISO - fromISO (일 단위). UTC 자정 기준으로만 계산해 DST·타임존 영향을 없앤다. */
export function diffDays(fromISO: string, toISO: string): number {
  const utc = (s: string) =>
    Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)));
  return Math.round((utc(toISO) - utc(fromISO)) / 86_400_000);
}

/** "10.17 ~ 10.20" */
export function periodLabel(start: string | null, end: string | null): string | null {
  const short = (s: string) => s.slice(5).replace('-', '.');
  if (start && end) return `${short(start)} ~ ${short(end)}`;
  if (start || end) return short((start ?? end)!);
  return null;
}

/** 여행 전 `D-3`, 출발일 `오늘 출발`, 여행 중 `2일차`, 끝났으면 null */
export function ddayLabel(start: string | null, end: string | null): string | null {
  if (!start) return null;
  const today = todayInSeoul();
  const days = diffDays(today, start);
  if (days > 0) return `D-${days}`;
  if (days === 0) return '오늘 출발';
  if (end && diffDays(today, end) >= 0) return `${-days + 1}일차`;
  return null;
}

const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토'] as const;

/** "10/17 (금)" */
export function dayLabel(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  const wd = WEEKDAY[d.getUTCDay()] ?? '';
  return `${iso.slice(5, 7)}/${iso.slice(8, 10)} (${wd})`;
}

/** 여행 기간의 모든 날짜. 기간이 없으면 빈 배열. */
export function tripDays(start: string | null, end: string | null): string[] {
  if (!start) return [];
  const last = end ?? start;
  const total = diffDays(start, last);
  if (total < 0 || total > 60) return [start];
  const out: string[] = [];
  const base = Date.UTC(
    Number(start.slice(0, 4)),
    Number(start.slice(5, 7)) - 1,
    Number(start.slice(8, 10)),
  );
  for (let i = 0; i <= total; i += 1) {
    out.push(new Date(base + i * 86_400_000).toISOString().slice(0, 10));
  }
  return out;
}
