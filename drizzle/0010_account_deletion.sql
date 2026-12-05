-- 계정 삭제
--
-- **users 행을 지울 수 없다.** 19개 컬럼이 `users.id` 를 참조하고, 그중 지출·분담·정산은
-- **다른 사람의 정산 근거**다. 내 계정을 지웠다고 남의 정산표가 깨지면 안 된다.
-- (같은 문제를 "나간 멤버 정리"에서 이미 풀었다: 재무 기록이 없는 사람만 행을 지운다)
--
-- 그래서 삭제는 **"로그인을 끊고 개인정보를 지운다"** 로 정의한다.
--   지운다  : 카카오 연결 · 닉네임 · 프로필 사진 · 계좌 · 알림 구독 · 알림 설정
--   남긴다  : 지출·분담·정산 금액, 여행 내 표시명(남의 정산표가 읽혀야 한다), 변경 이력
--
-- `kakao_id` 를 NULL 로 만드는 것이 핵심이다.
--  - 로그인은 `WHERE kakao_id = $1` 로 찾으므로 NULL 이면 **영원히 매칭되지 않는다.**
--  - Postgres 의 UNIQUE 는 NULL 을 여러 개 허용하므로 탈퇴자가 늘어도 문제없다.
--  - 같은 카카오 계정으로 다시 로그인하면 `onConflictDoUpdate` 가 걸리지 않아
--    **새 계정**이 만들어진다 — 지운 계정이 되살아나지 않는다.
--
-- 음수 sentinel 을 쓰지 않는 이유: 테스트·데모 계정이 이미 음수 `kakao_id` 를 쓰고 있어
-- 의미가 겹치고, 시각 기반 값은 같은 밀리초에 두 명이 지우면 UNIQUE 충돌이 난다.

ALTER TABLE "users" ALTER COLUMN "kakao_id" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "deleted_at" timestamptz;
--> statement-breakpoint
-- 살아있는 계정은 반드시 카카오 연결이 있어야 한다. 이 둘이 어긋나면
-- "로그인은 되는데 탈퇴 상태" 또는 "로그인 못 하는데 살아있는 계정" 이 된다.
ALTER TABLE "users"
  ADD CONSTRAINT "users_active_needs_kakao_chk"
  CHECK ("deleted_at" IS NOT NULL OR "kakao_id" IS NOT NULL);
--> statement-breakpoint
-- 탈퇴자 조회는 드물지만, 로그인 경로(`kakao_id` 조회)가 탈퇴 행을 훑지 않게 부분 인덱스를 둔다
CREATE INDEX IF NOT EXISTS "users_active_idx" ON "users" ("kakao_id") WHERE "deleted_at" IS NULL;
