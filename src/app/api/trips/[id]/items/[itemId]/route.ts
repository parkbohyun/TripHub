import { handler, json } from '@/lib/errors';
import { itineraryItemSchema, parseBody } from '@/lib/validators';
import { requireMember } from '@/server/auth';
import { deleteItem, updateItem } from '@/server/repo/itinerary';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string; itemId: string }> };

export const PATCH = handler(async (req: Request, { params }: Params) => {
  const { id, itemId } = await params;
  const ctx = await requireMember(id, 'editor');
  const patch = await parseBody(req, itineraryItemSchema.partial());
  return json(await updateItem(ctx, itemId, patch));
});

export const DELETE = handler(async (_req: Request, { params }: Params) => {
  const { id, itemId } = await params;
  const ctx = await requireMember(id, 'editor');
  await deleteItem(ctx, itemId);
  return json({ ok: true });
});
