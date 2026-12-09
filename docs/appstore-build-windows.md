# 윈도우에서 iOS 빌드·업로드

이 저장소의 개발 PC 는 **윈도우**다. 그런데 **앱스토어에 바이너리를 올리는 모든 공식 경로는
macOS 를 지난다** — `xcodebuild` · Transporter · Xcode Organizer 전부 맥 전용이고,
윈도우에서 `.ipa` 를 만들거나 업로드하는 애플 지원 방법은 **없다.**

그래서 질문은 "윈도우에서 되는가" 가 아니라 **"맥을 어디서 빌려 쓸 것인가"** 다.
답은 **GitHub Actions 의 macOS 러너**다 — 이 저장소가 **공개 저장소**라서 **무료**다.

> **윈도우 PC 는 계속 쓴다.** 코드 작성·`npm run deploy`(NAS 웹 배포)·스토어 문구 검사는
> 지금처럼 윈도우에서 한다. 맥은 **`.ipa` 를 만들어 올리는 10분**에만 필요하다.

관련: [`appstore-release.md`](./appstore-release.md) · [`appstore-identifiers.md`](./appstore-identifiers.md) ·
[`appstore-listing.md`](./appstore-listing.md) · [`appstore-review-notes.md`](./appstore-review-notes.md)

---

## 1. 경로 비교 — 왜 GitHub Actions 인가

| | 비용 | 윈도우에서 조작 | 재현성 | 평가 |
|---|---|---|---|---|
| **GitHub Actions `macos-latest`** | **무료** (공개 저장소) | ✅ 브라우저에서 버튼 | ✅ 워크플로 파일 | **이걸 쓴다** |
| 클라우드 맥 (MacinCloud 등) | 시간·월 과금 | 원격 데스크톱 | ❌ 사람이 매번 | 1회성이면 가능 |
| 맥 하드웨어 | Mac mini 1대 | 별도 기기 | ❌ | 자주 올릴 거면 결국 편하다 |
| Codemagic · Bitrise | 무료 티어 제한적 | ✅ | ✅ | Actions 로 안 될 때의 대안 |
| **윈도우에서 직접** | — | — | — | **불가능.** 애플이 지원하지 않는다 |

**공개 저장소라는 점이 결정적이다.** GitHub Actions 는 공개 저장소에서 표준 러너를
무료로 준다 — macOS 러너도 포함이다. 비공개 저장소라면 macOS 는 분당 과금(리눅스의 10배)이라
계산이 달라진다. (`.github/workflows/security.yml` 머리말에 *"공개 저장소에서 **무료로 켤 수
있는 것**부터 켠다"* 고 적어 둔 것과 같은 판단이다.)

> ⚠ **공개 저장소라는 사실이 동시에 가장 큰 위험이다.** 애플 인증서와 API 키를 시크릿에
> 넣는데, 워크플로를 잘못 쓰면 **아무나 보낸 PR 이 그 시크릿을 꺼내 갈 수 있다.**
> 3번에서 그걸 막는 방법을 적는다 — **그 절을 읽기 전에 시크릿을 만들지 않는다.**

---

## 2. 전체 흐름

```
[윈도우]  코드 작성 → git push
            │
            ├─ npm run deploy          → NAS 웹 배포 (지금과 같다. 웹만 바뀌면 여기서 끝)
            │
            └─ GitHub 웹에서 "Run workflow" 버튼
                   │
                   ▼
            [GitHub macOS 러너]  npx cap sync ios
                                 인증서 가져오기 (시크릿)
                                 xcodebuild archive → .ipa
                                 App Store Connect 업로드
                   │
                   ▼
            [App Store Connect]  처리 10~30분 → TestFlight → 심사 제출
                                 (여기부터는 브라우저. 윈도우에서 다 된다)
```

**웹 내용만 바뀌면 이 워크플로를 돌릴 필요가 없다** — 래퍼가 원격 URL 을 로드하므로
`npm run deploy` 만으로 반영된다. 플레이 TWA 와 같다
([`play-twa.md`](./play-twa.md) 5-5). 새 바이너리가 필요한 때는 네이티브 코드·아이콘·권한·
플러그인이 바뀔 때뿐이다.

### 윈도우에서 미리 해 둘 수 있는 것

맥이 필요한 것은 `xcodebuild` 뿐이다. 나머지는 **윈도우에서 다 된다.**

| 작업 | 윈도우 | 비고 |
|---|---|---|
| Capacitor 설치·설정 | ✅ | `npx cap init` · `capacitor.config.ts` 작성 |
| `npx cap add ios` | ✅ | `ios/` 디렉터리 생성은 플랫폼 무관 |
| `Info.plist` · 엔타이틀먼트 편집 | ✅ | 텍스트 파일이다 |
| `PrivacyInfo.xcprivacy` 작성 | ✅ | [`appstore-privacy.md`](./appstore-privacy.md) 5번 |
| 1024 아이콘 생성 | ✅ | `scripts/gen-icons.mjs` + sharp |
| App ID · 인증서 · 키 발급 | ✅ | 포털은 브라우저다 ([`appstore-identifiers.md`](./appstore-identifiers.md)) |
| App Store Connect 입력 전부 | ✅ | 브라우저 |
| `xcodebuild` · 서명 · 업로드 | ❌ | **macOS 러너** |
| 시뮬레이터 스크린샷 | ❌ | 러너에서 찍어 아티팩트로 내려받는다 (6번) |

> **`ios/` 디렉터리를 커밋한다.** 안 하면 러너가 `npx cap add ios` 를 매번 새로 하면서
> 손으로 고친 `Info.plist`·엔타이틀먼트·위젯 코드가 **전부 날아간다.**
> 윈도우에서 그 파일들을 편집해 커밋하는 것이 이 구성의 핵심이다.

---

## 3. 시크릿 — 공개 저장소에서 안전하게

**여기서 틀리면 애플 인증서가 유출된다.** 유출되면 남이 우리 이름으로 서명할 수 있다.

### 3-1. 규칙 네 가지

| 규칙 | 왜 |
|---|---|
| **트리거는 `workflow_dispatch` 만** | `pull_request` 로 돌리면 포크 PR 이 워크플로를 실행한다. 기본 시크릿은 포크 PR 에 안 내려가지만, **`pull_request_target` 은 내려간다** — 그 트리거를 쓰지 않는다 |
| **`permissions: contents: read`** | `security.yml` 과 같다. 쓰기 권한이 있으면 워크플로 코드가 저장소를 건드릴 수 있다 |
| **Environment 로 한 번 더 막는다** | 시크릿을 `ios-release` 라는 **Environment** 에 넣고 **보호 규칙(승인 필요)** 을 건다. 그러면 `main` 이 아닌 브랜치에서 돌려도 승인 없이는 시크릿이 안 내려간다 |
| **값을 echo 하지 않는다** | 러너 로그는 **공개 저장소에서 누구나 읽는다.** GitHub 이 시크릿을 `***` 로 가려 주지만 **base64 를 디코드해 출력하면 가려지지 않는다** |

### 3-2. 넣을 시크릿

| 이름 | 내용 | 어디서 |
|---|---|---|
| `APPLE_CERT_P12_BASE64` | Distribution 인증서 `.p12` 를 base64 | [`appstore-identifiers.md`](./appstore-identifiers.md) 5-1 |
| `APPLE_CERT_P12_PASSWORD` | `.p12` 내보낼 때 정한 비밀번호 | |
| `APPLE_PROFILE_BASE64` | Provisioning Profile `.mobileprovision` 을 base64 | 포털 → Profiles |
| `APPSTORE_API_KEY_ID` | App Store Connect API 키 ID (10자) | ASC → 사용자 및 액세스 → 통합 |
| `APPSTORE_API_ISSUER_ID` | 발급자 ID (UUID) | 같은 화면 |
| `APPSTORE_API_KEY_P8` | API 키 `.p8` **내용 그대로** | 같은 화면 — **재다운로드 불가** |
| `APPLE_TEAM_ID` | 팀 ID (10자) | 포털 → Membership |

**Apple ID 비밀번호나 앱 암호를 넣지 않는다.** App Store Connect **API 키**를 쓴다 —
계정 전체 권한이 아니라 앱 업로드 권한만 주고, 유출되면 그 키만 폐기하면 된다.
API 키 역할은 **App Manager** 로 충분하다(Admin 을 주지 않는다).

### 3-3. 윈도우에서 base64 만들기

맥의 `base64` 대신 PowerShell 을 쓴다.

```powershell
# .p12 → base64 (한 줄로, 클립보드에)
[Convert]::ToBase64String([IO.File]::ReadAllBytes("C:\keys\triphub-dist.p12")) | Set-Clipboard

# .mobileprovision 도 같은 방법
[Convert]::ToBase64String([IO.File]::ReadAllBytes("C:\keys\TripHub.mobileprovision")) | Set-Clipboard
```

> `certutil -encode` 는 **줄바꿈과 `-----BEGIN CERTIFICATE-----` 머리말을 넣는다** —
> 그대로 시크릿에 넣으면 러너에서 디코드가 깨진다. 위 `[Convert]` 방식을 쓴다.
>
> **`.p12` 와 `.p8` 을 저장소 폴더 안에 두지 않는다.** `C:\keys\` 처럼 밖에 두고,
> 시크릿에 넣은 뒤에는 비밀번호 관리자로 옮긴다. (`gitleaks` 가 커밋된 키를 잡아 주지만,
> 커밋 자체를 안 하는 것이 먼저다.)

### 3-4. 인증서가 없어도 시작할 수 있다 — 먼저 이것부터

인증서·프로파일을 만들기 **전에** 워크플로가 도는지부터 본다. 서명 없이 빌드만 하는 모드다.

```yaml
xcodebuild -workspace ios/App/App.xcworkspace -scheme App \
  -configuration Release -sdk iphoneos \
  CODE_SIGNING_ALLOWED=NO build
```

여기서 **Capacitor 구성·`Info.plist`·의존성 문제가 전부 드러난다.** 그걸 다 잡은 뒤에
서명과 업로드를 붙인다 — 시크릿 설정과 빌드 오류를 **동시에** 디버깅하면 무엇이 원인인지 모른다.

---

## 4. 워크플로 (`.github/workflows/ios-release.yml`)

**초안이다.** `ios/` 디렉터리를 만든 뒤 스킴 이름(`App`)과 경로를 실제 값으로 맞춘다.

```yaml
# 윈도우 PC 에서 iOS 바이너리를 만들어 App Store Connect 에 올린다.
#
# 왜 이 파일이 필요한가: 개발 PC 가 윈도우라 `xcodebuild` 를 돌릴 수 없다.
# 공개 저장소라 macOS 러너가 무료다 (security.yml 과 같은 판단).
#
# **트리거는 workflow_dispatch 하나뿐이다.** push/pull_request 로 돌리면
# 애플 인증서가 든 시크릿이 내 통제 밖의 코드와 같은 러너에 올라간다.
name: ios-release

on:
  workflow_dispatch:
    inputs:
      upload:
        description: 'App Store Connect 에 업로드 (끄면 빌드만)'
        type: boolean
        default: false

permissions:
  contents: read

jobs:
  build:
    runs-on: macos-15
    # 시크릿을 Environment 에 두고 승인 규칙을 건다 (3-1)
    environment: ios-release
    timeout-minutes: 45

    steps:
      - uses: actions/checkout@v4

      - uses: actions/setup-node@v4
        with:
          node-version: '22.12.0' # security.yml 의 NODE_VERSION 과 같게
          cache: npm

      - run: npm ci

      # 웹 자산을 ios/ 로 복사하고 Pod 을 설치한다.
      # 이 앱은 원격 URL 을 로드하므로 next build 산출물을 번들에 넣지 않는다 —
      # 오프라인 폴백 HTML 만 들어간다 (appstore-release.md 3-5).
      - run: npx cap sync ios

      # ── 서명 자료를 러너에 심는다 ──
      # 임시 키체인을 만들어 쓰고 마지막에 지운다. 값은 절대 echo 하지 않는다 (3-1).
      - name: Import signing assets
        env:
          P12: ${{ secrets.APPLE_CERT_P12_BASE64 }}
          P12_PASSWORD: ${{ secrets.APPLE_CERT_P12_PASSWORD }}
          PROFILE: ${{ secrets.APPLE_PROFILE_BASE64 }}
        run: |
          echo "$P12" | base64 --decode > /tmp/cert.p12
          echo "$PROFILE" | base64 --decode > /tmp/profile.mobileprovision

          security create-keychain -p runner build.keychain
          security default-keychain -s build.keychain
          security unlock-keychain -p runner build.keychain
          security import /tmp/cert.p12 -k build.keychain \
            -P "$P12_PASSWORD" -T /usr/bin/codesign
          # 이게 없으면 codesign 이 키체인 암호를 GUI 로 물어보다 타임아웃된다
          security set-key-partition-list -S apple-tool:,apple: -s -k runner build.keychain

          mkdir -p ~/Library/MobileDevice/Provisioning\ Profiles
          cp /tmp/profile.mobileprovision ~/Library/MobileDevice/Provisioning\ Profiles/
          rm /tmp/cert.p12

      - name: Archive
        run: |
          xcodebuild -workspace ios/App/App.xcworkspace \
            -scheme App -configuration Release \
            -destination 'generic/platform=iOS' \
            -archivePath build/App.xcarchive \
            DEVELOPMENT_TEAM=${{ secrets.APPLE_TEAM_ID }} \
            CODE_SIGN_STYLE=Manual \
            archive

      - name: Export .ipa
        run: |
          cat > /tmp/export.plist <<'PLIST'
          <?xml version="1.0" encoding="UTF-8"?>
          <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
          <plist version="1.0"><dict>
            <key>method</key><string>app-store-connect</string>
            <key>teamID</key><string>TEAM_ID_PLACEHOLDER</string>
            <key>uploadSymbols</key><true/>
          </dict></plist>
          PLIST
          sed -i '' "s/TEAM_ID_PLACEHOLDER/${{ secrets.APPLE_TEAM_ID }}/" /tmp/export.plist
          xcodebuild -exportArchive -archivePath build/App.xcarchive \
            -exportOptionsPlist /tmp/export.plist -exportPath build/ipa

      # 업로드하지 않을 때도 .ipa 를 받아 볼 수 있게 한다.
      # **공개 저장소의 아티팩트는 누구나 내려받을 수 있다** — 서명된 .ipa 에 비밀이
      # 들어 있지는 않지만, 출시 전 빌드를 공개하고 싶지 않으면 보존 기간을 짧게 둔다.
      - uses: actions/upload-artifact@v4
        with:
          name: TripHub-ipa
          path: build/ipa/*.ipa
          retention-days: 5

      - name: Upload to App Store Connect
        if: inputs.upload
        env:
          KEY_ID: ${{ secrets.APPSTORE_API_KEY_ID }}
          ISSUER_ID: ${{ secrets.APPSTORE_API_ISSUER_ID }}
          KEY_P8: ${{ secrets.APPSTORE_API_KEY_P8 }}
        run: |
          mkdir -p ~/private_keys
          echo "$KEY_P8" > ~/private_keys/AuthKey_$KEY_ID.p8
          xcrun altool --upload-app -f build/ipa/*.ipa -t ios \
            --apiKey "$KEY_ID" --apiIssuer "$ISSUER_ID"
          rm -rf ~/private_keys

      # 실패해도 돌게 한다 — 러너는 매번 새로 생기지만 습관을 들인다
      - name: Clean keychain
        if: always()
        run: security delete-keychain build.keychain || true
```

### 왜 `upload` 를 입력으로 두는가

**업로드는 되돌릴 수 없다.** 같은 빌드 번호를 다시 올릴 수 없고, 올라간 빌드는 지워도
그 번호가 소모된다. 기본값을 `false` 로 두면 **빌드가 되는지 먼저 확인**하고,
`.ipa` 아티팩트를 받아 본 뒤 업로드를 켠다.

### 빌드 번호

`CFBundleVersion` 을 손으로 올리면 **잊어버리고 "이미 존재하는 빌드" 오류를 만난다.**
러너에서 자동으로 채운다.

```yaml
- name: Set build number
  run: |
    agvtool new-version -all ${{ github.run_number }}
  working-directory: ios/App
```

`github.run_number` 는 워크플로 실행마다 1 씩 올라가므로 **중복이 생기지 않는다.**
표시용 `CFBundleShortVersionString`(`1.0.0`)은 사람이 정한다
([`appstore-release.md`](./appstore-release.md) 4-3).

---

## 5. 윈도우에서 Xcode 프로젝트를 고쳐야 할 때

`Info.plist` 는 텍스트라 윈도우에서 편집할 수 있다. 문제는 **`project.pbxproj`** 다 —
Xcode 가 만드는 포맷이고 손으로 고치면 깨지기 쉽다.

| 바꿀 것 | 윈도우에서 되는가 |
|---|---|
| `Info.plist` 키 (권한 문구 · `WKAppBoundDomains` · `LSApplicationQueriesSchemes`) | ✅ 텍스트 편집 |
| `PrivacyInfo.xcprivacy` | ✅ 단, **새 파일은 pbxproj 에 등록해야 번들에 들어간다** (아래) |
| 엔타이틀먼트 (`App.entitlements`) | ✅ 텍스트. **역시 pbxproj 등록 필요** |
| Capacitor 플러그인 추가 | ✅ `npm i` → 러너의 `cap sync` 가 Pod 을 처리한다 |
| 아이콘 교체 | ✅ `ios/App/App/Assets.xcassets/AppIcon.appiconset/` 에 PNG 를 덮어쓴다 |
| **새 소스 파일 · 위젯 타깃 추가** | ❌ **pbxproj 를 고쳐야 한다** |

### 새 파일을 번들에 넣는 두 가지 방법

**`PrivacyInfo.xcprivacy` 가 바로 이 경우다.** 파일만 만들어 두면 Xcode 프로젝트가
모르기 때문에 **번들에 안 들어가고, 업로드하면 "매니페스트 없음" 경고를 받는다.**

| | 방법 | 평가 |
|---|---|---|
| A | **Capacitor 템플릿 자리에 둔다** — `ios/App/App/` 안의 이미 등록된 그룹에 넣고, `cap sync` 가 리소스를 끌고 가게 한다 | 간단하지만 확실하지 않다 |
| B | **러너에서 `xcodeproj` gem 으로 등록한다** — 워크플로에 한 줄 추가 | **권장.** 재현 가능하고 윈도우에서 pbxproj 를 안 만진다 |

```yaml
- name: Register extra resources
  run: |
    gem install xcodeproj --no-document
    ruby -e '
      require "xcodeproj"
      p = Xcodeproj::Project.open("ios/App/App.xcodeproj")
      t = p.targets.find { |x| x.name == "App" }
      f = p.main_group.find_subpath("App", true).new_file("App/PrivacyInfo.xcprivacy")
      t.add_resources([f])
      p.save
    '
```

> **한 번 Xcode 를 쓸 수 있으면 훨씬 쉽다.** 클라우드 맥을 1~2시간 빌려
> 프로젝트 구성(위젯 타깃·엔타이틀먼트·파일 등록)을 한 번에 끝내고 **`ios/` 를 커밋**하면,
> 그 뒤로는 윈도우 + 러너만으로 돌아간다. **초기 구성만 맥이 필요하고 반복 작업은 아니다** —
> 이 문서의 4번 워크플로는 그 상태를 전제한다.

---

## 6. 스크린샷 — 러너에서 찍어 내려받기

[`appstore-listing.md`](./appstore-listing.md) 3번은 맥에서 `xcrun simctl` 로 찍는 절차다.
윈도우에는 시뮬레이터가 없으니 **그 작업도 러너에서 한다.**

```yaml
# 별도 워크플로로 둔다 — 시크릿이 필요 없고 (서명 없이 시뮬레이터로 돌린다)
# 자주 다시 찍게 되므로 릴리스 빌드와 섞지 않는다.
- name: Shoot screenshots
  run: |
    xcrun simctl boot "iPhone 16 Pro Max"
    xcodebuild -workspace ios/App/App.xcworkspace -scheme App \
      -destination 'platform=iOS Simulator,name=iPhone 16 Pro Max' \
      -derivedDataPath dd build
    xcrun simctl install booted dd/Build/Products/Debug-iphonesimulator/App.app
    xcrun simctl launch booted kr.dhub.triphub
    # 화면을 옮기며 찍는다 (아래 주의 참고)
    xcrun simctl io booted screenshot shots/01-settle.png
- uses: actions/upload-artifact@v4
  with: { name: screenshots, path: shots/ }
```

**여기에 두 가지 문제가 있다.**

| 문제 | 대응 |
|---|---|
| **화면 이동을 사람이 못 한다.** 러너에는 화면이 없어서 탭을 눌러 가며 찍을 수 없다 | 앱을 **URL 로 열어 화면을 옮긴다** — `xcrun simctl openurl booted https://trip.d-hub.kr/t/{id}/settle`. 플레이에서 `am start` 로 한 것과 같은 방식이고, **같은 함정이 있다**: 이미 열린 URL 이면 화면이 안 바뀐다 → `?v=1` 처럼 쿼리를 달아 확실히 이동시킨다 ([`play-twa.md`](./play-twa.md) 5-1) |
| **심사 계정으로 로그인해야 한다** | 자격증명이 러너 로그·아티팩트에 남지 않게 한다. 스크린샷 워크플로에 시크릿을 쓰는 순간 3-1 의 규칙이 여기도 적용된다 |

> **로그인과 데모 데이터 때문에 자동화가 번거롭다.** 스크린샷은 **한 번 찍어 저장소에 넣고
> 끝나는 작업**이므로, 클라우드 맥을 1시간 빌려 손으로 찍는 것이 결과적으로 빠를 수 있다.
> `gen-store-assets.mjs` 머리말의 판단과 같다 — *"사람이 한 번 만들어 결과물을 저장소에 넣는 용도"*.
>
> 어느 쪽이든 **찍은 그림을 눈으로 확인한다.** 규격 검사는 내용이 맞는지 알려주지 않는다.

찍은 뒤 **알파 채널 제거**는 윈도우에서 한다 — `prep-store-screenshots.mjs` 에
`--ios` 플래그를 추가하는 작업이 남아 있다 ([`appstore-listing.md`](./appstore-listing.md) 3번).

---

## 7. 윈도우에서 못 하는 것 (정직하게)

러너로 덮을 수 없는 것이 있다. **미리 알고 계획에 넣는다.**

| | 왜 | 어떻게 |
|---|---|---|
| **실기 확인** | 시뮬레이터에는 토스·카카오톡·카카오맵이 없다. 딥링크가 "앱이 없을 때" 와 구분되지 않는다 | **TestFlight 로 내 아이폰에 설치해 확인한다.** 기기 등록이 필요 없다 ([`appstore-identifiers.md`](./appstore-identifiers.md) 5-4) — 아이폰이 있으면 이게 답이다 |
| **푸시 알림 확인** | 시뮬레이터는 APNs 토큰을 받지 못한다(iOS 16+ 는 일부 가능하지만 신뢰할 수 없다) | TestFlight + 실기 |
| **Xcode GUI 가 필요한 초기 구성** | 위젯 타깃 추가 · Capability 체크 | 클라우드 맥 1~2시간 → `ios/` 커밋 (5번) |
| **아이폰이 아예 없을 때** | | 심사자가 거부 통지로 알려주는 것 외에 방법이 없다 — **아이폰 없이 iOS 앱을 내는 것은 권하지 않는다.** 중고 기기라도 하나 확보한다 |

> **이것이 "출시 전에 정해야 할 것" 이다.** 아이폰이 없으면 [`appstore-release.md`](./appstore-release.md)
> 7번 체크리스트의 "실기 확인" 6항목을 아무도 하지 않은 채 제출하게 된다.
> 플레이 때는 에뮬레이터로 주소창까지 확인했지만([`play-emulator.md`](./play-emulator.md)),
> iOS 는 **딥링크와 카카오 로그인 왕복이 시뮬레이터에서 검증되지 않는다.**

---

## 8. 순서 (여기부터 하면 된다)

### 1단계 — 윈도우에서만 (맥 불필요)

- [ ] Apple Developer Program 등록 ($99) · App ID 등록 ([`appstore-identifiers.md`](./appstore-identifiers.md))
- [ ] App Store Connect 앱 레코드 생성 (SKU `kr.dhub.triphub`)
- [ ] 등록정보 문구·저작권 입력 ([`appstore-listing.md`](./appstore-listing.md))
- [ ] `/support` 페이지 + `/.well-known/apple-app-site-association` 라우트 → `npm run deploy`
- [ ] `viewportFit: 'cover'` · 입력칸 16px ([`appstore-release.md`](./appstore-release.md) 3-6)
- [ ] Capacitor 설치 · `npx cap add ios` · `capacitor.config.ts`
- [ ] `Info.plist` · `PrivacyInfo.xcprivacy` 작성 · 1024 아이콘
- [ ] **`ios/` 커밋**

### 2단계 — 러너로 빌드만 (시크릿 불필요)

- [ ] `ios-release.yml` 추가, 먼저 **`CODE_SIGNING_ALLOWED=NO`** 로 (3-4)
- [ ] 빌드 통과까지 반복 — 여기서 Capacitor 구성 문제를 다 잡는다

### 3단계 — 맥이 한 번 필요할 수 있는 구간

- [ ] Distribution 인증서 CSR (키체인 필요) · 또는 클라우드 맥
- [ ] 프로젝트 구성 마무리 → `ios/` 커밋 (5번)

### 4단계 — 서명·업로드

- [ ] Environment `ios-release` + 시크릿 7개 (3-2)
- [ ] 서명 빌드 → `.ipa` 아티팩트 확인 (`upload: false`)
- [ ] `upload: true` → App Store Connect 처리 대기
- [ ] TestFlight 내부 테스트 → **실기 확인 6항목** (7번)
- [ ] 심사 제출 ([`appstore-review-notes.md`](./appstore-review-notes.md) 5번 마지막 확인)
