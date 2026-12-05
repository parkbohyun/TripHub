# 에뮬레이터에서 TWA 확인하기

실기가 없을 때 `.aab` 를 올리기 전에 **주소창이 사라지는지**(= Digital Asset Links 검증이
실제로 통하는지) 확인하는 절차.

> **시스템 이미지 선택이 핵심이다.** TWA 는 Chrome 이 있어야 전체화면으로 열린다.
> Chrome 이 없는 AOSP 이미지에서는 **항상 주소창이 보여서** 지문이 맞는지 틀리는지 구분할 수 없다.
> → `google_apis_playstore` 이미지를 쓴다 (Chrome + Play 스토어 포함).

## 0. 설치 (한 번만)

`bubblewrap` 이 받아둔 SDK 에 에뮬레이터와 이미지만 추가한다 — 약 1.5GB.

```bash
S="$HOME/.bubblewrap/android_sdk"
export JAVA_HOME="/c/Program Files/Java/jdk-17"

yes | "$S/tools/bin/sdkmanager.bat" --sdk_root="$S" \
  "emulator" "system-images;android-34;google_apis_playstore;x86_64"
```

`platform-tools`(adb) · `tools`(sdkmanager, avdmanager) 는 이미 있다.

## 1. AVD 만들기

```bash
S="$HOME/.bubblewrap/android_sdk"
export JAVA_HOME="/c/Program Files/Java/jdk-17"

echo no | "$S/tools/bin/avdmanager.bat" create avd \
  -n triphub -k "system-images;android-34;google_apis_playstore;x86_64" -d pixel_3a
```

`-d pixel_3a` — 실제 폰과 비슷한 화면 비율(1080×2220). 지도·정산 화면이 세로로 긴 레이아웃이라
태블릿 프로필로 보면 실제와 다르게 보인다.
이 SDK 의 기기 목록에는 **`pixel_6` 가 없다** — `avdmanager list device` 로 확인하고 고른다.

### 만든 직후 반드시 고칠 것 — `image.sysdir.1`

`avdmanager` 는 이 경로를 `android_sdk\system-images\…` 로 적는다. 그런데 에뮬레이터는
자기 위치(`android_sdk/emulator/`)로 SDK 루트를 스스로 추론하므로 둘이 겹쳐
`android_sdk\android_sdk\system-images\…` 를 찾다가 부팅에 실패한다.

```
FATAL | Broken AVD system path. Check your ANDROID_SDK_ROOT value [...]
```

`ANDROID_SDK_ROOT` 를 바꿔도 **무시된다.** config 를 고쳐야 한다 —
`~/.android/avd/triphub.avd/config.ini` 에서 `android_sdk\` 접두어를 지운다.

```
image.sysdir.1 = system-images\android-34\google_apis_playstore\x86_64\
```

## 2. 실행

```bash
"$S/emulator/emulator.exe" -avd triphub -no-snapshot-load &
"$S/platform-tools/adb.exe" wait-for-device
"$S/platform-tools/adb.exe" shell getprop sys.boot_completed   # 1 이 나오면 부팅 완료
```

Windows 에서 가상화(WHPX)가 꺼져 있으면 아주 느리다. `-gpu host` 를 붙이면 렌더가 빨라진다.
`-gpu swiftshader_indirect`(소프트웨어 렌더)로도 **TWA 확인은 문제없이 된다** — 느릴 뿐이다.

## 2-1. Chrome 첫 실행을 먼저 끝낸다 ← 안 하면 TWA 가 죽는다

새 이미지의 Chrome 은 첫 실행 안내(FirstRunActivity)와 알림 안내 대화상자를 띄운다.
이 상태에서 TWA 를 실행하면 **스플래시에서 멈추고** 커스텀 탭 프로세스가 그냥 죽는다:

```
D TwaLauncher: Launching Trusted Web Activity.
W ActivityTaskManager: Force removing ActivityRecord{… TranslucentCustomTabActivity …}: app died, no saved state
```

크래시 로그도 남지 않아 원인이 안 보인다. **앱 문제가 아니다** — Chrome 을 먼저 한 번 열어
안내를 모두 넘긴 뒤 TWA 를 실행하면 정상 동작한다.

```bash
A="$S/platform-tools/adb.exe"
"$A" shell am start -a android.intent.action.VIEW -d https://trip.d-hub.kr/ com.android.chrome
# 화면을 보면서 "Use without an account" → "No thanks" 를 눌러 안내를 끝낸다
"$A" exec-out screencap -p > /tmp/chrome.png
```

## 3. Chrome 버전 확인 — TWA 는 Chrome 72+ 필요

```bash
"$S/platform-tools/adb.exe" shell dumpsys package com.android.chrome | grep versionName | head -1
```

이미지에 든 Chrome 이 오래됐으면 Play 스토어에서 업데이트한다(구글 로그인 필요).
**Chrome 이 없으면** TWA 검증을 확인할 수 없다 — 이미지를 잘못 고른 것이다.

## 4. 설치

```bash
cd ~/twa-triphub
"$S/platform-tools/adb.exe" install -r app-release-signed.apk
```

`bubblewrap install` 도 되지만 adb 를 직접 쓰면 어느 단계에서 실패했는지 분명하다.

## 5. 확인할 것

| 확인 | 통과 기준 | 결과 (2026-08-04, Android 14 · Chrome 113) |
|---|---|---|
| 앱 서랍 아이콘 이름 | **TripHub** | ✅ `TripHub` + 가방 아이콘 |
| 앱 실행 | **주소창이 보이지 않는다** ← 이게 핵심 | ✅ 전체화면 |
| 같은 오리진 이동 (개인정보처리방침) | 주소창 없이 유지 | ✅ |
| 카카오 로그인 | 커스텀 탭으로 열렸다가 앱으로 복귀 | ✅ `accounts.kakao.com` 은 주소창 있는 탭 — **정상** |
| 권한 목록 | 위치 권한 없음 | ✅ `POST_NOTIFICATIONS` 만 |
| 알림 권한 · 지도 탭 | 실제 동작 | ⬜ 로그인이 필요해 실기에서 확인 |

검증 통과의 근거는 로그에도 남는다 — 이 줄이 보이면 Digital Asset Links 가 통한 것이다.

```
I TWAConnectionPool: Found kr.dhub.triphub.DelegationService to handle request for https://trip.d-hub.kr/
```

> **외부 오리진은 주소창이 보이는 게 맞다.** 카카오 로그인(`accounts.kakao.com`)처럼
> `assetlinks.json` 범위 밖으로 나가면 커스텀 탭이 URL 을 보여준다. 이건 실패가 아니라
> 사용자가 어디에 로그인 정보를 넣는지 알 수 있게 하는 설계다.

> 에뮬레이터 로케일이 en-US 이면 한국어 페이지에 **Chrome 번역 바**가 뜬다.
> 한국어 기기에서는 나오지 않는다 — 앱 문제가 아니다.

### 주소창이 보이면

Digital Asset Links 검증 실패다. 순서대로 확인한다.

```bash
# 1) 서버가 지문을 내려주는지
curl -s https://trip.d-hub.kr/.well-known/assetlinks.json

# 2) APK 서명 지문이 그 목록에 있는지
keytool -printcert -jarfile app-release-signed.apk | grep SHA256

# 3) 구글 검증 API 로 교차 확인
curl -s "https://digitalassetlinks.googleapis.com/v1/statements:list?source.web.site=https://trip.d-hub.kr&relation=delegate_permission/common.handle_all_urls"

# 4) 기기 쪽 검증 로그
"$S/platform-tools/adb.exe" logcat -d | grep -iE "OriginVerifier|digital.?asset|TWA"
```

Chrome 은 검증 결과를 캐시한다. 지문을 고친 직후라면 Chrome 데이터를 지우고 다시 연다.

```bash
"$S/platform-tools/adb.exe" shell pm clear com.android.chrome
```

## 알아둘 것

- **에뮬레이터에서 카카오 로그인**은 되지만, 카카오톡 앱이 없으므로 웹 로그인으로만 진행된다.
  실기에서는 카카오톡 앱으로 넘어가는 경로가 하나 더 있어 그건 따로 확인해야 한다.
- **웹 푸시**는 에뮬레이터에서도 동작하지만 구글 계정 로그인이 필요하다.
- 에뮬레이터를 지울 때: `"$S/tools/bin/avdmanager.bat" delete avd -n triphub`
