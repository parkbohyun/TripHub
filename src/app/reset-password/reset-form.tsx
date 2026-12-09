'use client';

import Link from 'next/link';
import { useState } from 'react';
import { PasswordField } from '@/components/password-field';
import { Button } from '@/components/ui';
import { passwordStrength } from '@/lib/password-strength';

/**
 * 새 비밀번호 입력.
 *
 * **확인 칸(비밀번호 재입력)을 둔다** — 가입 화면과 같다. 전에는 보기/숨기기만으로
 * 충분하다고 봤지만, 사용자 요청으로 두 화면 모두 확인 칸을 두기로 했다. 확인 칸은
 * 다 친 뒤에만(칸을 벗어났을 때) 일치 여부를 보고, 서버로는 보내지 않는다.
 *
 * **결과를 미리 알린다** — 바꾸면 모든 기기에서 로그아웃된다. 누른 뒤에 알게 되면
 * "왜 다 로그아웃됐지" 가 된다.
 */
export function ResetPasswordForm({ token }: { token: string }) {
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [confirmTouched, setConfirmTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ email: string } | null>(null);

  const strength = passwordStrength(password);
  const passwordsMatch = password === passwordConfirm;
  const confirmError =
    confirmTouched && !passwordsMatch ? '비밀번호가 일치하지 않습니다' : null;
  const canSubmit =
    password.length > 0 && !strength.blocked && passwordConfirm.length > 0 && passwordsMatch && !busy;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setConfirmTouched(true);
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
      setPasswordConfirm('');
    } catch {
      setError('네트워크 상태를 확인해 주세요');
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="space-y-5">
        <div className="rounded-(--radius-card) bg-(--color-plus)/10 px-4 py-3.5 text-body leading-relaxed text-(--color-plus)">
          비밀번호를 바꿨습니다.
          {done.email && (
            <>
              {' '}
              이제 <strong className="font-semibold">{done.email}</strong> 로 로그인하실 수
              있습니다.
            </>
          )}
        </div>
        <p className="text-meta leading-relaxed text-(--color-ink-soft)">
          보안을 위해 <strong>로그인된 모든 기기에서 로그아웃</strong>했습니다. 다른 기기에서도
          새 비밀번호로 다시 로그인해 주세요.
        </p>
        <Button
          variant="primary"
          size="lg"
          block
          onClick={() => {
            window.location.href = '/login/email';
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

      <PasswordField
        value={passwordConfirm}
        onChange={setPasswordConfirm}
        onBlur={() => setConfirmTouched(true)}
        label="새 비밀번호 확인"
        autoComplete="new-password"
        showStrength={false}
        required
        {...(confirmError ? { error: confirmError } : {})}
        hint="같은 비밀번호를 한 번 더 입력해 주세요."
      />

      {error && <p className="text-meta leading-relaxed text-(--color-minus)">{error}</p>}

      {/* 누르기 전에 결과를 알려준다 */}
      <p className="text-caption leading-relaxed text-(--color-ink-soft)">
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

      <p className="text-center text-meta text-(--color-ink-soft)">
        <Link href="/login/email" className="underline">
          취소하고 로그인으로
        </Link>
      </p>
    </form>
  );
}
