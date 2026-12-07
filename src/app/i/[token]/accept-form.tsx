'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui';

export function AcceptForm({
  token,
  defaultName,
  tripId,
}: {
  token: string;
  defaultName: string;
  tripId: string;
}) {
  const router = useRouter();
  const [name, setName] = useState(defaultName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(formEvent: React.FormEvent) {
    formEvent.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/invites/${token}/accept`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: name.trim() }),
      });
      const data = (await res.json()) as { error?: string; tripId?: string };
      if (!res.ok) {
        setError(data.error ?? '참여에 실패했습니다');
        return;
      }
      router.replace(`/t/${data.tripId ?? tripId}`);
    } catch {
      setError('네트워크 상태를 확인해 주세요');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <label className="block space-y-2">
        <span className="text-meta font-medium text-(--color-ink-soft)">
          여행에서 쓸 이름 (동명이인이 있으면 구분되게)
        </span>
        <input
          value={name}
          onChange={(inputEvent) => setName(inputEvent.target.value)}
          maxLength={20}
          required
          className="w-full rounded-(--radius-control) border border-(--color-control-line) px-4 py-3 text-input outline-none focus:border-(--color-brand)"
        />
      </label>

      {error && <p className="text-body text-(--color-minus)">{error}</p>}

      <Button
        type="submit"
        variant="primary"
        size="lg"
        block
        state={busy ? 'loading' : error ? 'error' : 'idle'}
        loadingLabel="참여 중…"
        disabled={name.trim().length === 0}
      >
        이 여행에 참여하기
      </Button>
    </form>
  );
}
