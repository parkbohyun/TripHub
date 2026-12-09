/**
 * 모임통장 · 회비 모으기 (0016).
 *
 * ## 지출 정산과 **다른 장부**다
 *
 * 이 파일은 `settle.ts` 를 건드리지 않는다. 지출 정산은 실제 지출에서 금액을
 * 계산하고 받는 쪽이 반드시 사람이다. 회비는 총무가 금액을 정하고 모임통장도 받는
 * 쪽이 될 수 있다. 둘을 한 엔진에 넣으려면 `contributions`·`settlements` 의 FK 를
 * nullable 로 바꾸고 "사람 또는 통장" 개념을 넣어야 하는데, 그건 이 앱에서 가장
 * 위험한 수정이다 — 금액 불변식이 그 위에 서 있다. (근거는 `0016` 주석)
 *
 * ## 이 파일이 지키는 것
 *
 * 1. **수령 계좌는 스냅샷이다.** 총무가 나중에 계좌를 바꿔도 이미 만든 회비의
 *    "어디로 보냈는지" 는 달라지지 않는다.
 * 2. **계좌번호를 필요한 사람에게만 내려보낸다.** 납부 대상자와 총무만 본다 —
 *    대상이 아닌 멤버에게 계좌번호를 실어 보낼 이유가 없다 (`payout.ts` 와 같은 판단).
 * 3. **납부 확인은 총무만 한다.** 본인이 확인까지 하면 자기 신고가 되고 장부가
 *    아무것도 보증하지 못한다 (`lib/dues.ts` 의 `canTransition`).
 * 4. **상태 판정은 `lib/dues.ts` 가 한다.** 화면과 서버가 같은 함수를 쓴다.
 */
import { and, count, desc, eq, inArray, isNull, sql as raw } from 'drizzle-orm';
import { db } from '@/db';
import { contributions, dues, duesMembers, tripMembers, tripPots, users } from '@/db/schema';
import { todayInSeoul } from '@/lib/dates';
import {
  canEditMoney,
  canTransition,
  type DuesAccountSource,
  DUES_MAX_TARGETS,
  duesContributionTargets,
  type DuesPaymentStatus,
  type DuesProgress,
  type DuesStatus,
  duesProgress,
} from '@/lib/dues';
import { badRequest, conflict, forbidden, notFound } from '@/lib/errors';
import { formatAmount } from '@/lib/money';
import { isValidAccountNo, isValidBankName, normalizeAccountNo } from '@/lib/toss';
import type { TripContext } from '../auth';
import { pushFireAndForget } from '../push';
import { audit } from './audit';
import { displayNames, settlementInputs } from './trips';
import { assertUndoable } from './undo';

/* ────────────────────────────── 모임통장 ───────────────────────────── */

export interface TripPotView {
  label: string;
  bankName: string;
  accountNo: string;
  holderName: string;
  /**
   * **통장의 주인** (0019) — 실제 계좌에서 송금을 실행하고 알림을 받는 사람.
   * 필수라서 `null` 이 아니다. **통장 자금과는 무관하다** — 이 사람의 개인 잔액에는
   * 자기 몫만 남는다.
   */
  ownerUserId: string;
  /**
   * **통장의 장부상 계정** (0019) — 사람이 아니다(`users.kind = 'pot'`).
   * 회비·지출이 이 id 앞으로 적히고 잔액을 가진다. 주인이 바뀌어도 그대로다.
   */
  ledgerUserId: string;
  /** 주인이 여행을 떠났는가 — 화면이 "주인을 다시 지정해 주세요" 를 띄운다 */
  ownerLeft: boolean;
}

export async function getTripPot(tripId: string): Promise<TripPotView | null> {
  const [row] = await db
    .select({
      label: tripPots.label,
      bankName: tripPots.bankName,
      accountNo: tripPots.accountNo,
      holderName: tripPots.holderName,
      ownerUserId: tripPots.ownerUserId,
      ledgerUserId: tripPots.ledgerUserId,
      ownerLeftAt: tripMembers.leftAt,
    })
    .from(tripPots)
    .leftJoin(
      tripMembers,
      and(eq(tripMembers.tripId, tripPots.tripId), eq(tripMembers.userId, tripPots.ownerUserId)),
    )
    .where(eq(tripPots.tripId, tripId))
    .limit(1);

  if (!row) return null;
  const { ownerLeftAt, ...rest } = row;
  return { ...rest, ownerLeft: ownerLeftAt !== null };
}

/**
 * 모임통장 등록·수정·삭제. **총무만** 한다.
 *
 * ## 주인은 **필수**다 (0019)
 *
 * `0018` 의 담당자는 비어도 됐다 — 그때는 담당자가 곧 장부상 결제자였고, 떠나면
 * 적을 곳이 없으니 통장 결제를 막는 쪽이 맞았다. 이제 장부는 `ledgerUserId` 가
 * 받으므로 주인이 비어도 돈 기록은 멀쩡하다. 그래서 반대로 **반드시 한 명을 두게**
 * 한다: 공동 계좌에 책임자가 없는 상태가 실제 사고의 출발점이다.
 *
 * ## 장부상 계정은 **처음 등록할 때 한 번만** 만든다
 *
 * 이미 있으면 그대로 둔다 — 주인을 바꿔도, 은행·계좌번호를 고쳐도 바뀌지 않는다.
 * 그게 **"통장 주인 변경 시 기존 거래 기록 유지"** 의 전부다: 과거 지출·회비는
 * 이 계정 앞으로 적혀 있고, 그 id 가 그대로이므로 아무 행도 다시 쓰지 않는다.
 * (`0018` 에서는 담당자를 바꾸면 기존 통장 지출의 결제자가 따라오지 않아 통장 돈이
 *  두 사람에게 쪼개졌다 — 그 증상이 구조적으로 사라진다.)
 */
export async function saveTripPot(
  ctx: TripContext,
  input: {
    label?: string;
    bankName: string;
    accountNo: string;
    holderName: string;
    /** **통장의 주인** (필수). 안 넘기면 등록하는 사람(총무)으로 본다 */
    ownerUserId?: string | null;
  } | null,
): Promise<TripPotView | null> {
  if (ctx.role !== 'owner') throw forbidden('모임통장은 총무만 등록할 수 있습니다');

  if (input === null) {
    await deleteTripPot(ctx);
    return null;
  }

  const label = (input.label ?? '').trim() || '모임통장';
  const bankName = input.bankName.trim();
  const accountNo = normalizeAccountNo(input.accountNo);
  const holderName = input.holderName.trim();

  if (!isValidBankName(bankName)) throw badRequest('은행을 선택해 주세요');
  if (!isValidAccountNo(accountNo)) throw badRequest('계좌번호는 숫자 6~20자리여야 합니다');
  if (!holderName || holderName.length > 30) throw badRequest('예금주를 입력해 주세요');
  if (label.length > 30) throw badRequest('통장 이름이 너무 깁니다');

  /**
   * 주인은 **이 여행에 참여 중인 사람**이어야 한다. 나간 멤버를 주인으로 두면
   * 알림도 송금 실행도 아무도 하지 않는 상태가 된다 — 통장 거래 기록을 참조하는
   * 다른 자리들과 달리, 이건 **지금부터 할 일**을 맡는 자리다.
   */
  const ownerUserId = input.ownerUserId ?? ctx.userId;
  await assertActivePerson(ctx.tripId, ownerUserId);

  const existing = await getTripPot(ctx.tripId);
  const now = new Date();

  if (existing) {
    /** 장부상 계정은 건드리지 않는다 — 위 주석(거래 기록 유지)의 핵심이다 */
    await db
      .update(tripPots)
      .set({ label, bankName, accountNo, holderName, ownerUserId, updatedAt: now })
      .where(eq(tripPots.tripId, ctx.tripId));

    /**
     * 통장 이름이 바뀌면 **장부상 계정의 표시명도 따라간다.** 정산 화면의 송금 카드가
     * `trip_members.display_name` 으로 이름을 그리므로, 안 바꾸면 통장 카드에는
     * 새 이름이 뜨고 송금 줄에는 옛 이름이 남는다.
     */
    if (existing.label !== label) {
      await db
        .update(tripMembers)
        .set({ displayName: label })
        .where(
          and(
            eq(tripMembers.tripId, ctx.tripId),
            eq(tripMembers.userId, existing.ledgerUserId),
          ),
        );
      await db.update(users).set({ nickname: label }).where(eq(users.id, existing.ledgerUserId));
    }
  } else {
    /**
     * 처음 등록 — 장부상 계정과 통장 등록을 **한 트랜잭션**에 만든다.
     * 중간에 실패해서 계정만 남으면 아무 통장도 가리키지 않는 유령 사용자가 생긴다.
     */
    await db.transaction(async (tx) => {
      const [ledger] = await tx
        .insert(users)
        // 로그인 수단을 **하나도 넣지 않는다** — DB CHECK 가 그걸 강제한다 (`0019`)
        .values({ nickname: label, kind: 'pot' })
        .returning({ id: users.id });

      if (!ledger) throw new Error('모임통장 계정 생성 실패');

      await tx.insert(tripMembers).values({
        tripId: ctx.tripId,
        userId: ledger.id,
        // 권한을 가질 주체가 아니다 — `owner` 로 두면 "마지막 총무" 판정이 통장을 센다
        role: 'viewer',
        displayName: label,
      });

      await tx.insert(tripPots).values({
        tripId: ctx.tripId,
        label,
        bankName,
        accountNo,
        holderName,
        ownerUserId,
        ledgerUserId: ledger.id,
        createdBy: ctx.userId,
        updatedAt: now,
      });
    });
  }

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'pot.save',
    targetType: 'pot',
    // 계좌번호는 감사 로그에 남기지 않는다 (`payout.ts` 와 같은 규칙)
    diff: { label, bankName, ownerUserId },
  });

  const saved = await getTripPot(ctx.tripId);
  if (!saved) throw new Error('저장한 모임통장을 읽지 못했습니다');
  return saved;
}

/**
 * 모임통장 삭제.
 *
 * **거래 기록이 있으면 막는다** (0019). `0018` 까지는 지워도 안전했다 — 통장은
 * 표시용이고 돈은 담당자 앞으로 적혀 있었다. 이제는 통장 계정이 **잔액을 가진다.**
 * 등록을 지우면 그 계정이 어느 통장인지 알 수 없어지고, 정산 화면에 이름도 뜻도
 * 없는 잔액 한 줄이 남는다.
 *
 * 그래서 "통장을 비우고 다시 등록" 이 아니라 **고치는 쪽으로 보낸다** — 계좌·주인·
 * 이름은 전부 수정할 수 있다. 쓰지 않은 통장(거래 0건)은 그대로 지울 수 있다.
 */
export async function deleteTripPot(ctx: TripContext): Promise<void> {
  if (ctx.role !== 'owner') throw forbidden('모임통장은 총무만 지울 수 있습니다');

  const pot = await getTripPot(ctx.tripId);
  if (!pot) return;

  const [used] = await db.execute<{ expenses: string; transfers: string }>(raw`
    SELECT
      (SELECT count(*) FROM expenses
        WHERE trip_id = ${ctx.tripId} AND deleted_at IS NULL AND paid_from_pot)::text AS expenses,
      (SELECT count(*) FROM contributions
        WHERE trip_id = ${ctx.tripId} AND deleted_at IS NULL
          AND (from_user = ${pot.ledgerUserId} OR to_user = ${pot.ledgerUserId}))::text AS transfers
  `);

  const expenseCount = Number(used?.expenses ?? 0);
  const transferCount = Number(used?.transfers ?? 0);
  if (expenseCount + transferCount > 0) {
    throw conflict(
      `통장에 거래 기록이 있어 지울 수 없습니다 (통장 결제 ${expenseCount}건 · 오간 돈 ${transferCount}건). ` +
        '계좌·주인·이름은 그대로 고칠 수 있습니다.',
    );
  }

  await db.transaction(async (tx) => {
    await tx.delete(tripPots).where(eq(tripPots.tripId, ctx.tripId));
    await tx
      .delete(tripMembers)
      .where(and(eq(tripMembers.tripId, ctx.tripId), eq(tripMembers.userId, pot.ledgerUserId)));
    /**
     * 장부상 계정 행도 지운다. 거래가 0건임을 위에서 확인했으므로 참조가 없다 —
     * 남겨두면 아무 통장도 가리키지 않는 사용자 행이 쌓인다.
     */
    await tx.delete(users).where(eq(users.id, pot.ledgerUserId));
  });

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'pot.delete',
    targetType: 'pot',
    diff: { label: pot.label },
  });
}

/**
 * 통장 주인이 **참여 중인 사람 멤버**인지. 통장 계정 자신은 당연히 안 된다
 * (DB CHECK `trip_pots_owner_not_ledger_chk` 가 마지막 방어선이다).
 */
async function assertActivePerson(tripId: string, userId: string): Promise<void> {
  const [row] = await db
    .select({ leftAt: tripMembers.leftAt, kind: users.kind })
    .from(tripMembers)
    .innerJoin(users, eq(users.id, tripMembers.userId))
    .where(and(eq(tripMembers.tripId, tripId), eq(tripMembers.userId, userId)))
    .limit(1);

  if (!row) throw badRequest('통장 주인은 이 여행의 멤버여야 합니다');
  /**
   * 통장 계정 자신을 가리킨 경우 — **"멤버가 아니다" 로 답하면 거짓이다.** 그 행은
   * `trip_members` 에 있다. 거부하는 이유는 사람이 아니라서이고, 그걸 그대로 말한다
   * (DB CHECK `trip_pots_owner_not_ledger_chk` 가 마지막 방어선이다).
   */
  if (row.kind !== 'person') throw badRequest('모임통장 자신은 주인이 될 수 없습니다');
  if (row.leftAt) throw badRequest('여행에서 나간 멤버는 통장 주인이 될 수 없습니다');
}

/**
 * 통장 주인을 다른 멤버에게 넘긴다 — **주인이 여행을 떠날 때** 쓴다 (0019).
 *
 * 거래 기록은 한 줄도 바뀌지 않는다. 바뀌는 것은 "누가 송금을 실행하고 알림을
 * 받는가" 뿐이다. 그게 주인과 자금을 분리한 이유다.
 */
export async function reassignPotOwner(
  tripId: string,
  nextOwnerUserId: string,
): Promise<void> {
  await db
    .update(tripPots)
    .set({ ownerUserId: nextOwnerUserId, updatedAt: new Date() })
    .where(eq(tripPots.tripId, tripId));
}

/* ────────────────────────────── 회비 모으기 ───────────────────────────── */

export interface DuesAccountView {
  source: DuesAccountSource;
  /** `member` 일 때 누구 계좌인지 */
  payeeUserId: string | null;
  bankName: string;
  /** 대상자·총무가 아니면 **비어 있다** (아래 `visibleAccount` 주석) */
  accountNo: string | null;
  holderName: string;
}

export interface DuesMemberView {
  userId: string;
  amount: number;
  status: DuesPaymentStatus;
  sentAt: Date | null;
  paidAt: Date | null;
  note: string | null;
}

export interface DuesView {
  id: string;
  title: string;
  amount: number;
  /** `YYYY-MM-DD` (KST 날짜) */
  dueDate: string | null;
  memo: string | null;
  status: DuesStatus;
  account: DuesAccountView;
  createdBy: string;
  createdAt: Date;
  members: DuesMemberView[];
  progress: DuesProgress;
  /** 내가 낼 몫 (대상이 아니면 null) */
  mine: DuesMemberView | null;
  /**
   * 지출 정산에 **몇 명분이 반영됐는가** (0017).
   *
   * `dues.applied_at` 같은 플래그를 두지 않고 매번 센다. 플래그는 생성된 기록을
   * 사람이 지우는 순간 거짓이 되고, 그러면 화면은 "반영됨" 이라고 하는데 잔액에는
   * 없는 상태가 된다. 실제 줄 수를 세면 둘이 어긋날 수 없다.
   */
  appliedCount: number;
}

/**
 * 계좌번호를 **볼 수 있는 사람에게만** 넣는다.
 *
 * 대상이 아닌 멤버에게 계좌번호를 실어 보낼 이유가 없다 — 보낼 돈이 없는 사람이다.
 * 정산 화면이 "내가 돈을 보낼 상대의 계좌만" 내려보내는 것과 같은 판단이다
 * (`settle/page.tsx`). 은행명·예금주는 남겨 둔다: 그것만으로는 송금할 수 없고,
 * 목록에서 "어디로 걷는 회비인지" 를 알아야 한다.
 */
function visibleAccount(
  row: { accountSource: string; payeeUserId: string | null; bankName: string; accountNo: string; holderName: string },
  canSee: boolean,
): DuesAccountView {
  return {
    source: row.accountSource as DuesAccountSource,
    payeeUserId: row.payeeUserId,
    bankName: row.bankName,
    accountNo: canSee ? row.accountNo : null,
    holderName: row.holderName,
  };
}

/**
 * 이 여행의 회비 목록. 살아있는 것만, 최근 것부터.
 *
 * 멤버 상태를 **한 번에 조회해서 메모리에서 묶는다** — 회비마다 쿼리를 날리면
 * N+1 이 되고, NAS Postgres 는 `max_connections=20` 이라 요청당 쿼리 수가 그대로 비용이다.
 */
export async function listDues(ctx: TripContext): Promise<DuesView[]> {
  const rows = await db
    .select()
    .from(dues)
    .where(and(eq(dues.tripId, ctx.tripId), isNull(dues.deletedAt)))
    .orderBy(desc(dues.createdAt));

  if (rows.length === 0) return [];

  const memberRows = await db
    .select()
    .from(duesMembers)
    .where(
      inArray(
        duesMembers.duesId,
        rows.map((r) => r.id),
      ),
    );

  /**
   * 반영된 줄 수를 **한 번에** 센다. 회비마다 세면 N+1 이고, NAS Postgres 는
   * `max_connections=20` 이라 요청당 쿼리 수가 그대로 비용이다 (`listDues` 주석).
   */
  const appliedRows = await db
    .select({ duesId: contributions.duesId, count: count() })
    .from(contributions)
    .where(
      and(
        inArray(
          contributions.duesId,
          rows.map((r) => r.id),
        ),
        isNull(contributions.deletedAt),
      ),
    )
    .groupBy(contributions.duesId);
  const appliedBy = new Map(appliedRows.map((r) => [r.duesId ?? '', Number(r.count)]));

  const byDues = new Map<string, DuesMemberView[]>();
  for (const m of memberRows) {
    const list = byDues.get(m.duesId) ?? [];
    list.push({
      userId: m.userId,
      amount: m.amount,
      status: m.status as DuesPaymentStatus,
      sentAt: m.sentAt,
      paidAt: m.paidAt,
      note: m.note,
    });
    byDues.set(m.duesId, list);
  }

  return rows.map((r) => {
    // 이름 순서가 아니라 **금액 큰 순 → id 순**으로 고정한다 (같은 입력이 같은 순서를 낸다)
    const members = (byDues.get(r.id) ?? []).sort(
      (a, b) => b.amount - a.amount || (a.userId < b.userId ? -1 : 1),
    );
    const mine = members.find((m) => m.userId === ctx.userId) ?? null;
    const canSee = mine !== null || ctx.role === 'owner';

    return {
      id: r.id,
      title: r.title,
      amount: r.amount,
      dueDate: r.dueDate,
      memo: r.memo,
      status: r.status as DuesStatus,
      account: visibleAccount(r, canSee),
      createdBy: r.createdBy,
      createdAt: r.createdAt,
      members,
      progress: duesProgress(members),
      mine,
      appliedCount: appliedBy.get(r.id) ?? 0,
    };
  });
}

export interface CreateDuesInput {
  title: string;
  amount: number;
  dueDate?: string | null;
  memo?: string | null;
  targetUserIds: string[];
  account:
    | { source: 'pot' }
    | { source: 'member'; userId: string }
    | { source: 'custom'; bankName: string; accountNo: string; holderName: string };
}

/**
 * 회비 모으기 생성. **총무만** 한다.
 *
 * 수령 계좌를 세 가지로 받는 이유는 요청 그대로다 — 등록된 것을 고르면 빠르고,
 * 전용 계좌가 필요하면 직접 넣는다. 어느 쪽이든 **결과는 같은 모양의 스냅샷**이다:
 * 이후 화면·토스 링크는 `source` 를 몰라도 동작한다.
 */
export async function createDues(ctx: TripContext, input: CreateDuesInput): Promise<DuesView> {
  if (ctx.role !== 'owner') throw forbidden('회비 모으기는 총무만 만들 수 있습니다');

  const title = input.title.trim();
  if (!title) throw badRequest('회비 제목을 입력해 주세요');
  if (!Number.isInteger(input.amount) || input.amount <= 0) {
    throw badRequest('회비 금액은 0보다 큰 정수여야 합니다');
  }

  const targets = [...new Set(input.targetUserIds)];
  if (targets.length === 0) throw badRequest('납부 대상자를 한 명 이상 고르세요');
  if (targets.length > DUES_MAX_TARGETS) throw badRequest('대상자가 너무 많습니다');
  await assertMembers(ctx.tripId, targets);

  if (input.dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(input.dueDate)) {
    throw badRequest('마감일 형식이 올바르지 않습니다');
  }

  const account = await resolveAccount(ctx, input.account);

  const created = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(dues)
      .values({
        tripId: ctx.tripId,
        title,
        amount: input.amount,
        dueDate: input.dueDate ?? null,
        memo: input.memo?.trim() || null,
        accountSource: account.source,
        payeeUserId: account.payeeUserId,
        bankName: account.bankName,
        accountNo: account.accountNo,
        holderName: account.holderName,
        createdBy: ctx.userId,
      })
      .returning();

    if (!row) throw new Error('회비 모으기 생성 실패');

    await tx.insert(duesMembers).values(
      targets.map((userId) => ({
        duesId: row.id,
        userId,
        // 배정 시점의 금액을 각 행에 박아 둔다 (근거는 `0016` 주석)
        amount: input.amount,
      })),
    );

    return row;
  });

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'dues.create',
    targetType: 'dues',
    targetId: created.id,
    // 계좌번호는 남기지 않는다. 출처와 인원·금액만으로 무슨 일이 있었는지 읽을 수 있다
    diff: { title, amount: input.amount, targets: targets.length, source: account.source },
  });

  const { baseCurrency } = await settlementInputs(ctx);
  /**
   * 대상자에게 알린다 — **총무 본인은 제외한다.** 자기가 만든 것을 자기에게 알리는
   * 알림은 소음이다 (`addContribution` 과 같은 규칙).
   */
  pushFireAndForget(
    targets.filter((u) => u !== ctx.userId),
    {
      title: '회비 납부 요청이 왔어요',
      body: `${title} · ${formatAmount(input.amount, baseCurrency)}원`,
      url: `/t/${ctx.tripId}/settle`,
      tag: `dues-${ctx.tripId}`,
    },
  );

  const list = await listDues(ctx);
  const view = list.find((d) => d.id === created.id);
  if (!view) throw new Error('생성한 회비를 읽지 못했습니다');
  return view;
}

/** 수령 계좌 세 경로를 **하나의 스냅샷 모양**으로 만든다 */
async function resolveAccount(
  ctx: TripContext,
  account: CreateDuesInput['account'],
): Promise<{
  source: DuesAccountSource;
  payeeUserId: string | null;
  bankName: string;
  accountNo: string;
  holderName: string;
}> {
  if (account.source === 'pot') {
    const pot = await getTripPot(ctx.tripId);
    if (!pot) throw badRequest('모임통장이 등록되지 않았습니다. 먼저 등록해 주세요.');
    return {
      source: 'pot',
      payeeUserId: null,
      bankName: pot.bankName,
      accountNo: pot.accountNo,
      holderName: pot.holderName,
    };
  }

  if (account.source === 'member') {
    await assertMembers(ctx.tripId, [account.userId]);
    const [row] = await db
      .select({ bankName: users.bankName, accountNo: users.accountNo, nickname: users.nickname })
      .from(users)
      .where(eq(users.id, account.userId))
      .limit(1);

    if (!row?.bankName || !row.accountNo) {
      throw badRequest('그 멤버는 송금받을 계좌를 등록하지 않았습니다');
    }
    /**
     * 예금주는 **여행 내 표시명**을 쓴다. 계정 닉네임이 아니라 멤버들이 그 이름으로
     * 알고 있는 이름이어야 한다 — 다만 실제 통장 예금주와 다를 수 있으므로 화면이
     * "토스에서 보이는 이름과 다르면 계좌 복사로 확인" 을 안내한다.
     */
    const names = await displayNames(ctx.tripId);
    return {
      source: 'member',
      payeeUserId: account.userId,
      bankName: row.bankName,
      accountNo: row.accountNo,
      holderName: names.get(account.userId) ?? row.nickname,
    };
  }

  const bankName = account.bankName.trim();
  const accountNo = normalizeAccountNo(account.accountNo);
  const holderName = account.holderName.trim();
  if (!isValidBankName(bankName)) throw badRequest('은행을 선택해 주세요');
  if (!isValidAccountNo(accountNo)) throw badRequest('계좌번호는 숫자 6~20자리여야 합니다');
  if (!holderName || holderName.length > 30) throw badRequest('예금주를 입력해 주세요');

  return { source: 'custom', payeeUserId: null, bankName, accountNo, holderName };
}

export interface UpdateDuesInput {
  title?: string;
  dueDate?: string | null;
  memo?: string | null;
  /** 금액·대상자는 **아무도 보내지 않았을 때만** 바꿀 수 있다 (`canEditMoney`) */
  amount?: number;
  targetUserIds?: string[];
}

/**
 * 회비 수정. **총무만** 한다.
 *
 * 제목·마감일·메모는 언제든 고칠 수 있다 — 돈의 흐름을 바꾸지 않는다.
 * 금액·대상자는 아무도 보내지 않았을 때만 고칠 수 있다: 금액을 고치면 이미 낸
 * 사람의 납부 금액과 어긋나고, 대상자를 빼면 그 사람이 낸 기록이 사라진다.
 *
 * **계좌는 수정 경로를 두지 않는다.** 바꿔야 하면 종료하고 새로 만드는 것이 맞다 —
 * 이미 보낸 사람은 옛 계좌로 보냈고, 화면만 새 계좌를 가리키면 무엇이 맞는지
 * 아무도 모른다. (지우고 다시 적게 하는 `contributions` 와 같은 판단)
 */
export async function updateDues(
  ctx: TripContext,
  id: string,
  patch: UpdateDuesInput,
): Promise<DuesView> {
  if (ctx.role !== 'owner') throw forbidden('회비는 총무만 수정할 수 있습니다');

  const row = await getAliveDues(ctx, id);
  if (row.status === 'closed') throw conflict('종료된 회비는 수정할 수 없습니다');

  const members = await loadMemberStates(id);
  const changesMoney = patch.amount !== undefined || patch.targetUserIds !== undefined;
  if (changesMoney) {
    const gate = canEditMoney(members);
    if (!gate.allowed) throw conflict(gate.reason);
  }

  const set: Record<string, unknown> = {};
  if (patch.title !== undefined) {
    const title = patch.title.trim();
    if (!title) throw badRequest('회비 제목을 입력해 주세요');
    set.title = title;
  }
  if (patch.dueDate !== undefined) {
    if (patch.dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(patch.dueDate)) {
      throw badRequest('마감일 형식이 올바르지 않습니다');
    }
    set.dueDate = patch.dueDate;
  }
  if (patch.memo !== undefined) set.memo = patch.memo?.trim() || null;
  if (patch.amount !== undefined) {
    if (!Number.isInteger(patch.amount) || patch.amount <= 0) {
      throw badRequest('회비 금액은 0보다 큰 정수여야 합니다');
    }
    set.amount = patch.amount;
  }

  let targets: string[] | null = null;
  if (patch.targetUserIds !== undefined) {
    targets = [...new Set(patch.targetUserIds)];
    if (targets.length === 0) throw badRequest('납부 대상자를 한 명 이상 고르세요');
    if (targets.length > DUES_MAX_TARGETS) throw badRequest('대상자가 너무 많습니다');
    await assertMembers(ctx.tripId, targets);
  }

  if (Object.keys(set).length === 0 && targets === null) {
    throw badRequest('바꿀 내용이 없습니다');
  }

  await db.transaction(async (tx) => {
    if (Object.keys(set).length > 0) {
      await tx.update(dues).set(set).where(eq(dues.id, id));
    }

    /**
     * 대상자를 다시 깔 때 **전부 지우고 다시 넣는다.** 아무도 보내지 않은 상태에서만
     * 여기 오므로 지워도 잃는 기록이 없다 (`canEditMoney` 가 보장한다).
     * 금액이 함께 바뀔 수 있으므로 새 금액으로 다시 배정한다.
     */
    const amount = patch.amount ?? row.amount;
    if (targets !== null) {
      await tx.delete(duesMembers).where(eq(duesMembers.duesId, id));
      await tx.insert(duesMembers).values(targets.map((userId) => ({ duesId: id, userId, amount })));
    } else if (patch.amount !== undefined) {
      // 대상자는 그대로, 금액만 전원 갱신 (아무도 안 낸 상태이므로 안전하다)
      await tx.update(duesMembers).set({ amount }).where(eq(duesMembers.duesId, id));
    }
  });

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'dues.update',
    targetType: 'dues',
    targetId: id,
    diff: { ...set, ...(targets ? { targets: targets.length } : {}) },
  });

  return requireView(ctx, id);
}

/**
 * 회비 종료. **되돌릴 수 있다** (`reopenDues`) — 실수로 종료하는 일이 흔하고,
 * 종료가 금액을 바꾸지는 않으므로 되돌려도 잃는 것이 없다.
 *
 * 종료하면 납부 상태를 아무도 바꿀 수 없다(총무도). 그래서 **미납자가 남아 있으면
 * 경고만 하고 막지는 않는다** — "안 낸 사람이 있는데 그냥 끝낸다" 는 총무의 판단이다.
 */
export async function closeDues(ctx: TripContext, id: string): Promise<DuesView> {
  if (ctx.role !== 'owner') throw forbidden('회비는 총무만 종료할 수 있습니다');
  const row = await getAliveDues(ctx, id);
  if (row.status === 'closed') throw conflict('이미 종료된 회비입니다');

  await db.update(dues).set({ status: 'closed', closedAt: new Date() }).where(eq(dues.id, id));
  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'dues.close',
    targetType: 'dues',
    targetId: id,
  });
  return requireView(ctx, id);
}

export async function reopenDues(ctx: TripContext, id: string): Promise<DuesView> {
  if (ctx.role !== 'owner') throw forbidden('회비는 총무만 다시 열 수 있습니다');
  const row = await getAliveDues(ctx, id);
  if (row.status !== 'closed') throw conflict('종료되지 않은 회비입니다');

  // 상태와 시각을 **함께** 되돌린다 — DB CHECK(`dues_closed_pair_chk`)가 한쪽만 바뀌는 것을 막는다
  await db.update(dues).set({ status: 'open', closedAt: null }).where(eq(dues.id, id));
  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'dues.reopen',
    targetType: 'dues',
    targetId: id,
  });
  return requireView(ctx, id);
}

/** 회비 삭제 (soft delete) — 되돌리기 규칙은 `./undo` 참고 */
export async function deleteDues(ctx: TripContext, id: string): Promise<void> {
  if (ctx.role !== 'owner') throw forbidden('회비는 총무만 지울 수 있습니다');
  await getAliveDues(ctx, id);

  await db.update(dues).set({ deletedAt: new Date() }).where(eq(dues.id, id));
  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'dues.delete',
    targetType: 'dues',
    targetId: id,
  });
}

export async function restoreDues(ctx: TripContext, id: string): Promise<void> {
  if (ctx.role !== 'owner') throw forbidden('회비는 총무만 되돌릴 수 있습니다');
  const [row] = await db
    .select()
    .from(dues)
    .where(and(eq(dues.id, id), eq(dues.tripId, ctx.tripId)))
    .limit(1);

  if (!row) throw notFound('회비를 찾을 수 없습니다');
  assertUndoable(row.deletedAt, '삭제된 회비');

  await db.update(dues).set({ deletedAt: null }).where(eq(dues.id, id));
  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'dues.restore',
    targetType: 'dues',
    targetId: id,
  });
}

/* ────────────────────────────── 납부 상태 ───────────────────────────── */

/**
 * 납부 상태 변경.
 *
 * **누가 무엇을 바꿀 수 있는지는 `lib/dues.ts` 의 `canTransition` 이 정한다** —
 * 화면이 버튼을 보일지 결정하는 데 같은 함수를 쓰므로, 눌렀는데 거부되는 버튼이
 * 생기지 않는다.
 *
 * 상태와 시각을 **함께** 쓴다. DB CHECK 가 짝을 강제하지만(`dues_members_*_chk`),
 * 여기서 맞춰 두지 않으면 그 제약에 걸려 500 이 된다.
 */
export async function setPaymentStatus(
  ctx: TripContext,
  duesId: string,
  userId: string,
  to: DuesPaymentStatus,
  note?: string | null,
): Promise<DuesView> {
  const duesRow = await getAliveDues(ctx, duesId);

  const [row] = await db
    .select()
    .from(duesMembers)
    .where(and(eq(duesMembers.duesId, duesId), eq(duesMembers.userId, userId)))
    .limit(1);

  if (!row) throw notFound('이 회비의 납부 대상자가 아닙니다');

  const gate = canTransition(
    row.status as DuesPaymentStatus,
    to,
    { isOwner: ctx.role === 'owner', isSelf: ctx.userId === userId },
    duesRow.status as DuesStatus,
  );
  if (!gate.allowed) {
    // 권한 문제와 상태 문제를 코드로 구분한다 — 화면이 다르게 안내할 수 있어야 한다
    const isPermission = /총무|내 납부/.test(gate.reason);
    throw isPermission ? forbidden(gate.reason) : conflict(gate.reason);
  }

  const now = new Date();
  const next =
    to === 'paid'
      ? { status: 'paid', paidAt: now, confirmedBy: ctx.userId, sentAt: row.sentAt ?? now }
      : to === 'sent'
        ? { status: 'sent', sentAt: now, paidAt: null, confirmedBy: null }
        : // 미납으로 되돌리면 두 시각을 **함께 비운다** (`dues_members_unpaid_clean_chk`)
          { status: 'unpaid', sentAt: null, paidAt: null, confirmedBy: null };

  await db
    .update(duesMembers)
    .set({ ...next, ...(note !== undefined ? { note: note?.trim() || null } : {}) })
    .where(and(eq(duesMembers.duesId, duesId), eq(duesMembers.userId, userId)));

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: `dues.${to}`,
    targetType: 'dues',
    targetId: duesId,
    diff: { user: userId, from: row.status, to, amount: row.amount },
  });

  await notifyStatusChange(ctx, duesRow, { userId, amount: row.amount }, to);

  return requireView(ctx, duesId);
}

/**
 * 상태 변경 알림. **내가 한 일은 나에게 알리지 않는다** (정산의 `markSent` 와 같은 규칙).
 *
 *  - 참여자가 보냈다고 표시 → **총무에게** "확인해 주세요" (없으면 며칠씩 멈춘다)
 *  - 총무가 확인 → **참여자에게** "확인됐어요"
 *  - 미납으로 되돌림 → 상대에게 알린다 (조용히 되돌아가면 분쟁이 된다)
 */
async function notifyStatusChange(
  ctx: TripContext,
  duesRow: { id: string; title: string; createdBy: string },
  member: { userId: string; amount: number },
  to: DuesPaymentStatus,
): Promise<void> {
  const names = await displayNames(ctx.tripId);
  const { baseCurrency } = await settlementInputs(ctx);
  const money = `${formatAmount(member.amount, baseCurrency)}원`;
  const url = `/t/${ctx.tripId}/settle`;
  const tag = `dues-${ctx.tripId}`;
  const who = names.get(member.userId) ?? '멤버';

  if (to === 'sent' && ctx.userId !== duesRow.createdBy) {
    pushFireAndForget([duesRow.createdBy], {
      title: '회비 입금 확인이 필요해요',
      body: `${who}님이 ${duesRow.title} ${money}을 보냈다고 표시했습니다`,
      url,
      tag,
    });
    return;
  }

  if (to === 'paid' && ctx.userId !== member.userId) {
    pushFireAndForget([member.userId], {
      title: '회비 납부가 확인됐어요',
      body: `${duesRow.title} ${money} 납부 완료`,
      url,
      tag,
    });
    return;
  }

  if (to === 'unpaid' && ctx.userId !== member.userId) {
    pushFireAndForget([member.userId], {
      title: '회비 납부 상태가 미납으로 바뀌었어요',
      body: `${duesRow.title} · 총무에게 확인해 주세요`,
      url,
      tag,
    });
  }
}

/* ────────────────────────────── 공통 ───────────────────────────── */

async function getAliveDues(ctx: TripContext, id: string) {
  const [row] = await db
    .select()
    .from(dues)
    .where(and(eq(dues.id, id), eq(dues.tripId, ctx.tripId)))
    .limit(1);

  if (!row || row.deletedAt) throw notFound('회비를 찾을 수 없습니다');
  return row;
}

async function loadMemberStates(duesId: string) {
  const rows = await db
    .select({
      userId: duesMembers.userId,
      amount: duesMembers.amount,
      status: duesMembers.status,
    })
    .from(duesMembers)
    .where(eq(duesMembers.duesId, duesId));
  return rows.map((r) => ({ ...r, status: r.status as DuesPaymentStatus }));
}

/* ────────────────────────── 정산 반영 (0017) ────────────────────────── */

export interface ApplyDuesResult {
  /** 이번에 새로 적은 줄 수 */
  added: number;
  /** 이미 반영돼 있어 건너뛴 줄 수 */
  skipped: number;
  /** 반영된 금액 합계 (이번에 적은 것만) */
  amount: number;
  toUser: string;
}

/**
 * 회비를 **지출 정산에 반영한다** — 확인된 납부를 `contributions` 로 일괄 기록.
 *
 * ## 이것이 하는 일은 "대신 적어 주기" 뿐이다
 *
 * 정산 엔진도 `settlements` 도 건드리지 않는다. 총무가 손으로 적던 줄
 * (멤버 → 돈을 들고 있는 쪽)을 버튼 한 번으로 적을 뿐이고, 엔진은 그것이 회비에서
 * 왔는지 모른 채 늘 하던 계산을 한다.
 *
 * ## 모임통장으로 걷었으면 **받는 쪽을 묻지 않는다** (0019)
 *
 * `0017`·`0018` 에서는 총무에게 "그 돈을 실제로 들고 있는 사람" 을 고르게 했다.
 * 통장이 장부에 없었으니 사람을 지정할 수밖에 없었고, 그 결과 **고른 사람의 개인
 * 잔액에 공금이 들어갔다** — 운영 데이터에서 한 사람이 −560,670 으로 보인 원인이다.
 *
 * 이제 통장이 장부의 참여자이므로 받는 쪽은 **통장 자신**이다. 고를 것이 없고,
 * 잘못 고를 수도 없다. 그게 "통장 주인과 통장 자금의 완전한 분리" 다.
 *
 * 멤버 개인 계좌·전용 계좌로 걷은 경우에는 여전히 사람을 지정한다 — 그 돈은 실제로
 * 그 사람 통장에 있다.
 *
 * ## 중복은 **DB 가 막는다**
 *
 * `ON CONFLICT DO NOTHING` + 부분 유니크 인덱스(`contributions_dues_member_uniq`).
 * 여기서 "이미 있는지 조회하고 없으면 넣는다" 로 막으면 동시 요청 두 개가 둘 다
 * 조회를 통과한다. 그래서 **같은 버튼을 다시 눌러도 안전하다** — 나중에 입금
 * 확인된 사람만 새로 들어간다.
 */
export async function applyDuesToSettlement(
  ctx: TripContext,
  duesId: string,
  /**
   * 걷은 돈을 들고 있는 **사람**. 모임통장으로 걷은 회비에서는 **무시된다** —
   * 받는 쪽이 통장으로 정해져 있다.
   */
  toUserId?: string | null,
): Promise<ApplyDuesResult> {
  if (ctx.role !== 'owner') throw forbidden('정산 반영은 총무만 할 수 있습니다');

  const view = await requireView(ctx, duesId);

  let recipient: string;
  if (view.account.source === 'pot') {
    const pot = await getTripPot(ctx.tripId);
    if (!pot) {
      /**
       * 통장으로 걷었는데 통장 등록이 없다 — 지울 수 없게 막았으므로(`deleteTripPot`)
       * 거래가 생긴 뒤에는 일어나지 않는다. 걷기만 하고 아직 반영하지 않은 통장을
       * 지운 경우가 유일한 경로다.
       */
      throw badRequest('모임통장이 등록되어 있지 않습니다. 먼저 등록해 주세요.');
    }
    recipient = pot.ledgerUserId;
  } else {
    if (!toUserId) throw badRequest('걷은 돈을 들고 있는 사람을 골라 주세요');
    await assertMembers(ctx.tripId, [toUserId]);
    recipient = toUserId;
  }

  const targets = duesContributionTargets(view.members, recipient);
  if (targets.length === 0) {
    throw badRequest('반영할 납부가 없습니다. 입금 확인된 사람이 있어야 합니다.');
  }

  /**
   * 메모에 회비 제목을 적는다. `이미 주고받은 돈` 목록에서 이 줄만 보고도
   * **왜 이 돈이 오갔는지** 읽을 수 있어야 한다 — `contributions.memo` 가 있는 이유다.
   */
  const memo = `회비: ${view.title}`;

  const inserted = await db
    .insert(contributions)
    .values(
      targets.map((t) => ({
        tripId: ctx.tripId,
        fromUser: t.fromUser,
        toUser: recipient,
        amount: t.amount,
        memo,
        createdBy: ctx.userId,
        duesId,
      })),
    )
    .onConflictDoNothing()
    .returning({ id: contributions.id, amount: contributions.amount });

  const amount = inserted.reduce((s, r) => s + r.amount, 0);

  await audit({
    tripId: ctx.tripId,
    actor: ctx.userId,
    action: 'dues.apply',
    targetType: 'dues',
    targetId: duesId,
    diff: { toUser: recipient, added: inserted.length, amount },
  });

  /**
   * 반영된 사람에게 알린다 — **내 잔액이 바뀌는 사건**이다. 회비를 낸 것과
   * 정산에 반영된 것은 다른 일이고, 후자가 숫자를 움직인다.
   */
  if (inserted.length > 0) {
    const names = await displayNames(ctx.tripId);
    const { baseCurrency } = await settlementInputs(ctx);
    pushFireAndForget(
      targets.map((t) => t.fromUser).filter((u) => u !== ctx.userId),
      {
        title: '회비가 정산에 반영됐어요',
        body: `${view.title} · ${names.get(recipient) ?? '총무'}에게 보낸 것으로 기록 (${formatAmount(view.amount, baseCurrency)}원)`,
        url: `/t/${ctx.tripId}/settle`,
        tag: `settle-${ctx.tripId}`,
      },
    );
  }

  return {
    added: inserted.length,
    skipped: targets.length - inserted.length,
    amount,
    toUser: recipient,
  };
}

async function requireView(ctx: TripContext, id: string): Promise<DuesView> {
  const view = (await listDues(ctx)).find((d) => d.id === id);
  if (!view) throw notFound('회비를 찾을 수 없습니다');
  return view;
}

/**
 * 이 여행의 **사람** 멤버인지 — 나간 멤버도 허용한다 (과거 회비가 남아 있다).
 *
 * 모임통장의 장부상 계정은 거부한다 (0019). 회비를 내는 것도, 걷은 돈을 들고 있는
 * 것도 사람의 일이다 — 통장이 받는 경우는 `applyDuesToSettlement` 가 통장 자신을
 * 직접 고르므로 이 검사를 지나지 않는다. DB 트리거(`trg_dues_members_person`)가
 * 마지막 방어선이지만, 거기서 걸리면 사용자는 500 을 본다.
 */
async function assertMembers(tripId: string, userIds: string[]): Promise<void> {
  const rows = await db
    .select({ userId: tripMembers.userId })
    .from(tripMembers)
    .innerJoin(users, eq(users.id, tripMembers.userId))
    .where(and(eq(tripMembers.tripId, tripId), eq(users.kind, 'person')));
  const known = new Set(rows.map((r) => r.userId));
  if (userIds.some((id) => !known.has(id))) {
    throw badRequest('이 여행의 멤버가 아닌 사람이 포함되어 있습니다');
  }
}

/** 화면이 마감 안내를 그릴 때 쓰는 "오늘" — 서버와 화면이 같은 기준을 쓰게 한다 */
export function duesToday(): string {
  return todayInSeoul();
}
