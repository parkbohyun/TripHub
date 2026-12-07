'use client';

import { Icon, type IconName } from '@/components/icons';
import { useEffect, useRef, useState } from 'react';
import { isStaleResponse, placeQueryDecision } from '@/lib/place-query';
import {
  addRecent,
  clearRecent,
  loadRecent,
  type RecentPlace,
  saveRecent,
  suggestQueries,
} from '@/lib/recent-places';
import { Button, FOCUS_RING, INPUT_CLASS } from './ui';

export interface FoundPlace {
  name: string;
  address: string;
  category: string | null;
  lat: number;
  lng: number;
  url: string;
}

/**
 * 장소 검색 입력.
 *
 * 지도를 화면에 띄우지 않는다. 여행 앱에서 실제로 필요한 건 "지도 구경"이 아니라
 * **장소 이름과 링크를 정확히 붙이는 것**이다. 골라두면 일정 카드의 "링크 열기" 로
 * 카카오맵이 열리고, 길찾기는 그 앱이 훨씬 잘한다.
 * (지도 임베드는 JS 키 발급·도메인 등록이 더 필요하고 모바일 데이터도 더 먹는다)
 *
 * 검색이 꺼져 있으면(콘솔 미설정) 그냥 이름 직접 입력으로 조용히 물러난다.
 */
export function PlaceSearch({
  value,
  onChangeName,
  onPick,
  destination,
}: {
  value: string;
  onChangeName: (v: string) => void;
  onPick: (place: FoundPlace) => void;
  /**
   * 여행 목적지. **추천 검색어를 만들 때만** 쓴다 — 목적지를 안 붙이면 카카오 로컬이
   * 전국에서 찾아서 엉뚱한 지역이 나온다(`suggestQueries` 주석 참고).
   * 없으면 추천을 띄우지 않는다.
   */
  destination?: string | null;
}) {
  const [results, setResults] = useState<FoundPlace[] | null>(null);
  const [state, setState] = useState<'idle' | 'searching' | 'off' | 'error'>('idle');
  const [message, setMessage] = useState<string | null>(null);
  /**
   * 최근 고른 장소. 서버가 아니라 **기기에만** 있다.
   * 서버 렌더 시점에는 알 수 없으므로 마운트 후에 읽는다(하이드레이션 불일치 방지).
   */
  const [recent, setRecent] = useState<RecentPlace[]>([]);
  useEffect(() => setRecent(loadRecent()), []);

  const suggestions = suggestQueries(destination);
  /** 결과 없음 화면에 "무엇을 찾았는지" 를 적기 위해, 그 결과를 만든 검색어를 기억한다 */
  const [emptyQuery, setEmptyQuery] = useState<string | null>(null);

  /**
   * 최근·추천을 띄울 때. 입력칸이 비어 있고 검색이 꺼져 있지 않을 때만이다.
   * 검색이 꺼져 있으면(콘솔 미설정) 추천을 눌러도 아무 일도 일어나지 않으므로 띄우지 않는다.
   */
  const showHints =
    value.trim().length === 0 && state !== 'off' && (recent.length > 0 || suggestions.length > 0);

  /**
   * **이 값들은 상태(state)가 아니라 ref 여야 한다.**
   *
   * 전에는 `state` 가 effect 의 의존성에 들어 있었다(`[value, state]`). 그러면
   * effect 안에서 상태를 바꾸는 순간 effect 가 다시 돌아 **무한 재검색 루프**가 된다:
   *
   *   입력 멈춤 → 400ms → setState('searching') → deps 변경 → effect 재실행 → 새 타이머
   *   → fetch 완료 → setState('idle') → deps 변경 → effect 재실행 → 새 타이머 → …
   *
   * 화면에는 "검색 중…" 이 400ms 주기로 떴다 사라졌다 반복하는 것으로 보였지만,
   * 실제로는 **입력창에 두 글자 이상 있는 동안 카카오 API 를 끝없이 호출**하고 있었다.
   * (외부 API 쿼터가 조용히 새는 종류의 버그다)
   */
  /** 검색 기능이 꺼져 있는지(콘솔 미설정) — 한 번 확인하면 다시 시도하지 않는다 */
  const searchOff = useRef(false);
  /** 방금 고른 장소 이름 — 그 이름으로 다시 검색하면 목록이 또 열린다 */
  const justPicked = useRef<string | null>(null);
  /** 요청 순번 — 늦게 도착한 낡은 응답이 새 결과를 덮어쓰지 않게 한다 */
  const seq = useRef(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  /**
   * 하이드레이션 전에 입력한 글자를 살린다.
   *
   * 이 입력은 부모 상태로 제어된다(controlled). 서버 HTML 이 뜬 뒤 React 가 붙기 전에
   * 사용자가 타이핑하면 그 값은 DOM 에만 있고, 하이드레이션 때 React 가 `value`(빈 문자열)로
   * **덮어써서 사라진다.** 화면을 열자마자 장소 이름을 치는 건 흔한 동작이라 실제로 겪는다.
   * → 붙는 순간 DOM 값이 더 최신이면 그걸 위로 올려준다.
   */
  useEffect(() => {
    const typed = inputRef.current?.value ?? '';
    if (typed && typed !== value) onChangeName(typed);
    // 마운트 시 한 번만 — 이후에는 정상적인 controlled 흐름을 따른다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * 장소 하나를 고른다. 결과 목록과 최근 목록이 **같은 경로**를 쓴다 —
   * 두 벌로 두면 한쪽만 최근 목록에 쌓는 식으로 어긋난다.
   *
   * `justPicked` 표시가 핵심이다: `onPick` 이 부모의 이름을 이 장소 이름으로 바꾸면
   * `value` 가 변해 검색 effect 가 다시 돈다. 표시해 두지 않으면 400ms 뒤에 같은 이름으로
   * 다시 검색해 **방금 닫은 목록이 또 열린다.**
   */
  function pick(place: FoundPlace) {
    justPicked.current = place.name;
    onPick(place);
    setResults(null);
    setEmptyQuery(null);
    setState('idle');
    setRecent((list) => {
      const next = addRecent(list, place);
      saveRecent(next);
      return next;
    });
  }

  // 입력이 멈춘 뒤에만 검색한다 (한 글자마다 외부 API 를 때리지 않는다)
  useEffect(() => {
    const decision = placeQueryDecision({
      value,
      searchOff: searchOff.current,
      justPicked: justPicked.current,
    });

    if (!decision.search) {
      // 고른 값 그대로다 → 표시를 건드리지 않는다 (목록을 다시 열지 않는다)
      if (decision.reason === 'picked') return;
      justPicked.current = null;
      if (decision.reason === 'too-short') {
        setResults(null);
        setState('idle');
      }
      return; // 'off' 는 안내 문구를 그대로 둔다
    }

    justPicked.current = null;
    const q = decision.query;
    const id = (seq.current += 1);
    const controller = new AbortController();

    const timeout = setTimeout(async () => {
      setState('searching');
      try {
        const res = await fetch(`/api/places/search?q=${encodeURIComponent(q)}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (isStaleResponse(id, seq.current)) return; // 그 사이 새 입력이 있었다 → 버린다
        if (res.status === 503) {
          const data = (await res.json()) as { error?: string };
          searchOff.current = true;
          setState('off');
          setMessage(data.error ?? null);
          setResults(null);
          return;
        }
        if (!res.ok) {
          setState('error');
          setResults(null);
          return;
        }
        const data = (await res.json()) as { places: FoundPlace[] };
        setResults(data.places);
        // 결과 없음 화면이 "무엇을 찾았는지" 를 적을 수 있게 그 검색어를 함께 기억한다
        setEmptyQuery(data.places.length === 0 ? q : null);
        setState('idle');
      } catch (err) {
        // 입력이 이어져 취소된 것은 실패가 아니다
        if ((err as Error)?.name === 'AbortError' || isStaleResponse(id, seq.current)) return;
        setState('error');
      }
    }, 400);

    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [value]);

  return (
    <div className="space-y-1.5">
      <input
        ref={inputRef}
        value={value}
        onChange={(e) => onChangeName(e.target.value)}
        placeholder="장소 (선택) — 두 글자 이상 입력하면 검색됩니다"
        maxLength={120}
        className={INPUT_CLASS}
      />

      {/*
        입력 전에만 최근·추천을 띄운다. 글자를 치기 시작하면 결과 목록이 그 자리에 오므로
        둘을 같이 보여주면 무엇을 누르는지 헷갈린다.
      */}
      {showHints && (
        <div className="space-y-1.5">
          {recent.length > 0 && (
            <div>
              <div className="flex items-baseline justify-between px-1 pb-1">
                <p className="text-caption font-medium text-(--color-ink-soft)">최근 선택</p>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    clearRecent();
                    setRecent([]);
                  }}
                  className="px-1 py-0 text-caption"
                >
                  지우기
                </Button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {recent.map((p) => (
                  <Button
                    key={`${p.lat},${p.lng}`}
                    variant="tonal"
                    size="sm"
                    onClick={() => pick(p)}
                    className="max-w-full px-2.5 py-1.5 text-caption"
                    title={p.address || p.name}
                  >
                    <span className="truncate">{p.name}</span>
                  </Button>
                ))}
              </div>
            </div>
          )}

          {suggestions.length > 0 && (
            <div>
              <p className="px-1 pb-1 text-caption font-medium text-(--color-ink-soft)">
                이런 걸 찾으시나요
              </p>
              <div className="flex flex-wrap gap-1.5">
                {suggestions.map((q) => (
                  <Button
                    key={q}
                    variant="tonal"
                    size="sm"
                    // 추천은 **검색어**다 — 누르면 입력칸을 채워 평소 검색 경로를 그대로 탄다.
                    // 따로 조회하면 디바운스·낡은응답 차단을 두 번 구현하게 된다.
                    onClick={() => onChangeName(q)}
                    className="px-2.5 py-1.5 text-caption"
                  >
                    {q}
                  </Button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {state === 'searching' && (
        <p className="px-1 text-caption text-(--color-ink-soft)">검색 중…</p>
      )}
      {state === 'off' && message && (
        <p className="px-1 text-caption leading-relaxed text-(--color-ink-soft)">
          {message} 그때까지는 장소 이름을 직접 적어 주세요.
        </p>
      )}
      {state === 'error' && (
        <p className="px-1 text-caption text-(--color-ink-soft)">
          검색에 실패했습니다. 이름을 직접 적어도 됩니다.
        </p>
      )}

      {results && results.length > 0 && (
        <ul className="max-h-52 divide-y divide-(--color-line) overflow-y-auto rounded-(--radius-control) border border-(--color-line)">
          {results.map((place) => (
            <li key={`${place.name}-${place.lat}-${place.lng}`}>
              <button
                type="button"
                onClick={() => pick(place)}
                // 줄 전체가 탭 영역이다 — `Button` 으로 바꾸면 생김새가 맞지 않으므로
                // 포커스 표시만 공통으로 가져온다
                className={`w-full px-3.5 py-2.5 text-left hover:bg-(--color-muted) ${FOCUS_RING}`}
              >
                <p className="text-body">
                  {place.name}
                  {place.category && (
                    <span className="pl-1.5 text-caption text-(--color-ink-soft)">
                      {place.category}
                    </span>
                  )}
                </p>
                <p className="truncate text-caption text-(--color-ink-soft)">{place.address}</p>
              </button>
            </li>
          ))}
        </ul>
      )}
      {/*
        결과 없음 — 한 줄 문구였다. 그러면 "검색이 고장났나" 와 "그런 곳이 없나" 를 구분할
        수 없고, 다음에 무엇을 해야 하는지도 알 수 없다. **그대로 진행해도 된다는 사실**을
        알려주는 게 가장 중요하다 — 장소는 선택 입력이고, 이름만 적어도 일정은 저장된다.
      */}
      {results && results.length === 0 && (
        <div className="rounded-(--radius-control) border border-(--color-line) px-3.5 py-4 text-center">
          <p className="text-meta">
            <Icon name="search" size={14} className="inline" /> &lsquo;{emptyQuery ?? value.trim()}&rsquo; 에 대한 결과가
            없습니다
          </p>
          <p className="pt-1 text-caption leading-relaxed text-(--color-ink-soft)">
            {destination?.trim()
              ? `지역명을 붙여 보세요 (예: ${destination.trim()} ${emptyQuery ?? value.trim()}). `
              : '가게 이름이나 주소를 그대로 넣어 보세요. '}
            적어둔 이름은 그대로 저장되니 <strong>그냥 진행해도 됩니다</strong> — 장소는 선택
            입력이고, 나중에 지정할 수 있습니다.
          </p>
        </div>
      )}
    </div>
  );
}
