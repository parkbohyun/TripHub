# 인수인계 — 앱스토어 작업을 맥에서 이어서 (2026-12-09)

윈도우 PC 에서 **문서만** 작성했고, 코드와 바이너리 작업은 아직 시작하지 않았다.
맥에 VS Code 와 Claude 를 설치한 상태에서 **여기부터 이어 간다.**

> **맥이 생겨서 계획이 바뀌었다.** [`appstore-build-windows.md`](./appstore-build-windows.md) 는
> "맥이 없다" 는 전제로 쓴 것이다 — GitHub Actions 로 맥을 빌리는 우회로였다.
> **맥에서 직접 하면 그 문서의 3~6번(시크릿·base64·pbxproj 우회·러너 스크린샷)이 전부 불필요하다.**
> 그 문서는 **자동화를 붙일 때(또는 맥을 돌려줘야 할 때) 다시 본다.**

---

## 0. 지금까지 된 것 / 안 된 것

| | 상태 |
|---|---|
| 앱스토어 문서 6개 | ✅ 작성 완료 (아래 목록) |
| Apple Developer Program 등록 | ✅ Successed ($99 · 개인) |
| App ID · 인증서 | ✅ Successed |
| App Store Connect 앱 레코드 | ✅ (SKU `kr.dhub.triphub`) |
| Capacitor · `ios/` 디렉터리 | ⬜ **아무것도 안 만들었다** |
| 코드 수정 (`viewportFit` 등) | ⬜ |
| `/support` 페이지 | ⬜ |
| 플레이 배포 | ✅ 진행 중 (`play-*.md` 참고) |

문서 6개 — **읽는 순서**:

| | 언제 보는가 |
|---|---|
| [`appstore-release.md`](./appstore-release.md) | **전체 절차.** 먼저 통독한다 |
| [`appstore-identifiers.md`](./appstore-identifiers.md) | 포털에서 App ID·인증서 만들 때 |
| [`appstore-listing.md`](./appstore-listing.md) | App Store Connect 문구·스크린샷 넣을 때 |
| [`appstore-privacy.md`](./appstore-privacy.md) | 개인정보 신고 폼 채울 때 |
| [`appstore-review-notes.md`](./appstore-review-notes.md) | 심사 제출 직전 |
| [`appstore-build-windows.md`](./appstore-build-windows.md) | **지금은 안 본다** (위 상자 참고) |

---

## 1. 맥에 깔 것 (순서대로)

### 1-1. Xcode — 제일 먼저 시작한다

**15GB 가 넘고 다운로드에 30분~몇 시간 걸린다.** 다른 설치를 기다리며 받게 한다.

```
Mac App Store → "Xcode" 검색 → 설치
```

받는 동안 1-2 를 진행한다. 다 받은 뒤:

```bash
sudo xcode-select --switch /Applications/Xcode.app/Contents/Developer
sudo xcodebuild -license accept
xcodebuild -version        # 확인
```

> **"Command Line Tools" 만으로는 안 된다.** `xcodebuild`·시뮬레이터·아카이브가 전부
> 전체 Xcode 에 들어 있다. `xcode-select --install` 로 깔리는 것은 CLT 뿐이다.
>
> Xcode 를 한 번 **실행**해 추가 컴포넌트 설치까지 끝낸다 (첫 실행 때 묻는다).

### 1-2. Homebrew

```bash
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
```

- 관리자 비밀번호를 묻는다. 몇 분 걸린다.
- **Command Line Tools 를 같이 깐다** (설치 스크립트가 알아서 한다). 1-1 의 전체 Xcode 와는
  별개이고, 둘 다 있어야 한다.

**설치가 끝나면 PATH 에 등록해야 한다 — 이걸 빠뜨리면 `brew` 가 계속
`command not found` 다.** 설치 스크립트가 마지막에 "Next steps" 로 알려주지만 놓치기 쉽다.

```bash
# 애플 실리콘 (M1~M4) — Homebrew 가 /opt/homebrew 에 깔린다
echo >> ~/.zprofile
echo 'eval "$(/opt/homebrew/bin/brew shellenv)"' >> ~/.zprofile
eval "$(/opt/homebrew/bin/brew shellenv)"

brew --version        # 확인
```

> 인텔 맥이면 경로가 `/usr/local/bin/brew` 다. **설치 스크립트가 출력한 경로를 그대로 쓴다.**
>
> `~/.zprofile` 에 넣는 이유: 맥의 기본 셸은 **zsh** 다. `~/.bashrc` 에 넣으면 적용되지 않는다.

### 1-3. Node · CocoaPods

```bash
# Node — CI 와 같은 메이저로 맞춘다 (.github/workflows/security.yml 의 22.12.0)
brew install node@22

# CocoaPods — Capacitor iOS 가 Pod 으로 의존성을 가져온다
brew install cocoapods
```

**`node@22` 는 keg-only 다.** 버전이 붙은 formula 는 Homebrew 가 PATH 에 자동으로 걸어주지
않는다 — 깔아도 `node: command not found` 가 난다. 역시 PATH 에 넣는다.

```bash
echo 'export PATH="/opt/homebrew/opt/node@22/bin:$PATH"' >> ~/.zprofile
eval "$(/opt/homebrew/bin/brew shellenv)"
export PATH="/opt/homebrew/opt/node@22/bin:$PATH"

node --version        # v22.x 확인
pod --version         # CocoaPods 확인
```

> **CocoaPods 는 `gem install` 이 아니라 `brew` 로 깐다.** 애플 실리콘에서 시스템 루비로
> 설치하면 권한·아키텍처 문제로 자주 깨진다.
>
> `node --version` 이 22 가 아닌 다른 버전을 내놓으면 **다른 Node 가 이미 PATH 에 있는 것**이다
> (`which -a node` 로 확인). 그 경우 위 `export PATH` 가 앞에 오도록 둔다.

### 1-4. 저장소 가져오기

```bash
git clone https://github.com/parkbohyun/TripHub.git
cd TripHub
npm ci
```

> ⚠ **이 문서와 앱스토어 문서 6개가 아직 푸시되지 않았다** (2026-12-09 기준).
> 클론해도 `docs/appstore-*.md` 가 없으면 **윈도우에서 먼저 커밋·푸시**해야 한다.

### 1-5. 환경변수

`.env.local` 은 **저장소에 없다**(`.gitignore`). 로컬에서 앱을 띄워 볼 거면
윈도우 PC 의 `.env.local` 을 안전한 경로로 옮겨 온다.

**다만 1.0 작업에는 필요 없을 수도 있다.** 래퍼가 **운영 서버(`https://trip.d-hub.kr`)를
그대로 로드**하므로, iOS 껍데기를 만들고 확인하는 동안은 로컬 DB·서버가 필요하지 않다.

### 1-6. Xcode 에 애플 계정 연결

```
Xcode → Settings → Accounts → + → Apple ID
```

Developer Program 에 등록된 Apple ID 를 넣는다. 이걸 해 두면 **Automatically manage
signing** 이 인증서·프로파일을 알아서 만든다 — 윈도우 문서의 CSR·`.p12` 절차가 통째로 사라진다.

---

## 2. 그다음 — 첫 작업 블록

여기부터가 실제 작업이다. **순서를 지킨다** — 뒤 단계가 앞 단계 결과를 쓴다.

### 2-1. 웹 쪽 선행 수정 (맥 없이도 되지만 지금 한다)

[`appstore-release.md`](./appstore-release.md) 7번 "코드" 체크리스트 중 **네이티브와 무관한 것들.**
이걸 먼저 하고 `npm run deploy` 로 올려 두면, 이후 래퍼가 **이미 고쳐진 웹**을 로드한다.

- [x] `src/app/layout.tsx` — `viewport` 에 **`viewportFit: 'cover'`** 추가
      (없으면 `globals.css` 207행의 `env(safe-area-inset-bottom)` 이 **항상 0** 이다)
- [x] 입력칸 글자 **16px** 로 (iOS 는 16px 미만 입력칸을 탭하면 화면을 확대한다 —
      `layout.tsx` 36~43행 주석이 이미 "Phase B" 로 남겨 둔 항목)
- [x] `/support` 페이지 ([`appstore-release.md`](./appstore-release.md) 5-1) — **App Store Connect 필수 칸**
- [x] `/.well-known/apple-app-site-association` 라우트
      ([`appstore-identifiers.md`](./appstore-identifiers.md) 2-1) — 코드는 끝. Team ID 는
      **NAS `.env` 의 `APPLE_TEAM_ID`** 로 넣는다 (없으면 404 — 2-2 에서 Team ID 확인 후)
- [x] `npm run test` · `npm run typecheck` · `next build` 통과
- [ ] `npm run deploy` — **맥에 `.env.deploy` 가 없다.** 윈도우 PC 에서 옮겨 오거나 윈도우에서 배포한다

### 2-2. 포털 작업 (브라우저 · 10분)

- [ ] Developer Program 등록 상태 확인 (안 됐으면 여기서 멈춘다 — 승인에 하루~며칠)
- [x] **Team ID**: `55XZ2BF4K4` (비밀 아님) — NAS `.env` 에 `APPLE_TEAM_ID=55XZ2BF4K4` 를 넣고 재시작해야 AASA 가 200 이 된다
- [ ] App ID 등록 ([`appstore-identifiers.md`](./appstore-identifiers.md) 6번 요약 블록 그대로)
- [ ] App Store Connect 앱 레코드 생성 (SKU `kr.dhub.triphub`)

### 2-3. Capacitor 붙이기

```bash
npm i @capacitor/core @capacitor/ios
npm i -D @capacitor/cli
npx cap init TripHub kr.dhub.triphub --web-dir=public
npx cap add ios
```

`capacitor.config.ts` 는 [`appstore-release.md`](./appstore-release.md) 2번의 초안을 쓴다.
핵심은 **원격 URL 로드**다 (Next.js SSR 앱이라 정적 번들을 만들 수 없다).

```ts
server: { url: 'https://trip.d-hub.kr', cleartext: false },
```

> **`limitsNavigationsToAppBoundDomains` 를 켤지는 아직 정하지 말 것.**
> 켜면 서비스 워커가 살지만 **카카오 로그인이 그 자리에서 멈춘다.**
> 둘 중 하나를 고르는 문제이고 근거는 [`appstore-release.md`](./appstore-release.md) 3-3 에 있다.
> **먼저 끈 상태로 빌드해 앱이 뜨는지 보고**, 그다음에 정한다.

#### 2-3 결과 (2026-12-09 · 위 명령과 **달라진 점**)

- [x] **Capacitor 8.6.3** 으로 고정. 최신 9.x 는 **Node 24 이상**을 요구해 CI·맥의 Node 22 와 맞지 않는다.
      (8.3.8 은 SPM 저장소에 태그가 없어 의존성 해석이 실패했다 — 버전을 올릴 때 `capacitor-swift-pm` 태그부터 본다)
- [x] **CocoaPods 가 아니라 SPM.** Capacitor 8 의 기본값이다. `ios/App/CapApp-SPM/Package.swift` 는 CLI 가 관리한다
- [x] **`webDir` 은 `public/` 이 아니라 `native-shell/`.** Capacitor 는 webDir 을 통째로 번들에 넣고
      `index.html` 이 없으면 멈춘다. 번들에는 서버에 못 닿을 때 띄울 `offline.html` 하나만 들어간다 (`server.errorPath`, 3-5)
- [x] **`SceneDelegate.swift` 를 추가했다.** Xcode 27 SDK 로 빌드한 앱은 UIScene 생명주기가 없으면
      **실행 직후 종료된다.** Capacitor 템플릿은 아직 옛 AppDelegate 방식이다. `npx cap add ios` 를 다시 하면 이 파일과
      Info.plist 의 `UIApplicationSceneManifest` 가 날아간다 — **`ios/` 를 커밋하는 이유**
- [x] Xcode 설정: 최소 **iOS 16** · **iPhone 전용** · Team `55XZ2BF4K4` · 자동 서명 · **세로 전용**
- [x] Info.plist: `ITSAppUsesNonExemptEncryption = NO` · 기본 언어 `ko` · `armv7` → `arm64`
- [x] 웹: 상단 헤더 두 곳에 `env(safe-area-inset-top)` 여백을 넣었다. `contentInset: 'never'` 라서 안전영역은 웹이 처리한다.
      **배포 전에는 앱에서 상단 바가 상태바 밑으로 들어간다** (시뮬레이터에서 확인함)
- [x] 시뮬레이터(iPhone 18 Pro)에서 `trip.d-hub.kr` 이 로드되는 것을 확인했다
- [x] **3-3 은 A 로 결정·구현했다** (App-Bound Domains 켬 + 시스템 인증 창). 자세한 것은
  [`appstore-release.md`](./appstore-release.md) 3-3 의 결정 상자. **서버 배포 전에는 끝까지 돌지 않는다** —
  운영 서버의 옛 콜백은 앱 스킴으로 돌려주지 않아 인증 창 안에 머문다
  → **2026-12-09 배포 후 시뮬레이터에서 확인: 인증 창이 닫히고 앱이 로그인된다.**
  ⚠ 윈도우에서 배포할 때 `package.json` 이 바뀌었으면 **`npm ci` 먼저** — 안 하면 `capacitor.config.ts` 타입 검사에서 빌드가 멈춘다
- ~~⚠ **카카오 로그인은 아직 안 된다고 본다.** `server.url` 을 쓰면 다른 호스트(`kauth.kakao.com`)로 가는 이동은
  **외부 사파리로 열린다** (Capacitor 기본 동작). 로그인이 사파리에서 끝나고 앱으로 돌아오지 않는다.
  3-3 결정(App-Bound Domains · `ASWebAuthenticationSession`)과 함께 푼다~~ → 위에서 해결
- ⬜ 앱 아이콘은 아직 Capacitor 기본 아이콘이다 (`scripts/gen-icons.mjs` 로 1024 를 뽑아 교체)

### 2-4. 처음 빌드해서 띄워 본다 (서명 없이)

```bash
npx cap open ios          # Xcode 가 열린다
```

Xcode 에서 **시뮬레이터**를 골라 ▶︎ 실행. **여기서 보려는 것은 하나다 — 앱이 뜨고
`trip.d-hub.kr` 이 로드되는가.** 서명·업로드는 아직 생각하지 않는다.

이 단계에서 드러날 문제들 (전부 [`appstore-release.md`](./appstore-release.md) 3번에 적혀 있다):

| 증상 | 원인 |
|---|---|
| 흰 화면 | `server.url` 오타 · App-Bound Domains |
| 상·하단 검은 띠, 노치에 글자 가림 | 2-1 의 `viewportFit` 이 배포되지 않았다 |
| 알림 토글을 눌러도 아무 일 없음 | 웹 푸시가 WKWebView 에서 동작하지 않는다 (3-1) |
| 초대 링크 공유 버튼이 안 먹음 | `navigator.share` 가 없다 (3-2 표) |
| 토스 송금 버튼이 안 먹음 | 커스텀 스킴을 웹뷰가 무시한다 (3-4) |

**마지막 세 개는 "고장" 이 아니라 예정된 작업이다.** 하나씩 네이티브로 붙이는 것이
4.2 거부를 피하는 근거가 된다 ([`appstore-release.md`](./appstore-release.md) 2번).

---

## 3. 아직 정하지 않은 것 (작업하다 만나게 된다)

| 결정 | 어디에 적혀 있나 | 언제까지 |
|---|---|---|
| Developer 계정 **개인 / 조직** | [`appstore-release.md`](./appstore-release.md) 1-1 | 등록 전. 조직은 D-U-N-S 가 필요해 2주 걸린다 |
| **Sign in with Apple 을 넣는가** | 3-2 | App ID 등록 때 (나중에 켜면 프로파일 재발급) |
| **알림을 1.0 에 넣는가** (APNs) | 3-1 | 설명·개인정보 신고 내용이 달라진다 |
| App-Bound Domains **켜는가** | 3-3 | 2-3 다음 |
| 2차 카테고리 **금융 / 생산성** | [`appstore-listing.md`](./appstore-listing.md) 2번 | 등록정보 입력 때 |
| 저작권 표기 이름 | [`appstore-listing.md`](./appstore-listing.md) 2번 | 개인 계정이면 실명일 수 있다 |

---

## 4. 맥을 계속 쓸 수 있는가에 따라

| | 그다음 |
|---|---|
| **계속 쓴다** | Xcode 로 Archive → Upload 가 가장 간단하다. [`appstore-build-windows.md`](./appstore-build-windows.md) 는 **안 봐도 된다** |
| **빌린 것이다 / 돌려줘야 한다** | 맥이 있는 동안 **`ios/` 구성을 끝내고 커밋**한다. 그 뒤 윈도우 + GitHub Actions 로 반복 빌드 — 그게 윈도우 문서 5번의 *"한 번 Xcode 를 쓸 수 있으면 훨씬 쉽다"* 가 말한 상태다 |

어느 쪽이든 **`ios/` 디렉터리는 커밋한다.** 안 하면 `npx cap add ios` 를 다시 할 때
손으로 고친 `Info.plist`·엔타이틀먼트가 날아간다.

---

## 5. 맥에서도 여전히 못 하는 것

**시뮬레이터로 검증되지 않는 것들이 있다.** 맥이 생겼어도 이건 그대로다.

- 토스·카카오맵·티맵 **딥링크** (시뮬레이터에 그 앱들이 없다)
- **카카오톡 앱으로 넘어가는 로그인 경로**
- **푸시 알림** (구현했다면)

→ **TestFlight 로 아이폰에 설치해 확인한다.** 기기 등록(UDID)이 필요 없다
([`appstore-identifiers.md`](./appstore-identifiers.md) 5-4). 아이폰이 없으면
[`appstore-build-windows.md`](./appstore-build-windows.md) 7번 마지막 줄을 읽는다.
