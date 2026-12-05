'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { useUndoableDelete } from '@/components/snackbar';
import {
  Button,
  CATEGORY_ICON,
  CATEGORY_LABEL,
  FOCUS_RING,
  formatMinor,
  INPUT_CLASS,
  Money,
} from '@/components/ui';
import { enqueue, newRequestId } from '@/lib/offline-queue';
import { Sheet } from '../plan/plan-board';

interface Member {
  userId: string;
  displayName: string;
  left: boolean;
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
  splitMethod: string;
  memo: string | null;
  createdBy: string;
  explain: string;
  shares: { userId: string; shareAmount: number }[];
}

const CATEGORIES = ['food', 'drink', 'stay', 'move', 'ticket', 'shop', 'etc'] as const;

export function ExpenseBoard({
  tripId,
  baseCurrency,
  members,
  expenses,
  canEdit,
  isOwner,
  myUserId,
}: {
  tripId: string;
  baseCurrency: string;
  members: Member[];
  expenses: Expense[];
  canEdit: boolean;
  isOwner: boolean;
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
        <h1 className="text-xl font-bold tracking-tight">지출</h1>
        <p className="text-[13px] text-(--color-ink-soft)">
          총 <Money minor={total} currency={baseCurrency} />
          {' · 내 부담 '}
          <Money minor={myShare} currency={baseCurrency} />
        </p>
      </header>

      {expenses.length === 0 ? (
        <div className="py-12 text-center">
          <p className="text-3xl">🧾</p>
          <p className="pt-2 text-[14px] leading-relaxed text-(--color-ink-soft)">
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
                <h2 className="text-[12px] font-semibold text-(--color-ink-soft)">
                  {day.slice(5).replace('-', '/')}
                </h2>
                <span className="text-[12px] text-(--color-ink-soft)">
                  <Money
                    minor={list.reduce((s, e) => s + e.amountBase, 0)}
                    currency={baseCurrency}
                  />
                </span>
              </div>
              <ul className="divide-y divide-(--color-line) overflow-hidden rounded-2xl border border-(--color-line) bg-(--color-card)">
                {list.map((e) => (
                  <li key={e.id}>
                    <button
                      type="button"
                      onClick={() => setDetail(e)}
                      // 줄 전체가 탭 영역 — 포커스 표시만 공통으로 가져온다
                      className={`flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-(--color-muted) ${FOCUS_RING}`}
                    >
                      <span className="text-lg">{CATEGORY_ICON[e.category] ?? '•'}</span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[15px]">{e.title}</p>
                        <p className="text-[12px] text-(--color-ink-soft)">
                          {nameOf.get(e.payerUserId) ?? '?'}
                          {e.payers.length > 1 ? ` 외 ${e.payers.length - 1}명` : ''} 결제 ·{' '}
                          {e.shares.length}명 분담
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <Money
                          minor={e.amountBase}
                          currency={baseCurrency}
                          className="text-[15px] font-semibold"
                        />
                        {e.currency !== baseCurrency && (
                          <p className="text-[11px] text-(--color-ink-soft)">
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
              <p className="text-[13px] text-(--color-ink-soft)">
                {CATEGORY_LABEL[detail.category]} ·{' '}
                {detail.occurredAt.slice(0, 10).replace(/-/g, '.')}
              </p>
              <p className="text-lg font-semibold">{detail.title}</p>
              <p className="pt-1 text-2xl font-bold">
                <Money minor={detail.amountBase} currency={baseCurrency} />
              </p>
              {detail.currency !== baseCurrency && (
                <p className="text-[13px] text-(--color-ink-soft)">
                  원화 환산 · 입력값 {formatMinor(detail.amount, detail.currency)}{' '}
                  {detail.currency}
                </p>
              )}
            </div>

            {/* 계산 근거를 항상 보여준다 — 정산 분쟁의 원인은 틀린 계산보다 '왜 이 숫자인지 모름' 이다 */}
            <p className="rounded-xl bg-(--color-muted) px-3.5 py-2.5 text-[13px] text-(--color-ink-soft)">
              {detail.explain}
            </p>

            {/*
              나눠 결제였으면 **누가 얼마를 냈는지** 를 적는다. 대표 결제자 이름만 보여주면
              정산 금액을 설명할 수 없다 — "왜 이 숫자인지" 가 이 화면의 존재 이유다.
            */}
            {detail.payers.length > 1 && (
              <div>
                <p className="pb-1.5 text-[12px] font-semibold text-(--color-ink-soft)">
                  나눠 결제 · {detail.payers.length}명
                </p>
                <ul className="divide-y divide-(--color-line) rounded-(--radius-control) border border-(--color-line)">
                  {detail.payers.map((p) => (
                    <li
                      key={p.userId}
                      className="flex justify-between px-3.5 py-2.5 text-[14px]"
                    >
                      <span>{nameOf.get(p.userId) ?? '?'}</span>
                      <Money minor={p.paidAmount} currency={baseCurrency} />
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div>
              <p className="pb-1.5 text-[12px] font-semibold text-(--color-ink-soft)">
                {detail.payers.length > 1
                  ? `분담 (대표 결제 ${nameOf.get(detail.payerUserId) ?? '?'})`
                  : `결제: ${nameOf.get(detail.payerUserId) ?? '?'}`}
              </p>
              <ul className="divide-y divide-(--color-line) rounded-xl border border-(--color-line)">
                {detail.shares.map((s) => (
                  <li key={s.userId} className="flex justify-between px-3.5 py-2.5 text-[14px]">
                    <span>{nameOf.get(s.userId) ?? '?'}</span>
                    <Money minor={s.shareAmount} currency={baseCurrency} />
                  </li>
                ))}
              </ul>
            </div>

            {detail.memo && (
              <p className="text-[14px] whitespace-pre-wrap text-(--color-ink-soft)">
                {detail.memo}
              </p>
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
                {(isOwner || detail.createdBy === myUserId) && (
                  <Button variant="danger" onClick={() => remove(detail)}>
                    삭제
                  </Button>
                )}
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
  expense,
  onClose,
  onSaved,
}: {
  tripId: string;
  baseCurrency: string;
  members: Member[];
  myUserId: string;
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
  const [payer, setPayer] = useState(expense?.payerUserId ?? myUserId);
  const [selected, setSelected] = useState<string[]>(
    expense ? expense.shares.map((s) => s.userId) : active.map((m) => m.userId),
  );
  const [memo, setMemo] = useState(expense?.memo ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [queued, setQueued] = useState<string | null>(null);

  /**
   * 나눠 결제 — **기본은 꺼져 있다.** 결제자 한 명인 지출이 압도적으로 많고, 금액 칸이
   * 사람마다 깔리면 흔한 경우가 느려진다. 기존 지출이 이미 나눠 결제였으면 켠 상태로 연다.
   */
  const [splitPay, setSplitPay] = useState((expense?.payers.length ?? 1) > 1);
  /** 사람별 낸 금액. 문자열로 들고 있다 — 지우는 중의 빈 칸을 0 으로 바꾸면 커서가 튄다. */
  const [paidText, setPaidText] = useState<Record<string, string>>(() =>
    Object.fromEntries((expense?.payers ?? []).map((p) => [p.userId, String(p.paidAmount)])),
  );

  const amount = Number(amountText.replace(/[^\d]/g, '')) || 0;
  const perPerson = selected.length > 0 ? Math.floor(amount / selected.length) : 0;
  const remainder = selected.length > 0 ? amount - perPerson * selected.length : 0;

  /** 나눠 결제에서 실제로 금액이 들어간 사람만 결제자다 */
  const payerEntries = Object.entries(paidText)
    .map(([userId, text]) => ({ userId, paidAmount: Number(text.replace(/[^\d]/g, '')) || 0 }))
    .filter((p) => p.paidAmount > 0);
  const paidSum = payerEntries.reduce((s, p) => s + p.paidAmount, 0);
  /** 총액과의 차이 — 양수면 덜 넣은 것, 음수면 더 넣은 것 */
  const paidGap = amount - paidSum;
  const payersValid = splitPay ? payerEntries.length > 0 && paidGap === 0 : true;

  const toggle = (userId: string) =>
    setSelected((s) => (s.includes(userId) ? s.filter((x) => x !== userId) : [...s, userId]));

  const setPaid = (userId: string, text: string) =>
    setPaidText((p) => ({ ...p, [userId]: text.replace(/[^\d]/g, '').slice(0, 12) }));

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);

    const isNew = expense === null;
    const requestId = newRequestId();
    const body = {
      title: title.trim(),
      amount,
      category,
      /**
       * 나눠 결제면 `payers` 를 보낸다. `payerUserId` 도 함께 보내지만 서버가 대표 결제자를
       * **다시 계산**한다(가장 많이 낸 사람) — 둘이 어긋나도 저장 결과는 하나로 정해진다.
       * 단일 결제면 `payers` 를 아예 넣지 않는다: 서버가 "한 명이 전액" 으로 접는다.
       */
      payerUserId: splitPay ? (payerEntries[0]?.userId ?? payer) : payer,
      ...(splitPay ? { payers: payerEntries } : {}),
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
            className="w-full rounded-(--radius-control) border border-(--color-line) bg-(--color-card) px-3.5 py-4 text-right text-2xl font-bold tnum outline-none focus:border-(--color-brand)"
          />
          <p className="pt-1 text-right text-[12px] text-(--color-ink-soft)">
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
              className="text-[13px]"
            >
              {CATEGORY_ICON[c]} {CATEGORY_LABEL[c]}
            </Button>
          ))}
        </div>

        <div>
          <div className="flex items-baseline justify-between pb-1.5">
            <p className="text-[12px] font-medium text-(--color-ink-soft)">결제한 사람</p>
            <Button
              variant="link"
              size="sm"
              onClick={() => {
                setSplitPay((on) => {
                  // 켤 때 현재 결제자에게 전액을 미리 넣어둔다 — 빈 칸부터 시작하면
                  // 총액을 손으로 다시 적어야 한다
                  if (!on && amount > 0) setPaidText({ [payer]: String(amount) });
                  return !on;
                });
              }}
              className="px-1.5 py-0.5 text-[12px]"
              aria-pressed={splitPay}
            >
              {splitPay ? '한 명이 결제' : '나눠 결제'}
            </Button>
          </div>

          {!splitPay ? (
            <div className="flex flex-wrap gap-1.5">
              {active.map((m) => (
                <Button
                  key={m.userId}
                  // 결제자는 **하나만** 고르는 자리다 — 나눠 낼 사람(여러 명)과 구분되게
                  // 선택 시 꽉 찬 브랜드색(primary)으로 둔다
                  variant={payer === m.userId ? 'primary' : 'tonal'}
                  size="sm"
                  selected={payer === m.userId}
                  onClick={() => setPayer(m.userId)}
                  className="text-[13px]"
                >
                  {m.displayName}
                  {m.userId === myUserId ? ' (나)' : ''}
                </Button>
              ))}
            </div>
          ) : (
            <div className="space-y-1.5">
              {active.map((m) => (
                <label key={m.userId} className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-[14px]">
                    {m.displayName}
                    {m.userId === myUserId ? ' (나)' : ''}
                  </span>
                  <input
                    value={paidText[m.userId] ?? ''}
                    onChange={(e) => setPaid(m.userId, e.target.value)}
                    inputMode="numeric"
                    placeholder="0"
                    aria-label={`${m.displayName} 낸 금액`}
                    className="w-28 rounded-(--radius-control) border border-(--color-line) bg-(--color-card) px-3 py-2 text-right text-[14px] tnum outline-none focus:border-(--color-brand)"
                  />
                </label>
              ))}

              {/*
                합계를 **항상** 보여준다. 차이가 남은 채로 저장을 누르면 서버와 DB 트리거가
                둘 다 거부하는데, 그 순간에야 알게 되면 어디가 틀렸는지 찾아야 한다.
              */}
              <p
                className={`px-1 pt-1 text-[12px] tnum ${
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
            <p className="text-[12px] font-medium text-(--color-ink-soft)">
              나눠 낼 사람 {selected.length}명
            </p>
            <Button
              variant="link"
              size="sm"
              onClick={() =>
                setSelected(selected.length === active.length ? [] : active.map((m) => m.userId))
              }
              className="px-1.5 py-0.5 text-[12px]"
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
                className={`text-[13px] ${selected.includes(m.userId) ? '' : 'line-through'}`}
              >
                {m.displayName}
              </Button>
            ))}
          </div>
        </div>

        {/* 왜 이 숫자인지 입력 중에도 보여준다 */}
        {amount > 0 && selected.length > 0 && (
          <p className="rounded-xl bg-(--color-muted) px-3.5 py-2.5 text-[13px]">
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

        {error && <p className="text-[14px] text-(--color-minus)">{error}</p>}
        {queued && (
          <p className="rounded-xl bg-(--color-brand-soft) px-3.5 py-2.5 text-[13px]">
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
