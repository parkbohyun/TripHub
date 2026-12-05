/**
 * 최근에 고른 장소 — **기기에만** 저장한다 (localStorage).
 *
 * 왜 "검색어" 가 아니라 "고른 장소" 인가: 검색어를 저장하면 다시 눌렀을 때 외부 API 를 또
 * 호출하고, 네트워크가 없으면 아무 일도 일어나지 않는다. 고른 장소는 이름·주소·좌표가
 * 이미 다 있어서 **한 번 눌러 바로 선택**되고 오프라인에서도 동작한다. 같은 숙소·공항을
 * 여행마다 다시 넣는 일이 흔해서 실제로 이게 필요한 모양이다.
 *
 * 서버에 보내지 않는다. 이 목록은 "내가 전에 어디를 찾아봤는지" 라서 여행 멤버에게도
 * 보일 이유가 없고, 서버에 두면 그만큼 지켜야 할 개인정보가 늘어난다.
 *
 * 순수 함수로 떼어낸 이유: 중복 제거·개수 제한·깨진 저장값 처리는 눈으로 검증하기 어렵다.
 * 컴포넌트 안에 두면 테스트할 수 없고, 이 데이터는 **잘못 다루면 조용히 쌓이기만 한다.**
 */

export interface RecentPlace {
  name: string;
  address: string;
  category: string | null;
  lat: number;
  lng: number;
  url: string;
}

const KEY = 'th_recent_places';

/**
 * 몇 개까지 둘지. 화면에 칩으로 깔리는 자리라 한 줄 반을 넘기면 입력칸을 가린다.
 * 많이 쌓아둬도 실제로 다시 고르는 건 최근 몇 개뿐이다.
 */
export const RECENT_LIMIT = 6;

/** 좌표가 같으면 같은 곳이다 (소수 5자리 ≈ 1m) — 검색 프록시의 중복 제거와 같은 기준 */
const keyOf = (p: RecentPlace) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`;

/**
 * 목록에 하나를 더한다. **이미 있으면 맨 앞으로 올린다**(중복으로 쌓지 않는다).
 * 입력 배열을 바꾸지 않고 새 배열을 돌려준다.
 */
export function addRecent(list: RecentPlace[], place: RecentPlace): RecentPlace[] {
  const key = keyOf(place);
  return [place, ...list.filter((p) => keyOf(p) !== key)].slice(0, RECENT_LIMIT);
}

/**
 * 저장값을 읽는다. **깨진 값은 조용히 버린다** — 여기서 예외가 나면 장소 검색 입력칸
 * 전체가 렌더되지 않는다. 최근 목록은 부가 기능이고, 없으면 그냥 안 보이면 된다.
 *
 * 모양 검사를 하는 이유: 이전 버전이 다른 형태로 저장했거나 사용자가 직접 고쳤을 수 있다.
 * 좌표가 숫자가 아닌 항목이 섞이면 눌렀을 때 지도에 찍히지 않는 장소가 들어간다.
 */
export function parseRecent(raw: string | null): RecentPlace[] {
  if (!raw) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];

  const out: RecentPlace[] = [];
  for (const item of data) {
    if (typeof item !== 'object' || item === null) continue;
    const p = item as Record<string, unknown>;
    if (typeof p.name !== 'string' || p.name.trim() === '') continue;
    if (typeof p.lat !== 'number' || !Number.isFinite(p.lat)) continue;
    if (typeof p.lng !== 'number' || !Number.isFinite(p.lng)) continue;
    out.push({
      name: p.name,
      address: typeof p.address === 'string' ? p.address : '',
      category: typeof p.category === 'string' ? p.category : null,
      lat: p.lat,
      lng: p.lng,
      url: typeof p.url === 'string' ? p.url : '',
    });
    if (out.length >= RECENT_LIMIT) break;
  }
  return out;
}

export function loadRecent(): RecentPlace[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    return parseRecent(localStorage.getItem(KEY));
  } catch {
    // 사파리 프라이빗 모드 등에서 localStorage 접근 자체가 던질 수 있다
    return [];
  }
}

export function saveRecent(list: RecentPlace[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* 저장 실패는 기능 저하일 뿐이다 (용량 초과·프라이빗 모드) */
  }
}

export function clearRecent(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* 무시 */
  }
}

/* ────────────────────────────── 추천 검색어 ───────────────────────────── */

/**
 * 추천 검색어. **목적지가 있을 때만** 만든다.
 *
 * 왜 목적지를 붙이는가: 카카오 로컬은 키워드 검색이라 `카페` 만 보내면 전국의 카페가
 * 아무 순서로 온다 — 오사카 여행 화면에서 서울 카페를 추천하는 셈이다. 그건 도움이 아니라
 * 잘못된 정보다. `오사카 카페` 로 보내면 의도한 지역에서 찾는다.
 *
 * 목적지가 비어 있으면 **빈 배열**이다. 그럴듯한 추천을 지어내지 않는다.
 */
const SUGGEST_KINDS = ['맛집', '카페', '관광지', '편의점', '지하철역'] as const;

export function suggestQueries(destination: string | null | undefined): string[] {
  const place = destination?.trim();
  if (!place) return [];
  return SUGGEST_KINDS.map((kind) => `${place} ${kind}`);
}
