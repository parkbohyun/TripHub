/**
 * 지도 탭을 열었을 때 **어느 날짜를 고른 상태로 시작할지**.
 *
 * 이 판단이 틀리면 사용자는 이동 시간을 아예 못 본다. 실제로 그랬다 —
 * 처음에는 항상 `전체` 로 열었는데, 전체 보기에서는 구간 목록을 만들지 않는다
 * (날이 바뀌는 이동이 섞여 이동 시간으로 의미가 없다). 그래서 핀은 보이는데 시간은 어디에도
 * 없었고, **날짜를 골라야 나온다는 사실을 화면이 알려주지 않았다.**
 *
 * **시계를 쓰지 않는다.** `useState` 초기값은 서버와 클라이언트에서 각각 계산되므로
 * "오늘" 을 쓰면 자정 경계에서 값이 갈려 하이드레이션 불일치가 된다.
 * 시계에 의존하지 않는 규칙이면 양쪽이 항상 같은 값을 낸다.
 */

/** "전체" 를 뜻하는 표식 — 날짜 문자열과 절대 겹치지 않는 값이어야 한다 */
export const ALL_DAYS = '__all__';

export interface DayPoint {
  dayDate: string | null;
  lat: number | null;
  lng: number | null;
}

/**
 * 구간(1→2)이 생기는 가장 이른 날짜. 없으면 `ALL_DAYS`.
 *
 * 좌표가 있는 일정이 **두 개 이상** 있는 날만 고른다 — 한 곳뿐인 날을 골라주면
 * 이동 시간이 없는 화면을 보여주면서 날짜만 바꿔놓은 셈이 된다.
 * 날짜 미정(`null`)은 대상이 아니다: 순서를 말할 수 없어 "1→2" 가 의미를 갖지 않는다.
 */
export function pickInitialDay(items: DayPoint[]): string {
  const count = new Map<string, number>();
  for (const item of items) {
    if (item.lat == null || item.lng == null || !item.dayDate) continue;
    count.set(item.dayDate, (count.get(item.dayDate) ?? 0) + 1);
  }

  let earliest: string | null = null;
  for (const [day, n] of count) {
    if (n < 2) continue;
    if (earliest === null || day < earliest) earliest = day;
  }
  return earliest ?? ALL_DAYS;
}
