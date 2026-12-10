-- 네이버 · 구글 로그인 (네 번째·다섯 번째 로그인 경로)
--
-- ## 왜 컬럼을 또 늘리는가 — `oauth_identities` 테이블을 만들지 않은 이유
--
-- 프로바이더가 넷이 되면 보통 `(user_id, provider, subject)` 테이블로 옮긴다. 여기서는
-- 옮기지 않았다. **`kakao_id` 는 로그인 조회 키이자 `0010`(탈퇴)·`0019`(모임통장)·`0020`
-- (애플)의 CHECK 가 직접 참조하는 컬럼**이고, 그 셋이 "활성 계정은 로그인 수단이 하나
-- 이상" 과 "모임통장은 영원히 로그인 불가" 라는 불변식을 DB 에서 지키고 있다. 별도
-- 테이블로 옮기면 그 불변식은 CHECK 로 쓸 수 없고(다른 테이블을 봐야 한다) 트리거가
-- 된다 — 지금 두 줄인 보장이 함수 두 개가 된다.
--
-- 컬럼 방식의 대가는 **프로바이더를 늘릴 때마다 CHECK 두 개를 다시 쓰는 것**이다.
-- 그 비용은 이 마이그레이션 한 장에 보인다. 여섯 번째가 생기면 그때 다시 판단한다.
--
-- ## 무엇을 저장하는가
--
-- | 컬럼 | 값 |
-- |---|---|
-- | `naver_sub` | 네이버가 애플리케이션마다 주는 고정 식별자 (`response.id`) |
-- | `google_sub` | 구글 ID 토큰의 `sub` (이 클라이언트에 고정) |
--
-- **`text` 다** — `kakao_id` 만 bigint 인 것은 카카오 회원번호가 정수라서다. 네이버는
-- 영숫자 해시, 구글은 21자리 숫자 문자열이라 둘 다 문자열로 둔다 (구글 `sub` 를 숫자로
-- 다루면 2^53 을 넘는 값에서 정밀도를 잃는다).
--
-- **이메일은 저장하지 않는다.** `0020` 과 같은 이유다 — `users.email` 은 비밀번호
-- 로그인의 아이디이고(`0013`), 소셜에서 받은 주소가 들어오면 같은 사람의 이메일 가입과
-- 충돌하거나 확인 메일 게이트(`0014`)에 걸린다.
--
-- ## 탈퇴
--
-- `kakao_id`·`apple_sub` 와 같이 **NULL 로 비운다.** 같은 네이버/구글로 다시 들어오면
-- 새 계정이다. UNIQUE 는 NULL 을 여러 개 허용하므로 탈퇴 행이 재가입을 막지 않는다.

--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "naver_sub" text;
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "google_sub" text;
--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_naver_sub_unique" UNIQUE ("naver_sub");
--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_google_sub_unique" UNIQUE ("google_sub");

--> statement-breakpoint
-- 빈 문자열이 들어오면 "연결됨" 으로 읽히면서 아무 계정과도 매칭되지 않는 유령이 된다
ALTER TABLE "users"
  ADD CONSTRAINT "users_naver_sub_not_blank_chk"
  CHECK ("naver_sub" IS NULL OR length(btrim("naver_sub")) > 0);
--> statement-breakpoint
ALTER TABLE "users"
  ADD CONSTRAINT "users_google_sub_not_blank_chk"
  CHECK ("google_sub" IS NULL OR length(btrim("google_sub")) > 0);

--> statement-breakpoint
-- ────────────── 활성 계정은 로그인 수단이 하나 이상 (0013 · 0019 · 0020) 에 둘을 더한다 ──────────────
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
    OR "naver_sub" IS NOT NULL
    OR "google_sub" IS NOT NULL
  );

--> statement-breakpoint
-- 모임통장 계정은 영원히 로그인할 수 없다 (0019) — 네이버·구글 연결도 막는다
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
      AND "naver_sub" IS NULL
      AND "google_sub" IS NULL
      AND "deleted_at" IS NULL
    )
  );
