'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';
import { PasswordField } from '@/components/password-field';
import { Button, INPUT_CLASS, INPUT_CLASS_ERROR } from '@/components/ui';

/**
 * 이메일 로그인 폼 — `/login/email` 에만 있고 **처음부터 펼쳐져 있다.**
 *
 * 전에는 `/login` 에서 카카오 버튼 아래 접혀 있었다. 이제 이 화면에 오는 사람은 이미
 * 이메일을 고른 사람이라 접어 둘 이유가 없다.
 */
export function EmailLogin({ next }: { next?: string }) {
  const router = useRouter();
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

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <div className="space-y-1.5">
        <label htmlFor={emailId} className="block text-caption font-medium text-(--color-ink-soft)">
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

      {error && <p className="text-meta text-(--color-minus)">{error}</p>}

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

      {/* 가입과 비밀번호 찾기를 **폼 바로 아래** 둔다 — 계정이 없는 사람도 이 화면으로 온다 */}
      <p className="text-center text-meta text-(--color-ink-soft)">
        처음이신가요?{' '}
        <Link
          href={next ? `/signup?next=${encodeURIComponent(next)}` : '/signup'}
          className="text-(--color-brand-ink) underline"
        >
          이메일로 가입
        </Link>
      </p>

      {/*
        **확인된 주소에만** 재설정 링크를 보낼 수 있으므로 카카오 경로도 함께 알린다 —
        조건을 못 채우는 사람에게 유일한 길이다. 이 화면에는 카카오 버튼이 없어서 말로 적는다.
      */}
      <p className="text-caption leading-relaxed text-(--color-ink-soft)">
        <Link href="/forgot-password" className="text-(--color-brand-ink) underline">
          비밀번호를 잊으셨나요?
        </Link>{' '}
        확인된 이메일로 재설정 링크를 보내 드립니다. 계정에 카카오를 연결해 두셨다면 이전
        화면의 <strong>카카오로 계속하기</strong>로도 들어올 수 있습니다.
      </p>
    </form>
  );
}
