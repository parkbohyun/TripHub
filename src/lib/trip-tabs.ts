/**
 * 여행에서 켜고 끌 수 있는 **계획 탭**.
 *
 * 홈·지출·정산은 여기에 없다 — 끌 수 없다. 지출과 정산은 이 앱의 존재 이유이고,
 * 끌 수 있게 하면 "정산 앱인데 정산이 없는 여행" 이 만들어진다.
 *
 * 이 목록이 **단일 진실**이다. 탭바·홈 바로가기·설정 화면·DB CHECK 가 전부 이걸 봐야
 * 한다 — 전에 모임 탭 구성을 `tab-bar.tsx` 안에만 두었더니 홈의 "더보기" 격자가 그걸
 * 모르고 없는 화면으로 보내는 링크를 그렸다.
 */
export const OPTIONAL_TABS = [
  { key: 'plan', label: '일정', icon: '📋', hint: '날짜별로 할 일을 짠다' },
  { key: 'map', label: '지도', icon: '🗺️', hint: '동선이 꼬였는지 본다' },
  { key: 'pack', label: '준비물', icon: '🎒', hint: '공용·개인 준비물을 체크한다' },
  { key: 'booking', label: '예약·링크', icon: '🏨', hint: '숙소·항공 예약번호를 모아둔다' },
] as const;

export type OptionalTab = (typeof OPTIONAL_TABS)[number]['key'];

export const OPTIONAL_TAB_KEYS: readonly OptionalTab[] = OPTIONAL_TABS.map((t) => t.key);

export function isOptionalTab(value: string): value is OptionalTab {
  return (OPTIONAL_TAB_KEYS as readonly string[]).includes(value);
}

/**
 * 저장값 → 실제로 켜진 탭 집합.
 *
 * **NULL·undefined 는 "전부 켜짐"** 이다(마이그레이션 `0012` 주석). 빈 배열 `[]` 과
 * 구분해야 한다 — 빈 배열은 "계획 기능을 전부 끔" 이라는 **사용자의 선택**이다.
 * 둘을 같게 다루면 탭을 전부 끈 여행이 다음 조회에서 전부 켜진 채로 돌아온다.
 *
 * 모르는 값은 버린다. 탭을 지운 뒤에도 과거 설정에 그 키가 남아 있을 수 있다.
 */
export function enabledTabs(stored: string[] | null | undefined): Set<OptionalTab> {
  if (stored == null) return new Set(OPTIONAL_TAB_KEYS);
  return new Set(stored.filter(isOptionalTab));
}

/**
 * 저장할 값으로 다듬는다 — 모르는 값 제거 + 중복 제거 + **정의 순서로 정렬**.
 *
 * 순서를 고정하는 이유: 사용자가 고른 순서대로 저장하면 탭바 순서가 여행마다 달라진다.
 * 탭 위치는 손가락이 기억하는 것이라 여행마다 바뀌면 안 된다.
 *
 * 중복을 여기서 거르는 이유는 `0012` 주석 참고 (DB CHECK 로는 표현할 수 없다).
 */
export function normalizeTabs(input: string[]): OptionalTab[] {
  const picked = new Set(input.filter(isOptionalTab));
  return OPTIONAL_TAB_KEYS.filter((key) => picked.has(key));
}
