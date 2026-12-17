import { and, eq, isNull, sql as raw } from 'drizzle-orm';
import { cache } from 'react';
import { db } from '@/db';
import { expensePayers, expenses, expenseShares, tripMembers, tripPots, trips, users } from '@/db/schema';
import { badRequest, forbidden, notFound, requireChanges } from '@/lib/errors';
import { normalizeTabs } from '@/lib/trip-tabs';
import type { TripContext } from '../auth';
import { clearLocationCache } from '../weather';
import { audit } from './audit';

export interface TripSummaryRow {
  id: string;
  /** 'trip' = 여행, 'drink' = 모임 — 목록을 종류별로 나눠 보여준다 */
  kind: string;
  name: string;
  destination: string | null;
  startDate: string | null;
  endDate: string | null;
  coverEmoji: string;
  baseCurrency: string;
  role: string;
  memberCount: number;
  /** 내 순잔액 (+ 받을 돈 / − 보낼 돈). 확정 송금은 아직 반영하지 않은 개요값 */
  myNet: number;
  /** 문자열 — `db.execute()` 는 timestamptz 를 Date 로 바꿔주지 않는다 (존재 여부만 쓴다) */
  archivedAt: string | null;
}

/** 내가 속한 여행 목록 + 각 여행에서 내 잔액 개요 */
export async function listMyTrips(userId: string): Promise<TripSummaryRow[]> {
  const rows = await db.execute<{
    id: string;
    kind: string;
    name: string;
    destination: string | null;
    start_date: string | null;
    end_date: string | null;
    cover_emoji: string;
    base_currency: string;
    role: string;
    member_count: string;
    my_net: string;
    archived_at: string | null;
  }>(raw`
    SELECT
      t.id, t.kind, t.name, t.destination, t.start_date, t.end_date,
      t.cover_emoji, t.base_currency, m.role, t.archived_at::text AS archived_at,
      /* 모임통장은 사람 수에 들어가지 않는다 (0019) — 목록 카드의 "N명" 이 틀어진다 */
      (SELECT count(*) FROM trip_members mm
         JOIN users mu ON mu.id = mm.user_id
        WHERE mm.trip_id = t.id AND mm.left_at IS NULL AND mu.kind = 'person') AS member_count,
      /*
        목록의 "내 잔액". 낸 돈은 expense_payers 기준이다 (0011 이후 결제자가 여럿일 수
        있다). 보낸 돈(회비)도 반영한다 -- 회비를 다 낸 사람의 홈 화면이 계속
        "보낼 돈 있음" 으로 보이면 그게 가장 눈에 띄는 거짓 정보가 된다.
        (확정 송금은 여기서 빼지 않는다 — 정산 화면과 달리 이 값은 "아직 안 끝난 여행" 을
         고르는 데 쓰이고, 확정 송금까지 반영하면 목록이 늘 0 이 되어 쓸모가 없어진다)
      */
      COALESCE((SELECT sum(p.paid_amount) FROM expense_payers p
          JOIN expenses e ON e.id = p.expense_id
        WHERE e.trip_id = t.id AND e.deleted_at IS NULL AND p.user_id = m.user_id), 0)
      - COALESCE((SELECT sum(s.share_amount) FROM expense_shares s
          JOIN expenses e2 ON e2.id = s.expense_id
         WHERE e2.trip_id = t.id AND e2.deleted_at IS NULL AND s.user_id = m.user_id), 0)
      + COALESCE((SELECT sum(amount) FROM contributions
         WHERE trip_id = t.id AND deleted_at IS NULL AND from_user = m.user_id), 0)
      - COALESCE((SELECT sum(amount) FROM contributions
         WHERE trip_id = t.id AND deleted_at IS NULL AND to_user = m.user_id), 0)
      AS my_net
    FROM trip_members m
    JOIN trips t ON t.id = m.trip_id
    WHERE m.user_id = ${userId} AND m.left_at IS NULL
    ORDER BY t.archived_at IS NOT NULL, COALESCE(t.start_date, t.created_at::date) DESC
  `);

  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    name: r.name,
    destination: r.destination,
    startDate: r.start_date,
    endDate: r.end_date,
    coverEmoji: r.cover_emoji,
    baseCurrency: r.base_currency,
    role: r.role,
    memberCount: Number(r.member_count),
    myNet: Number(r.my_net),
    archivedAt: r.archived_at,
  }));
}

export async function createTrip(input: {
  userId: string;
  displayName: string;
  name: string;
  /** 'trip' = 여행, 'drink' = 모임. 기본은 여행. */
  kind?: 'trip' | 'drink';
  destination?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  coverEmoji?: string;
  baseCurrency?: string;
  roundingUnit?: number;
  /** 켤 계획 탭. **생략하면 NULL** = 전부 켜짐 (`lib/trip-tabs.ts`) */
  enabledTabs?: string[];
}): Promise<{ id: string }> {
  const tripId = await db.transaction(async (tx) => {
    const [trip] = await tx
      .insert(trips)
      .values({
        kind: input.kind ?? 'trip',
        name: input.name,
        destination: input.destination ?? null,
        startDate: input.startDate ?? null,
        endDate: input.endDate ?? null,
        coverEmoji: input.coverEmoji ?? '🧳',
        baseCurrency: (input.baseCurrency ?? 'KRW').toUpperCase(),
        roundingUnit: input.roundingUnit ?? 1,
        // 전부 켜는 경우는 NULL 로 둔다 — 나중에 탭이 추가되면 자동으로 나타난다
        enabledTabs: input.enabledTabs ? normalizeTabs(input.enabledTabs) : null,
        createdBy: input.userId,
      })
      .returning({ id: trips.id });

    if (!trip) throw new Error('여행 생성 실패');

    await tx.insert(tripMembers).values({
      tripId: trip.id,
      userId: input.userId,
      role: 'owner',
      displayName: input.displayName,
    });

    return trip.id;
  });

  await audit({
    tripId,
    actor: input.userId,
    action: 'trip.create',
    targetType: 'trip',
    targetId: tripId,
    diff: { name: input.name },
  });

  return { id: tripId };
}

export interface TripDetail {
  id: string;
  /** 'trip' = 여행, 'drink' = 모임 — 탭 구성과 홈 화면이 갈린다 */
  kind: string;
  name: string;
  destination: string | null;
  startDate: string | null;
  endDate: string | null;
  coverEmoji: string;
  baseCurrency: string;
  roundingUnit: number;
  /** 지도 탭의 구간 예상 시간 계산에 쓴다 */
  transportMode: string;
  /** 총무가 켜둔 계획 탭. **NULL = 전부 켜짐** (`lib/trip-tabs.ts`) */
  enabledTabs: string[] | null;
  createdBy: string;
  /** 이건 `db.select()` 결과라 진짜 Date 다 */
  archivedAt: Date | null;
  /** 여행지 좌표 (날씨 지오코딩이 채운다). 지도 탭의 초기 중심으로도 쓴다. */
  lat: number | null;
  lng: number | null;
  myRole: string;
  /**
   * **사람 멤버만.** 모임통장의 장부상 계정은 `trip_members` 에 행이 있지만 여기서
   * 빠진다 (0019) — 그 한 줄이 이 앱 전체에서 "통장은 사람 수에 들어가지 않는다" 를
   * 지키는 자리다.
   *
   * 화면 10여 곳이 이 배열로 멤버 칩·분담자·결제자·대상자 목록을 그린다. 거기에
   * 통장이 섞이면 멤버가 7명으로 보이고, 통장에 분담액이 붙고, 통장에게 회비를
   * 걷으려 한다. 자리마다 빼는 대신 **읽는 입구에서 한 번** 뺀다.
   */
  members: {
    userId: string;
    displayName: string;
    role: string;
    avatarUrl: string | null;
    /** 문자열 — `db.execute()` 경유. 존재 여부(참여 중인지)만 판단에 쓴다 */
    leftAt: string | null;
  }[];
  /**
   * 이 여행의 모임통장 (0019). 등록되지 않았으면 `null`.
   *
   * `members` 와 **따로** 내려보내는 이유: 통장은 멤버 목록에 들어가면 안 되지만
   * (위 주석), 정산 화면은 통장의 잔액과 이름을 그려야 한다. 한 배열에 섞어 두고
   * 쓰는 쪽마다 거르게 하면 반드시 어딘가는 빠뜨린다.
   *
   * 계좌번호는 여기 넣지 않는다 — 레이아웃·일정·지도 화면까지 계좌를 들고 다니게
   * 된다. 필요한 화면이 `getTripPot` 으로 따로 읽는다 (`payout.ts` 와 같은 판단).
   */
  pot: {
    /** 장부상 계정 (사람 아님). 지출·회비가 이 id 앞으로 적힌다 */
    ledgerUserId: string;
    /** 주인 — 실제 계좌에서 송금을 실행하는 사람 */
    ownerUserId: string;
    /** 화면에 쓰는 통장 이름 */
    label: string;
  } | null;
}

/**
 * 여행 상세. layout 과 page 가 각각 부르므로 같은 요청 안에서는 한 번만 조회한다.
 * `cache()` 는 인자 동일성으로 판단하므로 TripContext 객체 대신 원시값으로 키를 만든다.
 */
export function getTrip(ctx: TripContext): Promise<TripDetail> {
  return getTripBy(ctx.tripId, ctx.role);
}

const getTripBy = cache(async (tripId: string, myRole: string): Promise<TripDetail> => {
  /**
   * 셋을 한꺼번에 띄운다 (성능 검토 P6). `notFound` 는 세 결과를 받은 뒤에 던진다 —
   * 없는 여행을 여는 것은 예외 경로라, 그 경우에 쿼리 두 개를 헛돌리는 대신
   * **정상 경로의 왕복을 3회에서 1회로** 줄이는 쪽이 맞다.
   */
  const [tripRows, members, potRows] = await Promise.all([
    db.select().from(trips).where(eq(trips.id, tripId)).limit(1),

    db.execute<{
    user_id: string;
    display_name: string;
    role: string;
    avatar_url: string | null;
    left_at: string | null;
  }>(raw`
    SELECT m.user_id, m.display_name, m.role, u.avatar_url, m.left_at::text AS left_at
      FROM trip_members m
      JOIN users u ON u.id = m.user_id
     WHERE m.trip_id = ${tripId}
       /* 모임통장의 장부상 계정은 멤버가 아니다 (0019) — 근거는 TripDetail.members 주석 */
       AND u.kind = 'person'
     ORDER BY m.left_at IS NOT NULL, m.joined_at
  `),

    db
      .select({
        ledgerUserId: tripPots.ledgerUserId,
        ownerUserId: tripPots.ownerUserId,
        label: tripPots.label,
      })
      .from(tripPots)
      .where(eq(tripPots.tripId, tripId))
      .limit(1),
  ]);

  const trip = tripRows[0];
  if (!trip) throw notFound('여행을 찾을 수 없습니다');
  const pot = potRows[0];

  return {
    id: trip.id,
    kind: trip.kind,
    name: trip.name,
    destination: trip.destination,
    startDate: trip.startDate,
    endDate: trip.endDate,
    coverEmoji: trip.coverEmoji,
    baseCurrency: trip.baseCurrency,
    roundingUnit: trip.roundingUnit,
    transportMode: trip.transportMode,
    enabledTabs: trip.enabledTabs,
    createdBy: trip.createdBy,
    archivedAt: trip.archivedAt,
    lat: trip.lat,
    lng: trip.lng,
    myRole,
    members: members.map((m) => ({
      userId: m.user_id,
      displayName: m.display_name,
      role: m.role,
      avatarUrl: m.avatar_url,
      leftAt: m.left_at,
    })),
    pot: pot ?? null,
  };
});

export async function updateTrip(
  ctx: TripContext,
  patch: {
    name?: string;
    destination?: string | null;
    startDate?: string | null;
    endDate?: string | null;
    coverEmoji?: string;
    baseCurrency?: string;
    roundingUnit?: number;
    transportMode?: 'walk' | 'bike' | 'transit' | 'car';
    /**
     * 켤 계획 탭. `null` 을 보내면 **전부 켜짐으로 되돌린다**(NULL 저장).
     * 빈 배열 `[]` 은 "계획 기능 전부 끔" 이라는 다른 뜻이다.
     */
    enabledTabs?: string[] | null;
    archived?: boolean;
  },
): Promise<void> {
  const [before] = await db.select().from(trips).where(eq(trips.id, ctx.tripId)).limit(1);
  if (!before) throw notFound('여행을 찾을 수 없습니다');

  // 빈 patch 를 그대로 넘기면 drizzle 이 `No values to set` 으로 던지고 500 이 된다
  const fields = requireChanges({
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.destination !== undefined ? { destination: patch.destination } : {}),
      ...(patch.startDate !== undefined ? { startDate: patch.startDate } : {}),
      ...(patch.endDate !== undefined ? { endDate: patch.endDate } : {}),
      ...(patch.coverEmoji !== undefined ? { coverEmoji: patch.coverEmoji } : {}),
      ...(patch.baseCurrency !== undefined
        ? { baseCurrency: patch.baseCurrency.toUpperCase() }
        : {}),
      ...(patch.roundingUnit !== undefined ? { roundingUnit: patch.roundingUnit } : {}),
      ...(patch.transportMode !== undefined ? { transportMode: patch.transportMode } : {}),
      // `null` = 전부 켜짐으로 되돌림, `[]` = 전부 끔 — 둘을 구분해서 저장한다
      ...(patch.enabledTabs !== undefined
        ? { enabledTabs: patch.enabledTabs === null ? null : normalizeTabs(patch.enabledTabs) }
        : {}),
      ...(patch.archived !== undefined ? { archivedAt: patch.archived ? new Date() : null } : {}),
  });

  await db.update(trips).set(fields).where(eq(trips.id, ctx.tripId));

  // 목적지가 바뀌면 좌표 캐시가 더 이상 맞지 않는다 (다른 도시의 날씨를 보여주게 된다)
  if (patch.destination !== undefined && patch.destination !== before.destination) {
    await clearLocationCache(ctx.tripId);
  }

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'trip.update',
    targetType: 'trip',
    targetId: ctx.tripId,
    diff: patch,
  });
}

export interface TripDeletionInfo {
  expenses: number;
  expenseTotal: number;
  members: number;
  items: number;
  /** 아직 오가야 할 금액 (양수 잔액 합) — 0 이 아니면 삭제 시 정산 기록이 사라진다 */
  unsettled: number;
}

/** 삭제 확인 화면에 "무엇이 사라지는지" 보여주기 위한 요약 */
export async function deletionInfo(ctx: TripContext): Promise<TripDeletionInfo> {
  const [row] = await db.execute<{
    expenses: string;
    expense_total: string;
    members: string;
    items: string;
    unsettled: string;
  }>(raw`
    WITH net AS (
      SELECT m.user_id,
        COALESCE((SELECT sum(p.paid_amount) FROM expense_payers p
            JOIN expenses e ON e.id = p.expense_id
          WHERE e.trip_id = ${ctx.tripId} AND e.deleted_at IS NULL
            AND p.user_id = m.user_id), 0)
        - COALESCE((SELECT sum(s.share_amount) FROM expense_shares s
            JOIN expenses e2 ON e2.id = s.expense_id
           WHERE e2.trip_id = ${ctx.tripId} AND e2.deleted_at IS NULL
             AND s.user_id = m.user_id), 0)
        + COALESCE((SELECT sum(amount) FROM settlements
           WHERE trip_id = ${ctx.tripId} AND status = 'confirmed'
             AND from_user = m.user_id), 0)
        - COALESCE((SELECT sum(amount) FROM settlements
           WHERE trip_id = ${ctx.tripId} AND status = 'confirmed'
             AND to_user = m.user_id), 0)
        + COALESCE((SELECT sum(amount) FROM contributions
           WHERE trip_id = ${ctx.tripId} AND deleted_at IS NULL
             AND from_user = m.user_id), 0)
        - COALESCE((SELECT sum(amount) FROM contributions
           WHERE trip_id = ${ctx.tripId} AND deleted_at IS NULL
             AND to_user = m.user_id), 0) AS amount
      FROM trip_members m WHERE m.trip_id = ${ctx.tripId}
    )
    SELECT
      (SELECT count(*) FROM expenses
        WHERE trip_id = ${ctx.tripId} AND deleted_at IS NULL)::text AS expenses,
      COALESCE((SELECT sum(amount_base) FROM expenses
        WHERE trip_id = ${ctx.tripId} AND deleted_at IS NULL), 0)::text AS expense_total,
      /* 사람만 센다 — 삭제 확인 화면의 "멤버 N명" 에 통장이 끼면 안 된다 (0019) */
      (SELECT count(*) FROM trip_members m2
         JOIN users u2 ON u2.id = m2.user_id
        WHERE m2.trip_id = ${ctx.tripId} AND m2.left_at IS NULL
          AND u2.kind = 'person')::text AS members,
      (SELECT count(*) FROM itinerary_items
        WHERE trip_id = ${ctx.tripId} AND deleted_at IS NULL)::text AS items,
      COALESCE((SELECT sum(amount) FROM net WHERE amount > 0), 0)::text AS unsettled
  `);

  return {
    expenses: Number(row?.expenses ?? 0),
    expenseTotal: Number(row?.expense_total ?? 0),
    members: Number(row?.members ?? 0),
    items: Number(row?.items ?? 0),
    unsettled: Number(row?.unsettled ?? 0),
  };
}

/**
 * 여행 영구 삭제 (총무 전용).
 *
 * 되돌릴 수 없고, **다른 멤버의 정산 기록까지 사라진다.** 그래서 두 가지를 둔다.
 *  1. 여행 이름을 정확히 입력해야 실행된다 (오탭 방지).
 *  2. 삭제 **직전에** audit_log 를 남긴다. audit_log 는 trip_id 에 FK 가 없어서
 *     CASCADE 로 지워지지 않는다 → "누가 언제 무엇을 지웠는지"는 남는다.
 *
 * 더 가벼운 선택지로 보관(archive)이 있으니 화면에서 함께 제시한다.
 */
export async function deleteTrip(ctx: TripContext, confirmName: string): Promise<void> {
  if (ctx.role !== 'owner') throw forbidden('여행 만든 사람만 삭제할 수 있습니다');

  const [trip] = await db
    .select({ name: trips.name })
    .from(trips)
    .where(eq(trips.id, ctx.tripId))
    .limit(1);
  if (!trip) throw notFound('여행을 찾을 수 없습니다');

  if (confirmName.trim() !== trip.name.trim()) {
    throw badRequest('여행 이름이 일치하지 않습니다');
  }

  const info = await deletionInfo(ctx);

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'trip.delete',
    targetType: 'trip',
    targetId: ctx.tripId,
    diff: { name: trip.name, ...info },
  });

  // 하위 테이블은 전부 ON DELETE CASCADE 로 정리된다 (audit_log 만 FK 없이 남는다)
  await db.delete(trips).where(eq(trips.id, ctx.tripId));
}

/**
 * userId → 여행 내 표시명. 알림 문구를 만들 때 쓴다
 * ("○○님에게 32,000원 보내기" 처럼 이름이 들어가야 열지 않고도 무슨 일인지 안다).
 *
 * **모임통장도 들어 있다** (0019). 통장은 멤버 목록에서는 빠지지만(`TripDetail.members`)
 * 송금 경로의 한쪽일 수 있어서, 이름을 못 찾으면 알림이 `상대 → ?` 가 된다.
 * 통장의 표시명은 통장 이름(`trip_pots.label`)이다.
 */
export async function displayNames(tripId: string): Promise<Map<string, string>> {
  const rows = await db
    .select({ userId: tripMembers.userId, displayName: tripMembers.displayName })
    .from(tripMembers)
    .where(eq(tripMembers.tripId, tripId));
  return new Map(rows.map((r) => [r.userId, r.displayName]));
}

/**
 * 참여 중인 **사람** 멤버의 id. 통장은 빠진다 (0019).
 *
 * "전원 균등 분담" 을 서버에서 만들어야 하는 자리(예약 → 지출 전환, 차수 자동 지출)가
 * 쓴다. 거기에 통장이 섞이면 통장에 분담액이 붙고, DB 트리거가 그걸 거부해서
 * **예약을 지출로 바꾸는 동작이 통째로 실패한다.**
 */
export async function activeMemberIds(tripId: string): Promise<string[]> {
  const rows = await db
    .select({ userId: tripMembers.userId })
    .from(tripMembers)
    .innerJoin(users, eq(users.id, tripMembers.userId))
    .where(
      and(
        eq(tripMembers.tripId, tripId),
        isNull(tripMembers.leftAt),
        eq(users.kind, 'person'),
      ),
    );
  return rows.map((r) => r.userId);
}

/** 폴링용 변경 감지 — 응답을 최소 크기로 유지한다 (계획서 8-2) */
export async function changeStamp(ctx: TripContext): Promise<{
  items: string | null;
  expenses: string | null;
  settlements: string | null;
  members: string | null;
  /** 회비·보낸 돈 (0016/0017) — 정산 화면의 숫자를 바꾸는 장부다 */
  dues: string | null;
  /** 예약·링크 (0022) — 일정·지출 화면이 함께 읽는다 */
  bookings: string | null;
  counts: { items: number; expenses: number; dues: number; bookings: number };
}> {
  const [row] = await db.execute<{
    items_at: string | null;
    expenses_at: string | null;
    settlements_at: string | null;
    members_at: string | null;
    dues_at: string | null;
    bookings_at: string | null;
    items_n: string;
    expenses_n: string;
    dues_n: string;
    bookings_n: string;
  }>(raw`
    SELECT
      (SELECT max(updated_at)::text FROM itinerary_items WHERE trip_id = ${ctx.tripId}) AS items_at,
      (SELECT max(updated_at)::text FROM expenses        WHERE trip_id = ${ctx.tripId}) AS expenses_at,
      (SELECT max(greatest(created_at, coalesce(confirmed_at, created_at)))::text
         FROM settlements WHERE trip_id = ${ctx.tripId}) AS settlements_at,
      (SELECT max(greatest(joined_at, coalesce(left_at, joined_at)))::text
         FROM trip_members WHERE trip_id = ${ctx.tripId}) AS members_at,
      /*
        회비와 보낸 돈을 **한 칸으로 합친다** (성능 검토 P5). 둘은 늘 같이 움직이고
        (회비를 반영하면 contributions 행이 생긴다), 칸을 나눠도 클라이언트는
        "뭐라도 바뀌었나" 만 본다 — 지문의 목적이 그것이다.

        **컬럼 이름을 추측하지 말 것.** 처음 이 쿼리를 쓸 때 dues 에 updated_at 이
        있다고 가정했는데 없다 (0016 에는 created_at · closed_at · deleted_at 뿐이다).
        raw SQL 이라 typecheck 도 단위 테스트도 못 잡았고, 폴링이 조용히 500 이
        되어 모든 여행 화면의 자동 갱신이 멈췄다. scripts/prepare-smoke.mjs 가 잡았다.

        dues_members 를 포함하는 이유: "회비 냈다고 표시" 가 거기서 일어난다
        (sent_at · paid_at). 그게 남들이 가장 보고 싶어 하는 변경인데, dues 만 보면
        회비를 만든 순간 외에는 아무것도 안 바뀐 것으로 보인다.
        greatest() 는 NULL 을 무시하므로 coalesce 를 따로 씌우지 않는다.
      */
      (SELECT greatest(
                (SELECT max(greatest(created_at, closed_at)) FROM dues
                  WHERE trip_id = ${ctx.tripId}),
                (SELECT max(greatest(dm.sent_at, dm.paid_at))
                   FROM dues_members dm JOIN dues d ON d.id = dm.dues_id
                  WHERE d.trip_id = ${ctx.tripId}),
                (SELECT max(created_at) FROM contributions
                  WHERE trip_id = ${ctx.tripId})
              )::text) AS dues_at,
      (SELECT max(created_at)::text FROM bookings WHERE trip_id = ${ctx.tripId}) AS bookings_at,
      (SELECT count(*)::text FROM itinerary_items
        WHERE trip_id = ${ctx.tripId} AND deleted_at IS NULL) AS items_n,
      (SELECT count(*)::text FROM expenses
        WHERE trip_id = ${ctx.tripId} AND deleted_at IS NULL) AS expenses_n,
      /*
        **개수도 함께 본다.** 시각만 보면 "지우기" 를 놓친다 — 소프트 삭제는
        deleted_at 만 찍고 created_at/updated_at 을 건드리지 않는 경로가 있어서,
        마지막 행을 지워도 max 값이 그대로다. 위 두 칸이 같은 이유로 이미 개수를 센다.
      */
      (SELECT count(*)::text FROM dues
        WHERE trip_id = ${ctx.tripId} AND deleted_at IS NULL) AS dues_n,
      (SELECT count(*)::text FROM bookings
        WHERE trip_id = ${ctx.tripId} AND deleted_at IS NULL) AS bookings_n
  `);

  return {
    items: row?.items_at ?? null,
    expenses: row?.expenses_at ?? null,
    settlements: row?.settlements_at ?? null,
    members: row?.members_at ?? null,
    dues: row?.dues_at ?? null,
    bookings: row?.bookings_at ?? null,
    counts: {
      items: Number(row?.items_n ?? 0),
      expenses: Number(row?.expenses_n ?? 0),
      dues: Number(row?.dues_n ?? 0),
      bookings: Number(row?.bookings_n ?? 0),
    },
  };
}

/**
 * 이 여행의 기준 통화. **알림 문구에 금액 단위를 넣을 때만** 쓴다.
 *
 * ## 왜 따로 있는가 (성능 검토 P1)
 *
 * 전에는 이 한 글자를 얻으려고 `settlementInputs()` 를 불렀다. 그 함수는 지출·분담·
 * 결제자·송금을 **전부** 읽는다 — 지출 200건·멤버 6명이면 1,600행이 왔다 간다.
 * 구조분해로 `const { baseCurrency } = ...` 하면 그 사실이 호출부에서 보이지 않아서
 * 여섯 곳이 그렇게 쓰고 있었고, **여섯 곳 전부 쓰기 경로**였다(송금 표시·입금 확인·
 * 회비 생성). 사용자가 버튼을 누르고 기다리는 구간에서 정산 장부를 통째로 읽고 있었다.
 *
 * `cache()` 로 감싼다 — 한 요청에서 알림이 두 번 나갈 수 있다 (`markSent` 가
 * 보낸 쪽·받은 쪽에 각각).
 */
export const tripCurrency = cache(async (tripId: string): Promise<string> => {
  const [row] = await db
    .select({ baseCurrency: trips.baseCurrency })
    .from(trips)
    .where(eq(trips.id, tripId))
    .limit(1);
  // 여행이 없으면 호출부가 이미 404 로 끝났을 것이다. 기본값은 `settlementInputs` 와 맞춘다.
  return row?.baseCurrency ?? 'KRW';
});

/** 여행의 정산 입력 데이터를 한 번에 읽는다 (삭제된 지출은 SQL 단계에서 제외) */
export async function settlementInputs(ctx: TripContext): Promise<{
  members: string[];
  expenses: {
    payerUserId: string;
    amountBase: number;
    payers: { userId: string; paidAmount: number }[];
  }[];
  shares: { userId: string; shareAmount: number }[];
  /**
   * 순잔액에 반영되는 **확정된 송금** 전부.
   *  - `settlements` 중 `confirmed` (정산 확정 후 받은 쪽이 확인한 것)
   *  - `contributions` 전부 (회비 선입금·개별 송금 — 적는 순간 확정이다)
   *
   * 둘을 한 배열로 합치는 이유: 엔진에게는 "이미 오간 돈" 이라는 한 가지 사실이고,
   * 출처별로 다르게 계산되면 그게 곧 규칙이 두 벌이 되는 것이다.
   */
  confirmedTransfers: { fromUser: string; toUser: string; amount: number }[];
  roundingUnit: number;
  /** 알림 문구에 금액을 넣을 때 필요 */
  baseCurrency: string;
  /**
   * 모임통장의 장부상 계정 (0019). `members` 에 **포함돼 있다** — 통장도 잔액을
   * 가지는 참여자이고, 그래야 `sum(순잔액) == 0` 이 성립한다.
   *
   * 엔진에는 "인원수에서 빼라" 는 뜻으로만 넘어간다 (`summarize` 의 `potUserId`).
   */
  potUserId?: string;
}> {
  /**
   * **일곱 개를 한꺼번에 띄운다.** 전부 `ctx.tripId` 만 입력으로 받으므로 서로를
   * 기다릴 이유가 없다 (성능 검토 P1). 전에는 하나씩 `await` 해서 커넥션 하나를
   * 일곱 배 긴 시간 동안 잡고 있었다 — 풀이 8개뿐이라 그 점유가 그대로 남의 대기다.
   */
  const [trip, memberRows, pot, expenseRows, payerRows, shareRows, transfers] = await Promise.all([
    db
      .select({ roundingUnit: trips.roundingUnit, baseCurrency: trips.baseCurrency })
      .from(trips)
      .where(eq(trips.id, ctx.tripId))
      .limit(1)
      .then((r) => r[0]),

    /**
     * **통장을 포함해서 읽는다.** `getTrip` 의 `members` 와 다른 목록이다 —
     * 그쪽은 화면이 사람을 그리는 데 쓰고, 이쪽은 장부의 참여자 전원이다.
     * 통장을 빼면 통장이 낸 돈·받은 돈이 아무 잔액에도 들어가지 않고
     * `sum(순잔액)` 이 0 이 아니게 된다 — 그 상태에서 `minimalTransfers` 는
     * 차액을 최대 채권자에게 몰아넣어 조용히 금액을 왜곡한다 (`0018` 주석).
     */
    db.select({ userId: tripMembers.userId }).from(tripMembers).where(eq(tripMembers.tripId, ctx.tripId)),

    db
      .select({ ledgerUserId: tripPots.ledgerUserId })
      .from(tripPots)
      .where(eq(tripPots.tripId, ctx.tripId))
      .limit(1)
      .then((r) => r[0]),

    db
      .select({
        id: expenses.id,
        payerUserId: expenses.payerUserId,
        amountBase: expenses.amountBase,
      })
      .from(expenses)
      .where(and(eq(expenses.tripId, ctx.tripId), isNull(expenses.deletedAt))),

    db
      .select({
        expenseId: expensePayers.expenseId,
        userId: expensePayers.userId,
        paidAmount: expensePayers.paidAmount,
      })
      .from(expensePayers)
      .innerJoin(expenses, eq(expenses.id, expensePayers.expenseId))
      .where(and(eq(expenses.tripId, ctx.tripId), isNull(expenses.deletedAt))),

    db
      .select({ userId: expenseShares.userId, shareAmount: expenseShares.shareAmount })
      .from(expenseShares)
      .innerJoin(expenses, eq(expenses.id, expenseShares.expenseId))
      .where(and(eq(expenses.tripId, ctx.tripId), isNull(expenses.deletedAt))),

    db.execute<{ from_user: string; to_user: string; amount: string }>(raw`
      SELECT from_user, to_user, amount::text
        FROM settlements
       WHERE trip_id = ${ctx.tripId} AND status = 'confirmed'
      UNION ALL
      SELECT from_user, to_user, amount::text
        FROM contributions
       WHERE trip_id = ${ctx.tripId} AND deleted_at IS NULL
    `),
  ]);

  const payersOf = new Map<string, { userId: string; paidAmount: number }[]>();
  for (const p of payerRows) {
    const list = payersOf.get(p.expenseId) ?? [];
    list.push({ userId: p.userId, paidAmount: p.paidAmount });
    payersOf.set(p.expenseId, list);
  }

  return {
    members: memberRows.map((m) => m.userId),
    expenses: expenseRows.map((e) => ({
      payerUserId: e.payerUserId,
      amountBase: e.amountBase,
      /**
       * 결제자 행이 없으면 대표 결제자가 전액 낸 것으로 본다. 마이그레이션 `0011` 이
       * 기존 지출을 전부 채웠으므로 정상 경로에서는 비지 않지만, **정산에서 돈이
       * 사라지는 것**보다는 과거 동작(단일 결제자)으로 떨어지는 편이 안전하다.
       */
      payers: payersOf.get(e.id) ?? [{ userId: e.payerUserId, paidAmount: e.amountBase }],
    })),
    shares: shareRows,
    confirmedTransfers: transfers.map((t) => ({
      fromUser: t.from_user,
      toUser: t.to_user,
      amount: Number(t.amount),
    })),
    roundingUnit: trip?.roundingUnit ?? 1,
    baseCurrency: trip?.baseCurrency ?? 'KRW',
    ...(pot ? { potUserId: pot.ledgerUserId } : {}),
  };
}
