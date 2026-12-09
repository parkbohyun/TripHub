'use client';

import { useCallback, useEffect, useState } from 'react';
import { useDevMode } from '@/lib/dev-mode';
import { InstallButton } from './install';
import { Button } from './ui';

/**
 * 이 기기에서 알림 받기 토글.
 *
 * 웹 푸시는 "권한 허용 → 구독 생성 → 서버 저장 → 서비스 워커 수신" 중 어디서든
 * 조용히 실패할 수 있다. 그래서 **어디까지 됐는지 화면에 그대로 보여주고**,
 * 테스트 발송 버튼을 함께 둔다. 안 되는 이유를 모르는 게 가장 답답하다.
 *
 * iOS 는 홈화면에 추가한 상태(standalone)에서만 푸시를 받는다 (16.4+).
 * 사파리 탭에서는 `PushManager` 자체가 없다 → 안내만 하고 물러난다.
 */

type State =
  | 'checking'
  | 'unsupported'
  | 'needs-install' // iOS 사파리 탭
  | 'denied'
  | 'off'
  | 'on';

export function PushToggle() {
  const dev = useDevMode();
  const [state, setState] = useState<State>('checking');
  const [devices, setDevices] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (typeof window === 'undefined') return;

    const iosSafariTab =
      /iP(hone|ad|od)/.test(navigator.userAgent) &&
      !('standalone' in navigator && (navigator as { standalone?: boolean }).standalone);

    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
      setState(iosSafariTab ? 'needs-install' : 'unsupported');
      return;
    }
    if (Notification.permission === 'denied') {
      setState('denied');
      return;
    }

    try {
      const res = await fetch('/api/push/subscribe', { cache: 'no-store' });
      const data = (await res.json()) as { publicKey: string | null; devices: number };
      setDevices(data.devices);

      const reg = await navigator.serviceWorker.getRegistration();
      const sub = await reg?.pushManager.getSubscription();
      setState(sub ? 'on' : 'off');
    } catch {
      setState('off');
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function enable() {
    setBusy(true);
    setNotice(null);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setState(permission === 'denied' ? 'denied' : 'off');
        return;
      }

      const keyRes = await fetch('/api/push/subscribe', { cache: 'no-store' });
      const { publicKey } = (await keyRes.json()) as { publicKey: string | null };
      if (!publicKey) {
        setNotice('서버에 알림 키가 설정되지 않았습니다.');
        return;
      }

      // 서비스 워커가 아직 등록 중일 수 있다
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true, // 브라우저 요구사항 — 받은 푸시는 반드시 알림으로 보여야 한다
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });

      const json = sub.toJSON() as { endpoint?: string; keys?: Record<string, string> };
      const res = await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          endpoint: json.endpoint,
          keys: { p256dh: json.keys?.p256dh, auth: json.keys?.auth },
        }),
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        setNotice(data.error ?? '알림 등록에 실패했습니다.');
        return;
      }
      const data = (await res.json()) as { devices: number };
      setDevices(data.devices);
      setState('on');
      setNotice('이 기기에서 알림을 받습니다.');
    } catch (err) {
      // 원본 오류는 개발자 모드에서만 (`lib/dev-mode.ts`)
      setNotice(
        dev && err instanceof Error
          ? err.message
          : '알림을 켜지 못했습니다. 잠시 후 다시 시도해 주세요.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    setBusy(true);
    setNotice(null);
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        await fetch('/api/push/subscribe', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ endpoint: sub.endpoint }),
        });
        await sub.unsubscribe();
      }
      setState('off');
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function test() {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/push/test', { method: 'POST' });
      const data = (await res.json()) as {
        error?: string;
        sent?: number;
        pruned?: number;
        failed?: number;
      };
      if (!res.ok) {
        setNotice(data.error ?? '테스트 발송에 실패했습니다.');
        return;
      }
      setNotice(
        data.sent
          ? `${data.sent}개 기기로 보냈습니다. 알림이 오지 않으면 기기 알림 설정을 확인해 주세요.`
          : `보낼 기기가 없습니다 (만료 ${data.pruned ?? 0} · 실패 ${data.failed ?? 0}).`,
      );
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <div>
        <p className="text-body font-medium">알림</p>
        <p className="pt-0.5 text-caption leading-relaxed text-(--color-ink-soft)">
          이 기기에서 알림을 받을지 정합니다. 어떤 종류를 받을지는 아래에서 고를 수 있습니다.
          내가 한 일은 나에게 알리지 않습니다.
        </p>
      </div>

      {state === 'checking' && (
        <p className="text-caption text-(--color-ink-soft)">확인 중…</p>
      )}

      {state === 'needs-install' && (
        <div className="space-y-2">
          <p className="rounded-(--radius-control) bg-(--color-muted) px-3.5 py-2.5 text-caption leading-relaxed text-(--color-ink-soft)">
            iPhone·iPad 는 <strong>홈 화면에 추가</strong>한 뒤에만 알림을 받을 수 있습니다.
          </p>
          <InstallButton />
        </div>
      )}

      {state === 'unsupported' && (
        <p className="rounded-(--radius-control) bg-(--color-muted) px-3.5 py-2.5 text-caption text-(--color-ink-soft)">
          이 브라우저는 웹 알림을 지원하지 않습니다.
        </p>
      )}

      {state === 'denied' && (
        <p className="rounded-(--radius-control) bg-(--color-muted) px-3.5 py-2.5 text-caption leading-relaxed text-(--color-ink-soft)">
          알림이 차단되어 있습니다. 브라우저의 사이트 설정에서 알림을 허용으로 바꾼 뒤 다시
          시도해 주세요.
        </p>
      )}

      {(state === 'off' || state === 'on') && (
        <>
          {/* 설치되지 않은 브라우저면 여기서도 추가를 권한다 (설치 상태면 스스로 숨는다) */}
          <InstallButton />
          <div className="flex gap-2">
            {state === 'off' ? (
              <Button
                variant="primary"
                onClick={enable}
                state={busy ? 'loading' : 'idle'}
                loadingLabel="처리 중…"
                className="flex-1"
              >
                이 기기에서 알림 받기
              </Button>
            ) : (
              <>
                {/* 테스트 발송은 진단용이다 — 개발자 모드에서만 (`lib/dev-mode.ts`) */}
                {dev ? (
                  <Button onClick={test} state={busy ? 'loading' : 'idle'} className="flex-1">
                    테스트 알림
                  </Button>
                ) : (
                  <p className="flex-1 self-center text-meta text-(--color-ink-soft)">
                    이 기기에서 알림을 받고 있습니다.
                  </p>
                )}
                <Button variant="ghost" onClick={disable} disabled={busy}>
                  끄기
                </Button>
              </>
            )}
          </div>
          {dev && devices > 0 && (
            <p className="text-caption text-(--color-ink-soft)">
              내 계정에 등록된 기기 {devices}대
            </p>
          )}
        </>
      )}

      {notice && <p className="text-caption leading-relaxed text-(--color-brand-ink)">{notice}</p>}
    </div>
  );
}

/**
 * VAPID 공개키(base64url) → `applicationServerKey`.
 *
 * `Uint8Array` 대신 `ArrayBuffer` 를 돌려준다 — TS 최신 lib 에서 `Uint8Array` 의
 * 버퍼 타입이 `ArrayBufferLike`(SharedArrayBuffer 포함)로 넓어져 `BufferSource` 에
 * 그대로 들어가지 않는다.
 */
function urlBase64ToUint8Array(base64: string): ArrayBuffer {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const normalized = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(normalized);
  const buffer = new ArrayBuffer(raw.length);
  const view = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i += 1) view[i] = raw.charCodeAt(i);
  return buffer;
}
