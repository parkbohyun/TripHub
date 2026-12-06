-- 비밀번호 재설정
--
-- `0013`·`0014` 가 "재설정은 없다" 고 적어 둔 것의 마지막 전제가 사라졌다.
-- `0013` 때는 메일 발송 수단이 없었고, `0014` 가 그걸 붙이면서 **확인된 주소**라는
-- 개념도 함께 생겼다. 재설정은 그 둘이 모두 있어야 안전하게 만들 수 있다.
--
-- ## 왜 **확인된 주소만** 받는가 (이 마이그레이션의 핵심 판단)
--
-- 재설정 링크는 **계정 자체를 넘긴다.** 그 링크를 보내는 주소가 정말 계정 주인의
-- 것인지 우리가 증명한 적이 없으면, 재설정은 "그 주소를 쥔 사람에게 계정을 주는
-- 기능" 이 된다.
--
-- 구체적인 사고: 가입할 때 주소를 잘못 적으면(`me@gmial.com`) 그 주소의 주인에게
-- 확인 메일이 간다. 그 사람은 무시한다 — 여기까지는 아무 피해가 없다. 그런데
-- 미확인 주소로도 재설정을 보내면, **그 사람이 나중에 "비밀번호 찾기" 를 눌러
-- 남의 계정(여행·지출·정산)을 가져갈 수 있다.**
--
-- 그래서 `email_verified_at IS NOT NULL` 을 전제로 한다. 비용은 안다:
-- **비밀번호를 잊었고 + 주소도 미확인**이면 이 경로로 복구할 수 없다. 다만 그 사람에게
-- 남은 길이 있다 — 세션이 30일 롤링이라 보통 아직 로그인돼 있고, 설정에서 주소를
-- 고쳐 확인하면 된다. 카카오 연결도 그대로 복구 경로다. 둘 다 없는 경우를 구제하려고
-- **모든 계정을 탈취 가능하게 만들지는 않는다.**
--
-- 화면은 이 조건을 **누르기 전에** 적는다 (`/forgot-password`) — 안 적으면
-- "보냈습니다" 를 보고 오지 않는 메일을 기다리게 된다.
--
-- ## 계정 존재를 알려주지 않는다
--
-- 요청 결과는 **언제나 같다.** 가입된 주소인지, 비밀번호가 있는지, 확인됐는지에
-- 따라 응답이 달라지면 이 기능이 **"이 서비스에 누가 가입했는지" 확인하는 도구**가
-- 된다. 그래서 응답은 하나이고, 속도 제한으로 대량 조회를 막는다.
--
-- ## 구조는 `0014` 와 **의도적으로 같다**
--
-- 토큰 테이블의 모양·제약·인덱스가 `email_verifications` 와 같다. 둘을 한 테이블로
-- 합치지 않은 이유는 **수명과 권한이 다르기** 때문이다(1시간 vs 24시간, 계정 탈취
-- vs 주소 증명). 한 테이블에 `kind` 컬럼을 두면 "재설정 토큰인데 24시간 유효" 같은
-- 상태를 **구조적으로 막을 수 없다.**

--> statement-breakpoint
CREATE TABLE "password_resets" (
  "id" bigserial PRIMARY KEY,
  "user_id" uuid NOT NULL REFERENCES "users" ("id") ON DELETE CASCADE,
  /*
    링크를 보낸 **그 시점의 주소**. 재설정 중에 주소가 바뀌면 옛 주소로 간 링크는
    죽어야 한다 — 안 그러면 A 로 링크를 받고 주소를 B 로 바꾼 뒤 A 링크로
    비밀번호를 바꿀 수 있다. (`0014` 와 같은 판단)
  */
  "email" text NOT NULL,
  /* SHA-256 16진수 64자. **원본 토큰은 저장하지 않는다.** */
  "token_hash" text NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  /* 유효기간 1시간 — 확인 메일(24시간)보다 짧다 (근거는 `lib/email-token.ts`) */
  "expires_at" timestamptz NOT NULL,
  /* 실제로 비밀번호를 바꾼 시각 */
  "consumed_at" timestamptz,
  /* 더 새 요청에 밀렸거나, 비밀번호가 다른 경로로 바뀌어 죽은 시각 */
  "invalidated_at" timestamptz,
  /*
    요청을 보낸 IP. **남기는 이유는 사후 확인뿐이다** — "내 계정에 재설정 메일이
    왔다" 는 신고를 받았을 때 그게 어디서 왔는지 볼 수 있어야 한다. 속도 제한은
    메모리 카운터가 한다(`login-guard`).

    IP 는 개인정보다. 그래서 **선택 컬럼**이고, 프록시 헤더가 없으면 NULL 로 둔다.
  */
  "requested_ip" text,

  CONSTRAINT "password_resets_token_shape_chk"
    CHECK ("token_hash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "password_resets_email_lower_chk"
    CHECK ("email" = lower("email")),
  CONSTRAINT "password_resets_ttl_chk"
    CHECK ("expires_at" > "created_at"),
  /* 사용됨과 무효화는 동시에 참일 수 없다 — 둘 다면 무엇을 말해야 할지 알 수 없다 */
  CONSTRAINT "password_resets_closed_once_chk"
    CHECK ("consumed_at" IS NULL OR "invalidated_at" IS NULL)
);

--> statement-breakpoint
CREATE UNIQUE INDEX "password_resets_token_hash_uq"
  ON "password_resets" ("token_hash");

--> statement-breakpoint
/*
  **한 계정에 살아있는 재설정 토큰은 최대 하나.**

  확인 토큰보다 이쪽이 더 중요하다. 재설정 링크가 메일함에 여러 개 살아 있으면,
  그중 아무거나 하나로 계정을 가져갈 수 있다 — "새로 요청했으니 옛 링크는 죽었다"
  가 코드에만 있으면 무효화를 빠뜨린 경로가 생기는 순간 조용히 깨진다.
*/
CREATE UNIQUE INDEX "password_resets_live_uq"
  ON "password_resets" ("user_id")
  WHERE "consumed_at" IS NULL AND "invalidated_at" IS NULL;

--> statement-breakpoint
/* 쿨다운·하루 한도 계산용 */
CREATE INDEX "password_resets_user_created_idx"
  ON "password_resets" ("user_id", "created_at" DESC);
