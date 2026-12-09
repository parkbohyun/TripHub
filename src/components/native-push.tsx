'use client';

import { useCallback, useEffect, useState } from 'react';
import { useDevMode } from '@/lib/dev-mode';
import { isIOSApp } from '@/lib/native-app';
import { Button } from './ui';

/**
 * iOS 앱 알림 (APNs) — 웹 푸시 토글(`push-toggle.tsx`)의 앱판.
 *
 * 앱의 WKWebView 에서는 웹 푸시가 동작하지 않아 `@capacitor/push-notifications` 로 받는다.
 * 웹 번들에 `@capacitor/core` 를 넣지 않고 `window.Capacitor.Plugins` 전역으로 부른다
 * (`lib/native-app.ts` 의 `nativeShare` 와 같은 방식).
 *
 * ## "켜짐" 의 기준
 * OS 권한이 허용됐고 **이 기기 토큰을 서버에 등록했다**(localStorage 에 토큰이 있다).
 * 권한만으로 켜짐을 판단하지 않는 이유: 사용자가 "끄기" 를 눌러도 OS 권한은 그대로 남는다.
 */

interface PermissionStatus {
  receive: 'prompt' | 'prompt-with-rationale' | 'granted' | 'denied';
}
interface ListenerHandle {
  remove(): Promise<void> | void;
}
/**
 * **주입된 플러그인의 `addListener` 는 핸들을 바로 돌려준다** (`native-bridge.js` 의 `cap.addListener`).
 * `@capacitor/core` 의 `registerPlugin` 을 거치면 Promise 가 되지만 우리는 전역으로 부르므로
 * 둘 다 받는다 — Promise 로만 가정하고 `.then` 을 붙였다가 토큰 등록이 통째로 실패했다.
 */
type MaybeHandle = ListenerHandle | Promise<ListenerHandle>;
interface PushPlugin {
  checkPermissions(): Promise<PermissionStatus>;
  requestPermissions(): Promise<PermissionStatus>;
  register(): Promise<void>;
  unregister?(): Promise<void>;
  addListener(event: 'registration', cb: (t: { value: string }) => void): MaybeHandle;
  addListener(event: 'registrationError', cb: (e: { error: string }) => void): MaybeHandle;
  addListener(
    event: 'pushNotificationActionPerformed',
    cb: (a: { notification: { data?: Record<string, unknown> } }) => void,
  ): MaybeHandle;
}

const TOKEN_KEY = 'th_apns_token';

function pushPlugin(): PushPlugin | null {
  if (typeof window === 'undefined' || !isIOSApp()) return null;
  const cap = (
    window as {
      Capacitor?: { isPluginAvailable?: (n: string) => boolean; Plugins?: { PushNotifications?: PushPlugin } };
    }
  ).Capacitor;
  // 플러그인이 없는 옛 빌드에서 부르면 브리지가 응답하지 않는다 (`apple-sign-in.tsx` 주석)
  if (!cap?.isPluginAvailable?.('PushNotifications')) return null;
  return cap.Plugins?.PushNotifications ?? null;
}

/** `register()` 를 부르고 토큰이 올 때까지 기다린다. 토큰은 이벤트로만 온다 */
async function obtainToken(plugin: PushPlugin): Promise<string> {
  const handles: ListenerHandle[] = [];
  try {
    return await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('기기 토큰을 받지 못했습니다')), 20_000);
      void Promise.resolve(
        plugin.addListener('registration', (t) => {
          clearTimeout(timer);
          resolve(t.value);
        }),
      ).then((h) => handles.push(h));
      void Promise.resolve(
        plugin.addListener('registrationError', (e) => {
          clearTimeout(timer);
          reject(new Error(e.error || '알림 등록에 실패했습니다'));
        }),
      ).then((h) => handles.push(h));
      Promise.resolve(plugin.register()).catch(reject);
    });
  } finally {
    for (const h of handles) void Promise.resolve(h?.remove?.()).catch(() => undefined);
  }
}

async function saveToken(token: string): Promise<Response> {
  return fetch('/api/push/apns', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  });
}

async function releaseToken(token: string): Promise<void> {
  await fetch('/api/push/apns', {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  }).catch(() => undefined);
}

/** 알림을 눌렀을 때 열 경로 — 같은 사이트 안의 경로만 (`url` 은 서버가 넣는다) */
function safePath(value: unknown): string | null {
  return typeof value === 'string' && /^\/(?!\/)/.test(value) ? value : null;
}

/**
 * 루트 레이아웃에 한 번 둔다. 화면은 없다.
 *
 * 1. **알림을 누르면 그 화면으로 간다.** 앱이 꺼져 있다가 알림으로 켜진 경우에도 플러그인이
 *    이벤트를 들고 있다가 리스너가 붙는 순간 넘겨준다.
 * 2. **켜 둔 기기는 열 때마다 토큰을 다시 보낸다.** 애플은 토큰을 예고 없이 바꿀 수 있고,
 *    같은 기기에 다른 계정으로 로그인했다면 여기서 소유자가 넘어간다.
 *    로그인이 풀린 상태(401)면 서버에서 이 기기를 지운다 — 남의 알림을 받지 않게.
 */
export function NativePushBoot() {
  useEffect(() => {
    const plugin = pushPlugin();
    if (!plugin) return;
    const w = window as { __thPushBoot?: boolean };
    if (w.__thPushBoot) return;
    w.__thPushBoot = true;

    plugin.addListener('pushNotificationActionPerformed', (action) => {
      const path = safePath(action.notification.data?.url);
      if (path && path !== window.location.pathname) window.location.assign(path);
    });

    const stored = localStorage.getItem(TOKEN_KEY);
    if (!stored) return;
    void (async () => {
      try {
        if ((await plugin.checkPermissions()).receive !== 'granted') return;
        const token = await obtainToken(plugin);
        const res = await saveToken(token);
        if (res.status === 401) {
          await releaseToken(token);
          return;
        }
        if (res.ok) localStorage.setItem(TOKEN_KEY, token);
      } catch {
        /* 다음 실행 때 다시 한다 */
      }
    })();
  }, []);
  return null;
}

type State = 'checking' | 'denied' | 'off' | 'on';

/** 설정 화면의 "알림" 칸 (iOS 앱) */
export function NativePushToggle() {
  const dev = useDevMode();
  const [state, setState] = useState<State>('checking');
  const [devices, setDevices] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);

  const refresh = useCallback(async () => {
    const plugin = pushPlugin();
    if (!plugin) {
      setMissing(true);
      return;
    }
    const perm = await plugin.checkPermissions().catch(() => null);
    if (perm?.receive === 'denied') {
      setState('denied');
      return;
    }
    const res = await fetch('/api/push/subscribe', { cache: 'no-store' }).catch(() => null);
    if (res?.ok) setDevices(((await res.json()) as { devices: number }).devices);
    setState(perm?.receive === 'granted' && localStorage.getItem(TOKEN_KEY) ? 'on' : 'off');
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function enable() {
    const plugin = pushPlugin();
    if (!plugin) return;
    setBusy(true);
    setNotice(null);
    try {
      const perm = await plugin.requestPermissions();
      if (perm.receive !== 'granted') {
        setState(perm.receive === 'denied' ? 'denied' : 'off');
        return;
      }
      const token = await obtainToken(plugin);
      const res = await saveToken(token);
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        setNotice(data?.error ?? '알림 등록에 실패했습니다.');
        return;
      }
      localStorage.setItem(TOKEN_KEY, token);
      setDevices(((await res.json()) as { devices: number }).devices);
      setState('on');
      setNotice('이 기기에서 알림을 받습니다.');
    } catch (err) {
      // 원본 오류는 개발자 모드에서만 보인다 — 이용자에게는 할 수 있는 일을 말한다
      setNotice(
        dev && err instanceof Error
          ? err.message
          : '알림을 켜지 못했습니다. 잠시 후 다시 시도해 주세요. 계속되면 앱을 최신 버전으로 업데이트해 주세요.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    setBusy(true);
    setNotice(null);
    try {
      const token = localStorage.getItem(TOKEN_KEY);
      if (token) await releaseToken(token);
      localStorage.removeItem(TOKEN_KEY);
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
      const data = (await res.json()) as { error?: string; sent?: number; pruned?: number; failed?: number };
      if (!res.ok) {
        setNotice(data.error ?? '테스트 발송에 실패했습니다.');
        return;
      }
      setNotice(
        data.sent
          ? `${data.sent}개 기기로 보냈습니다. 알림이 오지 않으면 설정 앱 → 알림 → TripHub 를 확인해 주세요.`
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
          정산 확정·송금 표시처럼 같은 여행 멤버가 한 일을 알려 드립니다. 어떤 종류를 받을지는
          아래에서 고를 수 있습니다. 내가 한 일은 나에게 알리지 않습니다.
        </p>
      </div>

      {missing && (
        <p className="rounded-(--radius-control) bg-(--color-muted) px-3.5 py-2.5 text-caption text-(--color-ink-soft)">
          이 버전의 앱에서는 알림을 쓸 수 없습니다. 앱을 최신 버전으로 업데이트해 주세요.
        </p>
      )}

      {!missing && state === 'checking' && (
        <p className="text-caption text-(--color-ink-soft)">확인 중…</p>
      )}

      {state === 'denied' && (
        <p className="rounded-(--radius-control) bg-(--color-muted) px-3.5 py-2.5 text-caption leading-relaxed text-(--color-ink-soft)">
          알림이 꺼져 있습니다. <strong>설정 앱 → 알림 → TripHub</strong> 에서 알림 허용을 켠 뒤
          다시 시도해 주세요.
        </p>
      )}

      {(state === 'off' || state === 'on') && (
        <>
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
            <p className="text-caption text-(--color-ink-soft)">내 계정에 등록된 기기 {devices}대</p>
          )}
        </>
      )}

      {notice && <p className="text-caption leading-relaxed text-(--color-brand-ink)">{notice}</p>}
    </div>
  );
}
