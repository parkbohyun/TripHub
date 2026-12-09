import { and, asc, eq, isNull, sql as raw } from 'drizzle-orm';
import { db } from '@/db';
import { itineraryItems } from '@/db/schema';
import { badRequest, forbidden, notFound } from '@/lib/errors';
import { canEditOwn, type TripContext } from '../auth';
import { notifyTrip } from '../push';
import { audit, diffOf } from './audit';
import { type ItemBookingInput, syncItemBooking } from './bookings';
import { assertUndoable } from './undo';

/**
 * 일정 순서는 fractional index (`sort_key double`) 로 관리한다.
 * 항목을 옮길 때 인접 두 값의 중간값만 쓰므로 다른 행을 UPDATE 하지 않는다
 * → 두 사람이 동시에 재배열해도 서로의 순서를 뭉개지 않는다.
 */
const GAP = 1024;

export interface ItemRow {
  id: string;
  dayDate: string | null;
  sortKey: number;
  startTime: string | null;
  endTime: string | null;
  title: string;
  kind: string;
  placeName: string | null;
  placeUrl: string | null;
  /** 지도 마커용. 둘 다 있어야 지도에 찍을 수 있다 (한쪽만 있으면 의미가 없다). */
  lat: number | null;
  lng: number | null;
  memo: string | null;
  costEstimate: number | null;
  createdBy: string;
  updatedAt: Date;
}

export async function listItems(ctx: TripContext): Promise<ItemRow[]> {
  const rows = await db
    .select({
      id: itineraryItems.id,
      dayDate: itineraryItems.dayDate,
      sortKey: itineraryItems.sortKey,
      startTime: itineraryItems.startTime,
      endTime: itineraryItems.endTime,
      title: itineraryItems.title,
      kind: itineraryItems.kind,
      placeName: itineraryItems.placeName,
      placeUrl: itineraryItems.placeUrl,
      lat: itineraryItems.lat,
      lng: itineraryItems.lng,
      memo: itineraryItems.memo,
      costEstimate: itineraryItems.costEstimate,
      createdBy: itineraryItems.createdBy,
      updatedAt: itineraryItems.updatedAt,
    })
    .from(itineraryItems)
    .where(and(eq(itineraryItems.tripId, ctx.tripId), isNull(itineraryItems.deletedAt)))
    .orderBy(asc(itineraryItems.dayDate), asc(itineraryItems.sortKey));

  return rows;
}

/** 같은 날짜의 마지막 뒤에 붙일 sort_key */
async function nextSortKey(tripId: string, dayDate: string | null): Promise<number> {
  const [row] = await db.execute<{ max: number | null }>(raw`
    SELECT max(sort_key) AS max FROM itinerary_items
     WHERE trip_id = ${tripId}
       AND day_date IS NOT DISTINCT FROM ${dayDate}
       AND deleted_at IS NULL
  `);
  return (row?.max ?? 0) + GAP;
}

/** 두 항목 사이로 옮길 때의 sort_key */
function between(after: number | null | undefined, before: number | null | undefined): number {
  if (after == null && before == null) return GAP;
  if (after == null) return before! - GAP;
  if (before == null) return after + GAP;
  const mid = (after + before) / 2;
  // double 정밀도가 바닥나면(약 50회 연속 삽입) 재배열이 필요하다.
  if (!(mid > after && mid < before)) {
    throw badRequest('순서를 다시 정리해야 합니다. 목록을 새로고침해 주세요.');
  }
  return mid;
}

export interface ItemInput {
  dayDate?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  title: string;
  kind?: 'move' | 'stay' | 'eat' | 'see' | 'play' | 'etc';
  placeName?: string | null;
  placeUrl?: string | null;
  /** 지도 마커용 좌표. 장소 검색에서 고르면 함께 들어온다. */
  lat?: number | null;
  lng?: number | null;
  memo?: string | null;
  costEstimate?: number | null;
  /** 재배열: 이 두 항목 사이로 옮긴다 */
  afterSortKey?: number | null;
  beforeSortKey?: number | null;
  /**
   * 이 일정의 **예약 정보** (0022). `bookings` 에 행 하나로 저장되고 예약 탭에서도 보인다.
   *
   *  - 객체 → 예약을 만들거나 고친다
   *  - `null` → 이 일정의 예약을 지운다 (사용자가 예약 칸을 껐다)
   *  - `undefined` → 건드리지 않는다 (순서만 바꾸는 PATCH 가 예약을 지우면 안 된다)
   */
  booking?: ItemBookingInput | null;
}

export async function createItem(ctx: TripContext, input: ItemInput): Promise<ItemRow> {
  const dayDate = input.dayDate ?? null;
  const sortKey =
    input.afterSortKey != null || input.beforeSortKey != null
      ? between(input.afterSortKey, input.beforeSortKey)
      : await nextSortKey(ctx.tripId, dayDate);

  const [row] = await db
    .insert(itineraryItems)
    .values({
      tripId: ctx.tripId,
      dayDate,
      sortKey,
      startTime: input.startTime ?? null,
      endTime: input.endTime ?? null,
      title: input.title,
      kind: input.kind ?? 'etc',
      placeName: input.placeName ?? null,
      placeUrl: input.placeUrl ?? null,
      lat: input.lat ?? null,
      lng: input.lng ?? null,
      memo: input.memo ?? null,
      costEstimate: input.costEstimate ?? null,
      createdBy: ctx.userId,
      updatedBy: ctx.userId,
    })
    .returning();

  if (!row) throw new Error('일정 생성 실패');

  /**
   * 예약 정보가 함께 왔으면 예약 1건을 만들어 묶는다 (0022). 알림은 아래 `일정이
   * 추가됐어요` 하나로 끝낸다 — 한 번 누른 저장이다.
   */
  if (input.booking) {
    await syncItemBooking(ctx, { id: row.id, title: row.title }, input.booking);
  }

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'item.create',
    targetType: 'item',
    targetId: row.id,
    diff: { title: input.title, dayDate, booking: input.booking?.kind ?? null },
  });

  notifyTrip({
    tripId: ctx.tripId,
    category: 'plan',
    actorId: ctx.userId,
    title: '일정이 추가됐어요',
    body: [dayDate ?? '날짜 미정', input.startTime?.slice(0, 5), input.title]
      .filter(Boolean)
      .join(' · '),
  });

  return toRow(row);
}

export async function updateItem(
  ctx: TripContext,
  itemId: string,
  patch: Partial<ItemInput>,
): Promise<ItemRow> {
  const [before] = await db
    .select()
    .from(itineraryItems)
    .where(and(eq(itineraryItems.id, itemId), eq(itineraryItems.tripId, ctx.tripId)))
    .limit(1);

  if (!before || before.deletedAt) throw notFound('일정을 찾을 수 없습니다');

  const moving = patch.afterSortKey !== undefined || patch.beforeSortKey !== undefined;
  const sortKey = moving ? between(patch.afterSortKey, patch.beforeSortKey) : undefined;

  const timeChanged =
    (patch.dayDate !== undefined && patch.dayDate !== before.dayDate) ||
    (patch.startTime !== undefined && patch.startTime !== before.startTime);

  const [row] = await db
    .update(itineraryItems)
    .set({
      ...(patch.dayDate !== undefined ? { dayDate: patch.dayDate } : {}),
      ...(sortKey !== undefined ? { sortKey } : {}),
      ...(patch.startTime !== undefined ? { startTime: patch.startTime } : {}),
      ...(patch.endTime !== undefined ? { endTime: patch.endTime } : {}),
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.kind !== undefined ? { kind: patch.kind } : {}),
      ...(patch.placeName !== undefined ? { placeName: patch.placeName } : {}),
      ...(patch.placeUrl !== undefined ? { placeUrl: patch.placeUrl } : {}),
      ...(patch.lat !== undefined ? { lat: patch.lat } : {}),
      ...(patch.lng !== undefined ? { lng: patch.lng } : {}),
      ...(patch.memo !== undefined ? { memo: patch.memo } : {}),
      ...(patch.costEstimate !== undefined ? { costEstimate: patch.costEstimate } : {}),
      // 날짜·시각이 바뀌면 도래 알림을 다시 보내야 한다
      ...(timeChanged ? { remindedAt: null } : {}),
      updatedBy: ctx.userId,
    })
    .where(eq(itineraryItems.id, itemId))
    .returning();

  if (!row) throw notFound('일정을 찾을 수 없습니다');

  /**
   * 예약 정보 (0022). `undefined` 면 건드리지 않는다 — `▲▼` 로 순서만 바꾸는 PATCH 도
   * 이 함수를 지나므로, 안 보낸 것을 "지워라" 로 읽으면 **순서를 한 칸 올리는 것이
   * 숙소 예약을 지운다.**
   *
   * 이름은 제목이 **실제로 바뀐 요청에서만** 따라간다 (`syncItemBooking` 주석).
   */
  if (patch.booking !== undefined) {
    const renamed = patch.title !== undefined && patch.title !== before.title;
    await syncItemBooking(
      ctx,
      { id: itemId, title: row.title },
      patch.booking,
      renamed ? { renameTo: row.title } : {},
    );
  }

  /*
    `booking` 은 **일정의 diff 에서 뺀다** (0022). 예약 변경은 `syncItemBooking` 이
    `booking.create`·`booking.update`·`booking.delete` 로 이미 남긴다. 여기 또 넣으면
    같은 사건이 두 줄이 되고, 일정 쪽 줄은 `from: undefined → to: {객체}` 라서
    무엇이 바뀐 것인지 읽히지도 않는다.
  */
  const { booking: _booking, ...itemPatch } = patch;

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'item.update',
    targetType: 'item',
    targetId: itemId,
    diff: diffOf(before as unknown as Record<string, unknown>, {
      ...itemPatch,
      ...(sortKey !== undefined ? { sortKey } : {}),
    }),
  });

  if (timeChanged) {
    notifyTrip({
      tripId: ctx.tripId,
      category: 'plan',
      actorId: ctx.userId,
      title: '일정 시간이 변경됐어요',
      body: `${row.title} · ${[row.dayDate ?? '날짜 미정', row.startTime?.slice(0, 5)]
        .filter(Boolean)
        .join(' ')}`,
    });
  }

  return toRow(row);
}

export async function deleteItem(ctx: TripContext, itemId: string): Promise<void> {
  const [before] = await db
    .select({ createdBy: itineraryItems.createdBy, title: itineraryItems.title })
    .from(itineraryItems)
    .where(and(eq(itineraryItems.id, itemId), eq(itineraryItems.tripId, ctx.tripId)))
    .limit(1);

  if (!before) throw notFound('일정을 찾을 수 없습니다');
  if (!canEditOwn(ctx, before.createdBy)) {
    throw forbidden('내가 추가한 일정만 삭제할 수 있습니다');
  }

  await db
    .update(itineraryItems)
    .set({ deletedAt: new Date(), updatedBy: ctx.userId })
    .where(eq(itineraryItems.id, itemId));

  notifyTrip({
    tripId: ctx.tripId,
    category: 'plan',
    actorId: ctx.userId,
    title: '일정이 삭제됐어요',
    body: before.title,
  });

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'item.delete',
    targetType: 'item',
    targetId: itemId,
    diff: { title: before.title },
  });
}

/**
 * 삭제 되돌리기.
 *
 * **삭제 알림을 받은 사람에게 복구도 알린다.** 삭제 때만 알리고 복구를 조용히 처리하면
 * 다른 멤버의 화면과 머릿속에는 "그 일정은 없어졌다" 가 남는다 — 알림이 만들어낸 오해를
 * 알림으로 되돌려야 한다. (누른 본인에게는 `notifyTrip` 이 알아서 보내지 않는다)
 */
export async function restoreItem(ctx: TripContext, itemId: string): Promise<ItemRow> {
  const [before] = await db
    .select({
      createdBy: itineraryItems.createdBy,
      title: itineraryItems.title,
      deletedAt: itineraryItems.deletedAt,
    })
    .from(itineraryItems)
    .where(and(eq(itineraryItems.id, itemId), eq(itineraryItems.tripId, ctx.tripId)))
    .limit(1);

  if (!before) throw notFound('일정을 찾을 수 없습니다');
  if (!canEditOwn(ctx, before.createdBy)) {
    throw forbidden('내가 추가한 일정만 되돌릴 수 있습니다');
  }
  assertUndoable(before.deletedAt, '삭제된 일정');

  const [row] = await db
    .update(itineraryItems)
    .set({
      deletedAt: null,
      updatedBy: ctx.userId,
      // 시작 시각이 지나지 않았다면 도래 알림을 다시 받아야 한다 —
      // 삭제 전에 이미 보냈다는 표시가 남아 있으면 복구해도 알림이 오지 않는다
      remindedAt: null,
    })
    .where(eq(itineraryItems.id, itemId))
    .returning();

  if (!row) throw notFound('일정을 찾을 수 없습니다');

  notifyTrip({
    tripId: ctx.tripId,
    category: 'plan',
    actorId: ctx.userId,
    title: '삭제한 일정이 되돌려졌어요',
    body: before.title,
  });

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'item.restore',
    targetType: 'item',
    targetId: itemId,
    diff: { title: before.title },
  });

  return toRow(row);
}

function toRow(row: typeof itineraryItems.$inferSelect): ItemRow {
  return {
    id: row.id,
    dayDate: row.dayDate,
    sortKey: row.sortKey,
    startTime: row.startTime,
    endTime: row.endTime,
    title: row.title,
    kind: row.kind,
    placeName: row.placeName,
    placeUrl: row.placeUrl,
    lat: row.lat,
    lng: row.lng,
    memo: row.memo,
    costEstimate: row.costEstimate,
    createdBy: row.createdBy,
    updatedAt: row.updatedAt,
  };
}
