'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { useUndoableDelete } from '@/components/snackbar';
import { Button, Card, INPUT_CLASS, Money, SectionTitle } from '@/components/ui';
import { formatAmount } from '@/lib/money';
import { copy } from '@/lib/share';
import { accountLabel, isTossSupported, type PayoutAccount, tossSendUrl } from '@/lib/toss';
import { ShareButton } from '../share-button';

interface Member {
  userId: string;
  displayName: string;
  left: boolean;
}

interface Summary {
  total: number;
  average: number;
  settled: boolean;
  addedAfterFinalize: number;
  balances: {
    userId: string;
    paid: number;
    owed: number;
    /** 이미 보낸 돈 (회비 선입금 등) — 결제액과 섞지 않는다 */
    sent: number;
    received: number;
    net: number;
  }[];
  transfers: { from: string; to: string; amount: number }[];
  snapshot: {
    id: string;
    fromUser: string;
    toUser: string;
    amount: number;
    status: string;
  }[];
}

interface Contribution {
  id: string;
  fromUser: string;
  toUser: string;
  amount: number;
  memo: string | null;
}

export function SettleBoard({
  tripId,
  baseCurrency,
  roundingUnit,
  members,
  summary,
  contributions,
  accounts,
  myUserId,
  isOwner,
}: {
  tripId: string;
  baseCurrency: string;
  roundingUnit: number;
  members: Member[];
  summary: Summary;
  contributions: Contribution[];
  /**
   * 내가 돈을 보낼 상대의 계좌만 들어 있다 (userId → 계좌).
   * 전원의 계좌를 받지 않는 이유는 서버 쪽 주석 참고 (settle/page.tsx).
   */
  accounts: Record<string, PayoutAccount | undefined>;
  myUserId: string;
  isOwner: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const nameOf = useMemo(() => new Map(members.map((m) => [m.userId, m.displayName])), [members]);

  const finalized = summary.snapshot.length > 0;
  const pending = summary.snapshot.filter((s) => s.status !== 'confirmed');
  const maxAbs = Math.max(1, ...summary.balances.map((b) => Math.abs(b.net)));
  const active = useMemo(() => members.filter((m) => !m.left), [members]);

  /**
   * 정산을 모아줄 사람. `null` = 지정 안 함(송금 건수 최소 경로).
   * 확정 전까지만 쓰는 선택이라 서버에 저장하지 않는다 — 확정하면 결과가 스냅샷으로 남는다.
   */
  const [payee, setPayee] = useState<string | null>(null);

  async function call(key: string, url: string, method = 'POST', body?: unknown) {
    setBusy(key);
    setError(null);
    try {
      const res = await fetch(url, {
        method,
        ...(body === undefined
          ? {}
          : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        setError(data.error ?? '처리하지 못했습니다');
        return;
      }
      router.refresh();
    } catch {
      setError('네트워크 상태를 확인해 주세요');
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <header className="pb-4">
        <h1 className="text-xl font-bold tracking-tight">정산</h1>
        <p className="text-[13px] text-(--color-ink-soft)">
          총 <Money minor={summary.total} currency={baseCurrency} /> · 1인 평균{' '}
          <Money minor={summary.average} currency={baseCurrency} />
          {roundingUnit > 1 && ` · ${roundingUnit}원 단위로 맞춤`}
        </p>
      </header>

      {summary.total === 0 ? (
        <div className="py-12 text-center">
          <p className="text-3xl">💰</p>
          <p className="pt-2 text-[14px] text-(--color-ink-soft)">
            지출을 입력하면 여기서 자동으로 정산됩니다
          </p>
        </div>
      ) : (
        <>
          {/* 확정된 송금이 있으면 그걸 먼저 보여준다 — 합의된 결과가 우선이다 */}
          {finalized && (
            <section className="pb-6">
              <SectionTitle
                action={
                  isOwner && pending.length > 0 ? (
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={() => {
                        if (confirm('정산 확정을 취소할까요? 이력은 남습니다.')) {
                          call('cancel', `/api/trips/${tripId}/settlement`, 'DELETE');
                        }
                      }}
                      className="px-1.5 py-0.5 text-[12px]"
                    >
                      확정 취소
                    </Button>
                  ) : undefined
                }
              >
                확정된 송금
              </SectionTitle>
              <ul className="space-y-2">
                {summary.snapshot.map((s) => (
                  <li key={s.id}>
                    <TransferCard
                      from={nameOf.get(s.fromUser) ?? '?'}
                      to={nameOf.get(s.toUser) ?? '?'}
                      amount={s.amount}
                      currency={baseCurrency}
                      status={s.status}
                      pay={
                        s.status === 'pending' && s.fromUser === myUserId ? (
                          <PayRow
                            toName={nameOf.get(s.toUser) ?? '상대'}
                            account={accounts[s.toUser]}
                            amount={s.amount}
                            currency={baseCurrency}
                            onMarkSent={() => call(s.id, `/api/settlements/${s.id}/sent`)}
                          />
                        ) : s.status === 'pending' && s.toUser === myUserId ? (
                          /**
                           * 받는 사람도 "보냄" 을 표시할 수 있다 — 상대가 보냈다고 말했지만
                           * 내 통장에서 아직 확인하지 못한 상태를 기록하는 자리다.
                           * 확인까지 됐으면 위의 `받았어요` 가 맞다(그게 잔액을 지운다).
                           */
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-[11px] leading-relaxed text-(--color-ink-soft)">
                              {nameOf.get(s.fromUser) ?? '상대'}님이 보냈다고 했지만 아직 확인하지
                              못했다면
                            </p>
                            <Button
                              size="sm"
                              state={busy === s.id ? 'loading' : 'idle'}
                              onClick={() => call(s.id, `/api/settlements/${s.id}/sent`)}
                              className="px-2.5 py-1.5 text-[11px]"
                            >
                              보냄 표시
                            </Button>
                          </div>
                        ) : undefined
                      }
                      /**
                       * 받는 사람은 **`보냈어요` 를 기다리지 않는다.**
                       *
                       * 전에는 `status === 'sent'` 일 때만 `받았어요` 를 보여줬다. 그런데 서버는
                       * 처음부터 `pending` 에서도 확인을 허용하고 있었다 — 화면이 혼자 막고 있었고,
                       * 보낸 사람이 표시를 잊으면 정산이 며칠씩 멈췄다.
                       * 받는 사람에게는 `받았어요` 가 기본이다(돈이 왔는지 아는 사람이니까).
                       * 보낸 것만 먼저 기록하고 싶으면 아래 `보냄 표시` 를 쓴다.
                       */
                      action={
                        s.status === 'confirmed' || s.status === 'canceled' ? undefined : s
                            .toUser === myUserId ? (
                          <ActionButton
                            busy={busy === s.id}
                            onClick={() => call(s.id, `/api/settlements/${s.id}/confirm`)}
                          >
                            받았어요
                          </ActionButton>
                        ) : s.status === 'pending' && s.fromUser === myUserId ? (
                          <ActionButton
                            busy={busy === s.id}
                            onClick={() => call(s.id, `/api/settlements/${s.id}/sent`)}
                          >
                            보냈어요
                          </ActionButton>
                        ) : undefined
                      }
                    />
                  </li>
                ))}
              </ul>
              {summary.addedAfterFinalize > 0 && (
                <p className="pt-2 text-[12px] text-(--color-ink-soft)">
                  확정 이후 지출 {summary.addedAfterFinalize}건이 추가됐습니다. 아래 예상 송금은
                  그걸 포함한 최신 계산입니다.
                </p>
              )}
            </section>
          )}

          {/* 현재 계산 기준 송금 경로 */}
          <section className="pb-6">
            <SectionTitle>{finalized ? '최신 계산 (미확정)' : '보낼 돈'}</SectionTitle>
            {summary.transfers.length === 0 ? (
              <Card>
                <p className="py-2 text-center text-[15px] font-semibold text-(--color-plus)">
                  정산 완료 🎉
                </p>
              </Card>
            ) : (
              <ul className="space-y-2">
                {summary.transfers.map((t) => (
                  <li key={`${t.from}-${t.to}-${t.amount}`}>
                    <TransferCard
                      from={nameOf.get(t.from) ?? '?'}
                      to={nameOf.get(t.to) ?? '?'}
                      amount={t.amount}
                      currency={baseCurrency}
                      highlight={t.from === myUserId || t.to === myUserId}
                      pay={
                        t.from === myUserId ? (
                          <PayRow
                            toName={nameOf.get(t.to) ?? '상대'}
                            account={accounts[t.to]}
                            amount={t.amount}
                            currency={baseCurrency}
                          />
                        ) : undefined
                      }
                    />
                  </li>
                ))}
              </ul>
            )}

            {isOwner && !finalized && summary.transfers.length > 0 && (
              <>
                <PayeePicker
                  members={active}
                  nameOf={nameOf}
                  myUserId={myUserId}
                  value={payee}
                  onChange={setPayee}
                />
                <Button
                  variant="primary"
                  size="lg"
                  block
                  state={busy === 'finalize' ? 'loading' : 'idle'}
                  loadingLabel="확정 중…"
                  onClick={() =>
                    call(
                      'finalize',
                      `/api/trips/${tripId}/settlement/finalize`,
                      'POST',
                      // 지정하지 않으면 본문을 보내지 않는다 — 서버가 건수 최소 경로로 확정한다
                      payee ? { payeeUserId: payee } : undefined,
                    )
                  }
                  className="mt-3"
                >
                  이 내용으로 정산 확정
                </Button>
              </>
            )}
          </section>

          {/* 보낸 돈 — 회비를 미리 걷는 경우가 여기로 들어온다 */}
          <ContributionSection
            tripId={tripId}
            baseCurrency={baseCurrency}
            members={active}
            nameOf={nameOf}
            myUserId={myUserId}
            isOwner={isOwner}
            rows={contributions}
          />

          {/* 개인별 잔액 — 접어두지 않고 막대로 한눈에 */}
          <section className="pb-6">
            <SectionTitle>개인별 잔액</SectionTitle>
            <Card className="space-y-3">
              {summary.balances.map((b) => (
                <div key={b.userId}>
                  <div className="flex items-baseline justify-between text-[14px]">
                    <span>
                      {nameOf.get(b.userId) ?? '?'}
                      {b.userId === myUserId && (
                        <span className="pl-1 text-[11px] text-(--color-ink-soft)">나</span>
                      )}
                    </span>
                    <Money minor={b.net} currency={baseCurrency} signed className="font-semibold" />
                  </div>
                  <div className="mt-1 flex h-1.5 overflow-hidden rounded-full bg-(--color-muted)">
                    <div
                      className={b.net >= 0 ? 'bg-(--color-plus)' : 'bg-(--color-minus)'}
                      style={{ width: `${(Math.abs(b.net) / maxAbs) * 100}%` }}
                    />
                  </div>
                  {/*
                    보낸 돈·받은 돈을 결제액과 **따로** 적는다. 둘을 합치면 숫자는 맞지만
                    "왜 이 잔액인지" 를 설명할 수 없다 — 회비를 낸 사람은 결제한 게 아니다.
                  */}
                  <p className="pt-0.5 text-[11px] text-(--color-ink-soft)">
                    낸 돈 <Money minor={b.paid} currency={baseCurrency} /> · 부담{' '}
                    <Money minor={b.owed} currency={baseCurrency} />
                    {b.sent > 0 && (
                      <>
                        {' · 보냄 '}
                        <Money minor={b.sent} currency={baseCurrency} />
                      </>
                    )}
                    {b.received > 0 && (
                      <>
                        {' · 받음 '}
                        <Money minor={b.received} currency={baseCurrency} />
                      </>
                    )}
                  </p>
                </div>
              ))}
            </Card>
          </section>
        </>
      )}

      {error && (
        <p className="pb-4 text-center text-[14px] text-(--color-minus)">{error}</p>
      )}

      <ShareButton tripId={tripId} kind="settle" label="정산 요약 공유" />
    </>
  );
}

/* ────────────────────────── 정산 받을 사람 지정 ────────────────────────── */

/**
 * 송금 경로를 **한 사람에게 모을지** 고른다.
 *
 * 왜 이 선택이 필요한가: 기본값(건수 최소)은 누가 누구에게 보내는지를 엔진이 정한다.
 * 그런데 실제로 가장 흔한 방식은 "일단 총무에게 다 보내고 총무가 정리" 다. 그때 사람들이
 * 원하는 것은 건수가 아니라 **거래 상대를 한 명으로 고정하는 것**이고, 서로 계좌를 모르는
 * 멤버끼리 송금하게 되는 일도 이 방식이 막아준다.
 *
 * 송금 건수가 늘 수 있다는 사실을 숨기지 않고 적는다 — 고르는 사람이 판단할 수 있어야 한다.
 */
function PayeePicker({
  members,
  nameOf,
  myUserId,
  value,
  onChange,
}: {
  members: Member[];
  nameOf: Map<string, string>;
  myUserId: string;
  value: string | null;
  onChange: (v: string | null) => void;
}) {
  return (
    <div className="pt-3">
      <p className="px-1 pb-1.5 text-[12px] font-medium text-(--color-ink-soft)">
        정산 받을 사람 (선택)
      </p>
      <div className="flex flex-wrap gap-1.5">
        <Button
          variant="tonal"
          size="sm"
          selected={value === null}
          onClick={() => onChange(null)}
          className="text-[12px]"
        >
          지정 안 함
        </Button>
        {members.map((m) => (
          <Button
            key={m.userId}
            variant="tonal"
            size="sm"
            selected={value === m.userId}
            onClick={() => onChange(value === m.userId ? null : m.userId)}
            className="text-[12px]"
          >
            {nameOf.get(m.userId) ?? '?'}
            {m.userId === myUserId ? ' (나)' : ''}
          </Button>
        ))}
      </div>
      <p className="px-1 pt-1.5 text-[11px] leading-relaxed text-(--color-ink-soft)">
        {value === null
          ? '송금 건수가 가장 적은 경로로 확정합니다.'
          : `${nameOf.get(value) ?? '이 사람'}님이 전부 받고 받을 사람들에게 다시 보냅니다. 송금 건수는 늘어날 수 있습니다.`}
      </p>
    </div>
  );
}

/* ────────────────────────── 보낸 돈 (회비·선입금) ────────────────────────── */

/**
 * 이미 주고받은 돈을 적는 자리.
 *
 * **회비를 위한 별도 기능이 아니다.** 회비는 "미리 보낸 돈" 이고, 정산 엔진은 확정된 송금을
 * 이미 순잔액에 반영한다. 그래서 여기 한 줄을 적으면
 *   - 각자 몫을 덮을 만큼 걷혔으면 → 더 보낼 돈이 없다 (모자란 돈만 정산)
 *   - 더 걷혔으면 → 걷은 사람의 잔액이 음수가 되어 환급 송금이 생긴다
 * 가 계산 규칙 추가 없이 따라온다.
 */
function ContributionSection({
  tripId,
  baseCurrency,
  members,
  nameOf,
  myUserId,
  isOwner,
  rows,
}: {
  tripId: string;
  baseCurrency: string;
  members: Member[];
  nameOf: Map<string, string>;
  myUserId: string;
  isOwner: boolean;
  rows: Contribution[];
}) {
  const router = useRouter();
  const deleteWithUndo = useUndoableDelete();
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(myUserId);
  const [to, setTo] = useState<string | null>(null);
  const [amountText, setAmountText] = useState('');
  const [memo, setMemo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const amount = Number(amountText.replace(/[^\d]/g, '')) || 0;
  const total = rows.reduce((s, r) => s + r.amount, 0);
  /** 제3자의 송금은 총무만 적을 수 있다 — 서버도 같은 규칙으로 막는다 */
  const mayRecord = isOwner || from === myUserId || to === myUserId;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!to) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/trips/${tripId}/contributions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fromUser: from,
          toUser: to,
          amount,
          memo: memo.trim() || null,
        }),
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        setError(data.error ?? '기록하지 못했습니다');
        return;
      }
      setAmountText('');
      setMemo('');
      setOpen(false);
      router.refresh();
    } catch {
      setError('네트워크 상태를 확인해 주세요');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="pb-6">
      <SectionTitle
        action={
          <Button
            variant="link"
            size="sm"
            onClick={() => setOpen((v) => !v)}
            className="px-1.5 py-0.5 text-[12px]"
            aria-expanded={open}
          >
            {open ? '닫기' : '+ 보낸 돈'}
          </Button>
        }
      >
        보낸 돈{rows.length > 0 ? ` (${rows.length})` : ''}
      </SectionTitle>

      {rows.length === 0 && !open && (
        <p className="px-1 text-[12px] leading-relaxed text-(--color-ink-soft)">
          회비를 미리 걷었거나 따로 송금했다면 적어 두세요. 각자 낸 만큼 잔액에서 빠지고,
          모자란 돈만 정산됩니다. 남으면 돌려줄 금액으로 잡힙니다.
        </p>
      )}

      {rows.length > 0 && (
        <Card className="divide-y divide-(--color-line) p-0">
          {rows.map((r) => {
            const mine = r.fromUser === myUserId || r.toUser === myUserId;
            return (
              <div key={r.id} className="flex items-center gap-2 px-4 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px]">
                    {nameOf.get(r.fromUser) ?? '?'} → {nameOf.get(r.toUser) ?? '?'}
                  </p>
                  {r.memo && (
                    <p className="truncate text-[11px] text-(--color-ink-soft)">{r.memo}</p>
                  )}
                </div>
                <Money
                  minor={r.amount}
                  currency={baseCurrency}
                  className="shrink-0 text-[14px] font-semibold"
                />
                {(isOwner || mine) && (
                  <Button
                    variant="danger"
                    size="sm"
                    aria-label="보낸 돈 기록 삭제"
                    onClick={() =>
                      deleteWithUndo({
                        deleteUrl: `/api/trips/${tripId}/contributions/${r.id}`,
                        restoreUrl: `/api/trips/${tripId}/contributions/${r.id}/restore`,
                        message: `보낸 돈 기록을 삭제했습니다`,
                      })
                    }
                    className="px-2 py-1 text-[11px]"
                  >
                    ✕
                  </Button>
                )}
              </div>
            );
          })}
          <div className="flex justify-between px-4 py-2.5 text-[13px]">
            <span className="text-(--color-ink-soft)">합계</span>
            <Money minor={total} currency={baseCurrency} className="font-semibold" />
          </div>
        </Card>
      )}

      {open && (
        <form onSubmit={submit} className="pt-2">
          <Card className="space-y-3">
            <div>
              <p className="pb-1.5 text-[12px] font-medium text-(--color-ink-soft)">보낸 사람</p>
              <div className="flex flex-wrap gap-1.5">
                {members.map((m) => (
                  <Button
                    key={m.userId}
                    variant="tonal"
                    size="sm"
                    selected={from === m.userId}
                    onClick={() => setFrom(m.userId)}
                    className="text-[12px]"
                  >
                    {m.displayName}
                    {m.userId === myUserId ? ' (나)' : ''}
                  </Button>
                ))}
              </div>
            </div>

            <div>
              <p className="pb-1.5 text-[12px] font-medium text-(--color-ink-soft)">받은 사람</p>
              <div className="flex flex-wrap gap-1.5">
                {members
                  .filter((m) => m.userId !== from)
                  .map((m) => (
                    <Button
                      key={m.userId}
                      variant="tonal"
                      size="sm"
                      selected={to === m.userId}
                      onClick={() => setTo(m.userId)}
                      className="text-[12px]"
                    >
                      {m.displayName}
                      {m.userId === myUserId ? ' (나)' : ''}
                    </Button>
                  ))}
              </div>
            </div>

            <input
              value={amountText}
              onChange={(e) => setAmountText(e.target.value.replace(/[^\d]/g, '').slice(0, 12))}
              inputMode="numeric"
              placeholder="0"
              aria-label="보낸 금액"
              className="w-full rounded-(--radius-control) border border-(--color-line) bg-(--color-card) px-3.5 py-3 text-right text-xl font-bold tnum outline-none focus:border-(--color-brand)"
            />
            <input
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
              placeholder="메모 (예: 8/1 회비)"
              maxLength={200}
              className={INPUT_CLASS}
            />

            {/*
              적는 순간 확정이라는 사실을 미리 알린다 — 정산 송금과 달리 받는 쪽 확인 단계가
              없다. 그 이유는 서버 주석(`addContribution`) 참고.
            */}
            <p className="text-[11px] leading-relaxed text-(--color-ink-soft)">
              적으면 바로 잔액에 반영됩니다. 고칠 때는 지우고 다시 적어 주세요.
            </p>

            {!mayRecord && (
              <p className="text-[12px] text-(--color-minus)">
                내가 주고받은 돈이거나 총무일 때만 적을 수 있습니다.
              </p>
            )}
            {error && <p className="text-[13px] text-(--color-minus)">{error}</p>}

            <Button
              type="submit"
              variant="primary"
              block
              state={busy ? 'loading' : error ? 'error' : 'idle'}
              loadingLabel="기록 중…"
              disabled={!to || amount <= 0 || !mayRecord}
            >
              기록
            </Button>
          </Card>
        </form>
      )}
    </section>
  );
}

function TransferCard({
  from,
  to,
  amount,
  currency,
  status,
  action,
  pay,
  highlight,
}: {
  from: string;
  to: string;
  amount: number;
  currency: string;
  status?: string;
  action?: React.ReactNode;
  /** 이체 수단(토스 링크·계좌 복사). 카드 아래 줄에 붙는다 — 위 줄은 이미 빽빽하다. */
  pay?: React.ReactNode;
  highlight?: boolean;
}) {
  return (
    <div
      className={`rounded-2xl border bg-(--color-card) ${
        highlight ? 'border-(--color-brand)' : 'border-(--color-line)'
      }`}
    >
      <div className="flex items-center gap-3 p-4">
        <div className="min-w-0 flex-1">
          <p className="text-[15px]">
            <span className="font-semibold">{from}</span>
            <span className="px-1.5 text-(--color-ink-soft)">→</span>
            <span className="font-semibold">{to}</span>
          </p>
          {status && (
            <p className="text-[12px] text-(--color-ink-soft)">
              {status === 'pending'
                ? '보내기 대기'
                : status === 'sent'
                  ? '보냄 · 받은 사람 확인 대기'
                  : status === 'confirmed'
                    ? '완료 ✓'
                    : '취소됨'}
            </p>
          )}
        </div>
        <Money minor={amount} currency={currency} className="shrink-0 text-[15px] font-bold" />
        {action}
      </div>
      {pay && <div className="border-t border-(--color-line) px-4 py-3">{pay}</div>}
    </div>
  );
}

/* ────────────────────────── 이체 수단 ────────────────────────── */

/**
 * 내가 보낼 돈에 붙는 이체 수단.
 *
 * **토스 링크는 항상 실패할 수 있다.** 스킴(`supertoss://`)은 토스가 공개한 API 가 아니고,
 * PC 에서는 아무 일도 일어나지 않으며, 앱이 없으면 열리지 않는다. 게다가 브라우저는
 * 스킴 실패를 알려주지 않으므로 **감지할 방법이 없다.**
 * → 그래서 계좌 복사를 늘 같이 노출한다. 링크가 죽어도 정산은 굴러간다.
 *
 * **자동으로 "보냈어요" 로 바꾸지 않는다.** 토스는 이체 완료를 우리에게 알려주지 않는다.
 * 앱만 열고 취소했는데 장부에 "보냄"이 남으면 그건 우리가 만들어낸 거짓 기록이다.
 * 돌아왔을 때 **물어보고**, 사용자가 누를 때만 바꾼다.
 */
function PayRow({
  toName,
  account,
  amount,
  currency,
  onMarkSent,
}: {
  toName: string;
  account: PayoutAccount | undefined;
  amount: number;
  currency: string;
  /** 확정된 송금에만 있다. 미확정 계산에는 바꿀 상태가 없다. */
  onMarkSent?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [asked, setAsked] = useState(false);
  const url = tossSendUrl({ account, amountMinor: amount, currency });

  if (!account) {
    return (
      <p className="text-[12px] leading-relaxed text-(--color-ink-soft)">
        {toName}님이 계좌를 등록하지 않았습니다. 설정 → 송금받을 계좌에 등록하면 여기에
        [토스로 보내기] 가 생깁니다.
      </p>
    );
  }

  async function onCopy(digits: string) {
    const result = await copy(digits);
    if (result === 'copied') {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  }

  /**
   * 앱으로 넘어갔다가 **돌아왔을 때만** 물어본다.
   * PC 처럼 아무 일도 안 일어난 경우에는 화면이 숨겨지지 않으므로 질문도 뜨지 않는다.
   */
  function watchReturn() {
    if (!onMarkSent) return;
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      document.removeEventListener('visibilitychange', onVisible);
      setAsked(true);
    };
    document.addEventListener('visibilitychange', onVisible);
  }

  return (
    <div className="space-y-2">
      <p className="text-[12px] break-all text-(--color-ink-soft)">{accountLabel(account)}</p>

      <div className="flex gap-2">
        {url ? (
          // 자바스크립트 이동이 아니라 진짜 링크를 쓴다 — PWA·사파리에서 제스처가 유지된다
          <a
            href={url}
            onClick={watchReturn}
            className="flex-1 rounded-xl bg-[#3182F6] px-3 py-2.5 text-center text-[13px] font-semibold text-white"
          >
            토스로 {formatAmount(amount, currency)}원 보내기
          </a>
        ) : null}
        <Button
          onClick={() => void onCopy(account.accountNo)}
          // 복사됐다는 신호를 버튼 자리에서 준다 — 토스를 쓰지 않는 사람의 주 경로다
          state={copied ? 'success' : 'idle'}
          className={`py-2.5 text-[13px] ${url ? '' : 'flex-1'}`}
        >
          {copied ? '복사됨 ✓' : '계좌 복사'}
        </Button>
      </div>

      {!isTossSupported(currency) && (
        <p className="text-[11px] leading-relaxed text-(--color-ink-soft)">
          토스 송금 링크는 원화만 지원합니다. 계좌를 복사해 은행 앱에서 보내 주세요.
        </p>
      )}

      {asked && onMarkSent && (
        <div className="rounded-xl bg-(--color-muted) px-3 py-2.5">
          <p className="pb-2 text-[12px]">
            {toName}님에게 {formatAmount(amount, currency)}원을 보내셨어요?
          </p>
          <div className="flex gap-2">
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                setAsked(false);
                onMarkSent();
              }}
              className="flex-1 text-[12px]"
            >
              보냈어요로 표시
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setAsked(false)} className="text-[12px]">
              아직요
            </Button>
          </div>
          <p className="pt-1.5 text-[11px] leading-relaxed text-(--color-ink-soft)">
            토스는 이체 결과를 알려주지 않아서 직접 확인해야 합니다.
          </p>
        </div>
      )}
    </div>
  );
}

function ActionButton({
  children,
  busy,
  onClick,
}: {
  children: React.ReactNode;
  busy: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      variant="primary"
      size="sm"
      onClick={onClick}
      state={busy ? 'loading' : 'idle'}
      className="text-[12px]"
    >
      {children}
    </Button>
  );
}
