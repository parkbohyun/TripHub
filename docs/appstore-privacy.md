# 애플 앱 개인정보 (App Privacy) 신고 내용

App Store Connect → **앱 개인정보(App Privacy)** 에 그대로 옮겨 넣기 위한 표다.
플레이의 [`play-data-safety.md`](./play-data-safety.md) 와 **같은 사실을 애플의 분류로 다시 적은 것**이다.

관련: [`appstore-release.md`](./appstore-release.md) · [`appstore-identifiers.md`](./appstore-identifiers.md) ·
[`appstore-listing.md`](./appstore-listing.md) · [`appstore-review-notes.md`](./appstore-review-notes.md)

> **이 문서는 코드에서 확인한 사실만 담는다.** 애플도 허위 신고를 **앱 삭제·계정 정지**로 다룬다.
> 기능이 바뀌면 이 문서 · `play-data-safety.md` · `/privacy` 페이지를 **함께** 고쳐야 한다.
>
> 근거: `src/db/schema.ts` · `src/server/kakao.ts` · `src/server/repo/payout.ts` ·
> `src/server/weather.ts` · `src/server/directions.ts` · `src/server/push.ts` · `src/server/mail.ts`

---

## ⚠ 먼저 — 플레이 신고가 현재 코드와 어긋나 있다

[`play-data-safety.md`](./play-data-safety.md) 80행: *"이메일·전화번호·주소·생년월일·성별은 **수집하지 않는다**"*.

그 문서를 쓴 뒤에 **이메일·비밀번호 로그인이 들어왔다** (마이그레이션 `0013`~`0015`,
`users.email` · `users.email_verified_at` · `users.password_hash`). 지금은 **이메일을 수집하고,
가입 확인 메일을 Postmark 로 보낸다.**

→ **애플 신고를 하기 전에 플레이 Data safety 에 "이메일 주소" 를 추가한다.**
두 스토어에 다른 사실을 신고하면, 한쪽에서 지적받을 때 다른 쪽도 같이 들여다보게 된다.

| 고쳐야 할 곳 | 내용 |
|---|---|
| Play Console → 데이터 보안 | **개인 정보 → 이메일 주소** 추가 (수집 ✅ · 선택 · 앱 기능 + 계정 관리) |
| Play Console → 데이터 보안 → 계정 생성 방법 | **OAuth** 에 **"사용자 이름 및 비밀번호"** 를 **추가 체크** — 이용자가 실제로 그 경로로 가입할 수 있게 되었다 |
| [`play-data-safety.md`](./play-data-safety.md) | 위 두 줄과 80행 문장 수정 |

---

## 1. 1페이지 — 전역 질문

| 질문 | 답 | 근거 |
|---|---|---|
| 이 앱에서 데이터를 수집하는가 | **예** | 계정·여행·지출을 서버 DB 에 저장 |
| 데이터를 **추적(Tracking)** 에 사용하는가 | **아니오** | 광고 SDK·분석 SDK 가 없다. 데이터 브로커에 넘기지 않는다 |
| IDFA (광고 식별자) 사용 | **아니오** | `AppTrackingTransparency` 프레임워크를 넣지 않는다 |

> **"추적" 의 애플 정의는 좁다**: 다른 회사의 앱·웹사이트에서 모은 데이터와 **연결**하거나,
> 데이터 브로커에 **공유**하는 것. 카카오 로그인·카카오맵 호출은 **기능 수행**이고 추적이 아니다.
> (플레이에서 "공유: 아니오" 로 판단한 것과 같은 근거다.)
>
> **ATT 권한 요청 팝업을 넣지 않는다.** 넣으면 추적을 하는 앱으로 신고해야 하고,
> 하지도 않는 추적에 대해 이용자에게 물어보는 꼴이 된다.

---

## 2. 신고할 데이터 유형

각 유형마다 애플은 세 가지를 묻는다 — **① 사용 목적 ② 사용자 신원에 연결되는가 ③ 추적에 쓰는가.**
아래는 전부 **② 연결됨(Linked to You) · ③ 추적 아니오** 다. 계정에 묶여 저장되기 때문이다.

### 연락처 정보 (Contact Info)

| 애플 유형 | 수집 | 목적 | 비고 |
|---|---|---|---|
| **이름 (Name)** | ✅ | 앱 기능 | 카카오 닉네임 · Apple 로그인 시 이름(첫 로그인 1회) · 가입 시 입력 · 여행 내 표시명 |
| **이메일 주소 (Email Address)** | ✅ | 앱 기능 | **이메일 가입 경로에서만.** 가입 확인 메일 1통 (Postmark · 열람·클릭 추적 끔) |
| 전화번호 · 주소 · 기타 연락처 | ❌ | | 카카오에 요청하지 않고 입력받지도 않는다 |

> 카카오 로그인만 쓴 이용자는 **이메일이 비어 있다** (`users.email` = NULL).
> **Apple 로그인은 이메일을 요청하지 않는다** (`AppleAuthPlugin.swift` 의 `requestedScopes = [.fullName]`) — 이메일 행이 늘지 않는다.
> 애플 신고에서는 "일부 이용자에게만 수집" 을 구분하지 않으므로 **수집한다고 신고한다.**

### 금융 정보 (Financial Info)

| 애플 유형 | 수집 | 목적 | 비고 |
|---|---|---|---|
| **기타 금융 정보 (Other Financial Info)** | ✅ | 앱 기능 | 이용자가 직접 등록한 **은행명 + 계좌번호** (`users.bank_name` · `users.account_no`) |
| 결제 정보 (Payment Info) | ❌ | | 앱이 결제를 처리하지 않는다. 카드 정보를 다루지 않는다 |
| 신용 정보 (Credit Info) | ❌ | | |

계좌번호는 **선택**이다(등록하지 않아도 정산은 동작). 같은 여행에서 **그 사람에게 송금할 멤버에게만**
내려간다 (`repo/payout.ts` 의 `payoutAccountsFor`). 모임통장 계좌는 **그 여행 멤버 전원**에게 보인다 —
공동 계좌이고 회비를 내려면 알아야 하기 때문이다.

> 지출 금액·정산 금액은 **구매(Purchases)가 아니다.** 결제 수단이나 거래 내역이 아니라
> 이용자가 직접 입력한 여행 경비 기록이므로 **사용자 콘텐츠**로 신고한다.

### 사용자 콘텐츠 (User Content)

| 애플 유형 | 수집 | 목적 | 비고 |
|---|---|---|---|
| **기타 사용자 콘텐츠 (Other User Content)** | ✅ | 앱 기능 | 여행 · 일정 · 지출 · 분담 · 정산 · 준비물 · 예약 · 메모 · 회비 · 변경 이력(`audit_log`) |
| 사진 또는 비디오 | ❌ | | **업로드 경로가 없다.** `expenses.receipt_path` 컬럼은 있으나 쓰는 코드가 없어 항상 비어 있다 |
| 오디오 · 게임플레이 · 고객지원 | ❌ | | |

`audit_log`(누가 언제 무엇을 바꿨는지)를 **사용량 데이터가 아니라 사용자 콘텐츠로** 신고한다 —
앱 사용 행태 분석이 아니라 **정산 분쟁의 근거**로 이용자에게 보여주기 위한 기록이기 때문이다.

### 식별자 (Identifiers)

| 애플 유형 | 수집 | 목적 | 비고 |
|---|---|---|---|
| **사용자 ID (User ID)** | ✅ | 앱 기능 | 카카오 회원번호(`users.kakao_id`) · Apple 사용자 식별자(`users.apple_sub`, 0020) · 내부 UUID(`users.id`) |
| **기기 ID (Device ID)** | ✅ (알림 구현 시) | 앱 기능 | 푸시 구독 정보. 웹 푸시는 엔드포인트 + 키 + `User-Agent`, APNs 를 붙이면 기기 토큰 (`push_subscriptions`) |

> **기기 ID 는 알림을 켠 이용자에게만** 생긴다. iOS 1.0 에서 알림을 넣지 않기로 하면
> ([`appstore-release.md`](./appstore-release.md) 3-1) 이 행을 **신고하지 않는다** —
> 다음 버전에 APNs 를 붙일 때 추가한다. **광고 식별자(IDFA)는 어느 경우에도 수집하지 않는다.**

### 위치 (Location)

| 애플 유형 | 수집 | 목적 | 비고 |
|---|---|---|---|
| **대략적 위치 (Coarse Location)** | ✅ | 앱 기능 | **기기 GPS 가 아니다.** 이용자가 검색해 고른 장소(`itinerary_items.lat/lng`)와 여행 목적지 지오코딩 결과(`trips.lat/lng`) |
| 정확한 위치 (Precise Location) | ❌ | | **위치 권한을 요청하지 않는다.** `Info.plist` 에 위치 권한 문구를 넣지 않는다 |

> **이 칸은 판단이 갈린다.** 애플의 정의는 *"이용자 또는 기기의 위치를 나타내는 정보"* 이고,
> 여기 저장되는 좌표는 **가려는 장소**지 이용자가 있는 곳이 아니다 — 안 적을 근거도 있다.
> 그래도 **적는 쪽을 고른다**: ⑴ 여행 일정은 이용자가 어디에 있을지를 사실상 말해 주고,
> ⑵ 플레이에 이미 "대략적 위치" 로 신고했다. **두 스토어에 다르게 적는 쪽이 더 나쁘다.**
>
> 심사에서 되묻는다면: *"The app never requests location permission. Stored coordinates come
> only from places the user searched for and picked, and from geocoding the trip destination name."*

### 기타 데이터 (Other Data Types)

| 애플 유형 | 수집 | 목적 | 비고 |
|---|---|---|---|
| **기타 데이터 (Other Data Types)** | ✅ | 앱 기능 | **비밀번호 재설정 요청 IP** (`password_resets.requested_ip`) — 재설정을 요청한 경우에만 |

애플 분류에 "IP 주소" 항목이 따로 없다. 추적·분석이 아니라 *"내 계정에 재설정 메일이 왔다"* 는
신고를 확인하기 위한 기록이므로 **기타 데이터 · 앱 기능**으로 신고하고, 설명란에 용도를 적는다.
(`/privacy` 266행에 같은 설명이 있다.)

### 신고하지 않는 것

| 애플 유형 | 왜 |
|---|---|
| 검색 기록 (Search History) | **저장하지 않는다.** 장소 검색어는 카카오 API 로 전달하고 버린다 — DB 에 검색어 테이블이 없다 |
| 열람 기록 (Browsing History) | 수집하지 않는다 |
| 사용량 데이터 (Usage/Product Interaction) | **분석 SDK 가 없다.** 화면 조회·탭 로그를 남기지 않는다 |
| 진단 (Diagnostics) | 크래시 리포터를 넣지 않는다. 넣으면 **여기를 고쳐야 한다** |
| 구매 (Purchases) | 앱이 결제를 처리하지 않는다 |
| 민감 정보 · 건강 · 연락처 목록 · 주변기기 | 해당 없음 |

> **크래시 리포터(Firebase Crashlytics · Sentry 등)를 넣는 순간 신고가 늘어난다** —
> 진단 데이터 + 기기 ID + 제3자 SDK 개인정보 매니페스트까지. iOS 1.0 에는 넣지 않는 편을 권한다.

---

## 3. 암호화 수출 규정 (Export Compliance)

| 질문 | 답 |
|---|---|
| 앱이 암호화를 사용하는가 | 형식상 **예** (HTTPS · `scrypt` 비밀번호 해시 · JWT 서명) |
| **면제(exempt) 암호화만 쓰는가** | **예** — 표준 HTTPS/TLS 와 인증용 해시뿐이다. 자체 암호 알고리즘이 없다 |

`Info.plist` 에 아래를 넣으면 업로드할 때마다 묻지 않는다.

```xml
<key>ITSAppUsesNonExemptEncryption</key>
<false/>
```

> **키를 빼먹으면** 빌드를 올릴 때마다 App Store Connect 가 수출 규정 질문을 띄우고,
> 답하지 않으면 **제출 버튼이 열리지 않는다.**

---

## 4. 연령 등급 (Age Rating) 설문

| 질문 | 답 |
|---|---|
| 폭력 · 성적 콘텐츠 · 욕설 · 공포 · 약물 · 주류/담배 묘사 | 전부 **없음** |
| 도박 (실제 돈 · 시뮬레이션) | **없음** — 앱이 돈을 다루지만 결제·베팅이 아니다 |
| 사용자 생성 콘텐츠 (User Generated Content) | **예** — 여행 멤버끼리 메모·항목명을 쓴다. 공개 게시판이 아니라 **초대받은 멤버만** 보는 비공개 공간임을 함께 적는다 |
| 메시지 · 채팅 기능 | **없음** — 채팅 기능이 없다 |
| **무제한 웹 접근 (Unrestricted Web Access)** | **아니오** |
| 개인정보 수집 | 위 2번대로 |
| 예상 등급 | **4+** |

> **"무제한 웹 접근" 을 "예" 로 답하지 않는다.** 웹뷰 래퍼라서 반사적으로 체크하기 쉬운데,
> "예" 로 답하면 등급이 **18+** 로 올라간다. 이 앱의 웹뷰는 **`trip.d-hub.kr` 한 오리진만**
> 열고(앱 바운드 도메인), 임의 주소를 입력하는 주소창이 없다 — 브라우저가 아니다.
> 외부로 나가는 링크는 전부 **시스템 브라우저·외부 앱**으로 넘긴다.

위 UGC 항목 때문에 **신고 기능이 필요한지**를 심사자가 물을 수 있다.
답: 콘텐츠는 **초대 링크로 들어온 멤버끼리만** 보이고 공개 노출 경로가 없으며,
총무가 **멤버를 내보낼 수 있다**(README 권한 모델). 공개 UGC 앱의 신고·차단 요건에 해당하지 않는다.

---

## 5. 개인정보 매니페스트 (`PrivacyInfo.xcprivacy`)

**네이티브 바이너리에 들어가는 파일**이다. App Store Connect 의 입력과 **별개**이고,
없으면 업로드 자체가 경고/거부된다(필수 사유 API 를 쓰는 경우).

`ios/App/App/PrivacyInfo.xcprivacy` 를 만든다. 아래는 **알림 없는 1.0** 기준 초안이다.

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>NSPrivacyTracking</key>
  <false/>
  <key>NSPrivacyTrackingDomains</key>
  <array/>

  <key>NSPrivacyAccessedAPITypes</key>
  <array>
    <!-- WKWebView·Capacitor 가 설정을 UserDefaults 에 둔다 -->
    <dict>
      <key>NSPrivacyAccessedAPIType</key>
      <string>NSPrivacyAccessedAPICategoryUserDefaults</string>
      <key>NSPrivacyAccessedAPITypeReasons</key>
      <array><string>CA92.1</string></array>
    </dict>
  </array>

  <key>NSPrivacyCollectedDataTypes</key>
  <array>
    <dict>
      <key>NSPrivacyCollectedDataType</key>
      <string>NSPrivacyCollectedDataTypeName</string>
      <key>NSPrivacyCollectedDataTypeLinked</key><true/>
      <key>NSPrivacyCollectedDataTypeTracking</key><false/>
      <key>NSPrivacyCollectedDataTypePurposes</key>
      <array><string>NSPrivacyCollectedDataTypePurposeAppFunctionality</string></array>
    </dict>
    <dict>
      <key>NSPrivacyCollectedDataType</key>
      <string>NSPrivacyCollectedDataTypeEmailAddress</string>
      <key>NSPrivacyCollectedDataTypeLinked</key><true/>
      <key>NSPrivacyCollectedDataTypeTracking</key><false/>
      <key>NSPrivacyCollectedDataTypePurposes</key>
      <array><string>NSPrivacyCollectedDataTypePurposeAppFunctionality</string></array>
    </dict>
    <dict>
      <key>NSPrivacyCollectedDataType</key>
      <string>NSPrivacyCollectedDataTypeOtherFinancialInfo</string>
      <key>NSPrivacyCollectedDataTypeLinked</key><true/>
      <key>NSPrivacyCollectedDataTypeTracking</key><false/>
      <key>NSPrivacyCollectedDataTypePurposes</key>
      <array><string>NSPrivacyCollectedDataTypePurposeAppFunctionality</string></array>
    </dict>
    <dict>
      <key>NSPrivacyCollectedDataType</key>
      <string>NSPrivacyCollectedDataTypeOtherUserContent</string>
      <key>NSPrivacyCollectedDataTypeLinked</key><true/>
      <key>NSPrivacyCollectedDataTypeTracking</key><false/>
      <key>NSPrivacyCollectedDataTypePurposes</key>
      <array><string>NSPrivacyCollectedDataTypePurposeAppFunctionality</string></array>
    </dict>
    <dict>
      <key>NSPrivacyCollectedDataType</key>
      <string>NSPrivacyCollectedDataTypeUserID</string>
      <key>NSPrivacyCollectedDataTypeLinked</key><true/>
      <key>NSPrivacyCollectedDataTypeTracking</key><false/>
      <key>NSPrivacyCollectedDataTypePurposes</key>
      <array><string>NSPrivacyCollectedDataTypePurposeAppFunctionality</string></array>
    </dict>
    <dict>
      <key>NSPrivacyCollectedDataType</key>
      <string>NSPrivacyCollectedDataTypeCoarseLocation</string>
      <key>NSPrivacyCollectedDataTypeLinked</key><true/>
      <key>NSPrivacyCollectedDataTypeTracking</key><false/>
      <key>NSPrivacyCollectedDataTypePurposes</key>
      <array><string>NSPrivacyCollectedDataTypePurposeAppFunctionality</string></array>
    </dict>
  </array>
</dict>
</plist>
```

알림(APNs)을 붙이면 `NSPrivacyCollectedDataTypeDeviceID` 를 **같은 형태로 추가**한다.

> **이 파일과 App Store Connect 입력이 어긋나면 안 된다.** 애플이 바이너리의 매니페스트를
> 모아 "개인정보 보고서" 를 만들어 주는데, 거기에 Console 입력과 다른 항목이 나오면 눈에 띈다.
> 유형을 바꿀 때는 **두 곳을 같이** 고친다.

### 제3자 SDK

애플이 지정한 **"commonly used SDK" 목록**에 있는 SDK 를 넣으면, 그 SDK 가 **서명된 개인정보
매니페스트**를 포함해야 한다 (없으면 업로드 거부). 지금 계획에 들어 있는 것 중:

| | 상태 |
|---|---|
| Capacitor (`@capacitor/core` · `ios`) | 자체 매니페스트를 포함한다. 버전을 최신으로 유지한다 |
| 카카오맵 **JS** SDK | 웹 페이지에서 로드하는 스크립트다 — **바이너리 SDK 가 아니므로 매니페스트 대상이 아니다** |
| 카카오 **iOS** SDK | 넣지 않는다. 카카오 로그인은 웹 OAuth 로 처리한다 ([`appstore-release.md`](./appstore-release.md) 3-3) |
| Firebase · Sentry 등 | 넣지 않는다 (위 2번 "진단" 참고) |

---

## 6. 계정 삭제 (심사지침 5.1.1(v))

애플도 **앱 안에서** 계정을 삭제할 수 있어야 한다고 요구한다. 이미 있다.

| 요건 | 현재 |
|---|---|
| 앱 안 삭제 경로 | ✅ 설정 → 계정 삭제 (`DELETE /api/me`, 닉네임 입력 확인) |
| 삭제 경로가 찾기 쉬운 곳에 | ✅ 설정 화면 하단 |
| 웹에서도 요청 가능 | ✅ `https://trip.d-hub.kr/delete-account` |
| 애플 로그인 토큰 revoke | ⬜ **Sign in with Apple 을 넣으면 필수** ([`appstore-release.md`](./appstore-release.md) 3-2) |

**심사 설명이 필요할 수 있다** — 이 앱의 삭제는 *행 삭제가 아니라* **개인정보 삭제 + 로그인 차단**이다.
근거와 남기는 항목은 [`play-data-safety.md`](./play-data-safety.md) 의
"계정 삭제가 행 삭제가 아닌 이유" 와 동일하다. 영문 설명은
[`appstore-review-notes.md`](./appstore-review-notes.md) 에 있다.

---

## 7. 개인정보처리방침 URL

`https://trip.d-hub.kr/privacy` — 로그인 없이 열린다.

애플은 방침에 **수집 항목 · 사용 방법 · 제3자 공유 · 보관 기간 · 삭제 방법**이 있어야 한다고 본다.
현재 `/privacy` 는 요건을 충족하고 **코드와 일치한다** — 확인한 것:

| | `/privacy` |
|---|---|
| 이메일·비밀번호 수집 | ✅ 66~67행 (scrypt 해시만 저장) |
| 가입 확인 메일 위탁 | ✅ 132~144행 (Postmark · 미국 · 열람·클릭 추적 끔) |
| 재설정 요청 IP | ✅ 71행 · 266행 |
| 계정 삭제와 남는 항목 | ✅ 208~210행 |

> 위 ⚠ 항목에서 어긋난 것은 **플레이 Data safety 쪽 하나**다. `/privacy` 는 그때 같이 고쳐졌다.
