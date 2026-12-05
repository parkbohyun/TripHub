import { badRequest, handler, HttpError, json } from '@/lib/errors';
import { requireUser } from '@/server/auth';
import { env } from '@/server/env';

export const dynamic = 'force-dynamic';

interface KakaoPlace {
  place_name: string;
  address_name: string;
  road_address_name: string;
  x: string; // 경도
  y: string; // 위도
  place_url: string;
  category_group_name: string;
  phone: string;
}

/** 주소 검색(`address.json`) 응답 — 가게 이름이 없고 주소만 온다 */
interface KakaoAddress {
  address_name: string;
  x: string;
  y: string;
  address?: { address_name: string } | null;
  road_address?: { address_name: string; building_name?: string } | null;
}

export interface PlaceHit {
  name: string;
  address: string;
  category: string | null;
  lat: number;
  lng: number;
  url: string;
}

/**
 * 주소로 찾은 결과는 `place_url` 이 없다(장소 id 가 없으니까).
 * 카카오맵의 좌표 링크 형식으로 대신 만든다 — 앱·웹 모두 이 형식을 연다.
 */
function mapLink(name: string, lat: number, lng: number): string {
  return `https://map.kakao.com/link/map/${encodeURIComponent(name)},${lat},${lng}`;
}

const num = (v: string) => Number(v);
const valid = (h: PlaceHit) => Number.isFinite(h.lat) && Number.isFinite(h.lng);

/**
 * 장소 검색 프록시 (카카오 로컬 API).
 *
 * 왜 서버를 거치는가
 *  1. REST API 키를 브라우저에 내려보내지 않는다.
 *  2. **호출 대상이 `dapi.kakao.com` 으로 고정**된다 — 사용자가 넣은 URL 을 서버가
 *     대신 가져오는 구조(SSRF)를 만들지 않기 위한 것이다. 같은 이유로 링크 보관함의
 *     OG 파싱도 넣지 않았다 (계획서 0-3 참조).
 *
 * 로그인한 사용자만 쓸 수 있게 한다 — 우리 키로 나가는 외부 호출이다.
 */
export const GET = handler(async (req: Request) => {
  await requireUser();

  const query = new URL(req.url).searchParams.get('q')?.trim() ?? '';
  if (query.length < 2) throw badRequest('두 글자 이상 입력해 주세요');

  /**
   * **키워드 검색과 주소 검색을 둘 다 한다.**
   *
   * 카카오 로컬은 둘이 완전히 다른 엔드포인트다.
   *  - `keyword.json` : 가게·명소 **이름** 매칭 (`이치란 라멘`, `오사카성`)
   *  - `address.json` : **주소** 매칭 (`강원특별자치도 양구군 방산면 송현리 136-4`)
   *
   * 키워드만 쓰면 주소를 붙여넣었을 때 **결과가 0건**이다. 실제로 그렇게 동작했다 —
   * 숙소를 주소로 등록하려던 사용자가 검색이 안 된다고 보고했다.
   * 반대로 주소만 쓰면 가게 이름을 못 찾는다. 그래서 병렬로 부르고 합친다.
   *
   * 이름 결과를 먼저 놓는다 — "오사카성" 처럼 이름으로 찾은 것이 사용자 의도에 더 가깝다.
   * 주소 결과는 뒤에 붙이고, 좌표가 같은 것은 중복이므로 뺀다.
   */
  const headers = { Authorization: `KakaoAK ${env.kakaoRestApiKey}` };
  const fetchKakao = (path: string, size: string) => {
    const url = new URL(`https://dapi.kakao.com/v2/local/search/${path}`);
    url.searchParams.set('query', query);
    url.searchParams.set('size', size);
    return fetch(url, { headers, cache: 'no-store', signal: AbortSignal.timeout(8000) });
  };

  const [byKeyword, byAddress] = await Promise.all([
    fetchKakao('keyword.json', '10'),
    fetchKakao('address.json', '5'),
  ]);

  if (byKeyword.status === 403 || byAddress.status === 403) {
    // 카카오 콘솔에서 "카카오맵" 서비스를 켜야 쓸 수 있다. 사용자가 고칠 수 있는 문제이므로
    // 무엇을 해야 하는지 그대로 알려준다.
    throw new HttpError(
      503,
      '장소 검색이 아직 켜져 있지 않습니다. 카카오 개발자 콘솔에서 카카오맵 서비스를 활성화해 주세요.',
    );
  }
  // 한쪽만 실패하면 나머지 결과로 계속 간다 — 둘 다 실패했을 때만 오류다
  if (!byKeyword.ok && !byAddress.ok) {
    throw new HttpError(502, '장소 검색에 실패했습니다. 잠시 후 다시 시도해 주세요.');
  }

  const keywordHits: PlaceHit[] = byKeyword.ok
    ? (((await byKeyword.json()) as { documents?: KakaoPlace[] }).documents ?? []).map((p) => ({
        name: p.place_name,
        address: p.road_address_name || p.address_name,
        category: p.category_group_name || null,
        lat: num(p.y),
        lng: num(p.x),
        url: p.place_url,
      }))
    : [];

  const addressHits: PlaceHit[] = byAddress.ok
    ? (((await byAddress.json()) as { documents?: KakaoAddress[] }).documents ?? []).map((a) => {
        const lat = num(a.y);
        const lng = num(a.x);
        // 건물 이름이 있으면 그게 사람이 알아보는 이름이다 ("○○아파트"). 없으면 주소를 이름으로 쓴다.
        const name = a.road_address?.building_name?.trim() || a.address_name;
        return {
          name,
          address: a.road_address?.address_name || a.address?.address_name || a.address_name,
          category: '주소',
          lat,
          lng,
          url: mapLink(name, lat, lng),
        };
      })
    : [];

  // 좌표가 같으면 같은 곳이다 (소수 5자리 ≈ 1m 이면 충분히 같다고 본다)
  const seen = new Set<string>();
  const places: PlaceHit[] = [];
  for (const hit of [...keywordHits, ...addressHits]) {
    if (!valid(hit)) continue;
    const key = `${hit.lat.toFixed(5)},${hit.lng.toFixed(5)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    places.push(hit);
  }

  return json({ places });
});
