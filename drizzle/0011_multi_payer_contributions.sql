-- 다중 결제자 + 보낸 돈(회비·선입금)
--
-- 두 가지를 추가한다. 둘 다 **추가만** 한다 (0001 의 원칙: 컬럼 삭제·타입 변경 없음).
--
-- ① expense_payers — 지출 1건을 여러 사람이 나눠 결제한 경우
--
--    `expenses.payer_user_id` 를 **지우지 않는다.** 그 컬럼은 이제 "대표 결제자" 다:
--      - 분담 잔여 1원 배분이 "결제자 우선" 이라 기준점이 한 명 필요하다 (settlement.ts)
--      - 목록·알림 문구에 이름이 한 명만 들어간다
--      - drink_rounds.payer_user_id 가 단일이고 지출과 동기화된다
--    대표 결제자는 **가장 많이 낸 사람**(동액이면 user_id 사전순)으로 앱이 정한다.
--
--    두 곳에 결제자 정보가 있으니 어긋날 수 있다 → 아래 트리거가 두 가지를 모두 막는다:
--      (a) sum(paid_amount) = amount_base
--      (b) payer_user_id 가 expense_payers 에 실제로 들어 있다
--
-- ② contributions — "이미 주고받은 돈"
--
--    회비를 위한 **새 계산 규칙을 만들지 않는다.** 회비는 "미리 보낸 돈" 이고,
--    정산 엔진은 확정된 송금을 이미 순잔액에 반영한다(netBalances 의 confirmedTransfers).
--    그래서 필요한 건 계산이 아니라 **입력 경로** 하나다. 그러면 요청받은 세 가지가
--    규칙 추가 없이 따라 나온다:
--      - 모자란 돈만 정산  → 회비가 각자 몫을 덮으면 순잔액이 0 이 되어 송금이 안 생긴다
--      - 남은 돈은 환급    → 걷은 사람의 순잔액이 음수가 되어 역방향 송금이 생긴다
--      - 보낸 돈 입력      → 이 테이블에 한 줄 적는 것이 그대로 그 기능이다
--
--    settlements 를 재사용하지 않는 이유: 그 테이블은 **확정된 정산 스냅샷**이다
--    ("합의된 결과"). 선입금을 섞으면 finalize 의 "진행 중인 정산이 있다" 판정과
--    addedAfterFinalize 계산이 둘 다 뜻을 잃는다.

--> statement-breakpoint
-- ────────────────────────── ① 다중 결제자 ──────────────────────────

CREATE TABLE "expense_payers" (
  "expense_id"  uuid   NOT NULL REFERENCES "expenses" ("id") ON DELETE CASCADE,
  "user_id"     uuid   NOT NULL REFERENCES "users" ("id"),
  "paid_amount" bigint NOT NULL,
  CONSTRAINT "expense_payers_pk" PRIMARY KEY ("expense_id", "user_id"),
  -- 0원 결제자를 허용하면 "낸 사람" 목록에 안 낸 사람이 들어간다
  CONSTRAINT "expense_payers_amount_positive_chk" CHECK ("paid_amount" > 0)
);

--> statement-breakpoint
-- 기존 지출을 전부 단일 결제자 한 줄로 옮긴다.
-- soft delete 된 지출도 함께 넣는다 — 되돌리기(restoreExpense)로 살아날 수 있고,
-- 그때 결제자 행이 없으면 트리거가 복구를 거부한다.
INSERT INTO "expense_payers" ("expense_id", "user_id", "paid_amount")
SELECT "id", "payer_user_id", "amount_base" FROM "expenses";

--> statement-breakpoint
-- 결제 합계 = 지출 총액. 분담액 쪽(assert_expense_balanced)과 **같은 모양**으로 맞춘다.
-- 판단 근거는 언제나 테이블의 현재 상태다 — 0002 에서 NEW 를 믿어 겪은 오탐을 되풀이하지 않는다.
CREATE OR REPLACE FUNCTION assert_expense_payers_balanced(target_id uuid) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  base      bigint;
  paid_sum  bigint;
  rep       uuid;
  rep_ok    boolean;
BEGIN
  -- 지출이 없거나 soft delete 되었으면 검증 대상이 아니다
  SELECT amount_base, payer_user_id INTO base, rep
    FROM expenses
   WHERE id = target_id AND deleted_at IS NULL;

  IF base IS NULL THEN
    RETURN;
  END IF;

  SELECT COALESCE(SUM(paid_amount), 0) INTO paid_sum
    FROM expense_payers
   WHERE expense_id = target_id;

  IF paid_sum <> base THEN
    RAISE EXCEPTION
      '결제 금액 합계(%)가 지출 총액(%)과 다릅니다 [expense_id=%]',
      paid_sum, base, target_id
      USING ERRCODE = 'check_violation';
  END IF;

  -- 대표 결제자가 실제 결제자 목록에 없으면 두 곳이 어긋난 것이다.
  -- 그대로 두면 목록에는 A 가 냈다고 적히는데 정산은 B 가 낸 것으로 계산된다.
  SELECT EXISTS (
    SELECT 1 FROM expense_payers WHERE expense_id = target_id AND user_id = rep
  ) INTO rep_ok;

  IF NOT rep_ok THEN
    RAISE EXCEPTION
      '대표 결제자가 결제자 목록에 없습니다 [expense_id=% payer=%]',
      target_id, rep
      USING ERRCODE = 'check_violation';
  END IF;
END $$;

--> statement-breakpoint
CREATE OR REPLACE FUNCTION assert_payer_sum() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM assert_expense_payers_balanced(COALESCE(NEW.expense_id, OLD.expense_id));
  RETURN NULL;
END $$;

--> statement-breakpoint
CREATE CONSTRAINT TRIGGER trg_expense_payers_sum
  AFTER INSERT OR UPDATE OR DELETE ON "expense_payers"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION assert_payer_sum();

--> statement-breakpoint
-- 반대편 — 지출의 금액·대표결제자·삭제여부가 바뀔 때도 같은 불변식을 본다.
CREATE OR REPLACE FUNCTION assert_expense_payer_sum() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM assert_expense_payers_balanced(NEW.id);
  RETURN NULL;
END $$;

--> statement-breakpoint
CREATE CONSTRAINT TRIGGER trg_expenses_payer_sum
  AFTER INSERT OR UPDATE OF amount_base, payer_user_id, deleted_at ON "expenses"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION assert_expense_payer_sum();

--> statement-breakpoint
-- "이 사람이 낸 지출" 을 사람 기준으로 찾는다 (멤버 나가기·정리 가능 여부 판정)
CREATE INDEX "expense_payers_user_idx" ON "expense_payers" ("user_id");

--> statement-breakpoint
-- ────────────────────────── ② 보낸 돈 ──────────────────────────

CREATE TABLE "contributions" (
  "id"         uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  "trip_id"    uuid NOT NULL REFERENCES "trips" ("id") ON DELETE CASCADE,
  "from_user"  uuid NOT NULL REFERENCES "users" ("id"),
  "to_user"    uuid NOT NULL REFERENCES "users" ("id"),
  "amount"     bigint NOT NULL,
  -- "8/1 회비", "숙소비 선입금" 처럼 **왜 보냈는지** 를 남긴다.
  -- 금액만 있으면 나중에 아무도 그 줄을 설명할 수 없고, 그게 분쟁이 된다.
  "memo"       text,
  "created_by" uuid NOT NULL REFERENCES "users" ("id"),
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "deleted_at" timestamptz,
  CONSTRAINT "contributions_amount_positive_chk" CHECK ("amount" > 0),
  -- 자기에게 보내는 건 아무 일도 일어나지 않지만 순잔액 표에는 줄이 생긴다
  CONSTRAINT "contributions_distinct_parties_chk" CHECK ("from_user" <> "to_user")
);

--> statement-breakpoint
CREATE INDEX "contributions_alive_idx"
  ON "contributions" ("trip_id", "created_at" DESC)
  WHERE "deleted_at" IS NULL;
