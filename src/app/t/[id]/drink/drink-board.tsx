'use client';

import { Icon } from '@/components/icons';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { Button, Card, formatMinor, INPUT_CLASS, SectionTitle } from '@/components/ui';
import { todayInSeoul } from '@/lib/dates';
import { Sheet } from '../plan/plan-board';
import { ShareButton } from '../share-button';

interface Member {
  userId: string;
  displayName: string;
}

interface Round {
  id: string;
  roundNo: number;
  placeName: string | null;
  drinkKind: string | null;
  amount: number | null;
  payerUserId: string | null;
  attendees: string[];
  expenseId: string | null;
  memo: string | null;
}

interface Session {
  id: string;
  label: string;
  sessionDate: string;
  createdBy: string;
  rounds: Round[];
}

interface Stat {
  userId: string;
  roundsAttended: number;
  deepestRound: number | null;
  payCount: number;
  paidTotal: number;
}

const DRINKS = ['소주', '맥주', '소맥', '막걸리', '하이볼', '와인', '위스키', '기타'];

export function DrinkBoard({
  tripId,
  baseCurrency,
  sessions,
  stats,
  members,
  canEdit,
  myUserId,
  defaultDate,
}: {
  tripId: string;
  baseCurrency: string;
  sessions: Session[];
  stats: Stat[];
  members: Member[];
  canEdit: boolean;
  myUserId: string;
  defaultDate: string | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [newSession, setNewSession] = useState(false);
  const [label, setLabel] = useState('');
  const [date, setDate] = useState(defaultDate ?? todayInSeoul());
  const [roundFor, setRoundFor] = useState<{ session: Session; round: Round | null } | null>(null);

  const nameOf = useMemo(
    () => new Map(members.map((m) => [m.userId, m.displayName])),
    [members],
  );

  const grandTotal = sessions.reduce(
    (s, sess) => s + sess.rounds.reduce((r, round) => r + (round.amount ?? 0), 0),
    0,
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

  async function addSession(event: React.FormEvent) {
    event.preventDefault();
    const ok = await call('session', `/api/trips/${tripId}/drinks`, 'POST', {
      label: label.trim(),
      sessionDate: date,
    });
    if (ok) {
      setLabel('');
      setNewSession(false);
    }
  }

  return (
    <>
      <header className="pb-4">
        <h1 className="text-heading font-bold tracking-tight">모임</h1>
        <p className="text-meta text-(--color-ink-soft)">
          {grandTotal > 0
            ? `누적 ${formatMinor(grandTotal, baseCurrency)} · 차수별 참석자만 나눠 냅니다`
            : '차수별로 참석자가 다른 걸 그대로 계산합니다'}
        </p>
      </header>

      {sessions.length === 0 && (
        <div className="py-8 text-center">
          <Icon name="utensils" size={36} className="text-(--color-ink-soft) opacity-60" />
          <p className="pt-2 text-body leading-relaxed text-(--color-ink-soft)">
            회식을 만들고 차수를 쌓아보세요.
            <br />
            금액과 결제자를 넣으면 <strong>지출로 자동 등록</strong>되고,
            <br />
            그 차수에 있던 사람만 나눠 냅니다.
          </p>
        </div>
      )}

      {sessions.map((session) => {
        const total = session.rounds.reduce((s, r) => s + (r.amount ?? 0), 0);
        const paidBy = new Map<string, number>();
        for (const r of session.rounds) {
          if (r.payerUserId && r.amount) {
            paidBy.set(r.payerUserId, (paidBy.get(r.payerUserId) ?? 0) + r.amount);
          }
        }

        return (
          <section key={session.id} className="pb-6">
            <SectionTitle
              action={
                canEdit ? (
                  // 회식·차수는 **hard delete** 다(`drinks.ts` 의 `db.delete`). 복원할 행이
                  // 남지 않으므로 스낵바 되돌리기를 붙일 수 없다 → 이 자리는 묻고 지운다.
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => {
                      if (
                        confirm(
                          `"${session.label}" 을 삭제할까요? 이 회식의 차수와 자동 등록된 지출도 함께 정리됩니다. 되돌릴 수 없습니다.`,
                        )
                      ) {
                        call(session.id, `/api/trips/${tripId}/drinks/${session.id}`, 'DELETE');
                      }
                    }}
                    className="px-1.5 py-0.5 text-caption"
                  >
                    회식 삭제
                  </Button>
                ) : undefined
              }
            >
              {session.label} · {session.sessionDate.slice(5).replace('-', '/')}
            </SectionTitle>

            <Card className="p-0">
              <ul className="divide-y divide-(--color-line)">
                {session.rounds.map((r) => (
                  <li key={r.id} className="px-4 py-3">
                    <div className="flex items-start gap-3">
                      <span className="w-8 shrink-0 pt-0.5 text-meta font-bold text-(--color-brand-ink)">
                        {r.roundNo}차
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-body">
                          {r.placeName || '장소 미정'}
                          {r.drinkKind && (
                            <span className="pl-1.5 text-caption text-(--color-ink-soft)">
                              {r.drinkKind}
                            </span>
                          )}
                        </p>
                        <p className="text-caption text-(--color-ink-soft)">
                          {r.attendees.length}명
                          {r.amount && r.attendees.length > 0
                            ? ` · 1인 ${formatMinor(Math.floor(r.amount / r.attendees.length), baseCurrency)}`
                            : ''}
                          {r.payerUserId ? ` · ${nameOf.get(r.payerUserId) ?? '?'} 결제` : ''}
                          {r.amount && !r.payerUserId ? ' · 결제자 미정' : ''}
                        </p>
                        <p className="pt-0.5 text-caption text-(--color-ink-soft)">
                          {r.attendees.map((a) => nameOf.get(a) ?? '?').join(', ')}
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="tnum text-body font-semibold">
                          {r.amount != null ? formatMinor(r.amount, baseCurrency) : '—'}
                        </p>
                        {r.expenseId && (
                          <p className="text-caption text-(--color-plus)">지출 등록됨</p>
                        )}
                      </div>
                    </div>

                    {canEdit && (
                      <div className="flex gap-1 pt-1.5 pl-11">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setRoundFor({ session, round: r })}
                          className="px-2.5 py-1 text-caption"
                        >
                          수정
                        </Button>
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() => {
                            if (confirm(`${r.roundNo}차를 삭제할까요? 되돌릴 수 없습니다.`)) {
                              call(
                                r.id,
                                `/api/trips/${tripId}/drinks/rounds/${r.id}`,
                                'DELETE',
                              );
                            }
                          }}
                          className="px-2.5 py-1 text-caption"
                        >
                          삭제
                        </Button>
                      </div>
                    )}
                  </li>
                ))}

                {session.rounds.length > 0 && (
                  <li className="px-4 py-3">
                    <div className="flex justify-between text-meta">
                      <span className="text-(--color-ink-soft)">누적</span>
                      <span className="tnum font-semibold">
                        {formatMinor(total, baseCurrency)}
                      </span>
                    </div>
                    {paidBy.size > 0 && (
                      <p className="pt-0.5 text-caption text-(--color-ink-soft)">
                        결제:{' '}
                        {[...paidBy]
                          .sort((a, b) => b[1] - a[1])
                          .map(
                            ([u, amt]) =>
                              `${nameOf.get(u) ?? '?'} ${formatMinor(amt, baseCurrency)}`,
                          )
                          .join(' · ')}
                      </p>
                    )}
                  </li>
                )}
              </ul>

              {canEdit && (
                <div className="border-t border-(--color-line) p-2">
                  <Button
                    variant="tonal"
                    block
                    onClick={() => setRoundFor({ session, round: null })}
                    className="py-2.5 text-meta"
                  >
                    + {session.rounds.length + 1}차 추가
                  </Button>
                </div>
              )}
            </Card>
          </section>
        );
      })}

      {canEdit && (
        <section className="pb-6">
          {!newSession ? (
            <Button variant="primary" size="lg" block onClick={() => setNewSession(true)}>
              + 회식 만들기
            </Button>
          ) : (
            <Card>
              <form onSubmit={addSession} className="space-y-3">
                <input
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="회식 이름 (예: 2일차 회식)"
                  maxLength={60}
                  required
                  autoFocus
                  className={inputClass}
                />
                <input
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  required
                  className={inputClass}
                />
                <div className="flex gap-2">
                  <Button variant="ghost" onClick={() => setNewSession(false)}>
                    취소
                  </Button>
                  <Button
                    type="submit"
                    variant="primary"
                    state={busy === 'session' ? 'loading' : 'idle'}
                    loadingLabel="만드는 중…"
                    disabled={busy !== null || label.trim().length === 0}
                    className="flex-1"
                  >
                    만들기
                  </Button>
                </div>
              </form>
            </Card>
          )}
        </section>
      )}

      {stats.length > 0 && stats.some((s) => s.roundsAttended > 0) && (
        <section className="pb-6">
          <SectionTitle>기록</SectionTitle>
          <Card className="p-0">
            <ul className="divide-y divide-(--color-line)">
              {stats
                .filter((s) => s.roundsAttended > 0)
                .map((s, i) => (
                  <li
                    key={s.userId}
                    className="flex items-center gap-3 px-4 py-2.5 text-body"
                  >
                    <span className="w-5 shrink-0 text-meta text-(--color-ink-soft)">
                      {/* 금·은·동을 아이콘 하나로 뭉뚱그리지 않는다 — 1위만 표시하고 나머지는 숫자다 */}
                      {i === 0 ? (
                        <Icon name="medal" size={16} className="text-(--color-brand-ink)" />
                      ) : (
                        i + 1
                      )}
                    </span>
                    <span className="min-w-0 flex-1 truncate">
                      {nameOf.get(s.userId) ?? '?'}
                      {s.userId === myUserId && (
                        <span className="pl-1 text-caption text-(--color-ink-soft)">나</span>
                      )}
                    </span>
                    <span className="shrink-0 text-right text-caption text-(--color-ink-soft)">
                      {s.roundsAttended}차 참석
                      {s.deepestRound ? ` · 최종 ${s.deepestRound}차` : ''}
                      {s.payCount > 0
                        ? ` · ${s.payCount}번 ${formatMinor(s.paidTotal, baseCurrency)} 결제`
                        : ''}
                    </span>
                  </li>
                ))}
            </ul>
          </Card>
          <p className="px-1 pt-2 text-caption leading-relaxed text-(--color-ink-soft)">
            정산과 같은 데이터를 씁니다. 차수별 지출은 지출·정산 화면에도 그대로 반영됩니다.
          </p>
        </section>
      )}

      {sessions.length > 0 && (
        <div className="flex pb-4">
          <ShareButton tripId={tripId} kind="drink" label="차수 정산 공유" />
        </div>
      )}

      {error && <p className="pb-4 text-center text-body text-(--color-minus)">{error}</p>}

      {roundFor && (
        <RoundSheet
          tripId={tripId}
          baseCurrency={baseCurrency}
          members={members}
          myUserId={myUserId}
          session={roundFor.session}
          round={roundFor.round}
          onClose={() => setRoundFor(null)}
          onSaved={() => {
            setRoundFor(null);
            router.refresh();
          }}
        />
      )}
    </>
  );
}

/* ────────────────────────── 차수 입력 ────────────────────────── */

function RoundSheet({
  tripId,
  baseCurrency,
  members,
  myUserId,
  session,
  round,
  onClose,
  onSaved,
}: {
  tripId: string;
  baseCurrency: string;
  members: Member[];
  myUserId: string;
  session: Session;
  round: Round | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const roundNo = round?.roundNo ?? session.rounds.length + 1;
  // 직전 차수 참석자를 자동 승계한다 — 빠진 사람만 눌러서 빼는 게 입력이 훨씬 빠르다
  const previous = session.rounds.at(-1);
  const initialAttendees =
    round?.attendees ?? previous?.attendees ?? members.map((m) => m.userId);

  const [placeName, setPlaceName] = useState(round?.placeName ?? '');
  const [drinkKind, setDrinkKind] = useState(round?.drinkKind ?? '');
  const [amountText, setAmountText] = useState(round?.amount != null ? String(round.amount) : '');
  const [payer, setPayer] = useState(round?.payerUserId ?? '');
  const [attendees, setAttendees] = useState<string[]>(initialAttendees);
  const [memo, setMemo] = useState(round?.memo ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const amount = Number(amountText.replace(/[^\d]/g, '')) || 0;
  const perPerson = attendees.length > 0 ? Math.floor(amount / attendees.length) : 0;
  const remainder = attendees.length > 0 ? amount - perPerson * attendees.length : 0;

  const toggle = (userId: string) =>
    setAttendees((a) => (a.includes(userId) ? a.filter((x) => x !== userId) : [...a, userId]));

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body = {
        placeName: placeName.trim() || null,
        drinkKind: drinkKind || null,
        amount: amount > 0 ? amount : null,
        payerUserId: payer || null,
        attendees,
        memo: memo.trim() || null,
      };
      const res = await fetch(
        round
          ? `/api/trips/${tripId}/drinks/rounds/${round.id}`
          : `/api/trips/${tripId}/drinks/${session.id}/rounds`,
        {
          method: round ? 'PATCH' : 'POST',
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
    <Sheet title={`${session.label} · ${roundNo}차`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <input
          value={placeName}
          onChange={(e) => setPlaceName(e.target.value)}
          placeholder="장소 (예: 고기집)"
          maxLength={120}
          autoFocus
          className={inputClass}
        />

        <div className="flex flex-wrap gap-1.5">
          {DRINKS.map((d) => (
            <Button
              key={d}
              variant="tonal"
              size="sm"
              selected={drinkKind === d}
              onClick={() => setDrinkKind(drinkKind === d ? '' : d)}
              className="text-meta"
            >
              {d}
            </Button>
          ))}
        </div>

        <div>
          <input
            value={amountText}
            onChange={(e) => setAmountText(e.target.value.replace(/[^\d]/g, ''))}
            inputMode="numeric"
            placeholder="0"
            className="w-full rounded-(--radius-control) border border-(--color-control-line) bg-(--color-card) px-3.5 py-4 text-right text-amount font-bold tnum outline-none focus:border-(--color-brand)"
          />
          <p className="pt-1 text-right text-caption text-(--color-ink-soft)">
            비워두면 차수만 기록됩니다 (지출로 올라가지 않음)
          </p>
        </div>

        <div>
          <p className="pb-1.5 text-caption font-medium text-(--color-ink-soft)">결제한 사람</p>
          <div className="flex flex-wrap gap-1.5">
            {members.map((m) => (
              <Button
                key={m.userId}
                // 결제자는 한 명만 — 지출 화면과 같은 규칙(꽉 찬 색)
                variant={payer === m.userId ? 'primary' : 'tonal'}
                size="sm"
                selected={payer === m.userId}
                onClick={() => setPayer(payer === m.userId ? '' : m.userId)}
                className="text-meta"
              >
                {m.displayName}
                {m.userId === myUserId ? ' (나)' : ''}
              </Button>
            ))}
          </div>
        </div>

        <div>
          <div className="flex items-baseline justify-between pb-1.5">
            <p className="text-caption font-medium text-(--color-ink-soft)">
              이 차수 참석자 {attendees.length}명
            </p>
            <span className="text-caption text-(--color-ink-soft)">
              {previous && !round ? '직전 차수에서 승계됨' : ''}
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {members.map((m) => (
              <Button
                key={m.userId}
                variant="tonal"
                size="sm"
                selected={attendees.includes(m.userId)}
                onClick={() => toggle(m.userId)}
                className={`text-meta ${attendees.includes(m.userId) ? '' : 'line-through'}`}
              >
                {m.displayName}
              </Button>
            ))}
          </div>
        </div>

        {amount > 0 && attendees.length > 0 && (
          <p className="rounded-(--radius-control) bg-(--color-muted) px-3.5 py-2.5 text-meta">
            {attendees.length}명 ÷ {formatMinor(amount, baseCurrency)} ={' '}
            <span className="font-semibold">{formatMinor(perPerson, baseCurrency)}</span>씩
            {remainder > 0 && ` · 잔여 ${remainder}은 결제자 우선 부담`}
            {!payer && ' · 결제자를 지정하면 지출로 등록됩니다'}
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

        <Button
          type="submit"
          variant="primary"
          size="lg"
          block
          state={busy ? 'loading' : error ? 'error' : 'idle'}
          loadingLabel="저장 중…"
          disabled={attendees.length === 0}
        >
          저장
        </Button>
      </form>
    </Sheet>
  );
}

const inputClass = INPUT_CLASS;
