'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { Icon } from '@/components/icons';
import { useUndoableDelete } from '@/components/snackbar';
import {
  BOOKING_KIND_MAP,
  Button,
  CATEGORY_ICON,
  CATEGORY_LABEL,
  FOCUS_RING,
  formatMinor,
  INPUT_CLASS,
  Money,
} from '@/components/ui';
import { fmtDateTime } from '@/lib/dates';
import { enqueue, newRequestId } from '@/lib/offline-queue';
import { isEvenPayment, splitPaymentEvenly } from '@/lib/settlement';
import { Sheet } from '../plan/plan-board';

interface Member {
  userId: string;
  displayName: string;
  left: boolean;
}

/** 지출 상세에 함께 보여주는 예약 정보 (0022) — 금액·결제자는 지출 쪽이 이미 말한다 */
interface ExpenseBooking {
  kind: string;
  name: string;
  checkIn: string | null;
  checkOut: string | null;
  address: string | null;
  confirmNo: string | null;
  url: string | null;
  memo: string | null;
}

interface Expense {
  id: string;
  occurredAt: string;
  title: string;
  category: string;
  amount: number;
  currency: string;
  amountBase: number;
  /** 대표 결제자 — 가장 많이 낸 사람(동액이면 사전순). 목록에 이름으로 나간다. */
  payerUserId: string;
  /** 실제로 낸 사람들. 한 명이 다 냈으면 한 줄이다. */
  payers: { userId: string; paidAmount: number }[];
  /** 모임통장에서 나간 지출인가 (0018) — 결제자 이름 대신 통장을 보여준다 */
  paidFromPot: boolean;
  splitMethod: string;
  memo: string | null;
  explain: string;
  /**
   * 이 지출을 만든 **예약** (0022). 예약에서 `지출로 올리기` 한 건만 값이 있다.
   * 상세 시트에서 보여주기만 한다 — 고치는 자리는 예약 · 링크 화면이다.
   */
  booking: ExpenseBooking | null;
  shares: { userId: string; shareAmount: number }[];
}

/**
 * 결제자로 고를 수 있는 모임통장 (0019).
 *
 * **사람 id 를 들고 있지 않다.** `0018` 에서는 "장부에 누구 앞으로 적힐지" 를 화면이
 * 알아야 했고(담당자), 그래서 결제자 선택이 통장과 사람 사이에서 어정쩡했다.
 * 이제 통장은 자기 계정으로 적히므로 화면이 알아야 하는 것은 **이름 하나**뿐이다.
 */
interface PotOption {
  label: string;
}

const CATEGORIES = ['food', 'drink', 'stay', 'move', 'ticket', 'shop', 'etc'] as const;

export function ExpenseBoard({
  tripId,
  baseCurrency,
  members,
  expenses,
  canEdit,
  myUserId,
  pot,
}: {
  tripId: string;
  baseCurrency: string;
  members: Member[];
  expenses: Expense[];
  pot: PotOption | null;
  /**
   * 편집 권한이 있는가(`viewer` 가 아닌가). **입력·수정·삭제가 이 하나를 본다** —
   * 작성자가 누구인지로 다시 나누지 않는다 (`canEditExpense` 주석).
   */
  canEdit: boolean;
  myUserId: string;
}) {
  const router = useRouter();
  const deleteWithUndo = useUndoableDelete();
  const [editing, setEditing] = useState<Expense | 'new' | null>(null);
  const [detail, setDetail] = useState<Expense | null>(null);

  const nameOf = useMemo(
    () => new Map(members.map((m) => [m.userId, m.displayName])),
    [members],
  );

  const total = expenses.reduce((s, e) => s + e.amountBase, 0);
  const myShare = expenses.reduce(
    (s, e) => s + (e.shares.find((sh) => sh.userId === myUserId)?.shareAmount ?? 0),
    0,
  );

  const byDay = useMemo(() => {
    const groups = new Map<string, Expense[]>();
    for (const e of expenses) {
      const day = e.occurredAt.slice(0, 10);
      groups.set(day, [...(groups.get(day) ?? []), e]);
    }
    return [...groups.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1));
  }, [expenses]);

  /** 묻지 않고 지우고 4초간 되돌릴 기회를 준다 (`useUndoableDelete` 주석 참고) */
  async function remove(expense: Expense) {
    const ok = await deleteWithUndo({
      deleteUrl: `/api/trips/${tripId}/expenses/${expense.id}`,
      restoreUrl: `/api/trips/${tripId}/expenses/${expense.id}/restore`,
      message: `"${expense.title}" 지출을 삭제했습니다`,
    });
    // 실패하면 상세 시트를 닫지 않는다 — 지워지지 않았는데 화면이 닫히면 지워진 줄 안다
    if (ok) setDetail(null);
  }

  return (
    <>
      <header className="pb-4">
        <h1 className="text-heading font-bold tracking-tight">지출</h1>
        <p className="text-meta text-(--color-ink-soft)">
          총 <Money minor={total} currency={baseCurrency} />
          {' · 내 부담 '}
          <Money minor={myShare} currency={baseCurrency} />
        </p>
      </header>

      {expenses.length === 0 ? (
        <div className="py-12 text-center">
          <Icon name="receipt" size={36} className="text-(--color-ink-soft) opacity-60" />
          <p className="pt-2 text-body leading-relaxed text-(--color-ink-soft)">
            첫 지출을 입력해 보세요.
            <br />
            금액과 결제자만 넣으면 자동으로 N분의 1 됩니다.
          </p>
        </div>
      ) : (
        <div className="space-y-5 pb-4">
          {byDay.map(([day, list]) => (
            <section key={day}>
              <div className="flex items-baseline justify-between px-1 pb-1.5">
                <h2 className="text-caption font-semibold text-(--color-ink-soft)">
                  {day.slice(5).replace('-', '/')}
                </h2>
                <span className="text-caption text-(--color-ink-soft)">
                  <Money
                    minor={list.reduce((s, e) => s + e.amountBase, 0)}
                    currency={baseCurrency}
                  />
                </span>
              </div>
              <ul className="divide-y divide-(--color-line) overflow-hidden rounded-(--radius-card) border border-(--color-line) bg-(--color-card)">
                {list.map((e) => (
                  <li key={e.id}>
                    <button
                      type="button"
                      onClick={() => setDetail(e)}
                      // 줄 전체가 탭 영역 — 포커스 표시만 공통으로 가져온다
                      className={`flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-(--color-muted) ${FOCUS_RING}`}
                    >
                      <Icon name={CATEGORY_ICON[e.category] ?? 'dot'} size={20} className="text-(--color-ink-soft)" />
                      <div className="min-w-0 flex-1">
                        <p className="line-clamp-2 text-body leading-snug">{e.title}</p>
                        <p className="text-caption text-(--color-ink-soft)">
                          {/* 통장에서 나간 돈은 **통장 이름으로** 보여준다 (0018) */}
                          {e.paidFromPot
                            ? (pot?.label ?? '모임통장')
                            : `${nameOf.get(e.payerUserId) ?? '?'}${
                                e.payers.length > 1 ? ` 외 ${e.payers.length - 1}명` : ''
                              }`}{' '}
                          결제 · {e.shares.length}명 분담
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <Money minor={e.amountBase} currency={baseCurrency} size="list" />
                        {e.currency !== baseCurrency && (
                          <p className="text-caption text-(--color-ink-soft)">
                            {formatMinor(e.amount, e.currency)} {e.currency}
                          </p>
                        )}
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      {canEdit && (
        <Button variant="primary" size="lg" block onClick={() => setEditing('new')}>
          + 지출 입력
        </Button>
      )}

      {detail && (
        <Sheet title="지출 상세" onClose={() => setDetail(null)}>
          <div className="space-y-4">
            <div>
              <p className="text-meta text-(--color-ink-soft)">
                {CATEGORY_LABEL[detail.category]} ·{' '}
                {detail.occurredAt.slice(0, 10).replace(/-/g, '.')}
              </p>
              <p className="text-title font-semibold">{detail.title}</p>
              {/* 이 시트가 답하는 질문은 "얼마" 다 */}
              <p className="pt-1">
                <Money minor={detail.amountBase} currency={baseCurrency} size="hero" />
              </p>
              {detail.currency !== baseCurrency && (
                <p className="text-meta text-(--color-ink-soft)">
                  원화 환산 · 입력값 {formatMinor(detail.amount, detail.currency)}{' '}
                  {detail.currency}
                </p>
              )}
            </div>

            {/* 계산 근거를 항상 보여준다 — 정산 분쟁의 원인은 틀린 계산보다 '왜 이 숫자인지 모름' 이다 */}
            <p className="rounded-(--radius-control) bg-(--color-muted) px-3.5 py-2.5 text-meta text-(--color-ink-soft)">
              {detail.explain}
            </p>

            {/*
              나눠 결제였으면 **누가 얼마를 냈는지** 를 적는다. 대표 결제자 이름만 보여주면
              정산 금액을 설명할 수 없다 — "왜 이 숫자인지" 가 이 화면의 존재 이유다.
            */}
            {detail.payers.length > 1 && (
              <div>
                <p className="pb-1.5 text-caption font-semibold text-(--color-ink-soft)">
                  나눠 결제 · {detail.payers.length}명
                </p>
                <ul className="divide-y divide-(--color-line) rounded-(--radius-control) border border-(--color-line)">
                  {detail.payers.map((p) => (
                    <li
                      key={p.userId}
                      className="flex justify-between px-3.5 py-2.5 text-body"
                    >
                      <span>{nameOf.get(p.userId) ?? '?'}</span>
                      <Money minor={p.paidAmount} currency={baseCurrency} />
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div>
              <p className="pb-1.5 text-caption font-semibold text-(--color-ink-soft)">
                {detail.paidFromPot
                  ? `결제: ${pot?.label ?? '모임통장'}`
                  : detail.payers.length > 1
                    ? `분담 (대표 결제 ${nameOf.get(detail.payerUserId) ?? '?'})`
                    : `결제: ${nameOf.get(detail.payerUserId) ?? '?'}`}
              </p>
              {/*
                **통장이 낸 것으로 들어간다** (0019). `0018` 에서는 여기에
                "정산 계산에는 ○○님이 낸 것으로 들어갑니다 (통장 담당자)" 를 적어야
                했다 — 사람 한 명의 잔액에 공금이 섞이는 것을 숨기지 않으려고 쓴
                문장인데, 사용자가 그 사실을 받아들여야 했다는 점이 설계의 실패였다.
                이제 설명할 것이 없다. 통장 잔액은 정산 화면의 통장 카드에서 본다.
              */}
              {detail.paidFromPot && (
                <p className="pb-1.5 text-caption leading-relaxed text-(--color-ink-soft)">
                  통장 자금에서 나간 돈입니다. 누구의 개인 잔액에도 들어가지 않고,
                  남은 돈은 정산에서 <strong>통장 → 각자</strong> 환급으로 잡힙니다.
                </p>
              )}
              <ul className="divide-y divide-(--color-line) rounded-(--radius-control) border border-(--color-line)">
                {detail.shares.map((s) => (
                  <li key={s.userId} className="flex justify-between px-3.5 py-2.5 text-body">
                    <span>{nameOf.get(s.userId) ?? '?'}</span>
                    <Money minor={s.shareAmount} currency={baseCurrency} />
                  </li>
                ))}
              </ul>
            </div>

            {detail.memo && (
              <p className="text-body whitespace-pre-wrap text-(--color-ink-soft)">
                {detail.memo}
              </p>
            )}

            {/*
              ──────────────────── 예약에서 올린 지출 (0022) ────────────────────

              **예약에서 승격한 지출이면 그 예약 정보를 여기 보여준다.**

              전에는 이 둘이 끊어져 있었다. 숙소비를 예약에서 `지출로 올리기` 하면
              `예약번호 ABC-12345` 가 메모 한 줄로 들어가는 것이 전부였고, 체크인
              시각·주소·예약 페이지는 예약 탭에만 있었다. 그래서 "이 20만원이 무슨
              숙소였지" 를 확인하려면 탭을 옮겨 이름으로 다시 찾아야 했다.

              **입력은 건드리지 않는다** — 지출 입력은 지출 입력이고, 예약 정보를
              고치는 자리는 예약 · 링크 화면 하나다. 여기서는 **보여주기만** 한다.
            */}
            {detail.booking && (
              <div className="rounded-(--radius-control) border border-(--color-line) p-3.5">
                <p className="flex items-center gap-1.5 pb-2 text-caption font-semibold text-(--color-ink-soft)">
                  <Icon
                    name={BOOKING_KIND_MAP[detail.booking.kind]?.icon ?? 'dot'}
                    size={16}
                  />
                  {BOOKING_KIND_MAP[detail.booking.kind]?.label ?? '예약'} 예약 정보
                </p>
                <p className="text-body font-medium">{detail.booking.name}</p>

                <dl className="pt-2 text-meta">
                  {detail.booking.confirmNo && (
                    <div className="flex gap-2 py-0.5">
                      <dt className="shrink-0 text-(--color-ink-soft)">예약번호</dt>
                      {/* 현장에서 복사해 쓰는 값이다 — 선택을 막지 않는다 */}
                      <dd className="tnum min-w-0 font-medium break-all select-all">
                        {detail.booking.confirmNo}
                      </dd>
                    </div>
                  )}
                  {detail.booking.checkIn && (
                    <div className="flex gap-2 py-0.5">
                      <dt className="shrink-0 text-(--color-ink-soft)">
                        {detail.booking.kind === 'stay' ? '체크인' : '시작'}
                      </dt>
                      <dd>
                        {fmtDateTime(detail.booking.checkIn)}
                        {detail.booking.checkOut
                          ? ` → ${fmtDateTime(detail.booking.checkOut)}`
                          : ''}
                      </dd>
                    </div>
                  )}
                  {detail.booking.address && (
                    <div className="flex gap-2 py-0.5">
                      <dt className="shrink-0 text-(--color-ink-soft)">주소</dt>
                      <dd className="min-w-0 break-keep select-all">
                        {detail.booking.address}
                      </dd>
                    </div>
                  )}
                </dl>

                {detail.booking.memo && (
                  <p className="pt-1.5 text-meta whitespace-pre-wrap text-(--color-ink-soft)">
                    {detail.booking.memo}
                  </p>
                )}

                <div className="flex flex-wrap gap-1.5 pt-2.5">
                  {detail.booking.url && (
                    <a
                      href={detail.booking.url}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="rounded-(--radius-chip) bg-(--color-muted) px-2.5 py-1.5 text-caption text-(--color-brand-ink)"
                    >
                      예약 페이지
                    </a>
                  )}
                  {/*
                    고치러 가는 길을 **링크로** 둔다. 문장으로 "예약 화면에서 고치세요"
                    라고 적으면 거기까지 사용자가 직접 찾아가야 한다 — 예약 화면은
                    하단 탭에 없고 홈의 '더보기' 안에 있다 (`components/tab-bar.tsx`).
                  */}
                  <Link
                    href={`/t/${tripId}/booking`}
                    className="rounded-(--radius-chip) bg-(--color-muted) px-2.5 py-1.5 text-caption text-(--color-brand-ink)"
                  >
                    예약 · 링크에서 보기
                  </Link>
                </div>
              </div>
            )}

            {canEdit && (
              <div className="flex gap-2 pt-2">
                <Button
                  onClick={() => {
                    const target = detail;
                    setDetail(null);
                    setEditing(target);
                  }}
                  className="flex-1"
                >
                  수정
                </Button>
                {/*
                  **삭제도 `canEdit` 하나로 판단한다.** 전에는 `수정` 은 편집자 전원에게
                  보이는데 `삭제` 만 총무·작성자로 좁혀져 있었다. 그러면 남이 적은
                  지출을 치우려는 사람에게 남는 길이 **금액과 제목을 덮어쓰는 것**뿐이다 —
                  이력이 남는 삭제보다 나쁜 결말이다. 서버도 같은 규칙으로 허용한다
                  (`canEditExpense`).
                */}
                <Button variant="danger" onClick={() => remove(detail)}>
                  삭제
                </Button>
              </div>
            )}
          </div>
        </Sheet>
      )}

      {editing && (
        <ExpenseSheet
          tripId={tripId}
          baseCurrency={baseCurrency}
          members={members}
          myUserId={myUserId}
          pot={pot}
          expense={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            router.refresh();
          }}
        />
      )}
    </>
  );
}

/* ────────────────────────── 입력 시트 ────────────────────────── */

function ExpenseSheet({
  tripId,
  baseCurrency,
  members,
  myUserId,
  pot,
  expense,
  onClose,
  onSaved,
}: {
  tripId: string;
  baseCurrency: string;
  members: Member[];
  myUserId: string;
  pot: PotOption | null;
  expense: Expense | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const active = members.filter((m) => !m.left);
  const [amountText, setAmountText] = useState(
    expense ? String(expense.amount) : '',
  );
  const [title, setTitle] = useState(expense?.title ?? '');
  const [category, setCategory] = useState(expense?.category ?? 'food');
  const [selected, setSelected] = useState<string[]>(
    expense ? expense.shares.map((s) => s.userId) : active.map((m) => m.userId),
  );
  const [memo, setMemo] = useState(expense?.memo ?? '');
  /**
   * 모임통장에서 나간 지출인가 (0018).
   *
   * 켜면 아래 결제자 선택이 통째로 사라진다 — 통장에서 나간 돈을 여러 사람이 나눠
   * 낸 것으로 적을 수는 없고, 서버도 결제자 입력을 무시하고 담당자 전액으로 덮어쓴다.
   */
  const [fromPot, setFromPot] = useState(expense?.paidFromPot ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [queued, setQueued] = useState<string | null>(null);

  /**
   * 결제 입력 방식 — **두 가지만** 둔다.
   *
   * - `names` **이름 선택**: 같이 낸 사람을 고르면 총액을 똑같이 나눈다. 한 명만
   *   고르면 그 사람이 전액 — 지금까지의 "한 명이 결제" 와 같은 동작이고 누르는
   *   횟수도 같다. 흔한 경우가 느려지지 않는다.
   * - `amounts` **금액 입력**: 누가 얼마 냈는지 적는다. 금액이 실제로 다를 때만 필요하다.
   *
   * 전에는 "한 명이 결제 / 나눠 결제" 였는데, 여럿이 낸 경우에 **항상 금액을
   * 적어야 했다.** 실제로 흔한 것은 "이 둘이 같이 냈어" 이고 그때 금액 칸을 채우게
   * 하면 사용자가 **나눗셈을 대신** 하게 된다 (사용자 지적).
   */
  /**
   * **통장 결제였던 지출의 "저장된 결제자" 는 사람이 아니다** (0019).
   *
   * 그대로 초기값에 넣으면 아래 결제자 칩이 아무것도 선택되지 않은 채로 보이고,
   * 사용자가 통장 결제를 해제하는 순간 **통장 id 가 결제자로 전송된다** — 서버가
   * "이 여행의 멤버가 아닌 사람" 으로 거부하고, 사용자는 이유를 알 수 없다.
   * 통장 결제였으면 결제자 입력은 **비어 있는 상태로 시작한다**(기본값 = 나).
   */
  const savedPayers = expense?.paidFromPot ? [] : (expense?.payers ?? []);

  const [payMode, setPayMode] = useState<'names' | 'amounts'>(() => {
    const payers = savedPayers;
    if (payers.length === 0) return 'names';
    /**
     * 저장된 금액만 보고 방식을 되살린다 — **DB 에 방식을 저장하지 않는다.**
     * 컬럼을 두면 금액과 어긋날 수 있는 값이 하나 더 생기고, 어긋났을 때 어느 쪽이
     * 참인지 정할 근거가 없다. 판정이 틀려도 손해가 없다(`isEvenPayment` 주석).
     */
    return isEvenPayment(payers, expense!.amount) ? 'names' : 'amounts';
  });

  /** 이름 선택 방식에서 고른 결제자. 한 명이 기본이고 그게 대부분이다. */
  const [payerIds, setPayerIds] = useState<string[]>(() => {
    if (savedPayers.length > 0) return savedPayers.map((p) => p.userId);
    // 통장 결제였으면 `savedPayers` 가 비어 있다 → 나로 시작한다 (위 주석)
    return [expense && !expense.paidFromPot ? expense.payerUserId : myUserId];
  });

  /** 사람별 낸 금액. 문자열로 들고 있다 — 지우는 중의 빈 칸을 0 으로 바꾸면 커서가 튄다. */
  const [paidText, setPaidText] = useState<Record<string, string>>(() =>
    Object.fromEntries(savedPayers.map((p) => [p.userId, String(p.paidAmount)])),
  );

  const amount = Number(amountText.replace(/[^\d]/g, '')) || 0;
  const perPerson = selected.length > 0 ? Math.floor(amount / selected.length) : 0;
  const remainder = selected.length > 0 ? amount - perPerson * selected.length : 0;

  /** 금액 입력 방식에서 실제로 금액이 들어간 사람만 결제자다 */
  const typedPayers = Object.entries(paidText)
    .map(([userId, text]) => ({ userId, paidAmount: Number(text.replace(/[^\d]/g, '')) || 0 }))
    .filter((p) => p.paidAmount > 0);
  const paidSum = typedPayers.reduce((s, p) => s + p.paidAmount, 0);
  /** 총액과의 차이 — 양수면 덜 넣은 것, 음수면 더 넣은 것 */
  const paidGap = amount - paidSum;

  /**
   * 이름 선택 방식의 결제 금액. **총액이 인원보다 작으면 나눌 수 없다**
   * (0원 결제자가 생기고 서버가 거부한다) — 그때는 `null` 로 두고 저장을 막는다.
   */
  const evenPayers = (() => {
    if (payMode !== 'names' || amount <= 0 || payerIds.length === 0) return null;
    try {
      return splitPaymentEvenly(amount, payerIds);
    } catch {
      return null;
    }
  })();

  /** 모임통장 결제는 결제자 입력 자체를 쓰지 않는다 — 담당자 전액으로 서버가 정한다 */
  const payersValid =
    fromPot ||
    (payMode === 'names'
      ? payerIds.length > 0 && (amount <= 0 || evenPayers !== null)
      : typedPayers.length > 0 && paidGap === 0);

  const toggle = (userId: string) =>
    setSelected((s) => (s.includes(userId) ? s.filter((x) => x !== userId) : [...s, userId]));

  /**
   * 결제자 토글. **마지막 한 명은 끌 수 없다** — 결제자가 0명인 지출은 저장할 수
   * 없는데, 화면에서 그 상태를 만들게 하면 저장 버튼이 꺼진 이유를 찾아야 한다.
   */
  const togglePayer = (userId: string) =>
    setPayerIds((ids) =>
      ids.includes(userId)
        ? ids.length > 1
          ? ids.filter((x) => x !== userId)
          : ids
        : [...ids, userId],
    );

  const setPaid = (userId: string, text: string) =>
    setPaidText((p) => ({ ...p, [userId]: text.replace(/[^\d]/g, '').slice(0, 12) }));

  /**
   * 방식을 바꿀 때 **입력한 것을 버리지 않는다.** 버리면 잘못 눌렀을 때 처음부터
   * 다시 적어야 하고, 그래서 토글을 누르는 것 자체가 위험해진다.
   */
  const switchMode = (next: 'names' | 'amounts') => {
    if (next === payMode) return;
    if (next === 'amounts') {
      // 이름 선택 → 금액: 균등 분배값을 채워 둔다. 한 명만 고쳐 쓰면 되게.
      const seed = evenPayers ?? payerIds.map((userId) => ({ userId, paidAmount: 0 }));
      setPaidText(
        Object.fromEntries(seed.map((p) => [p.userId, p.paidAmount > 0 ? String(p.paidAmount) : ''])),
      );
    } else {
      // 금액 → 이름 선택: 금액이 들어간 사람을 고른 것으로 본다
      const ids = typedPayers.map((p) => p.userId);
      setPayerIds(ids.length > 0 ? ids : [myUserId]);
    }
    setPayMode(next);
  };

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);

    const isNew = expense === null;
    const requestId = newRequestId();

    /** 두 방식의 결과를 **하나의 모양**으로 모은다 — 아래 본문이 방식을 몰라도 되게 */
    const resolved = payMode === 'names' ? (evenPayers ?? []) : typedPayers;
    /**
     * 모임통장 결제면 결제자를 **아예 보내지 않는다** (0019). 서버가 통장의 장부상
     * 계정으로 정한다 — 스키마도 그 경우 `payerUserId` 를 요구하지 않는다.
     * (`0018` 에서는 필수라서 뜻 없는 자리채우기로 내 id 를 보냈다)
     */
    const payerPayload = fromPot
      ? { paidFromPot: true }
      : resolved.length > 1
        ? { payerUserId: resolved[0]!.userId, payers: resolved, paidFromPot: false }
        : { payerUserId: resolved[0]?.userId ?? myUserId, paidFromPot: false };

    const body = {
      title: title.trim(),
      amount,
      category,
      /**
       * 결제자가 **둘 이상이면** `payers` 를 보낸다. `payerUserId` 도 함께 보내지만
       * 서버가 대표 결제자를 **다시 계산**한다(가장 많이 낸 사람) — 둘이 어긋나도
       * 저장 결과는 하나로 정해진다. 한 명이면 `payers` 를 아예 넣지 않는다:
       * 서버가 "한 명이 전액" 으로 접는다(행이 하나 덜 생긴다).
       *
       * 이름 선택 방식의 금액 계산은 **클라이언트가 하고 서버가 검증한다**
       * (`resolvePayers` 가 합계 == 총액을 본다). 클라이언트가 틀린 수를 보내면
       * 저장이 거부되므로, 계산이 어긋나도 **금액이 깨지지는 않는다.**
       */
      ...payerPayload,
      splitMethod: 'equal' as const,
      participants: selected.map((userId) => ({ userId })),
      memo: memo.trim() || null,
      // 새 지출만 큐에 담는다 (수정은 서버 상태에 의존해서 나중에 재생하면 위험하다)
      ...(isNew ? { clientRequestId: requestId } : {}),
    };

    /** 오프라인이면 큐에 넣고 성공으로 처리한다 — 입력한 사람이 다시 적게 만들면 안 된다 */
    const queueIt = async (reason: string) => {
      await enqueue({
        id: requestId,
        tripId,
        payload: body,
        label: body.title,
        amount,
      });
      window.dispatchEvent(new Event('triphub:queued'));
      setQueued(reason);
      setTimeout(onSaved, 900);
    };

    try {
      if (isNew && typeof navigator !== 'undefined' && navigator.onLine === false) {
        await queueIt('오프라인 — 연결되면 자동으로 전송됩니다');
        return;
      }

      const res = await fetch(
        expense
          ? `/api/trips/${tripId}/expenses/${expense.id}`
          : `/api/trips/${tripId}/expenses`,
        {
          method: expense ? 'PATCH' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
      );
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        // 5xx 는 잠깐의 서버 문제일 수 있으니 새 지출은 큐로 보낸다
        if (isNew && res.status >= 500) {
          await queueIt('서버 응답이 없어 대기열에 넣었습니다');
          return;
        }
        setError(data.error ?? '저장하지 못했습니다');
        return;
      }
      onSaved();
    } catch {
      if (isNew) {
        await queueIt('연결이 끊겨 대기열에 넣었습니다');
        return;
      }
      setError('네트워크 상태를 확인해 주세요');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet title={expense ? '지출 수정' : '지출 입력'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div>
          <input
            value={amountText}
            onChange={(e) => setAmountText(e.target.value.replace(/[^\d]/g, ''))}
            inputMode="numeric"
            placeholder="0"
            required
            autoFocus
            className="w-full rounded-(--radius-control) border border-(--color-control-line) bg-(--color-card) px-3.5 py-4 text-right text-amount font-bold tnum outline-none focus:border-(--color-brand)"
          />
          <p className="pt-1 text-right text-caption text-(--color-ink-soft)">
            {baseCurrency} · {formatMinor(amount, baseCurrency)}
          </p>
        </div>

        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="무엇에 쓴 돈인가요?"
          maxLength={120}
          required
          className={inputClass}
        />

        <div className="flex flex-wrap gap-1.5">
          {CATEGORIES.map((c) => (
            <Button
              key={c}
              variant="tonal"
              size="sm"
              selected={category === c}
              onClick={() => setCategory(c)}
              className="text-meta"
            >
              <Icon name={CATEGORY_ICON[c] ?? 'dot'} size={16} /> {CATEGORY_LABEL[c]}
            </Button>
          ))}
        </div>

        <div>
          {/*
            ── 모임통장 결제 (0018) ──

            통장이 등록돼 있고 담당자가 정해진 여행에서만 보인다. 켜면 아래 결제자
            선택이 통째로 사라진다 — 통장에서 나간 돈을 여러 사람이 나눠 낸 것으로
            적을 수는 없다.
          */}
          {pot && (
            <div className="pb-2.5">
              <Button
                variant={fromPot ? 'primary' : 'tonal'}
                size="sm"
                selected={fromPot}
                onClick={() => setFromPot((v) => !v)}
                className="text-meta"
              >
                <Icon name="bank" size={16} /> {pot.label}에서 결제
              </Button>
              {fromPot && (
                /*
                  **무엇이 기록되는지 숨기지 않는다** — 다만 이제 설명이 짧다 (0019).
                  통장이 자기 계정으로 낸 것으로 적히므로, 사람 이름이 끼지 않는다.
                  `0018` 에서는 여기에 "담당자 ○○님이 낸 것으로 기록됩니다" 를 적어야
                  했고 사용자는 왜 그 사람인지 받아들여야 했다.
                */
                <p className="px-1 pt-1.5 text-caption leading-relaxed text-(--color-ink-soft)">
                  <strong>{pot.label}</strong> 자금에서 나간 것으로 기록됩니다. 누구의 개인
                  잔액에도 들어가지 않습니다.
                </p>
              )}
            </div>
          )}

          <div className={`flex items-baseline justify-between pb-1.5 ${fromPot ? 'hidden' : ''}`}>
            <p className="text-caption font-medium text-(--color-ink-soft)">
              결제한 사람
              {payMode === 'names' && payerIds.length > 1 && ` ${payerIds.length}명`}
            </p>
            {/*
              **방식 두 개를 나란히 보여준다.** 전에는 토글 하나였고 라벨이 "지금
              무엇이 아닌지" 를 가리켜서(켜져 있을 때 "한 명이 결제" 라고 쓰였다)
              어느 상태인지 읽기 어려웠다. 지금은 선택된 쪽이 눌린 채로 보인다.
            */}
            <div role="group" aria-label="결제 입력 방식" className="flex gap-1">
              <Button
                variant="tonal"
                size="sm"
                selected={payMode === 'names'}
                onClick={() => switchMode('names')}
                className="text-caption"
              >
                이름 선택
              </Button>
              <Button
                variant="tonal"
                size="sm"
                selected={payMode === 'amounts'}
                onClick={() => switchMode('amounts')}
                className="text-caption"
              >
                금액 입력
              </Button>
            </div>
          </div>

          {fromPot ? null : payMode === 'names' ? (
            <>
              <div className="flex flex-wrap gap-1.5">
                {active.map((m) => (
                  <Button
                    key={m.userId}
                    // 결제자는 **낸 사람**이다 — 나눠 낼 사람(아래)과 구분되게 꽉 찬 색을 쓴다
                    variant={payerIds.includes(m.userId) ? 'primary' : 'tonal'}
                    size="sm"
                    selected={payerIds.includes(m.userId)}
                    onClick={() => togglePayer(m.userId)}
                    className="text-meta"
                  >
                    {m.displayName}
                    {m.userId === myUserId ? ' (나)' : ''}
                  </Button>
                ))}
              </div>

              {/*
                여러 명이면 **1인당 얼마로 계산됐는지 바로 적는다.** 이름만 골랐을 때
                금액이 어떻게 들어가는지 보이지 않으면, 사용자는 "똑같이 나눠진 게
                맞나" 를 저장 후에 확인하러 가야 한다.
              */}
              {payerIds.length > 1 && amount > 0 && evenPayers && (
                <p className="px-1 pt-2 text-caption tnum text-(--color-ink-soft)">
                  {payerIds.length}명이 똑같이 나눠 결제 ·{' '}
                  {formatMinor(Math.floor(amount / payerIds.length), baseCurrency)}씩
                  {/*
                    나누어 떨어지지 않으면 **누군가는 1원을 더 낸 것으로 기록된다.**
                    합계가 총액과 정확히 같아야 하므로(DB 트리거) 피할 수 없다 —
                    숨기지 않고 몇 명이 1원씩 더 내는지 적는다. 이름까지 적지 않는
                    이유는, 그 1원을 누가 냈는지가 사용자에게 의미가 없고 줄만 길어져서다.
                  */}
                  {amount % payerIds.length > 0 &&
                    ` · ${amount % payerIds.length}명은 1${
                      baseCurrency === 'KRW' ? '원' : ''
                    } 더 낸 것으로 기록`}
                </p>
              )}
              {payerIds.length > 1 && amount > 0 && !evenPayers && (
                <p className="px-1 pt-2 text-caption text-(--color-minus)">
                  총액이 {payerIds.length}명으로 나눌 수 없을 만큼 작습니다. 금액 입력으로
                  바꾸거나 인원을 줄여 주세요.
                </p>
              )}
              {/* 금액이 다를 때 어디로 가야 하는지 알려준다 — 안 적으면 방식을 못 찾는다 */}
              {payerIds.length > 1 && (
                <p className="px-1 pt-1 text-caption text-(--color-ink-soft)">
                  낸 금액이 서로 다르면 <strong>금액 입력</strong>으로 바꿔 주세요.
                </p>
              )}
            </>
          ) : (
            <div className="space-y-1.5">
              {active.map((m) => (
                <label key={m.userId} className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-body">
                    {m.displayName}
                    {m.userId === myUserId ? ' (나)' : ''}
                  </span>
                  <input
                    value={paidText[m.userId] ?? ''}
                    onChange={(e) => setPaid(m.userId, e.target.value)}
                    inputMode="numeric"
                    placeholder="0"
                    aria-label={`${m.displayName} 낸 금액`}
                    className="w-28 rounded-(--radius-control) border border-(--color-control-line) bg-(--color-card) px-3 py-2 text-right text-input tnum outline-none focus:border-(--color-brand)"
                  />
                </label>
              ))}

              {/*
                합계를 **항상** 보여준다. 차이가 남은 채로 저장을 누르면 서버와 DB 트리거가
                둘 다 거부하는데, 그 순간에야 알게 되면 어디가 틀렸는지 찾아야 한다.
              */}
              <p
                className={`px-1 pt-1 text-caption tnum ${
                  paidGap === 0 ? 'text-(--color-ink-soft)' : 'text-(--color-minus)'
                }`}
              >
                합계 {formatMinor(paidSum, baseCurrency)} / 총액{' '}
                {formatMinor(amount, baseCurrency)}
                {paidGap > 0 && ` · ${formatMinor(paidGap, baseCurrency)} 모자랍니다`}
                {paidGap < 0 && ` · ${formatMinor(-paidGap, baseCurrency)} 넘습니다`}
              </p>
            </div>
          )}
        </div>

        <div>
          <div className="flex items-baseline justify-between pb-1.5">
            <p className="text-caption font-medium text-(--color-ink-soft)">
              나눠 낼 사람 {selected.length}명
            </p>
            <Button
              variant="link"
              size="sm"
              onClick={() =>
                setSelected(selected.length === active.length ? [] : active.map((m) => m.userId))
              }
              className="px-1.5 py-0.5 text-caption"
            >
              {selected.length === active.length ? '전체 해제' : '전체 선택'}
            </Button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {active.map((m) => (
              <Button
                key={m.userId}
                variant="tonal"
                size="sm"
                selected={selected.includes(m.userId)}
                onClick={() => toggle(m.userId)}
                // 제외된 사람은 취소선으로도 표시한다 — 색만으로는 "빠졌다" 가 약하다
                className={`text-meta ${selected.includes(m.userId) ? '' : 'line-through'}`}
              >
                {m.displayName}
              </Button>
            ))}
          </div>
        </div>

        {/* 왜 이 숫자인지 입력 중에도 보여준다 */}
        {amount > 0 && selected.length > 0 && (
          <p className="rounded-(--radius-control) bg-(--color-muted) px-3.5 py-2.5 text-meta">
            {selected.length}명 ÷ {formatMinor(amount, baseCurrency)} ={' '}
            <span className="font-semibold">{formatMinor(perPerson, baseCurrency)}</span>씩
            {remainder > 0 && ` · 잔여 ${remainder}은 결제자 우선 부담`}
          </p>
        )}

        <textarea
          value={memo}
          onChange={(e) => setMemo(e.target.value)}
          placeholder="메모 (선택)"
          rows={2}
          className={inputClass}
        />

        {error && <p className="text-body text-(--color-minus)">{error}</p>}
        {queued && (
          <p className="rounded-(--radius-control) bg-(--color-brand-soft) px-3.5 py-2.5 text-meta">
            대기열에 저장했습니다 · {queued}
          </p>
        )}

        <Button
          type="submit"
          variant="primary"
          size="lg"
          block
          state={busy ? 'loading' : error ? 'error' : 'idle'}
          loadingLabel="저장 중…"
          disabled={
            amount <= 0 || title.trim().length === 0 || selected.length === 0 || !payersValid
          }
        >
          저장
        </Button>
      </form>
    </Sheet>
  );
}

const inputClass = INPUT_CLASS;
