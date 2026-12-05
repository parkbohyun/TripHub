# 앱 액세스 권한 (App access)

Play Console → **앱 콘텐츠 → 앱 액세스 권한** 에 넣는 내용.

플레이는 이 정보를 **영어로** 요구하고, **업데이트를 낼 때마다 같은 정보로 심사**한다.
그래서 심사 계정의 비밀번호를 바꾸면 여기도 같이 고쳐야 한다 — 안 고치면 다음 업데이트가
"로그인 불가" 로 거부된다.

## 무엇을 고르는가

**"모든 기능을 제한 없이 사용할 수 있는 것은 아닙니다"** 를 고른다.
이 앱은 로그인 없이는 랜딩·개인정보처리방침 외에 아무 화면도 열리지 않는다.

그다음 **안내 추가** 를 눌러 아래 칸을 채운다.

| 칸 | 넣을 것 |
|---|---|
| 이름 (Name) | `Reviewer sign-in (all features)` |
| 사용자 이름 (Username) | `node scripts/set-review-login.mjs` 에서 정한 아이디 |
| 비밀번호 (Password) | 그때 정한 비밀번호 — **사람이 직접 입력** |
| 기타 정보 | 아래 영문 블록 |

> **비밀번호는 이 파일에도, 저장소 어디에도 두지 않는다.** Console 의 비밀번호 칸과
> 비밀번호 관리자에만 둔다. 서버에는 scrypt 해시만 저장된다.

**카카오 계정을 심사자에게 주지 않는다.** 카카오 로그인은 심사자가 쓸 수 없다 —
구글 데이터센터에서 접속하면 카카오가 새 기기로 보고 추가 인증(문자·이메일 코드)을 요구할 수
있고, 그러면 심사자는 로그인 자체를 못 한다. 그래서 앱 안에 **심사용 로그인 경로**를 따로 뒀다.

## 기타 정보 (그대로 붙여넣기)

**이 칸은 500자 제한**이다. 아래는 410자로, 줄바꿈을 CRLF 로 세도(418자) 여유가 있다.
`node scripts/check-store-text.mjs` 로 검사한다.

들어갈 것을 고른 기준: **심사자가 못 들어오면 나머지는 의미가 없다.** 그래서
"카카오 버튼을 쓰지 말라" 와 로그인 3단계를 먼저 넣고, 나머지는 잘라냈다.
결제·위치 설명은 데이터 보안 폼과 스토어 등록정보에 이미 신고돼 있으므로 한 줄로 줄였다.

<!-- store-text: 앱 액세스 권한 – 기타 정보 limit=500 -->
```
UI is Korean only. Do NOT use the yellow Kakao button - it needs a Korean Kakao account.

1. Launch the app, tap the yellow button "카카오로 시작하기".
2. Tap the small underlined link at the bottom: "심사용 로그인".
3. Enter the username and password above, tap "로그인".

Bottom tabs, left to right: Home / Itinerary / Map / Expenses / Settlement.
"+ 새 여행 만들기" creates a trip (name only).
No payments. No location permission.
```

### 심사에서 더 물어보면 (칸 제한 없는 답변용)

거부 통지나 정책팀 문의에 답할 때 쓸 긴 설명. **Console 칸에는 넣지 않는다.**

```
- Itinerary ("일정"): type a place name in the search box to add a stop.
- Map ("지도"): shows the added stops in order with travel time estimates.
- Expenses ("지출"): record who paid and who shares the cost.
- Settlement ("정산"): shows who owes whom, minimising the number of transfers.
- "관리" (Manage), top right of a trip: members, invite links, trip settings.

The app does not process payments. On the Settlement tab a button may open the
external Toss app with an account number and amount pre-filled. The app never
charges anything and never handles card or banking credentials; the transfer
happens entirely inside the other app, and nothing happens if Toss is not
installed.

The app never requests location permission. Stored coordinates come only from
places the user searched for and picked.

Account deletion is available in the app: "설정" (Settings) in the top right of
the trip list, then "계정 삭제" (Delete account) at the bottom.

Privacy policy: https://trip.d-hub.kr/privacy
```

## 심사 계정 준비 — 사람이 하는 일

**터미널에서 직접** 실행한다 (비밀번호 입력을 감추려면 TTY 가 필요하다).

```powershell
node scripts/set-review-login.mjs
```

아이디와 비밀번호를 물어보고, scrypt 해시를 NAS `.env` 에 넣고, 재시작한 뒤
**실제로 로그인 요청을 보내 확인**한다. 확인 항목은 세 가지다 —
틀린 비밀번호가 401 인지, 맞는 비밀번호가 200 인지, 세션 쿠키가 실제로 발급되는지.
여기까지 통과해야 "됐다" 고 말할 수 있다.

- 비밀번호는 **12자 이상**. 아이디가 하나로 고정돼 있어 공격자는 비밀번호만 노린다.
- 명령줄 인자로는 받지 않는다 — 셸 히스토리와 `ps` 에 남는다.
- 상태 확인: `--show` · 끄기: `--off`

그다음 심사자가 **텅 빈 목록**을 보지 않게 해 둔다. 심사용 로그인으로 한 번 들어가
여행 하나를 만들거나, `[데모]` 여행에 심사 계정을 멤버로 넣는다.

## 이 경로의 보안 (심사에서 물어볼 수 있다)

| | |
|---|---|
| 가입 경로 | **없음.** 계정은 `.env` 에 설정된 하나뿐이다 |
| 저장 형태 | scrypt 해시 (`scrypt:N:r:p:salt:key`). 원문은 저장하지 않는다 |
| 실패 제한 | IP당 5회 / 전체 100회 실패 시 15분 잠금 |
| 오류 문구 | 아이디·비밀번호 중 무엇이 틀렸는지 구분하지 않는다 |
| 꺼진 상태 | 환경변수가 없으면 라우트는 **404**, 화면에도 입구가 없다 |
| 권한 | 일반 사용자와 동일 — 기능 제한이 없다(그래서 심사에 유리하다) |

`kakao_id` 에는 예약 음수 `-5001` 을 쓴다. 활성 사용자에게 `kakao_id` NOT NULL 을
요구하는 제약이 있고(탈퇴 처리가 이 컬럼을 NULL 로 만든다), 음수는 카카오가 발급하지 않아
실제 사용자와 충돌하지 않는다.

> **출시 후 이 기능을 끌지 여부**: 업데이트를 낼 때마다 심사자가 다시 로그인하므로
> **켜 둔 채로 두는 편이 맞다.** 끄면 다음 업데이트가 "로그인 불가" 로 거부된다.
