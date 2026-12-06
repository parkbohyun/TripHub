-- 메일 확인 (Postmark 연동)
--
-- `0013` 은 이메일을 **검증하지 않는다**고 못 박았다. 그때 이유는 하나였다:
-- "메일 발송 수단이 붙어 있지 않다". 이제 붙었으므로(Postmark) 그 전제가 사라졌다.
--
-- `0013` 이 `email_verified_at` 컬럼을 **미리 만들지 않은** 것은 의도였다 — 쓰지 않는
-- 컬럼은 "검증을 하고 있다" 는 오해를 만들고, 실제로 붙일 때 모양이 달라질 수도 있다.
-- 실제로 달라졌다: 컬럼 하나로는 부족하고 **토큰 테이블**이 필요하다.
--
-- ## 무엇이 달라지는가 — 그리고 무엇은 그대로인가
--
-- 달라지는 것: 이메일이 **그 사람의 주소임을 확인한 기록**이 생긴다.
-- 그대로인 것: **로그인은 여전히 확인 없이 된다.** 확인을 로그인 조건으로 걸면
--   - 메일이 스팸함에 들어갔거나 발송이 실패한 사람이 **자기 계정에서 잠긴다**
--   - 이미 가입한 사람들이 다음 접속에 전부 막힌다
--   얻는 것(계정 보호)보다 잃는 것(잠김)이 크다. 그래서 **부드러운 게이트**다 —
--   화면에 배너를 띄우고, 확인은 재촉하되 막지는 않는다.
--
-- 확인이 실제로 필요해지는 자리는 **비밀번호 재설정**이다 (아직 없다). 재설정은
-- "이 주소로 보낸 링크를 가진 사람 = 계정 주인" 이라는 전제 위에서만 안전하고,
-- 그 전제는 확인된 주소에서만 성립한다. 그때 이 컬럼이 전제 조건이 된다.
--
-- ## 백필하지 않는다
--
-- 기존 이메일 계정을 `email_verified_at = now()` 로 채우지 않는다. **확인한 적이
-- 없으므로 확인했다고 기록하면 거짓말**이고, 나중에 재설정이 그 기록을 믿는다.
-- 미확인으로 남기면 배너가 뜨고 본인이 한 번 누르면 끝난다 — 비용이 거의 없다.

--> statement-breakpoint
-- 이 주소가 본인 것임을 확인한 시각. NULL = 아직 확인 안 됨 (기본값)
ALTER TABLE "users" ADD COLUMN "email_verified_at" timestamptz;

--> statement-breakpoint
/*
  이메일이 없는데 확인됨은 **있을 수 없는 상태**다.

  이 제약이 실제로 잡는 것은 탈퇴다: 탈퇴는 `email` 을 NULL 로 만드는데
  (`0013` · `repo/account.ts`), 그때 `email_verified_at` 을 안 비우면
  "주소는 없는데 확인은 돼 있는" 행이 남는다. 그 상태로 같은 주소로 재가입하면
  이전 확인 기록과 섞여 보일 수 있다.

  코드가 함께 비우지만(`deleteAccount`), 빠뜨리면 **여기서 막힌다** — `0001` 의
  원칙과 같다. 애플리케이션 버그가 있어도 DB 가 마지막 방어선이다.
*/
ALTER TABLE "users"
  ADD CONSTRAINT "users_verified_needs_email_chk"
  CHECK ("email_verified_at" IS NULL OR "email" IS NOT NULL);

--> statement-breakpoint
/*
  ────────────────────────── 확인 토큰 ──────────────────────────

  왜 `users` 컬럼 하나로 안 되는가:

  1. **발송 이력이 필요하다.** 재발송 쿨다운(60초)과 하루 한도(5회)를 지키려면
     "언제 몇 번 보냈는지" 를 알아야 한다. 컬럼 하나면 마지막 시각만 남는다.
  2. **토큰은 수명을 가진 별개의 것**이다. 만들어지고, 한 번 쓰이고, 더 새 토큰에
     밀려 죽는다. 그 상태 변화를 `users` 에 섞으면 사용자 행 하나에 성격이 다른
     수명이 붙는다.

  토큰 **원본은 저장하지 않는다** — SHA-256 해시만 둔다. DB 가 유출되거나 로그에
  쿼리가 찍혀도 그걸로 확인 링크를 만들 수 없다. (근거는 `lib/email-token.ts` 주석)
*/
CREATE TABLE "email_verifications" (
  "id" bigserial PRIMARY KEY,
  "user_id" uuid NOT NULL REFERENCES "users" ("id") ON DELETE CASCADE,
  /*
    토큰을 발급한 **그 시점의 주소**. `users.email` 을 다시 읽지 않고 여기 박아 둔다 —
    확인 중에 이메일을 바꾸면 **옛 주소로 간 링크가 새 주소를 확인해 주면 안 된다.**
    (주소를 A 로 적어 메일을 받고, B 로 바꾼 뒤 A 링크를 누르면 B 가 확인된다 —
    B 의 주인이 아닐 수 있다)
  */
  "email" text NOT NULL,
  /* SHA-256 16진수 64자 */
  "token_hash" text NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "expires_at" timestamptz NOT NULL,
  /* 확인에 **사용된** 시각 */
  "consumed_at" timestamptz,
  /* 더 새 토큰에 밀렸거나 이메일이 바뀌어 **죽은** 시각 */
  "invalidated_at" timestamptz,

  CONSTRAINT "email_verifications_token_shape_chk"
    CHECK ("token_hash" ~ '^[0-9a-f]{64}$'),
  /* 조회는 소문자 한 가지 모양으로만 한다 (`users_email_shape_chk` 와 같은 판단) */
  CONSTRAINT "email_verifications_email_lower_chk"
    CHECK ("email" = lower("email")),
  CONSTRAINT "email_verifications_ttl_chk"
    CHECK ("expires_at" > "created_at"),
  /*
    사용됨과 무효화는 **동시에 참일 수 없다.** 둘 다 찍히면 "이미 확인됐다" 와
    "죽었다" 중 무엇을 사용자에게 말해야 할지 알 수 없어진다.
  */
  CONSTRAINT "email_verifications_closed_once_chk"
    CHECK ("consumed_at" IS NULL OR "invalidated_at" IS NULL)
);

--> statement-breakpoint
/* 확인은 이 인덱스로만 조회한다 (해시 하나로 찾는다) */
CREATE UNIQUE INDEX "email_verifications_token_hash_uq"
  ON "email_verifications" ("token_hash");

--> statement-breakpoint
/*
  **한 계정에 살아있는 토큰은 최대 하나.**

  이걸 DB 로 강제하는 이유: "새로 보내면 이전 링크가 죽는다" 는 보안 규칙인데,
  코드에만 두면 무효화를 빠뜨린 경로가 생기는 순간 **메일함에 쌓인 옛 링크가 모두
  살아 있는 상태**가 된다. 그건 조용히 생기고 아무 증상이 없다.

  동시에 두 번 재발송을 누르면 둘 중 하나가 23505 로 실패한다 — 그게 맞는 결과다
  (한 번만 보내야 한다). 호출부가 그 오류를 "방금 보냈습니다" 로 바꾼다.
*/
CREATE UNIQUE INDEX "email_verifications_live_uq"
  ON "email_verifications" ("user_id")
  WHERE "consumed_at" IS NULL AND "invalidated_at" IS NULL;

--> statement-breakpoint
/* 쿨다운·하루 한도 계산용 — 최근 발송부터 읽는다 */
CREATE INDEX "email_verifications_user_created_idx"
  ON "email_verifications" ("user_id", "created_at" DESC);
