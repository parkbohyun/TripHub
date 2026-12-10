# 앱 액세스 권한 (App access)

Play Console → **앱 콘텐츠 → 앱 액세스 권한** 에 넣는 내용.

플레이는 이 정보를 **영어로** 요구하고, **업데이트를 낼 때마다 같은 정보로 심사**한다.
그래서 심사 계정의 비밀번호를 바꾸면 여기도 같이 고쳐야 한다 — 안 고치면 다음 업데이트가
"로그인 불가" 로 거부된다.

## 무엇을 고르는가

**"모든 기능을 제한 없이 사용할 수 있는 것은 아닙니다"** 를 고른다.
이 앱은 로그인 없이는 소개 페이지·개인정보처리방침·지원·계정 삭제 외에 아무 화면도 열리지 않는다.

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
UI is Korean only. Do NOT use the yellow round Kakao button - it needs a Korean Kakao account.

1. Launch the app. On the intro screen, tap "이메일로 새 계정 만들기".
2. At the bottom of that screen, tap "로그인".
3. At the bottom of the next screen, tap "심사용 로그인".
4. Enter the username and password above, tap "로그인".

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

그다음 심사자가 **텅 빈 목록**을 보지 않게 해 둔다.

```bash
# NAS 에서 실행 (SSH 로컬 포워딩이 안 되므로 DB 작업은 NAS 위에서 한다)
ssh … "cd /volume1/docker/triphub/current && \
       set -a && . /volume1/docker/triphub/.env && set +a && \
       /var/packages/Node.js_v18/target/usr/local/bin/node \
       scripts/seed-demo.mjs --create --owner -5001"
```

`--owner -5001` 이 **심사 계정을 소유자로** 만든다. 빼면 `kakao_id > 0` 인 첫 실제
사용자가 소유자가 되어 **심사자에게는 목록이 비어 보인다** — 기본 조회가 음수 대역을
제외하기 때문이다(그 대역이 스크립트 전용이라서).

만들어지는 것 (2026-12-08 운영 적용 완료):

| 여행 | 성격 | 상태 |
|---|---|---|
| `[데모] 오사카 3박4일` | 해외 · 진행 중(오늘이 2일차) | 일정 8건 · 지출 9건 · 정산 순잔액 합계 0 |
| `[데모] 부산 2박3일` | 국내 · 다가오는 여행 | 일정 9건(좌표 9건 확인) · 지도 동선 화면용 |

둘 다 멤버 4명(심사 계정 + 데모 멤버 3명)이고, `--create` 는 **먼저 지우고 다시 만든다**
(`remove()` 가 이름으로 찾아 지운다). 그래서 몇 번 돌려도 운영 카운트가 늘지 않는다 —
실행 전후로 여행 6 · 지출 41 · 사용자 17 이 그대로여야 한다.

## 이미 제출한 심사 계정을 바꿀 때

심사용 로그인은 **아이디·비밀번호 한 쌍만** 둔다(`REVIEW_LOGIN_ID` / `REVIEW_LOGIN_HASH`).
그래서 교체하는 순간 **옛 자격증명은 즉시 죽는다** — 심사가 진행 중일 때 바꾸면 그 심사가
"로그인 불가" 로 거부된다. **심사 중이 아닌 때에 바꾼다.**

순서를 지킨다. 서버와 Console 중 어느 쪽을 먼저 바꿔도 그 사이에는 둘이 어긋나므로,
**간격을 짧게** 두고 마지막에 실제 로그인으로 확인하는 것이 핵심이다.

1. **서버를 바꾼다** — 터미널에서 직접(TTY 필요):

   ```powershell
   node scripts/set-review-login.mjs
   ```

   아이디에 새 값(예: `dhub@d-hub.kr`)을 넣는다. 아이디는 **공백 없는 한 줄**이면 되고
   이메일 형식이어도 상관없다 — 메일을 보내지 않으므로 수신 가능한 주소일 필요도 없다.
   비밀번호는 12자 이상. 스크립트가 끝에서 401/200/쿠키 세 가지를 직접 확인한다.

2. **Play Console 을 고친다** — 앱 콘텐츠 → **앱 액세스 권한** → `관리` →
   기존 안내 항목의 **연필(수정)** → `사용자 이름`·`비밀번호` 를 새 값으로 교체 →
   **저장**. 항목을 지우고 새로 만들 필요는 없다. 이름(`Reviewer sign-in (all features)`)과
   기타 정보는 그대로 둔다.

3. **새 값으로 실제 로그인해 본다** — 앱(또는 `https://trip.d-hub.kr/login/email` 의
   `심사용 로그인`)에서 직접 들어가, 여행 목록에 `[데모]` 두 건이 보이는지까지 본다.
   자격증명이 맞는 것과 **심사자가 볼 화면이 비어 있지 않은 것**은 다른 문제다.

4. **새 버전을 올린다** — 앱 액세스 권한은 저장 시점에 바로 반영되지만, 심사는 버전 단위로
   돈다. 이미 심사가 끝난 버전에 대고 고쳐도 다음 심사부터 적용된다.

> 바꾼 아이디·비밀번호는 **비밀번호 관리자에만** 둔다. 이 파일과 저장소에는 넣지 않는다.
> 서버에는 scrypt 해시만 남고, `--show` 로도 해시 앞 12자만 보인다.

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
