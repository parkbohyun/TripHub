-- 여행의 기본 이동수단
--
-- 지도 탭에서 고르면 그 여행 전체가 그 수단으로 계산된다 (핀 1→2 예상 이동 시간).
-- 일정마다 다르게 두지 않는 이유: 한 여행은 보통 한 방식으로 움직인다
-- ("이번엔 렌트카", "이번엔 지하철"). 구간마다 고르게 하면 매번 정해야 하고,
-- 정하지 않은 구간은 무엇으로 계산할지가 다시 애매해진다.
--
-- `car` 만 실제 경로(카카오모빌리티)를 받을 수 있고 나머지는 직선거리 추정이다
-- (src/lib/travel.ts). 그래서 화면이 "추정"임을 함께 표시한다.
--
-- 기본값 `transit`: 이 앱의 여행은 대부분 도시 여행이고, 렌트카는 미리 정하는 편이다.

ALTER TABLE "trips" ADD COLUMN "transport_mode" text NOT NULL DEFAULT 'transit';
--> statement-breakpoint
ALTER TABLE "trips"
  ADD CONSTRAINT "trips_transport_mode_chk"
  CHECK ("transport_mode" IN ('walk', 'bike', 'transit', 'car'));
