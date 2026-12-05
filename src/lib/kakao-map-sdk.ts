/**
 * 카카오 지도 JavaScript SDK 로더.
 *
 * **왜 SRI 를 붙이지 않는가**: 카카오톡 공유 SDK(`kakao.min.js`)는 고정 파일이라 해시를 계산해
 * 박아둘 수 있다. 지도 SDK 는 `sdk.js` 가 **다시 여러 파일을 받아오는 로더**여서 해시가 없고,
 * 붙이면 오히려 차단된다. 대신 `autoload=false` 로 받아 우리가 명시적으로 `load()` 한다.
 *
 * **왜 화면을 열 때가 아니라 지도 탭에서만 부르는가**: SDK 가 수백 KB 다.
 * 여행 홈·일정 화면에서 미리 받으면 모바일 데이터를 그냥 쓴다.
 *
 * 실패 경로가 여러 개라 전부 `null` 로 모은다 — 지도는 부가 기능이고,
 * 안 되면 목록으로 물러나야 한다(마커 없는 흰 화면을 보여주면 고장으로 보인다).
 *  - JS 키 미설정 (`KAKAO_JS_KEY` 없음)
 *  - 콘솔에 도메인 미등록 → SDK 가 런타임에 거부
 *  - 네트워크 차단
 */

export interface KakaoLatLng {
  getLat: () => number;
  getLng: () => number;
}

export interface KakaoMarker {
  setMap: (map: unknown | null) => void;
  getPosition: () => KakaoLatLng;
}

/** 지도 인스턴스. `ReturnType<...['Map']>` 은 생성자에 쓸 수 없어 따로 내보낸다. */
export interface KakaoMap {
  setCenter: (pos: KakaoLatLng) => void;
  setLevel: (level: number) => void;
  setBounds: (bounds: unknown, paddingTop?: number) => void;
  relayout: () => void;
}

export interface KakaoMapsNamespace {
  LatLng: new (lat: number, lng: number) => KakaoLatLng;
  LatLngBounds: new () => {
    extend: (pos: KakaoLatLng) => void;
    isEmpty: () => boolean;
  };
  Map: new (container: HTMLElement, options: { center: KakaoLatLng; level: number }) => KakaoMap;
  Marker: new (options: {
    position: KakaoLatLng;
    map?: unknown;
    title?: string;
    zIndex?: number;
    image?: unknown;
  }) => KakaoMarker;
  MarkerImage: new (
    src: string,
    size: unknown,
    options?: { offset?: unknown },
  ) => unknown;
  Size: new (w: number, h: number) => unknown;
  Point: new (x: number, y: number) => unknown;
  CustomOverlay: new (options: {
    position: KakaoLatLng;
    content: string | HTMLElement;
    yAnchor?: number;
    zIndex?: number;
    clickable?: boolean;
  }) => {
    setMap: (map: unknown | null) => void;
  };
  Polyline: new (options: {
    path: KakaoLatLng[];
    strokeWeight?: number;
    strokeColor?: string;
    strokeOpacity?: number;
    strokeStyle?: string;
  }) => { setMap: (map: unknown | null) => void };
  event: {
    addListener: (target: unknown, type: string, handler: (...args: never[]) => void) => void;
  };
  load: (cb: () => void) => void;
}

declare global {
  interface Window {
    kakao?: { maps?: KakaoMapsNamespace };
  }
}

const SDK_ID = 'kakao-maps-sdk';

let loading: Promise<KakaoMapsNamespace | null> | null = null;

export function loadKakaoMaps(): Promise<KakaoMapsNamespace | null> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  // 이미 `load()` 까지 끝난 상태 (Map 생성자가 있으면 준비된 것이다)
  if (window.kakao?.maps?.Map) return Promise.resolve(window.kakao.maps);
  if (loading) return loading;

  loading = (async () => {
    const res = await fetch('/api/kakao/js-key', { cache: 'no-store' });
    if (!res.ok) return null;
    const { jsKey } = (await res.json()) as { jsKey: string | null };
    if (!jsKey) return null;

    if (!document.getElementById(SDK_ID)) {
      await new Promise<void>((resolve, reject) => {
        const script = document.createElement('script');
        script.id = SDK_ID;
        // `autoload=false` — 스크립트가 알아서 초기화하지 않게 하고 아래에서 우리가 부른다.
        // 프로토콜을 생략하지 않는다(`//dapi…`): 서비스 워커·PWA 환경에서 스킴이 애매해진다.
        script.src = `https://dapi.kakao.com/v2/maps/sdk.js?appkey=${encodeURIComponent(
          jsKey,
        )}&autoload=false&libraries=services`;
        script.async = true;
        script.onload = () => resolve();
        script.onerror = () => reject(new Error('지도 SDK 로딩 실패'));
        document.head.appendChild(script);
      });
    }

    const maps = window.kakao?.maps;
    if (!maps) return null;

    // `load()` 는 콜백만 준다 → Promise 로 감싼다. 그러지 않으면 Map 생성 시점을 알 수 없다.
    await new Promise<void>((resolve) => maps.load(() => resolve()));
    return window.kakao?.maps?.Map ? window.kakao.maps : null;
  })().catch(() => null);

  return loading;
}
