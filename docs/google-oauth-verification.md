# 구글 OAuth 앱 심사 — 반송 사유와 대응 (2026-12-11)

> 대상: Google Cloud Console 의 TripHub OAuth 클라이언트 (구글 로그인).
> 코드 작업은 끝났다. **남은 것은 콘솔에서 주소 한 칸을 바꾸고 다시 제출하는 것뿐이다** (§3).

## 1. 무엇을 지적받았나

| # | 구글이 보낸 문구 | 뜻 |
|---|---|---|
| 1 | 로그인 페이지가 홈페이지보다 먼저 표시됩니다 | 심사자가 **앱 홈페이지로 등록된 주소**를 열었더니 로그인 화면이 나왔다 |
| 2 | 홈페이지에 앱의 목적에 관한 설명이 없습니다 | 그 주소에 "이 앱이 무엇을 하는지" 가 없다 |

구글이 앱 홈페이지에 요구하는 것은 셋이다
([brand verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/brand-verification)):

1. **로그인 없이 열린다** — "publicly accessible, and not just accessible to your site's logged-in users"
2. **앱의 기능을 설명한다** — 심사 중인 앱과의 관련성이 분명해야 한다
3. **같은 도메인의 개인정보처리방침으로 연결된다** — "hosted within the same domain as your application's home page"

## 2. 왜 걸렸고, 무엇을 고쳤나

`https://trip.d-hub.kr/` 은 **비로그인 상태에서 로그인 화면**이다 (`src/app/page.tsx` 의 `Landing`).
그건 의도한 것이다 — 로그인하러 온 사람이 버튼까지 가는 길을 막지 않으려고 제품 설명을
전부 걷어냈고, 그때 "설명이 다시 필요해지면 **소개 페이지**에 둔다" 고 정해 두었다
(`src/components/sign-in-screen.tsx` 주석). 그 소개 페이지가 없어서 1·2 번을 동시에 맞았다.

| 한 일 | 파일 |
|---|---|
| **소개 페이지 신설** — `https://trip.d-hub.kr/about`. 로그인 없이 열리고, 기능·로그인 방식·받는 정보·계정 삭제·운영 주체를 적고, `/privacy` 로 연결한다 | `src/app/about/page.tsx` |
| **이 페이지만 색인 허용** — 루트 레이아웃은 `robots: index:false` 다. 여행 내부 화면은 계속 막혀 있다 | 같은 파일의 `metadata.robots` |
| 로그인 화면 아래에 **`서비스 소개` 링크** 추가 — 루트로 들어온 사람도 설명으로 갈 수 있다 | `src/components/sign-in-screen.tsx` |
| 스모크 검사 4개 추가 — 비로그인 열람 · 방침 링크 · `openid profile` 명시 · 색인 허용 | `scripts/smoke-e2e.mjs` |
| 회사 홈(`d-hub.kr`)에 **제품 섹션**(`#product`) 추가 → `/about` 으로 보낸다 | `dhub-site/src/components/Product.astro`, `src/i18n/ui.ts`, `src/layouts/HomePage.astro` |

**홈페이지를 `d-hub.kr` 쪽에 두지 않은 이유**: 구글은 방침이 홈페이지와 **같은 도메인**에
있을 것을 요구하는데, TripHub 의 방침은 `trip.d-hub.kr/privacy` 다. 홈페이지만 `d-hub.kr`
로 옮기면 호스트가 갈라진다. 회사 홈의 제품 섹션은 **들어오는 길**이지 심사에 내는 주소가
아니다.

## 3. 콘솔에서 할 일 (배포 후)

Google Cloud Console → **API 및 서비스 → OAuth 동의 화면 / 브랜딩**

| 칸 | 넣을 값 |
|---|---|
| 애플리케이션 홈페이지 | `https://trip.d-hub.kr/about` ← **이 칸이 반송 사유다** |
| 개인정보처리방침 링크 | `https://trip.d-hub.kr/privacy` |
| 서비스 약관 링크 | 비워 둔다 (별도 약관 페이지가 없다. 있는 척 적으면 404 로 되돌아온다) |
| 승인된 도메인 | `d-hub.kr` (하위 도메인을 포함한다) |

**순서가 중요하다.** 배포(`npm run deploy`)로 `/about` 이 실제로 200 을 주는 것을 확인한 뒤에
제출한다 — 심사자는 제출 직후에 연다. 확인 명령:

```sh
curl -sI https://trip.d-hub.kr/about          # 200
curl -s  https://trip.d-hub.kr/about | grep -o 'content="index, follow"'
```

> 구글 로그인 scope 는 `openid profile` 뿐이다. **민감한 범위가 아니라서** 심사는 브랜드
> 확인(홈페이지·로고·방침)만 본다 — 기능 시연 영상이나 범위 사유서는 필요 없다.
> scope 에 `email` 이나 Gmail·Drive 를 더하면 그때부터 심사 종류가 달라진다.
