import { requireMemberPage } from '@/server/auth';
import { listBookings, listLinks } from '@/server/repo/bookings';
import { getTrip } from '@/server/repo/trips';
import { BookingBoard } from './booking-board';

export const dynamic = 'force-dynamic';

export default async function BookingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requireMemberPage(id, { next: `/t/${id}/booking` });
  const [trip, bookings, links] = await Promise.all([
    getTrip(ctx),
    listBookings(ctx),
    listLinks(ctx),
  ]);

  return (
    <BookingBoard
      tripId={id}
      baseCurrency={trip.baseCurrency}
      canEdit={ctx.role !== 'viewer'}
      isOwner={ctx.role === 'owner'}
      myUserId={ctx.userId}
      members={trip.members
        .filter((m) => !m.leftAt)
        .map((m) => ({ userId: m.userId, displayName: m.displayName }))}
      bookings={bookings.map((b) => ({
        id: b.id,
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
        createdBy: b.createdBy,
      }))}
      links={links.map((l) => ({
        id: l.id,
        url: l.url,
        title: l.title,
        kind: l.kind,
        addedBy: l.addedBy,
      }))}
    />
  );
}
