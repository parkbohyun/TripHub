import { requireMemberPage } from '@/server/auth';
import { listBookings } from '@/server/repo/bookings';
import { getTripPot } from '@/server/repo/dues';
import { listItems } from '@/server/repo/itinerary';
import { getTrip } from '@/server/repo/trips';
import { tripWeather } from '@/server/weather';
import { PlanBoard } from './plan-board';

export const dynamic = 'force-dynamic';

export default async function PlanPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requireMemberPage(id, { next: `/t/${id}/plan` });
  /** 통장은 예약 상세의 "결제 ○○" 를 적는 데만 쓴다 (0022) — 통장은 `trip.members` 에 없다 */
  const [trip, items, weather, bookings, pot] = await Promise.all([
    getTrip(ctx),
    listItems(ctx),
    tripWeather(ctx),
    listBookings(ctx),
    getTripPot(id),
  ]);

  const nameOf: Record<string, string> = {};
  for (const m of trip.members) nameOf[m.userId] = m.displayName;
  if (pot) nameOf[pot.ledgerUserId] = pot.label;

  return (
    <PlanBoard
      tripId={id}
      weatherDays={weather.days.map((d) => ({
        date: d.date,
        icon: d.icon,
        label: d.label,
        tempMin: d.tempMin,
        tempMax: d.tempMax,
        rainChance: d.rainChance,
        rainMm: d.rainMm,
      }))}
      startDate={trip.startDate}
      endDate={trip.endDate}
      // 장소 검색의 추천 검색어에만 쓴다 (목적지 없이 '카페' 를 보내면 전국에서 찾는다)
      destination={trip.destination}
      nameOf={nameOf}
      /*
        예약을 **전부** 내려보낸다 (0022). 전에는 숙소만 걸러서 요약 네 칸(`stays`)으로
        보냈는데, 이제 일정 화면이 예약으로 하는 일이 셋이다:
          1. 숙소 배너 (전과 같다 — 날짜 계산은 `lib/stay-days.ts`)
          2. 일정 카드의 예약 칩과 일정 수정 시트의 예약 칸 (`itemId` 로 묶인 것)
          3. 눌렀을 때 뜨는 예약 상세 — 예약번호·주소·예약 페이지가 필요하다
        걸러내는 일은 화면에서 한다. 서버에서 두 번 거르면 같은 목록을 두 모양으로
        내려보내게 되고, 그게 "숙소 배너에는 있는데 상세가 안 열리는" 상태를 만든다.
      */
      bookings={bookings.map((b) => ({
        id: b.id,
        itemId: b.itemId,
        kind: b.kind,
        name: b.name,
        checkIn: b.checkIn?.toISOString() ?? null,
        checkOut: b.checkOut?.toISOString() ?? null,
        address: b.address,
        confirmNo: b.confirmNo,
        url: b.url,
        amount: b.amount,
        currency: b.currency,
        payerUserId: b.payerUserId,
        expenseId: b.expenseId,
        memo: b.memo,
      }))}
      canEdit={ctx.role !== 'viewer'}
      myUserId={ctx.userId}
      isOwner={ctx.role === 'owner'}
      items={items.map((i) => ({
        id: i.id,
        dayDate: i.dayDate,
        sortKey: i.sortKey,
        startTime: i.startTime,
        title: i.title,
        kind: i.kind,
        placeName: i.placeName,
        placeUrl: i.placeUrl,
        lat: i.lat,
        lng: i.lng,
        memo: i.memo,
        createdBy: i.createdBy,
      }))}
    />
  );
}
