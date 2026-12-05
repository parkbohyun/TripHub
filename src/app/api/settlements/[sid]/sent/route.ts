import { handler, json } from '@/lib/errors';
import { parseBody, settlementActionSchema } from '@/lib/validators';
import { requireMember } from '@/server/auth';
import { getSettlement, markSent, tripIdOfSettlement } from '@/server/repo/settle';

export const dynamic = 'force-dynamic';

export const POST = handler(
  async (req: Request, { params }: { params: Promise<{ sid: string }> }) => {
    const { sid } = await params;
    const tripId = await tripIdOfSettlement(sid);
    const ctx = await requireMember(tripId);
    const body = await parseBody(req, settlementActionSchema.partial()).catch(() => ({}));
    await markSent(ctx, sid, (body as { memo?: string }).memo);
    return json(await getSettlement(ctx));
  },
);
