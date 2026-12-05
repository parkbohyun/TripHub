-- 송금받을 계좌 (토스 딥링크 / 계좌 복사용)
--
-- **여행이 아니라 계정에 붙인다.** 계좌는 사람에게 딸린 값이라 여행마다 다시 입력하게 하면
-- 아무도 안 채운다. 대신 참여하는 모든 여행의 멤버에게 노출되므로,
-- 서버는 **내가 실제로 보낼 상대의 계좌만** 응답에 담는다 (server/repo/settle.ts).
--
-- 계좌번호는 **숫자만** 저장한다. 화면마다 다듬으면 어딘가는 반드시 빠뜨리므로
-- 저장 시점에 정규화하고 DB 가 한 번 더 막는다.
--
-- 은행명과 계좌번호는 **둘 다 있거나 둘 다 없어야** 한다. 반쪽만 채워지면
-- `supertoss://send?bank=&accountNo=…` 처럼 열리기만 하고 아무것도 안 되는 링크가 된다.

ALTER TABLE "users" ADD COLUMN "bank_name" text;
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "account_no" text;
--> statement-breakpoint
ALTER TABLE "users"
  ADD CONSTRAINT "users_account_no_digits_chk"
  CHECK ("account_no" IS NULL OR "account_no" ~ '^[0-9]{6,20}$');
--> statement-breakpoint
ALTER TABLE "users"
  ADD CONSTRAINT "users_bank_name_len_chk"
  CHECK ("bank_name" IS NULL OR (length(btrim("bank_name")) BETWEEN 1 AND 20));
--> statement-breakpoint
-- 반쪽 등록 금지 — 열리기만 하고 아무것도 안 되는 딥링크를 원천 차단한다
ALTER TABLE "users"
  ADD CONSTRAINT "users_payout_pair_chk"
  CHECK (("bank_name" IS NULL) = ("account_no" IS NULL));
