'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { PlaceSearch, type FoundPlace } from '@/components/place-search';
import { useUndoableDelete } from '@/components/snackbar';
import { Icon } from '@/components/icons';
import { Button, Card, FOCUS_RING, KIND_ICON, SectionTitle } from '@/components/ui';
import { dayLabel } from '@/lib/dates';
import { ALL_DAYS, pickInitialDay } from '@/lib/map-day';
import {
  lastProvider,
  type MapProvider,
  rememberProvider,
  type RouteLink,
  routeLinks,
} from '@/lib/map-links';
import { kindColor, ROUTE_COLOR } from '@/lib/kind-color';
import { useHydrated } from '@/lib/use-hydrated';
import { loadKakaoMaps, type KakaoMap, type KakaoMapsNamespace } from '@/lib/kakao-map-sdk';
import {
  formatDistance,
  formatDuration,
  formatRange,
  isSamePlace,
  type Leg,
  legLabel,
  MODE_ICON,
  MODE_LABEL,
  sumLegs,
  TRAVEL_MODES,
  type TravelMode,
} from '@/lib/travel';

export interface MapItem {
  id: string;
  dayDate: string | null;
  sortKey: number;
  startTime: string | null;
  title: string;
  kind: string;
  placeName: string | null;
  placeUrl: string | null;
  lat: number | null;
  lng: number | null;
  memo: string | null;
}

const KINDS = ['move', 'stay', 'eat', 'see', 'play', 'etc'] as const;
const KIND_LABEL: Record<string, string> = {
  move: '이동',
  stay: '숙소',
  eat: '먹기',
  see: '보기',
  play: '놀기',
  etc: '기타',
};

/**
 * 종류별 핀 색은 `lib/kind-color.ts` 에 있다 — 하루 안에서 무엇이 뭉쳐 있는지 색으로
 * 먼저 읽히게 하는 건 그대로지만, **흰 번호가 읽히는지**는 테스트가 책임진다.
 * (여기 박혀 있던 6색 중 5색이 AA 미달이었다)
 */

/** 판단 로직은 `lib/map-day.ts` 에 있다 (테스트로 못 박혀 있다) */
const ALL = ALL_DAYS;
const NO_DATE = '__none__';

type Mapped = MapItem & { lat: number; lng: number };

const hasCoords = (i: MapItem): i is Mapped => i.lat != null && i.lng != null;

/**
 * 지도 탭.
 *
 * 원래 이 앱은 지도를 띄우지 않았다(장소 이름·링크만 붙였다). 이유는 SDK 무게와 데이터 사용량인데,
 * 실제로 일정을 짜다 보면 **"이 두 곳이 가까운가"** 를 알아야 순서를 정할 수 있다.
 * 그건 목록으로는 답이 안 나온다. 그래서 지도는 **일정 탭에 가서야 하는 판단을 여기서** 하게 한다.
 *  - 하루를 고르면 그 날의 순서대로 선을 잇는다 (동선이 꼬였는지 한눈에 보인다)
 *  - 핀을 누르면 그 일정을 바로 고치거나 지운다
 *  - 장소를 검색해 그 자리에서 일정으로 추가한다
 *
 * SDK 는 여러 이유로 실패할 수 있다(키 미설정·도메인 미등록·네트워크). 그때는 **목록으로 물러난다** —
 * 빈 회색 화면을 보여주면 앱이 고장난 것으로 보인다.
 */
export function MapBoard({
  tripId,
  items,
  days,
  canEdit,
  tripLat,
  tripLng,
  transportMode,
  destination,
}: {
  tripId: string;
  items: MapItem[];
  /** 여행 기간 + 일정이 실제로 존재하는 날짜의 합집합 (서버에서 계산) */
  days: string[];
  canEdit: boolean;
  /** 이 여행의 기본 이동수단 — 구간 시간을 이걸로 계산한다 */
  transportMode: TravelMode;
  /** 여행지 좌표 (날씨용으로 이미 저장돼 있다) — 표시할 일정이 없을 때 초기 중심으로 쓴다 */
  tripLat: number | null;
  tripLng: number | null;
  /** 장소 검색의 추천 검색어용 — 목적지 없이 '카페' 를 보내면 전국에서 찾는다 */
  destination?: string | null;
}) {
  const router = useRouter();
  const deleteWithUndo = useUndoableDelete();
  /**
   * 하이드레이션 전에는 버튼이 동작하지 않는다 — 그 사실을 화면에 보여준다.
   * (사용자 지적: "첫 클릭이 씹힌다". 자세한 이유는 `lib/use-hydrated.ts` 주석)
   */
  const ready = useHydrated();
  const [sdk, setSdk] = useState<KakaoMapsNamespace | null>(null);
  const [sdkState, setSdkState] = useState<'loading' | 'ready' | 'unavailable'>('loading');
  /**
   * **구간이 나오는 날짜로 시작한다.**
   *
   * 처음에는 `전체` 로 열었는데, 전체 보기에서는 구간 목록을 만들지 않는다(날이 바뀌는 이동이
   * 섞이므로). 그래서 지도에 핀은 있는데 이동 시간은 어디에도 없고, **날짜를 골라야 나온다는
   * 사실을 화면이 알려주지 않았다** — 사용자가 알아낼 수 없는 동작을 요구한 셈이다.
   *
   * 오늘 날짜를 쓰지 않는 이유: `useState` 초기값은 서버와 클라이언트에서 각각 계산되므로
   * 자정 경계에서 값이 갈리면 하이드레이션 불일치가 된다. **시계에 의존하지 않는** 규칙
   * (구간이 생기는 가장 이른 날)을 쓰면 양쪽이 항상 같다.
   */
  const [selectedDay, setSelectedDay] = useState<string>(() => pickInitialDay(items));
  const [openId, setOpenId] = useState<string | null>(null);
  const [editing, setEditing] = useState<MapItem | null>(null);
  const [picked, setPicked] = useState<FoundPlace | null>(null);
  /** 좌표가 없는 기존 일정에 장소를 붙이는 중 */
  const [attachTo, setAttachTo] = useState<MapItem | null>(null);
  const [searchName, setSearchName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<TravelMode>(transportMode);
  const [legs, setLegs] = useState<Leg[] | null>(null);
  const [legsBusy, setLegsBusy] = useState(false);
  /** 외부 지도 앱으로 열 구간 (from → to) */
  const [routeFor, setRouteFor] = useState<{ from: Mapped; to: Mapped } | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<KakaoMap | null>(null);
  /** 지도에 올려둔 것들 — 다시 그릴 때 반드시 걷어내야 한다 (안 걷으면 핀이 쌓인다) */
  const drawnRef = useRef<{ setMap: (m: unknown | null) => void }[]>([]);

  const mapped = useMemo(() => items.filter(hasCoords), [items]);
  const unmapped = useMemo(() => items.filter((i) => !hasCoords(i)), [items]);

  const visible = useMemo(() => {
    if (selectedDay === ALL) return mapped;
    if (selectedDay === NO_DATE) return mapped.filter((i) => i.dayDate === null);
    return mapped.filter((i) => i.dayDate === selectedDay);
  }, [mapped, selectedDay]);

  /** 하루를 골랐을 때만 순서대로 선을 잇는다 — 전체 보기에서 이으면 실뭉치가 된다 */
  const showRoute = selectedDay !== ALL && visible.length > 1;

  /** 지도에 그리는 순서 = 구간 계산 순서. 두 곳에서 정렬하면 번호와 시간이 어긋난다. */
  const ordered = useMemo(
    () =>
      [...visible].sort((a, b) => {
        if (a.dayDate !== b.dayDate) {
          return (a.dayDate ?? '9999').localeCompare(b.dayDate ?? '9999');
        }
        return a.sortKey - b.sortKey;
      }),
    [visible],
  );

  const openItem = useMemo(
    () => (openId ? (items.find((i) => i.id === openId) ?? null) : null),
    [items, openId],
  );

  /* ── SDK 로딩 ── */
  useEffect(() => {
    let alive = true;
    void loadKakaoMaps().then((maps) => {
      if (!alive) return;
      if (!maps) {
        setSdkState('unavailable');
        return;
      }
      setSdk(maps);
      setSdkState('ready');
    });
    return () => {
      alive = false;
    };
  }, []);

  /* ── 지도 생성 (한 번만) ── */
  useEffect(() => {
    if (!sdk || !containerRef.current || mapRef.current) return;
    const first = mapped[0];
    const center = new sdk.LatLng(
      first?.lat ?? tripLat ?? 37.5665,
      first?.lng ?? tripLng ?? 126.978,
    );
    /**
     * 표시할 장소가 없으면 **넓게** 시작한다.
     *
     * 처음에는 항상 level 5(약 250m)로 열었는데, 여행지 좌표가 바다·들판에 떨어지면
     * 아무 지형지물 없는 단색 사각형만 보인다 — 지도가 고장난 것으로 읽힌다.
     * (실제로 그런 여행이 있었다) 장소가 하나라도 있으면 아래 효과에서 다시 맞춘다.
     */
    mapRef.current = new sdk.Map(containerRef.current, {
      center,
      level: mapped.length > 0 ? 5 : 9,
    });
  }, [sdk, mapped, tripLat, tripLng]);

  /* ── 마커·경로 다시 그리기 ── */
  useEffect(() => {
    const map = mapRef.current;
    if (!sdk || !map) return;

    for (const drawn of drawnRef.current) drawn.setMap(null);
    drawnRef.current = [];

    const bounds = new sdk.LatLngBounds();

    ordered.forEach((item, index) => {
      const pos = new sdk.LatLng(item.lat, item.lng);
      bounds.extend(pos);

      const el = document.createElement('button');
      el.type = 'button';
      el.textContent = String(index + 1);
      el.title = item.title;
      el.setAttribute('aria-label', `${item.title} — 눌러서 열기`);
      el.style.cssText = [
        'display:flex',
        'align-items:center',
        'justify-content:center',
        'width:28px',
        'height:28px',
        'border-radius:9999px',
        'border:2px solid #fff',
        'box-shadow:0 1px 4px rgba(0,0,0,.35)',
        'font:600 13px/1 system-ui,-apple-system,sans-serif',
        'color:#fff',
        'cursor:pointer',
        `background:${kindColor(item.kind)}`,
      ].join(';');
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        setOpenId(item.id);
      });

      const overlay = new sdk.CustomOverlay({
        position: pos,
        content: el,
        yAnchor: 1,
        zIndex: 3,
        clickable: true,
      });
      overlay.setMap(map);
      drawnRef.current.push(overlay);
    });

    if (showRoute) {
      const line = new sdk.Polyline({
        path: ordered.map((i) => new sdk.LatLng(i.lat, i.lng)),
        strokeWeight: 3,
        strokeColor: ROUTE_COLOR,
        strokeOpacity: 0.75,
        strokeStyle: 'shortdash',
      });
      line.setMap(map);
      drawnRef.current.push(line);
    }

    // 보이는 것 전부가 화면에 들어오게 맞춘다. 한 개면 setBounds 가 과하게 확대되므로 중심만 옮긴다.
    if (ordered.length === 1) {
      const only = ordered[0]!;
      map.setCenter(new sdk.LatLng(only.lat, only.lng));
      map.setLevel(4);
    } else if (ordered.length > 1 && !bounds.isEmpty()) {
      map.setBounds(bounds, 40);
    }
  }, [sdk, ordered, showRoute]);

  /* ── 구간 거리·시간 ── */
  /**
   * 하루를 고른 상태에서만 계산한다.
   *
   * 전체 보기에서는 구간이 "3일차 마지막 → 4일차 첫 곳" 처럼 **날이 바뀌는 이동**까지 포함되고,
   * 그건 이동 시간으로 의미가 없다(잠을 자고 이동한다). 자동차는 외부 API 를 부르므로
   * 의미 없는 구간까지 묻는 건 쿼터 낭비이기도 하다.
   */
  const routeKey = useMemo(
    () => (showRoute ? ordered.map((i) => `${i.lat},${i.lng}`).join('|') : ''),
    [showRoute, ordered],
  );

  useEffect(() => {
    if (!routeKey) {
      setLegs(null);
      return;
    }
    let alive = true;
    setLegsBusy(true);
    void (async () => {
      try {
        const res = await fetch(`/api/trips/${tripId}/legs`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode,
            points: ordered.map((i) => ({ lat: i.lat, lng: i.lng })),
          }),
        });
        if (!alive) return;
        if (!res.ok) {
          setLegs(null);
          return;
        }
        const data = (await res.json()) as { legs: Leg[] };
        setLegs(data.legs);
      } catch {
        if (alive) setLegs(null);
      } finally {
        if (alive) setLegsBusy(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [tripId, mode, routeKey, ordered]);

  /** 이동수단은 여행 전체에 저장한다 — 다음에 열 때도, 다른 멤버가 봐도 같아야 한다 */
  async function changeMode(next: TravelMode) {
    const previous = mode;
    setMode(next); // 먼저 화면을 바꾼다 (구간 계산이 바로 시작된다)
    setError(null);
    try {
      const res = await fetch(`/api/trips/${tripId}/transport`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transportMode: next }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(data.error ?? '이동수단을 저장하지 못했습니다');
        setMode(previous); // 되돌린다 — 저장 안 된 값을 보여주면 다음에 열 때 달라진다
      }
    } catch {
      setError('네트워크 상태를 확인해 주세요');
      setMode(previous);
    }
  }

  /* ── 저장 · 삭제 ── */
  const refresh = useCallback(() => router.refresh(), [router]);

  async function send(url: string, method: 'POST' | 'PATCH' | 'DELETE', body?: unknown) {
    setError(null);
    const res = await fetch(url, {
      method,
      ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      setError(data.error ?? '처리하지 못했습니다');
      return false;
    }
    refresh();
    return true;
  }

  const dayChips: { value: string; label: string }[] = [
    { value: ALL, label: `전체 ${mapped.length}` },
    ...days.map((d) => ({ value: d, label: dayLabel(d) })),
    ...(mapped.some((i) => i.dayDate === null) ? [{ value: NO_DATE, label: '날짜 미정' }] : []),
  ];

  return (
    <>
      <header className="pb-4">
        <h1 className="text-heading font-bold tracking-tight">지도</h1>
        {/*
          날짜를 고른 상태에서 전체 개수만 쓰면 화면과 어긋난다 —
          "9곳 표시 중" 인데 지도에는 그날 3곳만 찍혀 있으면 나머지는 어디 갔는지 알 수 없다.
        */}
        <p className="text-meta text-(--color-ink-soft)">
          {mapped.length === 0
            ? '장소를 검색해 일정을 추가하면 여기에 표시됩니다'
            : [
                selectedDay === ALL
                  ? `${mapped.length}곳`
                  : `${visible.length}곳 · 전체 ${mapped.length}곳`,
                unmapped.length > 0 ? `좌표 없는 일정 ${unmapped.length}건` : null,
              ]
                .filter(Boolean)
                .join(' · ')}
        </p>
      </header>

      {/* 날짜 필터 — 하루를 고르면 그 날 동선을 순서대로 잇는다 */}
      {mapped.length > 0 && (
        <div className="-mx-5 flex gap-1.5 overflow-x-auto scrollbar-none px-5 pb-3">
          {dayChips.map((chip) => (
            <Button
              key={chip.value}
              variant={selectedDay === chip.value ? 'primary' : 'tonal'}
              size="sm"
              selected={selectedDay === chip.value}
              disabled={!ready}
              onClick={() => setSelectedDay(chip.value)}
              className="rounded-full px-3 py-1.5 text-caption disabled:opacity-40"
            >
              {chip.label}
            </Button>
          ))}
        </div>
      )}

      {sdkState === 'unavailable' ? (
        <Card className="space-y-2">
          <p className="text-body font-medium">지도를 불러오지 못했습니다</p>
          <p className="text-caption leading-relaxed text-(--color-ink-soft)">
            카카오 지도 키가 설정되지 않았거나 이 도메인이 카카오 콘솔에 등록되지 않았습니다.
            아래 목록으로 장소를 확인하고, 링크로 카카오맵을 열 수 있습니다.
          </p>
        </Card>
      ) : (
        <div className="relative overflow-hidden rounded-(--radius-card) border border-(--color-line)">
          <div ref={containerRef} className="h-[54vh] min-h-[300px] w-full bg-(--color-muted)" />
          {/*
            `z-10` 이 반드시 필요하다. 카카오 지도는 내부에 `z-index:1` 레이어를 만들고,
            지도 div 자체는 스택 컨텍스트를 만들지 않는다(`position:relative; z-index:auto`).
            그래서 이 문단은 **지도 타일 뒤에 그려져 보이지 않았다** — DOM 에는 있고
            `visibility:visible` 인데 화면에 없어서, 원인을 찾기 전까지는 렌더 실패로 보였다.
          */}
          {sdkState === 'loading' && (
            <p className="absolute inset-0 z-10 flex items-center justify-center text-meta text-(--color-ink-soft)">
              지도를 불러오는 중…
            </p>
          )}
          {sdkState === 'ready' && visible.length === 0 && (
            <p className="pointer-events-none absolute inset-x-0 bottom-3 z-10 text-center text-caption text-(--color-ink-soft)">
              <span className="rounded-(--radius-chip) bg-(--color-card)/90 px-2.5 py-1">
                이 날짜에 지도에 표시할 장소가 없습니다
              </span>
            </p>
          )}
        </div>
      )}

      {/* 이동수단 — 고르면 이 여행 전체에 저장된다 */}
      {mapped.length > 0 && (
        <section className="pt-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="pr-1 text-caption font-medium text-(--color-ink-soft)">이동수단</span>
            {TRAVEL_MODES.map((m) => (
              <Button
                key={m}
                variant={mode === m ? 'primary' : 'tonal'}
                size="sm"
                selected={mode === m}
                disabled={!canEdit || !ready}
                onClick={() => void changeMode(m)}
                className="px-2.5 py-1.5 text-caption disabled:opacity-40"
              >
                <Icon name={MODE_ICON[m]} size={16} />
                {MODE_LABEL[m]}
              </Button>
            ))}
          </div>
          <p className="px-1 pt-1.5 text-caption leading-relaxed text-(--color-ink-soft)">
            {canEdit
              ? '이 여행 전체에 적용됩니다.'
              : `이 여행은 ${MODE_LABEL[mode]} 기준입니다.`}{' '}
            {mode === 'car'
              ? '자동차는 실제 도로 경로로 계산합니다.'
              : '실제 경로 API 가 없어 직선거리로 추정합니다 — 범위로 표시합니다.'}
          </p>
        </section>
      )}

      {/*
        전체 보기에서는 구간 목록을 만들지 않는다 — 그런데 **왜 없는지 말해주지 않으면**
        "이동 시간이 안 나온다" 가 된다. 실제로 사용자가 그렇게 겪었다.
      */}
      {selectedDay === ALL && mapped.length > 1 && (
        <p className="px-1 pt-3 text-caption leading-relaxed text-(--color-ink-soft)">
          위에서 <strong>날짜를 고르면</strong> 그 날의 이동 순서와 구간별 예상 시간이 나옵니다.
          전체 보기에서는 날이 바뀌는 이동까지 섞여 시간이 의미가 없어 표시하지 않습니다.
        </p>
      )}

      {showRoute && (
        <section className="pt-4">
          <SectionTitle>
            {selectedDay === NO_DATE ? '날짜 미정' : dayLabel(selectedDay)} 이동
          </SectionTitle>
          <Card className="p-0">
            <ol className="divide-y divide-(--color-line)">
              {ordered.map((item, index) => {
                const leg = index > 0 ? legs?.[index - 1] : undefined;
                const previous = index > 0 ? ordered[index - 1] : undefined;
                // 같은 건물 안의 두 일정에 "1분 미만 · 0m" 를 붙이면 잡음만 늘어난다
                const same = previous ? isSamePlace(previous, item) : false;
                return (
                  <li key={item.id}>
                    {index > 0 && (
                      <div className="flex items-center gap-1.5 px-4 pt-2.5 text-caption text-(--color-ink-soft)">
                        <span aria-hidden>↓</span>
                        {same ? (
                          <span>같은 장소</span>
                        ) : leg ? (
                          <>
                            <span>{legLabel(leg)}</span>
                            {leg.source === 'estimate' && (
                              <span className="rounded bg-(--color-muted) px-1.5 py-0.5">추정</span>
                            )}
                          </>
                        ) : (
                          <span>{legsBusy ? '계산 중…' : '이동 시간을 계산하지 못했습니다'}</span>
                        )}
                        {/*
                          추정 시간은 "이 정도 거리감" 까지다. 정확한 값은 그 계산을 이미 하고 있는
                          지도 앱으로 넘긴다 — 우리가 없는 숫자를 만들지 않는다.
                        */}
                        {!same && previous && (
                          <Button
                            variant="tonal"
                            size="sm"
                            disabled={!ready}
                            onClick={() => setRouteFor({ from: previous, to: item })}
                            className="ml-auto px-2 py-1 text-caption disabled:opacity-40"
                          >
                            길찾기 ›
                          </Button>
                        )}
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => setOpenId(item.id)}
                      // 줄 전체가 탭 영역 — 포커스 표시만 공통으로 가져온다
                      className={`flex w-full items-center gap-2.5 px-4 py-2.5 text-left hover:bg-(--color-muted) ${FOCUS_RING}`}
                    >
                      <span
                        aria-hidden
                        className="flex size-6 shrink-0 items-center justify-center rounded-full text-caption font-semibold text-white"
                        style={{ background: kindColor(item.kind) }}
                      >
                        {index + 1}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-body">{item.title}</span>
                        <span className="block truncate text-caption text-(--color-ink-soft)">
                          {[item.startTime?.slice(0, 5), item.placeName]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </Card>

          {legs && legs.length > 0 && <RouteTotal legs={legs} mode={mode} />}

          <p className="px-1 pt-2 text-caption leading-relaxed text-(--color-ink-soft)">
            지도의 선은 일정 순서입니다. 실제 이동 경로가 아니라{' '}
            <strong>순서가 꼬였는지</strong> 보기 위한 것입니다.
          </p>
        </section>
      )}

      {error && <p className="pt-3 text-center text-meta text-(--color-minus)">{error}</p>}

      {/* 장소 검색 → 그 자리에서 일정으로 추가 */}
      {canEdit && (
        <section className="pt-5">
          <SectionTitle>장소 검색해서 일정 추가</SectionTitle>
          <Card className="space-y-3">
            <PlaceSearch
              destination={destination}
              value={searchName}
              onChangeName={(v) => {
                setSearchName(v);
                setPicked(null);
              }}
              onPick={(place) => {
                setSearchName(place.name);
                if (attachTo) {
                  // 좌표가 없던 기존 일정에 장소를 붙이는 경우
                  void send(`/api/trips/${tripId}/items/${attachTo.id}`, 'PATCH', {
                    placeName: place.name,
                    placeUrl: place.url,
                    lat: place.lat,
                    lng: place.lng,
                  }).then((ok) => {
                    if (ok) {
                      setAttachTo(null);
                      setSearchName('');
                    }
                  });
                  return;
                }
                setPicked(place);
              }}
            />

            {attachTo && (
              <p className="rounded-(--radius-control) bg-(--color-brand-soft) px-3.5 py-2.5 text-caption leading-relaxed">
                <strong>{attachTo.title}</strong> 에 붙일 장소를 고르는 중입니다.{' '}
                <Button
                  variant="link"
                  size="sm"
                  onClick={() => setAttachTo(null)}
                  className="px-1 py-0 text-[inherit] underline"
                >
                  취소
                </Button>
              </p>
            )}

            {picked && !attachTo && (
              <ItemForm
                tripId={tripId}
                days={days}
                place={picked}
                /**
                 * 지금 보고 있는 날짜를 기본값으로 준다.
                 * 항상 첫날로 넣으면 08/01 을 보면서 추가한 장소가 07/31 로 들어가고,
                 * 사용자는 "추가했는데 안 보인다" 를 겪는다 (다른 탭에 있으니까).
                 */
                defaultDay={selectedDay === ALL || selectedDay === NO_DATE ? undefined : selectedDay}
                onCancel={() => setPicked(null)}
                onDone={() => {
                  setPicked(null);
                  setSearchName('');
                  refresh();
                }}
                onError={setError}
              />
            )}
          </Card>
        </section>
      )}

      {/* 좌표가 없어서 지도에 못 찍는 일정 — 그냥 숨기면 왜 안 보이는지 알 수 없다 */}
      {unmapped.length > 0 && (
        <section className="pt-6">
          <SectionTitle>지도에 표시할 수 없는 일정 {unmapped.length}건</SectionTitle>
          <Card className="divide-y divide-(--color-line) p-0">
            {unmapped.map((item) => (
              <div key={item.id} className="flex items-center gap-2 px-4 py-3">
                <Icon name={KIND_ICON[item.kind] ?? 'pin'} size={16} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-body">{item.title}</p>
                  <p className="truncate text-caption text-(--color-ink-soft)">
                    {[item.dayDate ? dayLabel(item.dayDate) : '날짜 미정', item.placeName]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
                {canEdit && (
                  <Button
                    variant="tonal"
                    size="sm"
                    onClick={() => {
                      setAttachTo(item);
                      setPicked(null);
                      setSearchName(item.placeName ?? item.title);
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="px-2.5 py-1.5 text-caption"
                  >
                    장소 지정
                  </Button>
                )}
              </div>
            ))}
          </Card>
          <p className="px-1 pt-2 text-caption leading-relaxed text-(--color-ink-soft)">
            장소를 <strong>검색해서 고른</strong> 일정만 좌표가 저장됩니다. 이름을 직접 적은 일정은
            어디인지 알 수 없어 지도에 찍을 수 없습니다.
          </p>
        </section>
      )}

      {/* 외부 지도 앱 선택 */}
      {routeFor && (
        <Sheet onClose={() => setRouteFor(null)}>
          <RoutePicker from={routeFor.from} to={routeFor.to} mode={mode} />
        </Sheet>
      )}

      {/* 핀을 누르면 열리는 상세 — 여기서 바로 고치고 지운다 */}
      {openItem && (
        <Sheet onClose={() => setOpenId(null)}>
          {editing && editing.id === openItem.id ? (
            <ItemForm
              tripId={tripId}
              days={days}
              item={editing}
              onCancel={() => setEditing(null)}
              onDone={() => {
                setEditing(null);
                setOpenId(null);
                refresh();
              }}
              onError={setError}
            />
          ) : (
            <div className="space-y-3">
              <div>
                <p className="text-body font-semibold">
                  <Icon name={KIND_ICON[openItem.kind] ?? 'pin'} size={18} /> {openItem.title}
                </p>
                <p className="pt-0.5 text-caption text-(--color-ink-soft)">
                  {[
                    openItem.dayDate ? dayLabel(openItem.dayDate) : '날짜 미정',
                    openItem.startTime?.slice(0, 5),
                    KIND_LABEL[openItem.kind],
                    openItem.placeName,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                {openItem.memo && (
                  <p className="pt-1.5 text-meta leading-relaxed whitespace-pre-wrap">
                    {openItem.memo}
                  </p>
                )}
              </div>

              {/*
                핀을 눌렀을 때가 "여기까지 얼마나 걸리나" 를 가장 알고 싶은 순간이다.
                구간 목록에만 두면 사용자는 시트를 닫고 아래로 내려가야 한다.
              */}
              {(() => {
                const at = ordered.findIndex((i) => i.id === openItem.id);
                const previous = at > 0 ? ordered[at - 1] : undefined;
                const leg = at > 0 ? legs?.[at - 1] : undefined;
                if (!previous || !leg) return null;
                return (
                  <div className="rounded-(--radius-control) bg-(--color-muted) px-3.5 py-2.5">
                    <p className="text-caption leading-relaxed">
                      <span className="text-(--color-ink-soft)">
                        {previous.placeName ?? previous.title} 에서 여기까지{' '}
                      </span>
                      <strong>{legLabel(leg)}</strong>
                      {leg.source === 'estimate' && (
                        <span className="pl-1 text-(--color-ink-soft)">(추정)</span>
                      )}
                    </p>
                    <Button
                      variant="link"
                      size="sm"
                      onClick={() => {
                        setOpenId(null);
                        setRouteFor({ from: previous, to: openItem as Mapped });
                      }}
                      className="mt-1 px-0 py-0 text-caption"
                    >
                      지도 앱으로 길찾기 ›
                    </Button>
                  </div>
                );
              })()}

              <div className="flex flex-wrap gap-2">
                {openItem.placeUrl && (
                  <a
                    href={openItem.placeUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="rounded-(--radius-control) border border-(--color-line) px-3 py-2 text-meta font-medium"
                  >
                    카카오맵 열기
                  </a>
                )}
                {canEdit && (
                  <>
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => setEditing(openItem)}
                      className="px-3 py-2 text-meta"
                    >
                      수정
                    </Button>
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={async () => {
                        // 일정 화면과 같은 규칙 — 묻지 않고 지우고 4초간 되돌린다
                        const ok = await deleteWithUndo({
                          deleteUrl: `/api/trips/${tripId}/items/${openItem.id}`,
                          restoreUrl: `/api/trips/${tripId}/items/${openItem.id}/restore`,
                          message: `"${openItem.title}" 일정을 삭제했습니다`,
                        });
                        if (ok) setOpenId(null);
                      }}
                      className="px-3 py-2 text-meta"
                    >
                      삭제
                    </Button>
                  </>
                )}
              </div>
            </div>
          )}
        </Sheet>
      )}
    </>
  );
}

/* ────────────────────────── 외부 지도 앱 선택 ────────────────────────── */

/**
 * 외부 지도 앱의 **브랜드 색**. 아이콘이 아니라 색 점이다 — 세 앱을 구분하는 건
 * 모양이 아니라 색이고(카카오 노랑·네이버 초록·티맵 파랑), 그건 그려서 대신할 수 없다.
 * 카카오·토스 버튼과 같은 성격의 예외다: 타사 브랜드 가이드가 값을 정한다.
 */
const PROVIDER_COLOR: Record<MapProvider, string> = {
  kakao: '#FEE500',
  naver: '#03C75A',
  tmap: '#0E86F5',
};

/**
 * 구간을 외부 지도 앱으로 연다.
 *
 * 세 앱의 능력이 다르다(`lib/map-links.ts` 참고). **차이를 숨기지 않는다** —
 * 특히 T맵은 출발지를 못 받아 "현재 위치에서 출발"이 되므로 그 문구를 반드시 보여준다.
 * 말없이 열면 사용자는 다른 구간의 시간을 보고 그게 우리 화면의 값과 다르다고 여긴다.
 *
 * 앱 스킴은 **설치돼 있지 않으면 아무 일도 일어나지 않고 감지할 방법이 없다**
 * (토스 이체 링크와 같은 성질). 그래서 카카오는 웹 주소를 함께 두고,
 * 나머지는 "앱이 필요하다"고 적는다.
 */
function RoutePicker({
  from,
  to,
  mode,
}: {
  from: Mapped;
  to: Mapped;
  mode: TravelMode;
}) {
  const links = routeLinks({
    from: { lat: from.lat, lng: from.lng, name: from.placeName ?? from.title },
    to: { lat: to.lat, lng: to.lng, name: to.placeName ?? to.title },
    mode,
    // 네이버는 `appname` 이 필수다. 우리 도메인을 식별자로 넘긴다.
    appName: typeof window === 'undefined' ? 'triphub' : window.location.host,
  });

  const remembered = lastProvider();
  // 지난번에 쓴 앱을 위로 올린다 — 기기에 깔린 앱은 잘 바뀌지 않는다
  const ordered = remembered
    ? [...links].sort((a, b) =>
        a.provider === remembered ? -1 : b.provider === remembered ? 1 : 0,
      )
    : links;

  return (
    <div className="space-y-3">
      <div>
        <p className="text-body font-semibold">길찾기</p>
        <p className="pt-0.5 text-caption leading-relaxed text-(--color-ink-soft)">
          {from.placeName ?? from.title} → {to.placeName ?? to.title}
          <br />
          {/*
            여기는 버튼이 아니라 **문장 안**이다. 문장 중간의 인라인 아이콘은 줄 높이를 흔들어서
            아이콘을 빼고 글자만 남긴다 — 수단은 바로 위 칩이 이미 그림으로 보여주고 있다.
          */}
          <span>
            {MODE_LABEL[mode]} 기준으로 엽니다. 정확한 소요 시간은 지도 앱이 계산합니다.
          </span>
        </p>
      </div>

      <ul className="space-y-2">
        {ordered.map((link) => (
          <li key={link.provider}>
            <ProviderRow link={link} remembered={link.provider === remembered} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function ProviderRow({ link, remembered }: { link: RouteLink; remembered: boolean }) {
  return (
    <div className="rounded-(--radius-card) border border-(--color-line)">
      <a
        href={link.url}
        onClick={() => rememberProvider(link.provider)}
        className="flex items-center gap-3 px-4 py-3"
      >
        <span
          aria-hidden
          className="size-4 shrink-0 rounded-full border border-(--color-line)"
          style={{ background: PROVIDER_COLOR[link.provider] }}
        />
        <span className="min-w-0 flex-1">
          <span className="block text-body font-medium">
            {link.label}
            {remembered && (
              <span className="pl-1.5 text-caption font-normal text-(--color-ink-soft)">
                지난번
              </span>
            )}
          </span>
          {link.note && (
            <span className="block text-caption leading-relaxed text-(--color-ink-soft)">
              {link.note}
            </span>
          )}
        </span>
        <span aria-hidden className="shrink-0 text-body text-(--color-ink-soft)">
          ›
        </span>
      </a>
      {/* 앱이 없을 때 열 수 있는 길 — 카카오만 웹 주소가 문서화돼 있다 */}
      {link.webUrl && (
        <a
          href={link.webUrl}
          target="_blank"
          rel="noreferrer noopener"
          onClick={() => rememberProvider(link.provider)}
          className="block border-t border-(--color-line) px-4 py-2 text-caption text-(--color-ink-soft)"
        >
          앱이 없으면 웹으로 열기
        </a>
      )}
    </div>
  );
}

/* ────────────────────────── 하루 이동 합계 ────────────────────────── */

/**
 * 그날 이동에 쓰는 총 시간·거리.
 *
 * 추정이 하나라도 섞이면 **합계도 추정**이다 — 실제 경로 값과 섞어 하나의 정확한 숫자처럼
 * 보여주면 안 된다. 범위가 있는 구간은 범위끼리 더한다.
 */
function RouteTotal({ legs, mode }: { legs: Leg[]; mode: TravelMode }) {
  // 합계는 `sumLegs` 가 계산한다 — **화면에 찍힌 값들의 합**이어야 한다 (travel.ts 주석 참고)
  const total = sumLegs(legs);

  return (
    <p className="px-1 pt-2 text-caption">
      <span className="text-(--color-ink-soft)">이동 합계 </span>
      <strong>
        {total.range ? formatRange(total.range) : formatDuration(total.seconds)}
      </strong>
      <span className="text-(--color-ink-soft)"> · {formatDistance(total.meters)}</span>
      <span className="pl-1.5 text-(--color-ink-soft)">
        {' ('}
        {MODE_LABEL[mode]}
        {total.estimated ? ' · 추정' : ' · 실제 경로'})
      </span>
    </p>
  );
}

/* ────────────────────────── 하단 시트 ────────────────────────── */

function Sheet({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  // Esc 로도 닫힌다 — 지도를 덮고 있으므로 나갈 길이 분명해야 한다
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-30 flex items-end" role="dialog" aria-modal="true">
      <button
        type="button"
        aria-label="닫기"
        onClick={onClose}
        className="absolute inset-0 bg-(--color-scrim)"
      />
      <div className="relative mx-auto w-full max-w-md rounded-t-2xl bg-(--color-card) p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
        <div className="flex justify-end pb-2">
          <Button variant="ghost" size="sm" onClick={onClose} className="px-2 py-1 text-meta">
            닫기
          </Button>
        </div>
        {children}
      </div>
    </div>
  );
}

/* ────────────────────────── 일정 폼 (추가 · 수정) ────────────────────────── */

function ItemForm({
  tripId,
  days,
  item,
  place,
  defaultDay,
  onCancel,
  onDone,
  onError,
}: {
  tripId: string;
  days: string[];
  /** 있으면 수정, 없으면 추가 */
  item?: MapItem;
  /** 추가할 때 고른 장소 */
  place?: FoundPlace;
  /** 지도에서 보고 있던 날짜 — 없으면 첫날 */
  defaultDay?: string;
  onCancel: () => void;
  onDone: () => void;
  onError: (m: string | null) => void;
}) {
  const [form, setForm] = useState({
    title: item?.title ?? place?.name ?? '',
    kind: item?.kind ?? guessKind(place?.category ?? null),
    dayDate: item?.dayDate ?? defaultDay ?? days[0] ?? '',
    startTime: item?.startTime?.slice(0, 5) ?? '',
    memo: item?.memo ?? '',
  });
  const [busy, setBusy] = useState(false);

  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) =>
    setForm((f) => ({ ...f, [k]: v }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    onError(null);
    try {
      const body: Record<string, unknown> = {
        title: form.title.trim(),
        kind: form.kind,
        dayDate: form.dayDate || null,
        startTime: form.startTime || null,
        memo: form.memo.trim() || null,
      };
      // 추가할 때만 장소·좌표를 함께 넣는다 (수정에서는 기존 좌표를 건드리지 않는다)
      if (place) {
        body.placeName = place.name;
        body.placeUrl = place.url;
        body.lat = place.lat;
        body.lng = place.lng;
      }
      const res = await fetch(
        item ? `/api/trips/${tripId}/items/${item.id}` : `/api/trips/${tripId}/items`,
        {
          method: item ? 'PATCH' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
      );
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        onError(data.error ?? '저장하지 못했습니다');
        return;
      }
      onDone();
    } catch {
      onError('네트워크 상태를 확인해 주세요');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      {place && (
        <p className="rounded-(--radius-control) bg-(--color-muted) px-3.5 py-2.5 text-caption leading-relaxed">
          <strong>{place.name}</strong>
          <br />
          <span className="text-(--color-ink-soft)">{place.address}</span>
        </p>
      )}

      <label className="block space-y-1.5">
        <span className="text-caption font-medium text-(--color-ink-soft)">무엇을 할지</span>
        <input
          value={form.title}
          onChange={(e) => set('title', e.target.value)}
          maxLength={120}
          required
          className={inputClass}
        />
      </label>

      <div className="flex flex-wrap gap-1.5">
        {KINDS.map((k) => (
          <Button
            key={k}
            variant="tonal"
            size="sm"
            selected={form.kind === k}
            onClick={() => set('kind', k)}
            className="px-2.5 py-1.5 text-caption"
          >
            <Icon name={KIND_ICON[k] ?? 'dot'} size={16} /> {KIND_LABEL[k]}
          </Button>
        ))}
      </div>

      {/* 날짜와 시각을 나란히 두지 않는다 — 좁은 화면에서 date/time 칸이 겹친다 (new-trip.tsx 주석) */}
      <label className="block space-y-1.5">
        <span className="text-caption font-medium text-(--color-ink-soft)">날짜</span>
        <select
          value={form.dayDate}
          onChange={(e) => set('dayDate', e.target.value)}
          className={inputClass}
        >
          <option value="">날짜 미정</option>
          {days.map((d, i) => (
            <option key={d} value={d}>
              {i + 1}일차 · {dayLabel(d)}
            </option>
          ))}
        </select>
        {/* 어느 날에 들어가는지 못 보면 "추가했는데 일정 탭에 없다" 를 겪는다 */}
        <span className="block text-caption leading-relaxed text-(--color-ink-soft)">
          {form.dayDate
            ? `일정 탭의 ${dayLabel(form.dayDate)} 에 추가됩니다.`
            : '일정 탭의 “날짜 미정” 에 추가됩니다.'}
        </span>
      </label>

      <label className="block space-y-1.5">
        <span className="text-caption font-medium text-(--color-ink-soft)">시각 (선택)</span>
        <input
          type="time"
          value={form.startTime}
          onChange={(e) => set('startTime', e.target.value)}
          className={inputClass}
        />
      </label>

      <label className="block space-y-1.5">
        <span className="text-caption font-medium text-(--color-ink-soft)">메모 (선택)</span>
        <textarea
          value={form.memo}
          onChange={(e) => set('memo', e.target.value)}
          rows={2}
          maxLength={2000}
          className={inputClass}
        />
      </label>

      <div className="flex gap-2">
        <Button variant="ghost" onClick={onCancel}>
          취소
        </Button>
        <Button
          type="submit"
          variant="primary"
          size="lg"
          // 이 폼은 오류 문구를 부모(`send`)가 띄운다 — 여기서는 로딩만 표시한다
          state={busy ? 'loading' : 'idle'}
          loadingLabel="저장 중…"
          disabled={form.title.trim().length === 0}
          className="flex-1"
        >
          {item ? '수정' : '일정으로 추가'}
        </Button>
      </div>
    </form>
  );
}

/**
 * 카카오 카테고리 문자열로 종류를 추측한다.
 * 틀려도 사용자가 버튼으로 바로 고칠 수 있으니 **맞을 때 이득만** 취한다.
 */
function guessKind(category: string | null): (typeof KINDS)[number] {
  if (!category) return 'etc';
  if (/음식|카페|디저트|술|주점/.test(category)) return 'eat';
  if (/숙박|호텔|펜션|모텔|게스트/.test(category)) return 'stay';
  if (/관광|명소|문화|공원|박물관|미술/.test(category)) return 'see';
  if (/지하철|공항|터미널|역|버스|교통|주차/.test(category)) return 'move';
  if (/놀이|레저|스포츠|테마/.test(category)) return 'play';
  return 'etc';
}

const inputClass =
  'w-full rounded-(--radius-control) border border-(--color-control-line) bg-(--color-card) px-3.5 py-3 text-input outline-none focus:border-(--color-brand)';
