import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { itineraryItems, tripMembers, users } from '@/db/schema';
import { badRequest } from '@/lib/errors';

/**
 * 클라이언트가 보낸 id 가 **이 여행의 것인지** 확인한다 (보안 검토 G-04).
 *
 * ## 왜 따로 떼어냈나
 *
 * `assertMembers` 가 `expenses.ts` 와 `dues.ts` 에 **두 벌로** 있었다. 그리고
 * `bookings.ts` 는 **한 번도 부르지 않았다** — 세 번째 호출자가 생겼을 때 공유되지
 * 않은 불변식은 전달되지 않는다. `clientIp` 가 세 벌이 됐던 것과 같은 모양이다
 * (G-02·G-03). 그래서 숨지 않는 자리에 한 번만 둔다.
 *
 * ## FK 는 이 일을 해 주지 않는다
 *
 * `bookings.payer_user_id` 의 FK 는 `users.id` 만 본다. **그 사용자가 이 여행의
 * 멤버인지는 보지 않는다.** 그래서 다른 여행의 멤버 uuid 를 보내면 DB 는 그대로 받는다.
 */

/**
 * 이 여행의 멤버인지 확인한다. **나간 멤버(`left_at`)도 허용한다** — 과거 지출·회비에
 * 그 사람이 남아 있고, 그걸 고치는 일이 막히면 안 된다.
 *
 * ## `allowPot` 이 인자인 이유
 *
 * 지출·회비는 **사람만** 받는다. 통장에 분담액이 붙으면 통장 잔액에 "통장 자신의 몫" 이
 * 섞이고(0019), 회비는 내는 것도 걷는 것도 사람의 일이다. 통장이 결제자가 되는 경로는
 * `paidFromPot` 하나뿐이고 그때는 호출부가 통장을 목록에서 **뺀다.**
 *
 * 예약은 다르다. **모임통장을 결제자로 고르는 것이 정상 경로다**
 * (`booking-board.tsx` 가 그 버튼을 그리고, `promoteBookingToExpense` 가 그 결제자를
 * `paidFromPot` 으로 바꿔 넘긴다). 그래서 `kind='person'` 제약은 공용 규칙이 아니라
 * **지출·회비의 요구**다 — 그걸 그대로 예약에 적용하면 멀쩡한 기능이 400 이 된다.
 * 두 사본이 가지고 있던 제약을 공용으로 승격시키지 않고 인자로 내린 이유가 이것이다.
 *
 * 통장의 장부상 계정도 `trip_members` 행을 가진다(`role: 'viewer'`, `dues.ts` 의 통장
 * 등록 트랜잭션). 그래서 `users.kind` 필터만 빼면 같은 질의로 찾아진다.
 */
export async function assertTripMembers(
  tripId: string,
  userIds: readonly string[],
  options: { allowPot?: boolean } = {},
): Promise<void> {
  const unique = [...new Set(userIds)];
  // 빈 목록이면 질의하지 않는다 — 확인할 것이 없는데 DB 를 한 번 더 때릴 이유가 없다
  if (unique.length === 0) return;

  const rows = await db
    .select({ userId: tripMembers.userId })
    .from(tripMembers)
    .innerJoin(users, eq(users.id, tripMembers.userId))
    .where(
      and(
        eq(tripMembers.tripId, tripId),
        ...(options.allowPot ? [] : [eq(users.kind, 'person')]),
      ),
    );

  const known = new Set(rows.map((r) => r.userId));
  if (unique.some((id) => !known.has(id))) {
    throw badRequest('이 여행의 멤버가 아닌 사람이 포함되어 있습니다');
  }
}

/**
 * 일정 항목이 **이 여행의 것인지** 확인한다 (`bookings.item_id` · 보안 검토 G-04).
 *
 * `null`·`undefined` 는 통과시킨다 — 예약 탭에서 직접 적은 예약은 일정에 묶이지 않고,
 * 그게 정상이다. "연결을 끊는다" 는 뜻의 `null` 을 여기서 막으면 안 된다.
 */
export async function assertTripItem(
  tripId: string,
  itemId: string | null | undefined,
): Promise<void> {
  if (!itemId) return;

  const [row] = await db
    .select({ id: itineraryItems.id })
    .from(itineraryItems)
    .where(and(eq(itineraryItems.id, itemId), eq(itineraryItems.tripId, tripId)))
    .limit(1);

  if (!row) throw badRequest('이 여행의 일정이 아닙니다');
}
