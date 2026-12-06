-- 모임통장 · 회비 모으기
--
-- 총무가 "1인당 3만원씩 걷겠다" 를 만들고, 멤버들이 토스로 보내고, 총무가 입금을
-- 확인하는 흐름이다.
--
-- ## 지출 정산과 **다른 기능**이다 (이게 이 마이그레이션의 전제)
--
-- 이미 있는 것과 혼동하기 쉬우므로 경계를 분명히 적어 둔다.
--
-- | | 지출 정산 (`expenses`·`settlements`·`contributions`) | 회비 모으기 (`dues`) |
-- |---|---|---|
-- | 금액의 출처 | **실제 지출에서 계산**된다 | 총무가 **정한다** (1인당 얼마) |
-- | 받는 쪽 | 반드시 **사람** (FK `users`) | 사람 계좌 **또는 모임통장** |
-- | 끝나는 시점 | 순잔액이 0이 될 때 | 총무가 종료할 때 |
--
-- 그래서 `summarize()` 와 `settlements` 를 **건드리지 않는다.** 모임통장을 지출 정산의
-- 잔액 보유자로 넣으려면 `contributions`·`settlements` 의 FK 를 nullable 로 바꾸고
-- 엔진에 "사람 또는 통장" 개념을 넣어야 하는데, 그건 이 앱에서 가장 위험한 수정이다
-- (금액 불변식이 그 위에 서 있다). 운영자도 같은 판단을 했다 — 회비 모으기 안에서만 쓴다.
--
-- 결과적으로 **모임통장에 낸 회비는 지출 정산의 내 잔액에서 빠지지 않는다.** 그건
-- 숨기지 않고 화면에 적는다(회비 현황에서 따로 관리한다는 것을 말한다). 숫자가 설명되지
-- 않는 것보다, 두 장부가 따로 있다는 것을 분명히 말하는 편이 낫다.

--> statement-breakpoint
/*
  ────────────────────────── 모임통장 ──────────────────────────

  **여행당 하나.** 그래서 `trip_id` 가 그대로 기본키다 — 별도 `id` 를 두면 "이 여행의
  모임통장" 을 찾을 때마다 정렬·선택 기준이 필요해지고, 두 개가 생길 수 있는 모양이
  된다. 모임통장이 둘인 상황은 이 앱이 풀어야 하는 문제가 아니다.

  **`users.bank_name`/`account_no` 를 재사용하지 않는다.** 그건 개인 계좌이고 계정에
  딸린 값이다. 모임통장은 여행에 딸리고, 여행이 끝나면 함께 사라져야 한다
  (`ON DELETE CASCADE`). 둘을 한 자리에 두면 "누구 계좌인지" 가 모호해진다.

  예금주(`holder_name`)를 **따로 받는다.** 개인 계좌는 등록한 사람이 곧 예금주지만,
  모임통장은 통장 이름이 사람 이름과 다를 수 있다("○○산악회"). 보내는 사람이 토스에서
  보는 이름과 화면에 적힌 이름이 다르면 거기서 멈춘다.
*/
CREATE TABLE "trip_pots" (
  "trip_id" uuid PRIMARY KEY REFERENCES "trips" ("id") ON DELETE CASCADE,
  /* 화면에 쓰는 이름. 기본값이 있으므로 총무가 비워도 된다 */
  "label" text NOT NULL DEFAULT '모임통장',
  "bank_name" text NOT NULL,
  /* **숫자만** 저장한다 (`users.account_no` 와 같은 규칙 — 읽는 쪽에서 다듬지 않는다) */
  "account_no" text NOT NULL,
  "holder_name" text NOT NULL,
  "created_by" uuid NOT NULL REFERENCES "users" ("id"),
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT "trip_pots_account_digits_chk" CHECK ("account_no" ~ '^[0-9]{6,20}$'),
  CONSTRAINT "trip_pots_bank_len_chk" CHECK (length("bank_name") BETWEEN 1 AND 30),
  CONSTRAINT "trip_pots_holder_len_chk" CHECK (length("holder_name") BETWEEN 1 AND 30),
  CONSTRAINT "trip_pots_label_len_chk" CHECK (length("label") BETWEEN 1 AND 30)
);

--> statement-breakpoint
/*
  ────────────────────────── 회비 모으기 ──────────────────────────

  ## 수령 계좌를 **스냅샷**한다

  `account_source` 가 어디서 왔는지만 남기고, 실제 은행명·계좌번호·예금주는 **이 행에
  복사해 둔다.** 참조로만 두면 안 되는 이유:

  - 총무가 나중에 개인 계좌를 바꾸면, **이미 끝난 회비의 "어디로 보냈는지" 가 조용히
    달라진다.** 그건 기록이 아니라 거짓이 된다.
  - 모임통장을 지우면 과거 회비의 수령 계좌가 사라진다.

  같은 판단을 이 저장소가 이미 하고 있다 — `trip_members.display_name` 은 계정 닉네임을
  참조하지 않고 여행마다 복사해 둔다(멤버들이 그 이름으로 알고 있으므로).

  ## 마감일은 **선택**이다

  "마감 없이 걷는" 회비가 실제로 있다(여행 전까지 아무 때나). 필수로 두면 총무가
  아무 날짜나 넣게 되고, 그 날짜는 지나면 거짓 정보가 된다.
*/
CREATE TABLE "dues" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "trip_id" uuid NOT NULL REFERENCES "trips" ("id") ON DELETE CASCADE,
  "title" text NOT NULL,
  /* 생성 시점의 1인당 금액. 사람별 금액은 `dues_members.amount` 가 따로 들고 있다 */
  "amount" bigint NOT NULL,
  /* 납부 마감일 (선택). KST 날짜 문자열로 다룬다 — 시각은 의미가 없다 */
  "due_date" date,

  /* ── 수령 계좌 (스냅샷) ── */
  /* `pot` 모임통장 · `member` 멤버 개인 계좌 · `custom` 이 회비 전용으로 직접 입력 */
  "account_source" text NOT NULL,
  /* `member` 일 때 누구 계좌인지 (표시용). 다른 경우에는 NULL */
  "payee_user_id" uuid REFERENCES "users" ("id"),
  "bank_name" text NOT NULL,
  "account_no" text NOT NULL,
  "holder_name" text NOT NULL,

  "memo" text,
  /* `open` 걷는 중 · `closed` 종료 */
  "status" text NOT NULL DEFAULT 'open',
  "closed_at" timestamptz,
  "created_by" uuid NOT NULL REFERENCES "users" ("id"),
  "created_at" timestamptz NOT NULL DEFAULT now(),
  /* 되돌릴 수 있게 soft delete (`contributions` 와 같은 방식) */
  "deleted_at" timestamptz,

  CONSTRAINT "dues_amount_pos_chk" CHECK ("amount" > 0),
  CONSTRAINT "dues_title_len_chk" CHECK (length("title") BETWEEN 1 AND 60),
  CONSTRAINT "dues_source_chk" CHECK ("account_source" IN ('pot', 'member', 'custom')),
  CONSTRAINT "dues_status_chk" CHECK ("status" IN ('open', 'closed')),
  /*
    **종료 상태와 종료 시각은 한 몸이다.** 둘 중 하나만 바뀌면 "종료됐는데 언제인지
    모르는" 또는 "시각은 있는데 걷는 중인" 행이 남는다. 불리언 등식으로 묶는다.
  */
  CONSTRAINT "dues_closed_pair_chk"
    CHECK (("status" = 'closed') = ("closed_at" IS NOT NULL)),
  /* `member` 면 누구 계좌인지 반드시 있어야 하고, 아니면 반드시 없어야 한다 */
  CONSTRAINT "dues_payee_matches_source_chk"
    CHECK (
      CASE WHEN "account_source" = 'member'
        THEN "payee_user_id" IS NOT NULL
        ELSE "payee_user_id" IS NULL
      END
    ),
  CONSTRAINT "dues_account_digits_chk" CHECK ("account_no" ~ '^[0-9]{6,20}$'),
  CONSTRAINT "dues_bank_len_chk" CHECK (length("bank_name") BETWEEN 1 AND 30),
  CONSTRAINT "dues_holder_len_chk" CHECK (length("holder_name") BETWEEN 1 AND 30)
);

--> statement-breakpoint
/* 살아있는 회비만 목록에 쓴다 — 조건·이름을 `contributions_alive_idx` 와 같은 모양으로 둔다 */
CREATE INDEX "dues_alive_idx"
  ON "dues" ("trip_id", "created_at" DESC)
  WHERE "deleted_at" IS NULL;

--> statement-breakpoint
/*
  ────────────────────────── 납부 대상자 ──────────────────────────

  ## 금액을 사람별로 들고 있는 이유

  `dues.amount` 하나로 전원을 계산하면, 총무가 금액을 고치는 순간 **이미 낸 사람의
  납부 금액까지 바뀐다.** 3만원을 내고 확인까지 받은 사람이 "5만원 중 3만원 납부"로
  보이게 된다. 배정 시점의 금액을 각 행에 박아 두면 그 일이 생기지 않는다.

  ## 상태 세 단계 — `settlements` 와 **같은 규칙**

  `unpaid` → `sent`(참여자가 "보냈어요") → `paid`(총무가 입금 확인).

  **토스는 이체 결과를 우리에게 알려주지 않는다.** 그래서 `sent` 를 납부로 세지 않는다 —
  앱만 열고 취소했는데 "납부 완료" 가 되면 그건 우리가 만들어낸 거짓 기록이다.
  모인 금액은 `paid` 만 더한다. 같은 판단을 정산 송금이 이미 하고 있다
  (`sent` 는 잔액에 영향 없음, `confirmed` 만 반영).

  총무가 현금으로 받았으면 `sent` 를 거치지 않고 바로 `paid` 로 갈 수 있다.
*/
CREATE TABLE "dues_members" (
  "dues_id" uuid NOT NULL REFERENCES "dues" ("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL REFERENCES "users" ("id"),
  /* 배정 시점의 금액 (위 주석 참고) */
  "amount" bigint NOT NULL,
  "status" text NOT NULL DEFAULT 'unpaid',
  /* 참여자가 "보냈어요" 를 누른 시각 */
  "sent_at" timestamptz,
  /* 총무가 입금을 확인한 시각 */
  "paid_at" timestamptz,
  /* 누가 확인했는지 — "내가 안 눌렀는데" 를 가릴 수 있어야 한다 */
  "confirmed_by" uuid REFERENCES "users" ("id"),
  /* 총무 메모 (예: "현금으로 받음") */
  "note" text,

  PRIMARY KEY ("dues_id", "user_id"),

  CONSTRAINT "dues_members_amount_pos_chk" CHECK ("amount" > 0),
  CONSTRAINT "dues_members_status_chk" CHECK ("status" IN ('unpaid', 'sent', 'paid')),
  /* 상태와 시각을 한 몸으로 묶는다 (위 `dues_closed_pair_chk` 와 같은 이유) */
  CONSTRAINT "dues_members_paid_pair_chk"
    CHECK (("status" = 'paid') = ("paid_at" IS NOT NULL)),
  CONSTRAINT "dues_members_sent_needs_time_chk"
    CHECK ("status" <> 'sent' OR "sent_at" IS NOT NULL),
  /* 미납이면 보낸 시각도 없어야 한다 — 되돌릴 때 함께 비우는 것을 강제한다 */
  CONSTRAINT "dues_members_unpaid_clean_chk"
    CHECK ("status" <> 'unpaid' OR ("sent_at" IS NULL AND "paid_at" IS NULL)),
  /* 확인된 납부에는 확인한 사람이 있어야 한다 */
  CONSTRAINT "dues_members_confirmed_by_chk"
    CHECK ("paid_at" IS NULL OR "confirmed_by" IS NOT NULL)
);

--> statement-breakpoint
/* "내가 낼 회비" 조회 — 사용자 기준으로 먼저 찾는다 */
CREATE INDEX "dues_members_user_idx" ON "dues_members" ("user_id");
