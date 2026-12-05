import { handler, json } from '@/lib/errors';
import { bookingPatchSchema, parseBody } from '@/lib/validators';
import { requireMember } from '@/server/auth';
import { deleteBooking, updateBooking } from '@/server/repo/bookings';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string; bookingId: string }> };

export const PATCH = handler(async (req: Request, { params }: Params) => {
  const { id, bookingId } = await params;
  const ctx = await requireMember(id, 'editor');
  const patch = await parseBody(req, bookingPatchSchema);
  return json(await updateBooking(ctx, bookingId, patch));
});

export const DELETE = handler(async (_req: Request, { params }: Params) => {
  const { id, bookingId } = await params;
  const ctx = await requireMember(id, 'editor');
  await deleteBooking(ctx, bookingId);
  return json({ ok: true });
});
