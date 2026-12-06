import { handler, json } from '@/lib/errors';
import { parseBody, settlementActionSchema } from '@/lib/validators';
import { requireMember, requireVerifiedUser } from '@/server/auth';
import { getSettlement, markSent, tripIdOfSettlement } from '@/server/repo/settle';

export const dynamic = 'force-dynamic';

export const POST = handler(
  async (req: Request, { params }: { params: Promise<{ sid: string }> }) => {
    const { sid } = await params;
    const tripId = await tripIdOfSettlement(sid);
    // viewer 권한으로도 하는 쓰기다 — 확인 검사를 여기서 직접 한다 (`requireMember` 주석)
    await requireVerifiedUser();
    const ctx = await requireMember(tripId);
    const body = await parseBody(req, settlementActionSchema.partial()).catch(() => ({}));
    await markSent(ctx, sid, (body as { memo?: string }).memo);
    return json(await getSettlement(ctx));
  },
);
