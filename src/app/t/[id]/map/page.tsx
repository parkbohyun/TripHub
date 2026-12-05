import { redirect } from 'next/navigation';
import { tripDays } from '@/lib/dates';
import { requireMemberPage } from '@/server/auth';
import { listItems } from '@/server/repo/itinerary';
import { getTrip } from '@/server/repo/trips';
import { MapBoard } from './map-board';

export const dynamic = 'force-dynamic';

/**
 * 여행 기간의 날짜 + **일정이 실제로 붙어 있는 날짜**의 합집합.
 *
 * 기간 밖에 있는 일정도 골라야 한다 — 기간을 나중에 줄이면 그 밖의 일정이 편집 불가가 된다.
 * 날짜 산술은 `tripDays`(테스트 있음)에 맡긴다. 여기서 다시 루프를 돌면 그 검증을 못 받는다.
 */
function dayList(
  startDate: string | null,
  endDate: string | null,
  itemDays: (string | null)[],
): string[] {
  const set = new Set<string>(tripDays(startDate, endDate));
  for (const d of itemDays) if (d) set.add(d);
  return [...set].sort();
}

export default async function MapPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requireMemberPage(id, { next: `/t/${id}/map` });
  const trip = await getTrip(ctx);

  // 모임에는 일정이 없다 — 탭에도 없지만 URL 을 직접 열 수 있으므로 서버에서 막는다
  if (trip.kind === 'drink') redirect(`/t/${id}/drink`);

  const items = await listItems(ctx);

  return (
    <MapBoard
      tripId={id}
      canEdit={ctx.role !== 'viewer'}
      tripLat={trip.lat}
      tripLng={trip.lng}
      destination={trip.destination}
      transportMode={
        (['walk', 'bike', 'transit', 'car'] as const).includes(
          trip.transportMode as 'walk' | 'bike' | 'transit' | 'car',
        )
          ? (trip.transportMode as 'walk' | 'bike' | 'transit' | 'car')
          : 'transit'
      }
      days={dayList(trip.startDate, trip.endDate, items.map((i) => i.dayDate))}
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
      }))}
    />
  );
}
