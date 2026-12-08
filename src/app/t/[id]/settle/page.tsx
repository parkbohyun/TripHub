import { todayInSeoul } from '@/lib/dates';
import { requireMemberPage } from '@/server/auth';
import { getTripPot, listDues } from '@/server/repo/dues';
import { getMyPayout, payoutAccountsFor } from '@/server/repo/payout';
import { getSettlement } from '@/server/repo/settle';
import { getTrip } from '@/server/repo/trips';
import { SettleBoard } from './settle-board';

export const dynamic = 'force-dynamic';

export default async function SettlePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requireMemberPage(id, { next: `/t/${id}/settle` });
  /**
   * 회비는 **지출 정산과 다른 장부**라서 따로 읽는다 (`repo/dues.ts` 주석).
   * 한 번에 병렬로 묶는 이유: 전부 같은 화면에 필요하고, NAS Postgres 는
   * `max_connections=20` 이라 왕복 횟수가 그대로 비용이다.
   */
  const [trip, settlement, dues, pot, myPayout] = await Promise.all([
    getTrip(ctx),
    getSettlement(ctx),
    listDues(ctx),
    getTripPot(id),
    getMyPayout(ctx.userId),
  ]);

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
      /* ── 회비 모으기 (0016) ── */
      dues={dues.map((d) => ({
        id: d.id,
        title: d.title,
        amount: d.amount,
        dueDate: d.dueDate,
        memo: d.memo,
        status: d.status,
        account: d.account,
        members: d.members.map((m) => ({
          userId: m.userId,
          amount: m.amount,
          status: m.status,
          note: m.note,
        })),
        progress: d.progress,
        appliedCount: d.appliedCount,
        mine: d.mine
          ? { userId: d.mine.userId, amount: d.mine.amount, status: d.mine.status }
          : null,
      }))}
      pot={pot}
      /**
       * 오늘을 **서버에서 넘긴다.** 화면이 `new Date()` 로 만들면 기기 시간대에 따라
       * 마감 안내가 하루씩 어긋난다 (이 앱은 KST 고정으로 날짜를 다룬다).
       */
      today={todayInSeoul()}
      myAccountRegistered={myPayout !== null}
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
