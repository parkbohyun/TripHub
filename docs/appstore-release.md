# 애플 앱스토어 배포

PWA 를 iOS 앱으로 올리는 절차. **플레이와 달리 TWA 같은 공식 래퍼 경로가 없다** —
애플은 웹사이트를 그대로 감싼 앱을 심사지침 **4.2 Minimum Functionality** 로 거부한다.
그래서 네이티브 껍데기를 직접 만들고, 거기에 **웹으로는 불가능한 기능 몇 개를 네이티브로 넣는** 것이
이 문서의 핵심이다.

> `docs/play-twa.md` 마지막 줄에 "iOS 는 홈 화면 추가(PWA)로 계속 쓴다" 고 적어 두었다.
> 이 문서는 그 결정을 뒤집는 쪽의 비용과 절차를 적은 것이다 — **읽고 나서 안 하기로 해도 된다.**
> 들어가는 것은 돈(연 $99)과 맥, 그리고 아래 "네이티브로 다시 만들어야 하는 것" 5가지다.

관련 문서:
[`appstore-identifiers.md`](./appstore-identifiers.md) — 인증서·식별자·프로필 ·
[`appstore-build-windows.md`](./appstore-build-windows.md) — **윈도우에서 빌드·업로드** ·
[`appstore-privacy.md`](./appstore-privacy.md) — 개인정보 신고 ·
[`appstore-listing.md`](./appstore-listing.md) — 등록정보 문구 ·
[`appstore-review-notes.md`](./appstore-review-notes.md) — 심사 정보

---

## 0. 먼저 알아야 할 것 — 플레이와 다른 점

| | 플레이 (완료) | 앱스토어 |
|---|---|---|
| 웹 래퍼 공식 경로 | **TWA** — 구글이 지원 | **없음.** WKWebView 래퍼는 4.2 로 거부될 수 있다 |
| 빌드 환경 | Windows 에서 Bubblewrap | **macOS + Xcode 필수** (아래 1-2) |
| 계정 비용 | 1회 $25 | **연 $99** (매년 갱신, 끊기면 앱이 내려간다) |
| 출시 전 테스트 강제 | 개인 계정은 테스터 12명 × 14일 | **없음** — TestFlight 는 선택 |
| 심사 기간 | 며칠~2주 | 보통 24~48시간 |
| 웹 푸시 | TWA 가 안드로이드 알림으로 전달 | **동작하지 않는다** → APNs 네이티브 필요 |
| 웹 내용만 바뀔 때 | 서버 배포만 | 마찬가지로 서버 배포만 (래퍼가 원격 URL 을 열면) |
| 패키지/번들 ID | `kr.dhub.triphub` | 같은 값을 쓴다 — **첫 업로드 후 변경 불가** |

## 1. 준비물 (사람이 직접 해야 하는 것)

### 1-1. Apple Developer Program 등록

| 항목 | 값 |
|---|---|
| 비용 | **US $99 / 년** (자동 갱신) |
| 계정 종류 | **개인(Individual)** 또는 **조직(Organization)** |
| 개인 계정 | 본인 확인만. 스토어에 **실명이 판매자명으로 노출**된다 |
| 조직 계정 | **D-U-N-S 번호** 필요 (사업자등록증 기반, 발급에 2주까지 걸린다). 판매자명이 법인명 |
| 전제 | Apple ID 에 **2단계 인증**이 켜져 있어야 한다 |
| 신청 | https://developer.apple.com/programs/enroll/ |

> **개인/조직 선택은 나중에 바꾸기 번거롭다.** 디브 이름으로 내려면 조직, 빨리 내려면 개인이다.
> 플레이에 어느 쪽으로 냈는지와 맞추는 편이 이용자에게 덜 혼란스럽다.

무료 앱이면 **유료 앱 계약(Paid Apps Agreement)·은행·세금 정보는 필요 없다.**
무료 배포 계약만 동의하면 된다. (앱 내 구매를 넣는 순간 전부 필요해진다.)

### 1-2. macOS + Xcode

**앱스토어에 바이너리를 올리는 모든 경로는 macOS 를 지난다.** Windows 에서 `.ipa` 를
업로드하는 공식 방법이 없다 (Transporter 도 맥 전용이다).

| 방법 | 비용 | 메모 |
|---|---|---|
| 맥 하드웨어 | Mac mini 중고~신품 | 한 번 사면 끝. 업데이트마다 쓴다 |
| 클라우드 맥 (MacinCloud / MacStadium) | 시간·월 단위 | 처음 한 번만 올릴 때 합리적 |
| GitHub Actions macOS 러너 | **공개 저장소 무료** / 비공개는 분당 과금 | **이 저장소의 답이다** — 공개 저장소이므로 무료다 |

**이 저장소는 윈도우에서 개발한다.** GitHub Actions 로 빌드·업로드하는 구체적 절차
(워크플로 파일 · 시크릿을 공개 저장소에서 안전하게 두는 법 · 윈도우에서 못 하는 것)는
**[`appstore-build-windows.md`](./appstore-build-windows.md)** 에 따로 정리해 두었다.

필요한 Xcode 버전은 애플이 **주기적으로 하한을 올린다** (최신 SDK 로 빌드하지 않으면 업로드가
거부된다). 올리기 직전에 App Store Connect 의 공지를 확인한다 —
러너 이미지(`macos-15` 등)를 핀해 두면 **어느 날 조용히 거부당하는 대신** 그 시점에 올린다.

### 1-3. Bundle ID 등록

Apple Developer → **Certificates, Identifiers & Profiles → Identifiers → App IDs**

| 항목 | 값 |
|---|---|
| Description | `TripHub` — **영문·숫자·공백만.** 한글이나 `—` 를 넣으면 저장이 거부된다 |
| Bundle ID | **Explicit** · **`kr.dhub.triphub`** (플레이 패키지명과 동일하게) |
| Capabilities | **Push Notifications** · **Associated Domains** · (정하면) **Sign in with Apple** |
| App Services | 전부 해제 |
| Capability Requests | 신청할 것 없음 |

칸별 선택 근거와 서명·키 발급까지는 **[`appstore-identifiers.md`](./appstore-identifiers.md)** 에
따로 정리해 두었다 (Associated Domains 는 `assetlinks.json` 처럼 **서버 라우트가 따라온다**).

> 번들 ID 는 **첫 업로드 후 영원히 못 바꾼다.** 플레이 패키지명과 같은 이유로 신중히 정한다.

---

## 2. 어떤 껍데기를 만들 것인가

세 가지 중에 고른다. 2번을 권한다.

| | 방식 | 작업량 | 4.2 거부 위험 | 비고 |
|---|---|---|---|---|
| 1 | **순수 WKWebView 래퍼** — 원격 URL 만 로드 | 하루 | **높음** | "웹사이트를 감싼 것" 으로 보인다 |
| 2 | **Capacitor + 네이티브 통합 몇 개** | 1~2주 | 낮음 | 권장. 웹 코드를 그대로 쓰고 네이티브 기능만 붙인다 |
| 3 | 네이티브 재작성 (SwiftUI) | 수개월 | 없음 | 지금 규모에 맞지 않는다 |

### 왜 2번인가

4.2 의 실제 기준은 "웹뷰를 쓰는가" 가 아니라 **"웹 브라우저로 열면 되는 것을 앱으로만 만들었는가"** 다.
TripHub 은 계정·서버 데이터·여러 사람의 협업이 있는 **서비스**이지 웹 클리핑이 아니다.
여기에 **웹에서 안 되는 기능**을 네이티브로 붙이면 근거가 생긴다.

붙일 후보 (많을수록 안전하다. 최소 2~3개):

| 네이티브 기능 | 웹에서 안 되는 이유 | 플러그인 |
|---|---|---|
| **푸시 알림 (APNs)** | iOS 웹 푸시는 홈 화면에 설치한 PWA 에서만 되고, WKWebView 에서는 **아예 안 된다** | `@capacitor/push-notifications` |
| **공유 시트** | `navigator.share` 가 WKWebView 에 **없다** (Safari 전용) — 초대 링크 공유가 깨진다 | `@capacitor/share` |
| **Sign in with Apple** | 4.8 대응이면서 동시에 네이티브 기능 | `@capacitor-community/apple-sign-in` |
| **유니버설 링크** (Associated Domains) | 카톡으로 받은 초대 링크가 사파리가 아니라 **앱으로** 열린다. 웹에는 대응물이 없다 | `Info.plist` + 서버 라우트 ([`appstore-identifiers.md`](./appstore-identifiers.md) 2-1) |
| 홈 화면 위젯 | 다음 일정 · 내 정산 잔액. 웹에 대응물이 없다 | WidgetKit (Swift) |
| 캘린더 내보내기 | 일정을 iOS 캘린더로 | `@capacitor/calendar` 계열 |
| 햅틱 · 생체인증 잠금 | | `@capacitor/haptics` · `@aparajita/capacitor-biometric-auth` |

> **위치 권한은 넣지 않는다.** 이 앱은 기기 GPS 를 쓰지 않는다 —
> `Info.plist` 에 `NSLocationWhenInUseUsageDescription` 이 들어가면 개인정보 신고와 어긋난다.
> 카메라·사진첩도 같다 (영수증 업로드는 구현돼 있지 않다).

### Capacitor 구성 개요

```bash
npm i -D @capacitor/cli
npm i @capacitor/core @capacitor/ios
npx cap init TripHub kr.dhub.triphub --web-dir=public
npx cap add ios        # ios/ 디렉터리 생성 — 맥에서 한다
```

웹 본문은 **원격 서버를 그대로 로드**한다 (Next.js SSR 앱이라 정적 번들로 못 만든다).

```ts
// capacitor.config.ts
const config: CapacitorConfig = {
  appId: 'kr.dhub.triphub',
  appName: 'TripHub',
  server: { url: 'https://trip.d-hub.kr', cleartext: false },
  ios: { contentInset: 'always', limitsNavigationsToAppBoundDomains: true },
};
```

이 구성의 **대가**: 서버가 죽으면 앱이 빈 화면이 된다. 심사자가 그 순간을 만나면
2.1 App Completeness 로 거부된다. 오프라인 폴백을 반드시 둔다 (아래 3-5).

> `ios/` 디렉터리를 저장소에 커밋할지 정한다. 커밋하면 CI 에서 바로 빌드할 수 있지만
> Xcode 가 만드는 파일이 많다. 커밋하지 않으면 `npx cap add ios` 를 매번 해야 하고
> 수동으로 고친 `Info.plist`·위젯 코드가 날아간다 — **커밋하는 쪽을 권한다.**

---

## 3. iOS 고유의 함정 — 여기서 며칠이 갈린다

웹에서 되던 것이 WKWebView 에서 안 된다. **올리기 전에 하나씩 확인한다.**

### 3-1. 웹 푸시가 동작하지 않는다

`src/components/push-toggle.tsx` 의 `Notification.requestPermission()` 과
`public/sw.js` 의 `push` 핸들러는 **WKWebView 안에서 아무 일도 하지 않는다.**
iOS 웹 푸시는 홈 화면에 추가한 PWA 에서만 동작하고, 앱 안의 웹뷰는 대상이 아니다.

선택지:

| | 내용 | 비용 |
|---|---|---|
| A | **iOS 1.0 은 알림 없이 낸다** — 알림 토글을 iOS 에서 숨기고, 알림 설정 화면에 안내를 둔다 | 적음 |
| B | **APNs 를 붙인다** — 네이티브에서 토큰을 받아 서버에 등록, `src/server/push.ts` 가 VAPID 와 APNs 두 갈래로 보낸다 | 서버 변경 포함 1주 |

**B 로 갔다 (2026-12-09).** 앱 설정의 알림 칸이 APNs 토글이 되고(`src/components/native-push.tsx`),
`pushToUsers` 가 웹 푸시와 APNs 로 함께 보낸다(`src/server/apns.ts`, `drizzle/0021`).

| | |
|---|---|
| 서버 키 | NAS `.env` 의 `APNS_KEY_ID` · `APNS_PRIVATE_KEY` (+ `APPLE_TEAM_ID`). 없으면 iOS 알림만 안 나간다 |
| sandbox / production | 개발 빌드 토큰은 sandbox 에서만 통한다. 서버가 production 을 먼저 시도하고 `BadDeviceToken` 이면 sandbox 로 보낸 뒤 맞은 쪽을 기록한다 |
| 로그아웃 | 이 기기 토큰을 지운다 (`th_apns` 쿠키) — 앞 계정의 정산 알림이 남의 폰에 뜨지 않게 |
| 알림 누르기 | 그 화면(정산·지출…)으로 간다. 앱이 꺼져 있었어도 같다 |
| 엔타이틀먼트 | `aps-environment = development`. 아카이브 후 배포 프로파일이 production 으로 바꾼다 |

**토글을 그냥 두면 안 된다** — 눌러도 아무 일이 없는 스위치는 심사에서 2.1(기능 미완성)로 지적받는다.
키를 NAS 에 넣기 전에는 "테스트 알림" 이 `보낼 기기 0` 이 아니라 **실패**로 나온다 — 제출 전에 반드시 한 번 받아 본다.

### 3-2. 로그인 — Sign in with Apple 을 넣을 것인가

심사지침 **4.8 Login Services**: 제3자 로그인 서비스를 쓰는 앱은 **동등한 대안**
(수집을 이름·이메일로 제한, 이메일 숨기기 가능, 광고 목적 추적 없음)을 함께 제공해야 한다.

TripHub 은 카카오 로그인 **외에 자체 이메일·비밀번호 경로가 있다** (README 15번).
이것은 제3자 서비스가 아니라 **1st-party 계정 시스템**이므로 4.8 의 "exclusively uses a
third-party login service" 에 해당하지 않는다 — **문자대로 읽으면 Sign in with Apple 은 의무가 아니다.**

> 그러나 **심사자가 다르게 볼 수 있다.** 카카오 버튼이 첫 화면에 크게 있으면
> "제3자 로그인 앱" 으로 읽히고, 그때는 거부 통지를 받고 나서야 알게 된다.
>
> **판단**: 처음부터 넣는 편이 싸다. Sign in with Apple 은 4.8 위험을 없애면서
> 동시에 4.2 의 네이티브 기능 근거가 되고, iOS 이용자에게는 가장 빠른 가입 경로다.
> 서버 쪽 작업은 카카오 OAuth 구현(`src/server/kakao.ts`)과 구조가 같다 —
> 차이는 **애플이 주는 ID 토큰(JWT)을 애플 공개키로 검증**한다는 점과,
> **이메일이 `@privaterelay.appleid.com` 로 올 수 있다**는 점이다 (그 주소로 메일이 전달되므로
> 가입 확인 메일은 그대로 동작한다).

Sign in with Apple 을 넣는다면 반드시 함께 처리할 것:

- **첫 로그인에서만 이름·이메일을 준다.** 두 번째부터는 `sub` 만 온다 — 첫 응답에서 저장하지 않으면 영구히 못 받는다.
- **계정 삭제 시 애플 토큰을 revoke 한다** (`/auth/revoke`). 이것은 애플이 요구하는 동작이고,
  하지 않으면 삭제 후에도 "애플로 로그인" 목록에 남는다. `DELETE /api/me` 경로에 추가해야 한다.

### 3-3. 카카오 로그인 — 외부 오리진으로 나가는 문제

카카오 로그인은 `kauth.kakao.com` 으로 이동한다. 위 config 의
`limitsNavigationsToAppBoundDomains: true` 를 켜면 **앱 바운드 도메인 밖으로 못 나간다** —
카카오 로그인이 그 자리에서 멈춘다.

| 둘 중 하나 |  |
|---|---|
| **A. App-Bound Domains 를 켠다** (서비스 워커·localStorage 가 웹뷰에서 동작하려면 필요) | 카카오 로그인은 **`ASWebAuthenticationSession`** 으로 띄우고 커스텀 스킴(`kr.dhub.triphub://auth`)으로 복귀시킨다. 네이티브 코드 + 서버 리다이렉트 URI 추가 필요 |
| **B. 끈다** | 카카오 로그인이 웹뷰 안에서 그대로 흐른다. 대신 **서비스 워커가 동작하지 않아** 오프라인 지출 입력(README 6번)이 iOS 에서 죽는다 |

`WKAppBoundDomains` 는 `Info.plist` 에 **최대 10개**만 넣을 수 있다.

> **결정 (2026-12-09): A.** 오프라인 지출 입력을 iOS 에서도 살린다.
>
> - 앱: `ios/App/App/SocialAuthPlugin.swift` 가 `/api/auth/<프로바이더>/start` 로 가는 웹뷰 이동을 가로채
>   `ASWebAuthenticationSession` 으로 연다. **웹 코드는 바꾸지 않았다.**
> - 서버: 콜백이 앱 로그인이면 세션 대신 **일회용 코드(2분·1회·PKCE)** 를 `kr.dhub.triphub://auth` 로
>   돌려주고, 앱 웹뷰가 `/api/auth/kakao/app-complete` 에서 세션 쿠키로 바꾼다 (`src/server/app-handoff.ts`).
> - **카카오 콘솔은 바꿀 것이 없다** — Redirect URI 는 그대로 `https://trip.d-hub.kr/api/auth/kakao/callback` 이다.
> - 커스텀 스킴은 `CFBundleURLTypes` 에 등록하지 않는다. 인증 창이 콜백을 직접 받으므로 필요 없고,
>   등록하지 않아야 다른 앱이 같은 스킴으로 끼어들 여지가 없다.

> 플레이(TWA)에서는 카카오 로그인이 "주소창 보이는 커스텀 탭" 으로 열렸다가 돌아왔다 —
> iOS 에서 대응되는 것이 `ASWebAuthenticationSession` 이고, **공유 쿠키를 쓰므로
> 사파리에 카카오 로그인이 남아 있으면 바로 통과한다**(이용자 경험은 오히려 좋다).

### 3-4. 딥링크 — 송금·지도 앱으로 넘기는 경로

`supertoss://` · `kakaomap://` · `nmap://` · `tmap://` 는 **WKWebView 가 조용히 무시한다.**
`window.location = 'supertoss://...'` 가 아무 일도 하지 않고, 이용자는 버튼이 고장난 줄 안다.
정산 화면의 토스 송금 버튼(README 8번)이 여기 걸린다.

네이티브에서 가로채야 한다:

```swift
// WKNavigationDelegate
func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
             decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    if let url = navigationAction.request.url, url.scheme?.hasPrefix("http") == false {
        UIApplication.shared.open(url)   // 앱이 없으면 아무 일도 일어나지 않는다 (웹과 동일)
        return decisionHandler(.cancel)
    }
    decisionHandler(.allow)
}
```

`Info.plist` 에 `LSApplicationQueriesSchemes` 로 위 스킴 4개를 등록한다 (없으면
`canOpenURL` 이 항상 false 를 준다). **실기에서 버튼을 직접 눌러 확인한다** —
시뮬레이터에는 토스·카카오맵이 없어서 "앱이 없을 때" 와 구분되지 않는다.

### 3-5. 오프라인 화면

원격 URL 만 로드하는 래퍼는 **비행기 모드에서 빈 화면**이 된다.
심사자가 이걸 보면 2.1 로 거부된다. 네이티브 쪽에
`didFailProvisionalNavigation` 핸들러를 두고 **번들에 포함한 정적 HTML** 을 띄운다
(`src/app/offline/page.tsx` 와 같은 내용을 쓰면 된다).

### 3-6. 레이아웃 — 노치와 안전영역

`src/app/layout.tsx` 의 `viewport` 에 **`viewportFit: 'cover'` 가 없다.**
전체화면 네이티브 앱에서는 이게 없으면 상단·하단에 검은 띠가 생기거나 노치에 글자가 가린다.

```ts
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',   // iOS 네이티브 래퍼에 필요
  themeColor: [ /* 그대로 */ ],
};
```

→ **반영됨.** `globals.css` 에는 `padding-bottom: env(safe-area-inset-bottom)` 이 이미 있다(207행).
`viewport-fit=cover` 가 없으면 **그 값이 항상 0** 이라 코드가 있어도 동작하지 않는다.

함께 확인할 것:

- **고무줄 스크롤(bounce)**: 탭바가 같이 들리면 `contentInset: 'never'` + `overscroll-behavior: none`
- **입력칸 자동 확대** (→ **반영됨.** `INPUT_CLASS` 는 이미 16px 였고, 손으로 적은 15px·12px 입력칸 둘을 올렸다): 원래 메모 — `INPUT_CLASS` 가 15px 이다 — iOS 는 **16px 미만 입력칸을 탭하면 화면을 확대한다.**
  `maximumScale: 1` 로 막지 않기로 이미 정했으므로(layout.tsx 36~43행 주석) **입력칸 글자를 16px 로 올려 푼다**
- **뒤로 가기 제스처**: `allowsBackForwardNavigationGestures = true` — iOS 이용자는 화면 왼쪽을 밀어 뒤로 간다
- **상태바 색**: 다크모드에서 흰 글자가 되는지 (`UIStatusBarStyle`)

### 3-7. 세션 쿠키

30일 롤링 JWT 세션 쿠키(`httpOnly`)는 WKWebView 의 `WKWebsiteDataStore.default()` 에
남아 앱을 다시 켜도 유지된다. **단 비영구 데이터 스토어를 쓰면 매번 로그아웃된다** —
Capacitor 기본값은 영구 스토어다. 그래도 **앱을 강제 종료하고 다시 열어 로그인이 유지되는지 직접 확인한다.**

---

## 4. 빌드와 업로드

### 4-1. 서명

| 항목 | 내용 |
|---|---|
| Distribution Certificate | Apple Developer → Certificates. **개인키를 잃으면 재발급해야 한다** (플레이 업로드 키처럼 영구 손실은 아니다) |
| Provisioning Profile | App Store 배포용. Xcode 의 **Automatically manage signing** 으로 두는 편이 편하다 |
| 보관 | 인증서와 개인키는 **저장소에 두지 않는다.** 비밀번호 관리자 / CI 시크릿 |

> 플레이의 `android.keystore` 와 달리 **잃어버려도 앱 업데이트 자체가 막히지는 않는다**
> (애플 계정이 발급 주체라 재발급이 된다). 그래도 유출되면 남이 우리 이름으로 서명할 수 있다.

### 4-2. 아카이브와 업로드

```bash
# 맥에서
npx cap sync ios
open ios/App/App.xcworkspace
# Xcode: Product → Archive → Distribute App → App Store Connect → Upload
```

CI 로 할 거면 `xcodebuild -exportArchive` + `xcrun altool --upload-app`
(또는 fastlane `pilot`). **App Store Connect API 키**를 만들어 쓴다 — Apple ID 비밀번호를
CI 에 넣지 않는다.

업로드 후 처리에 10~30분 걸리고, 그동안 빌드는 "처리 중" 으로 보인다.

### 4-3. 버전 번호

| | 어디 | 규칙 |
|---|---|---|
| `CFBundleShortVersionString` | 표시용 | `1.0.0` — 플레이 `appVersion` 과 맞춘다 |
| `CFBundleVersion` | 빌드 번호 | **올릴 때마다 증가.** 같은 값은 업로드가 거부된다 (플레이 `versionCode` 와 같은 성격) |

### 4-4. TestFlight

| | 인원 | 심사 |
|---|---|---|
| 내부 테스트 | App Store Connect 사용자 100명 | 없음 — 업로드 직후 바로 |
| 외부 테스트 | 10,000명 | **베타 앱 심사**를 한 번 통과해야 한다 (본 심사보다 가볍다) |

**플레이의 "테스터 12명 × 14일" 같은 강제 요건은 없다.** 바로 프로덕션 심사에 낼 수 있다.
그래도 내부 테스트로 **실기에서 3-1 ~ 3-7 을 전부 확인한 뒤** 제출한다 —
시뮬레이터에서 확인할 수 없는 것이 많다 (딥링크 · 푸시 · 카카오톡 앱 전환).

---

## 5. App Store Connect 채울 것

제출 버튼이 열리려면 아래가 전부 채워져야 한다.

| 항목 | 이 앱의 답 | 문서 |
|---|---|---|
| 앱 이름 · 부제 · 키워드 · 설명 | 작성 완료 | [`appstore-listing.md`](./appstore-listing.md) |
| 스크린샷 (6.9" iPhone) | 찍어 뒀다 — `deploy/ios/screenshots/` 1320×2868 6장 (플레이용 1080×1920 은 규격 밖이라 재사용 불가) | [`appstore-listing.md`](./appstore-listing.md) |
| 스크린샷 (15.5cm/15.9cm iPhone · 선택) | `deploy/ios/screenshots-6.3/` 1206×2622 6장 — 6.9" 를 줄인 것 | [`appstore-listing.md`](./appstore-listing.md) |
| 카테고리 | 1차 **여행(Travel)** · 2차 **금융(Finance)** 또는 생산성 | |
| 개인정보처리방침 URL | `https://trip.d-hub.kr/privacy` | |
| **지원 URL** | `https://trip.d-hub.kr/support` (아래 5-1) | |
| 마케팅 URL | 선택. 넣지 않는다 | |
| 앱 개인정보 (Nutrition Label) | 데이터 유형별 신고 | [`appstore-privacy.md`](./appstore-privacy.md) |
| 추적(Tracking) · IDFA | **아니오** — 광고·분석 SDK 없음 | [`appstore-privacy.md`](./appstore-privacy.md) |
| 연령 등급 설문 | 4+ 예상. **"무제한 웹 접근" 은 아니오** | [`appstore-privacy.md`](./appstore-privacy.md) |
| 암호화 수출 규정 | HTTPS 만 — 면제 (`ITSAppUsesNonExemptEncryption = false`) | [`appstore-privacy.md`](./appstore-privacy.md) |
| 심사 정보 (데모 계정 · 메모) | 심사용 로그인 재사용 | [`appstore-review-notes.md`](./appstore-review-notes.md) |
| 콘텐츠 권한 | 제3자 콘텐츠 없음 (예보 출처 표기는 설명란에) | |
| 가격 · 출시 국가 | **무료** · 대한민국 (전 세계로 넓혀도 UI 가 한국어뿐이다) | |

### 5-0. 앱 레코드 만들기 — "새로운 앱" 대화상자

App Store Connect → **앱 → `+` → 새로운 앱**. 한 화면에 다섯 칸이 나온다.

| 칸 | 넣을 값 | 나중에 바꿀 수 있는가 |
|---|---|---|
| 플랫폼 | **iOS** | — |
| 이름 | `TripHub — 여행 계획과 정산` | ✅ (새 버전 심사) |
| 기본 언어 | **한국어** | ✅ |
| 번들 ID | 목록에서 **`kr.dhub.triphub`** 선택 | ❌ |
| **SKU** | **`kr.dhub.triphub`** | ❌ |
| 사용자 액세스 | **제한 없는 액세스** (기본값) | ✅ |

**번들 ID 가 목록에 없으면** 포털에서 App ID 를 아직 등록하지 않은 것이다
([`appstore-identifiers.md`](./appstore-identifiers.md) 1번).

**이름은 앱스토어 전체에서 유일해야 한다.** 이미 쓰는 앱이 있으면 그 자리에서 거부되는데,
그때는 플레이와 이름이 어긋나게 되므로 부제로 차이를 내지 말고 **이름 자체를 다시 정한다**
([`appstore-listing.md`](./appstore-listing.md) 2번).

#### SKU 는 무엇을 넣는가

**우리가 정하는 내부 식별자**다. 이용자에게 보이지 않고 앱 동작과도 무관하다 —
**매출·재무 보고서에서 이 앱을 가리키는 이름**으로 쓰인다.

| | |
|---|---|
| 넣을 값 | **`kr.dhub.triphub`** (번들 ID 와 같게) |
| 형식 | 영문·숫자·하이픈·마침표·밑줄. **영문 또는 숫자로 시작**해야 하고 공백은 안 된다 |
| 범위 | **우리 계정 안에서만** 유일하면 된다 (앱스토어 전체가 아니다) |
| 수정 | **등록 후 바꿀 수 없다** |

번들 ID 와 같은 값을 쓰는 이유: 한 앱에 식별자가 두 개 생기면 **보고서를 볼 때마다
어느 앱인지 맞춰 봐야 한다.** `kr.dhub.triphub` 는 플레이 패키지명과도 같은 문자열이라
세 곳(플레이·포털·App Store Connect)에서 같은 이름으로 읽힌다.

> **바꿀 수 없지만 겁낼 필요는 없다.** 번들 ID 와 달리 **내부용이라 틀려도 앱에 영향이 없다** —
> 보고서에서 읽기 불편한 정도다. `TRIPHUB-IOS-001` 처럼 사람이 읽기 쉬운 코드를 쓰는 곳도 많다.
>
> 다만 **지운 앱의 SKU 는 다시 쓸 수 없는 경우가 있다.** 연습으로 앱 레코드를 만들고 지운 뒤
> 같은 SKU 로 다시 만들려 하면 막힐 수 있으니, **처음부터 쓸 값을 넣는다.**

### 5-1. 지원 URL 이 없다

App Store Connect 는 **지원 URL(Support URL)을 필수로 받는다.** 연락 방법이 있는 페이지여야 한다.
`/privacy` 로 대신할 수는 있지만 플레이의 계정 삭제 URL 때와 같은 문제가 있다 —
지원 내용이 방침 문서 안에 묻혀 있다.

`/support` 페이지를 하나 만든다. 들어갈 것:

- 앱 이름 · 운영자 · 문의 이메일 (답변 소요 시간을 적는다)
- 자주 묻는 것 몇 개 (초대 링크 · 정산 계산 근거 · 계정 삭제)
- 개인정보처리방침 · 계정 삭제 페이지 링크

**로그인 없이 열려야 한다** — 앱을 지운 사람도 읽어야 하고, 스토어 등록정보에 노출된다.
`/delete-account` 와 같은 조건이다.

### 5-2. 기기 지원 범위

| | 권장 | 이유 |
|---|---|---|
| iPhone | ✅ | |
| iPad | **1.0 에서는 제외** | 지원하면 **13" iPad 스크린샷이 필수**가 되고, 큰 화면 레이아웃을 따로 봐야 한다. 플레이 태블릿 스크린샷 때처럼 저장이 막힌다 |
| 최소 iOS 버전 | iOS 16 이상 | 그 아래는 WKWebView 동작 차이가 커지고 이용자도 거의 없다 |

Xcode 의 **Targeted Device Families** 를 iPhone 으로 두면 아이패드에서는 iPhone 호환 모드로 돌아간다.
(아이패드 이용자가 쓸 수는 있지만 스토어에서 "iPad 용" 으로 안 보인다.)

---

## 6. 거부 위험 — 미리 답을 준비해 둘 것

| 지침 | 위험 | 대비 |
|---|---|---|
| **4.2 Minimum Functionality** | 웹사이트 래퍼로 판정 | 네이티브 기능 2~3개 (2번 참고) + 심사 메모에 "서버 기반 협업 서비스" 를 명시 |
| **4.8 Login Services** | 카카오 로그인 때문에 Sign in with Apple 요구 | 3-2. 자체 이메일 로그인이 있음을 메모에 적거나, 처음부터 넣는다 |
| **2.1 App Completeness** | 심사자 로그인 불가 · 빈 화면 · 눌러도 안 되는 알림 토글 | 데모 계정 + 데모 여행 ([`appstore-review-notes.md`](./appstore-review-notes.md)) · 오프라인 폴백(3-5) · 알림 토글 처리(3-1) |
| **3.1.1 In-App Purchase** | 송금 링크를 "앱 외부 결제" 로 오해 | 메모에 명시: **디지털 상품을 팔지 않는다.** 개인 간 송금 앱으로 **이동만** 하고 앱은 어떤 금액도 청구하지 않는다 |
| **5.1.1(v) 계정 삭제** | 인앱 삭제 경로 없으면 즉시 거부 | ✅ 이미 있다 (설정 → 계정 삭제). "행 삭제가 아닌" 이유 설명은 [`play-data-safety.md`](./play-data-safety.md) 의 내용을 영문으로 쓴다 |
| **5.1.2 데이터 최소화** | 계좌번호 저장 | 선택 항목이고, 송금할 사람에게만 보인다는 점을 개인정보 신고에 그대로 적는다 |
| **1.5 Developer Information** | 지원 URL 없음 | 5-1 |

> **심사 메모에 거짓을 적지 않는다.** 플레이 Data safety 와 같은 원칙이다 —
> 심사자는 앱을 직접 눌러 보고, 어긋나면 거부가 아니라 **계정 신뢰 문제**가 된다.

---

## 7. 체크리스트

### 코드

- [x] `viewportFit: 'cover'` 추가 (3-6)
- [x] 입력칸 글자 16px 로 올리기 — iOS 자동 확대 (3-6)
- [x] iOS 에서 알림 토글 숨기기 또는 APNs 구현 (3-1) — **숨김으로 결정** (UA 토큰 `TripHubApp/iOS`, `src/lib/native-app.ts`). 설정의 알림 두 섹션·온보딩 알림 단계·홈 화면 추가 안내를 앱에서 숨긴다. APNs 는 다음 버전
- [x] 커스텀 스킴 딥링크 네이티브 가로채기 (3-4) — **Capacitor 가 이미 한다** (http(s) 가 아닌 최상위 이동은 `UIApplication.open`). `canOpenURL` 을 쓰지 않으므로 `LSApplicationQueriesSchemes` 도 필요 없다. **실기 확인은 남았다**
- [x] `navigator.share` 폴백 — WKWebView 에서 네이티브 공유로 (3-2 표) — `@capacitor/share` 8.0.3, `src/lib/share.ts`
- [ ] 오프라인 폴백 화면을 번들에 포함 (3-5)
- [x] `/support` 페이지 (5-1)
- [ ] Sign in with Apple — 넣기로 하면 토큰 revoke 까지 (3-2)
- [ ] `Info.plist`: 위치·카메라·사진 권한 문구가 **없는지** 확인

### 계정과 자산

- [ ] Apple Developer Program 등록 ($99 · 개인/조직 결정)
- [ ] Bundle ID `kr.dhub.triphub` 등록 + Capabilities ([`appstore-identifiers.md`](./appstore-identifiers.md))
- [ ] **Team ID 적어 두기** (Membership · 10자) — 아래 두 항목에 필요하다
- [x] `/.well-known/apple-app-site-association` 라우트 — 초대 링크를 앱으로 열려면 (값은 NAS `.env` 의 `APPLE_TEAM_ID`)
- [ ] 맥 또는 CI 러너 확보
- [ ] Distribution 인증서 + 프로파일
- [ ] APNs 키 `.p8` (알림 구현 시) · Sign in with Apple 키 `.p8` (애플 로그인 시) — **재다운로드 불가**
- [ ] 앱 아이콘 1024×1024 (알파 없음, 둥근 모서리 없음) — `public/icon-512.png` 원본인 `scripts/gen-icons.mjs` 에서 1024 로 다시 뽑는다
- [x] 6.9" iPhone 스크린샷 (1290×2796 또는 1320×2868) — `deploy/ios/screenshots/` 6장 · 1320×2868
- [x] 15.5cm/15.9cm iPhone 칸 (선택) — `deploy/ios/screenshots-6.3/` 6장 · 1206×2622 (`scripts/resize-ios-screenshots.mjs`)

### 실기 확인 (시뮬레이터로는 안 되는 것)

- [ ] 카카오 로그인 왕복 (3-3)
- [ ] 토스 송금 버튼 → 토스 앱 전환 (3-4)
- [ ] 알림 (구현했다면)
- [ ] 앱 강제 종료 후 로그인 유지 (3-7)
- [ ] 비행기 모드 (3-5)
- [ ] 노치 기기에서 상·하단 레이아웃 (3-6)

### 제출

- [ ] App Store Connect 앱 레코드 생성
- [ ] 등록정보 · 스크린샷 · 개인정보 · 연령등급 · 심사정보 전부 채움
- [ ] 데모 계정이 실제로 로그인되고 **데모 여행이 보이는지** 확인
- [ ] TestFlight 내부 테스트로 실기 확인
- [ ] 심사 제출

---

## 8. 다음 버전을 올릴 때

**웹 내용이 바뀌면 서버 배포만 하면 된다** — 원격 URL 을 로드하는 래퍼이므로 플레이 TWA 와 같다.
새 바이너리가 필요한 경우는 네이티브 코드 · 아이콘 · 권한 · 플러그인이 바뀔 때뿐이다.

바이너리를 다시 올릴 때:

1. `CFBundleVersion` 증가 (4-3)
2. "이 버전의 새로운 기능" 작성 (4000자) — [`appstore-listing.md`](./appstore-listing.md)
3. **심사 정보의 데모 계정이 아직 유효한지 확인.** 심사용 로그인 비밀번호를 바꾸면
   여기도 같이 고쳐야 한다 — 안 고치면 다음 업데이트가 "로그인 불가" 로 거부된다
   (플레이와 같은 함정: [`../deploy/play/app-access.md`](../deploy/play/app-access.md))
4. 개발자 프로그램 **갱신($99)이 지나지 않았는지** — 끊기면 심사가 아니라 **앱이 스토어에서 내려간다**
