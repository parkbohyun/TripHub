'use client';

import { Icon, type IconName } from '@/components/icons';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { BankPicker } from '@/components/bank-picker';
import { PayRow } from '@/components/pay-row';
import { useUndoableDelete } from '@/components/snackbar';
import {
  AMOUNT_INPUT_CLASS,
  Button,
  Card,
  INPUT_CLASS,
  Money,
  SectionTitle,
} from '@/components/ui';
import {
  canTransition,
  type DuesPaymentStatus,
  dueLabel,
  isOverdue,
  PAYMENT_LABEL,
} from '@/lib/dues';

/* ────────────────────────────── 타입 ───────────────────────────── */

interface Member {
  userId: string;
  displayName: string;
  left: boolean;
}

export interface PotView {
  label: string;
  bankName: string;
  accountNo: string;
  holderName: string;
  /**
   * **통장의 주인** (0019) — 예금주 이름(`holderName`)과도, 장부상 계정과도 다르다.
   * 실제 계좌에서 송금을 실행하고 알림을 받는 사람이며 **잔액에는 영향이 없다.**
   */
  ownerUserId: string;
  /**
   * **통장의 장부상 계정** — 사람이 아니다. 지출·회비가 이 id 앞으로 적히고
   * 잔액을 가진다. 주인을 바꿔도 이 값은 바뀌지 않는다.
   */
  ledgerUserId: string;
  /** 주인이 여행에서 나갔는가 — 다시 지정하라고 화면이 알린다 */
  ownerLeft: boolean;
}

export interface DuesRow {
  id: string;
  title: string;
  amount: number;
  dueDate: string | null;
  memo: string | null;
  status: 'open' | 'closed';
  account: {
    source: 'pot' | 'member' | 'custom';
    payeeUserId: string | null;
    bankName: string;
    /** 대상자·총무가 아니면 null (서버가 가린다) */
    accountNo: string | null;
    holderName: string;
  };
  members: {
    userId: string;
    amount: number;
    status: DuesPaymentStatus;
    note: string | null;
  }[];
  progress: {
    target: number;
    collected: number;
    outstanding: number;
    pending: number;
    total: number;
    paidCount: number;
    sentCount: number;
    unpaidCount: number;
    done: boolean;
  };
  mine: { userId: string; amount: number; status: DuesPaymentStatus } | null;
  /** 지출 정산에 몇 명분이 반영됐는가 (0017) */
  appliedCount: number;
}

/* ────────────────────────────── 섹션 ───────────────────────────── */

/**
 * 회비 모으기 — **정산 화면 안의 한 섹션.**
 *
 * 별도 화면을 만들지 않은 이유: 회비와 정산은 사용자가 같은 목적("돈 정리")으로
 * 들어오는 자리다. 탭을 하나 더 만들면 "회비는 어디서 보지" 를 알아야 하고, 두
 * 화면이 같은 멤버·통화·권한 정보를 각자 들고 다니게 된다.
 *
 * ## 총무와 참여자가 **같은 카드**를 본다
 *
 * 권한에 따라 화면을 둘로 나누지 않고 **한 카드 안에서 보이는 것이 다르다.**
 *  - 참여자: 내 몫 · 수령 계좌 · [토스로 보내기] · 내 상태
 *  - 총무: 위 전부 + 현황(모인/목표·인원) + 대상자별 상태 + 수정·종료
 *
 * 나누면 총무가 "참여자에게는 뭐가 보이는지" 를 알 수 없고, 같은 정보를 두 벌
 * 그리게 된다.
 */
export function DuesSection({
  tripId,
  baseCurrency,
  members,
  nameOf,
  myUserId,
  isOwner,
  rows,
  pot,
  today,
  myAccountRegistered,
}: {
  tripId: string;
  baseCurrency: string;
  members: Member[];
  nameOf: Map<string, string>;
  myUserId: string;
  isOwner: boolean;
  rows: DuesRow[];
  pot: PotView | null;
  /** KST 오늘 (`YYYY-MM-DD`) — 서버가 내려준다. 화면이 따로 계산하면 기준이 둘이 된다 */
  today: string;
  /** 내 송금받을 계좌가 등록돼 있는가 — 수령 방식 선택에서 안내에 쓴다 */
  myAccountRegistered: boolean;
}) {
  const [open, setOpen] = useState<'none' | 'create' | 'pot'>('none');

  /**
   * 참여자에게는 **낼 것이 있는 회비만** 기본으로 보여준다. 종료됐거나 내가 대상이
   * 아닌 회비까지 깔면 "내가 뭘 해야 하는지" 가 묻힌다. 총무는 전부 본다 —
   * 현황 관리가 그 사람의 일이다.
   */
  const visible = isOwner ? rows : rows.filter((d) => d.mine !== null);
  const todo = rows.filter((d) => d.status === 'open' && d.mine?.status === 'unpaid').length;

  /**
   * **쓰지 않는 모임에는 아예 보이지 않는다.** 회비를 걷지 않는 여행에서 참여자에게
   * "아직 요청된 회비가 없습니다" 를 띄우면 그건 정산 화면에 늘어난 소음이다.
   * 총무에게는 비어 있어도 보여준다 — 만드는 입구가 거기 있어야 한다.
   */
  if (!isOwner && visible.length === 0) return null;

  /*
    **총무에게도 비어 있을 때는 입구 한 줄만 보여준다.**

    전에는 0건이어도 섹션 제목 + 액션 링크 2개 + 2줄 안내문이 화면 **최상단**을
    차지했다. 회비를 걷지 않는 여행에서는 그게 통째로 소음이고, 정작 사용자가 이 탭에
    들어온 이유(내 정산 결론 · 보낼 돈)가 그만큼 아래로 밀렸다.

    위의 참여자 분기와 같은 논증이다 — 다만 총무에게는 **입구가 사라지면 안 되므로**
    숨기는 대신 한 줄로 접는다. 안내문은 폼을 열었을 때 폼 안에서 보여준다.
  */
  if (visible.length === 0 && open === 'none') {
    return (
      <div className="flex gap-1 pb-6">
        <Button
          variant="link"
          size="sm"
          onClick={() => setOpen('create')}
          className="px-1 py-0.5 text-caption"
        >
          + 회비 모으기
        </Button>
        <Button
          variant="link"
          size="sm"
          onClick={() => setOpen('pot')}
          className="px-1 py-0.5 text-caption"
        >
          {pot ? '모임통장' : '+ 모임통장'}
        </Button>
      </div>
    );
  }

  return (
    <section className="pb-6" aria-label="회비 모으기">
      <SectionTitle
        action={
          isOwner ? (
            <div className="flex gap-1">
              <Button
                variant="link"
                size="sm"
                onClick={() => setOpen((v) => (v === 'pot' ? 'none' : 'pot'))}
                className="px-1.5 py-0.5 text-caption"
                aria-expanded={open === 'pot'}
              >
                {pot ? '모임통장' : '+ 모임통장'}
              </Button>
              <Button
                variant="link"
                size="sm"
                onClick={() => setOpen((v) => (v === 'create' ? 'none' : 'create'))}
                className="px-1.5 py-0.5 text-caption"
                aria-expanded={open === 'create'}
              >
                {open === 'create' ? '닫기' : '+ 회비 모으기'}
              </Button>
            </div>
          ) : undefined
        }
      >
        회비 모으기
        {todo > 0 && (
          <span className="pl-1.5 text-caption font-medium text-(--color-minus)">
            낼 회비 {todo}건
          </span>
        )}
      </SectionTitle>

      {open === 'pot' && (
        <PotForm
          tripId={tripId}
          pot={pot}
          members={members.filter((m) => !m.left)}
          myUserId={myUserId}
          onDone={() => setOpen('none')}
        />
      )}

      {open === 'create' && (
        <CreateDuesForm
          tripId={tripId}
          baseCurrency={baseCurrency}
          members={members.filter((m) => !m.left)}
          myUserId={myUserId}
          pot={pot}
          myAccountRegistered={myAccountRegistered}
          onDone={() => setOpen('none')}
        />
      )}

      <div className="space-y-3">
        {visible.map((d) => (
          <DuesCard
            key={d.id}
            tripId={tripId}
            baseCurrency={baseCurrency}
            nameOf={nameOf}
            myUserId={myUserId}
            isOwner={isOwner}
            dues={d}
            pot={pot}
            today={today}
          />
        ))}
      </div>
    </section>
  );
}

/* ────────────────────────────── 회비 카드 ───────────────────────────── */

function DuesCard({
  tripId,
  baseCurrency,
  nameOf,
  myUserId,
  isOwner,
  dues,
  pot,
  today,
}: {
  tripId: string;
  baseCurrency: string;
  nameOf: Map<string, string>;
  myUserId: string;
  isOwner: boolean;
  dues: DuesRow;
  pot: PotView | null;
  today: string;
}) {
  const router = useRouter();
  const deleteWithUndo = useUndoableDelete();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);

  const closed = dues.status === 'closed';
  const overdue = !closed && isOverdue(dues.dueDate, today);
  const due = dueLabel(dues.dueDate, today);
  const p = dues.progress;

  /** 수령 대상 표시 — **모임통장과 개인을 분명히 구분한다** (요청 항목) */
  const payeeIcon: IconName = dues.account.source === 'pot' ? 'bank' : 'user';
  const payeeName =
    dues.account.source === 'pot'
      ? dues.account.holderName
      : dues.account.source === 'member'
        ? (nameOf.get(dues.account.payeeUserId ?? '') ?? dues.account.holderName)
        : dues.account.holderName;
  const payeeKind =
    dues.account.source === 'pot'
      ? '모임통장'
      : dues.account.source === 'member'
        ? '개인 계좌'
        : '전용 계좌';

  async function patchStatus(userId: string, status: DuesPaymentStatus) {
    setBusy(`${userId}:${status}`);
    setError(null);
    try {
      const res = await fetch(`/api/trips/${tripId}/dues/${dues.id}/members/${userId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        setError(data.error ?? '바꾸지 못했습니다');
        return;
      }
      router.refresh();
    } catch {
      setError('네트워크 상태를 확인해 주세요');
    } finally {
      setBusy(null);
    }
  }

  async function setDuesStatus(status: 'open' | 'closed') {
    setBusy(status);
    setError(null);
    try {
      const res = await fetch(`/api/trips/${tripId}/dues/${dues.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        setError(data.error ?? '바꾸지 못했습니다');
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
    <Card className={`space-y-3 ${closed ? 'opacity-70' : ''}`}>
      {/* ── 머리말 ── */}
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-body font-semibold">
            <span className="truncate">{dues.title}</span>
            {closed && (
              <span className="shrink-0 rounded-(--radius-chip) bg-(--color-muted) px-1.5 py-0.5 text-caption font-medium text-(--color-ink-soft)">
                종료
              </span>
            )}
            {p.done && !closed && (
              <span className="shrink-0 rounded-(--radius-chip) bg-(--color-plus)/15 px-1.5 py-0.5 text-caption font-medium text-(--color-plus)">
                전원 완료
              </span>
            )}
          </p>
          <p className="pt-0.5 text-caption text-(--color-ink-soft)">
            1인 <Money minor={dues.amount} currency={baseCurrency} /> · {p.total}명
            {due && (
              <span className={overdue ? ' text-(--color-minus)' : ''}>
                {' · '}
                {due}
              </span>
            )}
          </p>
          {dues.memo && (
            <p className="pt-1 text-caption leading-relaxed text-(--color-ink-soft)">{dues.memo}</p>
          )}
        </div>
      </div>

      {/* ── 수령 대상 (모임통장 / 개인 구분) ── */}
      <div className="rounded-(--radius-control) bg-(--color-muted) px-3 py-2.5">
        <p className="text-caption">
          <Icon name={payeeIcon} size={14} className="inline" />{' '}
          <strong className="font-semibold">{payeeName}</strong>
          <span className="text-(--color-ink-soft)">
            {' · '}
            {payeeKind} · {dues.account.bankName}
          </span>
        </p>
        {dues.account.accountNo === null && (
          <p className="pt-1 text-caption text-(--color-ink-soft)">
            납부 대상이 아니라 계좌번호는 표시하지 않습니다.
          </p>
        )}
      </div>

      {/* ── 내 납부 (참여자 화면의 핵심) ── */}
      {dues.mine && (
        <div className="space-y-2 border-t border-(--color-line) pt-3">
          <div className="flex items-baseline justify-between">
            <p className="text-meta font-medium">내가 낼 회비</p>
            <p className="flex items-baseline gap-1.5">
              <Money minor={dues.mine.amount} currency={baseCurrency} size="list" />
              <StatusBadge status={dues.mine.status} />
            </p>
          </div>

          {/*
            **납부 완료가 아니면 송금 수단을 보여준다.** 완료된 뒤에도 버튼이 남으면
            두 번 보내는 사고가 생긴다.
          */}
          {!closed && dues.mine.status !== 'paid' && dues.account.accountNo && (
            <PayRow
              toName={payeeName}
              account={{ bankName: dues.account.bankName, accountNo: dues.account.accountNo }}
              holderName={dues.account.holderName}
              amount={dues.mine.amount}
              currency={baseCurrency}
              askLabel={dues.account.source === 'pot' ? `${payeeName}으로` : `${payeeName}님에게`}
              onMarkSent={
                dues.mine.status === 'unpaid'
                  ? () => void patchStatus(myUserId, 'sent')
                  : undefined
              }
            />
          )}

          {!closed && dues.mine.status === 'unpaid' && (
            <Button
              variant="secondary"
              size="sm"
              block
              state={busy === `${myUserId}:sent` ? 'loading' : 'idle'}
              loadingLabel="표시 중…"
              onClick={() => void patchStatus(myUserId, 'sent')}
              className="text-meta"
            >
              보냈어요로 표시
            </Button>
          )}

          {!closed && dues.mine.status === 'sent' && (
            <div className="space-y-1.5">
              <p className="text-caption leading-relaxed text-(--color-ink-soft)">
                총무가 입금을 확인하면 납부 완료가 됩니다. 토스는 이체 결과를 알려주지 않아서
                사람이 확인해야 합니다.
              </p>
              <Button
                variant="ghost"
                size="sm"
                state={busy === `${myUserId}:unpaid` ? 'loading' : 'idle'}
                onClick={() => void patchStatus(myUserId, 'unpaid')}
                className="text-caption"
              >
                잘못 눌렀어요 (미납으로)
              </Button>
            </div>
          )}

          {dues.mine.status === 'paid' && (
            <p className="text-caption text-(--color-plus)">
              총무가 입금을 확인했습니다.
            </p>
          )}
        </div>
      )}

      {/* ── 총무 현황 ── */}
      {isOwner && (
        <div className="space-y-2.5 border-t border-(--color-line) pt-3">
          <div className="flex items-baseline justify-between text-meta">
            <span className="font-medium">
              납부 {p.paidCount}/{p.total}명
            </span>
            <span>
              <Money minor={p.collected} currency={baseCurrency} className="font-semibold" />
              <span className="text-(--color-ink-soft)">
                {' / '}
                <Money minor={p.target} currency={baseCurrency} />
              </span>
            </span>
          </div>

          {/* 막대 하나로 모인 비율을 보여준다 — 개인별 잔액 막대와 같은 방식 */}
          <div aria-hidden className="flex h-1.5 overflow-hidden rounded-full bg-(--color-muted)">
            <div
              className="bg-(--color-plus)"
              style={{ width: `${p.target > 0 ? (p.collected / p.target) * 100 : 0}%` }}
            />
            {/* 확인 대기는 **다른 색**으로 — 모인 돈과 섞으면 거짓이 된다 */}
            <div
              className="bg-(--color-brand)/40"
              style={{ width: `${p.target > 0 ? (p.pending / p.target) * 100 : 0}%` }}
            />
          </div>

          <p className="text-meta text-(--color-ink-soft)">
            미납 <Money minor={p.outstanding} currency={baseCurrency} />
            {p.sentCount > 0 && (
              <>
                {' · 확인 대기 '}
                {p.sentCount}명 <Money minor={p.pending} currency={baseCurrency} />
              </>
            )}
          </p>

          <Button
            variant="link"
            size="sm"
            onClick={() => setExpanded((v) => !v)}
            className="px-1 py-0.5 text-caption"
            aria-expanded={expanded}
          >
            {expanded ? '명단 닫기' : `명단 보기 (${p.total}명)`}
          </Button>

          {expanded && (
            <ul className="divide-y divide-(--color-line) rounded-(--radius-control) border border-(--color-line)">
              {dues.members.map((m) => {
                const gate = canTransition(
                  m.status,
                  'paid',
                  { isOwner: true, isSelf: m.userId === myUserId },
                  dues.status,
                );
                return (
                  <li key={m.userId} className="flex items-center gap-2 px-3 py-2">
                    <span className="min-w-0 flex-1 truncate text-meta">
                      {nameOf.get(m.userId) ?? '?'}
                      {m.userId === myUserId && (
                        <span className="pl-1 text-caption text-(--color-ink-soft)">나</span>
                      )}
                    </span>
                    <Money minor={m.amount} currency={baseCurrency} className="shrink-0" />
                    <StatusBadge status={m.status} />
                    {m.status === 'paid'
                      ? !closed && (
                          <Button
                            variant="ghost"
                            size="sm"
                            state={busy === `${m.userId}:unpaid` ? 'loading' : 'idle'}
                            onClick={() => void patchStatus(m.userId, 'unpaid')}
                            className="shrink-0 text-caption"
                          >
                            되돌리기
                          </Button>
                        )
                      : gate.allowed && (
                          <Button
                            variant="primary"
                            size="sm"
                            state={busy === `${m.userId}:paid` ? 'loading' : 'idle'}
                            onClick={() => void patchStatus(m.userId, 'paid')}
                            className="shrink-0 text-caption"
                          >
                            입금 확인
                          </Button>
                        )}
                  </li>
                );
              })}
            </ul>
          )}

          <div className="flex items-center gap-1.5 pt-0.5">
            {closed ? (
              <Button
                variant="secondary"
                size="sm"
                state={busy === 'open' ? 'loading' : 'idle'}
                onClick={() => void setDuesStatus('open')}
                className="text-caption"
              >
                다시 열기
              </Button>
            ) : (
              <Button
                variant="secondary"
                size="sm"
                state={busy === 'closed' ? 'loading' : 'idle'}
                onClick={() => void setDuesStatus('closed')}
                className="text-caption"
              >
                종료
              </Button>
            )}
            <div className="flex-1" />
            <Button
              variant="danger"
              size="sm"
              aria-label="회비 모으기 삭제"
              onClick={() =>
                deleteWithUndo({
                  deleteUrl: `/api/trips/${tripId}/dues/${dues.id}`,
                  restoreUrl: `/api/trips/${tripId}/dues/${dues.id}/restore`,
                  message: `회비 "${dues.title}" 를 삭제했습니다`,
                })
              }
              className="shrink-0 text-caption"
            >
              삭제
            </Button>
          </div>

          {!closed && p.unpaidCount > 0 && (
            <p className="text-caption leading-relaxed text-(--color-ink-soft)">
              종료하면 납부 상태를 더 바꿀 수 없습니다. 미납 {p.unpaidCount}명이 남아 있습니다.
            </p>
          )}

          <ApplyToSettlement
            tripId={tripId}
            baseCurrency={baseCurrency}
            nameOf={nameOf}
            myUserId={myUserId}
            dues={dues}
            pot={pot}
          />
        </div>
      )}

      {error && <p className="text-caption text-(--color-minus)">{error}</p>}
    </Card>
  );
}

/* ──────────────────── 정산 반영 (0017) ──────────────────── */

/**
 * 회비를 **지출 정산에 반영하는 자리.**
 *
 * ## 왜 이 버튼이 필요한가 — 숫자가 조용히 틀어지던 구멍
 *
 * 회비와 지출 정산은 다른 장부다. 그래서 이런 일이 벌어졌다:
 * 멤버 4명이 10만원씩 모임통장에 내고 → 총무가 그 돈으로 40만원을 결제하면,
 * 정산 엔진은 "총무가 40만원 냈다" 고만 알아서 **총무에게 받을 돈 30만원이 또 생긴다.**
 * 이미 회비로 받았는데도. 고치려면 총무가 `이미 주고받은 돈` 에 멤버→총무 줄을
 * 손으로 적어야 했고, 화면 어디에도 그래야 한다는 말이 없었다.
 *
 * ## 자동으로 하지 않는 이유
 *
 * 1. **받는 사람을 앱이 모른다.** 모임통장은 사람이 아니고, 통장 명의자가 총무가
 *    아닐 수도 있다. `contributions` 는 사람끼리의 기록이라 누군가를 지정해야 한다.
 * 2. **회비를 걷었다고 늘 정산에 섞이는 것은 아니다.** 지출과 무관하게 걷어서
 *    그대로 쓰는 모임도 있다. 그 경우 반영하면 없는 채권이 생긴다.
 *
 * 그래서 **총무가 판단해서 누르고, 누가 받는지 고른다.** 여러 번 눌러도 안전하다 —
 * 중복은 DB 가 막고(`0017`), 나중에 입금 확인된 사람만 새로 들어간다.
 */
function ApplyToSettlement({
  tripId,
  baseCurrency,
  nameOf,
  myUserId,
  dues,
  pot,
}: {
  tripId: string;
  baseCurrency: string;
  nameOf: Map<string, string>;
  myUserId: string;
  dues: DuesRow;
  pot: PotView | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /**
   * **모임통장으로 걷었으면 받는 쪽을 묻지 않는다** (0019).
   *
   * `0017`·`0018` 에서는 총무에게 "그 돈을 실제로 들고 있는 사람" 을 고르게 했다.
   * 통장이 장부에 없었으니 사람을 지정할 수밖에 없었고, 그 결과 고른 사람의 개인
   * 잔액에 공금이 들어갔다 — 운영 데이터에서 한 사람만 숫자가 터진 원인이다.
   * 이제 받는 쪽은 통장 자신이다: **고를 것이 없고 잘못 고를 수도 없다.**
   *
   * 멤버 개인 계좌·전용 계좌로 걷은 경우에만 여전히 사람을 고른다 — 그 돈은 실제로
   * 그 사람 통장에 있다.
   */
  const toPot = dues.account.source === 'pot';
  const [toUser, setToUser] = useState<string | null>(
    dues.account.source === 'member' ? dues.account.payeeUserId : null,
  );

  /** 반영 대상 — **입금 확인된 사람만.** 서버의 `duesContributionTargets` 와 같은 규칙이다 */
  const paid = dues.members.filter((m) => m.status === 'paid');
  /** 통장이 받으면 **낸 사람 전원**이 대상이다 — 통장은 회비를 내지 않으므로 제외될 사람이 없다 */
  const targets = toPot ? paid : paid.filter((m) => m.userId !== toUser);
  const amount = targets.reduce((s, m) => s + m.amount, 0);
  const remaining = Math.max(0, targets.length - dues.appliedCount);
  const ready = toPot ? pot !== null : toUser !== null;

  async function apply() {
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/trips/${tripId}/dues/${dues.id}/apply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // 통장으로 걷었으면 서버가 받는 쪽을 정한다 — 보내지 않는다
        body: JSON.stringify(toPot ? {} : { toUserId: toUser }),
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        setError(data.error ?? '반영하지 못했습니다');
        return;
      }
      setOpen(false);
      router.refresh();
    } catch {
      setError('네트워크 상태를 확인해 주세요');
    } finally {
      setBusy(false);
    }
  }

  /** 아직 아무도 입금 확인되지 않았으면 할 수 있는 일이 없다 — 버튼을 만들지 않는다 */
  if (paid.length === 0) return null;

  return (
    <div className="border-t border-(--color-line) pt-2.5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-caption text-(--color-ink-soft)">
          {dues.appliedCount === 0
            ? '이 회비는 지출 정산에 반영되지 않았습니다'
            : `정산에 ${dues.appliedCount}명분 반영됨`}
        </p>
        {remaining > 0 && (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            className="shrink-0 text-caption"
          >
            {dues.appliedCount === 0 ? '정산에 반영' : `${remaining}명 더 반영`}
          </Button>
        )}
      </div>

      {/*
        **왜 반영해야 하는지를 여기서 설명한다.** 버튼 이름만으로는 무슨 일이
        벌어지는지 알 수 없고, 이건 전원의 잔액을 바꾸는 동작이다.
      */}
      {dues.appliedCount === 0 && remaining > 0 && !open && (
        <p className="pt-1 text-caption leading-relaxed text-(--color-ink-soft)">
          걷은 돈으로 지출을 결제했다면 반영해 주세요. 반영하지 않으면 결제한 사람에게
          <strong> 받을 돈이 또 생깁니다</strong> — 이미 회비로 받았는데도요.
        </p>
      )}

      {open && (
        <div className="mt-2 space-y-2.5 rounded-(--radius-control) bg-(--color-muted) px-3 py-3">
          {/*
            **통장으로 걷었으면 고를 것이 없다** (0019). 여기 있던 "걷은 돈을 들고 있는
            사람" 선택이 공금을 한 사람의 개인 잔액에 넣던 입구였다.
          */}
          {toPot ? (
            <p className="text-caption leading-relaxed">
              <Icon name="bank" size={14} className="inline" />{' '}
              <strong>{pot?.label ?? '모임통장'}</strong>으로 걷은 회비입니다. 받는 쪽은
              통장이고, <strong>누구의 개인 잔액에도 들어가지 않습니다.</strong>
            </p>
          ) : (
            <div>
              <p className="pb-1.5 text-caption font-medium text-(--color-ink-soft)">
                걷은 돈을 들고 있는 사람
              </p>
              <div className="flex flex-wrap gap-1.5">
                {dues.members.map((m) => (
                  <Button
                    key={m.userId}
                    variant="tonal"
                    size="sm"
                    selected={toUser === m.userId}
                    onClick={() => setToUser(m.userId)}
                    className="text-caption"
                  >
                    {nameOf.get(m.userId) ?? '?'}
                    {m.userId === myUserId ? ' (나)' : ''}
                  </Button>
                ))}
              </div>
              {dues.account.source === 'custom' && (
                <p className="pt-1.5 text-caption leading-relaxed text-(--color-ink-soft)">
                  전용 계좌로 걷었습니다. 그 계좌는 앱에 등록된 통장이 아니라서, 돈을
                  <strong> 실제로 들고 있는 사람</strong>을 골라 주세요. 통장처럼 따로
                  관리하려면 <strong>모임통장</strong>으로 등록하는 편이 낫습니다.
                </p>
              )}
            </div>
          )}

          {(toPot || toUser) && (
            <p className="text-caption leading-relaxed">
              {targets.length}명 →{' '}
              <strong>{toPot ? (pot?.label ?? '모임통장') : (nameOf.get(toUser!) ?? '?')}</strong>
              {toPot ? '으로 ' : '님에게 '}
              <Money minor={amount} currency={baseCurrency} className="font-semibold" /> 보낸
              것으로 기록합니다.
              {dues.appliedCount > 0 && ' 이미 반영된 사람은 건너뜁니다.'}
            </p>
          )}

          {/* 되돌리는 방법을 **미리** 알린다 — 전원의 잔액이 바뀌는 동작이다 */}
          <p className="text-caption leading-relaxed text-(--color-ink-soft)">
            잘못 반영했다면 <strong>이미 주고받은 돈</strong>에서 그 줄을 지우면 됩니다.
          </p>

          {error && <p className="text-caption text-(--color-minus)">{error}</p>}

          <div className="flex gap-2">
            <Button
              variant="primary"
              size="sm"
              block
              state={busy ? 'loading' : 'idle'}
              loadingLabel="반영 중…"
              disabled={!ready || targets.length === 0}
              onClick={() => void apply()}
              className="text-meta"
            >
              정산에 반영
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setOpen(false)} className="text-caption">
              취소
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function StatusBadge({ status }: { status: DuesPaymentStatus }) {
  /** 색만으로 전달하지 않는다 — 글자로도 상태를 적는다 (디자인 시스템 규칙) */
  const tone =
    status === 'paid'
      ? 'bg-(--color-plus)/15 text-(--color-plus)'
      : status === 'sent'
        ? 'bg-(--color-brand-soft) text-(--color-brand-ink)'
        : 'bg-(--color-muted) text-(--color-ink-soft)';

  return (
    <span className={`shrink-0 rounded-(--radius-chip) px-1.5 py-0.5 text-caption font-medium ${tone}`}>
      {PAYMENT_LABEL[status]}
    </span>
  );
}

/* ────────────────────────────── 모임통장 등록 ───────────────────────────── */

/**
 * 모임통장 등록 — **별도 화면을 만들지 않는다.**
 *
 * 회비를 만들려다 "모임통장이 없다" 는 것을 알게 되는 자리가 여기다. 설정 화면으로
 * 보내면 돌아와서 처음부터 다시 해야 한다.
 */
function PotForm({
  tripId,
  pot,
  members,
  myUserId,
  onDone,
}: {
  tripId: string;
  pot: PotView | null;
  members: Member[];
  myUserId: string;
  onDone: () => void;
}) {
  const router = useRouter();
  const [label, setLabel] = useState(pot?.label ?? '모임통장');
  const [bankName, setBankName] = useState(pot?.bankName ?? '');
  const [accountNo, setAccountNo] = useState(pot?.accountNo ?? '');
  const [holderName, setHolderName] = useState(pot?.holderName ?? '');
  /**
   * **통장의 주인** (0019) — 필수다. 기본은 나(보통 등록하는 사람이 관리한다).
   *
   * 주인이 나간 멤버로 남아 있으면 **고르지 않은 상태로 시작한다** — 그래야
   * 저장 버튼이 꺼지고 다시 고르게 된다. 그냥 두면 저장이 서버에서 거부된다.
   */
  const [ownerUserId, setOwnerUserId] = useState<string | null>(() => {
    if (!pot) return myUserId;
    return pot.ownerLeft ? null : pot.ownerUserId;
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const digits = accountNo.replace(/\D/g, '');
  /** **주인 없이는 저장할 수 없다** — 공동 계좌에 책임자가 없는 상태를 만들지 않는다 */
  const canSave =
    bankName.trim().length > 0 &&
    digits.length >= 6 &&
    holderName.trim().length > 0 &&
    ownerUserId !== null;

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/trips/${tripId}/pot`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          label: label.trim(),
          bankName,
          accountNo: digits,
          holderName,
          ownerUserId,
        }),
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        setError(data.error ?? '저장하지 못했습니다');
        return;
      }
      onDone();
      router.refresh();
    } catch {
      setError('네트워크 상태를 확인해 주세요');
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/trips/${tripId}/pot`, { method: 'DELETE' });
      /**
       * **실패를 삼키지 않는다** (0019). 거래 기록이 있는 통장은 서버가 거부한다 —
       * 전에는 응답을 보지 않고 닫아 버려서, 지워지지 않았는데 지워진 것처럼 보였다.
       */
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        setError(data.error ?? '지우지 못했습니다');
        return;
      }
      onDone();
      router.refresh();
    } catch {
      setError('네트워크 상태를 확인해 주세요');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="mb-3 space-y-3">
      <p className="text-meta font-semibold">모임통장</p>
      <p className="text-caption leading-relaxed text-(--color-ink-soft)">
        여행당 하나를 등록합니다. 등록해 두면 회비를 만들 때 계좌를 다시 입력하지 않아도
        됩니다. <strong>멤버 전원이 볼 수 있습니다</strong> — 공동 계좌이므로 회비를 내려면
        알아야 합니다.
      </p>

      <input
        value={label}
        onChange={(e) => setLabel(e.target.value.slice(0, 30))}
        placeholder="통장 이름 (예: 산악회 통장)"
        className={INPUT_CLASS}
        aria-label="통장 이름"
      />

      <BankPicker value={bankName} onChange={setBankName} />

      <input
        value={accountNo}
        onChange={(e) => setAccountNo(e.target.value.replace(/[^\d-]/g, '').slice(0, 25))}
        inputMode="numeric"
        placeholder="계좌번호 (숫자만)"
        className={INPUT_CLASS}
        aria-label="계좌번호"
      />
      <input
        value={holderName}
        onChange={(e) => setHolderName(e.target.value.slice(0, 30))}
        placeholder="예금주"
        className={INPUT_CLASS}
        aria-label="예금주"
      />
      {/* 예금주를 왜 받는지 적는다 — 통장 이름과 다를 수 있다는 것을 모르면 빈칸으로 둔다 */}
      <p className="px-1 text-caption leading-relaxed text-(--color-ink-soft)">
        토스·은행 앱에서 보이는 이름을 그대로 적어 주세요. 보내는 사람이 화면과 다른 이름을
        보면 거기서 멈춥니다.
      </p>

      {/*
        ── 통장 주인 (0019) ──

        **필수다.** 예금주(`holderName`)와도 다르고, 장부상 계정과도 다르다.
         - 예금주: 토스에 보이는 이름. 사람이 아닐 수 있다("○○산악회")
         - 주인: 실제 계좌에서 송금을 실행하고 통장 알림을 받는 **사람**
         - 장부상 계정: 돈이 들어오고 나가는 자리. 사람이 아니고 화면에 고를 것이 없다

        `0018` 에서는 이 자리가 "장부상 담당자" 였고, 통장 돈이 그 사람의 개인 잔액에
        적혔다. 그래서 담당자를 바꾸면 과거 기록과 현재 설정이 어긋났다. 지금은 주인을
        바꿔도 **거래 기록이 한 줄도 바뀌지 않는다** — 돈은 통장 계정 앞으로 적혀 있다.
      */}
      <div className="border-t border-(--color-line) pt-3">
        <p className="pb-1.5 text-caption font-medium text-(--color-ink-soft)">
          통장 주인 <span className="text-(--color-minus)">*</span>
        </p>
        <div className="flex flex-wrap gap-1.5">
          {members.map((m) => (
            <Button
              key={m.userId}
              variant="tonal"
              size="sm"
              selected={ownerUserId === m.userId}
              onClick={() => setOwnerUserId(m.userId)}
              className="text-caption"
            >
              {m.displayName}
              {m.userId === myUserId ? ' (나)' : ''}
            </Button>
          ))}
        </div>
        <p className="px-1 pt-1.5 text-caption leading-relaxed text-(--color-ink-soft)">
          계좌에서 실제로 송금하고 통장 알림을 받는 사람입니다.{' '}
          <strong>통장 돈은 이 사람의 개인 잔액과 섞이지 않습니다</strong> — 나중에
          주인을 바꿔도 지금까지의 통장 거래는 그대로입니다.
        </p>
        {ownerUserId === null && (
          <p className="px-1 pt-1 text-caption text-(--color-minus)">
            {pot?.ownerLeft
              ? '기존 주인이 여행에서 나갔습니다. 주인을 다시 지정해 주세요.'
              : '주인을 한 명 지정해 주세요.'}
          </p>
        )}
      </div>

      {error && <p className="text-caption text-(--color-minus)">{error}</p>}

      <div className="flex items-center gap-2">
        <Button
          variant="primary"
          size="sm"
          state={busy ? 'loading' : 'idle'}
          loadingLabel="저장 중…"
          disabled={!canSave}
          onClick={() => void save()}
          className="flex-1 text-meta"
        >
          저장
        </Button>
        {pot && (
          <Button variant="danger" size="sm" onClick={() => void remove()} className="text-caption">
            삭제
          </Button>
        )}
        <Button variant="ghost" size="sm" onClick={onDone} className="text-caption">
          닫기
        </Button>
      </div>
      {pot && (
        <p className="text-caption leading-relaxed text-(--color-ink-soft)">
          지워도 <strong>이미 만든 회비는 그대로</strong>입니다 — 수령 계좌가 각 회비에
          복사돼 있습니다. 다만 <strong>통장 거래가 한 건이라도 있으면 지울 수 없습니다</strong>
          {' '}— 통장 잔액이 뜻을 잃기 때문입니다. 계좌·주인·이름은 여기서 그대로 고칠 수 있습니다.
        </p>
      )}
    </Card>
  );
}

/* ────────────────────────────── 회비 만들기 ───────────────────────────── */

/**
 * 회비 모으기 생성.
 *
 * **한 화면에서 끝낸다.** 단계를 나누면(제목 → 금액 → 대상자 → 계좌) 뒤로 가기마다
 * 입력이 날아갈 위험이 생기고, 총무는 이걸 여행 한 번에 몇 번씩 만든다.
 */
function CreateDuesForm({
  tripId,
  baseCurrency,
  members,
  myUserId,
  pot,
  myAccountRegistered,
  onDone,
}: {
  tripId: string;
  baseCurrency: string;
  members: Member[];
  myUserId: string;
  pot: PotView | null;
  myAccountRegistered: boolean;
  onDone: () => void;
}) {
  const router = useRouter();
  const [title, setTitle] = useState('');
  const [amountText, setAmountText] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [memo, setMemo] = useState('');
  /** 기본은 전원 — 회비는 보통 전원에게 걷는다 */
  const [targets, setTargets] = useState<string[]>(members.map((m) => m.userId));
  const [source, setSource] = useState<'pot' | 'member' | 'custom'>(pot ? 'pot' : 'member');
  const [bankName, setBankName] = useState('');
  const [accountNo, setAccountNo] = useState('');
  const [holderName, setHolderName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const amount = Number(amountText.replace(/[^\d]/g, '')) || 0;
  const digits = accountNo.replace(/\D/g, '');

  const accountReady =
    source === 'pot'
      ? pot !== null
      : source === 'member'
        ? myAccountRegistered
        : bankName.trim().length > 0 && digits.length >= 6 && holderName.trim().length > 0;

  const canSubmit =
    title.trim().length > 0 && amount > 0 && targets.length > 0 && accountReady && !busy;

  const toggle = (userId: string) =>
    setTargets((t) => (t.includes(userId) ? t.filter((x) => x !== userId) : [...t, userId]));

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    try {
      const account =
        source === 'pot'
          ? { source: 'pot' as const }
          : source === 'member'
            ? { source: 'member' as const, userId: myUserId }
            : {
                source: 'custom' as const,
                bankName: bankName.trim(),
                accountNo: digits,
                holderName: holderName.trim(),
              };

      const res = await fetch(`/api/trips/${tripId}/dues`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: title.trim(),
          amount,
          dueDate: dueDate || null,
          memo: memo.trim() || null,
          targetUserIds: targets,
          account,
        }),
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        setError(data.error ?? '만들지 못했습니다');
        return;
      }
      onDone();
      router.refresh();
    } catch {
      setError('네트워크 상태를 확인해 주세요');
    } finally {
      setBusy(false);
    }
  }

  const total = amount * targets.length;

  return (
    <Card className="mb-3">
      <form onSubmit={submit} className="space-y-3" noValidate>
        {/* 이 설명을 읽어야 하는 순간은 **만들려고 할 때**다. 전에는 섹션에 상시 노출됐다 */}
        <p className="text-caption leading-relaxed text-(--color-ink-soft)">
          금액·대상자·마감일을 정하면 멤버들에게 납부 요청이 표시되고, 각자 토스로 보낼 수
          있습니다. <strong>지출 정산과는 다른 장부</strong>라 회비를 걷어도 정산 금액은
          움직이지 않습니다.
        </p>

        <input
          value={title}
          onChange={(e) => setTitle(e.target.value.slice(0, 60))}
          placeholder="회비 제목 (예: 8월 회비)"
          className={INPUT_CLASS}
          aria-label="회비 제목"
          autoFocus
        />

        {/*
          금액은 **한 줄을 혼자 쓴다.** 전에는 마감일과 2열로 나란히 놓여 `INPUT_CLASS`
          (16px)를 썼고, 같은 화면의 다른 금액 입력칸(`보낸 돈`, 24px)과 8px 달랐다.
          이 폼이 묻는 주인공은 금액이다 (`AMOUNT_INPUT_CLASS` 주석).
        */}
        <input
          value={amountText}
          onChange={(e) => setAmountText(e.target.value.replace(/[^\d]/g, '').slice(0, 12))}
          inputMode="numeric"
          placeholder="0"
          className={AMOUNT_INPUT_CLASS}
          aria-label="1인당 금액"
        />
        <input
          type="date"
          value={dueDate}
          onChange={(e) => setDueDate(e.target.value)}
          className={INPUT_CLASS}
          aria-label="납부 마감일"
        />
        <p className="px-1 text-caption text-(--color-ink-soft)">
          마감일은 비워도 됩니다. 지나도 계속 걷을 수 있고, 화면에 "며칠 지남" 으로 표시됩니다.
        </p>

        {/* ── 납부 대상자 ── */}
        <div>
          <div className="flex items-baseline justify-between pb-1.5">
            <p className="text-caption font-medium text-(--color-ink-soft)">
              납부 대상자 {targets.length}명
            </p>
            <Button
              variant="link"
              size="sm"
              onClick={() =>
                setTargets(targets.length === members.length ? [] : members.map((m) => m.userId))
              }
              className="px-1.5 py-0.5 text-caption"
            >
              {targets.length === members.length ? '전체 해제' : '전체 선택'}
            </Button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {members.map((m) => (
              <Button
                key={m.userId}
                variant="tonal"
                size="sm"
                selected={targets.includes(m.userId)}
                onClick={() => toggle(m.userId)}
                className={`text-meta ${targets.includes(m.userId) ? '' : 'line-through'}`}
              >
                {m.displayName}
                {m.userId === myUserId ? ' (나)' : ''}
              </Button>
            ))}
          </div>
        </div>

        {/* ── 수령 방식 ── */}
        <div>
          <p className="px-1 pb-1.5 text-caption font-medium text-(--color-ink-soft)">
            회비 수령 방식
          </p>
          <div className="flex flex-wrap gap-1.5">
            <Button
              variant="tonal"
              size="sm"
              selected={source === 'pot'}
              onClick={() => setSource('pot')}
              className="text-caption"
            >
              <Icon name="bank" size={14} /> 모임통장
            </Button>
            <Button
              variant="tonal"
              size="sm"
              selected={source === 'member'}
              onClick={() => setSource('member')}
              className="text-caption"
            >
              <Icon name="user" size={14} /> 내 계좌
            </Button>
            <Button
              variant="tonal"
              size="sm"
              selected={source === 'custom'}
              onClick={() => setSource('custom')}
              className="text-caption"
            >
              + 전용 계좌 입력
            </Button>
          </div>

          {source === 'pot' && (
            <p className="px-1 pt-1.5 text-caption leading-relaxed text-(--color-ink-soft)">
              {pot ? (
                <>
                  {pot.label} · {pot.bankName} · 예금주 {pot.holderName}
                </>
              ) : (
                <span className="text-(--color-minus)">
                  모임통장이 등록되지 않았습니다. 위의 [+ 모임통장] 에서 먼저 등록해 주세요.
                </span>
              )}
            </p>
          )}

          {source === 'member' && (
            <p className="px-1 pt-1.5 text-caption leading-relaxed text-(--color-ink-soft)">
              {myAccountRegistered ? (
                '설정에 등록한 내 송금받을 계좌로 받습니다.'
              ) : (
                <span className="text-(--color-minus)">
                  내 송금받을 계좌가 없습니다. 설정 → 송금받을 계좌에 등록하거나 전용 계좌를
                  입력해 주세요.
                </span>
              )}
            </p>
          )}

          {source === 'custom' && (
            <div className="space-y-2 pt-2">
              <BankPicker value={bankName} onChange={setBankName} />
              <input
                value={accountNo}
                onChange={(e) => setAccountNo(e.target.value.replace(/[^\d-]/g, '').slice(0, 25))}
                inputMode="numeric"
                placeholder="계좌번호 (숫자만)"
                className={INPUT_CLASS}
                aria-label="계좌번호"
              />
              <input
                value={holderName}
                onChange={(e) => setHolderName(e.target.value.slice(0, 30))}
                placeholder="예금주"
                className={INPUT_CLASS}
                aria-label="예금주"
              />
              <p className="px-1 text-caption leading-relaxed text-(--color-ink-soft)">
                이 회비에만 쓰는 계좌입니다. 모임통장으로 저장하려면 위의 [+ 모임통장] 을
                쓰세요.
              </p>
            </div>
          )}
        </div>

        <input
          value={memo}
          onChange={(e) => setMemo(e.target.value.slice(0, 200))}
          placeholder="안내 메모 (선택 · 예: 숙소비 선결제분)"
          className={INPUT_CLASS}
          aria-label="안내 메모"
        />

        {/* 왜 이 숫자인지 입력 중에도 보여준다 (지출 입력 화면과 같은 방식) */}
        {amount > 0 && targets.length > 0 && (
          <p className="rounded-(--radius-control) bg-(--color-muted) px-3.5 py-2.5 text-meta">
            {targets.length}명 × <Money minor={amount} currency={baseCurrency} /> ={' '}
            <Money minor={total} currency={baseCurrency} className="font-semibold" /> 목표
          </p>
        )}

        {error && <p className="text-meta text-(--color-minus)">{error}</p>}

        <div className="flex gap-2">
          <Button
            type="submit"
            variant="primary"
            block
            state={busy ? 'loading' : 'idle'}
            loadingLabel="만드는 중…"
            disabled={!canSubmit}
          >
            회비 모으기 시작
          </Button>
          <Button variant="ghost" onClick={onDone} className="text-meta">
            취소
          </Button>
        </div>
        {/*
          만든 뒤에 금액·대상자를 못 고치는 조건을 **미리** 알린다. 누군가 보낸 다음에
          알게 되면 그때는 새로 만드는 수밖에 없다.
        */}
        <p className="text-caption leading-relaxed text-(--color-ink-soft)">
          만든 뒤에도 제목·마감일·메모는 고칠 수 있습니다. <strong>금액·대상자</strong>는
          아무도 보내지 않았을 때만 고칠 수 있고, <strong>수령 계좌는 고칠 수 없습니다</strong> —
          이미 보낸 사람이 옛 계좌로 보낸 상태가 되기 때문입니다.
        </p>
      </form>
    </Card>
  );
}
