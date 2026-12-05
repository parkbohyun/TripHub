'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { copy } from '@/lib/share';
import { FOCUS_RING } from './ui';

/**
 * 카카오톡 공유 (Kakao JavaScript SDK).
 *
 * 기기 공유 시트(`navigator.share`)와 나눠 쓰는 이유
 *  - 공유 시트: **긴 텍스트**를 그대로 보낸다 (정산 요약처럼 읽어서 이해돼야 하는 것)
 *  - 카카오 SDK: **카드**로 보낸다 (제목·설명·버튼). 초대 링크처럼 눌리길 바라는 것에 맞다
 *
 * SDK 는 외부 스크립트다. 그래서
 *  - **버튼을 처음 누를 때만** 불러온다 (첫 화면 로딩에 영향을 주지 않는다)
 *  - JS 키가 없거나 스크립트 로딩이 막히면 **클립보드 복사로 조용히 물러난다**
 *  - 서비스 워커는 동일 출처만 다루므로 이 스크립트를 캐시하지 않는다
 *
 * 콘솔 준비물: 앱 키의 **JavaScript 키** + 플랫폼 > Web > 사이트 도메인 등록.
 * 도메인이 등록돼 있지 않으면 SDK 가 런타임에 거부한다 → 그 경우도 복사로 물러난다.
 */

// SRI 해시는 실제 파일에서 계산해 넣는다. 값이 틀리면 브라우저가 스크립트를 **차단**한다.
//   node -e "const{createHash}=require('crypto');fetch(URL).then(r=>r.arrayBuffer()).then(b=>console.log('sha384-'+createHash('sha384').update(Buffer.from(b)).digest('base64')))"
// SDK 버전을 올릴 때 해시도 반드시 다시 계산할 것.
const SDK_SRC = 'https://t1.kakaocdn.net/kakao_js_sdk/2.7.5/kakao.min.js';
const SDK_INTEGRITY = 'sha384-dok87au0gKqJdxs7msEdBPNnKSRT+/mhTVzq+qOhcL464zXwvcrpjeWvyj1kCdq6';

interface KakaoSdk {
  isInitialized: () => boolean;
  init: (key: string) => void;
  Share: {
    sendDefault: (settings: unknown) => void;
  };
}

declare global {
  interface Window {
    Kakao?: KakaoSdk;
  }
}

let loading: Promise<KakaoSdk | null> | null = null;

async function loadSdk(): Promise<KakaoSdk | null> {
  if (typeof window === 'undefined') return null;
  if (window.Kakao?.isInitialized?.()) return window.Kakao;
  if (loading) return loading;

  loading = (async () => {
    const res = await fetch('/api/kakao/js-key', { cache: 'no-store' });
    const { jsKey } = (await res.json()) as { jsKey: string | null };
    if (!jsKey) return null;

    if (!window.Kakao) {
      await new Promise<void>((resolve, reject) => {
        const script = document.createElement('script');
        script.src = SDK_SRC;
        script.integrity = SDK_INTEGRITY;
        script.crossOrigin = 'anonymous';
        script.async = true;
        script.onload = () => resolve();
        script.onerror = () => reject(new Error('SDK 로딩 실패'));
        document.head.appendChild(script);
      });
    }
    if (!window.Kakao) return null;
    if (!window.Kakao.isInitialized()) window.Kakao.init(jsKey);
    return window.Kakao;
  })().catch(() => null);

  return loading;
}

export interface KakaoCard {
  title: string;
  description: string;
  /** 카드에서 열릴 앱 내부 경로 */
  path: string;
  buttonTitle?: string;
  /** 공유 시트·클립보드 폴백에 쓸 텍스트 */
  fallbackText: string;
}

export function KakaoShareButton({
  card,
  label = '카카오톡으로 공유',
  className,
}: {
  card: KakaoCard;
  label?: string;
  className?: string;
}) {
  const [available, setAvailable] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const origin = useRef('');

  useEffect(() => {
    origin.current = window.location.origin;
    // 키가 있는지만 미리 확인한다 (SDK 는 누를 때 불러온다)
    void fetch('/api/kakao/js-key', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d: { jsKey: string | null }) => setAvailable(Boolean(d.jsKey)))
      .catch(() => setAvailable(false));
  }, []);

  const send = useCallback(async () => {
    setBusy(true);
    setNotice(null);
    try {
      const sdk = await loadSdk();
      const url = `${origin.current}${card.path}`;

      if (!sdk) {
        const result = await copy(`${card.fallbackText}\n${url}`);
        setNotice(
          result === 'copied'
            ? '복사됐습니다 — 카카오톡에 붙여넣어 주세요'
            : '공유하지 못했습니다',
        );
        return;
      }

      sdk.Share.sendDefault({
        objectType: 'feed',
        content: {
          title: card.title,
          description: card.description,
          imageUrl: `${origin.current}/icon-512.png`,
          link: { mobileWebUrl: url, webUrl: url },
        },
        buttons: [
          {
            title: card.buttonTitle ?? '열어보기',
            link: { mobileWebUrl: url, webUrl: url },
          },
        ],
      });
      // **성공을 단정하지 않는다.** SDK 가 띄운 창 안에서 카카오가 자체 오류 페이지를
      // 보여주는 경우(도메인 미등록 = 4019 등)는 예외로 오지 않아 우리가 잡을 수 없다.
      // 그래서 "보냈습니다" 가 아니라 무엇을 확인해야 하는지 알려준다.
      setNotice('카카오톡 공유 창을 열었습니다. 오류가 보이면 도메인 등록을 확인해 주세요.');
    } catch {
      // 도메인 미등록 등으로 SDK 가 거부하는 경우도 여기로 온다
      const result = await copy(`${card.fallbackText}\n${origin.current}${card.path}`);
      setNotice(
        result === 'copied' ? '복사됐습니다 — 카카오톡에 붙여넣어 주세요' : '공유하지 못했습니다',
      );
    } finally {
      setBusy(false);
      setTimeout(() => setNotice(null), 2600);
    }
  }, [card]);

  // 키가 없으면 버튼 자체를 숨긴다 (다른 공유 수단이 이미 있다)
  if (available === false) return null;

  return (
    <div className={className}>
      <button
        type="button"
        onClick={send}
        disabled={busy}
        // 카카오 고정 브랜드색이라 `Button` 의 색 체계 밖에 둔다 (카카오 가이드가 정한 색이다).
        // 눌림·포커스만 공통 규칙을 따라가게 붙인다.
        className={`w-full rounded-(--radius-control) bg-[#FEE500] px-4 py-3 text-[14px] font-semibold text-[#191600] active:scale-[0.97] disabled:opacity-50 ${FOCUS_RING}`}
      >
        {busy ? '준비 중…' : label}
      </button>
      {notice && (
        <p className="pt-1 text-center text-[11px] text-(--color-ink-soft)">{notice}</p>
      )}
    </div>
  );
}
