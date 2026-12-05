-- 여행지 좌표 캐시 (날씨용)
--
-- 목적지는 `destination` 텍스트("오사카")로만 갖고 있어서 날씨를 볼 수 없다.
-- 매번 지오코딩을 부르면 외부 API 를 낭비하고 느려지므로, 한 번 찾은 좌표를 여행에 붙여둔다.
--
-- `geo_name` 을 함께 저장하는 이유: 사용자가 "오사카"라고 적었을 때 실제로 어디를 찾았는지
-- ("오사카 시, 일본 오사카 부") 화면에 보여줘야 한다. 엉뚱한 곳의 날씨를 보고 있으면
-- 사용자가 알아차릴 방법이 없다.
--
-- `destination` 이 바뀌면 좌표를 무효화해야 한다 → 앱 코드에서 NULL 로 되돌린다.

ALTER TABLE "trips" ADD COLUMN "lat" double precision;
--> statement-breakpoint
ALTER TABLE "trips" ADD COLUMN "lng" double precision;
--> statement-breakpoint
-- 예보 시각을 현지 기준으로 맞추기 위한 IANA 타임존 (예: Asia/Tokyo)
ALTER TABLE "trips" ADD COLUMN "geo_timezone" text;
--> statement-breakpoint
-- 지오코딩이 실제로 찾은 지명 — 화면에 그대로 보여준다
ALTER TABLE "trips" ADD COLUMN "geo_name" text;
--> statement-breakpoint
-- 조회 시각. 실패한 경우와 아직 안 해본 경우를 구분하려고 둔다
-- (실패해도 이 값을 채워 매 요청마다 재시도하지 않게 한다)
ALTER TABLE "trips" ADD COLUMN "geocoded_at" timestamptz;
