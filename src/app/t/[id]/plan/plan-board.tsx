'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { PlaceSearch } from '@/components/place-search';
import { Sheet } from '@/components/sheet';
import { useUndoableDelete } from '@/components/snackbar';
import { ShareButton } from '../share-button';
import { Icon } from '@/components/icons';
import {
  BOOKING_KIND_MAP,
  BOOKING_KINDS,
  Button,
  FOCUS_RING,
  formatMinor,
  INPUT_CLASS,
  KIND_ICON,
  KIND_LABEL,
} from '@/components/ui';
import {
  dayLabel,
  fmtDateTime,
  fromLocalDateTimeInput,
  toLocalDateTimeInput,
  tripDays,
} from '@/lib/dates';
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

/**
 * 이 여행의 예약 (0022). 일정 항목에 묶인 것(`itemId`)과 예약 탭에서 직접 적은 것이
 * 섞여 있다 — 숙소 배너는 **둘 다** 보여준다 (어디서 적었는지는 묵는 사람에게
 * 아무 상관이 없다).
 */
interface BookingRef {
  id: string;
  itemId: string | null;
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
}

/** 예약 정보 칸에 넣을 수 있는 종류인가 — 일정 종류와 예약 종류의 교집합이 아니라 **전부**다 */
type BookingDraft = {
  kind: string;
  checkIn: string;
  checkOut: string;
  address: string;
  confirmNo: string;
  url: string;
};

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
  bookings = [],
  nameOf: payerNameOf,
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
  /**
   * 이 여행의 예약 전부 (0022). 셋에 쓴다:
   *  1. 숙소 배너 — `kind='stay'` 이고 체크인이 있는 것 (`lib/stay-days.ts`)
   *  2. 일정 카드·일정 수정 시트 — `itemId` 로 묶인 예약
   *  3. 배너·카드를 눌렀을 때 뜨는 예약 상세
   */
  bookings?: BookingRef[];
  /** 결제자 이름 (통장 포함) — 예약 상세에서 "결제 ○○" 를 적는 데 쓴다 */
  nameOf?: Record<string, string>;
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
  /** 예약 상세 — 숙소 배너나 일정 카드의 예약 칩을 누르면 열린다 (0022) */
  const [bookingDetail, setBookingDetail] = useState<BookingRef | null>(null);

  const visible = items
    .filter((i) => i.dayDate === tab)
    .sort((a, b) => a.sortKey - b.sortKey);

  /** 예약 찾기 — `id` 로, 그리고 일정 항목으로 */
  const bookingById = useMemo(
    () => new Map(bookings.map((b) => [b.id, b])),
    [bookings],
  );
  const bookingByItem = useMemo(() => {
    const map = new Map<string, BookingRef>();
    for (const b of bookings) if (b.itemId) map.set(b.itemId, b);
    return map;
  }, [bookings]);

  /** 숙소 배너에 쓰는 입력 — 체크인이 없으면 어느 날에 붙일지 알 수 없다 */
  const stays = useMemo<StayInput[]>(
    () =>
      bookings
        .filter((b) => b.kind === 'stay' && b.checkIn)
        .map((b) => ({
          id: b.id,
          name: b.name,
          checkIn: b.checkIn,
          checkOut: b.checkOut,
          address: b.address,
        })),
    [bookings],
  );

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
            <li key={s.id}>
              {/*
                **배너를 누르면 예약 상세가 열린다** (0022).

                전에는 이름·`체크인 15:00 · 3박`·주소까지만 보여주고 끝이었다. 그런데
                현장에서 정작 필요한 것은 **예약번호**이고, 그건 예약 탭에만 있었다 —
                체크인 카운터에서 탭을 옮겨 찾아야 했다. 여기 다 적으면 배너가
                카드만큼 커지므로, 요약은 그대로 두고 **눌러서** 펼친다.
              */}
              <button
                type="button"
                onClick={() => {
                  const full = bookingById.get(s.id);
                  if (full) setBookingDetail(full);
                }}
                className={`flex w-full items-center gap-2.5 rounded-(--radius-control) bg-(--color-brand-soft) px-3.5 py-2.5 text-left ${FOCUS_RING}`}
                aria-label={`${s.name} 예약 정보`}
              >
                <Icon name="bed" size={18} className="shrink-0 text-(--color-brand-ink)" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-body font-medium">{s.name}</p>
                  <p className="truncate text-caption text-(--color-ink-soft)">
                    {stayLabel(s)}
                    {s.address ? ` · ${s.address}` : ''}
                  </p>
                </div>
                {/* 누를 수 있다는 표시 — 바탕색만으로는 배너인지 버튼인지 알 수 없다 */}
                <Icon
                  name="chevronRight"
                  size={16}
                  className="shrink-0 text-(--color-ink-soft)"
                />
              </button>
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
              {/*
                **링크를 본문과 같은 열에 둔다.**

                전에는 `링크 열기` 가 이 `flex` 행 **밖**에 있었다. 그런데 오른쪽 `▲▼`
                열은 36px 버튼 두 개 + 여백이라 최소 **90px** 이고 왼쪽 본문은 보통
                **69px**(제목 23 + 부제 17 + 패딩 28)이다. 행 높이를 `▲▼` 가 정하므로
                링크는 그 아래에서 시작했다 — 주소 줄에서 **35px 떨어진 자리**다.
                숙박처럼 주소가 붙는 일정에서 카드가 120px 까지 커진 게 이것 때문이다.

                같은 열로 옮기면 링크가 그 빈칸을 **채운다**: 주소 바로 아래에 붙고,
                카드 높이는 링크가 없는 카드와 거의 같아진다.
              */}
              <div className="min-w-0 flex-1">
                <button
                  type="button"
                  onClick={canEdit ? () => setEditing(item) : undefined}
                  disabled={!canEdit}
                  aria-label={canEdit ? `${item.title} 수정` : undefined}
                  className={`flex w-full items-start gap-3 p-3.5 text-left ${FOCUS_RING} ${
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

                {/*
                  링크는 버튼 **밖**이어야 한다 — 버튼 안의 링크는 유효하지 않은 마크업이다.

                  `-mt-2` 로 버튼의 아래 패딩(14px)을 당겨 주소 바로 아래(6px)에 붙인다.
                  버튼의 패딩을 줄이지 않고 **당기는** 이유: 패딩을 줄이면 호버 바탕이
                  본문 밑에서 잘려 보이고, `▲▼` 아이콘과 제목의 세로 중심도 어긋난다.
                  `inline-block` 대신 `block w-fit` 을 쓴다 — 인라인 박스의 세로 마진은
                  줄 높이 계산에 섞여 들어가 당긴 만큼 정확히 움직이지 않는다.
                */}
                {item.placeUrl && (
                  <a
                    href={item.placeUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                    className={`-mt-2 mb-3 ml-3.5 block w-fit text-caption text-(--color-brand-ink) underline ${FOCUS_RING}`}
                  >
                    링크 열기
                  </a>
                )}

                {/*
                  **예약이 묶여 있으면 칩으로 알린다** (0022).

                  카드를 누르면 수정 시트가 열리므로, 예약 **내용만** 보려는 사람은
                  편집 화면을 지나야 했다. 칩은 상세를 바로 열고, 동시에 "이 일정에는
                  예약번호가 있다" 는 사실을 목록에서 읽히게 한다 — 현장에서 찾는
                  정보가 어느 줄에 있는지가 목록에서 보여야 한다.

                  `placeUrl` 링크와 같은 이유로 버튼 **밖**이다 (버튼 안의 버튼).
                */}
                {(() => {
                  const linked = bookingByItem.get(item.id);
                  if (!linked) return null;
                  const meta = BOOKING_KIND_MAP[linked.kind];
                  return (
                    <button
                      type="button"
                      onClick={() => setBookingDetail(linked)}
                      className={`-mt-2 mb-3 ml-3.5 flex w-fit items-center gap-1 rounded-(--radius-chip) bg-(--color-brand-soft) px-2 py-1 text-caption text-(--color-brand-ink) ${FOCUS_RING}`}
                    >
                      <Icon name={meta?.icon ?? 'dot'} size={14} />
                      {meta?.label ?? '예약'} 정보
                      {linked.confirmNo ? ' · 예약번호' : ''}
                    </button>
                  );
                })()}
              </div>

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

      {bookingDetail && (
        <BookingDetailSheet
          booking={bookingDetail}
          payerName={
            bookingDetail.payerUserId
              ? (payerNameOf?.[bookingDetail.payerUserId] ?? null)
              : null
          }
          onClose={() => setBookingDetail(null)}
        />
      )}

      {editing && (
        <ItemSheet
          tripId={tripId}
          dayDate={editing === 'new' ? tab : editing.dayDate}
          days={allDays}
          destination={destination}
          item={editing === 'new' ? null : editing}
          booking={editing === 'new' ? null : (bookingByItem.get(editing.id) ?? null)}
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
  booking,
  onClose,
  onSaved,
  onDelete,
}: {
  tripId: string;
  dayDate: string | null;
  days: string[];
  destination?: string | null;
  item: Item | null;
  /** 이 일정에 이미 묶여 있는 예약 (0022). 없으면 예약 칸이 꺼진 상태로 열린다 */
  booking: BookingRef | null;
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

  /**
   * 예약 칸 (0022).
   *
   * 기본값은 **일정 종류에 맞춰** 정한다 — `숙박` 을 고른 사람이 예약 종류에서
   * `숙소` 를 또 고르게 하면 같은 질문을 두 번 하는 것이다. 일정 종류와 이름이
   * 겹치지 않는 것(`식사`·`관광`…)은 `기타` 로 시작한다.
   */
  const [bookingOn, setBookingOn] = useState(booking !== null);
  const [draft, setDraft] = useState<BookingDraft>({
    kind: booking?.kind ?? (item?.kind === 'stay' ? 'stay' : 'etc'),
    checkIn: toLocalDateTimeInput(booking?.checkIn),
    checkOut: toLocalDateTimeInput(booking?.checkOut),
    address: booking?.address ?? '',
    confirmNo: booking?.confirmNo ?? '',
    url: booking?.url ?? '',
  });

  const setDraftField = <K extends keyof BookingDraft>(k: K, v: BookingDraft[K]) =>
    setDraft((d) => ({ ...d, [k]: v }));

  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) =>
    setForm((f) => ({ ...f, [k]: v }));

  /**
   * 일정 종류를 고를 때 **예약 칸을 알아서 연다** (0022).
   *
   * `숙박` 을 고른 사람은 체크인 시각과 예약번호를 적으려고 고른 것이다. 그런데
   * 칸이 접혀 있으면 `+ 예약 정보 추가` 를 한 번 더 눌러야 보이고, 그 버튼이
   * 무엇인지 모르면 예전처럼 예약 탭에 또 적게 된다.
   *
   * **`숙박` 만** 자동으로 연다. `이동` 은 항공·기차·버스·렌터카 중 무엇인지 알 수
   * 없어서 열어도 종류를 틀리게 미리 골라두게 되고, 식사·관광에는 예약이 없는 경우가
   * 대부분이다 — 매번 열면 폼이 길어지는 쪽이 손해다.
   *
   * 이미 예약이 묶여 있으면 건드리지 않는다 (사용자가 접어 둔 상태를 되돌리지 않는다).
   */
  function pickKind(k: string) {
    set('kind', k);
    if (k === 'stay' && booking === null && !bookingOn) {
      setDraftField('kind', 'stay');
      setBookingOn(true);
    }
  }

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
        /**
         * **`null` 과 생략을 구분해서 보낸다** (서버 주석 `updateItem`).
         *  - 칸이 켜져 있다 → 객체 (만들거나 고친다)
         *  - 꺼져 있고 묶인 예약이 있었다 → `null` (지운다)
         *  - 꺼져 있고 묶인 것도 없었다 → 아예 보내지 않는다
         *
         * `JSON.stringify` 가 `undefined` 키를 지우므로 세 번째가 그대로 "생략" 이 된다.
         */
        booking: bookingOn
          ? {
              kind: draft.kind,
              checkIn: fromLocalDateTimeInput(draft.checkIn),
              checkOut: fromLocalDateTimeInput(draft.checkOut),
              address: draft.address.trim() || null,
              confirmNo: draft.confirmNo.trim() || null,
              url: draft.url.trim() || null,
            }
          : booking
            ? null
            : undefined,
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
              onClick={() => pickKind(k)}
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
        {/*
          ────────────────────────── 예약 정보 (0022) ──────────────────────────

          **왜 여기 있는가.** 숙소·항공·기차·버스·렌터카·티켓은 일정에 한 번, 예약 탭에
          또 한 번 적어야 했다. 같은 숙소를 두 번 입력하는 것이고, 한쪽만 고치면 두
          화면이 서로 다른 말을 한다.

          **저장은 예약 탭과 같은 곳에 한다** (`bookings` 테이블 — 마이그레이션 `0022`).
          그래서 여기 적으면 예약 탭에 그대로 나오고, 체크인이 있으면 **이 화면 위쪽
          숙소 배너**에도 바로 뜬다. 예약 탭에서 고친 것도 여기 열면 보인다.

          **금액·결제자는 여기 없다.** 그쪽은 분담까지 걸려 있어서 예약 탭(또는 지출
          입력)에서 다룬다 — 일정을 적는 흐름에 "누가 얼마를 어떻게 나누나" 를 끼우면
          일정 하나 넣는 데 폼이 두 배가 된다.
        */}
        <div className="rounded-(--radius-control) border border-(--color-line) p-3.5">
          <Button
            variant="link"
            size="sm"
            onClick={() => {
              /* 새로 열 때 예약 종류를 일정 종류에서 추측한다 — 같은 질문을 두 번 하지 않는다 */
              if (!bookingOn && booking === null && form.kind === 'stay') {
                setDraftField('kind', 'stay');
              }
              setBookingOn((v) => !v);
            }}
            aria-expanded={bookingOn}
            className="px-0 py-0 text-caption"
          >
            {bookingOn ? '− 예약 정보 접기' : '+ 예약 정보 추가 (숙소·항공·티켓 등)'}
          </Button>

          {bookingOn && (
            <div className="space-y-3 pt-3">
              <div>
                <p className="pb-1.5 text-caption text-(--color-ink-soft)">예약 종류</p>
                <div className="flex flex-wrap gap-1.5">
                  {BOOKING_KINDS.map((k) => (
                    <Button
                      key={k.value}
                      variant="tonal"
                      size="sm"
                      selected={draft.kind === k.value}
                      onClick={() => setDraftField('kind', k.value)}
                      className="text-meta"
                    >
                      <Icon name={k.icon} size={16} /> {k.label}
                    </Button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1.5">
                  <span className="text-caption text-(--color-ink-soft)">시작 (체크인)</span>
                  <input
                    type="datetime-local"
                    value={draft.checkIn}
                    onChange={(e) => setDraftField('checkIn', e.target.value)}
                    className={inputClass}
                  />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-caption text-(--color-ink-soft)">종료 (체크아웃)</span>
                  <input
                    type="datetime-local"
                    value={draft.checkOut}
                    onChange={(e) => setDraftField('checkOut', e.target.value)}
                    className={inputClass}
                  />
                </label>
              </div>

              <input
                value={draft.confirmNo}
                onChange={(e) => setDraftField('confirmNo', e.target.value)}
                placeholder="예약번호 (선택)"
                maxLength={80}
                className={inputClass}
              />
              <input
                value={draft.address}
                onChange={(e) => setDraftField('address', e.target.value)}
                placeholder="주소 (선택)"
                maxLength={200}
                className={inputClass}
              />
              <input
                type="url"
                value={draft.url}
                onChange={(e) => setDraftField('url', e.target.value)}
                placeholder="예약 페이지 링크 (선택)"
                className={inputClass}
              />

              <p className="text-caption leading-relaxed text-(--color-ink-soft)">
                {draft.kind === 'stay' ? (
                  <>
                    체크인을 넣으면 그 날짜의 <strong>숙소 배너</strong>에 뜨고, 묵는
                    동안의 중간 날짜에도 보입니다. 금액·결제자는{' '}
                    <strong>예약 · 링크</strong> 화면에서 넣으면 지출로 올릴 수 있습니다.
                  </>
                ) : (
                  <>
                    <strong>예약 · 링크</strong> 화면에도 같은 예약으로 나옵니다.
                    거기서 금액·결제자를 넣으면 지출로 올릴 수 있습니다.
                  </>
                )}
              </p>
            </div>
          )}

          {/*
            **끄면 지워진다는 것을 미리 말한다.** 이 토글은 "접기" 가 아니라 삭제다 —
            저장하면 예약 탭의 그 예약도 함께 사라진다. 묶인 예약이 있을 때만 적는다.
          */}
          {!bookingOn && booking && (
            <p className="pt-2 text-caption leading-relaxed text-(--color-minus)">
              저장하면 이 일정의 예약(<strong>{booking.name}</strong>)이 삭제됩니다.
              예약 · 링크 화면에서도 사라집니다.
              {booking.expenseId ? ' 이미 올린 지출은 남습니다.' : ''}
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

/* ────────────────────────── 예약 상세 ────────────────────────── */

/**
 * 숙소 배너·일정 카드의 예약 칩을 누르면 뜨는 **읽기 전용** 상세 (0022).
 *
 * 고치는 길은 두 개 다 그대로 둔다(일정 수정 시트 / 예약 · 링크 화면). 여기에 또
 * 입력칸을 두면 같은 예약을 고치는 자리가 셋이 되고, 그중 하나는 금액·결제자가
 * 없는 반쪽짜리가 된다 — 어느 화면이 진짜인지 사용자가 알 수 없게 된다.
 *
 * 현장에서 보는 화면이므로 **예약번호를 가장 크게** 적는다. 체크인 카운터에서
 * 찾는 것이 그것 하나다.
 */
function BookingDetailSheet({
  booking,
  payerName,
  onClose,
}: {
  booking: BookingRef;
  payerName: string | null;
  onClose: () => void;
}) {
  const meta = BOOKING_KIND_MAP[booking.kind];

  return (
    <Sheet title={booking.name} onClose={onClose}>
      <div className="space-y-4">
        <p className="flex items-center gap-1.5 text-caption text-(--color-ink-soft)">
          <Icon name={meta?.icon ?? 'dot'} size={16} />
          {meta?.label ?? '예약'}
        </p>

        {booking.confirmNo && (
          <div className="rounded-(--radius-control) bg-(--color-brand-soft) px-3.5 py-3">
            <p className="text-caption text-(--color-ink-soft)">예약번호</p>
            {/* 길게 눌러 복사할 수 있게 선택을 막지 않는다. `tnum` 은 자리수를 세기 쉽게 한다 */}
            <p className="tnum text-heading font-bold break-all select-all">
              {booking.confirmNo}
            </p>
          </div>
        )}

        <dl className="divide-y divide-(--color-line) rounded-(--radius-control) border border-(--color-line)">
          {booking.checkIn && (
            <Row label={booking.kind === 'stay' ? '체크인' : '시작'}>
              {fmtDateTime(booking.checkIn)}
            </Row>
          )}
          {booking.checkOut && (
            <Row label={booking.kind === 'stay' ? '체크아웃' : '종료'}>
              {fmtDateTime(booking.checkOut)}
            </Row>
          )}
          {booking.address && (
            <Row label="주소">
              <span className="break-keep select-all">{booking.address}</span>
            </Row>
          )}
          {booking.amount != null && (
            <Row label="금액">
              <span className="tnum">
                {formatMinor(booking.amount, booking.currency ?? 'KRW')}
                {payerName ? ` · ${payerName}` : ''}
              </span>
            </Row>
          )}
        </dl>

        {booking.memo && (
          <p className="text-meta whitespace-pre-wrap text-(--color-ink-soft)">{booking.memo}</p>
        )}

        {booking.url && (
          <a
            href={booking.url}
            target="_blank"
            rel="noreferrer noopener"
            className={`block w-fit rounded-(--radius-chip) bg-(--color-muted) px-3 py-2 text-body text-(--color-brand-ink) ${FOCUS_RING}`}
          >
            예약 페이지 열기
          </a>
        )}

        {/*
          고치는 자리를 알려준다. 이 시트가 읽기 전용인 이유를 설명하는 대신,
          **어디로 가면 되는지**를 적는다.
        */}
        <p className="border-t border-(--color-line) pt-3 text-caption leading-relaxed text-(--color-ink-soft)">
          {booking.itemId
            ? '고치려면 이 예약이 붙은 일정을 누르세요. 금액·결제자는 예약 · 링크 화면에서 넣습니다.'
            : '예약 · 링크 화면에서 추가한 예약입니다. 고치기·금액 입력은 그 화면에서 합니다.'}
        </p>
      </div>
    </Sheet>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 px-3.5 py-2.5">
      <dt className="shrink-0 text-caption text-(--color-ink-soft)">{label}</dt>
      <dd className="min-w-0 text-right text-body">{children}</dd>
    </div>
  );
}

const inputClass = INPUT_CLASS;

// 예약·지출·모임 화면이 이 경로에서 Sheet 를 가져다 쓰고 있어 재수출한다
export { Sheet };
