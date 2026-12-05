/**
 * "지금 이 입력값으로 장소 검색을 해야 하는가" 판단.
 *
 * 컴포넌트(`components/place-search.tsx`)에서 떼어냈다. 이 판단이 틀리면
 * **외부 API 를 조용히 계속 호출한다** — 실제로 그런 버그가 운영에 있었다.
 * `useEffect` 의 의존성에 자기 상태가 들어 있어서
 * `searching → idle → searching …` 이 400ms 주기로 끝없이 돌았다.
 * 화면에는 "검색 중…" 이 깜박이는 것으로만 보였고, 카카오 API 쿼터는 계속 새고 있었다.
 *
 * 그 루프 자체는 React 구조 문제라 여기서 막을 수 없다(의존성 배열로 고쳤다).
 * 대신 **호출해도 되는 조건**은 눈으로 검증하기 어려우니 순수 함수로 못 박는다.
 */

/** 이보다 짧으면 검색하지 않는다 — 한 글자로는 의미 있는 결과가 안 나오고 호출만 낭비된다 */
export const MIN_QUERY_LENGTH = 2;

export type PlaceQueryDecision =
  | { search: false; reason: 'off' | 'picked' | 'too-short' }
  | { search: true; query: string };

export function placeQueryDecision(input: {
  value: string;
  /** 검색 기능이 꺼져 있다(카카오 콘솔 미설정 → 503). 한 번 확인하면 다시 시도하지 않는다. */
  searchOff: boolean;
  /**
   * 방금 사용자가 고른 장소 이름. 고르면 입력값이 그 이름으로 바뀌는데,
   * 그걸로 또 검색하면 **방금 닫은 목록이 다시 열린다.**
   */
  justPicked: string | null;
}): PlaceQueryDecision {
  if (input.searchOff) return { search: false, reason: 'off' };

  const query = input.value.trim();

  // 길이 검사보다 먼저 본다 — 고른 이름이 무엇이든 다시 검색하지 않는다
  if (input.justPicked !== null && query === input.justPicked) {
    return { search: false, reason: 'picked' };
  }

  if (query.length < MIN_QUERY_LENGTH) return { search: false, reason: 'too-short' };

  return { search: true, query };
}

/**
 * 늦게 도착한 응답인가. 디바운스가 있어도 "입력 멈춤 → 요청 → 다시 입력 → 요청" 이면
 * 두 응답의 도착 순서가 뒤집힐 수 있고, 그러면 낡은 결과가 새 결과를 덮어쓴다.
 */
export function isStaleResponse(requestId: number, latestId: number): boolean {
  return requestId !== latestId;
}
