'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { flush, listPending, supported, type PendingExpense } from '@/lib/offline-queue';
import { Button, formatMinor } from './ui';

/**
 * 오프라인 상태와 대기 중인 지출을 알려주는 띠.
 *
 * 조용히 큐에 쌓아두기만 하면 사용자는 "저장이 됐나?" 를 알 수 없다.
 * 몇 건이 대기 중이고 언제 전송됐는지 보이는 게 중요하다 — 돈 이야기다.
 */
export function OfflineBar({ tripId, currency }: { tripId: string; currency: string }) {
  const router = useRouter();
  const [pending, setPending] = useState<PendingExpense[]>([]);
  const [online, setOnline] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!supported()) return;
    setPending(await listPending(tripId));
  }, [tripId]);

  const sync = useCallback(async () => {
    if (!supported()) return;
    setSyncing(true);
    try {
      const result = await flush();
      await refresh();
      if (result.sent > 0) {
        setNotice(`${result.sent}건 전송 완료`);
        router.refresh();
        setTimeout(() => setNotice(null), 3000);
      }
      if (result.rejected.length > 0) {
        setNotice(
          `${result.rejected.length}건은 저장할 수 없어 삭제했습니다 (${result.rejected[0]?.error})`,
        );
      }
    } finally {
      setSyncing(false);
    }
  }, [refresh, router]);

  useEffect(() => {
    if (!supported()) return;

    setOnline(navigator.onLine);
    void refresh();
    void sync();

    const onOnline = () => {
      setOnline(true);
      void sync();
    };
    const onOffline = () => setOnline(false);
    // 다른 탭이 큐에 넣었거나 입력 폼이 큐에 넣은 경우
    const onQueued = () => void refresh();

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('triphub:queued', onQueued);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('triphub:queued', onQueued);
    };
  }, [refresh, sync]);

  if (pending.length === 0 && online && !notice) return null;

  const total = pending.reduce((s, p) => s + p.amount, 0);

  return (
    <div className="mx-auto max-w-md px-5 pt-3">
      <div className="rounded-(--radius-control) bg-(--color-brand-soft) px-3.5 py-2.5 text-meta">
        {pending.length > 0 ? (
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <p className="font-medium">
                전송 대기 {pending.length}건 · {formatMinor(total, currency)}
              </p>
              <p className="text-caption text-(--color-ink-soft)">
                {online
                  ? '연결되어 있습니다. 자동으로 다시 시도합니다.'
                  : '오프라인 — 연결되면 자동으로 전송됩니다.'}
              </p>
            </div>
            <Button
              variant="primary"
              size="sm"
              onClick={sync}
              state={syncing ? 'loading' : 'idle'}
              loadingLabel="전송 중…"
              disabled={!online}
              className="px-2.5 py-1.5 text-caption"
            >
              지금 전송
            </Button>
          </div>
        ) : !online ? (
          <p>오프라인 — 마지막으로 불러온 내용을 보고 있습니다.</p>
        ) : (
          <p>{notice}</p>
        )}
        {pending.length > 0 && notice && (
          <p className="pt-1 text-caption text-(--color-ink-soft)">{notice}</p>
        )}
      </div>
    </div>
  );
}
