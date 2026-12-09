'use client';

import { Icon, type IconName } from '@/components/icons';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { useUndoableDelete } from '@/components/snackbar';
import { Button, Card, FOCUS_RING, INPUT_CLASS, SectionTitle } from '@/components/ui';
import { ShareButton } from '../share-button';

interface Item {
  id: string;
  name: string;
  qty: number;
  category: string | null;
  isShared: boolean;
  assignee: string | null;
  checked: boolean;
  checkedBy: string | null;
  createdBy: string;
}

interface Member {
  userId: string;
  displayName: string;
}

export function PackBoard({
  tripId,
  items,
  members,
  canEdit,
  isOwner,
  myUserId,
}: {
  tripId: string;
  items: Item[];
  members: Member[];
  canEdit: boolean;
  isOwner: boolean;
  myUserId: string;
}) {
  const router = useRouter();
  const deleteWithUndo = useUndoableDelete();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [shared, setShared] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  /** 수량 직접 입력 중인 값. 펼친 항목이 하나뿐이라 단일 상태로 충분하다. */
  const [qtyDraft, setQtyDraft] = useState('');

  const nameOf = useMemo(
    () => new Map(members.map((m) => [m.userId, m.displayName])),
    [members],
  );

  const sharedItems = items.filter((i) => i.isShared);
  const personalItems = items.filter((i) => !i.isShared);
  const doneCount = items.filter((i) => i.checked).length;

  async function call(key: string, url: string, method: string, body?: unknown) {
    setBusy(key);
    setError(null);
    try {
      const res = await fetch(url, {
        method,
        ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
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
   * 삭제는 묻지 않고 바로 하고 4초간 되돌릴 수 있게 한다.
   * 펼쳐둔 편집 영역은 닫는다 — 지워진 항목의 메뉴가 열린 채로 남으면 안 된다.
   */
  async function remove(item: Item) {
    setEditing(null);
    await deleteWithUndo({
      deleteUrl: `/api/trips/${tripId}/packing/${item.id}`,
      restoreUrl: `/api/trips/${tripId}/packing/${item.id}/restore`,
      message: `"${item.name}" 을 삭제했습니다`,
    });
  }

  async function add(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    const ok = await call('add', `/api/trips/${tripId}/packing`, 'POST', {
      name: trimmed,
      isShared: shared,
    });
    if (ok) setName('');
  }

  return (
    <>
      <header className="pb-4">
        <h1 className="text-heading font-bold tracking-tight">준비물</h1>
        <p className="text-meta text-(--color-ink-soft)">
          {items.length === 0
            ? '공용은 담당자를 정하고, 개인은 각자 챙깁니다'
            : `${doneCount}/${items.length} 완료`}
        </p>
      </header>

      {items.length > 0 && (
        <div className="mb-5 h-1.5 overflow-hidden rounded-full bg-(--color-muted)">
          <div
            className="h-full bg-(--color-plus) transition-all"
            style={{ width: `${(doneCount / items.length) * 100}%` }}
          />
        </div>
      )}

      <Group
        title={`공용 ${sharedItems.length > 0 ? `(${sharedItems.length})` : ''}`}
        hint="누구 하나만 챙기면 되는 것 — 담당자를 정해두면 서로 미루지 않습니다"
        items={sharedItems}
      />
      <Group
        title={`개인 ${personalItems.length > 0 ? `(${personalItems.length})` : ''}`}
        hint="각자 챙기는 것 — 여권, 충전기 같은 것"
        items={personalItems}
      />

      {canEdit && (
        <form onSubmit={add} className="pt-2">
          <div className="flex gap-2">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={shared ? '공용 준비물 추가' : '개인 준비물 추가'}
              maxLength={60}
              className={`min-w-0 flex-1 ${INPUT_CLASS}`}
            />
            <Button
              type="submit"
              variant="primary"
              state={busy === 'add' ? 'loading' : 'idle'}
              disabled={busy !== null || name.trim().length === 0}
            >
              추가
            </Button>
          </div>
          <div className="flex gap-1.5 pt-2">
            {(
              [
                [false, '개인'],
                [true, '공용'],
              ] as const
            ).map(([value, label]) => (
              <Button
                key={label}
                variant="tonal"
                size="sm"
                selected={shared === value}
                onClick={() => setShared(value)}
                className="py-1.5 text-caption"
              >
                {label}
              </Button>
            ))}
          </div>
        </form>
      )}

      <div className="flex pt-4">
        <ShareButton tripId={tripId} kind="pack" label="준비물 공유" />
      </div>

      {error && <p className="pt-4 text-center text-body text-(--color-minus)">{error}</p>}
    </>
  );

  /**
   * 수량 조절. − / + 와 직접 입력을 함께 둔다.
   * 3개는 버튼이 편하고 12개는 입력이 편하다 — 둘 중 하나만 있으면 반드시 불편해진다.
   */
  function QtyStepper({ item }: { item: Item }) {
    const MIN = 1;
    const MAX = 999;
    const clamp = (n: number) => Math.min(MAX, Math.max(MIN, n));
    const url = `/api/trips/${tripId}/packing/${item.id}`;

    const save = (next: number) => {
      const value = clamp(next);
      setQtyDraft(String(value));
      if (value !== item.qty) call(item.id, url, 'PATCH', { qty: value });
    };

    const commitDraft = () => {
      const digits = qtyDraft.replace(/[^\d]/g, '');
      // 비우고 벗어나면 원래 값으로 되돌린다 (0이나 빈 수량은 의미가 없다)
      save(digits === '' ? item.qty : Number(digits));
    };

    return (
      <div className="flex items-center gap-0.5 rounded-(--radius-chip) bg-(--color-muted) px-1">
        <span className="px-1 text-caption text-(--color-ink-soft)">수량</span>
        <button
          type="button"
          aria-label="수량 줄이기"
          disabled={busy !== null || item.qty <= MIN}
          onClick={() => save(item.qty - 1)}
          className={`rounded-(--radius-chip) px-1.5 py-1 text-meta leading-none text-(--color-ink-soft) disabled:opacity-30 ${FOCUS_RING}`}
        >
          −
        </button>
        <input
          value={qtyDraft}
          onChange={(e) => setQtyDraft(e.target.value.replace(/[^\d]/g, '').slice(0, 3))}
          onBlur={commitDraft}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              e.currentTarget.blur();
            }
          }}
          inputMode="numeric"
          aria-label="수량"
          // 칩 안이라도 16px 이다 — 그보다 작으면 iOS 가 탭할 때 화면을 확대한다 (layout.tsx viewport)
          className="w-9 bg-transparent py-1 text-center text-input leading-none tnum outline-none"
        />
        <button
          type="button"
          aria-label="수량 늘리기"
          disabled={busy !== null || item.qty >= MAX}
          onClick={() => save(item.qty + 1)}
          className={`rounded-(--radius-chip) px-1.5 py-1 text-meta leading-none text-(--color-ink-soft) disabled:opacity-30 ${FOCUS_RING}`}
        >
          ＋
        </button>
      </div>
    );
  }

  function Group({
    title,
    hint,
    items: list,
  }: {
    title: string;
    hint: string;
    items: Item[];
  }) {
    return (
      <section className="pb-5">
        <SectionTitle>{title}</SectionTitle>
        {list.length === 0 ? (
          <p className="px-1 text-caption leading-relaxed text-(--color-ink-soft)">{hint}</p>
        ) : (
          <Card className="divide-y divide-(--color-line) p-0">
            {list.map((item) => (
              <div key={item.id} className="px-3 py-2.5">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    disabled={!canEdit || busy !== null}
                    onClick={() =>
                      call(item.id, `/api/trips/${tripId}/packing/${item.id}`, 'PATCH', {
                        checked: !item.checked,
                      })
                    }
                    aria-label={item.checked ? '체크 해제' : '체크'}
                    // 체크박스는 `Button` 으로 바꾸지 않는다 — 생김새가 버튼이 아니고
                    // 상태를 색으로만 말한다. 포커스 표시만 공통으로 가져온다.
                    aria-pressed={item.checked}
                    className={`flex size-6 shrink-0 items-center justify-center rounded-(--radius-chip) border text-meta ${FOCUS_RING} active:scale-[0.97] disabled:opacity-50 ${
                      item.checked
                        ? 'border-(--color-plus) bg-(--color-plus) text-(--color-on-plus)'
                        : 'border-(--color-control-line)'
                    }`}
                  >
                    {item.checked && <Icon name="check" size={14} strokeWidth={2.5} />}
                  </button>

                  <div className="min-w-0 flex-1">
                    <p
                      className={`truncate text-body ${
                        item.checked ? 'text-(--color-ink-soft) line-through' : ''
                      }`}
                    >
                      {item.name}
                      {item.qty > 1 && (
                        <span className="pl-1 text-caption text-(--color-ink-soft)">
                          ×{item.qty}
                        </span>
                      )}
                    </p>
                    <p className="text-caption text-(--color-ink-soft)">
                      {[
                        item.isShared && item.assignee
                          ? `담당 ${nameOf.get(item.assignee) ?? '?'}`
                          : item.isShared
                            ? '담당 미정'
                            : null,
                        item.checked && item.checkedBy
                          ? `${nameOf.get(item.checkedBy) ?? '?'} 확인`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>

                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => {
                        const next = editing === item.id ? null : item.id;
                        setEditing(next);
                        // 펼칠 때 현재 수량을 입력창 초기값으로 넣는다
                        setQtyDraft(next ? String(item.qty) : '');
                      }}
                      className={`shrink-0 rounded-(--radius-chip) px-2 py-1 text-caption text-(--color-ink-soft) ${FOCUS_RING}`}
                      aria-expanded={editing === item.id}
                    >
                      {editing === item.id ? '닫기' : '⋯'}
                    </button>
                  )}
                </div>

                {editing === item.id && canEdit && (
                  <div className="space-y-2 pt-2.5 pl-9">
                    {item.isShared && (
                      <div className="flex flex-wrap gap-1.5">
                        <span className="py-1.5 text-caption text-(--color-ink-soft)">담당</span>
                        {members.map((m) => (
                          <Button
                            key={m.userId}
                            variant="tonal"
                            size="sm"
                            selected={item.assignee === m.userId}
                            onClick={() =>
                              call(item.id, `/api/trips/${tripId}/packing/${item.id}`, 'PATCH', {
                                assignee: item.assignee === m.userId ? null : m.userId,
                              })
                            }
                            className="px-2.5 py-1 text-caption"
                          >
                            {m.displayName}
                          </Button>
                        ))}
                      </div>
                    )}
                    <div className="flex gap-1.5">
                      <Button
                        variant="tonal"
                        size="sm"
                        onClick={() =>
                          call(item.id, `/api/trips/${tripId}/packing/${item.id}`, 'PATCH', {
                            isShared: !item.isShared,
                          })
                        }
                        className="px-2.5 py-1 text-caption"
                      >
                        {item.isShared ? '개인으로' : '공용으로'}
                      </Button>
                      <QtyStepper item={item} />
                      {(isOwner || item.createdBy === myUserId) && (
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() => remove(item)}
                          className="px-2.5 py-1 text-caption"
                        >
                          삭제
                        </Button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </Card>
        )}
      </section>
    );
  }
}
