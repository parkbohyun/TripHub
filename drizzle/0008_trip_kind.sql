-- 술자리를 여행과 별개로 만들 수 있게 한다
--
-- **왜 새 테이블을 만들지 않는가**: 술자리도 멤버·초대·지출·분담·정산·알림이 전부 필요하다.
-- 그건 이 앱의 핵심 전부다. 테이블을 따로 두면 **정산 엔진을 두 벌** 갖게 되고,
-- 그 둘이 어긋나는 순간이 이 프로젝트에서 가장 위험한 사고다.
-- 그래서 술자리는 `kind = 'drink'` 인 여행이고, 다른 것은 **화면뿐**이다
-- (생성 폼 · 탭 구성). 여행 안에서 회식 차수를 기록하는 기존 방식도 그대로 남는다.
--
-- 기본값 `'trip'` 이라 기존 행은 손댈 필요가 없다(하위 호환 = 추가만).

ALTER TABLE "trips" ADD COLUMN "kind" text NOT NULL DEFAULT 'trip';
--> statement-breakpoint
ALTER TABLE "trips"
  ADD CONSTRAINT "trips_kind_chk" CHECK ("kind" IN ('trip', 'drink'));
--> statement-breakpoint
-- 목록에서 종류별로 나눠 보여주므로 정렬/필터가 이 컬럼을 탄다
CREATE INDEX IF NOT EXISTS "trips_kind_idx" ON "trips" ("kind");
