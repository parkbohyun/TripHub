import { handler, json } from '@/lib/errors';
import { requireMember } from '@/server/auth';
import { restoreContribution } from '@/server/repo/settle';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string; cid: string }> };

export const POST = handler(async (_req: Request, { params }: Params) => {
  const { id, cid } = await params;
  const ctx = await requireMember(id, 'editor');
  await restoreContribution(ctx, cid);
  return json({ ok: true });
});
