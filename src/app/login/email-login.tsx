'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';
import { PasswordField } from '@/components/password-field';
import { Button, INPUT_CLASS, INPUT_CLASS_ERROR } from '@/components/ui';

/**
 * 이메일 로그인 — **접혀 있다.**
 *
 * 카카오가 주 경로다(버튼 한 번으로 끝난다). 이메일 폼을 늘 펼쳐두면 두 입력칸이
 * 카카오 버튼과 같은 무게로 보이고, 처음 오는 사람은 어느 쪽이 쉬운지 알 수 없다.
 */
export function EmailLogin({ next }: { next?: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const emailId = useId();

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), password }),
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        /**
         * 서버 문구를 그대로 쓴다. **어느 쪽이 틀렸는지 우리가 추측해 바꾸지 않는다** —
         * "이메일 또는 비밀번호가 올바르지 않습니다" 는 의도된 모양이다(계정 열거 방지).
         */
        setError(data.error ?? '로그인하지 못했습니다');
        return;
      }
      router.replace(next && next.startsWith('/') ? next : '/');
    } catch {
      setError('네트워크 상태를 확인해 주세요');
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <div className="space-y-2.5">
        <Button variant="secondary" size="lg" block onClick={() => setOpen(true)}>
          이메일로 로그인
        </Button>
        {/*
          **가입 링크를 폼 밖에 둔다.** 전에는 폼을 펼쳐야 보였는데, 계정이 없는 사람은
          "로그인" 을 눌러볼 이유가 없어서 거기까지 가지 않는다 — 가입 경로를 만들어 두고
          찾을 수 없게 둔 셈이었다 (사용자 지적).
        */}
        <p className="text-center text-[13px] text-(--color-ink-soft)">
          계정이 없나요?{' '}
          <Link
            href={next ? `/signup?next=${encodeURIComponent(next)}` : '/signup'}
            className="text-(--color-brand-ink) underline"
          >
            이메일로 가입
          </Link>
        </p>
        {/*
          **비밀번호 찾기도 접힌 상태에서 보여야 한다.**

          폼 안에만 두면, 비밀번호를 잊은 사람은 "이메일로 로그인" 을 눌러 틀린
          비밀번호를 한 번 넣어 본 다음에야 찾기 링크를 보게 된다. 가입 입구를
          폼 안에만 뒀던 것과 **같은 종류의 누락**이다 (사용자가 그걸 지적했다).
        */}
        <p className="text-center text-[12px] text-(--color-ink-soft)">
          <Link href="/forgot-password" className="underline">
            비밀번호를 잊으셨나요?
          </Link>
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <div className="space-y-1.5">
        <label htmlFor={emailId} className="block text-[12px] font-medium text-(--color-ink-soft)">
          이메일
        </label>
        <input
          id={emailId}
          type="email"
          inputMode="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          maxLength={254}
          autoComplete="email"
          autoFocus
          aria-invalid={error ? true : undefined}
          className={error ? INPUT_CLASS_ERROR : INPUT_CLASS}
          placeholder="you@example.com"
        />
      </div>

      {/*
        로그인에서는 강도 표시기를 띄우지 않는다 — 이미 쓰는 비밀번호를 평가할 이유가 없고,
        "약함" 이 떠도 지금 할 수 있는 일이 없다.
      */}
      <PasswordField
        value={password}
        onChange={setPassword}
        label="비밀번호"
        autoComplete="current-password"
        showStrength={false}
        required
      />

      {error && <p className="text-[13px] text-(--color-minus)">{error}</p>}

      <Button
        type="submit"
        variant="primary"
        size="lg"
        block
        state={busy ? 'loading' : 'idle'}
        loadingLabel="확인 중…"
        disabled={email.trim().length === 0 || password.length === 0}
      >
        로그인
      </Button>

      <div className="flex items-baseline justify-between text-[13px]">
        <Button variant="ghost" size="sm" onClick={() => setOpen(false)} className="px-1">
          닫기
        </Button>
        <Link
          href={next ? `/signup?next=${encodeURIComponent(next)}` : '/signup'}
          className="text-(--color-brand-ink) underline"
        >
          이메일로 가입
        </Link>
      </div>

      {/*
        **비밀번호를 잊은 사람이 가장 먼저 보는 화면이 여기다** — 그래서 찾기 경로를
        폼 안에 둔다. 전에는 "재설정 메일은 아직 없습니다" 라고 적혀 있었고 그게
        사실이었다(`0013`). 이제는 있다(`0015`).

        다만 **확인된 주소에만** 보낼 수 있으므로 카카오 경로도 함께 남긴다 —
        조건을 못 채우는 사람에게 유일한 길이다.
      */}
      <p className="text-[11px] leading-relaxed text-(--color-ink-soft)">
        <Link href="/forgot-password" className="text-(--color-brand-ink) underline">
          비밀번호를 잊으셨나요?
        </Link>{' '}
        확인된 이메일로 재설정 링크를 보내 드립니다. 계정에 카카오를 연결해 두셨다면 위의{' '}
        <strong>카카오로 계속하기</strong>로도 들어올 수 있습니다.
      </p>
    </form>
  );
}
