import { handler, json } from '@/lib/errors';
import { drinkRoundPatchSchema, parseBody } from '@/lib/validators';
import { requireMember } from '@/server/auth';
import { deleteRound, updateRound } from '@/server/repo/drinks';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string; roundId: string }> };

export const PATCH = handler(async (req: Request, { params }: Params) => {
  const { id, roundId } = await params;
  const ctx = await requireMember(id, 'editor');
  const patch = await parseBody(req, drinkRoundPatchSchema);
  return json(await updateRound(ctx, roundId, patch));
});

export const DELETE = handler(async (_req: Request, { params }: Params) => {
  const { id, roundId } = await params;
  const ctx = await requireMember(id, 'editor');
  await deleteRound(ctx, roundId);
  return json({ ok: true });
});
