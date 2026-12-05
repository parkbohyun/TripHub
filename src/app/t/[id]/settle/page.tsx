import { requireMemberPage } from '@/server/auth';
import { payoutAccountsFor } from '@/server/repo/payout';
import { getSettlement } from '@/server/repo/settle';
import { getTrip } from '@/server/repo/trips';
import { SettleBoard } from './settle-board';

export const dynamic = 'force-dynamic';

export default async function SettlePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requireMemberPage(id, { next: `/t/${id}/settle` });
  const [trip, settlement] = await Promise.all([getTrip(ctx), getSettlement(ctx)]);

  /**
   * 계좌는 **내가 실제로 돈을 보낼 상대만** 내려보낸다.
   *
   * 전원의 계좌를 실으면 정산 화면 HTML 에 여행 멤버 전체의 계좌번호가 박힌다.
   * 나는 그중 한두 명에게만 보내므로 나머지는 필요 없는 노출이다.
   * (아직 안 보낸 확정 송금 + 최신 계산 두 곳 모두에서 버튼이 필요하다)
   */
  const owedTo = new Set<string>();
  for (const t of settlement.transfers) {
    if (t.from === ctx.userId) owedTo.add(t.to);
  }
  for (const s of settlement.snapshot) {
    if (s.fromUser === ctx.userId && s.status !== 'confirmed') owedTo.add(s.toUser);
  }
  const accounts = await payoutAccountsFor(id, [...owedTo]);

  return (
    <SettleBoard
      tripId={id}
      baseCurrency={trip.baseCurrency}
      roundingUnit={trip.roundingUnit}
      myUserId={ctx.userId}
      isOwner={ctx.role === 'owner'}
      members={trip.members.map((m) => ({
        userId: m.userId,
        displayName: m.displayName,
        left: Boolean(m.leftAt),
      }))}
      accounts={Object.fromEntries(accounts)}
      contributions={settlement.contributions.map((c) => ({
        id: c.id,
        fromUser: c.fromUser,
        toUser: c.toUser,
        amount: c.amount,
        memo: c.memo,
      }))}
      summary={{
        total: settlement.total,
        average: settlement.average,
        settled: settlement.settled,
        addedAfterFinalize: settlement.addedAfterFinalize,
        balances: settlement.members.map((m) => ({
          userId: m.userId,
          paid: m.paid,
          owed: m.owed,
          // 보낸 돈·받은 돈을 결제액과 **따로** 내려보낸다 — 잔액 근거를 화면에서 설명해야 한다
          sent: m.sent,
          received: m.received,
          net: m.net,
        })),
        transfers: settlement.transfers,
        snapshot: settlement.snapshot.map((s) => ({
          id: s.id,
          fromUser: s.fromUser,
          toUser: s.toUser,
          amount: s.amount,
          status: s.status,
        })),
      }}
    />
  );
}
