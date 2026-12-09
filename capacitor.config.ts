import type { CapacitorConfig } from '@capacitor/cli';

/**
 * iOS 래퍼 설정 (`docs/appstore-release.md` 2번).
 *
 * **웹 본문은 운영 서버를 그대로 로드한다.** Next.js SSR 앱이라 정적 번들을 만들 수 없다 —
 * 플레이 TWA 와 같은 구조이고, 웹을 고치면 서버 배포만으로 앱에도 반영된다.
 *
 * `webDir` 이 `public/` 이 아닌 이유: Capacitor 는 webDir 을 **통째로 앱 번들에 복사**하고
 * `index.html` 이 없으면 멈춘다. `public/` 에는 index.html 이 없고, 아이콘·sw.js 를 번들에
 * 넣을 이유도 없다. 번들에 들어가는 것은 **서버에 닿지 못할 때 띄울 화면** 하나다 (3-5).
 */
const config: CapacitorConfig = {
  appId: 'kr.dhub.triphub',
  appName: 'TripHub',
  webDir: 'native-shell',
  server: {
    url: 'https://trip.d-hub.kr',
    cleartext: false,
    /**
     * 서버에 못 닿으면(비행기 모드·서버 다운) 빈 화면 대신 번들의 이 파일을 띄운다.
     * 빈 화면은 심사에서 2.1(App Completeness)로 거부된다.
     */
    errorPath: 'offline.html',
  },
  ios: {
    /**
     * 안전영역은 **웹이 처리한다** (`viewport-fit=cover` + `env(safe-area-inset-*)`).
     * 네이티브가 인셋을 또 넣으면 상·하단 여백이 두 번 들어간다.
     */
    contentInset: 'never',
    /**
     * **아직 정하지 않았다** (`docs/appstore-release.md` 3-3). 켜면 서비스 워커가 살지만
     * 카카오 로그인이 그 자리에서 멈춘다. 먼저 끈 상태로 앱이 뜨는지 본다.
     */
    limitsNavigationsToAppBoundDomains: false,
  },
};

export default config;
