import { requireMemberPage } from '@/server/auth';
import { listExpenses } from '@/server/repo/expenses';
import { getTrip } from '@/server/repo/trips';
import { ExpenseBoard } from './expense-board';

export const dynamic = 'force-dynamic';

export default async function ExpensePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requireMemberPage(id, { next: `/t/${id}/expense` });
  const [trip, expenses] = await Promise.all([getTrip(ctx), listExpenses(ctx)]);

  return (
    <ExpenseBoard
      tripId={id}
      baseCurrency={trip.baseCurrency}
      canEdit={ctx.role !== 'viewer'}
      isOwner={ctx.role === 'owner'}
      myUserId={ctx.userId}
      members={trip.members.map((m) => ({
        userId: m.userId,
        displayName: m.displayName,
        left: Boolean(m.leftAt),
      }))}
      expenses={expenses.map((e) => ({
        id: e.id,
        occurredAt: e.occurredAt.toISOString(),
        title: e.title,
        category: e.category,
        amount: e.amount,
        currency: e.currency,
        amountBase: e.amountBase,
        payerUserId: e.payerUserId,
        payers: e.payers.map((p) => ({ userId: p.userId, paidAmount: p.paidAmount })),
        splitMethod: e.splitMethod,
        memo: e.memo,
        createdBy: e.createdBy,
        explain: e.explain,
        shares: e.shares.map((s) => ({ userId: s.userId, shareAmount: s.shareAmount })),
      }))}
    />
  );
}
