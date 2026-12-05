import { handler, json } from '@/lib/errors';
import { itineraryItemSchema, parseBody } from '@/lib/validators';
import { requireMember } from '@/server/auth';
import { createItem, listItems } from '@/server/repo/itinerary';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

export const GET = handler(async (_req: Request, { params }: Params) => {
  const { id } = await params;
  const ctx = await requireMember(id);
  return json({ items: await listItems(ctx) });
});

export const POST = handler(async (req: Request, { params }: Params) => {
  const { id } = await params;
  const ctx = await requireMember(id, 'editor');
  const body = await parseBody(req, itineraryItemSchema);
  return json(await createItem(ctx, body), { status: 201 });
});
