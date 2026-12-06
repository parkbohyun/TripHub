'use client';

import Link from 'next/link';
import { useState } from 'react';
import { PasswordField } from '@/components/password-field';
import { Button } from '@/components/ui';
import { passwordStrength } from '@/lib/password-strength';

/**
 * 새 비밀번호 입력.
 *
 * **확인란(비밀번호 재입력)을 두지 않는다.** 대신 `PasswordField` 의 보기/숨기기로
 * 직접 확인하게 한다 — 가입 화면과 같은 판단이다. 두 칸을 맞추게 하면 오타를
 * 두 번 똑같이 치는 일이 생기고, 그때 확인란은 아무것도 걸러내지 못한다.
 *
 * **결과를 미리 알린다** — 바꾸면 모든 기기에서 로그아웃된다. 누른 뒤에 알게 되면
 * "왜 다 로그아웃됐지" 가 된다.
 */
export function ResetPasswordForm({ token }: { token: string }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ email: string } | null>(null);

  const strength = passwordStrength(password);
  const canSubmit = password.length > 0 && !strength.blocked && !busy;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/password-reset/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, password }),
      });
      const data = (await res.json()) as { email?: string; error?: string };
      if (!res.ok) {
        setError(data.error ?? '비밀번호를 바꾸지 못했습니다');
        return;
      }
      setDone({ email: data.email ?? '' });
      // 입력값을 메모리에 남겨둘 이유가 없다
      setPassword('');
    } catch {
      setError('네트워크 상태를 확인해 주세요');
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="space-y-5">
        <div className="rounded-(--radius-card) bg-(--color-plus)/10 px-4 py-3.5 text-[14px] leading-relaxed text-(--color-plus)">
          비밀번호를 바꿨습니다.
          {done.email && (
            <>
              {' '}
              이제 <strong className="font-semibold">{done.email}</strong> 로 로그인하실 수
              있습니다.
            </>
          )}
        </div>
        <p className="text-[13px] leading-relaxed text-(--color-ink-soft)">
          보안을 위해 <strong>로그인된 모든 기기에서 로그아웃</strong>했습니다. 다른 기기에서도
          새 비밀번호로 다시 로그인해 주세요.
        </p>
        <Button
          variant="primary"
          size="lg"
          block
          onClick={() => {
            window.location.href = '/login';
          }}
        >
          로그인하기
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-5" noValidate>
      <PasswordField
        value={password}
        onChange={setPassword}
        label="새 비밀번호"
        autoComplete="new-password"
        required
        hint="10자 이상. 기호를 섞는 것보다 길게 쓰는 것이 더 안전합니다."
      />

      {error && <p className="text-[13px] leading-relaxed text-(--color-minus)">{error}</p>}

      {/* 누르기 전에 결과를 알려준다 */}
      <p className="text-[12px] leading-relaxed text-(--color-ink-soft)">
        바꾸면 <strong>로그인된 모든 기기에서 로그아웃</strong>됩니다. 다른 기기에서도 새
        비밀번호로 다시 로그인해야 합니다.
      </p>

      <Button
        type="submit"
        variant="primary"
        size="lg"
        block
        state={busy ? 'loading' : 'idle'}
        loadingLabel="바꾸는 중…"
        disabled={!canSubmit}
      >
        비밀번호 바꾸기
      </Button>

      <p className="text-center text-[13px] text-(--color-ink-soft)">
        <Link href="/login" className="underline">
          취소하고 로그인으로
        </Link>
      </p>
    </form>
  );
}
