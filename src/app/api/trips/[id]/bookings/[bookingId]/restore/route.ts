import { handler, json } from '@/lib/errors';
import { requireMember } from '@/server/auth';
import { restoreBooking } from '@/server/repo/bookings';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string; bookingId: string }> };

export const POST = handler(async (_req: Request, { params }: Params) => {
  const { id, bookingId } = await params;
  const ctx = await requireMember(id, 'editor');
  return json(await restoreBooking(ctx, bookingId));
});
