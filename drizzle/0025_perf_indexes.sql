-- 조회 경로에 맞는 인덱스 보강 (성능 검토 P3)
--
-- `docs/performance-review-2026-12-16.md` 에서 `CREATE INDEX` 전체를 실제 조회 조건과
-- 대조했더니, **`trip_id` 로 거르는데 그 컬럼에 인덱스가 없는 테이블이 넷** 있었다.
-- 넷 다 매 화면 요청에서 읽히므로 그동안 순차 스캔이 돌고 있었다.
--
-- ## 왜 지금 중요한가
--
-- 운영 Postgres 는 `shared_buffers=128MB` · `work_mem=4MB` 로 떠 있다
-- (`deploy/nas/docker-compose.yml`). 순차 스캔이 돌면 그 테이블 전체가 공유 버퍼를
-- 지나가면서 **다른 쿼리가 쓰던 페이지를 밀어낸다.** 지금 데이터가 작아 체감이 없어도,
-- 테이블이 커지는 순간 가장 먼저 아픈 곳이 여기다.
--
-- ## 부분 인덱스로 만드는 이유
--
-- 조회가 전부 "살아있는 행만" 이다. 조건을 인덱스에 넣으면 인덱스가 작아지고
-- (삭제된 행이 안 들어간다) 조회 조건과 정확히 일치한다. `expenses_alive_idx` ·
-- `packing_alive_idx`(`0001`)가 이미 같은 모양이라 그 관례를 따른다.
--
-- **인덱스 이름과 WHERE 조건을 `src/db/schema.ts` 와 문자 단위로 똑같이 둔다.**
-- 어긋나면 `drizzle-kit generate` 가 멀쩡한 인덱스를 지웠다 다시 만드는 마이그레이션을
-- 낸다 (`schema.ts` 의 `contributions_alive_idx` 주석에 같은 경고가 있다).

-- 예약: 일정·지출·예약 **세 화면**이 매 요청 읽는다 (`repo/bookings.ts:listBookings`).
-- PK 는 `id`, 유일 인덱스는 `bookings_item_uniq (item_id)` 뿐이라 `trip_id` 경로가 없었다.
-- 정렬 키(`check_in`, `name`)까지 넣어 ORDER BY 도 인덱스로 끝낸다 —
-- `listBookings` 가 `ORDER BY check_in, name` 이고 둘 다 ASC 다
-- (`check_in` 은 nullable, Postgres 의 ASC 기본값 NULLS LAST 와 일치한다).
CREATE INDEX "bookings_alive_idx"
  ON "bookings" ("trip_id", "check_in", "name")
  WHERE "deleted_at" IS NULL;
--> statement-breakpoint

-- 링크: `repo/bookings.ts:listLinks` — `WHERE trip_id = ? ORDER BY created_at DESC`.
-- 소프트 삭제가 없는 테이블이라 부분 인덱스가 아니다.
CREATE INDEX "links_trip_idx" ON "links" ("trip_id", "created_at" DESC);
--> statement-breakpoint

-- 모임 차수: `repo/drinks.ts:listSessions` 가 `WHERE trip_id = ? ORDER BY session_date`.
-- 같은 함수가 `drink_rounds` 를 **이 테이블을 거쳐** 조인하므로(`:57`), 여기 인덱스가
-- 없으면 차수 조회도 함께 느려진다.
CREATE INDEX "drink_sessions_trip_idx" ON "drink_sessions" ("trip_id", "session_date");
--> statement-breakpoint

-- 초대: PK 가 `token` 이다 — 토큰으로 찾는 **수락** 경로는 빠르지만,
-- 멤버 화면의 "이 여행의 초대 목록"(`repo/invites.ts:listInvites`)은 전체 스캔이었다.
CREATE INDEX "invites_trip_live_idx"
  ON "invites" ("trip_id")
  WHERE "revoked_at" IS NULL;
--> statement-breakpoint

-- 분담: `expense_payers_user_idx (user_id)` 는 `0011` 에 있는데 이쪽만 없었다.
-- 홈 목록의 "내 잔액"(`repo/trips.ts:listMyTrips`)은 두 테이블을 **대칭으로** 쓴다 —
-- 낸 돈은 `expense_payers`, 쓴 돈은 `expense_shares`, 둘 다 `user_id = m.user_id`.
-- 한쪽만 인덱스가 있으면 플래너가 두 서브쿼리를 다르게 푼다.
CREATE INDEX "expense_shares_user_idx" ON "expense_shares" ("user_id");
