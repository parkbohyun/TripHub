'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';
import { PasswordField } from '@/components/password-field';
import { Button, INPUT_CLASS, INPUT_CLASS_ERROR } from '@/components/ui';

/**
 * 이메일 로그인 폼 — **첫 화면(`/`)·`/login`·`/login/email` 이 같은 것을 쓴다.**
 *
 * ## 왜 첫 화면으로 올라왔나
 *
 * 전에는 첫 화면에 `이메일로 계속하기` 버튼이 있고, 누르면 `/login/email` 에서 폼이
 * 펼쳐졌다. 즉 **이미 이메일을 쓰기로 정한 사람에게 화면을 한 번 더 넘기게** 했다
 * (사용자 지적). 소셜이 원형 버튼 한 줄로 접힌 뒤에는 폼을 둘 자리가 생겼으므로,
 * 입력칸을 처음부터 보여주고 선택 단계를 없앤다.
 *
 * `/login/email` 은 그대로 남는다 — 가입·비밀번호 재설정 화면이 그 주소를 직접 가리키고
 * (`signup-form.tsx`, `reset-form.tsx`, `forgot-password`), 그 경로로 온 사람에게는
 * 소셜 버튼 없이 폼만 보이는 쪽이 맞다.
 */
export function EmailLogin({
  next,
  /**
   * **첫 화면에서는 끈다.** 폼이 화면 중간에 있는데 자동 포커스를 주면 모바일에서
   * 키보드가 올라오며 화면이 폼까지 스크롤된다 — 제품 설명을 읽기도 전에 입력칸만
   * 남는다. 이메일을 쓰려고 `/login/email` 로 온 사람에게는 켠다.
   */
  autoFocus = false,
}: {
  next?: string;
  autoFocus?: boolean;
}) {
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
          autoFocus={autoFocus}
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
        **확인된 주소에만** 재설정 링크를 보낼 수 있으므로 소셜 경로도 함께 알린다 —
        조건을 못 채우는 사람에게 유일한 길이다.

        문구에서 버튼의 **위치**를 말하지 않는다 ("위의", "이전 화면의"). 이 폼은 소셜
        버튼이 함께 있는 화면과 없는 화면에 모두 들어가므로, 자리를 가리키는 말은 한쪽에서
        반드시 거짓이 된다.
      */}
      <p className="text-caption leading-relaxed text-(--color-ink-soft)">
        <Link href="/forgot-password" className="text-(--color-brand-ink) underline">
          비밀번호를 잊으셨나요?
        </Link>{' '}
        확인된 이메일로 재설정 링크를 보내 드립니다. 계정에 카카오·구글·네이버를 연결해
        두셨다면 그 버튼으로도 들어올 수 있습니다.
      </p>
    </form>
  );
}
