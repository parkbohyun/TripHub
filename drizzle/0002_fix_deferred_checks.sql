-- 0001 에서 발견된 두 가지 결함 수정 (2026-07-29, scripts/verify-db.mjs 로 검출)
--
-- ① assert_expense_share_sum() 이 NEW.deleted_at 을 신뢰했다.
--    지연 제약 트리거의 NEW 는 **큐에 들어간 시점의 스냅샷**이다. 그런데 분담액 합계는
--    검사 시점(커밋 시점)에 다시 읽는다. 그래서 다음 순서가 오면 오탐이 난다:
--        INSERT expense(10000)           → 트리거 큐 (NEW.deleted_at = NULL)
--        INSERT shares(5000+5000)
--        UPDATE expense SET deleted_at   → soft delete
--        DELETE 분담 1건                  → 합계 5000
--        COMMIT → INSERT 때 큐된 트리거가 "10000 ≠ 5000" 이라며 거부
--    지출을 지운 뒤 분담을 정리하는 정상 동작이 막힌다.
--    → NEW 를 쓰지 않고 **테이블에서 현재 상태를 다시 읽는다.**
--
-- ② touch_updated_at() 이 now() 를 썼다.
--    now() = transaction_timestamp() 라서 한 트랜잭션 안에서는 값이 변하지 않는다.
--    updated_at 은 "행이 실제로 바뀐 시각"이어야 하고, 폴링 변경 감지도 이 값을 본다.
--    → clock_timestamp() 로 교체.

--> statement-breakpoint
-- 양쪽 트리거가 공유하는 단일 판정 함수. 판단 근거는 언제나 테이블의 현재 상태다.
CREATE OR REPLACE FUNCTION assert_expense_balanced(target_id uuid) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  base      bigint;
  share_sum bigint;
BEGIN
  -- 지출이 없거나 soft delete 되었으면 검증 대상이 아니다
  SELECT amount_base INTO base
    FROM expenses
   WHERE id = target_id AND deleted_at IS NULL;

  IF base IS NULL THEN
    RETURN;
  END IF;

  SELECT COALESCE(SUM(share_amount), 0) INTO share_sum
    FROM expense_shares
   WHERE expense_id = target_id;

  -- share_sum = 0 을 면제하지 않는다.
  --   0001 의 expenses 쪽 트리거에는 `IF share_sum > 0` 면제가 있었는데, 그러면
  --   "살아있는 지출의 분담을 전부 삭제" 가 통과한다. 그 상태에서는 결제자에게만
  --   +amount_base 가 잡히고 부담이 아무에게도 없어서 순잔액 총합이 0이 되지 않는다.
  --   지연 검사는 커밋 시점에 돌므로 '분담을 아직 안 넣은 중간 상태' 를 봐줄 필요가 없다
  --   (같은 트랜잭션 안에서 분담까지 넣고 커밋한다).
  IF share_sum <> base THEN
    RAISE EXCEPTION
      '분담액 합계(%)가 지출 총액(%)과 다릅니다 [expense_id=%]',
      share_sum, base, target_id
      USING ERRCODE = 'check_violation';
  END IF;
END $$;

--> statement-breakpoint
CREATE OR REPLACE FUNCTION assert_share_sum() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM assert_expense_balanced(COALESCE(NEW.expense_id, OLD.expense_id));
  RETURN NULL;
END $$;

--> statement-breakpoint
CREATE OR REPLACE FUNCTION assert_expense_share_sum() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM assert_expense_balanced(NEW.id);
  RETURN NULL;
END $$;

--> statement-breakpoint
CREATE OR REPLACE FUNCTION touch_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  -- now() 는 트랜잭션 시각이라 한 트랜잭션 안에서 고정된다. 실제 변경 시각을 남긴다.
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END $$;
