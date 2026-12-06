import { handler, json } from '@/lib/errors';
import { requireMember, requireVerifiedUser } from '@/server/auth';
import { confirmReceived, getSettlement, tripIdOfSettlement } from '@/server/repo/settle';

export const dynamic = 'force-dynamic';

export const POST = handler(
  async (_req: Request, { params }: { params: Promise<{ sid: string }> }) => {
    const { sid } = await params;
    const tripId = await tripIdOfSettlement(sid);
    // viewer 권한으로도 하는 쓰기다 — 확인 검사를 여기서 직접 한다 (`requireMember` 주석)
    await requireVerifiedUser();
    const ctx = await requireMember(tripId);
    await confirmReceived(ctx, sid);
    return json(await getSettlement(ctx));
  },
);
