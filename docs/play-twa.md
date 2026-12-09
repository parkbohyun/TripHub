# 구글 플레이 배포 (TWA)

PWA 를 안드로이드 앱으로 감싸 플레이에 올리는 절차. **Trusted Web Activity(TWA)** 를 쓴다 —
웹뷰로 사이트를 띄우는 래퍼는 "최소 기능" 정책으로 거부되지만, TWA 는 구글이 지원하는 방식이다.

> 서명 키(keystore)와 그 비밀번호는 **이 저장소에 두지 않는다.** 잃어버리면 같은 앱을
> 업데이트할 수 없고, 유출되면 남이 우리 앱 이름으로 배포할 수 있다.
> 아래 절차에서 키를 만드는 단계는 **사람이 직접** 한다.

## 0. 준비 상태 (이미 되어 있는 것)

| 요건 | 상태 |
|---|---|
| `manifest` — `name` · `short_name` · `start_url` · `display: standalone` | ✅ `src/app/manifest.ts` |
| 아이콘 192 / 512 + `maskable` | ✅ `public/icon-*.png` |
| HTTPS | ✅ |
| 서비스 워커 (오프라인 동작) | ✅ `public/sw.js` |
| Digital Asset Links 응답 경로 | ✅ `/.well-known/assetlinks.json` — 지금은 **404**(지문 미설정, 정상) |
| 개인정보처리방침 공개 URL | ✅ `https://trip.d-hub.kr/privacy` |
| 인앱 계정 삭제 | ✅ 설정 → 계정 삭제 |
| 계정 삭제 공개 URL | ✅ `https://trip.d-hub.kr/delete-account` |
| Bubblewrap 설정 | ✅ [`deploy/twa/twa-manifest.json`](../deploy/twa/twa-manifest.json) |
| 패키지명 | ✅ `kr.dhub.triphub` (NAS `.env` 반영) |
| 서명 키 + 지문 | ✅ 등록 완료 — 지문 4개(업로드 키 + 앱 서명 + 하이브리드 2종) |
| 빌드 산출물 | ✅ `app-release-bundle.aab` · `app-release-signed.apk` |
| 빌드 검증 | ✅ 런처명 `TripHub` · 패키지 `kr.dhub.triphub` · **위치 권한 없음** · 서명 지문 일치 |
| **기기에서 주소창 확인** | ✅ 에뮬레이터(Android 14 · Chrome 113) — 주소창 없음, 위치 권한 없음 |
| Play Console 업로드 | ⬜ 남음 (5번) |

## 1. 확정값 (이미 정해짐)

| | |
|---|---|
| 앱 표시 이름 (런처) | **TripHub** |
| 스토어 표시 이름 | TripHub — 여행 계획과 정산 |
| 패키지명 | **`kr.dhub.triphub`** |

패키지명은 **되돌릴 수 없다.** 한 번 올리면 영원히 못 바꾼다(바꾸면 다른 앱이 된다).
NAS `.env` 의 `TWA_PACKAGE_NAME` 에 이미 넣어 두었다.

## 2. Bubblewrap 으로 빌드

설정 파일은 **이미 준비돼 있다** — [`deploy/twa/twa-manifest.json`](../deploy/twa/twa-manifest.json).
라이브 `manifest.webmanifest` 의 이름·색·아이콘·방향과 값이 일치하도록 맞춰 두었다
(어긋나면 설치 후 이름이나 색이 달라진다).

```bash
npm i -g @bubblewrap/cli
mkdir -p ~/twa-triphub && cd ~/twa-triphub
cp "<저장소>/deploy/twa/twa-manifest.json" .
```

**서명 키는 사람이 만든다.** 잃어버리면 같은 앱을 업데이트할 수 없고, 유출되면 남이 우리 앱
이름으로 배포할 수 있다. 비밀번호는 저장소가 아니라 비밀번호 관리자에 둔다.

```bash
keytool -genkeypair -v -keystore android.keystore -alias android \
  -keyalg RSA -keysize 2048 -validity 10000
```

`twa-manifest.json` 이 `./android.keystore` · alias `android` 를 가리키므로 위 이름을 그대로 쓴다.

```bash
bubblewrap build     # app-release-bundle.aab 생성
```

확인할 것 두 가지:

- 런처 이름이 **TripHub** 로 나오는지 (`launcherName`)
- **위치 권한이 들어가지 않았는지.** 이 앱은 기기 GPS 를 쓰지 않는다 —
  권한이 들어가면 Data safety 신고와 어긋난다. `AndroidManifest.xml` 에
  `ACCESS_FINE_LOCATION` / `ACCESS_COARSE_LOCATION` 이 없어야 한다

## 3. 지문을 서버에 알려주기

`assetlinks.json` 이 응답하지 않으면 TWA 가 **주소창이 보이는 커스텀 탭**으로 열린다.

```powershell
# 업로드 키 지문 (로컬 설치본 검증용)
keytool -list -v -keystore android.keystore -alias android | Select-String "SHA256"
```

> **이 저장소의 환경**: `keytool 21.0.4` 가 PATH 에 있어 바로 쓸 수 있다.
> Bubblewrap 이 요구하는 JDK 17 은 `C:\Program Files\Java\jdk-17` 에 있다
> (PATH 의 `java` 는 1.8 이므로 Bubblewrap 이 JDK 경로를 물으면 위 경로를 준다).

**플레이 앱 서명을 쓰면 구글이 재서명하므로 업로드 키 지문만으로는 부족하다.**
Play Console → **설정 → 앱 서명 → 앱 서명 키 인증서** 의 SHA-256 을 함께 넣는다.

**스크립트로 넣는다** — 형식을 미리 검사하고, 넣은 뒤 실제 응답까지 확인한다.
(`sed` 로 직접 고치면 콜론에서 실수하기 쉽고, 형식이 틀리면 라우트가 **조용히 404** 를 준다)

```bash
# 현재 상태만 보기
node scripts/set-twa-fingerprint.mjs --show

# 업로드 키 지문 하나
node scripts/set-twa-fingerprint.mjs "AB:CD:...:12"

# 플레이 앱 서명까지 (업로드 키 + 구글 재서명 키) — 공백으로 구분
node scripts/set-twa-fingerprint.mjs "AB:CD:...:12" "34:56:...:78"
```

스크립트가 하는 일: 형식 검사 → `.env` 백업(`.env.bak`) → 값 반영 → 재시작 →
`assetlinks.json` 이 **200** 인지, 패키지명이 `kr.dhub.triphub` 인지, 지문이 실제로
반영됐는지 확인. 여기까지 통과해야 "됐다" 고 말할 수 있다.

`SHA256: ` 접두어가 붙어 있어도 알아서 떼고, 소문자도 대문자로 맞춘다.

확인:

```bash
curl -s https://trip.d-hub.kr/.well-known/assetlinks.json
```

`404` 면 환경변수가 없거나 지문 형식이 틀린 것이다(콜론 구분 32바이트 16진수만 통과시킨다).

## 4. 시작 URL 성능 점검

플레이 품질 기준으로 **시작 URL 의 Lighthouse 성능 80점 이상**이 요구된다.
시작 URL 은 `/` 다 — 지도·날씨가 없는 화면이라 유리하다.

```bash
npx lighthouse https://trip.d-hub.kr/ --only-categories=performance --form-factor=mobile
```

> 로그인 상태에 따라 `/` 가 랜딩 화면이거나 여행 목록이다. **비로그인 랜딩**이 측정 대상이 된다.

## 4-1. 기기에서 확인 (완료)

`.aab` 를 올리기 전에 **주소창이 사라지는지** 확인한다 — Digital Asset Links 검증이 실제로
통하는지는 기기에서만 알 수 있다.

- 실기: `bubblewrap install` (USB 디버깅 필요)
- 실기가 없으면: [`play-emulator.md`](./play-emulator.md) — 에뮬레이터 설정 절차와 결과

**결과 (2026-08-04, 에뮬레이터 Android 14 · Chrome 113)**: 주소창 없이 전체화면으로 열리고,
같은 오리진 이동에서도 유지된다. 권한은 `POST_NOTIFICATIONS` 하나뿐 — 위치 권한 없음.
카카오 로그인은 주소창이 보이는 커스텀 탭으로 열렸다가 앱으로 복귀한다(외부 오리진이라 정상).

아직 실기에서만 확인할 수 있는 것: **알림 권한 요청**과 **카카오톡 앱으로 넘어가는 로그인 경로**.

> 에뮬레이터는 **`google_apis_playstore` 이미지**를 써야 한다. TWA 는 Chrome 이 있어야
> 전체화면으로 열리고, Chrome 없는 AOSP 이미지에서는 **항상 주소창이 보여** 지문이 맞는지
> 틀리는지 구분할 수 없다.

## 5. Play Console 업로드

올릴 파일: **`~/twa-triphub/app-release-bundle.aab`** (1.2MB)
— `kr.dhub.triphub` · versionCode **2** · versionName **1.0.0** · targetSdk 36 · 권한은 `POST_NOTIFICATIONS` 하나.

`.apk` 가 아니라 **`.aab`** 를 올린다. 신규 앱은 aab 만 받는다
(`.apk` 는 에뮬레이터·실기 확인용으로만 쓴다).

### 5-0. 먼저 막히는 것 두 개 — 여기서 며칠이 갈린다

**(1) 심사자가 로그인할 수 없다 — 해결됨.**
이 앱은 로그인 없이는 아무 화면도 못 본다. 심사자는 카카오 계정이 없으므로 카카오 로그인만
두면 "로그인할 수 없어 기능을 확인할 수 없다" 로 **거부된다.**

→ 그래서 **심사용 로그인**(아이디·비밀번호) 경로를 앱에 넣었다.
설정은 터미널에서 한 번만 하면 된다.

```powershell
node scripts/set-review-login.mjs
```

넣을 문구·보안 근거·주의사항은 [`app-access.md`](../deploy/play/app-access.md) 에 있다
(플레이는 이 정보를 **영어로** 요구하고, 업데이트를 낼 때마다 같은 정보로 심사한다).

> **카카오 계정을 심사자에게 주지 않는다.** 구글 데이터센터에서 접속하면 카카오가 새 기기로
> 보고 추가 인증(문자·이메일 코드)을 요구할 수 있어 심사자가 로그인 자체를 못 한다.
> 그 사실은 거부 통지로만 알게 된다 — 확인할 방법이 없는 위험은 피한다.

**(2) 개인 계정이면 비공개 테스트 14일이 먼저다.**
**2023년 11월 13일 이후에 만든 개인(personal) 개발자 계정**은 프로덕션 출시 전에
**테스터 12명 이상으로 14일 연속 비공개 테스트**를 해야 한다. 도중에 빠진 테스터는 카운트되지 않고
14일은 **연속**이어야 한다. 조직(사업자) 계정에는 이 요건이 없다.

→ Play Console → **설정 → 개발자 계정 → 계정 세부정보**에서 계정 유형을 먼저 확인한다.
개인 계정이면 순서가 이렇게 된다: 비공개 테스트 트랙 업로드 → 테스터 12명 모집 →
14일 대기 → **프로덕션 액세스 신청** → 심사.

### 5-1. 앱 만들기 (이미 되어 있음)

앱 서명 인증서(`deployment_cert.der` 등)를 받아 두었으므로 **Play Console 앱 항목은 이미 만들어져
있고 Play 앱 서명도 켜져 있다.** 지문 4개가 `assetlinks.json` 에 들어가 있으니 이 단계는 끝났다.

새로 만들어야 한다면: **앱 만들기** → 이름 `TripHub` · 기본 언어 한국어 ·
앱/게임 = **앱** · 무료/유료 = **무료**.

> **무료는 되돌릴 수 없다.** 무료로 만든 앱을 나중에 유료로 바꾸는 것은 불가능하다.
> (앱 내 구매나 광고를 넣는 것은 무료 앱에서도 된다 — 유료 전환만 막혀 있다.)

### 5-2. 앱 콘텐츠 설문 (전부 채워야 제출 버튼이 열린다)

| 항목 | 이 앱의 답 |
|---|---|
| 개인정보처리방침 | `https://trip.d-hub.kr/privacy` |
| 앱 액세스 권한 | **제한됨** — 심사용 로그인 ([`app-access.md`](../deploy/play/app-access.md)) |
| 광고 | **아니오** (광고 SDK 없음) |
| 콘텐츠 등급 | 설문 응답 → 전체 이용가 예상 |
| 타겟층 | 만 13세 이상 (아동 대상 아님) |
| 뉴스 앱 | 아니오 |
| 데이터 보안 | [`play-data-safety.md`](./play-data-safety.md) 를 그대로 옮긴다 |
| 정부 앱 | 아니오 |
| **금융 기능** | **아니오** — 대출·투자·보험·암호화폐·결제처리 모두 해당 없음 |
| 건강 앱 | 아니오 |

> **금융 기능을 "예" 로 답하지 않는다.** 이 앱은 계좌번호를 *보여주고* 송금 앱으로 링크만
> 넘긴다 — 결제나 송금을 **대행하지 않는다**. "예" 로 답하면 금융 서비스 증빙 서류를
> 요구받고 심사가 막힌다. 다만 데이터 보안에서는 계좌번호를 **기타 금융 정보로 신고**한다
> (저장하는 것은 맞으니 숨기면 허위 신고다).

### 5-3. 스토어 등록정보

| 칸 | 넣을 값 | 규격 (Console 표기) |
|---|---|---|
| 앱 이름 | 아래 | 30자 |
| 간단한 설명 | 아래 | 80자 |
| 자세한 설명 | 아래 | 4000자 |
| 앱 아이콘 | `public/icon-512.png` | 512×512 · 1MB 이하 |
| 그래픽 이미지 | `deploy/play/feature-graphic.png` | 1024×500 · 15MB 이하 |
| 휴대전화 스크린샷 | `deploy/play/screenshots/` **6장** | 2~8장 · 8MB/장 · **비율 16:9 또는 9:16** · 320~3840px |
| **7인치 태블릿 스크린샷** | `deploy/play/screenshots-tablet/` **4장** | 최대 8장 · 320~3840px |
| **10인치 태블릿 스크린샷** | 같은 4장 | 최대 8장 · **1080~7680px** |
| 동영상 · Chromebook · XR | 넣지 않는다 | 선택 항목 |

> **태블릿 스크린샷도 필수(`*`)다.** 휴대전화만 준비하면 저장이 막힌다.
> 7인치와 10인치는 **같은 파일을 올려도 된다** — 1080×1920 이 두 칸의 크기 범위를
> 모두 만족한다(7인치 320~3840 · 10인치 1080~7680).
>
> 비율은 **정확히 16:9 또는 9:16** 이어야 한다. 1080×1920 = 0.5625 로 딱 맞다.
> 흔한 19.5:9 폰 해상도(1080×2220)는 비율이 어긋나 거부된다 —
> 그래서 캡처 전에 `adb shell wm size 1080x1920` 로 맞춘다.
>
> 태블릿 캡처는 **밀도를 낮춰** 큰 화면 레이아웃으로 렌더한 뒤 찍는다.
> `adb shell wm density 240` → 720×1280dp. 밀도를 그대로 두면 휴대전화와 똑같은 그림이 나온다.

글자수는 `node scripts/check-store-text.mjs` 로 검사한다 (칸마다 제한이 다르고,
넘으면 Console 이 저장을 거부한다).

<!-- store-text: 앱 이름 limit=30 -->
```
TripHub — 여행 계획과 정산
```

<!-- store-text: 간단한 설명 limit=80 -->
```
같이 일정을 짜고, 지출은 자동으로 N분의 1. 누가 누구에게 얼마 보낼지까지 정리해 드립니다.
```

자세한 설명 — **없는 기능을 적지 않는다** (심사자가 확인한다):

<!-- store-text: 자세한 설명 limit=4000 -->
```
여행 일정과 지출을 한 곳에서 관리하고, 정산까지 자동으로 계산합니다.

· 일정 — 날짜별로 장소를 검색해 담고 순서를 바꿉니다. 목적지 날씨를 함께 보여줍니다.
· 지도 — 일정에 담은 장소를 지도에 순서대로 표시하고 구간 이동 시간을 알려줍니다.
  도보·자전거·대중교통·자동차 중에 고르면 여행 전체에 적용됩니다.
  카카오맵·네이버지도·티맵으로 바로 넘어갈 수 있습니다.
· 지출 — 누가 결제했고 누가 나눠 내는지 기록합니다. 참석자가 다른 회식도 각자 낸 만큼만 나눕니다.
· 정산 — 송금 횟수가 가장 적어지도록 계산합니다. 계좌를 등록하면 토스 송금 링크가 만들어지고,
  보낸 쪽과 받은 쪽 모두 완료 표시를 할 수 있습니다.
· 준비물 — 공용은 담당자를 정하고 개인은 각자 챙깁니다.
· 모임 — 여행 없이 회식·모임만 정산할 때 차수별로 참석자를 다르게 기록합니다.

카카오 로그인으로 시작하며, 닉네임과 프로필 사진만 받아옵니다. 카카오 토큰은 저장하지 않습니다.
결제나 송금을 대행하지 않습니다 — 송금 앱으로 이동하는 링크만 제공합니다.
위치 권한을 요청하지 않습니다. 광고와 분석 도구가 없습니다.

날씨 예보 데이터: Open-Meteo (CC BY 4.0)
```

### 5-4. 업로드와 제출

1. **테스트 → 비공개 테스트**(개인 계정) 또는 **내부 테스트**(조직 계정) → 새 버전 만들기
2. `app-release-bundle.aab` 업로드 → 출시 노트 작성 (한국어)
3. 테스터 목록에 이메일 추가 → 옵트인 링크를 테스터에게 전달
4. **기기에서 확인**: 스토어로 설치한 앱도 **주소창 없이** 열리는지
   (업로드 키가 아니라 **구글 재서명 키**로 서명되므로 여기서 처음 검증된다 —
   지문 4개를 다 넣어 둔 이유다)
5. 개인 계정이면 14일 채운 뒤 **프로덕션 액세스 신청**
6. **프로덕션 → 새 버전 만들기** → 국가 선택(대한민국) → 심사 제출

### 5-5. 다음 버전을 올릴 때

**웹 내용이 바뀌면 서버 배포만 하면 된다** — `.aab` 를 다시 올릴 필요가 없다.
aab 재업로드가 필요한 경우는 패키지 설정·아이콘·권한·시작 URL 이 바뀔 때뿐이다.

올릴 때는 `deploy/twa/twa-manifest.json` 의 **`appVersionCode` 를 올린다**(2 → 3 → …).
같은 versionCode 는 업로드가 거부된다. `appVersion`(표시용 1.0.0)은 자유다.

> **업로드 키(`android.keystore`)를 잃어버리면 이 앱을 다시는 업데이트할 수 없다.**
> 비밀번호 관리자에 키 파일과 비밀번호를 함께 보관한다. 저장소에 넣지 않는다.

## 5-1. 스토어 등록정보 이미지 (준비 완료)

| 항목 | 요건 | 상태 |
|---|---|---|
| 앱 아이콘 | 512×512 PNG | ✅ `public/icon-512.png` |
| 그래픽 이미지 (feature graphic) | 1024×500, 알파 없음 | ✅ `deploy/play/feature-graphic.png` — `scripts/gen-store-assets.mjs` |
| 휴대전화 스크린샷 | 2~8장, 각 변 320~3840 · **긴 변 ≤ 짧은 변×2** · 알파 없는 24비트 PNG | ✅ `deploy/play/screenshots/` 6장 (1080×1920) |

`docs/screenshots/*.jpg` 는 README 용으로 줄인 것이라 **스토어에 못 올린다** —
310~448px 로 최소 320px 에 못 미치고, 비율도 `긴 변 ≤ 짧은 변×2` 를 넘는다.

### 다시 찍어야 할 때

실제 이용자의 이름·금액이 들어가면 안 되므로 **`[데모]` 여행에서만** 찍는다.

```bash
node scripts/seed-demo.mjs --create        # 데모 여행 생성 (없을 때만)
adb shell wm size 1080x1920                # 9:16 — 기본값 1080×2220 은 비율 초과로 거부됨
# 에뮬레이터에서 화면을 옮겨가며 adb exec-out screencap -p > NN-이름.png
node scripts/prep-store-screenshots.mjs <찍은폴더> deploy/play/screenshots
```

`prep-store-screenshots.mjs` 가 **알파 채널을 제거**하고 규격을 검사한다.
`screencap` 은 32비트 RGBA 로 저장하는데 플레이는 알파 없는 24비트만 받는다 —
눈으로는 똑같아서 업로드 단계에서야 거부당한다.

캡처할 때 걸리는 함정 세 가지:

- **번역 바**: 기기 로케일이 en-US 면 한국어 화면에 Chrome 번역 바가 찍힌다.
  `adb shell settings put system system_locales ko-KR` 후 재부팅하면 안 뜬다.
- **`[데모]` 접두어**: 화면에 그대로 찍힌다. 캡처 동안만 떼고 **끝나면 되붙인다**
  (안 붙이면 `--remove` 가 못 찾는다). 지울 대상은 **이름이 아니라 id 로** 고른다 —
  같은 이름의 실제 여행이 있으면 그것까지 바뀐다.
- **`am start` 가 조용히 무시된다**: 이미 열린 URL 이거나 여행 루트(`/t/{id}`)면
  `Activity not started ... delivered to currently running top-most instance` 만 남기고
  화면이 안 바뀐다. 그대로 캡처하면 **예전 화면이 찍힌 걸 모른다.**
  `/t/{id}?v=1` 처럼 URL 을 다르게 만들면 확실히 이동한다 (쿼리는 화면에 안 보인다).
  찍은 뒤에는 **눈으로 확인한다** — 규격 검사는 내용이 맞는지 알려주지 않는다.

## 계정 삭제 (완료)

Play 요건인 *앱 안* + *웹* 삭제 경로가 모두 있다.

- 앱 안: 설정 → 계정 삭제 (`DELETE /api/me`, 닉네임 입력 확인)
- 웹: `https://trip.d-hub.kr/privacy` 의 연락처

심사 설명이 필요할 수 있다 — 이 앱의 삭제는 **행 삭제가 아니라 개인정보 삭제 + 로그인 차단**이다.
지출·분담·정산 금액과 여행 내 표시명은 **다른 이용자의 정산 근거**라 남긴다.
근거와 문구는 [`play-data-safety.md`](./play-data-safety.md) 의 "계정 삭제가 행 삭제가 아닌 이유" 참고.

## 알아둘 것

- **알림**: 안드로이드 13+ 는 알림 권한을 사용자가 허용해야 한다. TWA 는 웹 푸시를
  안드로이드 알림으로 전달한다 — 실기에서 반드시 확인할 것.
- **딥링크**: `supertoss://` · `kakaomap://` · `nmap://` · `tmap://` 는 TWA 안에서도
  기기의 해당 앱으로 넘어간다. 앱이 없으면 아무 일도 일어나지 않는다(웹과 동일).
- **업데이트**: 웹 내용은 서버 배포만으로 바뀐다. `.aab` 재업로드가 필요한 경우는
  패키지 설정·아이콘·권한이 바뀔 때뿐이다.
- **iOS**: 앱스토어는 TWA 에 해당하는 공식 경로가 없다 — 웹뷰 래퍼는 심사지침 4.2 로 거부될 수 있다.
  지금은 홈 화면 추가(PWA)로 쓴다. 앱스토어에 올릴 때 필요한 것은
  [`appstore-release.md`](./appstore-release.md) 에 정리해 두었다
  (개인정보 신고 [`appstore-privacy.md`](./appstore-privacy.md) ·
  등록정보 [`appstore-listing.md`](./appstore-listing.md) ·
  심사 정보 [`appstore-review-notes.md`](./appstore-review-notes.md)).
