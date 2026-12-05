import { requireMemberPage } from '@/server/auth';
import { listBookings } from '@/server/repo/bookings';
import { listItems } from '@/server/repo/itinerary';
import { getTrip } from '@/server/repo/trips';
import { tripWeather } from '@/server/weather';
import { PlanBoard } from './plan-board';

export const dynamic = 'force-dynamic';

export default async function PlanPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requireMemberPage(id, { next: `/t/${id}/plan` });
  const [trip, items, weather, bookings] = await Promise.all([
    getTrip(ctx),
    listItems(ctx),
    tripWeather(ctx),
    listBookings(ctx),
  ]);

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
      /*
        숙소는 **예약 탭에 이미 들어 있던 정보**다(체크인·체크아웃 시각).
        일정 화면에서 "이 날 어디서 자는지" 를 보려고 탭을 옮겨야 했고,
        2박 3일 숙소는 중간 날짜에 아예 보이지 않았다. 날짜 계산은 `lib/stay-days.ts`.
      */
      stays={bookings
        .filter((b) => b.kind === 'stay' && b.checkIn)
        .map((b) => ({
          id: b.id,
          name: b.name,
          checkIn: b.checkIn?.toISOString() ?? null,
          checkOut: b.checkOut?.toISOString() ?? null,
          address: b.address,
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
