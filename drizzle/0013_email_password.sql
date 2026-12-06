-- 이메일·비밀번호 로그인 (카카오 외 두 번째 경로)
--
-- 지금까지 로그인 경로는 카카오 하나였다. 카카오 계정이 없는 사람은 쓸 수 없고,
-- 심사용 계정 하나(`review-account.ts`)를 예약 음수 `kakao_id` 로 끼워 넣어
-- 겨우 돌려쓰고 있었다. 그 우회가 필요했다는 것 자체가 두 번째 경로가 없다는 증거다.
--
-- ## 활성 계정의 불변식을 바꾼다
--
-- `0010` 은 "살아있는 계정은 반드시 카카오 연결이 있어야 한다" 였다. 그때는 그게
-- 맞았다 — 로그인 경로가 하나였으니 `kakao_id` 가 없으면 **아무도 못 들어오는
-- 계정**이 되고, 그건 "로그인 못 하는데 살아있는 계정" 이다.
--
-- 이제 경로가 둘이므로 불변식도 "**로그인 수단이 하나 이상**" 으로 넓힌다.
-- 지키려는 성질은 그대로다: 살아있는 계정에는 들어올 방법이 있어야 한다.
--
-- ## 이메일 검증·비밀번호 재설정은 **없다**
--
-- 메일 발송 수단이 붙어 있지 않다. 그래서 이 마이그레이션은 이메일을 **검증된 주소로
-- 취급하지 않는다** — 사실상 "이메일처럼 보이는 아이디" 다.
--   - `email_verified_at` 같은 컬럼을 미리 만들지 않는다. 쓰지 않는 컬럼은 "검증을
--     하고 있다" 는 오해를 만들고, 실제로 붙일 때 모양이 달라질 수도 있다.
--   - 비밀번호를 잊으면 복구 경로는 **카카오 연결**뿐이다. 가입 화면이 그 사실을
--     먼저 알린다 (`app/signup`).
--
-- ## 탈퇴와의 관계 (보안)
--
-- `0010` 의 탈퇴는 `kakao_id` 를 NULL 로 만들어 로그인을 끊었다. 비밀번호가 생기면
-- **그 경로로는 계속 들어올 수 있다** — 그래서 `deleteAccount` 가 `email` 과
-- `password_hash` 도 함께 비운다(`repo/account.ts`). 아래 제약이 그걸 강제하지는
-- 못하므로(탈퇴 계정은 수단 없이도 허용된다) 코드와 스모크 테스트로 막는다.

--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "email" text;
--> statement-breakpoint
-- `scrypt:<N>:<r>:<p>:<salt>:<key>` — 구분자가 `$` 가 아닌 이유는 `lib/password-hash.ts` 주석
ALTER TABLE "users" ADD COLUMN "password_hash" text;
--> statement-breakpoint
-- 비밀번호를 바꾼 시각. 화면에 "마지막 변경" 을 적고, 변경 시 다른 기기 세션을 끊은 근거가 된다
ALTER TABLE "users" ADD COLUMN "password_updated_at" timestamptz;
--> statement-breakpoint
-- 약관·개인정보처리방침 동의 시각. 가입 경로에서만 채운다 (카카오 로그인은 기존 동의 흐름)
ALTER TABLE "users" ADD COLUMN "terms_agreed_at" timestamptz;

--> statement-breakpoint
-- ────────────────────── 활성 계정은 로그인 수단이 하나 이상 ──────────────────────
ALTER TABLE "users" DROP CONSTRAINT "users_active_needs_kakao_chk";
--> statement-breakpoint
ALTER TABLE "users"
  ADD CONSTRAINT "users_active_needs_login_chk"
  CHECK (
    "deleted_at" IS NOT NULL
    OR "kakao_id" IS NOT NULL
    OR "password_hash" IS NOT NULL
  );

--> statement-breakpoint
-- ────────────────────── 이메일·비밀번호는 짝이다 ──────────────────────
-- 이메일이 곧 아이디다. 비밀번호만 있고 이메일이 없으면 **로그인할 방법이 없는 비밀번호**다.
ALTER TABLE "users"
  ADD CONSTRAINT "users_password_needs_email_chk"
  CHECK ("password_hash" IS NULL OR "email" IS NOT NULL);

--> statement-breakpoint
/*
  이메일 모양 검사. **앱이 이미 zod 로 보지만 DB 가 마지막 방어선이다**
  (`0001` 의 원칙과 같다 — 애플리케이션 버그가 있어도 DB 가 막는다).

  `email = lower(email)` 을 강제하는 이유: 대소문자만 다른 두 계정이 생기면
  사용자는 `A@x.com` 으로 가입하고 `a@x.com` 으로 로그인을 시도한다. 저장 시점에
  소문자로 고정하면 조회도 한 가지 모양만 다루면 된다.

  정규식을 느슨하게 둔 이유: 이메일의 정확한 문법(RFC 5322)은 괄호 주석까지 허용하고,
  엄격하게 막으면 **실제로 쓰는 주소를 거부**한다. 여기서 막아야 하는 것은
  공백·`@` 누락·과도한 길이처럼 분명히 잘못된 값이다.
*/
ALTER TABLE "users"
  ADD CONSTRAINT "users_email_shape_chk"
  CHECK (
    "email" IS NULL
    OR (
      "email" = lower("email")
      AND "email" ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
      AND length("email") BETWEEN 6 AND 254
    )
  );

--> statement-breakpoint
ALTER TABLE "users"
  ADD CONSTRAINT "users_password_hash_shape_chk"
  CHECK ("password_hash" IS NULL OR "password_hash" LIKE 'scrypt:%');

--> statement-breakpoint
/*
  이메일은 **살아있는 계정 안에서만** 유일하다.

  전역 UNIQUE 로 두지 않는 이유: 탈퇴하면 `email` 을 비우므로 충돌하지 않지만,
  혹시 남아 있는 탈퇴 행이 같은 주소를 쥐고 있으면 **그 주소는 영원히 재가입 불가**가 된다.
  같은 판단을 `0010` 이 `kakao_id` 에서 이미 했다 (UNIQUE 는 NULL 을 여러 개 허용한다).
*/
CREATE UNIQUE INDEX "users_email_active_uq"
  ON "users" ("email")
  WHERE "deleted_at" IS NULL AND "email" IS NOT NULL;
