import { requireMemberPage } from '@/server/auth';
import { drinkStats, listSessions } from '@/server/repo/drinks';
import { getTrip } from '@/server/repo/trips';
import { DrinkBoard } from './drink-board';

export const dynamic = 'force-dynamic';

export default async function DrinkPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requireMemberPage(id, { next: `/t/${id}/drink` });
  const [trip, sessions, stats] = await Promise.all([
    getTrip(ctx),
    listSessions(ctx),
    drinkStats(ctx),
  ]);

  return (
    <DrinkBoard
      tripId={id}
      baseCurrency={trip.baseCurrency}
      canEdit={ctx.role !== 'viewer'}
      myUserId={ctx.userId}
      defaultDate={trip.startDate}
      members={trip.members
        .filter((m) => !m.leftAt)
        .map((m) => ({ userId: m.userId, displayName: m.displayName }))}
      sessions={sessions}
      stats={stats}
    />
  );
}
