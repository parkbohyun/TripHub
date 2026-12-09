import { requireMemberPage } from '@/server/auth';
import { getTripPot } from '@/server/repo/dues';
import { listExpenses } from '@/server/repo/expenses';
import { getTrip } from '@/server/repo/trips';
import { ExpenseBoard } from './expense-board';

export const dynamic = 'force-dynamic';

export default async function ExpensePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requireMemberPage(id, { next: `/t/${id}/expense` });
  /**
   * 모임통장도 함께 읽는다 (0018) — 결제자로 고를 수 있어야 한다. 한 번에 묶는 이유는
   * `settle/page.tsx` 와 같다: NAS Postgres 가 `max_connections=20` 이라 왕복이 비용이다.
   */
  const [trip, expenses, pot] = await Promise.all([
    getTrip(ctx),
    listExpenses(ctx),
    getTripPot(id),
  ]);

  return (
    <ExpenseBoard
      tripId={id}
      baseCurrency={trip.baseCurrency}
      canEdit={ctx.role !== 'viewer'}
      isOwner={ctx.role === 'owner'}
      myUserId={ctx.userId}
      /**
       * 통장이 등록돼 있으면 **항상 고를 수 있다** (0019).
       *
       * `0018` 에서는 "담당자가 지정된 통장" 만 내려보냈다 — 담당자가 곧 장부상
       * 결제자였으니 비어 있으면 적을 곳이 없었다. 이제 장부는 통장 자신의 계정이
       * 받으므로 주인과 무관하게 적을 수 있고, 주인은 애초에 비어 있을 수 없다.
       */
      pot={pot ? { label: pot.label } : null}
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
        paidFromPot: e.paidFromPot,
        splitMethod: e.splitMethod,
        memo: e.memo,
        createdBy: e.createdBy,
        explain: e.explain,
        shares: e.shares.map((s) => ({ userId: s.userId, shareAmount: s.shareAmount })),
      }))}
    />
  );
}
