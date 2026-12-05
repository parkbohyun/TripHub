-- 웹 푸시 구독 (Phase 7)
--
-- 카카오톡 알림은 이 인프라로 불가능하다 — 기존 notify-api 는 "나에게 보내기" 기반이라
-- 토큰 소유자 본인에게만 보낼 수 있다(계획서 0-4). 그래서 전 멤버에게 갈 수 있는
-- 표준 웹 푸시를 쓴다.
--
-- 한 사용자가 여러 기기를 쓸 수 있으므로 (user_id, endpoint) 가 아니라 endpoint 를 키로 둔다.
-- endpoint 는 푸시 서비스가 발급하는 URL 이고 기기·브라우저마다 유일하다.
-- 기기를 초기화하거나 알림을 끄면 그 endpoint 는 404/410 을 돌려주고, 그때 행을 지운다.

CREATE TABLE "push_subscriptions" (
  "id"          uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id"     uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "endpoint"    text NOT NULL UNIQUE,
  "p256dh"      text NOT NULL,
  "auth"        text NOT NULL,
  "user_agent"  text,
  "created_at"  timestamptz NOT NULL DEFAULT now(),
  "last_sent_at" timestamptz,
  -- 연속 실패 횟수. 네트워크 문제로 한두 번 실패한 것과 만료된 구독을 구분한다.
  "fail_count"  integer NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE INDEX "push_subscriptions_user_idx" ON "push_subscriptions" ("user_id");
