import { handler, json } from '@/lib/errors';
import { requireMember } from '@/server/auth';
import { confirmReceived, getSettlement, tripIdOfSettlement } from '@/server/repo/settle';

export const dynamic = 'force-dynamic';

export const POST = handler(
  async (_req: Request, { params }: { params: Promise<{ sid: string }> }) => {
    const { sid } = await params;
    const tripId = await tripIdOfSettlement(sid);
    const ctx = await requireMember(tripId);
    await confirmReceived(ctx, sid);
    return json(await getSettlement(ctx));
  },
);
