'use client';

import { useEffect, useState } from 'react';
import { Icon, type IconName } from './icons';
import { Button, FOCUS_RING } from './ui';

interface Prefs {
  settle: boolean;
  expense: boolean;
  plan: boolean;
  member: boolean;
  packing: boolean;
  booking: boolean;
  planLeadMinutes: number;
}

type Category = Exclude<keyof Prefs, 'planLeadMinutes'>;

/**
 * 알림 종류 선택.
 *
 * 개별 이벤트가 아니라 **큰 카테고리 단위**로 둔다. 이벤트는 20종에 가깝고
 * 그걸 하나하나 토글로 늘어놓으면 아무도 안 읽는다. 사용자가 실제로 하고 싶은 판단은
 * "지출 알림이 너무 자주 와서 끄고 싶다" 수준이다.
 *
 * 각 항목에 **무엇이 오는지** 를 적어둔다 — 이름만 보고는 끌지 말지 판단할 수 없다.
 *
 * 시인성에서 한 번 실패했다. 처음에는 iOS 풍 스위치만 뒀는데
 *  ① OFF 트랙 색이 카드 배경과 거의 같아서 스위치가 있는지도 안 보였고,
 *  ② 상태를 알려주는 글자가 없어서 색·위치만으로 판단해야 했고,
 *  ③ 스위치만 눌릴 수 있어서 "눌러도 되는 곳"이 어디인지 알 수 없었다.
 * → 테두리를 넣어 OFF 도 형태가 보이게 하고, **켜짐/꺼짐 글자를 함께** 적고,
 *   줄 전체를 버튼으로 만들었다.
 */
const CATEGORIES: { key: Category; icon: IconName; label: string; detail: string }[] = [
  { key: 'settle', icon: 'wallet', label: '정산', detail: '확정 · 보냈어요 · 입금 확인' },
  { key: 'expense', icon: 'receipt', label: '지출', detail: '등록 · 금액 변경 · 삭제' },
  { key: 'plan', icon: 'calendar', label: '일정', detail: '등록 · 시간 변경 · 삭제 · 시작 임박' },
  { key: 'member', icon: 'users', label: '멤버', detail: '참여 · 나감 · 권한 변경' },
  { key: 'packing', icon: 'backpack', label: '준비물', detail: '추가 · 내 담당 지정 · 전부 완료' },
  { key: 'booking', icon: 'bed', label: '예약', detail: '등록 · 지출로 등록' },
];

const LEADS = [
  { value: 0, label: '정시' },
  { value: 10, label: '10분 전' },
  { value: 30, label: '30분 전' },
  { value: 60, label: '1시간 전' },
  { value: 120, label: '2시간 전' },
] as const;

export function NotifyPrefs() {
  const [prefs, setPrefs] = useState<Prefs | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch('/api/push/prefs', { cache: 'no-store' });
        if (res.ok) setPrefs((await res.json()) as Prefs);
      } catch {
        setError('설정을 불러오지 못했습니다');
      }
    })();
  }, []);

  async function save(patch: Partial<Prefs>) {
    if (!prefs) return;
    // 먼저 화면을 바꾸고 저장한다 — 토글은 즉시 반응해야 한다
    const optimistic = { ...prefs, ...patch };
    setPrefs(optimistic);
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/push/prefs', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        setError(data.error ?? '저장하지 못했습니다');
        setPrefs(prefs); // 되돌린다
        return;
      }
      setPrefs((await res.json()) as Prefs);
    } catch {
      setError('네트워크 상태를 확인해 주세요');
      setPrefs(prefs);
    } finally {
      setBusy(false);
    }
  }

  if (!prefs) {
    return <p className="text-caption text-(--color-ink-soft)">설정을 불러오는 중…</p>;
  }

  const allOff = CATEGORIES.every((c) => !prefs[c.key]);

  return (
    <div className="space-y-3">
      <ul className="divide-y divide-(--color-line)">
        {CATEGORIES.map((cat) => {
          const on = prefs[cat.key];
          return (
            <li key={cat.key}>
              {/*
                줄 전체를 버튼으로 만든다 — 스위치만 누를 수 있으면 손가락으로 맞히기 어렵고,
                눌러도 되는 영역인지도 알 수 없다. 중첩 버튼을 피하려고 스위치는 장식으로 둔다.
              */}
              <button
                type="button"
                aria-pressed={on}
                aria-label={`${cat.label} 알림 ${on ? '켜짐' : '꺼짐'}`}
                disabled={busy}
                onClick={() => save({ [cat.key]: !on } as Partial<Prefs>)}
                className={`flex w-full items-center gap-3 rounded-(--radius-chip) py-3 text-left disabled:opacity-50 ${FOCUS_RING}`}
              >
                <Icon name={cat.icon} size={20} className="text-(--color-ink-soft)" />
                <span className="min-w-0 flex-1">
                  <span className="block text-body font-medium">{cat.label}</span>
                  <span className="block text-caption leading-relaxed text-(--color-ink-soft)">
                    {cat.detail}
                  </span>
                </span>

                {/* 상태를 글자로도 적는다 — 색과 위치만으로는 판단이 안 된다 */}
                <span
                  aria-hidden
                  className={`shrink-0 text-caption font-semibold ${
                    on ? 'text-(--color-brand-ink)' : 'text-(--color-ink-soft)'
                  }`}
                >
                  {on ? '켜짐' : '꺼짐'}
                </span>

                <span
                  aria-hidden
                  className={`relative h-7 w-12 shrink-0 rounded-full border-2 transition-colors ${
                    on
                      ? 'border-(--color-brand) bg-(--color-brand)'
                      : 'border-(--color-line) bg-(--color-muted)'
                  }`}
                >
                  {/*
                    손잡이에 테두리를 둔다. 켜짐일 때는 브랜드색 트랙 위라 바탕만으로도
                    보이지만, **꺼짐일 때는 연한 회색 트랙 위**라 바탕 차이가 1.1:1 밖에
                    안 된다 — 그림자에만 기대면 사실상 안 보인다.
                  */}
                  <span
                    className={`absolute top-0.5 size-5 rounded-full border border-(--color-control-line) bg-(--color-card) shadow-md transition-transform ${
                      on ? 'translate-x-[22px]' : 'translate-x-0.5'
                    }`}
                  />
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      <div className="flex gap-1.5">
        <Button
          variant="tonal"
          size="sm"
          disabled={busy}
          onClick={() =>
            save(
              Object.fromEntries(CATEGORIES.map((c) => [c.key, true])) as Partial<Prefs>,
            )
          }
          className="flex-1 text-caption"
        >
          전체 켜기
        </Button>
        <Button
          variant="tonal"
          size="sm"
          disabled={busy}
          onClick={() =>
            save(
              Object.fromEntries(CATEGORIES.map((c) => [c.key, false])) as Partial<Prefs>,
            )
          }
          className="flex-1 text-caption"
        >
          전체 끄기
        </Button>
      </div>

      {prefs.plan && (
        <div className="rounded-(--radius-control) bg-(--color-muted) px-3.5 py-3">
          <p className="pb-2 text-caption font-medium">일정 시작 알림 시점</p>
          <div className="flex flex-wrap gap-1.5">
            {LEADS.map((lead) => (
              <Button
                key={lead.value}
                // 알림 설정은 카드(muted) 위에 놓이므로 미선택 바탕을 card 색으로 띄운다
                variant={prefs.planLeadMinutes === lead.value ? 'primary' : 'secondary'}
                size="sm"
                selected={prefs.planLeadMinutes === lead.value}
                disabled={busy}
                onClick={() => save({ planLeadMinutes: lead.value })}
                className="px-2.5 py-1.5 text-caption"
              >
                {lead.label}
              </Button>
            ))}
          </div>
          <p className="pt-2 text-caption leading-relaxed text-(--color-ink-soft)">
            <strong>시각을 입력한 일정만</strong> 알립니다. 날짜만 정해둔 일정은 언제 알려야
            할지 알 수 없어 보내지 않습니다.
          </p>
        </div>
      )}

      {allOff && (
        <p className="rounded-(--radius-control) bg-(--color-muted) px-3.5 py-2.5 text-caption text-(--color-ink-soft)">
          모든 종류를 껐습니다. 알림이 오지 않습니다.
        </p>
      )}

      {error && <p className="text-caption text-(--color-minus)">{error}</p>}
    </div>
  );
}
