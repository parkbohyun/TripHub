'use client';

import { useState } from 'react';

/**
 * Sign in with Apple 버튼 — **iOS 앱 안에서만** 그린다 (서버가 UA 로 판단해 넣는다).
 *
 * 웹에 두지 않는 이유: 웹용 애플 로그인은 Services ID·도메인 검증·리디렉트가 따로 필요하고,
 * 지침 4.8 이 요구하는 곳은 앱이다. 웹은 카카오·이메일 두 경로로 충분하다.
 *
 * 흐름은 `server/apple.ts` 주석. 네이티브 쪽은 `ios/App/App/AppleAuthPlugin.swift`.
 *
 * 모양은 애플 휴먼 인터페이스 가이드라인을 따른다 — 검은 바탕 · 흰 로고 · "Apple로 계속하기",
 * 카카오 버튼과 **같은 크기**. 더 작거나 아래에 숨기면 4.8 심사에서 문제 삼는다.
 */

interface AppleResult {
  identityToken: string;
  authorizationCode?: string;
  givenName?: string | null;
  familyName?: string | null;
}

type CapacitorGlobal = {
  Plugins?: { AppleAuth?: { signIn(o: { nonce: string }): Promise<AppleResult> } };
  nativePromise?: (plugin: string, method: string, options: object) => Promise<AppleResult>;
};

/**
 * 앱 타깃 안의 플러그인은 npm 플러그인과 달리 JS 쪽 등록이 없을 수 있다.
 * `Plugins.AppleAuth` 가 없으면 브리지의 `nativePromise` 로 직접 부른다.
 */
function signInNative(nonce: string): Promise<AppleResult> | null {
  const cap = (window as { Capacitor?: CapacitorGlobal }).Capacitor;
  if (cap?.Plugins?.AppleAuth) return cap.Plugins.AppleAuth.signIn({ nonce });
  if (cap?.nativePromise) return cap.nativePromise('AppleAuth', 'signIn', { nonce });
  return null;
}

export function AppleSignIn({ next }: { next?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const nonceRes = await fetch('/api/auth/apple/nonce', { method: 'POST' });
      if (!nonceRes.ok) throw new Error('nonce');
      const { nonce } = (await nonceRes.json()) as { nonce: string };

      const pending = signInNative(nonce);
      if (!pending) {
        setError('이 버전의 앱에서는 Apple 로그인을 쓸 수 없습니다. 앱을 업데이트해 주세요');
        return;
      }

      let result: AppleResult;
      try {
        result = await pending;
      } catch (e) {
        // 사용자가 창을 닫은 것은 오류가 아니다 — 아무 말 없이 돌아간다
        const code = (e as { code?: string }).code;
        if (code !== 'CANCELED') setError('Apple 로그인을 완료하지 못했습니다. 다시 시도해 주세요');
        return;
      }

      const res = await fetch('/api/auth/apple/native', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...result, ...(next ? { next } : {}) }),
      });
      const data = (await res.json().catch(() => null)) as { next?: string; error?: string } | null;
      if (!res.ok) {
        setError(data?.error ?? 'Apple 로그인에 실패했습니다');
        return;
      }
      // 세션 쿠키는 서버가 심었다. 서버 컴포넌트가 다시 그려지도록 전체 이동한다.
      window.location.assign(data?.next ?? '/');
    } catch {
      setError('네트워크 오류입니다. 잠시 후 다시 시도해 주세요');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={start}
        disabled={busy}
        className="flex w-full items-center justify-center gap-2 rounded-(--radius-card) bg-black px-5 py-4 text-body font-semibold text-white disabled:opacity-60"
      >
        {/* U+F8FF — 애플 기기에서만 애플 로고로 그려진다. 이 버튼은 iOS 앱에서만 보인다 */}
        <span aria-hidden className="text-[1.15em] leading-none">{''}</span>
        {busy ? '확인 중…' : 'Apple로 계속하기'}
      </button>
      {error && (
        <p role="alert" className="text-meta text-(--color-minus)">
          {error}
        </p>
      )}
    </div>
  );
}
