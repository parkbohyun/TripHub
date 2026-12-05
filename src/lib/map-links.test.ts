import { describe, expect, it } from 'vitest';
import {
  kakaoRouteLink,
  lastProvider,
  naverRouteLink,
  rememberProvider,
  routeLinks,
  tmapRouteLink,
} from './map-links';
import { TRAVEL_MODES, type TravelMode } from './travel';

/**
 * 인코딩된 문자열을 손으로 적지 않는다 — **다시 파싱해서** 값을 비교한다.
 * (토스 링크 테스트와 같은 이유: 손으로 쓴 기대값은 내가 꾸며낸 값이다)
 */
function parse(url: string): { scheme: string; params: Record<string, string> } {
  const at = url.indexOf('?');
  const scheme = at < 0 ? url : url.slice(0, at);
  const params: Record<string, string> = {};
  if (at >= 0) {
    for (const pair of url.slice(at + 1).split('&')) {
      const eq = pair.indexOf('=');
      params[pair.slice(0, eq)] = decodeURIComponent(pair.slice(eq + 1));
    }
  }
  return { scheme, params };
}

const 경복궁 = { lat: 37.5796, lng: 126.977, name: '경복궁' };
const 남산타워 = { lat: 37.5512, lng: 126.9883, name: '남산서울타워' };

describe('kakaoRouteLink', () => {
  it('출발·도착·이동수단을 모두 넘긴다', () => {
    const link = kakaoRouteLink(경복궁, 남산타워, 'transit');
    const { scheme, params } = parse(link.url);
    expect(scheme).toBe('kakaomap://route');
    expect(params.sp).toBe('37.5796,126.977');
    expect(params.ep).toBe('37.5512,126.9883');
    expect(params.by).toBe('publictransit');
  });

  it('이동수단마다 카카오 값으로 옮긴다', () => {
    const by = (m: TravelMode) => parse(kakaoRouteLink(경복궁, 남산타워, m).url).params.by;
    expect(by('car')).toBe('car');
    expect(by('transit')).toBe('publictransit');
    expect(by('walk')).toBe('foot');
    expect(by('bike')).toBe('bicycle');
  });

  /** PC·앱 미설치 기기에서도 열려야 한다 — 카카오만 웹 주소가 문서화돼 있다 */
  it('웹 주소를 함께 준다 (https)', () => {
    const link = kakaoRouteLink(경복궁, 남산타워, 'walk');
    expect(link.webUrl).toBeDefined();
    expect(link.webUrl!.startsWith('https://')).toBe(true);
    // 같은 파라미터여야 한다 (한쪽만 고치면 앱과 웹이 다른 경로를 연다)
    expect(parse(link.webUrl!).params).toEqual(parse(link.url).params);
  });
});

describe('naverRouteLink', () => {
  it('경로 종류를 path 로 넘긴다', () => {
    const path = (m: TravelMode) =>
      parse(naverRouteLink(경복궁, 남산타워, m, 'trip.d-hub.kr').url).scheme;
    expect(path('car')).toBe('nmap://route/car');
    expect(path('transit')).toBe('nmap://route/public');
    expect(path('walk')).toBe('nmap://route/walk');
    expect(path('bike')).toBe('nmap://route/bicycle');
  });

  it('출발·도착 좌표와 이름을 넘긴다', () => {
    const { params } = parse(naverRouteLink(경복궁, 남산타워, 'walk', 'trip.d-hub.kr').url);
    expect(params.slat).toBe('37.5796');
    expect(params.slng).toBe('126.977');
    expect(params.sname).toBe('경복궁');
    expect(params.dlat).toBe('37.5512');
    expect(params.dname).toBe('남산서울타워');
  });

  /** 공식 문서: 모든 URL 에 `appname` 이 있어야 한다 */
  it('appname 이 반드시 들어간다', () => {
    for (const mode of TRAVEL_MODES) {
      const { params } = parse(naverRouteLink(경복궁, 남산타워, mode, 'trip.d-hub.kr').url);
      expect(params.appname, mode).toBe('trip.d-hub.kr');
    }
  });

  it('이름이 없으면 기본 문구를 쓴다 (빈 값을 넘기지 않는다)', () => {
    const { params } = parse(
      naverRouteLink(
        { lat: 1, lng: 2 },
        { lat: 3, lng: 4 },
        'walk',
        'app',
      ).url,
    );
    expect(params.sname).toBe('출발');
    expect(params.dname).toBe('도착');
  });

  it('한글 이름은 인코딩된다 (원문이 URL 에 그대로 남지 않는다)', () => {
    const url = naverRouteLink(경복궁, 남산타워, 'walk', 'app').url;
    expect(url).not.toContain('경복궁');
    expect(parse(url).params.sname).toBe('경복궁');
  });
});

describe('tmapRouteLink', () => {
  /**
   * T맵은 출발지 파라미터가 문서화돼 있지 않다. 그 한계를 코드가 아는 척하지 않고
   * `note` 로 드러내야 한다 — 말없이 열면 사용자는 다른 구간의 시간을 본다.
   */
  it('도착지만 넘기고 한계를 note 로 밝힌다', () => {
    const link = tmapRouteLink(남산타워);
    const { scheme, params } = parse(link.url);
    expect(scheme).toBe('tmap://route');
    expect(params.goalx).toBe('126.9883');
    expect(params.goaly).toBe('37.5512');
    expect(params.goalname).toBe('남산서울타워');
    expect(link.note).toBeTruthy();
    expect(link.note).toContain('현재 위치');
    // 출발지를 넘기는 파라미터는 없다
    expect(Object.keys(params).some((k) => /^(s|start|r?Start)/i.test(k))).toBe(false);
  });

  it('iOS·안드로이드 이름을 함께 넣는다', () => {
    const { params } = parse(tmapRouteLink(남산타워).url);
    expect(params.rGoX).toBe(params.goalx);
    expect(params.rGoY).toBe(params.goaly);
    expect(params.rGoName).toBe(params.goalname);
  });
});

/**
 * `localStorage` 는 **없거나 던질 수 있다** — 사파리 프라이빗 모드, 저장 공간 초과,
 * 서버 렌더 시점. 기억하지 못하는 건 괜찮지만 **길찾기 자체가 깨지면 안 된다.**
 * (vitest 는 node 환경이라 `localStorage` 가 아예 없다 → 그 상황이 그대로 재현된다)
 */
describe('지난번 앱 기억 — 저장소가 없어도 죽지 않는다', () => {
  it('읽기는 null 을 준다 (던지지 않는다)', () => {
    expect(() => lastProvider()).not.toThrow();
    expect(lastProvider()).toBeNull();
  });

  it('쓰기는 조용히 넘어간다 (던지지 않는다)', () => {
    expect(() => rememberProvider('kakao')).not.toThrow();
  });
});

describe('routeLinks', () => {
  it('세 앱을 모두 준다', () => {
    const links = routeLinks({ from: 경복궁, to: 남산타워, mode: 'transit', appName: 'app' });
    expect(links.map((l) => l.provider)).toEqual(['kakao', 'naver', 'tmap']);
  });

  /** 출발지·이동수단을 그대로 전달할 수 있는 앱이 먼저다 */
  it('T맵이 마지막이다 (전달 못 하는 정보가 가장 많다)', () => {
    const links = routeLinks({ from: 경복궁, to: 남산타워, mode: 'walk', appName: 'app' });
    expect(links.at(-1)!.provider).toBe('tmap');
  });

  it('좌표를 소수 6자리로 자른다 (URL 만 길어지는 것을 막는다)', () => {
    const links = routeLinks({
      from: { lat: 37.123456789, lng: 127.987654321 },
      to: 남산타워,
      mode: 'car',
      appName: 'app',
    });
    expect(parse(links[0]!.url).params.sp).toBe('37.123457,127.987654');
  });
});
