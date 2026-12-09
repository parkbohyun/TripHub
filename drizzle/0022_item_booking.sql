-- 일정 항목 ↔ 예약 연결
--
-- 일정 추가 화면에서 숙소·항공·기차·버스·렌터카·티켓의 **예약 정보**(체크인·체크아웃·
-- 예약번호·주소·예약 페이지)를 바로 적을 수 있게 한다. 전에는 같은 숙소를 일정에 한 번,
-- 예약 탭에 또 한 번 적어야 했다.
--
-- ## 왜 `itinerary_items` 에 컬럼을 늘리지 않는가
--
-- 예약 정보는 이미 `bookings` 에 전부 있다. 일정에 똑같은 컬럼을 또 만들면 **같은 숙소가
-- 두 테이블에 따로 저장된다** — 한쪽을 고쳐도 다른 쪽은 그대로다. 더 나쁜 것은
-- 일정 화면 상단의 숙소 배너와 `lib/stay-days.ts` 가 `bookings` 를 읽는다는 점이다:
-- 일정에 적은 숙소는 그 배너에 **나오지 않는다**. 지출 승격(`promote`)도 `bookings` 전용이다.
--
-- 그래서 저장 위치는 `bookings` 하나로 두고, 일정 항목이 그것을 **가리킨다**.
-- 일정에서 적어도 예약 탭에 나오고, 예약 탭에서 고쳐도 일정에 반영된다.
--
-- ## `ON DELETE SET NULL`
--
-- 일정을 지워도 예약은 남긴다. 예약번호와 체크인 시각은 현장에서 필요한 정보이고,
-- 일정표를 정리하다 일정 한 줄을 지운 것이 숙소 예약을 지울 이유는 아니다
-- (`deleteBooking` 이 승격된 지출을 남겨두는 것과 같은 판단).
--
-- `links.item_id` 가 이미 같은 모양으로 걸려 있다.

ALTER TABLE "bookings" ADD COLUMN "item_id" uuid REFERENCES "itinerary_items"("id") ON DELETE SET NULL;
--> statement-breakpoint
-- 한 일정에 예약은 **하나**다. 앱에서만 막으면 저장을 두 번 누른 순간 예약이 두 건 생기고,
-- 그 뒤로는 어느 쪽이 그 일정의 예약인지 코드가 고를 수 없다.
CREATE UNIQUE INDEX "bookings_item_uniq" ON "bookings" ("item_id")
  WHERE "item_id" IS NOT NULL AND "deleted_at" IS NULL;
