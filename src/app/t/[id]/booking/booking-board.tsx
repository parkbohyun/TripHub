'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { Icon } from '@/components/icons';
import { useUndoableDelete } from '@/components/snackbar';
import {
  BOOKING_KIND_MAP,
  BOOKING_KINDS,
  Button,
  Card,
  formatMinor,
  INPUT_CLASS,
  SectionTitle,
} from '@/components/ui';
import { fmtDateTime, toLocalDateTimeInput } from '@/lib/dates';
import { Sheet } from '../plan/plan-board';
import { ShareButton } from '../share-button';

interface Booking {
  id: string;
  kind: string;
  name: string;
  checkIn: string | null;
  checkOut: string | null;
  address: string | null;
  confirmNo: string | null;
  url: string | null;
  amount: number | null;
  currency: string | null;
  payerUserId: string | null;
  expenseId: string | null;
  memo: string | null;
  /**
   * 일정 화면에서 적은 예약이면 그 일정 (0022).
   *
   * 보여주는 이유: 여기서 지우면 **그 일정의 예약 칸도 비워진다.** 어디서 온
   * 예약인지 모르면 "일정에 적었는데 왜 없어졌지" 가 된다.
   */
  itemId: string | null;
  createdBy: string;
}

interface LinkRow {
  id: string;
  url: string;
  title: string | null;
  kind: string | null;
  addedBy: string;
}

interface Member {
  userId: string;
  displayName: string;
}

/**
 * 모임통장 (0019) — **사람이 아니다.** `userId` 는 통장의 장부상 계정이고,
 * 결제자 자리에 들어갈 수 있다. 예약비를 통장에서 낸 경우가 실제로 흔한데
 * (숙소·항공을 회비로 먼저 결제) 전에는 고를 수 없어서 결제자를 비워두거나
 * 담당자 개인 이름으로 적어야 했다 — 후자는 그 사람 개인 잔액을 틀어뜨린다.
 */
interface PotOption {
  userId: string;
  label: string;
}

/** 종류 목록은 일정 화면과 **공유한다** (`BOOKING_KINDS` 주석 — 0022) */
const KINDS = BOOKING_KINDS;
const KIND_MAP = BOOKING_KIND_MAP;

export function BookingBoard({
  tripId,
  baseCurrency,
  bookings,
  links,
  members,
  pot,
  canEdit,
  isOwner,
  myUserId,
}: {
  tripId: string;
  baseCurrency: string;
  bookings: Booking[];
  links: LinkRow[];
  members: Member[];
  /** 등록돼 있으면 결제자로 고를 수 있다 (0022) */
  pot: PotOption | null;
  canEdit: boolean;
  isOwner: boolean;
  myUserId: string;
}) {
  const router = useRouter();
  const deleteWithUndo = useUndoableDelete();
  const [editing, setEditing] = useState<Booking | 'new' | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkTitle, setLinkTitle] = useState('');

  /** **통장도 넣는다** — 결제자가 통장이면 `?` 로 보이던 자리다 (0022) */
  const nameOf = useMemo(() => {
    const map = new Map(members.map((m) => [m.userId, m.displayName]));
    if (pot) map.set(pot.userId, pot.label);
    return map;
  }, [members, pot]);

  async function call(key: string, url: string, method: string, body?: unknown) {
    setBusy(key);
    setError(null);
    try {
      const res = await fetch(url, {
        method,
        ...(body
          ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
          : {}),
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        setError(data.error ?? '처리하지 못했습니다');
        return false;
      }
      router.refresh();
      return true;
    } catch {
      setError('네트워크 상태를 확인해 주세요');
      return false;
    } finally {
      setBusy(null);
    }
  }

  /**
   * 예약 삭제 — 묻지 않고 지우고 4초간 되돌린다.
   * 승격된 지출은 그대로 남는다(`deleteBooking` 주석) — 그래서 문구에 그 사실을 적는다.
   */
  async function remove(b: Booking) {
    await deleteWithUndo({
      deleteUrl: `/api/trips/${tripId}/bookings/${b.id}`,
      restoreUrl: `/api/trips/${tripId}/bookings/${b.id}/restore`,
      message: b.expenseId
        ? `"${b.name}" 예약을 삭제했습니다 (지출은 남습니다)`
        : `"${b.name}" 예약을 삭제했습니다`,
    });
  }

  async function addLink(event: React.FormEvent) {
    event.preventDefault();
    const ok = await call('link', `/api/trips/${tripId}/links`, 'POST', {
      url: linkUrl.trim(),
      title: linkTitle.trim() || null,
    });
    if (ok) {
      setLinkUrl('');
      setLinkTitle('');
    }
  }

  return (
    <>
      <header className="pb-4">
        <h1 className="text-heading font-bold tracking-tight">예약 · 링크</h1>
        <p className="text-meta text-(--color-ink-soft)">
          예약은 금액과 결제자를 넣으면 지출로 바로 올릴 수 있습니다
        </p>
      </header>

      <section className="pb-6">
        <SectionTitle>예약 {bookings.length > 0 ? `(${bookings.length})` : ''}</SectionTitle>
        {bookings.length === 0 ? (
          <p className="px-1 text-caption leading-relaxed text-(--color-ink-soft)">
            숙소·항공·티켓의 예약번호와 체크인 시각을 여기 모아두면 현장에서 찾기 쉽습니다.
          </p>
        ) : (
          <ul className="space-y-2">
            {bookings.map((b) => (
              <li key={b.id}>
                <Card className="space-y-2">
                  <div className="flex items-start gap-3">
                    <Icon name={KIND_MAP[b.kind]?.icon ?? "dot"} size={20} className="text-(--color-ink-soft)" />
                    <div className="min-w-0 flex-1">
                      <p className="text-body font-medium">{b.name}</p>
                      <p className="text-caption text-(--color-ink-soft)">
                        {[
                          KIND_MAP[b.kind]?.label,
                          b.checkIn ? fmtDateTime(b.checkIn) : null,
                          b.checkOut ? `→ ${fmtDateTime(b.checkOut)}` : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                      {b.address && (
                        <p className="pt-0.5 text-caption text-(--color-ink-soft)">{b.address}</p>
                      )}
                      {b.confirmNo && (
                        <p className="pt-0.5 text-meta">
                          예약번호 <span className="tnum font-medium">{b.confirmNo}</span>
                        </p>
                      )}
                    </div>
                    {b.amount != null && (
                      <div className="shrink-0 text-right">
                        <p className="tnum text-body font-semibold">
                          {formatMinor(b.amount, b.currency ?? baseCurrency)}
                        </p>
                        <p className="text-caption text-(--color-ink-soft)">
                          {b.currency ?? baseCurrency}
                          {b.payerUserId ? ` · ${nameOf.get(b.payerUserId) ?? '?'}` : ''}
                        </p>
                      </div>
                    )}
                  </div>

                  {b.memo && (
                    <p className="text-meta whitespace-pre-wrap text-(--color-ink-soft)">
                      {b.memo}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-1.5 border-t border-(--color-line) pt-2">
                    {/* 일정에서 온 예약이라는 표시 — 지우면 그 일정의 예약 칸도 비워진다 (0022) */}
                    {b.itemId && (
                      <Link
                        href={`/t/${tripId}/plan`}
                        className="flex items-center gap-1 rounded-(--radius-chip) bg-(--color-brand-soft) px-2.5 py-1.5 text-caption text-(--color-brand-ink)"
                      >
                        <Icon name="calendar" size={14} /> 일정에 있음
                      </Link>
                    )}
                    {b.url && (
                      <a
                        href={b.url}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="rounded-(--radius-chip) bg-(--color-muted) px-2.5 py-1.5 text-caption text-(--color-brand-ink)"
                      >
                        예약 페이지
                      </a>
                    )}
                    {b.expenseId ? (
                      <span className="rounded-(--radius-chip) bg-(--color-muted) px-2.5 py-1.5 text-caption text-(--color-plus)">
                        지출 등록됨 <Icon name="check" size={14} />
                      </span>
                    ) : (
                      canEdit && (
                        <Button
                          variant="tonal"
                          size="sm"
                          state={busy === b.id ? 'loading' : 'idle'}
                          disabled={busy !== null}
                          onClick={() =>
                            call(
                              b.id,
                              `/api/trips/${tripId}/bookings/${b.id}/promote`,
                              'POST',
                            )
                          }
                          className="px-2.5 py-1.5 text-caption"
                        >
                          지출로 올리기
                        </Button>
                      )
                    )}
                    {canEdit && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setEditing(b)}
                        className="px-2.5 py-1.5 text-caption"
                      >
                        수정
                      </Button>
                    )}
                    {canEdit && (isOwner || b.createdBy === myUserId) && (
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={() => remove(b)}
                        className="px-2.5 py-1.5 text-caption"
                      >
                        삭제
                      </Button>
                    )}
                  </div>
                </Card>
              </li>
            ))}
          </ul>
        )}

        {canEdit && (
          <Button
            variant="primary"
            size="lg"
            block
            onClick={() => setEditing('new')}
            className="mt-3"
          >
            + 예약 추가
          </Button>
        )}
      </section>

      <section className="pb-6">
        <SectionTitle>링크 {links.length > 0 ? `(${links.length})` : ''}</SectionTitle>
        {links.length === 0 ? (
          <p className="px-1 pb-2 text-caption leading-relaxed text-(--color-ink-soft)">
            가고 싶은 맛집·블로그 글을 모아두는 곳입니다.
          </p>
        ) : (
          <Card className="divide-y divide-(--color-line) p-0">
            {links.map((l) => (
              <div key={l.id} className="flex items-center gap-2 px-3.5 py-2.5">
                <a
                  href={l.url}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="min-w-0 flex-1"
                >
                  <p className="truncate text-body text-(--color-brand-ink)">
                    {l.title || hostOf(l.url)}
                  </p>
                  <p className="truncate text-caption text-(--color-ink-soft)">{l.url}</p>
                </a>
                {/*
                  링크는 **hard delete** 라 되돌릴 수 없다(복원할 행이 남지 않는다).
                  그래서 이 자리만은 묻고 지운다 — 되돌릴 수 없는 삭제를 묻지 않고 하는 건
                  스낵바로 메울 수 없는 종류의 손실이다.
                */}
                {canEdit && (isOwner || l.addedBy === myUserId) && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      if (confirm(`이 링크를 지울까요? 되돌릴 수 없습니다.`)) {
                        call(l.id, `/api/trips/${tripId}/links/${l.id}`, 'DELETE');
                      }
                    }}
                    className="px-2 text-caption"
                    aria-label="링크 삭제"
                  >
                    <Icon name="close" size={16} />
                  </Button>
                )}
              </div>
            ))}
          </Card>
        )}

        {canEdit && (
          <form onSubmit={addLink} className="space-y-2 pt-3">
            <input
              type="url"
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
              placeholder="https://…"
              required
              className={inputClass}
            />
            <div className="flex gap-2">
              <input
                value={linkTitle}
                onChange={(e) => setLinkTitle(e.target.value)}
                placeholder="설명 (선택)"
                maxLength={120}
                className={`${inputClass} min-w-0 flex-1`}
              />
              <Button
                type="submit"
                variant="primary"
                disabled={busy !== null || linkUrl.trim().length === 0}
              >
                추가
              </Button>
            </div>
          </form>
        )}
      </section>

      <div className="flex pb-4">
        <ShareButton tripId={tripId} kind="booking" label="예약 정보 공유" />
      </div>

      {error && <p className="pb-4 text-center text-body text-(--color-minus)">{error}</p>}

      {editing && (
        <BookingSheet
          tripId={tripId}
          baseCurrency={baseCurrency}
          members={members}
          pot={pot}
          myUserId={myUserId}
          booking={editing === 'new' ? null : editing}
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

function BookingSheet({
  tripId,
  baseCurrency,
  members,
  pot,
  myUserId,
  booking,
  onClose,
  onSaved,
}: {
  tripId: string;
  baseCurrency: string;
  members: Member[];
  pot: PotOption | null;
  myUserId: string;
  booking: Booking | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState({
    kind: booking?.kind ?? 'stay',
    name: booking?.name ?? '',
    checkIn: toLocalDateTimeInput(booking?.checkIn),
    checkOut: toLocalDateTimeInput(booking?.checkOut),
    address: booking?.address ?? '',
    confirmNo: booking?.confirmNo ?? '',
    url: booking?.url ?? '',
    amount: booking?.amount != null ? String(booking.amount) : '',
    payerUserId: booking?.payerUserId ?? '',
    memo: booking?.memo ?? '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) =>
    setForm((f) => ({ ...f, [k]: v }));

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const amount = form.amount ? Number(form.amount.replace(/[^\d]/g, '')) : null;
      const body = {
        kind: form.kind,
        name: form.name.trim(),
        checkIn: form.checkIn ? new Date(form.checkIn).toISOString() : null,
        checkOut: form.checkOut ? new Date(form.checkOut).toISOString() : null,
        address: form.address.trim() || null,
        confirmNo: form.confirmNo.trim() || null,
        url: form.url.trim() || null,
        amount,
        currency: amount != null ? baseCurrency : null,
        payerUserId: form.payerUserId || null,
        memo: form.memo.trim() || null,
      };
      const res = await fetch(
        booking
          ? `/api/trips/${tripId}/bookings/${booking.id}`
          : `/api/trips/${tripId}/bookings`,
        {
          method: booking ? 'PATCH' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
      );
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        setError(data.error ?? '저장하지 못했습니다');
        return;
      }
      onSaved();
    } catch {
      setError('네트워크 상태를 확인해 주세요');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet title={booking ? '예약 수정' : '예약 추가'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div className="flex flex-wrap gap-1.5">
          {KINDS.map((k) => (
            <Button
              key={k.value}
              variant="tonal"
              size="sm"
              selected={form.kind === k.value}
              onClick={() => set('kind', k.value)}
              className="text-meta"
            >
              <Icon name={k.icon} size={16} /> {k.label}
            </Button>
          ))}
        </div>

        <input
          value={form.name}
          onChange={(e) => set('name', e.target.value)}
          placeholder="이름 (예: 도톤보리 호텔 3박)"
          maxLength={120}
          required
          autoFocus
          className={inputClass}
        />

        <div className="grid grid-cols-2 gap-3">
          <label className="block space-y-1.5">
            <span className="text-caption text-(--color-ink-soft)">시작 (체크인)</span>
            <input
              type="datetime-local"
              value={form.checkIn}
              onChange={(e) => set('checkIn', e.target.value)}
              className={inputClass}
            />
          </label>
          <label className="block space-y-1.5">
            <span className="text-caption text-(--color-ink-soft)">종료 (체크아웃)</span>
            <input
              type="datetime-local"
              value={form.checkOut}
              onChange={(e) => set('checkOut', e.target.value)}
              className={inputClass}
            />
          </label>
        </div>

        <input
          value={form.confirmNo}
          onChange={(e) => set('confirmNo', e.target.value)}
          placeholder="예약번호 (선택)"
          maxLength={80}
          className={inputClass}
        />
        <input
          value={form.address}
          onChange={(e) => set('address', e.target.value)}
          placeholder="주소 (선택)"
          maxLength={200}
          className={inputClass}
        />
        <input
          type="url"
          value={form.url}
          onChange={(e) => set('url', e.target.value)}
          placeholder="예약 페이지 링크 (선택)"
          className={inputClass}
        />

        <div>
          <label className="block space-y-1.5">
            <span className="text-caption text-(--color-ink-soft)">
              금액 ({baseCurrency}) — 넣으면 지출로 올릴 수 있습니다
            </span>
            <input
              value={form.amount}
              onChange={(e) => set('amount', e.target.value.replace(/[^\d]/g, ''))}
              inputMode="numeric"
              placeholder="0"
              className={`${inputClass} text-right tnum`}
            />
          </label>
        </div>

        <div>
          <p className="pb-1.5 text-caption text-(--color-ink-soft)">결제한 사람 (선택)</p>
          <div className="flex flex-wrap gap-1.5">
            {members.map((m) => (
              <Button
                key={m.userId}
                // 결제자는 한 명만 — 지출 입력 화면과 같은 규칙으로 꽉 찬 색을 쓴다
                variant={form.payerUserId === m.userId ? 'primary' : 'tonal'}
                size="sm"
                selected={form.payerUserId === m.userId}
                onClick={() =>
                  set('payerUserId', form.payerUserId === m.userId ? '' : m.userId)
                }
                className="text-meta"
              >
                {m.displayName}
                {m.userId === myUserId ? ' (나)' : ''}
              </Button>
            ))}
            {/*
              **모임통장도 고를 수 있다** (0022). 숙소·항공을 회비로 먼저 결제하는 일이
              흔한데, 전에는 통장이 목록에 없어서 결제자를 비워두거나(그러면 지출로
              올릴 수 없다) 담당자 개인 이름으로 적어야 했다 — 후자는 그 사람의 개인
              잔액을 그 금액만큼 틀어뜨린다.

              사람 칩과 **같은 자리**에 둔다. 지출 입력 화면은 통장을 별도 토글로
              분리했는데(그쪽은 여러 명 분할 결제가 있어서 모드가 갈린다), 여기는
              결제자가 한 명뿐이라 한 줄에 같이 두는 것이 읽기 쉽다.
            */}
            {pot && (
              <Button
                variant={form.payerUserId === pot.userId ? 'primary' : 'tonal'}
                size="sm"
                selected={form.payerUserId === pot.userId}
                onClick={() =>
                  set('payerUserId', form.payerUserId === pot.userId ? '' : pot.userId)
                }
                className="text-meta"
              >
                <Icon name="bank" size={16} /> {pot.label}
              </Button>
            )}
          </div>
          {/*
            통장을 고른 경우에만 적는다 — 지출로 올렸을 때 누구의 잔액에도 섞이지
            않는다는 사실이 이 선택의 요점이다 (`promoteBooking` 주석).
          */}
          {pot && form.payerUserId === pot.userId && (
            <p className="pt-1.5 text-caption leading-relaxed text-(--color-ink-soft)">
              지출로 올리면 <strong>{pot.label}</strong> 자금에서 나간 것으로 기록됩니다.
              누구의 개인 잔액에도 들어가지 않습니다.
            </p>
          )}
        </div>

        <textarea
          value={form.memo}
          onChange={(e) => set('memo', e.target.value)}
          placeholder="메모 (선택)"
          rows={2}
          className={inputClass}
        />

        {error && <p className="text-body text-(--color-minus)">{error}</p>}

        <Button
          type="submit"
          variant="primary"
          size="lg"
          block
          state={busy ? 'loading' : error ? 'error' : 'idle'}
          loadingLabel="저장 중…"
          disabled={form.name.trim().length === 0}
        >
          저장
        </Button>
      </form>
    </Sheet>
  );
}

const inputClass = INPUT_CLASS;

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}
