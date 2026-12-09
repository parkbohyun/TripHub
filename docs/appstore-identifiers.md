# 인증서 · 식별자 및 프로필 (Certificates, Identifiers & Profiles)

https://developer.apple.com/account/resources — **App ID 등록부터 서명까지** 포털에서 채울 값.

화면에 보이는 칸 이름 그대로 적었다. 순서대로 따라가면 된다.

> **고르는 원칙 하나**: **쓰지 않는 것은 켜지 않는다.**
> Capabilities 를 켜면 엔타이틀먼트가 생기고, 엔타이틀먼트는 심사자가 "왜 있는지" 를 묻는 근거가 된다.
> 위치·건강·결제처럼 **개인정보 신고와 어긋나는 항목**을 켜 두면 거부로 이어진다
> ([`appstore-privacy.md`](./appstore-privacy.md)).

관련: [`appstore-release.md`](./appstore-release.md) · [`appstore-build-windows.md`](./appstore-build-windows.md) ·
[`appstore-privacy.md`](./appstore-privacy.md) · [`appstore-listing.md`](./appstore-listing.md) ·
[`appstore-review-notes.md`](./appstore-review-notes.md)

---

## 0. 만들 것 (전체 그림)

| # | 무엇 | 어디 | 맥 필요 | 비고 |
|---|---|---|---|---|
| 1 | **App ID** (식별자) | Identifiers | ❌ | 이 문서 1~3번. 지금 할 것 |
| 2 | Distribution 인증서 | Certificates | ✅ | CSR 을 **키체인 접근**에서 만든다 |
| 3 | Provisioning Profile | Profiles | ❌ | Xcode 자동 관리를 쓰면 손댈 일이 없다 |
| 4 | APNs 인증 키 (`.p8`) | Keys | ❌ | 알림을 구현할 때만 |
| 5 | Sign in with Apple 키 (`.p8`) | Keys | ❌ | 애플 로그인을 넣을 때만 — **계정 삭제에 필요하다** (5-2) |
| 6 | App Store Connect API 키 | App Store Connect → 사용자 및 액세스 | ❌ | CI 업로드용 |

**지금 필요한 건 1번뿐이다.** 2~6번은 빌드·업로드 단계에서 만든다.

---

## 1. Identifiers → App IDs 등록

**Identifiers** → `+` → **App IDs** → 유형은 **App** (App Clip 아님).

### Description

| | |
|---|---|
| 넣을 값 | **`TripHub`** |

이 칸은 **포털 목록에서 식별자를 알아보기 위한 내부 이름**이다. 스토어나 앱 어디에도 안 보인다.

> **특수문자와 한글을 넣지 않는다.** 이 칸은 영문·숫자·공백만 받는다 —
> `@ & * ' " - . ,` 같은 문자가 들어가면 저장이 거부된다.
> 스토어 이름인 `TripHub — 여행 계획과 정산` 을 그대로 붙여넣으면 **em dash 와 한글 때문에 막힌다.**

Description 은 **나중에 고칠 수 있다.** 아래 Bundle ID 와 달리 되돌릴 수 없는 값이 아니다.

### Bundle ID

**`Explicit`** 을 고르고 (Wildcard 아님):

| | |
|---|---|
| 넣을 값 | **`kr.dhub.triphub`** |

플레이 패키지명과 같은 값이다 (`deploy/twa/twa-manifest.json` · NAS `.env` 의 `TWA_PACKAGE_NAME`).

**왜 Explicit 인가**: Wildcard(`kr.dhub.*`)로는 **Push Notifications 와 Sign in with Apple 을
켤 수 없다.** 여러 앱을 하나의 ID 로 묶는 용도이고, 이 앱에는 쓸 이유가 없다.

> **Bundle ID 는 등록 후 수정 칸이 없고, App Store Connect 에 한 번 쓰면 영원히 묶인다.**
> 지우고 같은 문자열을 다시 쓸 수도 없다. 플레이 패키지명과 같은 성격이다 —
> **저장 버튼을 누르기 전에 오타를 확인한다.**
>
> 허용 문자는 **영문·숫자·하이픈·마침표**뿐이다. 밑줄(`_`)은 안 되고, 대소문자는 구분하지 않는다.

---

## 2. Capabilities 탭

여기가 실제로 고민할 자리다. **아래 표가 이 앱의 답이다.**

### 켜는 것

| Capability | 켜는가 | 이유 | 전제 |
|---|---|---|---|
| **Push Notifications** | ✅ **지금 켠다** | iOS 에서 알림을 쓰려면 APNs 가 유일한 경로다. 웹 푸시는 WKWebView 에서 동작하지 않는다 ([`appstore-release.md`](./appstore-release.md) 3-1) | APNs 키(`.p8`) — 4번 |
| **Associated Domains** | ✅ **켠다** | 초대 링크(`https://trip.d-hub.kr/i/<token>`)가 **사파리가 아니라 앱으로** 열리게 한다. 카톡으로 받은 링크를 누르는 것이 이 앱의 주 진입 경로다 | 서버에 `apple-app-site-association` — 아래 2-1 |
| **Sign in with Apple** | ⬜ **넣기로 정했으면** | 4.8 위험 제거 + 4.2 의 네이티브 기능 근거 ([`appstore-release.md`](./appstore-release.md) 3-2) | 서버 구현 + 삭제 시 revoke |

**Push Notifications 를 지금 켜는 이유**: 켜도 **앱 동작과 심사에 영향이 없다.**
엔타이틀먼트는 Xcode 타깃에 Capability 를 추가할 때 비로소 바이너리에 들어간다 —
App ID 쪽만 켜 둔 상태는 아무 효과가 없다. 반면 **나중에 켜면 프로파일을 전부 재발급**해야 한다.
공짜인 쪽을 미리 해 둔다.

> 반대로 **Xcode 타깃에는 구현하기 전까지 추가하지 않는다.** 바이너리에 `aps-environment`
> 엔타이틀먼트가 있는데 알림을 한 번도 요청하지 않으면, 심사자가 "왜 있는지" 를 물을 수 있다.

### 끄는 것 — 특히 이 다섯 개

| Capability | 왜 켜면 안 되는가 |
|---|---|
| **Maps** | MapKit 용이다. 이 앱의 지도는 **카카오맵 JS SDK** 이고 애플 지도를 쓰지 않는다 |
| **HealthKit** · **Apple Pay** · **Wallet** | 개인정보 신고에 "건강·결제 정보 수집 없음" 으로 적었다. 켜면 그 신고와 어긋난다 |
| **iCloud** | 데이터는 우리 서버 PostgreSQL 에 있다. 켜면 컨테이너를 만들어야 하고 쓰지도 않는다 |
| **Siri** · **Communication Notifications** | 음성 인텐트·메시징 앱 기능이 없다 |
| **Network Extensions** · **Personal VPN** · **Hotspot** | 해당 없음. 켜면 심사에서 반드시 묻는다 |

**위 표에 없는 항목은 전부 끈 채로 둔다** — 포털의 Capability 목록은 iOS 버전마다 늘어나므로
"본 적 없는 항목이 있다" 는 켜야 할 이유가 아니다.

| 나중에 필요할 수 있는 것 | 언제 |
|---|---|
| **App Groups** | 홈 화면 위젯을 만들 때 (앱과 위젯이 데이터를 공유해야 한다) |
| **Data Protection** | 기본값(Complete Protection)으로 둔다. 손대지 않는다 |
| **Time Sensitive Notifications** | 알림을 "시간 민감" 으로 올려 집중 모드를 뚫을 때. 1.0 에는 불필요 |

### 2-1. Associated Domains 는 서버 작업이 따라온다

플레이의 `assetlinks.json` 과 **똑같은 구조의 일**이다. 이미 해 본 작업이라 어렵지 않다.

| | 안드로이드 (완료) | iOS |
|---|---|---|
| 파일 | `/.well-known/assetlinks.json` | **`/.well-known/apple-app-site-association`** |
| 넣는 값 | 서명 지문 SHA-256 | **`<TeamID>.kr.dhub.triphub`** |
| 포털 설정 | — | Capabilities → Associated Domains |
| 앱 설정 | `twa-manifest.json` | `Info.plist` 의 `applinks:trip.d-hub.kr` |

```json
{
  "applinks": {
    "details": [
      {
        "appIDs": ["ABCDE12345.kr.dhub.triphub"],
        "components": [{ "/": "/i/*" }, { "/": "/t/*" }]
      }
    ]
  }
}
```

- **확장자가 없는 파일**이고 `application/json` 으로 응답해야 한다 (`.json` 을 붙이지 않는다).
- `paths` 를 초대 링크(`/i/*`)와 여행 화면(`/t/*`)으로 **좁힌다.** `*` 로 열면 `/privacy` ·
  `/delete-account` · `/support` 까지 앱으로 열려, 앱을 안 깐 사람에게 보여줄 페이지가 앱으로 끌려간다.
- `<TeamID>` 는 포털 오른쪽 위 **Membership** 에서 확인한다 (10자 영숫자). TripHub 계정은 **`55XZ2BF4K4`**.
  **구현됨**: `src/app/.well-known/apple-app-site-association/route.ts` 가 NAS `.env` 의
  `APPLE_TEAM_ID` 로 이 JSON 을 만든다 (없으면 404). 형식은 iOS 13+ 의 `appIDs`·`components` 다.
- **애플이 이 파일을 CDN 으로 캐시한다.** 고쳐도 즉시 반영되지 않는다 —
  개발 중에는 `Info.plist` 에 `applinks:trip.d-hub.kr?mode=developer` 를 쓴다.

> `assetlinks.json` 때 **형식이 틀리면 라우트가 조용히 404 를 줬다**(`scripts/set-twa-fingerprint.mjs`
> 를 만든 이유). 여기서도 같은 함정이 있고 증상이 더 나쁘다 — **링크가 그냥 사파리에서 열려서**
> 설정이 틀렸는지 원래 그런지 구분이 안 된다. 기기에서 직접 눌러 확인한다.

---

## 3. App Services 탭

Capabilities 와 달리 **엔타이틀먼트가 아니라 "애플이 제공하는 서비스"** 를 켜는 탭이다.
일부 항목이 **기본으로 켜져 있을 수 있다.**

| App Service | 이 앱 |
|---|---|
| **In-App Purchase** | **쓰지 않는다** — 앱 내 구매가 없다 ([`appstore-listing.md`](./appstore-listing.md) 4번) |
| **Game Center** | **쓰지 않는다** — 게임이 아니다 |
| 그 외 목록에 보이는 항목 | 전부 끈 채로 둔다 |

> **기본으로 켜져 있어도 앱 동작에는 영향이 없다** (구현하지 않으면 아무 일도 일어나지 않는다).
> 끌 수 있으면 끄고, 회색으로 막혀 있으면 **그대로 둬도 된다** — 억지로 풀려고 시간을 쓰지 않는다.
> 심사에서 문제가 되는 것은 **엔타이틀먼트가 바이너리에 들어가는 Capabilities** 쪽이다.
>
> 포털 버전에 따라 두 탭의 항목 구성이 바뀐다. 기준은 하나다 — **구현하지 않은 것은 켜지 않는다.**

---

## 4. Capability Requests

사이드바의 별도 메뉴다. **애플의 심사·승인이 필요한 특수 엔타이틀먼트**를 신청하는 곳이다.

| | |
|---|---|
| 이 앱이 신청할 것 | **없다** |

여기 있는 것들은 전부 TripHub 과 무관하다 — 참고로 적어 둔다.

| 항목 | 누가 쓰는가 |
|---|---|
| Critical Alerts | 집중 모드·무음을 뚫는 알림. 의료·안전 앱 |
| Increased Memory Limit · Extended Virtual Addressing | 대용량 메모리를 쓰는 사진·영상·3D 앱 |
| Family Controls | 스크린타임 제어 앱 |
| CarPlay · Default Calling/Messaging App | 차량·통신 앱 |
| Managed App Installation · Multicast Networking · Local Push Connectivity | 기업 관리·사내망 앱 |
| NFC with Secure Element (HCE) | 결제·교통카드 |
| Push to Talk | 무전기형 음성 앱 |

> **신청하지 않는다.** 승인에 수 주가 걸리고, 사유를 소명해야 하며, 쓰지 않을 엔타이틀먼트가
> 바이너리에 남으면 심사에서 되묻는다. **정산 알림은 일반 푸시(2번)로 충분하다** —
> Critical Alerts 는 "놓치면 위험한" 알림에만 승인된다.

---

## 5. 인증서 · 키 (빌드 단계에서)

### 5-1. Certificates — Distribution 인증서

**맥이 필요하다.** 키체인 접근에서 CSR(인증서 서명 요청)을 만들어 올리는 구조다.
윈도우만 있을 때 어떻게 할지는 [`appstore-build-windows.md`](./appstore-build-windows.md) 3번 참고
(`.p12` 를 만들어 CI 시크릿에 넣는 흐름이고, CSR 한 번은 맥이 필요하다).

```
키체인 접근 → 인증서 지원 → 인증 기관에 인증서 요청…
  사용자 이메일: Apple ID 메일 · 일반 이름: TripHub Distribution
  요청 항목: 디스크에 저장 → CertificateSigningRequest.certSigningRequest
```

포털: **Certificates** → `+` → **Apple Distribution** → CSR 업로드 → `.cer` 내려받아 더블클릭.

| | |
|---|---|
| 종류 | **Apple Distribution** (App Store 업로드용). 기기 테스트까지 하려면 **Apple Development** 도 하나 |
| 개수 제한 | Distribution 은 **계정당 2개**. 꽉 차면 안 쓰는 것을 폐기해야 한다 — **다른 앱이 쓰는 것을 폐기하지 않는다** |
| 보관 | 키체인에서 **`.p12` 로 내보내 비밀번호 관리자에.** 저장소에 넣지 않는다 |
| 잃어버리면 | 폐기하고 재발급하면 된다 — **플레이 업로드 키와 달리 영구 손실이 아니다** |

> Xcode 의 **Automatically manage signing** 을 쓰면 인증서·프로파일을 Xcode 가 만든다.
> 처음 한 번은 그쪽이 훨씬 빠르다. CI 로 넘어갈 때 `.p12` 를 시크릿에 넣는다.

### 5-2. Keys — `.p8` 인증 키

| 키 | 언제 필요 | 쓰는 곳 |
|---|---|---|
| **APNs Auth Key** | 알림을 구현할 때 | 서버가 APNs 에 보낼 때. **개발·운영 공용이고 계정의 모든 앱에 쓴다** |
| **Sign in with Apple Key** | 애플 로그인을 넣을 때 | **`client_secret` JWT 서명** — 토큰 교환과 **`/auth/revoke`** |

> **`.p8` 은 딱 한 번만 내려받을 수 있다.** 다시 받는 버튼이 없고, 잃으면 폐기하고 새로 만들어야 한다.
> **Key ID** 와 **Team ID** 를 파일과 함께 적어 둔다 — 서버에서 둘 다 필요하다.
> 비밀번호 관리자에 넣고, NAS `.env` 에는 내용을 넣는다. **저장소에 넣지 않는다.**

**애플 로그인 키를 빠뜨리기 쉽다.** 네이티브 로그인 자체는 애플 공개키로 ID 토큰을 검증하면
되므로 키 없이 동작한다. 그런데 **계정 삭제 시 토큰 revoke 가 애플의 요구사항**이고
(`DELETE /api/me` 에 추가해야 한다 — [`appstore-privacy.md`](./appstore-privacy.md) 6번),
그 호출에는 **이 키로 서명한 `client_secret` 이 필요하다.** 로그인만 만들고 넘어가면
심사에서 5.1.1(v) 로 걸린다.

> **Services ID 는 만들지 않는다.** 웹·안드로이드에서 애플 로그인을 쓸 때 필요한 식별자다.
> iOS 네이티브 플로(`ASAuthorizationController`)는 **App ID 하나로 동작한다.**
> 나중에 웹에서도 애플 로그인을 받으려면 그때 Identifiers → **Services IDs** 를 추가한다.

### 5-3. Profiles

| | |
|---|---|
| 종류 | **App Store Connect** 배포용 프로파일 |
| 자동 | Xcode 자동 관리에 맡기는 편을 권한다 |
| **주의** | **Capabilities 를 바꾸면 프로파일이 무효가 된다.** 재발급 후 다시 빌드해야 한다 — 그래서 Push 를 미리 켜 두는 것이다 (2번) |

### 5-4. Devices

실기에서 **개발 빌드**를 돌릴 때만 UDID 를 등록한다. 계정당 기기 종류별 100대이고,
**1년에 한 번(갱신 시점)만 목록을 비울 수 있다** — 아무 기기나 등록하지 않는다.

**TestFlight 와 App Store 빌드는 기기 등록이 필요 없다.** 실기 확인
([`appstore-release.md`](./appstore-release.md) 7번 체크리스트)은 TestFlight 내부 테스트로 하면
기기 등록 없이 된다 — 그쪽이 간단하다.

---

## 6. 지금 화면에서 할 일 (요약)

```
Identifiers → + → App IDs → App

  Description   TripHub
  Bundle ID     Explicit   kr.dhub.triphub

  Capabilities  ☑ Push Notifications
                ☑ Associated Domains
                ☐ Sign in with Apple   ← 넣기로 정했으면 체크
                그 외 전부 해제

  App Services  전부 해제 (회색이면 그대로)

  Capability Requests  신청하지 않음

→ Continue → Register
```

누른 다음 할 일:

- [ ] **Team ID 를 적어 둔다** (Membership 화면 · 10자) — `apple-app-site-association` 과 APNs 에 필요하다
- [ ] 서버에 `/.well-known/apple-app-site-association` 라우트 추가 (2-1)
- [ ] 알림을 구현할 때 → **Keys** 에서 APNs 키 (5-2)
- [ ] 애플 로그인을 구현할 때 → **Keys** 에서 Sign in with Apple 키 + revoke 경로 (5-2)
- [ ] App Store Connect 에서 **앱 레코드 생성** — 이때 위 Bundle ID 를 고른다
