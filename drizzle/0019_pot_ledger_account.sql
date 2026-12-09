-- 모임통장을 **장부의 참여자**로 만든다 (0018 의 모델을 바로잡는다)
--
-- ## 0018 이 틀린 지점
--
-- `0018` 은 "통장은 FK 에 넣을 수 없으니 장부에는 **담당자**가 낸 것으로 적고 화면에만
-- 통장으로 보여준다" 로 갔다. 그 결정이 운영 데이터에서 그대로 증상이 됐다
-- (`docs/settle-pot-ledger-plan-2026-12-09.md`):
--
--   1. 담당자 한 사람의 잔액에 **"내 몫" 과 "내가 들고 있는 공금" 이 섞인다.**
--      6명 중 4명은 맞고 통장 역할을 떠맡은 사람만 숫자가 터진다 — 그 사람은
--      −560,670 으로 보이는데 실제로 받을 돈은 +39,330 이었다.
--   2. 담당자를 바꿔도 **이미 입력한 통장 지출의 결제자는 따라오지 않는다.**
--      출금은 옛 담당자, 입금은 새 담당자로 갈라져 통장 역할이 두 사람이 된다.
--
-- 둘 다 같은 원인이다: **통장이라는 자리를 사람 한 명으로 치환했다.** 통장은 돈을
-- 보관하는 자리이고 사람은 그 자리를 관리하는 사람이다. 한 칸에 둘을 넣으면 섞인다.
--
-- ## 그래서 역할을 **둘로 나눈다**
--
-- | 역할 | 하는 일 | 어디에 |
-- |---|---|---|
-- | **장부상 계정** | 회비가 들어오고 지출이 나가는 자리. **잔액을 가진다** | `ledger_user_id` — 사람이 아닌 `users` 행 |
-- | **주인(관리자)** | 실제 계좌에 접근해 송금을 실행한다. **잔액에 영향 없음** | `owner_user_id` — 사람, 필수 |
--
-- 그 결과가 이 변경의 전부다:
--
--  - **통장 자금과 통장 주인이 완전히 분리된다.** 주인의 개인 잔액에는 자기 몫만 남는다.
--  - **주인을 바꿔도 과거 거래가 그대로다.** 지출·회비는 `ledger_user_id` 앞으로
--    적혀 있고 그 값은 바뀌지 않는다 — `0018` 의 2번 증상이 구조적으로 사라진다.
--  - **정산 엔진을 한 줄도 고치지 않는다.** 통장이 장부에서 참여자이므로
--    `sum(순잔액) == 0` 이 자동으로 유지된다. `0016` 이 피하려던 "FK nullable +
--    사람 또는 통장" 을 들이지 않고 같은 결과를 얻는다.
--
-- ## 통장 계정은 **사람이 아니다**
--
-- `users.kind = 'pot'` 이고 로그인 수단(`kakao_id`·`email`·`password_hash`)이 전부
-- NULL 이다 — CHECK 가 그걸 강제하므로 **영원히 로그인할 수 없다.** 그리고 사람 수에
-- 들어가지 않는다: 멤버 목록·초대·권한·알림·1인 평균·분담자·회비 대상자에서 전부
-- 빠진다. 앱은 `getTrip` 한 곳에서 걸러내고, DB 는 아래 트리거로 마지막 방어선을 둔다
-- (분담·회비 대상에 통장이 들어오면 거부한다).

--> statement-breakpoint
/*
  ────────────────────────── ① 사람이 아닌 계정 ──────────────────────────

  별도 테이블을 만들지 않고 `users` 에 `kind` 를 두는 이유: **19개 컬럼이
  `users.id` 를 참조한다.** 통장을 다른 테이블에 두면 지출의 결제자·보낸 돈의 수령자
  자리가 "사람 또는 통장" 이 되고, 그게 `0016`·`0018` 이 두 번 피한 바로 그 수정이다.
  같은 테이블에 두면 FK 가 한 가지 모양으로 남고 정산 엔진이 통장을 모르고도 맞는다.

  기본값 `'person'` 이라 기존 행은 전부 사람이다 — 백필이 필요 없다.
*/
ALTER TABLE "users" ADD COLUMN "kind" text NOT NULL DEFAULT 'person';

--> statement-breakpoint
ALTER TABLE "users"
  ADD CONSTRAINT "users_kind_chk" CHECK ("kind" IN ('person', 'pot'));

--> statement-breakpoint
/*
  `0013` 의 "활성 계정은 로그인 수단이 하나 이상" 에서 통장을 뺀다.

  그 제약은 **사람** 계정을 지키려고 만든 것이다(로그인할 수 없는 계정이 살아 있으면
  그건 버그다). 통장은 애초에 로그인하지 않는 자리라서 그 전제가 적용되지 않는다.
  제약을 없애지 않고 조건을 추가하는 이유: 사람 계정에 대해서는 그대로 지켜야 한다.
*/
ALTER TABLE "users" DROP CONSTRAINT "users_active_needs_login_chk";

--> statement-breakpoint
ALTER TABLE "users"
  ADD CONSTRAINT "users_active_needs_login_chk"
  CHECK (
    "kind" = 'pot'
    OR "deleted_at" IS NOT NULL
    OR "kakao_id" IS NOT NULL
    OR "password_hash" IS NOT NULL
  );

--> statement-breakpoint
/*
  **통장은 영원히 로그인할 수 없다.** 앱 코드가 통장 계정을 만들 때 실수로 이메일을
  넣거나, 나중에 누가 "통장도 계정이니까" 하며 비밀번호를 채우면 그건 **아무도 모르는
  공용 계정**이 된다 — 그 계정에는 모임 전체의 금전 기록이 달려 있다.

  `deleted_at` 도 막는다: 탈퇴는 사람에게만 있는 사건이고, 통장이 "탈퇴" 되면
  그 통장의 거래 기록이 가리키는 주체가 무엇인지 설명할 수 없다.
*/
ALTER TABLE "users"
  ADD CONSTRAINT "users_pot_no_login_chk"
  CHECK (
    "kind" <> 'pot'
    OR (
      "kakao_id" IS NULL
      AND "email" IS NULL
      AND "email_verified_at" IS NULL
      AND "password_hash" IS NULL
      AND "deleted_at" IS NULL
    )
  );

--> statement-breakpoint
/* 통장 계정은 소수다 — 부분 인덱스로 "이 행이 통장인가" 판정만 빠르게 한다 */
CREATE INDEX "users_pot_idx" ON "users" ("kind") WHERE "kind" = 'pot';

--> statement-breakpoint
/*
  ────────────────────────── ② 통장의 주인 ──────────────────────────

  `holder_user_id`(0018 의 "장부상 담당자")를 `owner_user_id` 로 **이름을 바꾼다.**
  값은 그대로 두지만 **뜻이 바뀐다**: 더 이상 장부에서 통장을 대신하지 않고,
  실제 계좌를 관리하고 송금을 실행하는 사람이다.

  이름을 바꾸는 쪽을 고른 이유: 옛 이름을 그대로 두면 "담당자" 가 장부상 대리인인지
  관리자인지 코드를 읽어야 알 수 있다. 뜻이 바뀐 칸을 같은 이름으로 쓰는 것이
  `0018` 이 `holder_name`(예금주 텍스트)과 `holder_user_id` 를 나란히 두고 헷갈렸던
  문제를 한 번 더 만드는 길이다.
*/
ALTER TABLE "trip_pots" RENAME COLUMN "holder_user_id" TO "owner_user_id";

--> statement-breakpoint
/*
  **주인은 필수다** (요청 항목: "모임통장 생성 시 주인 지정 필수").

  `0018` 은 `ON DELETE SET NULL` 로 비워질 수 있게 뒀고, 비면 통장 결제를 아예
  못 쓰게 막았다. 그 설계에서는 담당자가 곧 장부상 결제자였으니 비면 적을 곳이
  없었기 때문이다. 이제 장부는 `ledger_user_id` 가 받으므로 주인이 비어도 돈 기록은
  멀쩡하다 — 그래서 반대로 **반드시 한 명을 두게** 할 수 있다. 공동 계좌에 아무도
  책임자가 없는 상태가 실제 사고의 출발점이다.

  기존 행 중 비어 있는 것은 **통장을 등록한 사람**으로 채운다 (`0018` 과 같은 판단).
*/
UPDATE "trip_pots" SET "owner_user_id" = "created_by" WHERE "owner_user_id" IS NULL;

--> statement-breakpoint
ALTER TABLE "trip_pots" ALTER COLUMN "owner_user_id" SET NOT NULL;

--> statement-breakpoint
/*
  ────────────────────────── ③ 통장의 장부상 계정 ──────────────────────────

  이 칸이 이 마이그레이션의 핵심이다. 회비가 들어오고 지출이 나가는 자리이며
  **잔액을 가진다.** 주인이 바뀌어도 이 값은 바뀌지 않는다 — 그래서 주인을 바꿔도
  과거 거래 기록이 그대로 유지된다.

  먼저 nullable 로 추가하고, 아래 블록이 통장마다 계정을 만든 뒤 NOT NULL 로 올린다.
*/
ALTER TABLE "trip_pots" ADD COLUMN "ledger_user_id" uuid REFERENCES "users" ("id");

--> statement-breakpoint
/*
  ────────────────────────── ④ 데이터 이전 ──────────────────────────

  **돈을 다시 쓰는 마이그레이션이다.** 통장마다 계정을 만들고, 지금까지 담당자 앞으로
  적혀 있던 통장 거래를 그 계정으로 옮긴다. 옮기는 것은 두 종류뿐이다:

   - `contributions` 중 **모임통장으로 걷은 회비**의 수령자 (`dues.account_source='pot'`)
   - `expenses` 중 `paid_from_pot = true` 인 지출의 결제자

  `to_user = owner_user_id` 조건으로 찾지 않고 **회비의 수령 계좌 출처**로 찾는 이유:
  멤버 개인 계좌로 걷은 회비의 수령자가 우연히 통장 주인과 같은 사람일 수 있다.
  그 돈은 실제로 그 사람 통장에 있으므로 옮기면 거짓이 된다. 판단 기준은 "누구에게
  적혀 있나" 가 아니라 **"그 돈이 어디로 갔나"** 다.

  결제자는 UPDATE 가 아니라 **지우고 다시 넣는다.** `expense_payers` 의 기본키가
  (expense_id, user_id) 라서, 혹시 한 지출에 결제자가 둘 이상 적혀 있으면 둘을 같은
  값으로 UPDATE 하는 순간 기본키 충돌로 죽는다. 통장 결제는 정의상 한 줄이므로
  다시 깔아도 잃는 정보가 없다.

  합계 검증 트리거(`trg_expense_payers_sum`)는 DEFERRABLE INITIALLY DEFERRED 라
  이 블록 중간의 과도 상태를 보지 않고 커밋 시점에만 본다. 실패하면 트랜잭션 전체가
  롤백된다 — `migrate.mjs` 가 파일 하나를 한 트랜잭션으로 적용한다.
*/
DO $$
DECLARE
  p         RECORD;
  ledger_id uuid;
BEGIN
  FOR p IN
    SELECT "trip_id", "label", "owner_user_id" FROM "trip_pots" WHERE "ledger_user_id" IS NULL
  LOOP
    -- 사람이 아닌 계정. 로그인 수단은 전부 NULL 이다 (CHECK 가 강제한다)
    INSERT INTO "users" ("nickname", "kind") VALUES (p.label, 'pot')
      RETURNING "id" INTO ledger_id;

    /*
      이 여행의 멤버로 넣는다 — 지출의 결제자·보낸 돈의 수령자로 들어가려면
      `assertMembers` 류 검사를 통과해야 하고, 표시명도 여기서 온다.
      역할은 `viewer` 로 둔다: 권한을 가질 주체가 아니고, `owner` 로 두면
      "마지막 총무" 판정(`assertNotLastOwner`)이 통장을 사람으로 세게 된다.
    */
    INSERT INTO "trip_members" ("trip_id", "user_id", "role", "display_name")
      VALUES (p.trip_id, ledger_id, 'viewer', p.label);

    UPDATE "trip_pots" SET "ledger_user_id" = ledger_id WHERE "trip_id" = p.trip_id;

    -- ④-1 모임통장으로 걷은 회비의 수령자 → 통장 계정
    UPDATE "contributions" c SET "to_user" = ledger_id
     WHERE c."trip_id" = p.trip_id
       AND c."dues_id" IS NOT NULL
       AND c."to_user" <> ledger_id
       AND EXISTS (
         SELECT 1 FROM "dues" d
          WHERE d."id" = c."dues_id" AND d."account_source" = 'pot'
       );

    -- ④-2 통장에서 결제한 지출의 결제자 → 통장 계정 (한 줄로 다시 깐다)
    DELETE FROM "expense_payers"
     WHERE "expense_id" IN (
       SELECT "id" FROM "expenses" WHERE "trip_id" = p.trip_id AND "paid_from_pot"
     );

    INSERT INTO "expense_payers" ("expense_id", "user_id", "paid_amount")
    SELECT "id", ledger_id, "amount_base"
      FROM "expenses" WHERE "trip_id" = p.trip_id AND "paid_from_pot";

    UPDATE "expenses" SET "payer_user_id" = ledger_id
     WHERE "trip_id" = p.trip_id AND "paid_from_pot";
  END LOOP;
END $$;

--> statement-breakpoint
/* 통장마다 계정이 **반드시 하나** 있다 */
ALTER TABLE "trip_pots" ALTER COLUMN "ledger_user_id" SET NOT NULL;

--> statement-breakpoint
/*
  한 계정이 두 통장의 장부가 될 수는 없다. 그러면 두 모임의 돈이 한 잔액에 섞이고,
  그건 이 마이그레이션이 없애려는 바로 그 증상이다 (사람 한 명에 두 종류의 돈).
*/
ALTER TABLE "trip_pots"
  ADD CONSTRAINT "trip_pots_ledger_uniq" UNIQUE ("ledger_user_id");

--> statement-breakpoint
/*
  주인과 장부 계정은 **다른 행이어야 한다.** 같으면 0018 의 모델로 되돌아간 것이고,
  주인의 개인 잔액에 공금이 다시 섞인다.
*/
ALTER TABLE "trip_pots"
  ADD CONSTRAINT "trip_pots_owner_not_ledger_chk"
  CHECK ("owner_user_id" <> "ledger_user_id");

--> statement-breakpoint
/*
  ────────────────────────── ⑤ 방어선: 통장은 사람이 아니다 ──────────────────────────

  앱은 `getTrip` 한 곳에서 통장을 멤버 목록에서 거른다. 그 한 곳을 지나지 않는 경로가
  생기면(새 기능, 오프라인 큐의 옛 payload, 손으로 넣는 SQL) 통장이 사람처럼 튀어나와
  **1인 평균이 6→7 로 틀어지거나 통장에 분담액이 붙는다.** 그건 조용히 금액을 왜곡하는
  실패라서 DB 가 막아야 한다 (`0001` 의 원칙 — 애플리케이션 버그가 있어도 DB 가 막는다).

  ⑤-1 통장은 지출을 **분담하지 않는다.**
*/
CREATE OR REPLACE FUNCTION assert_share_user_is_person() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM users WHERE id = NEW.user_id AND kind = 'pot') THEN
    RAISE EXCEPTION
      '모임통장은 지출을 분담하지 않습니다 [user_id=%]', NEW.user_id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;

--> statement-breakpoint
CREATE CONSTRAINT TRIGGER trg_expense_shares_person
  AFTER INSERT OR UPDATE OF user_id ON "expense_shares"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION assert_share_user_is_person();

--> statement-breakpoint
/*
  ⑤-2 통장은 **회비를 내지 않는다.** 회비는 사람이 통장으로 보내는 돈이다 —
  통장이 납부 대상에 들어가면 목표 금액이 한 명분 늘고 영원히 미납으로 남는다.
*/
CREATE OR REPLACE FUNCTION assert_dues_member_is_person() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM users WHERE id = NEW.user_id AND kind = 'pot') THEN
    RAISE EXCEPTION
      '모임통장은 회비 납부 대상이 아닙니다 [user_id=%]', NEW.user_id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;

--> statement-breakpoint
CREATE CONSTRAINT TRIGGER trg_dues_members_person
  AFTER INSERT OR UPDATE OF user_id ON "dues_members"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION assert_dues_member_is_person();

--> statement-breakpoint
/*
  ⑤-3 통장 계정이 결제자로 들어왔으면 그 지출은 **그 여행의 통장 결제**여야 한다.

  두 가지를 막는다:
   - `paid_from_pot = false` 인데 통장이 낸 것으로 적힌 지출 (화면은 사람 이름을
     찾으려 하고 못 찾는다)
   - **다른 여행의 통장**이 결제자로 들어온 지출. `trip_members` 검사만으로는 막히지
     않는 경로가 생길 수 있고, 그러면 두 모임의 돈이 한 잔액에서 섞인다.
*/
CREATE OR REPLACE FUNCTION assert_pot_payer_consistent() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.user_id AND kind = 'pot') THEN
    RETURN NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM expenses e
      JOIN trip_pots p ON p.trip_id = e.trip_id
     WHERE e.id = NEW.expense_id
       AND e.paid_from_pot
       AND p.ledger_user_id = NEW.user_id
  ) THEN
    RAISE EXCEPTION
      '모임통장이 결제자인 지출은 그 여행의 통장 결제여야 합니다 [expense_id=% user_id=%]',
      NEW.expense_id, NEW.user_id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;

--> statement-breakpoint
CREATE CONSTRAINT TRIGGER trg_expense_payers_pot
  AFTER INSERT OR UPDATE OF user_id ON "expense_payers"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION assert_pot_payer_consistent();
