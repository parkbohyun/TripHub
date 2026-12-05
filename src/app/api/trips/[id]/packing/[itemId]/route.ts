import { handler, json } from '@/lib/errors';
import { packingPatchSchema, parseBody } from '@/lib/validators';
import { requireMember } from '@/server/auth';
import { deletePacking, updatePacking } from '@/server/repo/packing';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string; itemId: string }> };

export const PATCH = handler(async (req: Request, { params }: Params) => {
  const { id, itemId } = await params;
  const ctx = await requireMember(id, 'editor');
  const patch = await parseBody(req, packingPatchSchema);
  return json(await updatePacking(ctx, itemId, patch));
});

export const DELETE = handler(async (_req: Request, { params }: Params) => {
  const { id, itemId } = await params;
  const ctx = await requireMember(id, 'editor');
  await deletePacking(ctx, itemId);
  return json({ ok: true });
});
