import { handler, json } from '@/lib/errors';
import { requireMember } from '@/server/auth';
import { restorePacking } from '@/server/repo/packing';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string; itemId: string }> };

export const POST = handler(async (_req: Request, { params }: Params) => {
  const { id, itemId } = await params;
  const ctx = await requireMember(id, 'editor');
  return json(await restorePacking(ctx, itemId));
});
