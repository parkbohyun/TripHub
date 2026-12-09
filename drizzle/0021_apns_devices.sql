-- iOS 앱 알림 (APNs 기기 토큰)
--
-- 앱의 WKWebView 에서는 웹 푸시가 동작하지 않는다 (`docs/appstore-release.md` 3-1).
-- 그래서 iOS 앱은 애플 푸시(APNs)로 받는다. 보내는 쪽은 웹 푸시와 **같은 함수**(`pushToUsers`)이고,
-- 받는 기기의 종류만 다르다.
--
-- ## 왜 `push_subscriptions` 에 넣지 않는가
--
-- 웹 푸시 행은 `endpoint`·`p256dh`·`auth` 가 전부 NOT NULL 이고 그게 맞다 — 셋 중 하나라도 없으면
-- 보낼 수 없다. APNs 는 토큰 하나뿐이라, 같은 테이블에 두면 세 컬럼을 NULL 허용으로 풀고
-- "종류에 따라 어느 컬럼이 필수인가" 를 CHECK 로 다시 묶어야 한다. 테이블을 나누는 편이 단순하다.
--
-- ## `environment`
--
-- Xcode 로 직접 설치한 개발 빌드의 토큰은 **sandbox** 서버에서만, TestFlight·스토어 빌드의 토큰은
-- **production** 서버에서만 통한다. 앱이 자기가 어느 쪽인지 알려주지 않으므로, 서버가 production 에
-- 먼저 보내고 `BadDeviceToken` 이면 sandbox 로 다시 보내 **맞은 쪽을 기록한다** (`server/apns.ts`).
-- NULL = 아직 모름.
--
-- 탈퇴 시 지운다 (`users` 행이 남으므로 CASCADE 가 걸리지 않는다 — `repo/account.ts`).

CREATE TABLE "apns_devices" (
  "id"           uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id"      uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  -- 기기 토큰 (16진수). 같은 기기에서 다른 계정으로 로그인하면 소유자가 넘어간다
  "token"        text NOT NULL UNIQUE,
  "environment"  text,
  "created_at"   timestamptz NOT NULL DEFAULT now(),
  "last_sent_at" timestamptz,
  "fail_count"   integer NOT NULL DEFAULT 0,
  CONSTRAINT "apns_devices_token_shape_chk" CHECK ("token" ~ '^[0-9a-f]{32,200}$'),
  CONSTRAINT "apns_devices_env_chk" CHECK ("environment" IS NULL OR "environment" IN ('production', 'sandbox'))
);
--> statement-breakpoint
CREATE INDEX "apns_devices_user_idx" ON "apns_devices" ("user_id");
