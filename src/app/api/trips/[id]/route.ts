import { handler, json } from '@/lib/errors';
import { deleteTripSchema, parseBody, updateTripSchema } from '@/lib/validators';
import { requireMember } from '@/server/auth';
import { deleteTrip, getTrip, updateTrip } from '@/server/repo/trips';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

export const GET = handler(async (_req: Request, { params }: Params) => {
  const { id } = await params;
  const ctx = await requireMember(id);
  return json(await getTrip(ctx));
});

export const PATCH = handler(async (req: Request, { params }: Params) => {
  const { id } = await params;
  const ctx = await requireMember(id, 'owner');
  const patch = await parseBody(req, updateTripSchema);
  await updateTrip(ctx, patch);
  return json(await getTrip(ctx));
});

/**
 * 여행 영구 삭제 (총무 전용). 되돌릴 수 없다.
 * 본문에 정확한 여행 이름(`confirmName`)이 있어야 실행된다.
 */
export const DELETE = handler(async (req: Request, { params }: Params) => {
  const { id } = await params;
  const ctx = await requireMember(id, 'owner');
  const { confirmName } = await parseBody(req, deleteTripSchema);
  await deleteTrip(ctx, confirmName);
  return json({ ok: true });
});
