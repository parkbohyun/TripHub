import { handler, json } from '@/lib/errors';
import { createExpenseSchema, parseBody } from '@/lib/validators';
import { requireMember } from '@/server/auth';
import { createExpense, listExpenses } from '@/server/repo/expenses';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

export const GET = handler(async (_req: Request, { params }: Params) => {
  const { id } = await params;
  const ctx = await requireMember(id);
  return json({ expenses: await listExpenses(ctx) });
});

export const POST = handler(async (req: Request, { params }: Params) => {
  const { id } = await params;
  const ctx = await requireMember(id, 'editor');
  const body = await parseBody(req, createExpenseSchema);
  return json(await createExpense(ctx, body), { status: 201 });
});
