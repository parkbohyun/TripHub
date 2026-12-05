import { handler, json } from '@/lib/errors';
import { requireMember } from '@/server/auth';
import { restoreExpense } from '@/server/repo/expenses';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string; expenseId: string }> };

export const POST = handler(async (_req: Request, { params }: Params) => {
  const { id, expenseId } = await params;
  const ctx = await requireMember(id, 'editor');
  await restoreExpense(ctx, expenseId);
  return json({ ok: true });
});
