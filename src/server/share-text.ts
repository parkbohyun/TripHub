import { formatAmount } from '@/lib/money';
import { potBalance } from '@/lib/pot';
import type { TripContext } from './auth';
import { listExpenses } from './repo/expenses';
import { listItems } from './repo/itinerary';
import { listBookings } from './repo/bookings';
import { listSessions } from './repo/drinks';
import { listPacking } from './repo/packing';
import { getSettlement } from './repo/settle';
import { getTrip } from './repo/trips';

const KIND_ICON: Record<string, string> = {
  move: '🚌',
  stay: '🏨',
  eat: '🍽️',
  see: '📸',
  play: '🎡',
  etc: '•',
};

/**
 * 카톡에 그대로 붙여넣을 요약 텍스트.
 * 이 앱을 안 쓰는 사람도 있고, 앱을 열지 않고 확인하고 싶은 순간이 훨씬 많다.
 */
export type ShareKind = 'plan' | 'settle' | 'pack' | 'booking' | 'drink' | 'all';

const BOOKING_ICON: Record<string, string> = {
  stay: '🏨',
  flight: '✈️',
  train: '🚄',
  bus: '🚌',
  car: '🚗',
  ticket: '🎫',
  etc: '•',
};

/** "07/29 15:00" — 카톡에서 한 줄에 들어가야 하므로 연도는 뺀다 */
function stamp(date: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(date.getMonth() + 1)}/${p(date.getDate())} ${p(date.getHours())}:${p(date.getMinutes())}`;
}

export async function shareText(
  ctx: TripContext,
  kind: ShareKind,
  appOrigin: string,
): Promise<string> {
  const trip = await getTrip(ctx);
  /**
   * **모임통장도 이름이 있어야 한다** (0019). `trip.members` 는 사람만 담고 있는데
   * 송금 경로에는 통장 줄이 나온다 — 안 넣으면 카톡에 붙는 텍스트가 `? → 홍길동` 이 된다.
   */
  const nameOf = new Map(trip.members.map((m) => [m.userId, m.displayName]));
  if (trip.pot) nameOf.set(trip.pot.ledgerUserId, trip.pot.label);
  const cur = trip.baseCurrency;

  const lines: string[] = [];
  const period =
    trip.startDate && trip.endDate
      ? ` (${trip.startDate.slice(5)}~${trip.endDate.slice(5)})`
      : '';
  lines.push(`${trip.coverEmoji} ${trip.name}${period}`);

  if (kind === 'plan' || kind === 'all') {
    const items = await listItems(ctx);
    if (items.length > 0) {
      lines.push('', '📋 일정');
      let currentDay: string | null | undefined;
      for (const item of items) {
        if (item.dayDate !== currentDay) {
          currentDay = item.dayDate;
          lines.push(`  [${currentDay ?? '날짜 미정'}]`);
        }
        const time = item.startTime ? `${item.startTime.slice(0, 5)} ` : '';
        const place = item.placeName ? ` @${item.placeName}` : '';
        lines.push(`   ${KIND_ICON[item.kind] ?? '•'} ${time}${item.title}${place}`);
      }
    }
  }

  if (kind === 'settle' || kind === 'all') {
    const settlement = await getSettlement(ctx);
    const activeMembers = trip.members.filter((m) => !m.leftAt).length;

    lines.push(
      '',
      `💰 정산 (총 ${formatAmount(settlement.total, cur)} / ${activeMembers}명 / 1인 평균 ${formatAmount(settlement.average, cur)})`,
    );

    /**
     * 걷은 돈이 있으면 **먼저 적는다.** 이걸 빼면 "총 90만인데 왜 보낼 돈이 10만뿐이지" 가
     * 되고, 회비를 쓰는 모임에서는 그 질문이 반드시 나온다.
     * 개별 송금 내역은 넣지 않는다 — 금액과 사람 이름이 카톡방에 그대로 퍼진다.
     */
    if (settlement.contributions.length > 0) {
      const collected = settlement.contributions.reduce((s, c) => s + c.amount, 0);
      lines.push(
        `  이미 보낸 돈 ${formatAmount(collected, cur)} 반영됨 (${settlement.contributions.length}건)`,
      );
    }

    /**
     * **통장에 남은 돈을 적는다** (0019). 아래 송금 목록에 `모임통장 → 각자` 줄이
     * 나오는데, 그 돈이 어디서 나오는지 적어 두지 않으면 카톡방에서 "누가 내는
     * 돈이지" 가 된다. 사람 수는 통장을 세지 않으므로 위의 1인 평균과도 맞는다.
     */
    const left = potBalance(settlement.members, settlement.potUserId);
    if (left !== 0 && trip.pot) {
      lines.push(
        left > 0
          ? `  ${trip.pot.label} 잔액 ${formatAmount(left, cur)} (아래 환급의 재원)`
          : `  ${trip.pot.label} 부족 ${formatAmount(-left, cur)} (더 걷어야 함)`,
      );
    }

    if (settlement.transfers.length === 0) {
      lines.push('  정산 완료 🎉');
    } else {
      const width = Math.max(
        ...settlement.transfers.map((t) => (nameOf.get(t.from) ?? '?').length),
      );
      for (const t of settlement.transfers) {
        const from = (nameOf.get(t.from) ?? '?').padEnd(width, ' ');
        lines.push(`  ${from} → ${nameOf.get(t.to) ?? '?'}  ${formatAmount(t.amount, cur)}`);
      }
    }

    if (kind === 'all') {
      const expenses = await listExpenses(ctx);
      if (expenses.length > 0) {
        lines.push('', '🧾 지출 내역');
        for (const e of expenses.slice(0, 30)) {
          const when = e.occurredAt.toISOString().slice(5, 10).replace('-', '/');
          // 나눠 결제면 대표 결제자만 적고 나머지는 사람 수로 줄인다 —
          // 공유 텍스트는 카톡에 붙는 것이라 줄이 길어지면 아무도 안 읽는다
          const payer =
            (nameOf.get(e.payerUserId) ?? '?') +
            (e.payers.length > 1 ? ` 외 ${e.payers.length - 1}명` : '');
          lines.push(`  ${when}  ${e.title} — ${formatAmount(e.amountBase, cur)} (${payer})`);
        }
        if (expenses.length > 30) lines.push(`  … 외 ${expenses.length - 30}건`);
      }
    }
  }

  if (kind === 'pack' || kind === 'all') {
    const items = await listPacking(ctx);
    if (items.length > 0) {
      const done = items.filter((i) => i.checkedAt !== null).length;
      lines.push('', `🎒 준비물 (${done}/${items.length})`);

      const shared = items.filter((i) => i.isShared);
      const personal = items.filter((i) => !i.isShared);

      // 공용은 담당자가 핵심 정보다 — 누가 챙기는지 모르면 서로 미룬다
      if (shared.length > 0) {
        lines.push('  [공용]');
        for (const item of shared) {
          const who = item.assignee ? (nameOf.get(item.assignee) ?? '?') : '담당 미정';
          const qty = item.qty > 1 ? ` ×${item.qty}` : '';
          lines.push(`   ${item.checkedAt ? '✅' : '⬜'} ${item.name}${qty} — ${who}`);
        }
      }
      if (personal.length > 0) {
        lines.push('  [개인]');
        for (const item of personal) {
          const qty = item.qty > 1 ? ` ×${item.qty}` : '';
          lines.push(`   ${item.checkedAt ? '✅' : '⬜'} ${item.name}${qty}`);
        }
      }
    }
  }

  // 예약은 '전체 요약'에도 넣는다 — 예약번호·체크인 시각은 현장에서 바로 필요한 정보다
  if (kind === 'booking' || kind === 'all') {
    const bookings = await listBookings(ctx);
    if (bookings.length > 0) {
      lines.push('', '🏨 예약');
      for (const b of bookings) {
        lines.push(`  ${BOOKING_ICON[b.kind] ?? '•'} ${b.name}`);

        const when = [b.checkIn && stamp(b.checkIn), b.checkOut && `→ ${stamp(b.checkOut)}`]
          .filter(Boolean)
          .join(' ');
        const money =
          b.amount != null
            ? `${formatAmount(b.amount, b.currency ?? cur)}${
                b.payerUserId ? ` (${nameOf.get(b.payerUserId) ?? '?'})` : ''
              }`
            : '';
        const first = [when, money].filter(Boolean).join(' · ');
        if (first) lines.push(`     ${first}`);

        // 예약번호는 현장에서 읽어줘야 하는 값이라 따로 한 줄 잡는다
        if (b.confirmNo) lines.push(`     예약번호 ${b.confirmNo}`);
        if (b.address) lines.push(`     ${b.address}`);
      }
    }
  }

  /**
   * 모임는 '전체 요약'에 넣지 않는다.
   * 차수는 이미 지출로 등록되어 위 '지출 내역'에 나오므로 같은 금액이 두 번 보인다.
   * 여기서 보여줄 고유한 정보는 **차수별 참석자**이고, 그건 모임 전용 공유에서만 의미가 있다.
   */
  if (kind === 'drink') {
    const sessions = await listSessions(ctx);
    if (sessions.length > 0) {
      lines.push('', '🍽️ 모임');
      for (const session of sessions) {
        lines.push(`  [${session.label} · ${session.sessionDate.slice(5).replace('-', '/')}]`);

        const paidBy = new Map<string, number>();
        let total = 0;

        for (const r of session.rounds) {
          const head = [`${r.roundNo}차`, r.placeName || '장소 미정', r.drinkKind]
            .filter(Boolean)
            .join(' · ');
          lines.push(`   ${head}`);

          if (r.amount != null) {
            total += r.amount;
            if (r.payerUserId) {
              paidBy.set(r.payerUserId, (paidBy.get(r.payerUserId) ?? 0) + r.amount);
            }
            const per = r.attendees.length > 0 ? Math.floor(r.amount / r.attendees.length) : 0;
            lines.push(
              `       ${formatAmount(r.amount, cur)} · ${r.attendees.length}명 · 1인 ${formatAmount(per, cur)}` +
                (r.payerUserId ? ` · ${nameOf.get(r.payerUserId) ?? '?'} 결제` : ''),
            );
          }
          // 누가 몇 차까지 있었는지가 이 기능의 핵심이다
          lines.push(`       ${r.attendees.map((a) => nameOf.get(a) ?? '?').join(', ')}`);
        }

        if (total > 0) {
          const payers = [...paidBy]
            .sort((a, b) => b[1] - a[1])
            .map(([u, amt]) => `${nameOf.get(u) ?? '?'} ${formatAmount(amt, cur)}`)
            .join(' · ');
          lines.push(`   누적 ${formatAmount(total, cur)}${payers ? ` · 결제: ${payers}` : ''}`);
        }
      }
    }
  }

  lines.push('', `👉 ${appOrigin}/t/${trip.id}`);
  return lines.join('\n');
}
