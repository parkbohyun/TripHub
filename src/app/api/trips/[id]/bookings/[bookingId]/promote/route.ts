import { handler, json } from '@/lib/errors';
import { requireMember } from '@/server/auth';
import { promoteBooking } from '@/server/repo/bookings';

export const dynamic = 'force-dynamic';

/** 예약 → 지출 승격 (이중 입력 제거) */
export const POST = handler(
  async (_req: Request, { params }: { params: Promise<{ id: string; bookingId: string }> }) => {
    const { id, bookingId } = await params;
    const ctx = await requireMember(id, 'editor');
    return json(await promoteBooking(ctx, bookingId));
  },
);
