# 앱스토어 심사 정보 (App Review Information)

App Store Connect → **App Store → 버전 정보 → 앱 심사 정보** 에 넣는 내용.
플레이의 [`../deploy/play/app-access.md`](../deploy/play/app-access.md) 와 **같은 목적**이지만
칸 구성과 제한이 다르다.

> **심사자가 못 들어오면 나머지는 전부 의미가 없다.** 플레이에서 가장 먼저 막혔던 것이
> 그 문제였고(카카오 계정이 없는 심사자), 애플에서는 더 확실하게 막힌다 —
> 애플 심사는 거부 사유를 짧게만 알려 준다.

관련: [`appstore-release.md`](./appstore-release.md) · [`appstore-identifiers.md`](./appstore-identifiers.md) ·
[`appstore-privacy.md`](./appstore-privacy.md) · [`appstore-listing.md`](./appstore-listing.md)

---

## 1. 칸 구성

| 칸 | 넣을 것 |
|---|---|
| **로그인 필요 (Sign-In Required)** | **예** — 로그인 없이는 랜딩·방침·지원 페이지 외에 아무 화면도 열리지 않는다 |
| 사용자 이름 (User Name) | `scripts/set-review-login.mjs` 로 정한 아이디 |
| 비밀번호 (Password) | 그때 정한 비밀번호 — **사람이 직접 입력** |
| 연락처 — 이름 · 성 | 담당자 실명 |
| 연락처 — **전화번호** | **국가번호 포함** (`+82 10 …`). 애플은 실제로 전화한다 |
| 연락처 — 이메일 | 심사 메일을 **매일 확인할 수 있는** 주소 |
| 메모 (Notes) | **4,000자** — 아래 2번 블록 |
| 첨부파일 (Attachment) | 선택. 넣지 않는다 (아래 2번 끝 "첨부파일") |

> **비밀번호는 이 파일에도, 저장소 어디에도 두지 않는다.** App Store Connect 의 칸과
> 비밀번호 관리자에만 둔다. 서버에는 scrypt 해시만 저장된다.

**심사 계정은 플레이와 같은 것을 쓴다** — `REVIEW_LOGIN_ID` / `REVIEW_LOGIN_HASH` 한 쌍뿐이다
(`deploy/play/app-access.md` 의 "이미 제출한 심사 계정을 바꿀 때" 참고).

> ⚠ **두 스토어의 심사가 겹치는 동안에는 비밀번호를 바꾸지 않는다.**
> 자격증명이 한 쌍이므로 바꾸는 순간 **양쪽 심사가 동시에 "로그인 불가" 로 거부된다.**
> 애플 심사는 보통 24~48시간이라 창이 짧다 — 애플 제출 전에 바꿀 일이 있으면 미리 끝낸다.

**카카오 계정을 심사자에게 주지 않는다.** 애플 심사는 미국(또는 중국) 데이터센터에서 접속하므로
카카오가 새 기기로 보고 추가 인증(문자·이메일 코드)을 요구할 수 있다. 그러면 심사자는 로그인
자체를 못 하고, 그 사실은 거부 통지로만 알게 된다. 플레이에서 내린 것과 같은 판단이다.

---

## 2. 메모 (그대로 붙여넣기)

플레이의 "기타 정보" 는 500자였지만 **애플은 4,000자**다. 그래서 로그인 절차뿐 아니라
**거부로 이어지기 쉬운 네 가지(4.2 · 4.8 · 3.1.1 · 위치)를 먼저 해명해 둔다** —
거부 통지를 받고 답하면 심사가 한 바퀴 더 돈다.

`node scripts/check-store-text.mjs` 로 길이를 검사한다.

<!-- store-text: 앱스토어 심사 메모 limit=4000 -->
```
Thank you for reviewing TripHub.

== HOW TO SIGN IN (IMPORTANT) ==
The UI is Korean only. Please use the reviewer sign-in below, not Kakao
login - Kakao requires a Korean Kakao account and may ask for extra SMS
verification from your location.

1. Launch the app. The first screen has three buttons ("Apple로 계속하기",
   "카카오로 계속하기", "이메일로 계속하기"). Tap "이메일로 계속하기".
2. On the email sign-in screen, scroll to the bottom and tap the small
   underlined link "심사용 로그인" (Reviewer sign-in).
3. Enter the User Name and Password provided above, then tap "로그인".

This account is pre-provisioned with two demo trips and has no feature limits.

Testing "Apple로 계속하기" is welcome - it signs in to a NEW, EMPTY account,
the normal first-run state. To return to the demo data, use "설정" ->
"이 기기에서 로그아웃" and sign in as the reviewer again.

== WHERE THINGS ARE ==
Bottom tabs, left to right: Home / Itinerary / Map / Expenses / Settlement.
- Itinerary ("일정"): type a place name in the search box to add a stop.
- Map ("지도"): added stops in order, with travel-time estimates.
- Expenses ("지출"): record who paid and who shares each cost.
- Settlement ("정산"): who owes whom, minimising the number of transfers.
- "관리" (top right of a trip): members, invite links, trip settings.
- "+ 새 여행 만들기" on Home creates a trip (name only).
- Account deletion: "설정" (top right of the trip list) -> "계정 삭제" (bottom).

== WHY THIS IS NOT A REPACKAGED WEBSITE (Guideline 4.2) ==
TripHub is a multi-user server-backed service, not a web clipping. Accounts,
trips, expenses and settlements live on our server and are shared between
invited members in real time. The app adds native capabilities that are not
available to a web page: the iOS share sheet for invite links and trip
summaries, Kakao sign-in through the system authentication session
(ASWebAuthenticationSession) that returns straight into the app, handing off
to installed money-transfer and map apps via their URL schemes, and a bundled
offline screen when the network is unavailable. Content cannot be
meaningfully used without an account, and every screen is specific to the
signed-in member's trips.

== SIGN-IN OPTIONS (Guideline 4.8) ==
Sign in with Apple is offered as the first button on both the landing screen
and the sign-in screen ("Apple로 계속하기"), above Kakao and at the same size.
We request only the user's name (used once as a nickname) and do not request
or store the email address. When an account is deleted in the app, we revoke
the Apple token through Apple's REST API. We also operate our own email and
password accounts ("이메일로 계속하기").

== NO PAYMENTS (Guideline 3.1.1) ==
The app does not sell any digital content and contains no in-app purchase.
On the Settlement tab a button may open an external money-transfer app
(Toss) with a bank account number and amount pre-filled. The transfer happens
entirely inside that other app. TripHub never charges anything, never handles
card or banking credentials, and nothing happens if the external app is not
installed. Amounts shown in the app are expense records typed in by users.

== PRIVACY ==
The app never requests location permission; there is no location usage string
in Info.plist. Stored coordinates come only from places the user searched for
and picked, and from geocoding the trip destination name. The app does not
access the camera or the photo library. There is no advertising or analytics
SDK and no tracking: we do not use IDFA or AppTrackingTransparency.

Bank account numbers are optional and user-entered. A personal account number
is shown only to the members of the same trip who owe that person money.

Privacy policy: https://trip.d-hub.kr/privacy
Account deletion info: https://trip.d-hub.kr/delete-account
Support: https://trip.d-hub.kr/support

If anything is unclear, please contact us before rejecting - we answer the same
day and can provide a video walkthrough in English.
```

> 메모에 적은 것이 **앱의 실제 동작과 하나라도 어긋나면 안 된다.**
> 이 초안을 쓸 때도 처음에 `이메일로 계속하기` 라고 적었는데 실제 버튼은
> **`이메일로 가입`**(`src/app/page.tsx` 210행)이었다. 심사자는 내가 적은 문구를
> 화면에서 찾으려 하고, 없으면 "안내가 틀렸다" 가 아니라 **"그 기능이 없다"** 로 읽는다
> (README 15번의 교훈 — *"동작한다" 와 "찾을 수 있다" 는 다르다*).
> **랜딩 문구를 바꾸면 이 메모도 같이 고친다.**
>
> 로그인 절차는 2026-12-09 **로그인 단순화** 이후 화면에 맞췄다 (`docs/login-simplify-plan-2026-12-09.md`).
> 첫 화면의 세 버튼은 모두 `○○로 계속하기` 이고, **누르면 곧바로 그 인증으로 간다** — 노란
> `카카오로 계속하기` 는 카카오 인증 창을 연다. 그래서 심사자는 세 번째 `이메일로 계속하기` 로
> 보낸다. `심사용 로그인` 은 `/login/email` 맨 아래에 있다(`src/app/login/email/review-login.tsx`).
> 예전의 밑줄 링크 `로그인` 은 없앴다.
>
> ⚠ **애플 로그인이 생기면서 첫 화면의 버튼이 둘에서 셋이 됐다** (`src/components/sign-in-buttons.tsx`).
> 메모가 "두 버튼 아래" 라고 말하던 때가 있었는데, 심사자는 적힌 대로 세어 보고 다르면
> **"안내가 틀렸다" 가 아니라 "앱이 설명과 다르다"** 로 읽는다. 랜딩 버튼을 더하거나 뺄 때
> 이 문단을 같이 고친다.
>
> **4.8 문단은 Sign in with Apple 기준이다.** 애플 버튼은 iOS 앱에서만 보인다
> (`src/components/apple-sign-in.tsx`). 메모의 "이메일을 받지 않는다" 는
> `AppleAuthPlugin.swift` 의 `requestedScopes = [.fullName]` 에 근거한다 — 스코프에 `.email` 을
> 더하는 순간 그 문장이 거짓이 된다. 탈퇴 시 revoke 는 서버 키(`APPLE_SIWA_*`)가 있어야
> 동작하므로 **제출 전에 NAS `.env` 에 키를 넣었는지** 확인한다 — 없으면 메모의 revoke 문장이 거짓이 된다.
>
> **"애플로 로그인해 보라" 고 권하되 빈 계정이 된다는 것을 먼저 적는다.** 4.8 을 확인하려고
> 심사자가 그 버튼을 누르는 것은 자연스럽고, 막으면 오히려 확인을 못 해 문제가 된다.
> 다만 그렇게 들어가면 **여행이 하나도 없는 새 계정**이라 "아무것도 없는 앱" 으로 보이고,
> 그것이 2.1 거부로 이어진다. 그래서 그 상태가 정상이라는 것과 데모로 돌아오는 길
> (`설정` → `이 기기에서 로그아웃`)을 메모에 적어 뒀다.

### 첨부파일 (Attachment)

**넣지 않는다.** 메모와 데모 계정으로 충분하다. 2.1(로그인 불가)이나 4.2 로 거부되면
그때 **로그인 → 정산까지 30초 화면 녹화**(`xcrun simctl io booted recordVideo demo.mov`)를
Resolution Center 답변에 붙인다. 처음부터 붙이면 심사자가 앱 대신 영상만 보고 판단할 수 있다.

---

## 3. 심사자가 볼 화면이 비어 있지 않게

자격증명이 맞는 것과 **심사자가 쓸 만한 화면을 보는 것**은 다른 문제다.
플레이 때와 같은 시드를 쓴다.

```bash
# NAS 에서 실행 (SSH 로컬 포워딩이 안 되므로 DB 작업은 NAS 위에서 한다)
ssh … "cd /volume1/docker/triphub/current && \
       set -a && . /volume1/docker/triphub/.env && set +a && \
       /var/packages/Node.js_v18/target/usr/local/bin/node \
       scripts/seed-demo.mjs --create --owner -5001"
```

`--owner -5001` 이 **심사 계정을 소유자로** 만든다. 빼면 심사자에게 목록이 **비어 보인다**.

| 여행 | 성격 |
|---|---|
| `[데모] 오사카 3박4일` | 해외 · 진행 중 · 일정 8건 · 지출 9건 · 정산 순잔액 합계 0 |
| `[데모] 부산 2박3일` | 국내 · 다가오는 여행 · 일정 9건 · 지도 동선 화면용 |

**제출 직전에 직접 로그인해 두 건이 보이는지 확인한다.** 플레이 심사 때 이미 적용돼 있으므로
(2026-12-08) 대개 그대로 있지만, `--create` 는 **먼저 지우고 다시 만든다** — 심사 중에 돌리지 않는다.

> `[데모]` 접두어는 **그대로 둔다.** 심사자에게는 오히려 "샘플 데이터" 로 읽혀 도움이 된다.
> 떼는 것은 스크린샷을 찍을 때뿐이다 ([`appstore-listing.md`](./appstore-listing.md) 3번).

---

## 4. 거부 통지를 받으면

애플의 거부는 **지침 번호 + 짧은 설명**으로 온다. App Store Connect 의 **Resolution Center** 에서
답할 수 있고, **답하면 심사가 다시 돌아간다**(새 바이너리를 올릴 필요가 없는 경우가 많다).

| 통지 | 먼저 할 일 | 답변 |
|---|---|---|
| **2.1** "demo account did not work" | **직접 로그인해 본다.** 비밀번호를 바꿨는지, 심사 로그인이 꺼졌는지(`--show`) | 위 2번의 3단계를 다시 적고, **스크린샷을 첨부**한다 |
| **2.1** "앱이 비어 있다 / 아무것도 없다" | 자격증명은 맞는데 화면이 비었다면 **심사자가 `Apple로 계속하기` 로 들어갔을 가능성**이 크다 — 새 계정이라 여행이 없다 | 그 상태가 정상적인 첫 실행임을 적고, `설정` → `이 기기에서 로그아웃` → 심사용 로그인 경로를 **스크린샷과 함께** 다시 안내한다 |
| **4.2** "minimum functionality" | 네이티브 기능이 실제로 몇 개 들어가 있는지 센다 | 2번의 4.2 문단 + 네이티브 기능 목록. **없는 기능을 적지 않는다** — 없으면 넣고 새 바이너리를 올린다 |
| **4.8** "must offer Sign in with Apple" | 앱 랜딩·로그인 화면에 **`Apple로 계속하기` 가 보이는지** | 2번의 4.8 문단 + 그 화면 스크린샷 |
| **3.1.1** "external purchase" | | 2번의 3.1.1 문단. 개인 간 송금이고 디지털 상품 판매가 없음을 분명히 |
| **5.1.1(v)** "account deletion" | | 경로를 단계로 적는다: 설정 → 계정 삭제 → 닉네임 입력 → 삭제 |
| **5.1.1** "삭제 후 데이터가 남는다" | | 금액·표시명을 남기는 이유 ([`play-data-safety.md`](./play-data-safety.md) 의 "행 삭제가 아닌 이유") 를 영문으로 |
| **2.3.x** "설명·스크린샷이 앱과 다르다" | 스크린샷을 지금 앱과 눌러 비교한다 | 고쳐서 다시 제출 |

> **지침 번호를 다투지 않는다.** 애플이 지침을 잘못 적용했다고 보일 때도,
> "저희 앱은 이렇게 동작합니다" 를 **화면 근거와 함께** 보여 주는 쪽이 빠르다.
> 같은 거부가 두 번 오면 **그쪽 요구를 들어주고 내는 것이 결과적으로 싸다.**

---

## 5. 심사 전 마지막 확인 (5분)

- [ ] 심사용 로그인이 **켜져 있는지** — `node scripts/set-review-login.mjs --show`
- [ ] 그 아이디·비밀번호로 **실제로 로그인되는지** (App Store Connect 에 넣은 값과 같은지)
- [ ] 로그인 후 **`[데모]` 여행 2건이 보이는지**
- [ ] 메모에 적은 화면 문구가 **실제 화면과 같은지** (`Apple로 계속하기` · `카카오로 시작하기` · `이메일로 가입` · `로그인` · `심사용 로그인` · `이 기기에서 로그아웃` · `계정 삭제`)
- [ ] 첫 화면 버튼이 **셋인지** — 메모가 "three buttons" 라고 적어 두었다 (앱에서 직접 센다)
- [ ] `https://trip.d-hub.kr/support` 가 **로그인 없이 열리는지**
- [ ] `https://trip.d-hub.kr/privacy` · `/delete-account` 가 로그인 없이 열리는지
- [ ] 연락처 전화번호에 **국가번호**가 붙어 있는지
- [ ] NAS `.env` 에 `APPLE_SIWA_KEY_ID` · `APPLE_SIWA_PRIVATE_KEY` 가 있는지 (탈퇴 시 애플 revoke)
- [ ] 앱에서 **`Apple로 계속하기`** 로 실제 로그인 → 설정에 "Apple 연결됨" 이 보이는지
- [ ] NAS `.env` 에 `APNS_KEY_ID` · `APNS_PRIVATE_KEY` 가 있고, 앱 설정 → 알림 → **테스트 알림이 실제로 오는지** (TestFlight 빌드로)
- [ ] 심사 기간에 **서버 배포를 예정하지 않았는지** — 심사 중 배포가 실패하면 그 순간이 2.1 이 된다
