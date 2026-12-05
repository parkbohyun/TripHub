-- 정합성 제약 · 부분 인덱스 · 트리거 · 뷰
-- drizzle-kit 이 생성하지 못하는 영역이므로 손으로 관리한다.
-- 원칙: 항상 하위 호환(추가만). 컬럼 삭제·타입 변경은 별도 배포로 분리한다.

--> statement-breakpoint
-- ────────────────────────── CHECK 제약 ──────────────────────────

ALTER TABLE "trips"
  ADD CONSTRAINT "trips_date_order_chk"
  CHECK ("end_date" IS NULL OR "start_date" IS NULL OR "end_date" >= "start_date");
--> statement-breakpoint
ALTER TABLE "trips"
  ADD CONSTRAINT "trips_rounding_unit_chk"
  CHECK ("rounding_unit" IN (1, 10, 100, 1000));
--> statement-breakpoint
ALTER TABLE "expenses"
  ADD CONSTRAINT "expenses_amount_positive_chk" CHECK ("amount" > 0);
--> statement-breakpoint
ALTER TABLE "expenses"
  ADD CONSTRAINT "expenses_amount_base_positive_chk" CHECK ("amount_base" > 0);
--> statement-breakpoint
ALTER TABLE "expenses"
  ADD CONSTRAINT "expenses_fx_rate_positive_chk" CHECK ("fx_rate" > 0);
--> statement-breakpoint
ALTER TABLE "expense_shares"
  ADD CONSTRAINT "expense_shares_amount_nonneg_chk" CHECK ("share_amount" >= 0);
--> statement-breakpoint
ALTER TABLE "settlements"
  ADD CONSTRAINT "settlements_amount_positive_chk" CHECK ("amount" > 0);
--> statement-breakpoint
ALTER TABLE "settlements"
  ADD CONSTRAINT "settlements_distinct_parties_chk" CHECK ("from_user" <> "to_user");
--> statement-breakpoint
ALTER TABLE "invites"
  ADD CONSTRAINT "invites_used_count_chk" CHECK ("used_count" >= 0);
--> statement-breakpoint
ALTER TABLE "packing_items"
  ADD CONSTRAINT "packing_qty_positive_chk" CHECK ("qty" > 0);
--> statement-breakpoint
ALTER TABLE "drink_rounds"
  ADD CONSTRAINT "drink_rounds_no_positive_chk" CHECK ("round_no" > 0);

--> statement-breakpoint
-- ────────────────────────── 부분 인덱스 ──────────────────────────
-- 살아있는 행만 조회하므로 삭제된 행을 인덱스에 담지 않는다.

CREATE INDEX "itinerary_alive_idx"
  ON "itinerary_items" ("trip_id", "day_date", "sort_key")
  WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE INDEX "expenses_alive_idx"
  ON "expenses" ("trip_id", "occurred_at" DESC)
  WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE INDEX "trip_members_active_idx"
  ON "trip_members" ("user_id")
  WHERE "left_at" IS NULL;
--> statement-breakpoint
CREATE INDEX "packing_alive_idx"
  ON "packing_items" ("trip_id", "sort_key")
  WHERE "deleted_at" IS NULL;

--> statement-breakpoint
-- ────────────────────────── 분담액 합계 검증 ──────────────────────────
-- 이 프로젝트에서 가장 중요한 불변식:  sum(expense_shares.share_amount) = expenses.amount_base
--
-- CONSTRAINT TRIGGER + DEFERRABLE INITIALLY DEFERRED 를 쓰는 이유:
--   지출 1건과 분담 N건은 한 트랜잭션에서 같이 들어온다. 행 단위로 즉시 검증하면
--   첫 분담 행에서 항상 실패한다. 커밋 시점에 한 번만 본다.
-- 삭제된 지출(deleted_at)은 검증에서 제외한다 — soft delete 후 분담 행은 그대로 남는다.

CREATE OR REPLACE FUNCTION assert_share_sum() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  target_id uuid := COALESCE(NEW.expense_id, OLD.expense_id);
  share_sum bigint;
  base      bigint;
BEGIN
  SELECT amount_base INTO base
    FROM expenses
   WHERE id = target_id AND deleted_at IS NULL;

  -- 지출이 사라졌거나 soft delete 된 경우는 검증 대상이 아니다
  IF base IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(SUM(share_amount), 0) INTO share_sum
    FROM expense_shares
   WHERE expense_id = target_id;

  IF share_sum <> base THEN
    RAISE EXCEPTION
      '분담액 합계(%)가 지출 총액(%)과 다릅니다 [expense_id=%]',
      share_sum, base, target_id
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER trg_expense_shares_sum
  AFTER INSERT OR UPDATE OR DELETE ON "expense_shares"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION assert_share_sum();

--> statement-breakpoint
-- 지출 금액이 바뀌면(수정) 분담액도 같이 바뀌어야 한다. 같은 불변식을 반대편에서 지킨다.
CREATE OR REPLACE FUNCTION assert_expense_share_sum() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  share_sum bigint;
BEGIN
  IF NEW.deleted_at IS NOT NULL THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(SUM(share_amount), 0) INTO share_sum
    FROM expense_shares
   WHERE expense_id = NEW.id;

  -- 분담 행이 아직 없는 상태(지출만 INSERT 된 직후)는 통과시킨다.
  -- 분담 행이 하나라도 있으면 합계가 맞아야 한다.
  IF share_sum > 0 AND share_sum <> NEW.amount_base THEN
    RAISE EXCEPTION
      '지출 총액(%)이 분담액 합계(%)와 다릅니다 [expense_id=%]',
      NEW.amount_base, share_sum, NEW.id
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER trg_expenses_share_sum
  AFTER INSERT OR UPDATE OF amount_base, deleted_at ON "expenses"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION assert_expense_share_sum();

--> statement-breakpoint
-- ────────────────────────── updated_at 자동 갱신 ──────────────────────────

CREATE OR REPLACE FUNCTION touch_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER trg_expenses_touch
  BEFORE UPDATE ON "expenses"
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER trg_itinerary_touch
  BEFORE UPDATE ON "itinerary_items"
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

--> statement-breakpoint
-- ────────────────────────── 술자리 누적 통계 (2차 기능용) ──────────────────────────

CREATE VIEW drink_stats AS
SELECT
  s.trip_id,
  m.user_id,
  count(*) FILTER (WHERE m.user_id = ANY (r.attendees))                     AS rounds_attended,
  max(r.round_no) FILTER (WHERE m.user_id = ANY (r.attendees))              AS deepest_round,
  count(*) FILTER (WHERE r.payer_user_id = m.user_id)                       AS pay_count,
  COALESCE(sum(r.amount) FILTER (WHERE r.payer_user_id = m.user_id), 0)     AS paid_total
FROM drink_sessions s
JOIN drink_rounds  r ON r.session_id = s.id
JOIN trip_members  m ON m.trip_id = s.trip_id
GROUP BY s.trip_id, m.user_id;
