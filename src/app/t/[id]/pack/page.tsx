import { requireMemberPage } from '@/server/auth';
import { listPacking } from '@/server/repo/packing';
import { getTrip } from '@/server/repo/trips';
import { PackBoard } from './pack-board';

export const dynamic = 'force-dynamic';

export default async function PackPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requireMemberPage(id, { next: `/t/${id}/pack` });
  const [trip, items] = await Promise.all([getTrip(ctx), listPacking(ctx)]);

  return (
    <PackBoard
      tripId={id}
      canEdit={ctx.role !== 'viewer'}
      isOwner={ctx.role === 'owner'}
      myUserId={ctx.userId}
      members={trip.members
        .filter((m) => !m.leftAt)
        .map((m) => ({ userId: m.userId, displayName: m.displayName }))}
      items={items.map((i) => ({
        id: i.id,
        name: i.name,
        qty: i.qty,
        category: i.category,
        isShared: i.isShared,
        assignee: i.assignee,
        checked: i.checkedAt !== null,
        checkedBy: i.checkedBy,
        createdBy: i.createdBy,
      }))}
    />
  );
}
