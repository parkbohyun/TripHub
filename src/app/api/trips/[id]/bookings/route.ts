import { handler, json } from '@/lib/errors';
import { bookingSchema, parseBody } from '@/lib/validators';
import { requireMember } from '@/server/auth';
import { createBooking, listBookings } from '@/server/repo/bookings';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

export const GET = handler(async (_req: Request, { params }: Params) => {
  const { id } = await params;
  const ctx = await requireMember(id);
  return json({ bookings: await listBookings(ctx) });
});

export const POST = handler(async (req: Request, { params }: Params) => {
  const { id } = await params;
  const ctx = await requireMember(id, 'editor');
  const body = await parseBody(req, bookingSchema);
  return json(await createBooking(ctx, body), { status: 201 });
});
