'use client';

import { BrandMark } from '@/components/brand';
import { Icon, type IconName } from '@/components/icons';
import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';
import { PushToggle } from '@/components/push-toggle';
import { Button, INPUT_CLASS, INPUT_CLASS_ERROR } from '@/components/ui';

/**
 * 가입 직후 온보딩.
 *
 * ## 왜 가입 폼에 다 넣지 않았나
 *
 * 가입 폼이 길어지면 거기서 그만두는 사람이 생긴다. 그래서 **가입에 꼭 필요한 것**
 * (이메일·비밀번호·이름·동의)만 폼에 두고, 나머지는 들어온 뒤에 묻는다.
 *
 * ## 모든 단계를 건너뛸 수 있다
 *
 * 프로필도 알림도 **지금 안 해도 앱을 쓸 수 있다.** 막아 세우면 온보딩이 관문이 되고,
 * 그건 사용자가 원한 것(여행 만들기)을 미루게 만든다. 그래서 각 단계에 "나중에" 가 있고
 * 마지막에만 "시작하기" 를 둔다.
 *
 * ## 알림 권한을 **첫 화면에서 묻지 않는다**
 *
 * 브라우저 권한 창은 거절되면 **다시 물을 수 없다**(사용자가 설정에서 직접 풀어야 한다).
 * 그래서 "왜 필요한지" 를 먼저 보여주고, 사용자가 누를 때만 실제 권한 창을 띄운다
 * (`PushToggle` 이 그렇게 동작한다).
 */
type Step = 'welcome' | 'profile' | 'notify';

const ALL_STEPS: Step[] = ['welcome', 'profile', 'notify'];

/**
 * `withNotify=false` 는 iOS 앱 — 알림이 없는 버전이라 그 단계를 뺀다.
 * 진행 표시(1/3)도 같이 줄어야 해서 단계 목록 자체에서 뺀다.
 */
export function WelcomeSteps({
  nickname,
  withNotify = true,
}: {
  nickname: string;
  withNotify?: boolean;
}) {
  const ORDER = withNotify ? ALL_STEPS : ALL_STEPS.filter((s) => s !== 'notify');
  const router = useRouter();
  const [step, setStep] = useState<Step>('welcome');
  const index = ORDER.indexOf(step);

  const goNext = () => {
    const next = ORDER[index + 1];
    if (next) setStep(next);
    else finish();
  };

  /** 온보딩을 끝낸다. `replace` 라서 뒤로 가기로 다시 오지 않는다. */
  const finish = () => router.replace('/');

  return (
    <div className="space-y-6">
      {/* 몇 단계 중 몇 번째인지 — 끝이 안 보이면 중간에 그만둔다 */}
      <div className="flex gap-1.5" aria-hidden>
        {ORDER.map((s, i) => (
          <span
            key={s}
            className={`h-1 flex-1 rounded-full ${
              i <= index ? 'bg-(--color-brand)' : 'bg-(--color-muted)'
            }`}
          />
        ))}
      </div>

      {step === 'welcome' && <Welcome nickname={nickname} onNext={goNext} />}
      {step === 'profile' && <Profile nickname={nickname} onNext={goNext} />}
      {step === 'notify' && <Notify onFinish={finish} />}

      <p className="text-center text-caption text-(--color-ink-soft)">
        {index + 1} / {ORDER.length}
      </p>
    </div>
  );
}

function Welcome({ nickname, onNext }: { nickname: string; onNext: () => void }) {
  return (
    <section className="space-y-5">
      <div className="space-y-2">
        <BrandMark size={32} />
        <h1 className="text-heading font-bold tracking-tight">{nickname}님, 반갑습니다</h1>
        <p className="text-body leading-relaxed text-(--color-ink-soft)">
          여행이나 모임을 만들고 초대 링크를 보내면, 지출은 자동으로 나눠지고 마지막에
          누가 누구에게 얼마를 보낼지가 정리되어 나옵니다.
        </p>
      </div>

      <ul className="space-y-2.5">
        {[
          ['receipt', '지출을 넣으면', '금액과 결제자만 넣으면 N분의 1이 자동으로 계산됩니다'],
          ['wallet', '정산은 최소 송금으로', '여럿이 얽혀도 송금 건수를 가장 적게 정리합니다'],
          ['link', '초대는 링크 하나로', '카톡·QR로 보내면 받은 사람이 바로 참여합니다'],
        ].map(([icon, title, body]) => (
          <li
            key={title}
            className="flex items-start gap-3 rounded-(--radius-control) border border-(--color-line) px-4 py-3"
          >
            <Icon name={icon as IconName} size={20} className="mt-0.5 text-(--color-brand-ink)" />
            <span className="min-w-0">
              <span className="block text-body font-medium">{title}</span>
              <span className="block pt-0.5 text-caption leading-relaxed text-(--color-ink-soft)">
                {body}
              </span>
            </span>
          </li>
        ))}
      </ul>

      <Button variant="primary" size="lg" block onClick={onNext}>
        다음
      </Button>
    </section>
  );
}

/**
 * 프로필 설정 — 이름만 묻는다.
 *
 * 사진 업로드를 두지 않는다. 이 앱은 카메라·사진첩에 접근하지 않고(개인정보처리방침에
 * 그렇게 적혀 있다), 업로드를 넣으면 그 약속부터 바꿔야 한다. 카카오로 들어온 사람은
 * 프로필 사진이 이미 있고, 없는 사람은 이름 첫 글자 아바타가 쓰인다(`Avatar`).
 */
function Profile({ nickname, onNext }: { nickname: string; onNext: () => void }) {
  const [name, setName] = useState(nickname);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputId = useId();

  const trimmed = name.trim();
  const changed = trimmed !== nickname;

  async function save() {
    if (!changed) {
      onNext();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/me', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nickname: trimmed }),
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        setError(data.error ?? '저장하지 못했습니다');
        return;
      }
      onNext();
    } catch {
      setError('네트워크 상태를 확인해 주세요');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-5">
      <div className="space-y-2">
        <h1 className="text-heading font-bold tracking-tight">이름을 확인해 주세요</h1>
        <p className="text-body leading-relaxed text-(--color-ink-soft)">
          여행 멤버에게 보이는 이름입니다. 여행마다 따로 정할 수도 있어서 지금 안 바꿔도
          됩니다.
        </p>
      </div>

      <div className="space-y-1.5">
        <label htmlFor={inputId} className="block text-caption font-medium text-(--color-ink-soft)">
          이름
        </label>
        <input
          id={inputId}
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={20}
          autoComplete="name"
          aria-invalid={error ? true : undefined}
          className={error ? INPUT_CLASS_ERROR : INPUT_CLASS}
        />
        {error ? (
          <p className="px-1 text-caption text-(--color-minus)">{error}</p>
        ) : (
          <p className="px-1 text-caption text-(--color-ink-soft)">{trimmed.length}/20</p>
        )}
      </div>

      <div className="flex gap-2">
        <Button variant="ghost" onClick={onNext}>
          나중에
        </Button>
        <Button
          variant="primary"
          size="lg"
          state={busy ? 'loading' : error ? 'error' : 'idle'}
          loadingLabel="저장 중…"
          onClick={save}
          disabled={trimmed.length === 0}
          className="flex-1"
        >
          {changed ? '저장하고 다음' : '다음'}
        </Button>
      </div>
    </section>
  );
}

function Notify({ onFinish }: { onFinish: () => void }) {
  return (
    <section className="space-y-5">
      <div className="space-y-2">
        <h1 className="text-heading font-bold tracking-tight">알림을 받으시겠어요?</h1>
        <p className="text-body leading-relaxed text-(--color-ink-soft)">
          정산이 확정됐을 때, 누가 돈을 보냈을 때, 일정이 임박했을 때 알려 드립니다.
          <strong> 내가 한 일은 알리지 않습니다.</strong>
        </p>
      </div>

      {/*
        `PushToggle` 은 **누를 때** 브라우저 권한 창을 띄운다. 이 화면에 들어온 것만으로
        권한을 묻지 않는다 — 권한 창은 한 번 거절되면 다시 물을 수 없고, 그러면
        "무엇 때문에 필요한지" 를 설명할 기회도 같이 사라진다.
      */}
      <PushToggle />

      <div className="flex gap-2">
        <Button variant="ghost" onClick={onFinish}>
          나중에
        </Button>
        <Button variant="primary" size="lg" onClick={onFinish} className="flex-1">
          시작하기
        </Button>
      </div>

      <p className="text-caption leading-relaxed text-(--color-ink-soft)">
        알림은 설정에서 언제든 켜고 끌 수 있고, 종류별로도 고를 수 있습니다.
      </p>
    </section>
  );
}
