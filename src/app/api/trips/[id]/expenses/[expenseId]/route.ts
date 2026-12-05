import { handler, json } from '@/lib/errors';
import { parseBody, updateExpenseSchema } from '@/lib/validators';
import { requireMember } from '@/server/auth';
import { deleteExpense, updateExpense } from '@/server/repo/expenses';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string; expenseId: string }> };

export const PATCH = handler(async (req: Request, { params }: Params) => {
  const { id, expenseId } = await params;
  const ctx = await requireMember(id, 'editor');
  const patch = await parseBody(req, updateExpenseSchema);
  return json(await updateExpense(ctx, expenseId, patch));
});

export const DELETE = handler(async (_req: Request, { params }: Params) => {
  const { id, expenseId } = await params;
  const ctx = await requireMember(id, 'editor');
  await deleteExpense(ctx, expenseId);
  return json({ ok: true });
});
