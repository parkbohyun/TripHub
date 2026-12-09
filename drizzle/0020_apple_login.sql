-- Sign in with Apple (iOS 앱 전용 세 번째 로그인 경로)
--
-- ## 왜 필요한가
--
-- 앱스토어 지침 4.8: 제3자 로그인(카카오)을 쓰는 앱은 **이메일을 숨길 수 있는** 대체 로그인을
-- 함께 제공해야 한다. 자체 이메일·비밀번호(0013)는 주소를 숨길 수 없어서 그 조건을 채우지 못한다.
--
-- ## 무엇을 저장하는가
--
-- | 컬럼 | 값 | 이유 |
-- |---|---|---|
-- | `apple_sub` | 애플이 앱마다 주는 고정 사용자 ID | 로그인 조회 키 (`kakao_id` 와 같은 자리) |
-- | `apple_refresh_token` | 코드 교환으로 받은 refresh token | **탈퇴할 때 애플에 연결 해제(revoke)를 요청**하려면 필요하다 (지침 5.1.1(v)) |
--
-- **애플이 주는 이메일은 저장하지 않는다.** `users.email` 은 비밀번호 로그인의 아이디이고
-- (0013 의 불변식), 숨김 릴레이 주소가 들어오면 같은 사람의 이메일 가입과 충돌하거나
-- 확인 메일 게이트(0014)에 걸린다. 이름도 닉네임 한 번 채우는 데만 쓴다.
--
-- ## 탈퇴
--
-- `kakao_id` 와 같이 **NULL 로 비운다** — 같은 애플 ID 로 다시 들어오면 새 계정이다.
-- UNIQUE 는 NULL 을 여러 개 허용하므로 탈퇴 행이 재가입을 막지 않는다 (0010 과 같은 판단).

--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "apple_sub" text;
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "apple_refresh_token" text;
--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_apple_sub_unique" UNIQUE ("apple_sub");

--> statement-breakpoint
-- 토큰만 있고 계정 연결이 없으면 **누구의 연결을 끊는 토큰인지** 설명할 수 없다
ALTER TABLE "users"
  ADD CONSTRAINT "users_apple_token_needs_sub_chk"
  CHECK ("apple_refresh_token" IS NULL OR "apple_sub" IS NOT NULL);

--> statement-breakpoint
-- ────────────── 활성 계정은 로그인 수단이 하나 이상 (0013 · 0019) 에 애플을 더한다 ──────────────
ALTER TABLE "users" DROP CONSTRAINT "users_active_needs_login_chk";
--> statement-breakpoint
ALTER TABLE "users"
  ADD CONSTRAINT "users_active_needs_login_chk"
  CHECK (
    "kind" = 'pot'
    OR "deleted_at" IS NOT NULL
    OR "kakao_id" IS NOT NULL
    OR "password_hash" IS NOT NULL
    OR "apple_sub" IS NOT NULL
  );

--> statement-breakpoint
-- 모임통장 계정은 영원히 로그인할 수 없다 (0019) — 애플 연결도 막는다
ALTER TABLE "users" DROP CONSTRAINT "users_pot_no_login_chk";
--> statement-breakpoint
ALTER TABLE "users"
  ADD CONSTRAINT "users_pot_no_login_chk"
  CHECK (
    "kind" <> 'pot'
    OR (
      "kakao_id" IS NULL
      AND "email" IS NULL
      AND "email_verified_at" IS NULL
      AND "password_hash" IS NULL
      AND "apple_sub" IS NULL
      AND "deleted_at" IS NULL
    )
  );
