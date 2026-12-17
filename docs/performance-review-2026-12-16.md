# TripHub 성능 검토 — 2026-12-16

> **⚠ 실측 완료 (2026-12-17). 이 문서의 순위는 두 번 틀렸고, 지금 세 번째가 맞다.**
> 운영 NAS 에서 직접 쟀더니 **거의 모든 항목의 효과가 측정 한계 수준**이었고,
> **단 하나(P9 `prepare`)만 큰 차이를 냈다.** 아래 "실측 결과" 절이 숫자이고,
> 본문의 P1~P12 서술은 **측정 전 추정**이다 — 그대로 믿지 마라.
>
> **적용 완료:** P1·P2·P3·P4·P5·P6·P7·P9·P10·P11.
> 검증: `typecheck` 통과 · 테스트 766개 통과 · 프로덕션 빌드 성공.
> **안 한 것:** P8 — **실측으로 기각됐다**(지우라던 인덱스가 8,046회 쓰이고 있었다) · P12(효과 작음).

---

## 실측 결과 — 운영 NAS, 2026-12-17

측정 방법: `scripts/rtt-probe.mjs` 를 NAS `current/scripts/` 로 복사해
`/var/packages/Node.js_v18/.../node` 로 실행. 표본 120회, p50 기준.
**운영과 같은 좌표(`127.0.0.1:5433`)** 라 프로브가 루프백 경로로 판정했다.

### 1. 왕복 지연 — 예상대로 매우 싸다

```
TCP 연결 (바닥값)              p50 0.79~0.91ms
SELECT 1                      p50 0.50~0.83ms
```

루프백 추정(0.1~0.3ms)보다는 느렸지만 **같은 자릿수**다. Docker 포트 공개가
userland proxy 를 거쳐서로 보인다. 결론은 안 바뀐다 — **왕복은 싸다.**

### 2. `prepare` — 이번 검토에서 **유일하게 큰** 항목

```
                          prepare:false   prepare:true    차이
SELECT 1                      1.062ms       0.623ms      −41%
changeStamp (폴링 쿼리)          3.331ms       1.214ms      −64%  ← 2.7배
```

**`changeStamp` 가 2.7배 빨라진다.** 서브쿼리 여덟 개짜리라 플래닝 비용이 크고,
그게 **5초마다 사용자마다** 새로 들던 것이다. 두 측정([2]·[4])이 독립적으로 같은
방향을 가리킨다. 그리고 이 이득은 **데이터 양과 무관하다** — 플래닝 비용이니까.

→ P9 가 실제 1순위였다. 문서에서는 6순위로 적혀 있었다.

### 3. 데이터 양 — **내 추정이 25배 틀렸다**

```
expense_shares   245행 (전체)      expenses    58행      bookings     5행
가장 큰 여행: 지출 19건 · 분담 74행 · 예약 1건
```

P1 절에 "지출 200건 · 분담 1,200행 = 1,600행" 이라고 썼다. **가정이라고 명시하긴
했지만 실제와 25배 차이**다. 그래서:

```
expense_shares 전체 읽기        1.968ms
base_currency 1컬럼 읽기        1.587ms
차이                           0.38ms   ← P1 의 "읽는 양" 근거가 거의 0이다
listBookings (인덱스 없음)       1.285ms  ← 5행짜리 순차 스캔은 공짜다
```

**P1 과 P3 의 측정된 효과는 현재 데이터에서 사실상 0이다.**

### 4. 왕복 묶기 — 작지만 실재

```
독립 쿼리 7개  순차 7.64ms → Promise.all 6.18ms   (1.2배)
```

단, 이 측정은 **신뢰도가 낮다.** 프로브가 `max: 1` 풀을 쓰므로 `Promise.all` 도
커넥션 하나를 공유해 파이프라이닝된다. 실제로 두 번 돌렸더니 한 번은 병렬이
**더 느리게** 나왔다(8.53 vs 8.12). 실제 앱(풀 8)에서는 더 벌어지겠지만
**그 수치는 재지 못했다.**

### 그래서 실제 순위

| 순위 | 항목 | 측정된 효과 |
|---|---|---|
| **1** | **P9 `prepare: true`** | `changeStamp` **2.7배** · 데이터 양 무관 |
| 2 | P5 폴링 백오프 | 위 효과 × 빈도. 틱당 쿼리 3개를 5초→최대 40초 간격으로 |
| 3 | P2·P6 왕복 묶기 | 왕복당 ~0.5ms → `getSettlement` 10→3 에서 ~3.5ms |
| — | P1 · P3 | **현재 데이터에서 측정 한계 이하.** 아래 단서 참고 |

**P1·P3 을 되돌릴 이유는 없다.** 둘 다 코드가 더 정직해지는 변경이고
(통화 하나 읽으려고 장부를 읽지 않는다 / 조회 조건에 인덱스가 있다), 비용이
0에 가깝다. 다만 **"지금 빨라진다" 고 말하면 거짓**이다 — 데이터가 20~30배
늘었을 때를 위한 보험이다. 그 시점은 `expense_shares` 가 수천 행이 될 때다.

### 못 잰 것

- **`log_min_duration_statement=1000` 로그** — Docker 소켓이 root 전용이고
  `sudo` 가 비밀번호를 요구해 비대화식으로 못 읽었다. 직접 보려면:
  `ssh <nas>` 로 들어가 `sudo /usr/local/bin/docker logs triphub-db | grep duration`.
  다만 **1초 넘는 쿼리가 있을 가능성은 낮다** — 위 측정에서 가장 느린 쿼리가 5ms 다.
- **풀 8에서의 동시성 효과** — 프로브가 `max: 1` 이라 커넥션 경합을 재현하지 못한다.
- (P8 은 이제 쟀다 — 결과는 **기각**이다. P8 절 참고.)

읽은 범위: `src/**` 전체(290개 `.ts`/`.tsx`), `drizzle/*.sql` 25개, `next.config.mjs`,
`public/sw.js`, 그리고 `.next/` 의 실제 빌드 산출물(2026-12-16 01:18 빌드).

## 이 문서가 전제하는 환경

> **2026-12-16 2차 수정.** 초판은 "왕복 횟수가 비용" 을 전제로 순위를 매겼다. 그 뒤
> 배포 토폴로지를 확인했더니 **운영 경로는 루프백**이었다 — 전제가 틀렸다. 아래
> "토폴로지" 절이 그 내용이고, 순위도 그에 맞춰 바꿨다. 초판을 읽은 사람은 **P1 의
> 근거가 "왕복 7회" 에서 "행 1,600개" 로 바뀐 것**과 **P3·P9 가 올라간 것**만 보면 된다.

성능 판단은 환경이 결정한다. 이 앱의 제약은 넷이다.

### 토폴로지 — 운영은 루프백이다

`deploy/nas/docker-compose.yml`, `deploy/nas/run.sh`

```
운영:  NAS 호스트 node 프로세스  →  127.0.0.1:5433  →  Docker 컨테이너 Postgres
       (run.sh:13, compose:3 주석)      (compose:48 — 루프백만 공개)

개발:  Windows node  →  SSH 터널  →  NAS  →  같은 컨테이너
       (.env.local 의 127.0.0.1:15432)
```

**운영에서 웹과 DB 는 같은 기계에 있다.** 그래서 왕복 1회는 네트워크 홉이 아니라
루프백 + Docker 포트 포워딩이다 — 1ms 아래, 아마 0.1~0.3ms 수준이다.

이게 초판과 달라지는 지점이다. **"왕복 7회" 의 절대 비용은 운영에서 작다.** 터널을
통해 개발하면 그 7회가 수십 ms 로 느껴지지만 **그건 개발 머신의 경험이지 사용자의
경험이 아니다.** 순위를 그걸로 매기면 안 된다.

→ 실제 숫자는 `node scripts/rtt-probe.mjs` 로 잰다. **NAS 에서 돌린 값만 운영 값이다**
(스크립트가 터널인지 루프백인지 판별해서 먼저 알려준다).

### 나머지 셋

1. **`max_connections=20`, 컨테이너 `mem_limit: 512m`, NAS 가용 RAM 2.0GB.**
   앱 풀은 운영 8 / 개발 3 (`src/db/index.ts:25`). 왕복 **지연**은 싸도 **커넥션 점유**는
   여전히 비싸다 — 8개뿐이고, 그중 하나를 길게 잡으면 다른 요청이 큐에 선다.
2. **`shared_buffers=128MB`, `work_mem=4MB`** (`docker-compose.yml:31,35`). 작다.
   **순차 스캔과 정렬이 실제로 아프다** — 128MB 캐시를 넘기면 디스크로 내려가고,
   NAS 디스크는 SSD 가 아닐 공산이 크다. 이것 때문에 P3(인덱스)의 비중이 올라간다.
3. **5초 폴링이 모든 여행 화면에 상시로 돈다** (`src/app/t/[id]/layout.tsx:55`).
   사용자 1명당 분당 36개 쿼리. 지연이 아니라 **커넥션 점유와 CPU** 로 아프다.

### 그래서 순위 기준이 바뀌었다

초판: (왕복 횟수 × 호출 빈도)
**수정: (읽는 행 수 × 호출 빈도) + (커넥션 점유 시간 × 동시성)**

왕복을 묶는 일(P1-b, P2, P6)은 **여전히 할 가치가 있다** — 커넥션 점유 시간이 줄고,
개발 경험도 좋아진다. 다만 그건 이제 "큰 효과" 가 아니라 "싸고 확실한 정리" 다.

> **`log_min_duration_statement=1000` 이 이미 켜져 있다**(`docker-compose.yml:43`).
> 1초 넘는 쿼리는 지금도 컨테이너 로그에 쌓이고 있다. 아래 어떤 작업보다 먼저
> `docker logs triphub-db | grep duration` 을 한 번 보라 — **이미 측정된 데이터가 있는데
> 안 보고 있는 것**이다. 거기 뭔가 나오면 이 문서의 순위보다 그게 우선이다.

---

## 요약 — 고칠 순서

효과 칸은 **운영 기준**이다(루프백 전제). 괄호 안은 초판 순위에서 바뀐 것이다.

| # | 항목 | 어디 | 효과 | 난이도 |
|---|------|------|------|--------|
| P1 | `settlementInputs()` — 호출 6곳이 컬럼 1개 쓰려고 행 1,600개를 읽는다 | `repo/trips.ts:514` | 큼 | 낮음 |
| P3 | `trip_id` 인덱스가 없는 테이블 4개 → 순차 스캔 (`shared_buffers=128MB`) | `drizzle/` | 큼 (↑) | 낮음 |
| P4 | 푸시 대상 선별의 N+1 (`getPrefs` 를 사람 수만큼 부른다) | `push.ts:323`, `reminders.ts:82` | 큼 | 낮음 |
| P5 | 5초 폴링에 백오프가 없다 + `visibilitychange` 가 무조건 전체 재렌더 | `poll-refresh.tsx:16,43` | 큼 | 중간 |
| P9 | `prepare: false` — 플래닝을 매번 다시 한다 (지연과 무관하게 아프다) | `db/index.ts:28` | 중간 (↑) | 낮음(검증 필요) |
| P2 | `getSettlement()` 같은 데이터 2번 읽기 (+ 왕복 10회) | `repo/settle.ts:65` | 중간 (↓) | 낮음 |
| P7 | 정적 페이지에 `force-dynamic` + `no-store` | `next.config.mjs:170`, `about/privacy/support` | 중간 | 낮음 |
| P8 | ~~중복 인덱스 3쌍~~ **기각** — 실측 결과 1개는 8,046회 쓰이고 2개는 판정 불가 | `drizzle/0001` | **없음** | — |
| P6 | 독립 쿼리를 `Promise.all` 없이 순차로 기다리는 곳 5군데 | repo 전반 | 작음 (↓) | 낮음 |
| P10 | 무한히 자라는 프로세스 내 Map 3개 | `weather.ts`, `attempt-limit.ts` | 작음(누적) | 낮음 |
| P11 | 쓰지 않는 의존성 `@tanstack/react-query` | `package.json` | 작음 | 낮음 |
| P12 | 코드 분할 0건 (`next/dynamic` 미사용) | 화면 전반 | 작음 | 중간 |

**P2·P6 이 내려간 이유**는 그 둘의 근거가 순수하게 "왕복 횟수" 였기 때문이다. 루프백에서는
왕복 1회가 0.1~0.3ms 라 10회를 3회로 줄여도 1~2ms 다. **P3·P9 가 올라간 이유**는 반대다 —
순차 스캔과 쿼리 플래닝은 **왕복 지연과 무관하게** 서버 CPU 와 I/O 를 먹는다.

P1 은 자리를 지켰지만 **근거가 바뀌었다**: 왕복 7회가 아니라, 문자열 하나를 포맷하려고
지출·분담·결제자 테이블을 통째로 읽는 것이 문제다.

**검토했으나 문제가 아니었던 것**은 맨 뒤 "건드리지 말 것" 절에 적어 둔다. 다음 검토가
같은 곳을 두 번 파지 않게 하려는 것이고, 그중 둘(폴리필 112KB, 홈의 `getTrip` 중복 호출)은
한 번 보면 반드시 고치고 싶어지는 모양이라 특히 근거를 남긴다.

---

## P1. `settlementInputs()` — 가장 큰 단일 항목

`src/server/repo/trips.ts:514-606`

### 무슨 일이 일어나는가

함수 주석은 "정산 입력 데이터를 **한 번에** 읽는다" 인데, 실제로는 **독립된 쿼리 7개를
하나씩 기다린다.**

```
trips (roundingUnit, baseCurrency)      ← :542
trip_members (userId)                   ← :555
trip_pots (ledgerUserId)                ← :560
expenses                                ← :566
expense_payers  ⋈ expenses              ← :575
expense_shares  ⋈ expenses              ← :592
settlements ∪ contributions             ← :598
```

일곱 개 중 **서로를 기다릴 이유가 있는 것은 하나도 없다.** 전부 `ctx.tripId` 만 입력으로
받는다. 왕복이 7번 직렬로 쌓이고, 그동안 풀 커넥션 하나를 계속 잡고 있다.

> **다만 이것 자체는 P1 의 주된 근거가 아니다.** 운영은 루프백이라 왕복 7회가 1~2ms 다
> (위 "토폴로지" 절). 묶을 가치는 있지만 — 커넥션 점유 시간이 줄고 개발도 빨라진다 —
> 그게 이 항목을 1순위로 만든 이유는 아니다. 진짜 이유는 아래다.

### 그런데 진짜 문제는 호출하는 쪽이다

호출 6곳이 **구조분해로 `baseCurrency` 하나만 꺼낸다.**

| 호출 지점 | 쓰는 값 |
|---|---|
| `settle.ts:196` (`addContribution`) | `baseCurrency` |
| `settle.ts:546` (송금 "보냈다" 표시) | `baseCurrency` |
| `settle.ts:624` (송금 "받았다" 확인) | `baseCurrency` |
| `dues.ts:562` (회비 생성) | `baseCurrency` |
| `dues.ts:902` (회비 상태 변경) | `baseCurrency` |
| `dues.ts:1078` (회비 → 정산 반영) | `baseCurrency` |
| `settle.ts:73`, `settle.ts:344` | 전부 (정상) |

`baseCurrency` 는 `trips` 의 `char(3)` 컬럼 하나다. 그걸 읽으려고 **그 여행의 지출 전체 ·
분담 전체 · 결제자 전체를 메모리로 끌어오고 있다.** 그리고 이 여섯 곳은 전부 **쓰기 경로**다 —
회비를 만들 때, 송금을 눌렀을 때, 입금을 확인했을 때. 즉 사용자가 버튼을 누르고 기다리는
바로 그 구간이다.

지출 200건 · 멤버 6명인 여행이면 한 번 누를 때마다 지출 200행 + 분담 1,200행 + 결제자
200행이 왔다 간다. 숫자 하나를 포맷하려고.

**이건 루프백이어도 그대로 아프다.** 1,600행을 읽고 직렬화해 Node 로 넘기고 객체로
만드는 비용은 왕복 지연과 아무 상관이 없다. `shared_buffers` 가 128MB 뿐이라
(`docker-compose.yml:31`) 여행이 몇 개만 활발해도 이 스캔들이 서로의 캐시를 밀어낸다.
그래서 이 항목이 1순위다 — **왕복이 아니라 읽는 양 때문이다.**

### 고치는 법

세 가지를 **전부** 한다. 하나만 해도 효과가 있지만 셋은 서로 다른 것을 고친다.

**(a) 컬럼 하나짜리 함수를 만든다.** 여섯 곳을 여기로 돌린다.

```ts
/** 알림 문구에 금액 단위를 넣을 때만 필요하다 — 정산 입력 전체를 읽지 않는다 */
export const tripCurrency = cache(async (tripId: string): Promise<string> => {
  const [row] = await db
    .select({ baseCurrency: trips.baseCurrency })
    .from(trips).where(eq(trips.id, tripId)).limit(1);
  return row?.baseCurrency ?? 'KRW';
});
```

**(b) 남은 7개를 `Promise.all` 로 묶는다.** `const [trip, memberRows, pot, expenseRows,
payerRows, shareRows, transfers] = await Promise.all([...])`. `payersOf` 맵 구성은 그
다음에 하면 된다 — 지금도 쿼리 결과를 받은 뒤에 하고 있다.

> 커넥션 풀이 8인데 한 요청이 7개를 동시에 잡는 게 괜찮은가 — 괜찮다. 순차로 돌리면
> 커넥션 1개를 7배 긴 시간 동안 잡는다. 풀 점유 시간의 총합(커넥션 × 초)은 거의 같고,
> 사용자가 기다리는 벽시계 시간만 1/7 이 된다. 다만 (c) 를 먼저 하면 동시 7개가 뜨는
> 경로 자체가 2곳으로 줄어든다.

**(c) `cache()` 로 감싼다.** `getTrip`(`trips.ts:216`)과 `requireMember`(`auth.ts:141`)는
이미 그렇게 하고 있고, 그 이유가 주석에 적혀 있다. `settlementInputs` 만 빠져 있다.
정산 화면은 한 요청에서 `getSettlement` 과 `listDues` 쪽 알림 경로가 둘 다 이걸 부를 수
있다. 인자를 원시값(`tripId`)으로 바꿔야 `cache()` 가 먹는다 — `getTripBy` 가 같은 이유로
그렇게 되어 있다(`trips.ts:208-213` 주석).

---

## P2. `getSettlement()` — 왕복 10회, 그중 1회는 이미 읽은 데이터

`src/server/repo/settle.ts:65-108`

```
settlementInputs(ctx)      7회 (P1)
settlements 스냅샷           1회  ← :76
addedAfterFinalize count    1회  ← :85
listContributions(ctx)      1회  ← :106
```

뒤의 셋도 서로 독립이다(`addedRow` 만 `active.length` 를 보는데, 그건
`snapshot` 조회 결과이므로 그 둘만 순서가 있다). `Promise.all` 로 묶으면 3 → 2.

**그리고 `listContributions(ctx)` 는 `settlementInputs` 가 이미 읽은 행을 다시 읽는다.**
`settlementInputs` 의 UNION(`trips.ts:598-606`)이 `contributions` 전체를 가져오지만
`from_user / to_user / amount` 세 컬럼만 남기고, 화면에는 `id · memo · createdBy ·
createdAt` 이 필요해서 다시 부른다. UNION 쪽에 컬럼을 더 실어 한 번에 끝낼 수 있다 —
다만 `settlements` 와 컬럼 수를 맞춰야 하므로 **UNION 을 풀어 두 쿼리를 `Promise.all`
하는 쪽이 읽기 쉽다.** 그러면 `listContributions` 의 결과를 그대로 재사용할 수 있다.

정산 화면(`app/t/[id]/settle/page.tsx:19`)은 페이지 수준에서 `Promise.all` 을 제대로
쓰고 있다. 문제는 그 `Promise.all` 안의 `getSettlement` 하나가 혼자 10번 직렬로 도는
것이다. **페이지가 아니라 repo 가 병목이다.**

---

## P3. `trip_id` 인덱스가 없는 테이블 4개

`drizzle/0000_init.sql`, `0016_dues.sql`

`drizzle/*.sql` 의 `CREATE INDEX` 를 전부 모아 실제 조회 조건과 대조했다. 아래 넷은
`trip_id` 로 거르는데 그 컬럼에 인덱스가 없다 — **매번 순차 스캔이다.**

| 테이블 | 거르는 코드 | 호출되는 화면 |
|---|---|---|
| `bookings` | `repo/bookings.ts:67` `listBookings` | **일정 · 지출 · 예약** 세 화면 전부 |
| `links` | `repo/bookings.ts:480` `listLinks` | 예약·링크 |
| `drink_sessions` | `repo/drinks.ts:48` `listSessions` (+ `drink_rounds` 조인도 여기를 거쳐 간다) | 모임 |
| `invites` | `repo/invites.ts:54` `listInvites` | 멤버 |

`bookings` 가 특히 아프다. PK 는 `id`, 유일 인덱스는 `bookings_item_uniq (item_id)` 뿐이라
(`drizzle/0022_item_booking.sql`) `trip_id` 경로가 전혀 없는데, **일정 화면과 지출 화면이
둘 다 매 요청 이걸 부른다**(`plan/page.tsx:19`, `expense/page.tsx:21`). 폴링으로
`router.refresh()` 가 돌 때마다 또 부른다.

`invites` 는 PK 가 `token` 이다 — 토큰으로 찾는 수락 경로는 빠르지만, 멤버 화면의
"이 여행의 초대 목록" 은 전체 스캔이다.

### 고치는 법

다른 테이블이 이미 쓰고 있는 **부분 인덱스** 형태를 그대로 따른다
(`expenses_alive_idx`, `packing_alive_idx` 와 같은 모양). 살아있는 행만 보므로 인덱스가
작아지고, 조회 조건과 정확히 일치한다.

```sql
CREATE INDEX "bookings_alive_idx" ON "bookings" ("trip_id", "check_in")
  WHERE "deleted_at" IS NULL;
CREATE INDEX "links_trip_idx" ON "links" ("trip_id", "created_at" DESC);
CREATE INDEX "drink_sessions_trip_idx" ON "drink_sessions" ("trip_id", "session_date");
CREATE INDEX "invites_trip_live_idx" ON "invites" ("trip_id")
  WHERE "revoked_at" IS NULL;
```

`bookings_alive_idx` 에 `check_in` 을 넣는 이유: `listBookings` 가
`ORDER BY check_in, name` 이다(`bookings.ts:72`). 두 번째 키까지 맞추면 정렬도 인덱스로
끝난다.

### 덤 — `expense_shares(user_id)` 비대칭

`expense_payers_user_idx (user_id)` 는 있는데 `expense_shares` 쪽에는 없다
(`drizzle/0011_multi_payer_contributions.sql`). 그런데 홈 목록의 "내 잔액"
(`trips.ts:62-64`)은 **양쪽을 대칭으로** 쓴다 — 낸 돈은 `expense_payers`, 쓴 돈은
`expense_shares`, 둘 다 `user_id = m.user_id` 로 건다. 한쪽만 인덱스가 있으면 플래너가
두 서브쿼리를 다르게 푼다.

```sql
CREATE INDEX "expense_shares_user_idx" ON "expense_shares" ("user_id");
```

> **주의**: 스키마(`src/db/schema.ts`)와 마이그레이션 양쪽에 똑같이 넣어야 한다.
> 이 저장소는 부분 인덱스의 이름·조건을 양쪽에서 **문자 단위로 일치시키는** 규칙을
> 쓰고 있다(`schema.ts:413` 의 `contributions_alive_idx` 주석). 어기면
> `drizzle-kit generate` 가 멀쩡한 인덱스를 지웠다 다시 만드는 마이그레이션을 낸다.

---

## P4. 푸시 대상 선별의 N+1

두 군데에서 같은 모양으로 터진다.

### (a) `notifyTrip` — `src/server/push.ts:322-327`

```ts
const allowed: string[] = [];
for (const userId of targets) {
  const prefs = await getPrefs(userId);     // 1인당 쿼리 1개
  if (prefs[input.category]) allowed.push(userId);
}
```

`getPrefs`(`push.ts:240`)는 `notification_prefs` 에서 한 행을 읽는다. 멤버가 6명이면
쿼리 6개가 **순차로** 나간다. `notifyTrip` 은 지출 생성·정산 확정·회비 등 거의 모든
쓰기 뒤에 붙는다.

불행 중 다행은 `pushFireAndForget` 이라 응답을 막지는 않는다는 점이다. 하지만 **풀
커넥션은 똑같이 쓴다** — 사용자가 다음 화면을 여는 그 순간, 방금 누른 버튼의 알림
루프가 커넥션을 6개 연속으로 빌려 쓰고 있다. 풀이 8인 환경에서 이건 보이지 않는 경합이다.

**고치는 법**: 한 번에 읽고 기본값으로 메운다.

```ts
const rows = await db.select().from(notificationPrefs)
  .where(inArray(notificationPrefs.userId, targets));
const prefsOf = new Map(rows.map((r) => [r.userId, r]));
// 행이 없으면 전부 켜진 것으로 본다 (`getPrefs` 와 같은 규칙)
const allowed = targets.filter((id) => (prefsOf.get(id) ?? DEFAULT_PREFS)[input.category]);
```

`listDues`(`dues.ts:403`)가 이미 똑같은 문제를 똑같은 방법으로 풀어 놓았고 주석까지
달려 있다 — "회비마다 쿼리를 날리면 N+1 이 되고, NAS Postgres 는 `max_connections=20`
이라 요청당 쿼리 수가 그대로 비용이다". 그 판단이 `push.ts` 에는 적용되지 않았다.

### (b) 알림 스캔 루프 — `src/server/reminders.ts:70-86`

여기는 **이중 N+1** 이다. 60초마다 돌고, 한 틱에 최대 50건을 처리한다.

```
for (일정 50건)                       ← :70
  └ trip_members 조회                 ← :75   (일정 1건당 1개)
     └ for (멤버)
        └ getPrefs(멤버)              ← :83   (멤버 1명당 1개)
```

같은 여행에 일정이 3개 몰린 날이면 `trip_members` 를 3번 읽고, 같은 사람의 `prefs` 를
3번 읽는다. 최악의 틱에서 쿼리 수는 50 + Σ(멤버 수) × 2 — 수백 개가 **전부 순차로** 나간다.
60초 안에 끝나지 않으면 다음 틱이 겹쳐 들어온다(`setInterval` 이고 선행 틱 완료를 기다리지
않는다, `reminders.ts:30`).

**고치는 법**: 루프 밖에서 두 번 읽는다.

1. 50건의 `trip_id` 를 모아 `inArray` 로 `trip_members` 를 **한 번** 조회 → `Map<tripId, userId[]>`
2. 거기서 나온 사용자 전체의 `prefs` 를 `inArray` 로 **한 번** 조회 → `Map<userId, Prefs>`
3. 루프는 순수 계산만 한다 (`minutes <= prefs.planLeadMinutes`)

쿼리 수가 `50 + 2N` 에서 **3개**(스캔 1 + 멤버 1 + prefs 1)로 떨어진다. `remindedAt`
업데이트도 `inArray` 로 묶을 수 있지만, 그건 푸시 성공 여부와 엮여 있어
(`reminders.ts:100-105` 주석) 건드리지 않는 쪽을 권한다 — 50건 중 실제로 알림이 나가는
건 보통 0~2건이다.

---

## P5. 5초 폴링 — 상시 기준선 부하

`src/components/poll-refresh.tsx:16`, `src/app/t/[id]/layout.tsx:55`

### 지금의 비용

`PollRefresh` 는 **여행 레이아웃**에 있다. 즉 여행 화면 어디에 있든 돈다.
한 틱마다 `/api/trips/[id]/changes` 를 치고, 그 라우트는:

```
getCurrentUser()  → users 1행          (cache() 로 요청당 1회)
requireMember()   → trip_members 1행
changeStamp()     → 서브쿼리 6개짜리 1회  (trips.ts:476)
```

**쿼리 3개 / 5초 = 분당 36개 / 사용자.** 멤버 5명이 여행 중에 앱을 열어두면
분당 180개다. 응답은 200바이트지만 **비용은 바이트가 아니라 커넥션 획득 × 왕복**이고,
풀은 8개다.

주석(`poll-refresh.tsx:11`)은 "응답이 200바이트 이하라 5초 간격도 부담이 없다" 고 적고
있다. 네트워크 관점에서는 맞다. **DB 관점에서는 틀렸다** — 측정해 보면 이게 이 앱의
가장 큰 상시 쿼리 발생원이다.

### 더 비싼 쪽: `visibilitychange`

```ts
const onVisible = () => {
  if (document.visibilityState === 'visible') router.refresh();   // :43
};
```

**지문을 보지 않고 무조건 `router.refresh()` 한다.** 탭을 왔다 갔다 할 때마다 서버
컴포넌트 전체가 다시 렌더된다. 정산 화면이면 그게 P2 의 왕복 10회 + `listDues` 3회 +
나머지 — 바뀐 게 없어도 매번이다. 폴링 틱(`:30`)은 지문을 비교하는데 이쪽만 안 한다.

### 고치는 법

세 가지가 서로 독립이다.

**(a) `visibilitychange` 도 지문을 먼저 본다.** `tick()` 을 재사용하면 된다 — 지문이
같으면 아무것도 안 한다. 이게 가장 싸고 효과가 즉시 나온다.

**(b) 유휴 백오프.** 지문이 안 바뀐 틱이 쌓이면 간격을 늘린다. 바뀌면 5초로 되돌린다.

```ts
// 5s → 10s → 20s → 40s(상한). 변경이 감지되면 다시 5s.
const next = changed ? intervalMs : Math.min(delay * 2, 40_000);
```

여행 중 활발히 입력할 때의 반응성은 그대로고(변경이 있으면 바로 5초로 돌아온다),
**아무 일도 없는 대부분의 시간**에서 부하가 1/8 로 떨어진다.

**(c) `changeStamp` 에 조건부 응답을 붙인다.** 지문을 해시해 `ETag` 로 내보내고
`If-None-Match` 가 맞으면 304 + 빈 바디. 쿼리는 여전히 돌지만 직렬화·전송이 사라진다.
(a)(b) 보다 효과가 작으니 나중에 해도 된다.

### 같이 봐야 할 것 — `changeStamp` 의 범위

`changeStamp`(`trips.ts:491-502`)가 보는 것은 `itinerary_items · expenses · settlements ·
trip_members` 넷이다. **`dues · contributions · bookings · packing_items · drink_rounds`
는 안 본다.** 그래서 다른 사람이 회비를 걷거나 예약을 넣으면 내 화면은 안 바뀐다.

이건 성능 문제가 아니라 범위 문제인데, 성능과 엮여 있다 — 지금 그 공백을 **변경한
클라이언트 자신의 `router.refresh()`** 가 메우고 있다(소스 전체에 32곳). 폴링 범위를
넓히면 그 32곳 중 상당수를 지울 수 있고, 반대로 넓히지 않은 채 백오프만 걸면 공백이
더 길어진다. **(b) 를 넣을 거면 `dues`·`bookings` 를 지문에 먼저 추가해야 한다.**
서브쿼리 2개를 더하는 비용은 틱당 쿼리 1개 안에서 끝난다.

---

## P6. `Promise.all` 로 묶을 수 있는 순차 `await`

독립된 쿼리를 하나씩 기다리는 곳이다. **각 줄이 왕복 1회 절감**이고, 고치는 데 드는 건
줄 몇 개다.

| 위치 | 지금 | 묶은 뒤 | 비고 |
|---|---|---|---|
| `repo/trips.ts:514` `settlementInputs` | 7 | 1 | P1 |
| `repo/settle.ts:65` `getSettlement` | 10 | 2~3 | P2 |
| `repo/trips.ts:216` `getTripBy` | 3 | 1 | trips → trip_members → trip_pots. `trip` 이 없을 때의 `notFound`(`:218`)는 세 결과를 받은 뒤에 던지면 된다 — 없는 여행을 여는 건 예외 경로다 |
| `repo/expenses.ts:96` `listExpenses` | 3 | 2 | `shareRows`·`payerRows` 는 서로 독립이고 둘 다 `expenses` 를 직접 조인한다 — 1번 결과를 기다릴 필요가 없다 |
| `repo/dues.ts:403` `listDues` | 3 | 2 | `memberRows`·`appliedRows` 가 둘 다 `rows.map(r => r.id)` 만 필요로 한다 |
| `app/t/[id]/members/page.tsx:26-50` | 4 | 2 | `getTrip` → `deletionInfo` → `leftMembers` → `listInvites` 가 전부 순차다. `deletionInfo`·`listInvites` 는 `trip` 과 무관하다 (`leftMembers` 만 `trip.members` 의 `leftAt` 유무를 본다) |

멤버 화면만 **다른 화면들과 패턴이 다르다.** `settle` · `expense` · `plan` 세 페이지는
전부 `Promise.all` 로 묶고 그 이유까지 주석에 적어 뒀는데(`expense/page.tsx:14-18`),
멤버 화면은 조건부 분기(`ctx.role === 'owner' ? ... : null`)가 섞이면서 순차로 남았다.
조건부는 유지한 채 묶을 수 있다:

```ts
const [trip, deletion, invites] = await Promise.all([
  getTrip(ctx),
  ctx.role === 'owner' ? deletionInfo(ctx) : Promise.resolve(null),
  canInvite ? listInvites(ctx) : Promise.resolve([]),
]);
```

`canInvite` 는 `ctx.role` 만 보므로 `trip` 앞에서 계산할 수 있다.

---

## P7. 정적 페이지가 매 요청 렌더되고, 캐시도 금지돼 있다

### `force-dynamic` 이 붙은 정적 페이지

`app/about/page.tsx:6`, `app/privacy/page.tsx:5`, `app/support/page.tsx:5`

이 셋은 **`await` 가 하나도 없고 세션도 읽지 않는다.** 순수 마크업이다.
`privacy/page.tsx` 는 21KB 짜리 JSX 다. 지금은 그게 요청마다 다시 렌더된다 — 앱 심사
링크와 스토어 등재 정보가 이 경로를 가리키므로, 외부에서 긁어 가는 트래픽도 전부
서버 렌더를 태운다.

`force-dynamic` 을 **지우기만** 하면 빌드 시점에 정적 HTML 로 떨어진다. `.well-known`
두 라우트(`apple-app-site-association`, `assetlinks.json`)도 같다 — 내용이 고정이고
`env` 조차 안 읽는다면 `force-dynamic` 이 필요 없다. (읽는다면 그대로 둔다. 확인 필요.)

> 나머지 99곳의 `force-dynamic` 은 **정당하다.** 전부 쿠키·세션을 읽는 라우트거나
> 멤버 전용 화면이다. 거기까지 손대면 안 된다.

### `no-store` 가 정적 페이지까지 덮는다

`next.config.mjs:170`

```
source: '/((?!_next/static|_next/image|icons|manifest|\\.well-known).*)'
→ Cache-Control: private, no-store, max-age=0, must-revalidate
```

제외 목록에 `_next/static` · `icons` · `manifest` · `.well-known` 은 있는데
**`/about` · `/privacy` · `/support` · `/offline` · `/sw.js` 가 없다.** 앞의 넷은 비공개
데이터가 전혀 없는 공개 문서이고, `/sw.js` 는 서비스 워커 본체다.

인증 응답에 `no-store` 를 거는 판단 자체는 옳고(주석에 근거가 잘 적혀 있다), 바꿀 이유가
없다. **공개 경로만 제외 목록에 더하는 것**이 맞다:

```js
source: '/((?!_next/static|_next/image|icons|manifest|sw\\.js|offline|about|privacy|support|\\.well-known).*)',
```

이게 P7 전반에서 제일 값싼 변경이다 — 정규식 한 줄.

> `sw.js` 는 브라우저가 어차피 24시간마다 갱신을 확인하므로 `no-store` 가 없어도
> 업데이트가 막히지 않는다. 지금은 매번 전체를 다시 받고 있다.

---

## P8. 중복 인덱스 — ~~읽기는 그대로, 쓰기만 비싸다~~ **(실측으로 기각됨, 아래 참고)**

`drizzle/0000_init.sql` 과 `drizzle/0001_constraints.sql` 이 **같은 컬럼 조합에 두 번**
인덱스를 만든다.

| 테이블 | `0000` | `0001` | 판정 |
|---|---|---|---|
| `itinerary_items` | `itinerary_trip_day_idx (trip_id, day_date, sort_key)` | `itinerary_alive_idx` **같은 컬럼** + `WHERE deleted_at IS NULL` | 완전 중복 |
| `expenses` | `expenses_trip_time_idx (trip_id, occurred_at)` | `expenses_alive_idx (trip_id, occurred_at DESC)` + 부분 | 사실상 중복 |
| `trip_members` | `trip_members_user_idx (user_id)` | `trip_members_active_idx (user_id)` + `WHERE left_at IS NULL` | 사실상 중복 |

`0001` 이 `0000` 을 개선하면서 **옛것을 지우지 않았다.** 조회 코드를 전부 확인했는데
`deleted_at IS NULL` / `left_at IS NULL` 없이 이 테이블들을 거르는 곳은 없다 — 즉
`0000` 쪽 세 개는 **한 번도 선택되지 않는다.**

비용은 읽기가 아니라 쓰기다. 지출 1건을 넣을 때마다 인덱스 2개를 갱신하고, 일정 순서를
드래그로 바꿀 때마다(`sort_key` 가 바뀐다 → 인덱스 재배치) 2개를 갱신한다. 일정 재정렬은
한 번에 여러 행을 건드리는 동작이라 체감된다.

### ⚠ 실측 결과 — 위 분석은 틀렸다 (2026-12-17)

`DROP` 전에 `idx_scan` 을 보라고 써 뒀고, 실제로 봤더니 **판정이 뒤집혔다.**

```
expenses         expenses_alive_idx        scan      0   16 kB
expenses         expenses_trip_time_idx    scan      0   16 kB
itinerary_items  itinerary_alive_idx       scan      0   16 kB
itinerary_items  itinerary_trip_day_idx    scan      0   16 kB
trip_members     trip_members_active_idx   scan      0   40 kB
trip_members     trip_members_user_idx     scan   8046   40 kB   ← 지우라고 한 그것
```

(`pg_stat_database.stats_reset` 이 비어 있다 = 컨테이너 생성 이후 전체 누적이다.
즉 `scan 0` 은 "최근에 안 썼다" 가 아니라 **"한 번도 안 썼다"** 는 뜻이다.)

**세 줄 다 쓰면 안 된다:**

1. **`trip_members_user_idx` 는 거꾸로였다.** 8,046번 쓰이고 있고, 내가 "이게 대체한다"
   고 주장한 부분 인덱스(`trip_members_active_idx`)가 오히려 0회다. 지웠으면
   `listMyTrips`(홈 화면 목록)가 순차 스캔으로 떨어졌을 것이다. **내 추론이
   "같은 컬럼 + 조건이 더 좁으니 부분 인덱스가 이긴다" 였는데, 플래너는 그렇게 고르지
   않았다.** 조건이 좁은 것과 플래너가 고르는 것은 다른 문제다.
2. **`expenses` · `itinerary_items` 는 둘 다 0이다.** 테이블이 58행·29행이라 Postgres 가
   그냥 순차 스캔을 고른다. 어느 쪽이 "이긴다" 는 판정 자체가 **지금 데이터로는 불가능**하다.
   데이터가 늘어 인덱스를 쓰기 시작한 뒤에 다시 봐야 한다.
3. **쓰기 비용 논거도 약하다.** 인덱스가 16~40 kB 다. "일정 재정렬이 체감된다" 고 썼는데
   근거 없는 추정이었다.

**결론: P8 은 하지 않는다.** 지금 할 일이 아니라, `expenses`·`itinerary_items` 의
인덱스가 실제로 쓰이기 시작한 뒤(= `idx_scan > 0`)에 **그때 어느 쪽이 쓰이는지 보고**
안 쓰이는 쪽을 지우는 일이다. 위 쿼리를 그때 다시 돌려라:

```sql
SELECT relname, indexrelname, idx_scan, pg_size_pretty(pg_relation_size(indexrelid))
  FROM pg_stat_user_indexes WHERE relname IN ('expenses','itinerary_items','trip_members')
 ORDER BY relname, indexrelname;
```

---

## P9. `prepare: false` — 확인하고 켜라

`src/db/index.ts:28`

```ts
postgres(url, { max: ..., idle_timeout: 20, connect_timeout: 10, prepare: false });
```

`prepare: false` 는 **서버측 준비 구문(prepared statement)을 끈다.** 켜져 있으면
postgres.js 가 같은 SQL 을 두 번째부터 `PARSE` 없이 `BIND/EXECUTE` 만 보낸다 — 파싱과
플래닝이 사라진다. 이 앱처럼 **같은 쿼리 몇십 개를 영원히 반복하는** 모양에서는 그게
꽤 큰 비중이다. `settlementInputs` 의 7개 쿼리, `changeStamp` 의 서브쿼리 6개짜리
한 덩어리, 폴링이 5초마다 치는 세 쿼리 — 전부 같은 모양이 계속 온다.

**끈 이유가 주석에 없다.** 보통 이 플래그를 끄는 이유는 하나뿐이다: 연결 경로에
PgBouncer 같은 **트랜잭션 풀러**가 있는 경우(준비 구문이 세션에 묶이는데 풀러가 세션을
갈아끼워서 깨진다).

### 배포 설정을 확인했다 — 풀러가 없다

`deploy/nas/docker-compose.yml` 의 서비스는 **`db` 하나뿐**이다. PgBouncer 도, 다른
프록시도 없다. 경로는 이렇다:

```
운영:  node (NAS 호스트)  →  127.0.0.1:5433  →  Docker 포트 공개  →  postgres:17-alpine
개발:  node (Windows)    →  SSH 터널         →  위와 같은 컨테이너
```

**둘 다 세션을 갈아끼우지 않는다.** Docker 포트 공개도 SSH 터널도 TCP 포워딩일 뿐이다.
즉 `prepare: false` 를 켜 둘 이유가 **이 경로에는 없다.**

그리고 이 항목은 **루프백이라서 오히려 더 중요해졌다.** 준비 구문이 아끼는 것은 왕복이
아니라 **파싱과 플래닝(서버 CPU)** 이다. 왕복 지연이 0 에 가까워질수록 전체 시간에서
플래닝이 차지하는 비중이 커진다. `changeStamp` 의 서브쿼리 6개짜리 쿼리는 플래닝이
싸지 않고, 그게 **5초마다 사용자마다** 새로 플래닝된다.

- `prepare: true`(기본값)로 되돌린다 — **단, 0단계에서 프로브로 확인한 뒤에.**
  `scripts/rtt-probe.mjs` 가 `prepare` 켬/끔을 같은 쿼리로 비교해 출력한다
- 어느 쪽으로 결정하든 **근거를 주석으로 박아라.** 근거 없는 플래그는 다음 사람이
  "최적화" 하다가 운영을 깨뜨리는 종류다. 지금 이 플래그가 정확히 그 상태다

---

## P10. 무한히 자라는 프로세스 내 Map

NAS 의 Next 프로세스는 재시작 없이 오래 산다. 아래 셋은 **만료된 항목을 치우는 경로가
없거나, 같은 키가 다시 들어올 때만 치운다.**

| 위치 | 키 | 지금 |
|---|---|---|
| `server/weather.ts:30` `cache` | 좌표(소수 3자리) | TTL 30분을 **읽을 때만** 본다. 다시 안 읽히는 좌표는 영구히 남는다 |
| `server/weather.ts:223` `geocodeNap` | `tripId` | `clearLocationCache` 가 불릴 때만 지워진다(`weather.ts:305`) |
| `lib/attempt-limit.ts:25` `entries` | **클라이언트 IP** | `blockedForMs`/`reset` 이 **그 키로** 다시 불릴 때만 지워진다(`:42`, `:61`) |

앞의 둘은 여행 수에 비례하므로 실질적으로 유계다 — 신경 쓸 정도는 아니다.

**셋째는 다르다.** `login-guard.ts:138` 의 `perIp` 는 IP 로 키를 잡는데, 한 번 실패하고
다시 오지 않는 IP 는 **영원히 남는다.** 로그인 스캐너는 IP 를 바꿔 가며 때리는 게
기본이므로 정확히 이 패턴을 만든다. 주석(`attempt-limit.ts:32`)은 "따로 청소 타이머를
두지 않기 위해서" 라고 적고 있는데, 그 설계는 **키가 다시 온다는 전제** 위에 서 있고
IP 키는 그 전제를 만족하지 않는다.

고치는 법은 둘 중 하나다. 어느 쪽이든 10줄 안쪽이다.

- `recordFail` 안에서 `entries.size` 가 임계치(예: 10,000)를 넘으면 만료분을 한 번 훑어
  지운다. 상환 비용이고 타이머가 없다 — 지금 설계의 의도를 지킨다.
- 삽입 순서 Map 의 성질을 이용해 상한을 두고 가장 오래된 것부터 버린다(LRU 근사).
  단 이쪽은 **공격자가 Map 을 채워 정상 사용자의 잠금을 밀어낼 수 있다** — 보안 성질이
  바뀌므로 권하지 않는다.

첫 번째를 권한다. (보안 측면 중복 여부는 `docs/security-review-2026-12-15.md` 와 대조
필요 — 여기서는 메모리 관점으로만 적는다.)

---

## P11. 쓰지 않는 의존성

`package.json:dependencies`

```
"@tanstack/react-query": "^5.62.0"
```

**`src/` 전체에 `useQuery` · `useMutation` · `QueryClient` 가 0건이다.** 이 앱의 데이터
흐름은 서버 컴포넌트 → props → `fetch` + `router.refresh()` 이고, react-query 가 들어갈
자리가 없다.

번들에는 영향이 없다(import 가 없으면 트리셰이킹 이전에 그래프에 들어가지도 않는다).
실제 비용은 다른 데 있다:

- `output: 'standalone'` 은 `node_modules` 를 추려 담는데, 거기 들어간다
- `npm audit` / 의존성 검토의 표면이 넓어진다 — 안 쓰는 패키지의 CVE 를 판단하는 데
  시간을 쓰게 된다. `package.json` 의 `comment:overrides` 가 이미 그런 작업의 흔적이다

```
npm uninstall @tanstack/react-query
```

---

## P12. 코드 분할 — 실측해 보니 생각보다 효과가 작다

`next/dynamic` 사용이 **0건**이다. 화면 보드들이 크다 — `settle-board.tsx` 59KB,
`dues-section.tsx` 53KB, `map-board.tsx` 48KB, `expense-board.tsx` 42KB (소스 기준).

그런데 **실제 빌드 산출물을 재 보면** 분할의 상한이 낮다:

```
/t/[id]/settle  총 419KB  = 공유 355KB + 라우트 55KB + 기타 9KB
/t/[id]/expense 총 415KB  = 공유 355KB + 라우트 20KB + 기타 40KB
/               총 394KB  = 공유 355KB + 라우트 13KB + 기타 26KB
```

(전부 **비압축**. 공유 355KB = `webpack 3K + 4bd1b696 169K + 1255 170K + main-app 1K + 7263 12K`
— 앞의 넷은 React/Next 런타임이다.)

**공유 355KB 가 85%를 차지한다.** 즉 라우트 청크를 반으로 쪼개도 첫 로딩은 5%쯤밖에 안
줄어든다. "보드가 크다" 는 인상은 맞지만 **그게 병목은 아니다.**

그래도 할 만한 것 하나는 있다. `settle-board.tsx:8` 이 `DuesSection` 을 **정적
import** 한다. 회비는 지출 정산과 **다른 장부**고(`repo/dues.ts` 주석), 회비를 안 쓰는
모임에서는 한 번도 안 그려진다. `next/dynamic` 으로 내리면 정산 화면 첫 로딩에서
20KB 안팎이 빠진다. 정산 화면은 "이 앱에서 가장 자주 확인하는 숫자"
(`app/t/[id]/page.tsx:78` 주석)가 있는 곳이니 거기만 해 볼 값은 있다.

**P1~P7 을 끝내기 전에는 손대지 마라.** 들이는 품 대비 효과가 한 자릿수 백분율이다.

---

## 건드리지 말 것 — 확인했고 문제가 아니다

다음 검토가 같은 곳을 두 번 파지 않게 적어 둔다. 아래 다섯은 **고치고 싶어지는
모양인데 고치면 안 되거나 의미가 없다.**

**1. 폴리필 112KB 청크.** `build-manifest.json` 의 `polyfillFiles` 에 있다. Next 는 이걸
`nomodule` 속성으로 심으므로 **최신 브라우저는 내려받지도 않는다.** browserslist 를
좁혀도 최신 브라우저 쪽 비용은 0 에서 0 이 된다. 건드릴 이유가 없다.

**2. 여행 홈의 `getTrip` 2회 호출.** `app/t/[id]/page.tsx:24` 에서 `kind` 를 보려고 한 번,
`:27` 의 `Promise.all` 에서 또 한 번 부른다. 중복으로 **보이지만** `getTripBy` 가
`cache()` 로 감싸져 있어(`trips.ts:216`) 두 번째는 쿼리를 내지 않는다. 그 때문에 인자를
원시값으로 푼 것이고 `:208-213` 에 근거가 적혀 있다. 묶으려 들면 코드만 꼬인다.

**3. 서비스 워커 캐시 전략** (`public/sw.js`). `_next/static` 캐시 우선, 화면은 네트워크
우선 + 폴백, `/api/*` 는 절대 캐시 안 함 — 금융 데이터를 다루는 앱으로서 정확한 선택이다.
RSC 페이로드 요청(`?_rsc=`)은 `request.mode !== 'navigate'` 라 `fetch` 핸들러를 그냥
통과한다. 의도대로다.

**4. `images: { unoptimized: true }`** (`next.config.mjs:179`). `public/` 전체가 68KB 고
그중 최대 파일이 17KB 아이콘이다. 최적화할 이미지가 없다. `sharp` 네이티브 의존을 피하는
근거도 주석에 있다.

**5. 장소 검색 디바운스** (`components/place-search.tsx:151-153`). `AbortController` +
`setTimeout` 으로 제대로 묶여 있고, 서버 쪽은 카카오 두 엔드포인트를 `Promise.all` 로
병렬 호출한다(`api/places/search/route.ts:85`). 손댈 게 없다.

**6. 웹 폰트.** `next/font` · `@font-face` · 외부 폰트 CDN 전부 0건이다. 시스템 폰트만
쓴다 — 모바일 웹에서 가장 빠른 선택이다.

---

## 작업 순서 제안

효과 ÷ 품 순서다. 0·1·2 단계만으로 전체 효과의 대부분이 나온다.

**0단계 — 측정 (1시간). 아래 어떤 것보다 먼저 한다.**
- `docker logs triphub-db | grep duration` — `log_min_duration_statement=1000` 이 이미
  켜져 있다. **1초 넘는 쿼리가 이미 기록돼 있다.** 뭔가 나오면 그게 1순위다
- NAS 에서 `node rtt-probe.mjs --trip <uuid>` — 운영 왕복 1회의 실제 ms.
  이 문서의 "왕복 N회" 항목 전부에 곱할 값이고, `prepare` 효과(P9)도 여기서 나온다
- `SELECT relname, idx_scan FROM pg_stat_user_indexes ORDER BY idx_scan` — P8 의
  "중복 인덱스가 정말 안 쓰이는가" 를 확인한다
- `SELECT count(*) FROM expense_shares` 등 실제 행 수 — P1·P3 의 크기가 여기서 정해진다

**1단계 — 인덱스 (반나절, 코드 변경 없음)**
- P3: 누락 인덱스 5개 추가 (`bookings` · `links` · `drink_sessions` · `invites` · `expense_shares`)
- ~~P8: 중복 인덱스 3개 제거~~ — **기각.** `idx_scan` 을 재 봤더니 지우려던 인덱스가
  8,046회 쓰이고 있었다 (P8 절 참고)
- 마이그레이션 1개 + `src/db/schema.ts` 동시 수정 (이름·조건 문자 단위 일치)

**2단계 — 읽는 양 줄이기 (1~2일). 여기가 본체다.**
- P1: `tripCurrency()` 신설 → 호출 6곳 교체. **이 하나가 2단계 효과의 대부분이다**
- P4: `getPrefs` N+1 두 곳 (`push.ts:323`, `reminders.ts:82`)
- P9: `prepare: true` — 0단계 측정으로 풀러 부재가 확인됐다면. 안 됐으면 **근거 주석만**
- P2: `listContributions` 중복 읽기 제거

**3단계 — 요청 수 (1일)**
- P5(a): `visibilitychange` 가 지문을 먼저 보게 — **이 항목이 3단계에서 제일 싸다**
- P5: `changeStamp` 에 `dues` · `bookings` 추가 → 그다음 (b) 유휴 백오프
- P7: `next.config.mjs:170` 정규식에 공개 경로 추가 + `force-dynamic` 3개 제거

**4단계 — 정리 (반나절)**
- P1-b / P2 / P6 의 `Promise.all` 묶기. **효과가 작다고 확인됐으므로 여기로 내렸다** —
  다만 커넥션 점유 시간이 줄고 개발 경험이 좋아지므로 할 가치는 있다
- P10: `AttemptLimiter` 에 상환 청소
- P11: `@tanstack/react-query` 제거

**하지 않을 것**
- P12 코드 분할 — 공유 청크가 85%라 효과가 한 자릿수 %다. 위를 다 끝낸 뒤 재검토
- 99곳의 정당한 `force-dynamic`
- 서비스 워커, 이미지 설정, 폰트, 디바운스 (위 "건드리지 말 것")

---

## 측정하지 못한 것

정직하게 적어 둔다. 아래는 **정적 분석으로 판단했고 실측하지 않았다.**
0단계를 돌리면 앞의 셋은 바로 메워진다 — `scripts/rtt-probe.mjs` 가 그 용도다.

- **왕복 1회의 실제 ms.** 측정을 시도했으나 **SSH 터널이 내려가 있어 붙지 못했다**
  (`127.0.0.1:15432` ECONNREFUSED). 루프백이라는 **구조**는 설정 파일로 확인했지만
  **숫자는 추정(0.1~0.3ms)이다.** 이 문서에서 유일하게 추정에 기댄 값이고, 그 위에
  P2·P6 의 강등이 서 있다 — 실측값이 예상 밖이면 그 두 항목의 순위를 다시 봐야 한다.
- **실제 쿼리 시간.** `EXPLAIN (ANALYZE, BUFFERS)` 를 돌리지 않았다. P3 의 순차 스캔이
  몇 ms 인지는 테이블 크기에 달렸다 — 지금 데이터가 작으면 체감이 없을 수 있다. 다만
  인덱스 추가는 비용이 거의 없고, 데이터가 늘면 반드시 문제가 된다.
- **테이블 행 수.** `bookings` · `expense_shares` 가 지금 몇 행인지 모른다. P1 의
  "1,600행" 은 지출 200건 · 멤버 6명을 **가정한** 수치다.
- **`prepare: true` 의 실제 이득.** 프로브가 비교까지 해 주지만 아직 못 돌렸다.
- **폴링의 실제 동시성.** "멤버 5명이 동시에 열어둔다" 는 가정이다. 실사용 패턴은
  액세스 로그를 봐야 안다.
- **커넥션 풀 포화 여부.** `pg_stat_activity` 를 보지 않았다. 지금 실제로 대기가
  발생하는지, 아니면 여유가 있는지는 확인되지 않았다.

---

## 적용 결과 (2026-12-17)

### 반영한 것

| # | 무엇을 했나 | 파일 |
|---|---|---|
| P1 | `tripCurrency()` 신설 → 컬럼 하나만 읽는 호출 **6곳** 교체. `settlementInputs` 7개 쿼리를 `Promise.all` 로 | `repo/trips.ts`, `repo/settle.ts`, `repo/dues.ts` |
| P2 | `getSettlement` 의 `settlementInputs`·스냅샷·보낸 돈을 `Promise.all`. `listContributions` 중복 읽기 제거 | `repo/settle.ts` |
| P3 | 누락 인덱스 **5개** 추가 (`bookings`·`links`·`drink_sessions`·`invites`·`expense_shares`) | `drizzle/0025_perf_indexes.sql`, `db/schema.ts` |
| P4 | `getPrefsFor()` / `prefsOf()` 신설 → `notifyTrip` 의 N+1 제거, `runOnce` 의 **이중** N+1 을 쿼리 3개로 | `server/push.ts`, `server/reminders.ts` |
| P5 | `visibilitychange` 가 지문을 먼저 비교. 유휴 백오프(5s→40s). `changeStamp` 에 `dues`·`bookings` 추가 | `components/poll-refresh.tsx`, `repo/trips.ts` |
| P6 | `getTripBy`·`listExpenses`·`listDues`·멤버 화면의 순차 `await` 묶기 | repo 4곳 + `members/page.tsx` |
| P7 | `about`·`privacy`·`support` 의 `force-dynamic` 제거, `no-store` 정규식에 공개 경로 5개 추가 | 3개 페이지, `next.config.mjs` |
| P9 | `prepare: true` 로 전환 + **근거 주석** | `db/index.ts` |
| P10 | `AttemptLimiter` 에 상환 청소(`SWEEP_THRESHOLD`) + 테스트 2개 | `lib/attempt-limit.ts(.test)` |
| P11 | `@tanstack/react-query` 제거 (`src/` 에 사용처 0건이었다) | `package.json` |

**빌드로 확인된 것**: `/about` · `/privacy` · `/support` · `/offline` 이 `○ (Static)` 으로
바뀌었다 — 전에는 넷 다 요청마다 렌더됐다.

### 검토 중 판단이 바뀐 것

- **`.well-known` 두 라우트의 `force-dynamic` 은 그대로 뒀다.** 초판에서 "필요 없을 수
  있다(확인 필요)" 고 적었는데, 열어 보니 **둘 다 요청 시점에 `process.env` 를 읽는다**
  (`TWA_SHA256_FINGERPRINTS`, `APPLE_TEAM_ID`). 재빌드 없이 키를 바꾸려고 그렇게 만든
  것이고 주석에 근거가 있다. 정적으로 만들면 그 설계가 깨진다.
- **`reminders.ts` 의 멤버 조회를 `raw` + `ANY()` 대신 쿼리 빌더 `inArray` 로 썼다.**
  처음엔 `raw` 로 적었는데, 이 저장소에 `ANY()` 배열 바인딩 선례가 없고 붙어서 확인할
  DB 도 없었다. `inArray` 는 `repo/dues.ts` 에서 이미 쓰는 방식이라 그쪽을 택했다.

### 아직 안 한 것

**0단계 측정 (최우선).** SSH 터널이 내려가 있어(`127.0.0.1:15432` ECONNREFUSED) 한 줄도
못 쟀다. `scripts/rtt-probe.mjs` 는 만들어 뒀다. **운영 숫자는 NAS 에서 돌려야 한다:**

```bash
docker logs triphub-db | grep duration     # 이미 기록돼 있는 1초+ 쿼리부터

scp scripts/rtt-probe.mjs <nas>:/volume1/docker/triphub/
ssh <nas> 'cd /volume1/docker/triphub && \
  /var/packages/Node.js_v18/target/usr/local/bin/node rtt-probe.mjs --trip <uuid>'
```

프로브가 `prepare` 켬/끔을 같은 쿼리로 비교해 준다 — **P9 가 실제로 이득인지 그걸로
확인하라.** 구조적 전제(풀러 없음)는 확인했지만 이득의 크기는 재지 않았다.

**P8 중복 인덱스 제거 — 하지 않는다.** 실측해 보니 **판정이 뒤집혔다.** 지우라고 적었던
`trip_members_user_idx` 가 8,046회 쓰이고 있고, 그것을 대체한다고 주장한 부분 인덱스가
0회였다. 나머지 둘은 양쪽 다 0회라 판정 자체가 불가능하다. 자세한 것은 P8 절에 있다.
**실측 없이 `DROP` 하지 않은 것이 이 검토에서 제일 잘한 판단이었다.**

**P12 코드 분할.** 의도적으로 뺐다. 공유 청크가 전체의 85%라 효과가 한 자릿수 %다.

### 배포 전 확인할 것

1. **`npm run db:migrate`** — `0025_perf_indexes.sql` 이 적용돼야 P3 이 동작한다.
   기존 데이터에 영향을 주지 않는 `CREATE INDEX` 다섯 줄뿐이다.
   **`triphub_dev` 에서는 이미 적용해 봤다** (5 statements, 오류 없음) — 운영은 아직이다.
2. **`prepare: true` 연기 테스트 (P9) — 완료.** `scripts/prepare-smoke.mjs` 를 NAS 에서
   `triphub_dev` 대상으로 돌렸다: **23/23 통과, `prepared statement` 오류 0건.**
   앱의 쿼리 모양 16종 · 풀(max:8) 동시성 · 트랜잭션 롤백 · `inArray` 가변 길이를 덮는다.
   `pg_prepared_statements` 로 **플래그가 실제로 먹는 것까지** 확인했다.
   여전히 남는 것: Next 라우트 래핑과 세션 쿠키 경로는 못 덮었다 — 배포 후 화면 한 번
   눌러 보는 것은 여전히 권한다.
3. **폴링 백오프 체감 확인 (P5).** 두 기기로 같은 여행을 열고 한쪽에서 지출을 넣었을 때
   다른 쪽이 갱신되는지. 조용하면 간격이 40초까지 늘지만, 변경이 감지되면 5초로 돌아온다.

---

## 연기 테스트에서 잡힌 실제 버그 (2026-12-17)

**P5 에서 내가 넣은 `changeStamp` 의 `dues` 서브쿼리가 없는 컬럼을 참조했다.**

```sql
-- 내가 쓴 것 (틀림)
(SELECT max(greatest(created_at, updated_at)) FROM dues WHERE trip_id = $1)
--                               ^^^^^^^^^^ dues 에 이 컬럼이 없다
```

`dues`(마이그레이션 `0016`)의 시각 컬럼은 `created_at` · `closed_at` · `deleted_at`
뿐이다. **`updated_at` 이 있다고 추측했고, 확인하지 않았다.**

### 왜 다른 방어선이 전부 뚫렸나

- **typecheck**: `changeStamp` 는 `db.execute(raw\`...\`)` 다. 템플릿 문자열 안의
  컬럼 이름은 TypeScript 가 볼 수 없다.
- **단위 테스트 766개**: 전부 순수 로직이다. DB 에 붙는 테스트가 없다.
- **`npm run build`**: SQL 을 실행하지 않는다.

즉 **세 관문을 다 통과한 채로 배포될 수 있었다.**

### 터졌으면 어떻게 됐나

`/api/trips/[id]/changes` 가 500 이 된다. 그 라우트는 **모든 여행 화면**에서 5초마다
호출되는데, 클라이언트가 실패를 조용히 삼키도록 되어 있다(`poll-refresh.tsx` 의
`catch {}` — 지하철·해외 단절을 정상으로 치는 설계다). 그래서 **에러는 아무 데도
안 보이고, 화면만 영원히 자동 갱신되지 않는다.** 가장 찾기 어려운 종류다.

### 고친 내용

```sql
(SELECT greatest(
   (SELECT max(greatest(created_at, closed_at)) FROM dues WHERE trip_id = $1),
   (SELECT max(greatest(dm.sent_at, dm.paid_at)) FROM dues_members dm
      JOIN dues d ON d.id = dm.dues_id WHERE d.trip_id = $1),
   (SELECT max(created_at) FROM contributions WHERE trip_id = $1)
 )::text) AS dues_at,
```

`dues_members` 를 더한 것은 버그 수정 이상의 의미가 있다 — **"회비 냈다고 표시"가
거기서 일어난다**(`sent_at` · `paid_at`). 그게 남들이 가장 보고 싶어 하는 변경인데,
`dues` 만 봤으면 회비를 만든 순간 외에는 아무것도 안 바뀐 것으로 보였을 것이다.

검증: 수정본을 **운영 여행 7개 전부**에 읽기 전용으로 실행해 실패 0건.
실제 회비가 있는 여행에서 `dues_at` 이 채워지는 것까지 확인했다
(`가평 승팍 1박2일` → `2026-12-11 15:22:16`, `dues_n=2`).

### 교훈

이 검토에서 내가 **추측으로 적었다가 실측에 뒤집힌 것이 네 번**이다:
왕복 비용(루프백) · 데이터 양(25배 차이) · P8 인덱스(정반대) · 그리고 이 컬럼 이름.
**raw SQL 을 건드렸으면 DB 에 붙여 보기 전까지는 끝난 게 아니다.**

> **후속 제안**: `scripts/prepare-smoke.mjs` 의 `[1] 실제 쿼리 모양` 은 사실상
> **raw SQL 회귀 테스트**다. 앞으로 `db.execute(raw\`...\`)` 를 고칠 때마다 여기에
> 한 줄 더하면, 같은 종류의 버그가 같은 자리에서 잡힌다.

---

## 못 한 것 — DB 터널 (2026-12-17)

`docs/DEVELOPMENT.md:457` 의 개발 1단계(SSH 터널)가 **현재 동작하지 않는다.**

```
debug1: Connection to port 15432 forwarding to 127.0.0.1 port 5433 requested.
channel 2: open failed: administratively prohibited: open failed
```

`authorized_keys` 의 키 옵션에는 `port-forwarding` 이 들어 있고 `/etc/ssh/sshd_config`
에는 관련 설정이 아예 없다 — 즉 **DSM sshd 의 기본값이 포워딩을 막고 있다.**
(DSM 업데이트가 설정을 되돌렸을 가능성이 크다.)

그래서 **로컬에서 앱을 띄울 수 없고**, `smoke-e2e.mjs`(실제 HTTP 전 경로)도 못 돌렸다.
풀어야 한다면 NAS 에서:

```
sudo vi /etc/ssh/sshd_config     # AllowTcpForwarding yes 추가
sudo synosystemctl restart sshd  # 또는 DSM 제어판에서 SSH 껐다 켜기
```

**내가 하지 않은 이유**: sshd 설정은 보안 표면이고, `sudo` 가 비밀번호를 요구한다.
운영자가 판단할 변경이다. 다만 이게 막혀 있는 한 **이 저장소의 문서화된 개발 절차가
동작하지 않는다** — `triphub_dev` 가 테이블 0개로 비어 있던 것도 같은 이유로 보인다
(이번에 마이그레이션 25개를 적용해 뒀다).

---

## 배포 완료 — 릴리스 `20261217-0404` (2026-12-17)

`npm run deploy`. `deploy.sh` 가 마이그레이션 → 심링크 교체 → 재시작 → 헬스체크를
순서대로 하고, 실패하면 자동 롤백한다.

```
1/5 전개      releases/20261217-0404
2/5 마이그레이션  0025_perf_indexes.sql (5 statements) … 완료
3/5 심볼릭 링크 교체
4/5 재시작    stopped (17780) → started (11217, port 3040)
5/5 헬스체크   정상
```

### 운영에서 확인한 것

| 항목 | 확인 방법 | 결과 |
|---|---|---|
| P3 인덱스 | `pg_stat_user_indexes` | **5/5 적용** (`bookings_alive_idx` 등) |
| P7 정적화 | `Cache-Control` 헤더 | `/about`·`/privacy` → `s-maxage=31536000` |
| P7 안전성 | 같은 헤더 | `/login` → `private, no-store` **유지** |
| P9 `prepare: true` | 전체 e2e 스모크 | `prepared statement` 오류 **0건** |
| P5 `changeStamp` | 운영 여행 7개 + 스모크 | 전부 정상 (섹션 7 "폴링 지문" 통과) |
| 앱 상태 | `run.sh status` | running · health 200 · rss 130MB |
| 로그 | `triphub.log` | 오류 없음 |

**`smoke-e2e.mjs` 를 운영에 돌렸다 — 605 통과 / 3 실패.**
이게 내가 "못 덮었다" 고 적었던 **전체 HTTP 경로**(세션 쿠키 → 라우트 핸들러 → repo → DB)
검증이다. 테스트 데이터는 완전 삭제됐고(`잔여 0`, 고아 행 0) 운영 데이터는 그대로다
(여행 7 · 지출 58 · 사용자 27 → 시작 시점과 동일).

### 실패 3건은 **기존 테스트 불일치**다 (내 변경과 무관)

확인 근거: 셋 다 내 `git diff` 에 **한 줄도 걸리지 않는다**(`canEditExpense` 0건,
`login` 관련 파일 0건).

1·2. **`남이 입력한 지출은 삭제 불가 403` · `총무는 삭제 가능`** — 둘은 한 쌍이다.
   현재 규칙은 `canEditExpense`(`repo/expenses.ts:429`):

   ```ts
   return ctx.role !== 'viewer' || ctx.userId === createdBy;
   ```

   즉 **편집자는 남의 지출도 지울 수 있다.** 이게 의도된 규칙이고
   (`expense-board.tsx:95` — "작성자가 누구인지로 다시 나누지 않는다"),
   커밋 `5aeea40`(2026-12-10)에서 들어왔다. 스모크 테스트는 그 이전 규칙
   (`canEditOwn` — 총무 또는 작성자)을 그대로 기대하고 있어서, B 의 삭제가 성공하고
   그 바람에 A 의 삭제가 404 가 되는 **연쇄 실패**다. 세 번째 검사
   (`삭제된 지출은 목록에서 사라짐`)가 통과한 것이 그 증거다 — 지출은 지워졌다.

3. **`비밀번호 찾기가 있다`** (`/login/email`) — 로그인 화면 단순화
   (`docs/login-simplify-plan-2026-12-09.md`) 이후의 잔여 기대값으로 보인다.

**→ 후속 과제(이 검토 범위 밖):** `smoke-e2e.mjs` 의 저 세 검사를 현재 규칙에 맞게
고치거나, 규칙이 잘못된 것이라면 `canEditExpense` 를 고쳐야 한다. **어느 쪽이든
"편집자가 남의 지출을 지울 수 있다" 가 의도인지 운영자 확인이 필요하다** — 성능이
아니라 권한 문제라 여기서 임의로 바꾸지 않았다.

### 배포에 비밀번호는 필요 없었다

`scripts/deploy.mjs` 에 `sudo` 가 없다 — 전부 SSH 키 인증으로 돈다.
`scp` 도 `-O`(레거시 프로토콜)를 이미 쓰고 있어 DSM 의 SFTP 부재를 우회한다.
비밀번호가 필요한 것은 **sshd 포워딩 설정 변경**(위 "못 한 것" 절)뿐이고, 그건
보안 표면이라 운영자 판단으로 남겨 뒀다.
