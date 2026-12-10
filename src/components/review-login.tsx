'use client';

import { useState } from 'react';
import { Button } from '@/components/ui';

/**
 * 심사용 로그인 입구.
 *
 * **접힌 상태로 둔다.** 실제 이용자는 이 링크를 쓸 일이 없다 — 로그인 수단을 가리지 않도록
 * 화면 맨 아래 작은 글씨로 둔다.
 *
 * **숨긴 URL(`/review?key=…`) 로 만들지 않은 이유**: 이 앱은 TWA 로 배포되어 **주소창이 없다.**
 * 심사자가 URL 을 입력할 방법이 아예 없어서, 화면에 보이는 입구가 반드시 필요하다.
 * 대신 서버는 환경변수가 없으면 이 컴포넌트를 렌더하지 않고 라우트도 404 를 준다.
 *
 * **첫 화면(`/`)·`/login`·`/login/email` 세 곳에 둔다** (2026-12-11). 전에는 `/login/email`
 * 한 곳에만 있었다 — 그 화면으로 가는 입구가 `이메일로 계속하기` 버튼이었기 때문이다.
 * 그 버튼이 없어지고 이메일 폼이 첫 화면으로 올라왔으므로, 입구도 첫 화면에 둔다.
 * 심사자가 탭을 한 번 덜 하고, 안내문(`docs/appstore-review-notes.md`)도 짧아진다.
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
