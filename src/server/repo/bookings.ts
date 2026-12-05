import { and, asc, desc, eq, isNull } from 'drizzle-orm';
import { db } from '@/db';
import { bookings, links, tripMembers } from '@/db/schema';
import { badRequest, conflict, forbidden, notFound, requireChanges } from '@/lib/errors';
import { canEditOwn, type TripContext } from '../auth';
import { notifyTrip } from '../push';
import { audit } from './audit';
import { createExpense } from './expenses';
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
  createdBy: string;
}

export async function listBookings(ctx: TripContext): Promise<BookingRow[]> {
  return db
    .select({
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
      createdBy: bookings.createdBy,
    })
    .from(bookings)
    .where(and(eq(bookings.tripId, ctx.tripId), isNull(bookings.deletedAt)))
    .orderBy(asc(bookings.checkIn), asc(bookings.name));
}

export interface BookingInput {
  kind: 'stay' | 'flight' | 'train' | 'bus' | 'car' | 'ticket' | 'etc';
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
}

export async function createBooking(
  ctx: TripContext,
  input: BookingInput,
): Promise<BookingRow> {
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

  notifyTrip({
    tripId: ctx.tripId,
    category: 'booking',
    actorId: ctx.userId,
    title: '예약이 등록됐어요',
    body: [KIND_TEXT[input.kind], input.name].filter(Boolean).join(' · '),
  });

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

  // 승격된 지출은 건드리지 않는다 — 예약 메모를 지웠다고 정산이 바뀌면 안 된다.
  await db.update(bookings).set({ deletedAt: new Date() }).where(eq(bookings.id, bookingId));

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'booking.delete',
    targetType: 'booking',
    targetId: bookingId,
    diff: { name: before.name },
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

  const members = await db
    .select({ userId: tripMembers.userId })
    .from(tripMembers)
    .where(and(eq(tripMembers.tripId, ctx.tripId), isNull(tripMembers.leftAt)));

  const created = await createExpense(ctx, {
    title: booking.name,
    amount: booking.amount,
    currency: booking.currency ?? undefined,
    category: booking.kind === 'stay' ? 'stay' : booking.kind === 'ticket' ? 'ticket' : 'move',
    occurredAt: (booking.checkIn ?? new Date()).toISOString(),
    payerUserId: booking.payerUserId,
    splitMethod: 'equal',
    participants: members.map((m) => ({ userId: m.userId })),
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
