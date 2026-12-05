import { handler, json } from '@/lib/errors';
import { packingItemSchema, parseBody } from '@/lib/validators';
import { requireMember } from '@/server/auth';
import { createPacking, listPacking } from '@/server/repo/packing';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

export const GET = handler(async (_req: Request, { params }: Params) => {
  const { id } = await params;
  const ctx = await requireMember(id);
  return json({ items: await listPacking(ctx) });
});

export const POST = handler(async (req: Request, { params }: Params) => {
  const { id } = await params;
  const ctx = await requireMember(id, 'editor');
  const body = await parseBody(req, packingItemSchema);
  return json(await createPacking(ctx, body), { status: 201 });
});
