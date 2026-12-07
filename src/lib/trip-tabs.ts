import type { IconName } from '@/components/icons';

/**
 * 여행에서 켜고 끌 수 있는 **계획 탭**.
 *
 * 홈·지출·정산은 여기에 없다 — 끌 수 없다. 지출과 정산은 이 앱의 존재 이유이고,
 * 끌 수 있게 하면 "정산 앱인데 정산이 없는 여행" 이 만들어진다.
 *
 * 이 목록이 **단일 진실**이다. 탭바·홈 바로가기·설정 화면·DB CHECK 가 전부 이걸 봐야
 * 한다 — 전에 모임 탭 구성을 `tab-bar.tsx` 안에만 두었더니 홈의 "더보기" 격자가 그걸
 * 모르고 없는 화면으로 보내는 링크를 그렸다.
 *
 * `icon` 이 `IconName` 인 이유: 전에는 `string` 이라 이모지가 들어가 있었고 아무도 막지 않았다.
 * 그래서 **탭을 켜는 화면과 켠 뒤의 탭바가 서로 다른 그림**을 보여줬다 — 고르는 대상과
 * 그 결과가 같은 것임을 화면이 말해주지 못했다. `satisfies` 로 두는 것은 `as const` 의
 * 리터럴 타입(`key`)을 유지해야 아래 `OptionalTab` 이 지금처럼 파생되기 때문이다.
 *
 * 타입만 가져오므로(`import type`) `lib/` → `components/` 런타임 의존은 생기지 않는다.
 */
export const OPTIONAL_TABS = [
  { key: 'plan', label: '일정', icon: 'calendar', hint: '날짜별로 할 일을 짠다' },
  { key: 'map', label: '지도', icon: 'map', hint: '동선이 꼬였는지 본다' },
  { key: 'pack', label: '준비물', icon: 'backpack', hint: '공용·개인 준비물을 체크한다' },
  { key: 'booking', label: '예약·링크', icon: 'bed', hint: '숙소·항공 예약번호를 모아둔다' },
] as const satisfies readonly { key: string; label: string; icon: IconName; hint: string }[];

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
