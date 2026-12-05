-- 알림 종류 선택 + 일정 도래 알림 (Phase 7 고도화)
--
-- 왜 카테고리 단위인가: 이벤트가 20종을 넘어가면 개별 토글은 아무도 안 읽는다.
-- 사용자가 실제로 하고 싶은 판단은 "지출 알림은 너무 자주 와서 끄고 싶다" 수준이다.
--
-- 행이 없으면 **전부 켜진 것으로 본다**(기본 ON). 새 카테고리를 추가해도
-- 기존 사용자가 조용히 알림을 놓치는 일이 없다.

CREATE TABLE "notification_prefs" (
  "user_id"  uuid PRIMARY KEY REFERENCES "users"("id") ON DELETE CASCADE,
  -- 정산: 확정 · 보냈어요 · 입금 확인
  "settle"   boolean NOT NULL DEFAULT true,
  -- 지출: 등록 · 금액 변경 · 삭제
  "expense"  boolean NOT NULL DEFAULT true,
  -- 일정: 등록 · 변경 · 삭제 · 시작 임박
  "plan"     boolean NOT NULL DEFAULT true,
  -- 멤버: 참여 · 나감 · 역할 변경
  "member"   boolean NOT NULL DEFAULT true,
  -- 준비물: 추가 · 내가 담당자로 지정 · 전부 완료
  "packing"  boolean NOT NULL DEFAULT true,
  -- 예약: 등록 · 지출로 승격
  "booking"  boolean NOT NULL DEFAULT true,
  -- 일정 시작 몇 분 전에 알릴지 (0 = 시작 시각에)
  "plan_lead_minutes" integer NOT NULL DEFAULT 30,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "notification_prefs_lead_chk"
    CHECK ("plan_lead_minutes" IN (0, 10, 30, 60, 120))
);

--> statement-breakpoint
-- 일정 도래 알림은 주기 작업이 보낸다. 같은 일정을 두 번 알리지 않도록 표시를 남긴다.
-- 시각을 바꾸면 다시 알려야 하므로, 시각 변경 시 이 값을 NULL 로 되돌린다(앱 코드에서).
ALTER TABLE "itinerary_items" ADD COLUMN "reminded_at" timestamptz;

--> statement-breakpoint
-- 도래 알림 스캔은 1분마다 돈다. 아직 안 알린 것만 빠르게 찾도록 부분 인덱스를 둔다.
CREATE INDEX "itinerary_reminder_idx"
  ON "itinerary_items" ("day_date", "start_time")
  WHERE "deleted_at" IS NULL AND "reminded_at" IS NULL AND "start_time" IS NOT NULL;
