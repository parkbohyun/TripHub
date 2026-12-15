import { and, asc, desc, eq, isNull } from 'drizzle-orm';
import { db } from '@/db';
import { bookings, links, tripPots } from '@/db/schema';
import { badRequest, conflict, forbidden, notFound, requireChanges } from '@/lib/errors';
import { canEditOwn, type TripContext } from '../auth';
import { notifyTrip } from '../push';
import { audit } from './audit';
import { createExpense } from './expenses';
import { assertTripItem, assertTripMembers } from './trip-scope';
import { activeMemberIds } from './trips';
import { assertUndoable } from './undo';

/**
 * 예약(숙소·항공·티켓)과 링크 보관함.
 *
 * 예약은 "지출로 승격" 할 수 있다 — 숙소비를 예약에도 적고 지출에도 또 적는 이중 입력을
 * 없애기 위한 것이다. 승격하면 `expense_id` 로 묶어두고, 두 번 승격되지 않게 막는다.
 */

const KIND_TEXT: Record<string, string> = {
  stay: '숙소',
  flight: '항공',
  train: '기차',
  bus: '버스',
  car: '렌터카',
  ticket: '티켓',
  etc: '기타',
};

export interface BookingRow {
  id: string;
  kind: string;
  name: string;
  checkIn: Date | null;
  checkOut: Date | null;
  address: string | null;
  confirmNo: string | null;
  url: string | null;
  amount: number | null;
  currency: string | null;
  payerUserId: string | null;
  expenseId: string | null;
  memo: string | null;
  /** 이 예약을 적은 일정 항목 (0022). 예약 탭에서 직접 적었으면 `null` */
  itemId: string | null;
  createdBy: string;
}

const BOOKING_COLUMNS = {
  id: bookings.id,
  kind: bookings.kind,
  name: bookings.name,
  checkIn: bookings.checkIn,
  checkOut: bookings.checkOut,
  address: bookings.address,
  confirmNo: bookings.confirmNo,
  url: bookings.url,
  amount: bookings.amount,
  currency: bookings.currency,
  payerUserId: bookings.payerUserId,
  expenseId: bookings.expenseId,
  memo: bookings.memo,
  itemId: bookings.itemId,
  createdBy: bookings.createdBy,
} as const;

export async function listBookings(ctx: TripContext): Promise<BookingRow[]> {
  return db
    .select(BOOKING_COLUMNS)
    .from(bookings)
    .where(and(eq(bookings.tripId, ctx.tripId), isNull(bookings.deletedAt)))
    .orderBy(asc(bookings.checkIn), asc(bookings.name));
}

export type BookingKind = 'stay' | 'flight' | 'train' | 'bus' | 'car' | 'ticket' | 'etc';

export interface BookingInput {
  kind: BookingKind;
  name: string;
  checkIn?: string | null;
  checkOut?: string | null;
  address?: string | null;
  confirmNo?: string | null;
  url?: string | null;
  amount?: number | null;
  currency?: string | null;
  payerUserId?: string | null;
  memo?: string | null;
  /** 일정 항목에서 적은 예약이면 그 항목 (0022) */
  itemId?: string | null;
}

/**
 * 클라이언트가 보낸 두 id 가 **이 여행의 것인지** 확인한다 (보안 검토 G-04).
 *
 * 고치기 전에는 검증이 `z.string().uuid()` 가 전부였다. FK 는 `users.id` 와
 * `itinerary_items.id` 만 보고 **그게 이 여행의 것인지는 보지 않으므로**, 여행 A 의
 * 멤버가 `{"payerUserId": "<여행 B 멤버의 uuid>"}` 를 보내면 200 이 떨어졌다.
 *
 * 영향이 낮았던 이유도 함께 적어 둔다: uuid 는 `gen_random_uuid()` 라 추측할 수 없으므로
 * **양쪽 여행의 멤버만** 할 수 있었고, 화면도 그 여행의 멤버 맵에서 이름을 찾아
 * 모르는 사용자는 `?` 로 그렸다. 즉 이름 유출이 아니라 **데이터 정합성** 문제다.
 * 그래도 막는 이유는, 이 값이 `promoteBookingToExpense` 를 지나 **정산에 들어가기**
 * 때문이다 — 거기서 걸러지면 그때는 이미 지출이 만들어진 뒤다.
 *
 * `allowPot: true` 인 이유: **모임통장을 결제자로 고르는 것이 예약의 정상 경로다**
 * (`booking-board.tsx` 가 그 버튼을 그린다). 지출·회비가 쓰는 "사람만" 제약을 여기
 * 그대로 들고 오면 멀쩡한 기능이 400 이 된다 — `repo/trip-scope.ts` 주석 참고.
 */
async function assertBookingScope(
  ctx: TripContext,
  input: Partial<BookingInput>,
): Promise<void> {
  if (input.payerUserId) {
    await assertTripMembers(ctx.tripId, [input.payerUserId], { allowPot: true });
  }
  // `undefined`(안 보냄)와 `null`(연결 해제)은 둘 다 통과시킨다
  await assertTripItem(ctx.tripId, input.itemId);
}

export async function createBooking(
  ctx: TripContext,
  input: BookingInput,
  /**
   * 알림을 보낼지. 일정 항목에서 만든 예약은 **보내지 않는다** (0022) — 그 저장은
   * 이미 `일정이 등록됐어요` 를 보냈고, 한 번 누른 저장에 알림이 두 개 오면
   * 받는 사람은 두 가지 일이 일어난 줄로 읽는다.
   */
  options: { notify?: boolean } = {},
): Promise<BookingRow> {
  await assertBookingScope(ctx, input);

  const [row] = await db
    .insert(bookings)
    .values({
      tripId: ctx.tripId,
      kind: input.kind,
      name: input.name,
      checkIn: input.checkIn ? new Date(input.checkIn) : null,
      checkOut: input.checkOut ? new Date(input.checkOut) : null,
      address: input.address ?? null,
      confirmNo: input.confirmNo ?? null,
      url: input.url ?? null,
      amount: input.amount ?? null,
      currency: input.currency?.toUpperCase() ?? null,
      payerUserId: input.payerUserId ?? null,
      memo: input.memo ?? null,
      itemId: input.itemId ?? null,
      createdBy: ctx.userId,
    })
    .returning();

  if (!row) throw new Error('예약 생성 실패');

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'booking.create',
    targetType: 'booking',
    targetId: row.id,
    diff: { kind: input.kind, name: input.name },
  });

  if (options.notify !== false) {
    notifyTrip({
      tripId: ctx.tripId,
      category: 'booking',
      actorId: ctx.userId,
      title: '예약이 등록됐어요',
      body: [KIND_TEXT[input.kind], input.name].filter(Boolean).join(' · '),
    });
  }

  return row as BookingRow;
}

export async function updateBooking(
  ctx: TripContext,
  bookingId: string,
  patch: Partial<BookingInput>,
): Promise<BookingRow> {
  const [before] = await db
    .select()
    .from(bookings)
    .where(and(eq(bookings.id, bookingId), eq(bookings.tripId, ctx.tripId)))
    .limit(1);
  if (!before || before.deletedAt) throw notFound('예약을 찾을 수 없습니다');

  await assertBookingScope(ctx, patch);

  // 빈 patch 를 그대로 넘기면 drizzle 이 `No values to set` 으로 던지고 500 이 된다
  const fields = requireChanges({
      ...(patch.kind !== undefined ? { kind: patch.kind } : {}),
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.checkIn !== undefined
        ? { checkIn: patch.checkIn ? new Date(patch.checkIn) : null }
        : {}),
      ...(patch.checkOut !== undefined
        ? { checkOut: patch.checkOut ? new Date(patch.checkOut) : null }
        : {}),
      ...(patch.address !== undefined ? { address: patch.address } : {}),
      ...(patch.confirmNo !== undefined ? { confirmNo: patch.confirmNo } : {}),
      ...(patch.url !== undefined ? { url: patch.url } : {}),
      ...(patch.amount !== undefined ? { amount: patch.amount } : {}),
      ...(patch.currency !== undefined
        ? { currency: patch.currency?.toUpperCase() ?? null }
        : {}),
      ...(patch.payerUserId !== undefined ? { payerUserId: patch.payerUserId } : {}),
      ...(patch.memo !== undefined ? { memo: patch.memo } : {}),
      ...(patch.itemId !== undefined ? { itemId: patch.itemId } : {}),
  });

  const [row] = await db
    .update(bookings)
    .set(fields)
    .where(eq(bookings.id, bookingId))
    .returning();

  if (!row) throw notFound('예약을 찾을 수 없습니다');

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'booking.update',
    targetType: 'booking',
    targetId: bookingId,
    diff: patch,
  });

  return row as BookingRow;
}

export async function deleteBooking(ctx: TripContext, bookingId: string): Promise<void> {
  const [before] = await db
    .select({ createdBy: bookings.createdBy, name: bookings.name })
    .from(bookings)
    .where(and(eq(bookings.id, bookingId), eq(bookings.tripId, ctx.tripId)))
    .limit(1);
  if (!before) throw notFound('예약을 찾을 수 없습니다');
  if (!canEditOwn(ctx, before.createdBy)) {
    throw forbidden('내가 추가한 예약만 삭제할 수 있습니다');
  }

  await softDeleteBooking(ctx, bookingId, before.name);
}

/**
 * 실제 삭제. **작성자 확인을 하지 않는다** — 부르는 쪽이 이미 했다.
 *
 * `deleteBooking` 은 "내가 추가한 예약만" 이지만, 일정 항목에 묶인 예약
 * (`syncItemBooking`)은 **그 일정의 권한을 따른다** (0022): 일정 수정은 편집자
 * 전원에게 열려 있는데, 예약 칸을 끄는 것만 작성자 확인에 걸리면 남의 일정을
 * 고치다 중간에 403 으로 멈춘다 — 그 예약은 독립된 기록이 아니라 그 일정의 칸이다.
 */
async function softDeleteBooking(
  ctx: TripContext,
  bookingId: string,
  name: string,
): Promise<void> {
  // 승격된 지출은 건드리지 않는다 — 예약 메모를 지웠다고 정산이 바뀌면 안 된다.
  await db.update(bookings).set({ deletedAt: new Date() }).where(eq(bookings.id, bookingId));

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'booking.delete',
    targetType: 'booking',
    targetId: bookingId,
    diff: { name },
  });
}

/** 삭제 되돌리기 — 규칙은 `./undo` 참고 */
export async function restoreBooking(ctx: TripContext, bookingId: string): Promise<BookingRow> {
  const [before] = await db
    .select({
      createdBy: bookings.createdBy,
      name: bookings.name,
      deletedAt: bookings.deletedAt,
    })
    .from(bookings)
    .where(and(eq(bookings.id, bookingId), eq(bookings.tripId, ctx.tripId)))
    .limit(1);
  if (!before) throw notFound('예약을 찾을 수 없습니다');
  if (!canEditOwn(ctx, before.createdBy)) {
    throw forbidden('내가 추가한 예약만 되돌릴 수 있습니다');
  }
  assertUndoable(before.deletedAt, '삭제된 예약');

  const [row] = await db
    .update(bookings)
    .set({ deletedAt: null })
    .where(eq(bookings.id, bookingId))
    .returning();
  if (!row) throw notFound('예약을 찾을 수 없습니다');

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'booking.restore',
    targetType: 'booking',
    targetId: bookingId,
    diff: { name: before.name },
  });

  return row as BookingRow;
}

/* ────────────────────────── 일정 항목의 예약 (0022) ────────────────────────── */

/**
 * 일정 추가 화면에서 적는 예약 칸. 금액·결제자는 **여기 없다** — 그쪽은 분담까지
 * 걸려 있어서 예약 탭(또는 지출 입력)에서 다룬다. 일정에서 필요한 것은 현장에서
 * 찾는 정보(체크인 시각·예약번호·주소·예약 페이지)다.
 */
export interface ItemBookingInput {
  kind: BookingKind;
  checkIn?: string | null;
  checkOut?: string | null;
  address?: string | null;
  confirmNo?: string | null;
  url?: string | null;
}

/** 일정 항목에 묶인 살아있는 예약 (없으면 null) */
export async function itemBooking(
  tripId: string,
  itemId: string,
): Promise<BookingRow | null> {
  const [row] = await db
    .select(BOOKING_COLUMNS)
    .from(bookings)
    .where(
      and(eq(bookings.tripId, tripId), eq(bookings.itemId, itemId), isNull(bookings.deletedAt)),
    )
    .limit(1);
  return row ?? null;
}

/**
 * 일정 항목의 예약 정보를 맞춘다 (0022).
 *
 * `input === null` 이면 그 일정에 묶인 예약을 **지운다**(soft delete) — 사용자가
 * 예약 칸을 껐다는 뜻이다. 승격된 지출은 그대로 남긴다 (`deleteBooking` 과 같은 판단:
 * 예약 메모를 지웠다고 정산이 바뀌면 안 된다).
 *
 * **이름은 일정 제목을 따른다.** 사용자가 제목을 한 번 적었으니 또 묻지 않는다.
 * 다만 **제목이 실제로 바뀐 요청에서만** 덮어쓴다 (`renameTo`) — 매번 덮어쓰면
 * 예약 탭에서 고쳐 둔 이름이 일정의 시각만 고치는 저장에 조용히 되돌아간다.
 */
export async function syncItemBooking(
  ctx: TripContext,
  item: { id: string; title: string },
  input: ItemBookingInput | null,
  options: { renameTo?: string } = {},
): Promise<void> {
  const existing = await itemBooking(ctx.tripId, item.id);

  if (input === null) {
    if (existing) await softDeleteBooking(ctx, existing.id, existing.name);
    return;
  }

  if (existing) {
    await updateBooking(ctx, existing.id, {
      kind: input.kind,
      checkIn: input.checkIn ?? null,
      checkOut: input.checkOut ?? null,
      address: input.address ?? null,
      confirmNo: input.confirmNo ?? null,
      url: input.url ?? null,
      ...(options.renameTo !== undefined ? { name: options.renameTo } : {}),
    });
    return;
  }

  await createBooking(
    ctx,
    {
      kind: input.kind,
      name: item.title,
      checkIn: input.checkIn ?? null,
      checkOut: input.checkOut ?? null,
      address: input.address ?? null,
      confirmNo: input.confirmNo ?? null,
      url: input.url ?? null,
      itemId: item.id,
    },
    { notify: false },
  );
}

/**
 * 예약 → 지출 승격. 분담은 현재 참여 중인 멤버 전원 균등이 기본이다
 * (지출 화면에서 나중에 조정할 수 있다).
 */
export async function promoteBooking(
  ctx: TripContext,
  bookingId: string,
): Promise<{ expenseId: string; explain: string }> {
  const [booking] = await db
    .select()
    .from(bookings)
    .where(and(eq(bookings.id, bookingId), eq(bookings.tripId, ctx.tripId)))
    .limit(1);

  if (!booking || booking.deletedAt) throw notFound('예약을 찾을 수 없습니다');
  if (booking.expenseId) throw conflict('이미 지출로 등록된 예약입니다');
  if (!booking.amount || booking.amount <= 0) throw badRequest('예약 금액을 먼저 입력해 주세요');
  if (!booking.payerUserId) throw badRequest('결제한 사람을 먼저 지정해 주세요');

  /** 통장은 분담하지 않는다 (0019) — `activeMemberIds` 가 사람만 돌려준다 */
  const members = await activeMemberIds(ctx.tripId);

  /**
   * **통장이 결제한 예약은 통장 지출로 올린다** (0019 · 0022).
   *
   * `payer_user_id` 에 통장의 장부상 계정이 들어 있으면 그 값을 그대로
   * `createExpense` 에 넘겨서는 안 된다 — DB 트리거(`trg_expense_payers_pot`)가
   * "통장이 결제자인 지출은 `paid_from_pot = true`" 를 강제하므로 저장이 거부되고,
   * 사용자에게는 이유를 알 수 없는 500 으로 보인다. `paidFromPot` 을 켜면
   * `createExpense` 가 결제자를 통장 계정으로 직접 정한다.
   */
  const [pot] = await db
    .select({ ledgerUserId: tripPots.ledgerUserId })
    .from(tripPots)
    .where(eq(tripPots.tripId, ctx.tripId))
    .limit(1);
  const fromPot = pot !== undefined && booking.payerUserId === pot.ledgerUserId;

  const created = await createExpense(ctx, {
    title: booking.name,
    amount: booking.amount,
    currency: booking.currency ?? undefined,
    category: booking.kind === 'stay' ? 'stay' : booking.kind === 'ticket' ? 'ticket' : 'move',
    occurredAt: (booking.checkIn ?? new Date()).toISOString(),
    ...(fromPot ? { paidFromPot: true } : { payerUserId: booking.payerUserId }),
    splitMethod: 'equal',
    participants: members.map((userId) => ({ userId })),
    memo: booking.confirmNo ? `예약번호 ${booking.confirmNo}` : null,
  });

  await db
    .update(bookings)
    .set({ expenseId: created.id })
    .where(eq(bookings.id, bookingId));

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'booking.promote',
    targetType: 'booking',
    targetId: bookingId,
    diff: { expenseId: created.id, amount: booking.amount },
  });

  notifyTrip({
    tripId: ctx.tripId,
    category: 'booking',
    actorId: ctx.userId,
    title: '예약이 지출로 등록됐어요',
    body: `${booking.name} · ${booking.amount.toLocaleString('ko-KR')}원 (${members.length}명 분담)`,
  });

  return { expenseId: created.id, explain: created.explain };
}

/* ────────────────────────── 링크 보관함 ────────────────────────── */

export interface LinkRow {
  id: string;
  url: string;
  title: string | null;
  kind: string | null;
  itemId: string | null;
  addedBy: string;
  createdAt: Date;
}

export async function listLinks(ctx: TripContext): Promise<LinkRow[]> {
  return db
    .select({
      id: links.id,
      url: links.url,
      title: links.title,
      kind: links.kind,
      itemId: links.itemId,
      addedBy: links.addedBy,
      createdAt: links.createdAt,
    })
    .from(links)
    .where(eq(links.tripId, ctx.tripId))
    .orderBy(desc(links.createdAt));
}

/**
 * 링크 추가.
 *
 * **제목을 서버에서 자동으로 가져오지 않는다(OG 파싱 없음).** NAS 안에는
 * grafana·docmost·supabase 같은 내부 서비스가 같은 네트워크에 있어서, 사용자가 넣은 URL 을
 * 서버가 그대로 가져오면 내부망을 향한 요청을 대신 보내주는 통로(SSRF)가 된다.
 * 제목은 사용자가 직접 적고, 비우면 도메인만 보여준다.
 */
export async function createLink(
  ctx: TripContext,
  input: { url: string; title?: string | null; kind?: string; itemId?: string | null },
): Promise<LinkRow> {
  const parsed = safeUrl(input.url);

  const [row] = await db
    .insert(links)
    .values({
      tripId: ctx.tripId,
      url: parsed.href,
      title: input.title?.trim() || null,
      kind: input.kind ?? 'other',
      itemId: input.itemId ?? null,
      addedBy: ctx.userId,
    })
    .returning();

  if (!row) throw new Error('링크 저장 실패');
  return row as LinkRow;
}

export async function deleteLink(ctx: TripContext, linkId: string): Promise<void> {
  const [before] = await db
    .select({ addedBy: links.addedBy })
    .from(links)
    .where(and(eq(links.id, linkId), eq(links.tripId, ctx.tripId)))
    .limit(1);
  if (!before) throw notFound('링크를 찾을 수 없습니다');
  if (!canEditOwn(ctx, before.addedBy)) throw forbidden('내가 추가한 링크만 삭제할 수 있습니다');

  await db.delete(links).where(eq(links.id, linkId));
}

/** http(s) 만 허용한다 — javascript:, data: 같은 스킴이 화면의 링크로 들어가면 안 된다. */
function safeUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw badRequest('링크 형식이 올바르지 않습니다');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw badRequest('http 또는 https 링크만 넣을 수 있습니다');
  }
  return url;
}
