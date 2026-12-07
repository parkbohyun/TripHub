'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Icon } from '@/components/icons';
import { Button, INPUT_CLASS } from '@/components/ui';
import {
  normalizeTabs,
  OPTIONAL_TAB_KEYS,
  OPTIONAL_TABS,
  type OptionalTab,
} from '@/lib/trip-tabs';

/**
 * 여행 / 모임 생성 폼.
 *
 * 모임는 **여행과 별개로** 만든다. 다만 서버 쪽은 같은 테이블을 쓴다
 * (모임도 멤버·지출·정산이 전부 필요하고, 정산 엔진이 두 벌이 되면 안 된다 —
 * `db/schema.ts` 의 `trips.kind` 주석 참고). 여기서 다른 것은 **묻는 항목**뿐이다.
 *  - 여행: 목적지 + 시작일·종료일 (날씨·일정이 이것들을 쓴다)
 *  - 모임: 날짜 하나 (하루에 끝난다. 목적지를 물으면 빈칸으로 남는다)
 */
const PRESETS = {
  trip: {
    title: '새 여행 만들기',
    submit: '만들기',
    nameLabel: '여행 이름',
    namePlaceholder: '예) 오사카 3박4일',
    emojis: ['🧳', '🏝️', '⛰️', '🗼', '🍜', '🚗', '🎿', '🏕️'], // allow-emoji: 사용자가 고르는 표지
    defaultEmoji: '🧳', // allow-emoji: 위 목록의 기본값
  },
  /**
   * 화면에 보이는 이름은 **'모임'** 이다 (DB 의 `kind` 는 여전히 `'drink'` — 제약과
   * 마이그레이션을 건드리지 않기 위해 내부 이름은 그대로 둔다).
   *
   * 술 관련 표현과 이모지를 쓰지 않는 이유: 플레이 콘텐츠 등급 설문이 **주류 언급 여부**를
   * 묻고, 잘못 신고하면 앱이 정지될 수 있다. 이 기능의 본질은 "차수마다 참석자가 달라도
   * 각자 낸 만큼만 나눈다" 이고 술은 부수적이다 — 이모지 몇 개로 등급을 내줄 이유가 없다.
   */
  drink: {
    title: '새 모임 만들기',
    submit: '만들기',
    nameLabel: '모임 이름',
    namePlaceholder: '예) 금요일 팀 회식',
    emojis: ['🍽️', '🎉', '🍜', '🍖', '🎤', '🎂', '☕', '🎳'], // allow-emoji: 사용자가 고르는 표지
    defaultEmoji: '🍽️', // allow-emoji: 위 목록의 기본값
  },
} as const;

export type TripKind = keyof typeof PRESETS;

/**
 * 고르는 자리에서 **둘의 차이**를 적는다. 이름만 다른 버튼 두 개로는
 * "모임이 왜 따로 있는지" 를 알 수 없다.
 */
const PICK_HINT: Record<TripKind, { title: string; hint: string }> = {
  trip: {
    title: '여행',
    hint: '날짜가 있고 일정·숙소·준비물까지 같이 관리합니다.',
  },
  drink: {
    title: '모임 (회식·술자리)',
    hint: '여행 없이 돈만 정산합니다. 차수별로 참석자가 달라도 각자 낸 만큼만 나눕니다.',
  },
};

export function NewTripButton({
  defaultName,
  /**
   * 이메일 확인 전이면 **만들기 자체를 열지 않는다** (서버도 403 으로 막는다 —
   * `assertEmailVerified`). 버튼을 눌러 폼을 다 채운 뒤 저장에서 거부되면,
   * 사용자는 입력을 전부 날리고 나서야 이유를 알게 된다.
   */
  locked = false,
}: {
  defaultName: string;
  locked?: boolean;
}) {
  const router = useRouter();
  /**
   * `null` = 닫힘, `'pick'` = 무엇을 만들지 고르는 중, 그 외 = 그 종류의 폼.
   *
   * 전에는 홈에 "새 여행 만들기"·"새 모임 만들기" 버튼이 **각 목록 끝에 하나씩** 있었다.
   * 그러면 모임을 만들려면 여행 목록을 지나 아래까지 내려가야 한다는 걸 알아야 한다.
   * 버튼을 하나로 모으고 **무엇을 만들지 먼저 고르게** 한다 — 그 자리에서 둘의 차이를
   * 설명할 수 있다는 것이 오히려 이득이다(아래 `PICK_HINT`).
   */
  const [step, setStep] = useState<'closed' | 'pick' | TripKind>('closed');
  const kind: TripKind = step === 'drink' ? 'drink' : 'trip';
  const preset = PRESETS[kind];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /**
   * 켤 계획 탭. 전부 켠 상태로 시작하고, 전부 켜져 있으면 **서버에 보내지 않는다**
   * (= NULL 저장 → 나중에 탭이 추가되면 자동으로 나타난다. `lib/trip-tabs.ts` 주석)
   */
  const [tabs, setTabs] = useState<Set<OptionalTab>>(() => new Set(OPTIONAL_TAB_KEYS));
  // 이모지는 프리셋 목록에서 고르지만 타입은 넓게 둔다 (as const 리터럴이 상태를 좁히지 않게)
  const [form, setForm] = useState<{
    name: string;
    destination: string;
    startDate: string;
    endDate: string;
    coverEmoji: string;
  }>({
    name: '',
    destination: '',
    startDate: '',
    endDate: '',
    coverEmoji: preset.defaultEmoji,
  });

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  /** 종류를 고르면 그 종류의 기본 이모지로 맞춘다 (모임에 🧳 가 남아 있으면 어색하다) */
  function choose(next: TripKind) {
    setStep(next);
    setError(null);
    set('coverEmoji', PRESETS[next].defaultEmoji);
  }

  const toggleTab = (key: OptionalTab) =>
    setTabs((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/trips', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind,
          name: form.name.trim(),
          // 모임는 하루다 — 날짜 하나를 시작·종료 양쪽에 넣지 않고 시작일만 채운다
          // (양쪽에 넣으면 목록에 "08.01 ~ 08.01" 로 찍힌다)
          destination: kind === 'drink' ? null : form.destination.trim() || null,
          startDate: form.startDate || null,
          endDate: kind === 'drink' ? null : form.endDate || null,
          coverEmoji: form.coverEmoji,
          // 모임에는 계획 탭이 없다. 전부 켠 상태면 아예 보내지 않는다(= NULL).
          ...(kind === 'drink' || tabs.size === OPTIONAL_TAB_KEYS.length
            ? {}
            : { enabledTabs: normalizeTabs([...tabs]) }),
          displayName: defaultName,
        }),
      });
      const data = (await res.json()) as { id?: string; error?: string };
      if (!res.ok || !data.id) {
        setError(data.error ?? `${kind === 'drink' ? '모임' : '여행'}을 만들지 못했습니다`);
        return;
      }
      // 모임는 곧바로 차수를 적는 화면으로 (서버가 1차 회식을 미리 만들어 둔다)
      router.push(kind === 'drink' ? `/t/${data.id}/drink` : `/t/${data.id}`);
    } catch {
      setError('네트워크 상태를 확인해 주세요');
    } finally {
      setBusy(false);
    }
  }

  if (locked) {
    return (
      <div className="space-y-2">
        <Button variant="primary" size="lg" block disabled>
          + 만들기
        </Button>
        {/* 왜 못 누르는지와 **무엇을 하면 되는지**를 버튼 바로 아래에 둔다 */}
        <p className="text-center text-caption leading-relaxed text-(--color-ink-soft)">
          이메일 확인을 끝내면 만들 수 있습니다. 위의 확인 안내를 따라 주세요.
        </p>
      </div>
    );
  }

  if (step === 'closed') {
    return (
      <Button variant="primary" size="lg" block onClick={() => setStep('pick')}>
        + 만들기
      </Button>
    );
  }

  /**
   * 무엇을 만들지 고르는 단계.
   *
   * 여기서 **둘의 차이를 설명한다.** 버튼 두 개를 나란히 두던 때는 이름만 달랐고,
   * "모임" 이 왜 따로 있는지는 홈 아래쪽 작은 글씨에만 있었다 — 그 글씨는 모임이
   * 하나도 없을 때만 보였다(= 정작 필요한 사람이 못 보는 자리).
   */
  if (step === 'pick') {
    return (
      <div className="space-y-2 rounded-(--radius-card) border border-(--color-line) bg-(--color-card) p-4 shadow-(--shadow-card)">
        <div className="flex items-baseline justify-between">
          <p className="text-meta font-semibold">무엇을 만들까요?</p>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setStep('closed')}
            className="px-1.5 py-0.5 text-caption"
          >
            닫기
          </Button>
        </div>
        {(['trip', 'drink'] as const).map((k) => (
          <Button
            key={k}
            block
            onClick={() => choose(k)}
            className="items-start gap-3 px-4 py-3.5 text-left"
          >
            <span aria-hidden className="text-xl leading-none">
              {PRESETS[k].defaultEmoji}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-body font-semibold">{PICK_HINT[k].title}</span>
              <span className="block pt-0.5 text-caption leading-relaxed font-normal text-(--color-ink-soft)">
                {PICK_HINT[k].hint}
              </span>
            </span>
          </Button>
        ))}
      </div>
    );
  }

  return (
    <form
      onSubmit={submit}
      className="space-y-4 rounded-(--radius-card) border border-(--color-line) bg-(--color-card) p-4 shadow-(--shadow-card)"
    >
      <div className="flex items-baseline justify-between">
        <p className="text-meta font-semibold">{preset.title}</p>
        {/* 종류를 잘못 골랐을 때 닫고 다시 열게 하면 입력한 이름이 날아간다 */}
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setStep('pick')}
          className="px-1.5 py-0.5 text-caption"
        >
          종류 바꾸기
        </Button>
      </div>

      <div className="flex gap-2 overflow-x-auto scrollbar-none pb-1">
        {preset.emojis.map((e) => (
          <Button
            key={e}
            variant="tonal"
            size="sm"
            selected={form.coverEmoji === e}
            onClick={() => set('coverEmoji', e)}
            className="text-xl"
          >
            {e}
          </Button>
        ))}
      </div>

      <Field label={preset.nameLabel}>
        <input
          value={form.name}
          onChange={(e) => set('name', e.target.value)}
          placeholder={preset.namePlaceholder}
          maxLength={60}
          required
          autoFocus
          className={inputClass}
        />
      </Field>

      {kind === 'drink' ? (
        <Field label="날짜">
          <input
            type="date"
            value={form.startDate}
            onChange={(e) => set('startDate', e.target.value)}
            className={inputClass}
          />
        </Field>
      ) : (
        <>
          <Field label="목적지 (선택)">
            <input
              value={form.destination}
              onChange={(e) => set('destination', e.target.value)}
              placeholder="예) 오사카"
              maxLength={60}
              className={inputClass}
            />
          </Field>

          <TripDates form={form} set={set} />

          {/*
            쓸 탭 고르기 — **접지 않고 그대로 보여준다.** 기본이 전부 켜짐이라 그냥
            넘어가도 되고, 당일치기처럼 숙소가 없는 여행은 여기서 바로 끌 수 있다.
            나중에 관리 화면에서도 바꿀 수 있다(입력한 내용은 지워지지 않는다).
          */}
          <Field label="쓸 탭 (나중에 바꿀 수 있어요)">
            <div className="flex flex-wrap gap-1.5">
              {OPTIONAL_TABS.map((tab) => (
                <Button
                  key={tab.key}
                  variant="tonal"
                  size="sm"
                  selected={tabs.has(tab.key)}
                  onClick={() => toggleTab(tab.key)}
                  className="text-meta"
                >
                  <Icon name={tab.icon} size={16} />
                  {tab.label}
                </Button>
              ))}
            </div>
          </Field>
        </>
      )}

      {error && <p className="text-body text-(--color-minus)">{error}</p>}

      <div className="flex gap-2">
        <Button variant="ghost" onClick={() => setStep('closed')}>
          취소
        </Button>
        <Button
          type="submit"
          variant="primary"
          size="lg"
          state={busy ? 'loading' : error ? 'error' : 'idle'}
          loadingLabel="만드는 중…"
          disabled={form.name.trim().length === 0}
          className="flex-1"
        >
          {preset.submit}
        </Button>
      </div>
    </form>
  );
}

function TripDates({
  form,
  set,
}: {
  form: { startDate: string; endDate: string };
  set: (k: 'startDate' | 'endDate', v: string) => void;
}) {
  return (
    <>
      {/*
        날짜 두 칸을 좁은 화면에서 나란히 두면 **겹친다.** 실측(354px 뷰포트):
        칸 하나의 내용 폭이 77px 인데 `2026. 08. 01.` 은 86.8px + 달력 아이콘 약 20px 이 필요하다.
        `input[type=date]` 은 네이티브 컨트롤이라 내용이 박스를 넘쳐도 스크롤이 아니라
        내부 요소가 서로 겹치는 식으로 깨진다(그래서 `scrollWidth` 로도 감지되지 않는다).
        필요한 폭은 로케일 날짜 형식·플랫폼 폰트에 따라 달라지므로 픽셀 임계값을 추측하지 않고
        **좁으면 위아래로 쌓는다.** `min-w-0` 은 혹시 트랙이 좁아져도 넘치지 않게 하는 안전장치.
      */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="시작일">
          <input
            type="date"
            value={form.startDate}
            onChange={(e) => set('startDate', e.target.value)}
            className={inputClass}
          />
        </Field>
        <Field label="종료일">
          <input
            type="date"
            value={form.endDate}
            min={form.startDate || undefined}
            onChange={(e) => set('endDate', e.target.value)}
            className={inputClass}
          />
        </Field>
      </div>
    </>
  );
}

const inputClass = INPUT_CLASS;

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block min-w-0 space-y-1.5">
      <span className="text-caption font-medium text-(--color-ink-soft)">{label}</span>
      {children}
    </label>
  );
}
