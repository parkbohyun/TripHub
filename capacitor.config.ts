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
     * 웹이 "앱 안" 인지 알게 하는 표식 (`src/lib/native-app.ts`). 서버도 읽는다 —
     * iOS 앱에서는 웹 푸시·홈 화면 추가가 의미 없어 그 화면을 숨긴다.
     * **바꾸지 않는다** — 이미 깔린 앱은 옛 값을 계속 보낸다.
     */
    appendUserAgent: 'TripHubApp/iOS',
    /**
     * 안전영역은 **웹이 처리한다** (`viewport-fit=cover` + `env(safe-area-inset-*)`).
     * 네이티브가 인셋을 또 넣으면 상·하단 여백이 두 번 들어간다.
     */
    contentInset: 'never',
    /**
     * **켠다** (`docs/appstore-release.md` 3-3 의 A 안). WKWebView 는 App-Bound Domains 일 때만
     * 서비스 워커를 돌린다 — 이게 꺼져 있으면 오프라인 지출 입력이 iOS 앱에서 죽는다.
     *
     * 대가로 웹뷰가 `trip.d-hub.kr`(Info.plist `WKAppBoundDomains`) 밖으로 못 나간다.
     * 소셜 로그인(카카오·네이버·구글)은 그래서 시스템 인증 창으로 띄운다
     * (`ios/App/App/SocialAuthPlugin.swift`).
     * 도메인을 바꾸면 `server.url` 과 `WKAppBoundDomains` 를 함께 고친다 (최대 10개).
     */
    limitsNavigationsToAppBoundDomains: true,
  },
  plugins: {
    PushNotifications: {
      /**
       * 앱을 보고 있는 중에 온 알림도 배너로 띄운다. 비워 두면 iOS 는 **앞에 떠 있는 앱의 알림을
       * 조용히 삼킨다** — 같은 여행을 보고 있는 다른 멤버가 정산 확정을 놓친다.
       * 배지는 쓰지 않는다 — 읽음 처리를 만들지 않았으니 숫자가 쌓이기만 한다.
       */
      presentationOptions: ['alert', 'sound'],
    },
  },
};

export default config;
