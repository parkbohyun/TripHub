'use client';

import { useId, useState } from 'react';
import { Button, INPUT_CLASS, INPUT_CLASS_ERROR } from '@/components/ui';

/**
 * 재설정 요청 폼.
 *
 * **보낸 뒤에도 "보냈다" 외의 정보를 주지 않는다.** 서버 응답이 계정 존재를 숨기고
 * 있으므로 화면도 그 선을 지켜야 한다 — 여기서 "그런 주소가 없습니다" 를 띄우면
 * 서버가 숨긴 것을 화면이 알려주는 셈이 된다.
 *
 * 성공 화면에서 **입력한 주소를 다시 보여준다.** 오타로 다른 주소에 보낸 경우가
 * 가장 흔한 실패이고, 그때 사용자가 스스로 알아챌 수 있는 유일한 단서다.
 */
export function ForgotPasswordForm() {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const emailId = useId();

  const trimmed = email.trim();

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (trimmed.length === 0 || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/password-reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: trimmed }),
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        // 400(이메일 모양) · 429(횟수 제한) 만 올 수 있다 — 계정 존재는 섞이지 않는다
        setError(data.error ?? '요청하지 못했습니다');
        return;
      }
      setSentTo(trimmed);
    } catch {
      setError('네트워크 상태를 확인해 주세요');
    } finally {
      setBusy(false);
    }
  }

  if (sentTo) {
    return (
      <div className="space-y-4">
        <div className="rounded-(--radius-card) bg-(--color-brand-soft) px-4 py-3.5 text-[14px] leading-relaxed">
          <strong className="font-semibold">{sentTo}</strong> 로 재설정 메일을 보냈습니다
          <span className="text-(--color-ink-soft)">
            {' '}
            — 가입된 주소이고 이메일 확인이 끝난 경우에만 도착합니다.
          </span>
        </div>
        <p className="text-[13px] leading-relaxed text-(--color-ink-soft)">
          링크는 <strong>1시간</strong> 동안만 유효하고 한 번만 쓸 수 있습니다. 메일이 보이지
          않으면 <strong>스팸함</strong>을 확인해 주세요.
        </p>
        {/*
          주소를 고쳐 다시 보낼 길을 남긴다 — 오타가 가장 흔한 실패이고,
          그때 처음부터 다시 들어오게 만들 이유가 없다.
        */}
        <Button variant="ghost" size="sm" onClick={() => setSentTo(null)}>
          다른 주소로 다시 보내기
        </Button>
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

      {error && <p className="text-[13px] text-(--color-minus)">{error}</p>}

      <Button
        type="submit"
        variant="primary"
        size="lg"
        block
        state={busy ? 'loading' : 'idle'}
        loadingLabel="보내는 중…"
        disabled={trimmed.length === 0}
      >
        재설정 메일 보내기
      </Button>
    </form>
  );
}
