'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { PlaceSearch } from '@/components/place-search';
import { Sheet } from '@/components/sheet';
import { useUndoableDelete } from '@/components/snackbar';
import { ShareButton } from '../share-button';
import { Icon } from '@/components/icons';
import { Button, FOCUS_RING, INPUT_CLASS, KIND_ICON, KIND_LABEL } from '@/components/ui';
import { dayLabel, tripDays } from '@/lib/dates';
import { stayLabel, staysOnDay, type StayInput } from '@/lib/stay-days';

interface Item {
  id: string;
  dayDate: string | null;
  sortKey: number;
  startTime: string | null;
  title: string;
  kind: string;
  placeName: string | null;
  placeUrl: string | null;
  /** 지도 탭이 이걸로 마커를 찍는다 — 장소를 검색해 고르면 함께 저장된다 */
  lat: number | null;
  lng: number | null;
  memo: string | null;
  createdBy: string;
}

const KINDS = ['move', 'stay', 'eat', 'see', 'play', 'etc'] as const;

interface WeatherDay {
  date: string;
  icon: string;
  label: string;
  tempMin: number;
  tempMax: number;
  rainChance: number;
  rainMm: number;
}

export function PlanBoard({
  tripId,
  startDate,
  endDate,
  destination,
  stays = [],
  items,
  canEdit,
  myUserId,
  isOwner,
  weatherDays = [],
}: {
  tripId: string;
  startDate: string | null;
  endDate: string | null;
  /** 장소 검색의 추천 검색어용 — 그 외에는 쓰지 않는다 */
  destination?: string | null;
  /** 숙소 예약 (kind='stay'). 보고 있는 날짜에 걸리는 것만 배너로 띄운다. */
  stays?: StayInput[];
  items: Item[];
  canEdit: boolean;
  myUserId: string;
  isOwner: boolean;
  weatherDays?: WeatherDay[];
}) {
  const router = useRouter();
  const deleteWithUndo = useUndoableDelete();
  const days = tripDays(startDate, endDate);
  // 기간 밖 날짜에 잡힌 항목도 버리지 않고 탭으로 보여준다
  const extraDays = [...new Set(items.map((i) => i.dayDate).filter((d): d is string => !!d))]
    .filter((d) => !days.includes(d))
    .sort();
  const allDays = [...days, ...extraDays];
  const hasUndated = items.some((i) => !i.dayDate);

  const [tab, setTab] = useState<string | null>(allDays[0] ?? null);
  const [editing, setEditing] = useState<Item | 'new' | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const visible = items
    .filter((i) => i.dayDate === tab)
    .sort((a, b) => a.sortKey - b.sortKey);

  /** 보고 있는 날짜에 걸리는 숙소 — '날짜 미정' 탭(`tab === null`)에는 띄울 게 없다 */
  const dayStays = tab ? staysOnDay(stays, tab) : [];

  async function move(item: Item, direction: -1 | 1) {
    const index = visible.findIndex((i) => i.id === item.id);
    const target = index + direction;
    if (target < 0 || target >= visible.length) return;

    // fractional index: 옮길 위치의 앞/뒤 sortKey 사이로 보낸다 (다른 행은 건드리지 않는다)
    const before = direction === 1 ? visible[target] : visible[target - 1];
    const after = direction === 1 ? visible[target + 1] : visible[target];

    setBusyId(item.id);
    try {
      await fetch(`/api/trips/${tripId}/items/${item.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          afterSortKey: before?.sortKey ?? null,
          beforeSortKey: after?.sortKey ?? null,
        }),
      });
      router.refresh();
    } finally {
      setBusyId(null);
    }
  }

  /**
   * **묻지 않고 지운다.** 대신 4초간 되돌릴 수 있다 (`useUndoableDelete`).
   * 매번 "정말 삭제할까요?" 를 띄우면 사용자는 읽지 않고 확인을 누르게 되고,
   * 그러면 대화상자는 실수를 막지 못하면서 정상 삭제만 느리게 만든다.
   */
  async function remove(item: Item) {
    setBusyId(item.id);
    try {
      await deleteWithUndo({
        deleteUrl: `/api/trips/${tripId}/items/${item.id}`,
        restoreUrl: `/api/trips/${tripId}/items/${item.id}/restore`,
        message: `"${item.title}" 을 삭제했습니다`,
      });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <>
      <header className="pb-4">
        <h1 className="text-heading font-bold tracking-tight">일정</h1>
        <p className="text-meta text-(--color-ink-soft)">
          {items.length}개 · 순서는 화살표로 옮깁니다
        </p>
      </header>

      {(allDays.length > 0 || hasUndated) && (
        <div className="-mx-5 flex gap-2 overflow-x-auto px-5 pb-4 scrollbar-none">
          {allDays.map((d, i) => (
            <Button
              key={d}
              variant="tonal"
              size="sm"
              selected={tab === d}
              onClick={() => setTab(d)}
              className="px-3.5 text-meta"
            >
              {days.includes(d) ? `${i + 1}일차 ` : ''}
              {dayLabel(d)}
            </Button>
          ))}
          {hasUndated && (
            <Button
              variant="tonal"
              size="sm"
              selected={tab === null}
              onClick={() => setTab(null)}
              className="px-3.5 text-meta"
            >
              날짜 미정
            </Button>
          )}
        </div>
      )}

      {/*
        보고 있는 날짜의 숙소. **날씨보다 위**에 둔다 — 그 날 어디서 자고 몇 시에 나가는지가
        일정 순서를 정하는 첫 제약이고, 날씨는 그 다음에 보는 정보다.
      */}
      {tab && dayStays.length > 0 && (
        <ul className="space-y-1.5 pb-3">
          {dayStays.map((s) => (
            <li
              key={s.id}
              className="flex items-center gap-2.5 rounded-(--radius-control) bg-(--color-brand-soft) px-3.5 py-2.5"
            >
              <Icon name="bed" size={18} className="text-(--color-brand-ink)" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-body font-medium">{s.name}</p>
                <p className="truncate text-caption text-(--color-ink-soft)">
                  {stayLabel(s)}
                  {s.address ? ` · ${s.address}` : ''}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}

      {(() => {
        // 선택한 날짜의 날씨 — 그날 비가 오는지가 일정 조정에 바로 쓰인다
        const w = weatherDays.find((d) => d.date === tab);
        if (!w) return null;
        const rainy = w.rainChance >= 60 || w.rainMm >= 1;
        return (
          <p className="px-1 pb-3 text-caption text-(--color-ink-soft)">
            <span aria-hidden>{w.icon}</span> {w.label} · {w.tempMin}~{w.tempMax}°
            <span className={rainy ? 'pl-1.5 font-semibold text-(--color-brand-ink)' : 'pl-1.5'}>
              강수 {w.rainChance}%{rainy ? ' — 우산 챙기세요' : ''}
            </span>
          </p>
        );
      })()}

      <ul className="space-y-2 pb-4">
        {visible.length === 0 && (
          <li className="py-10 text-center text-body text-(--color-ink-soft)">
            이 날에는 아직 일정이 없습니다
          </li>
        )}
        {visible.map((item, index) => (
          <li
            key={item.id}
            className={`rounded-(--radius-card) border border-(--color-line) bg-(--color-card) shadow-(--shadow-card) ${
              busyId === item.id ? 'opacity-50' : ''
            }`}
          >
            {/*
              **카드를 누르면 수정이 열린다.** 전에는 카드마다 `수정`·`삭제`·`▲`·`▼`
              네 개가 늘 보였고, 한 화면에 빨간 `삭제` 가 여덟 번 반복돼 목록이
              경고판처럼 보였다. 가장 안 쓰는 동작이 가장 눈에 띄는 자리를 차지한 셈이다.

              지출 목록이 이미 "줄을 누르면 상세 시트" 로 동작하므로 같은 규칙으로 맞춘다.
              삭제는 그 시트 안으로 들어간다 — 되돌릴 수 있지만 그래도 한 번 더 들어가서
              하는 동작이 맞다.

              순서 바꾸기(`▲▼`)는 남긴다. 이 화면의 주 작업이고(헤더 문구가 그렇게 안내한다),
              드래그로 바꾸는 건 모션이 아니라 입력 방식 변경이라 따로 다룬다.
            */}
            <div className="flex items-start">
              <button
                type="button"
                onClick={canEdit ? () => setEditing(item) : undefined}
                disabled={!canEdit}
                aria-label={canEdit ? `${item.title} 수정` : undefined}
                className={`flex min-w-0 flex-1 items-start gap-3 p-3.5 text-left ${FOCUS_RING} ${
                  canEdit ? 'hover:bg-(--color-muted)' : 'cursor-default'
                }`}
              >
                <Icon
                  name={KIND_ICON[item.kind] ?? 'dot'}
                  size={20}
                  className="mt-0.5 text-(--color-ink-soft)"
                />
                <span className="min-w-0 flex-1">
                  <span className="block text-body font-medium">{item.title}</span>
                  <span className="block text-caption text-(--color-ink-soft)">
                    {[item.startTime?.slice(0, 5), KIND_LABEL[item.kind], item.placeName]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                  {item.memo && (
                    <span className="block pt-1 text-meta whitespace-pre-wrap text-(--color-ink-soft)">
                      {item.memo}
                    </span>
                  )}
                </span>
              </button>

              {canEdit && (
                <div className="flex shrink-0 flex-col gap-0.5 py-2 pr-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => move(item, -1)}
                    disabled={index === 0 || busyId !== null}
                    className="min-h-9 px-2 py-0 disabled:opacity-25"
                    aria-label="위로"
                  >
                    <Icon name="chevronUp" size={16} />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => move(item, 1)}
                    disabled={index === visible.length - 1 || busyId !== null}
                    className="min-h-9 px-2 py-0 disabled:opacity-25"
                    aria-label="아래로"
                  >
                    <Icon name="chevronDown" size={16} />
                  </Button>
                </div>
              )}
            </div>

            {/* 링크는 카드 밖으로 뺀다 — 버튼 안에 링크를 넣으면 유효하지 않은 마크업이다 */}
            {item.placeUrl && (
              <a
                href={item.placeUrl}
                target="_blank"
                rel="noreferrer noopener"
                className={`mx-3.5 mb-3 inline-block text-caption text-(--color-brand-ink) underline ${FOCUS_RING}`}
              >
                링크 열기
              </a>
            )}
          </li>
        ))}
      </ul>

      {canEdit && (
        <Button variant="primary" size="lg" block onClick={() => setEditing('new')}>
          + 일정 추가
        </Button>
      )}

      <div className="flex pt-3">
        <ShareButton tripId={tripId} kind="plan" label="일정 공유" />
      </div>

      {editing && (
        <ItemSheet
          tripId={tripId}
          dayDate={editing === 'new' ? tab : editing.dayDate}
          days={allDays}
          destination={destination}
          item={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            router.refresh();
          }}
          /** 총무이거나 자기가 만든 일정일 때만 삭제가 보인다 (전에 카드에 걸려 있던 조건 그대로) */
          onDelete={
            editing !== 'new' && (isOwner || editing.createdBy === myUserId)
              ? () => {
                  const target = editing;
                  setEditing(null);
                  void remove(target);
                }
              : undefined
          }
        />
      )}
    </>
  );
}

/* ────────────────────────── 입력 시트 ────────────────────────── */

function ItemSheet({
  tripId,
  dayDate,
  days,
  destination,
  item,
  onClose,
  onSaved,
  onDelete,
}: {
  tripId: string;
  dayDate: string | null;
  days: string[];
  destination?: string | null;
  item: Item | null;
  onClose: () => void;
  onSaved: () => void;
  /** 지울 권한이 있을 때만 들어온다 — 없으면 버튼 자체가 없다 */
  onDelete?: () => void;
}) {
  const [form, setForm] = useState({
    title: item?.title ?? '',
    kind: item?.kind ?? 'etc',
    dayDate: item?.dayDate ?? dayDate ?? '',
    startTime: item?.startTime?.slice(0, 5) ?? '',
    placeName: item?.placeName ?? '',
    placeUrl: item?.placeUrl ?? '',
    // 좌표는 화면에 입력칸을 두지 않는다 — 장소 검색에서 고를 때만 채워진다
    lat: item?.lat ?? null,
    lng: item?.lng ?? null,
    memo: item?.memo ?? '',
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
      const body = {
        title: form.title.trim(),
        kind: form.kind,
        dayDate: form.dayDate || null,
        startTime: form.startTime || null,
        placeName: form.placeName.trim() || null,
        placeUrl: form.placeUrl.trim() || null,
        lat: form.lat,
        lng: form.lng,
        memo: form.memo.trim() || null,
      };
      const res = await fetch(
        item ? `/api/trips/${tripId}/items/${item.id}` : `/api/trips/${tripId}/items`,
        {
          method: item ? 'PATCH' : 'POST',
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
    <Sheet title={item ? '일정 수정' : '일정 추가'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div className="flex flex-wrap gap-1.5">
          {KINDS.map((k) => (
            <Button
              key={k}
              variant="tonal"
              size="sm"
              selected={form.kind === k}
              onClick={() => set('kind', k)}
              className="text-meta"
            >
              <Icon name={KIND_ICON[k] ?? 'dot'} size={16} /> {KIND_LABEL[k]}
            </Button>
          ))}
        </div>

        <input
          value={form.title}
          onChange={(e) => set('title', e.target.value)}
          placeholder="무엇을 하나요? (예: 도톤보리 저녁)"
          maxLength={120}
          required
          autoFocus
          className={inputClass}
        />

        <div className="grid grid-cols-2 gap-3">
          <select
            value={form.dayDate}
            onChange={(e) => set('dayDate', e.target.value)}
            className={inputClass}
          >
            <option value="">날짜 미정</option>
            {days.map((d) => (
              <option key={d} value={d}>
                {dayLabel(d)}
              </option>
            ))}
          </select>
          <input
            type="time"
            value={form.startTime}
            onChange={(e) => set('startTime', e.target.value)}
            className={inputClass}
          />
        </div>

        <PlaceSearch
          destination={destination}
          value={form.placeName}
          onChangeName={(v) => {
            set('placeName', v);
            // 이름을 손으로 고치면 좌표는 더 이상 그 장소를 가리키지 않는다 → 버린다
            // (안 버리면 "오사카성"을 "교토역"으로 고쳐도 지도에는 오사카성에 찍힌다)
            set('lat', null);
            set('lng', null);
          }}
          onPick={(place) => {
            set('placeName', place.name);
            set('placeUrl', place.url);
            set('lat', place.lat);
            set('lng', place.lng);
          }}
        />
        <input
          type="url"
          value={form.placeUrl}
          onChange={(e) => set('placeUrl', e.target.value)}
          placeholder="링크 (지도·예약 페이지 등, 선택)"
          className={inputClass}
        />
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
          disabled={form.title.trim().length === 0}
        >
          저장
        </Button>

        {/*
          삭제는 **저장 아래, 구분선 뒤**에 둔다. 목록 카드마다 빨간 글자가 반복되던 것을
          여기로 옮긴 것인데, 저장 옆에 나란히 두면 그건 자리만 바꾼 셈이다.
          누르면 바로 지우고 4초간 되돌릴 수 있다 (`useUndoableDelete`).
        */}
        {onDelete && (
          <div className="border-t border-(--color-line) pt-3">
            <Button variant="danger" size="sm" onClick={onDelete}>
              이 일정 삭제
            </Button>
          </div>
        )}
      </form>
    </Sheet>
  );
}

const inputClass = INPUT_CLASS;

// 예약·지출·모임 화면이 이 경로에서 Sheet 를 가져다 쓰고 있어 재수출한다
export { Sheet };
