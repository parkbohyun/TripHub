'use client';

import { useState } from 'react';
import { Button } from '@/components/ui';

/**
 * 심사용 로그인 입구.
 *
 * **접힌 상태로 둔다.** 실제 이용자는 이 링크를 쓸 일이 없다 — 카카오 버튼을 가리지 않도록
 * 화면 맨 아래 작은 글씨로 둔다.
 *
 * **숨긴 URL(`/review?key=…`) 로 만들지 않은 이유**: 이 앱은 TWA 로 배포되어 **주소창이 없다.**
 * 심사자가 URL 을 입력할 방법이 아예 없어서, 화면에 보이는 입구가 반드시 필요하다.
 * 대신 서버는 환경변수가 없으면 이 컴포넌트를 렌더하지 않고 라우트도 404 를 준다.
 */
export function ReviewLogin({ next }: { next?: string }) {
  const [open, setOpen] = useState(false);
  const [id, setId] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, password }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        setError(data?.error ?? '로그인에 실패했습니다');
        return;
      }
      // 세션 쿠키는 서버가 심었다. 서버 컴포넌트가 다시 렌더되도록 전체 이동을 쓴다.
      window.location.assign(next && next.startsWith('/') ? next : '/');
    } catch {
      setError('네트워크 오류입니다. 잠시 후 다시 시도해 주세요');
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <Button
        variant="ghost"
        size="sm"
        onClick={() => setOpen(true)}
        className="self-start px-1 text-caption underline underline-offset-2"
      >
        심사용 로그인
      </Button>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-3 rounded-(--radius-card) border border-(--color-line) p-4">
      <p className="text-caption font-medium text-(--color-ink-soft)">
        심사용 로그인 (Reviewer sign-in)
      </p>

      <input
        name="review-id"
        autoComplete="off"
        value={id}
        onChange={(e) => setId(e.target.value)}
        placeholder="아이디"
        aria-label="심사용 아이디"
        className="w-full rounded-(--radius-control) border border-(--color-line) px-3 py-2.5 text-input"
      />
      <input
        name="review-password"
        type="password"
        autoComplete="off"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        placeholder="비밀번호"
        aria-label="심사용 비밀번호"
        className="w-full rounded-(--radius-control) border border-(--color-line) px-3 py-2.5 text-input"
      />

      {error && <p className="text-meta text-(--color-minus)">{error}</p>}

      <div className="flex gap-2">
        <Button
          type="submit"
          variant="primary"
          state={busy ? 'loading' : error ? 'error' : 'idle'}
          loadingLabel="확인 중…"
          className="flex-1 py-2.5"
        >
          로그인
        </Button>
        <Button onClick={() => setOpen(false)} className="py-2.5">
          닫기
        </Button>
      </div>
    </form>
  );
}
