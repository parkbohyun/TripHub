'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { Icon, type IconName } from '@/components/icons';
import { useUndoableDelete } from '@/components/snackbar';
import { Button, Card, formatMinor, INPUT_CLASS, SectionTitle } from '@/components/ui';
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

const KINDS = [
  { value: 'stay', label: '숙소', icon: 'bed' },
  { value: 'flight', label: '항공', icon: 'plane' },
  { value: 'train', label: '기차', icon: 'train' },
  { value: 'bus', label: '버스', icon: 'bus' },
  { value: 'car', label: '렌터카', icon: 'car' },
  { value: 'ticket', label: '티켓', icon: 'ticket' },
  { value: 'etc', label: '기타', icon: 'dot' },
] as const satisfies readonly { value: string; label: string; icon: IconName }[];

const KIND_MAP = Object.fromEntries(KINDS.map((k) => [k.value, k]));

export function BookingBoard({
  tripId,
  baseCurrency,
  bookings,
  links,
  members,
  canEdit,
  isOwner,
  myUserId,
}: {
  tripId: string;
  baseCurrency: string;
  bookings: Booking[];
  links: LinkRow[];
  members: Member[];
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

  const nameOf = useMemo(
    () => new Map(members.map((m) => [m.userId, m.displayName])),
    [members],
  );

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

                  <div className="flex flex-wrap gap-1.5 border-t border-(--color-line) pt-2">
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
  myUserId,
  booking,
  onClose,
  onSaved,
}: {
  tripId: string;
  baseCurrency: string;
  members: Member[];
  myUserId: string;
  booking: Booking | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState({
    kind: booking?.kind ?? 'stay',
    name: booking?.name ?? '',
    checkIn: toLocalInput(booking?.checkIn ?? null),
    checkOut: toLocalInput(booking?.checkOut ?? null),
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
          </div>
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

function fmtDateTime(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** datetime-local 입력값은 로컬 시각 문자열이어야 한다 (ISO 를 그대로 넣으면 비어 보인다) */
function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}
