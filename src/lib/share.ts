/**
 * 공유 — 기기가 제공하는 공유 시트를 우선 쓰고, 없으면 클립보드로 물러난다.
 *
 * 왜 공유 시트부터인가: 모바일에서 `navigator.share` 를 부르면 **카카오톡이 목록에 바로 뜬다.**
 * 우리가 카카오 SDK 를 붙이지 않아도 사용자는 한 번 탭으로 카톡에 보낼 수 있고,
 * 문자·메일·다른 메신저까지 같은 버튼으로 처리된다.
 *
 * 주의할 점
 *  - `navigator.share` 는 **사용자 제스처 안에서 동기적으로** 호출해야 한다.
 *    앞에서 `await fetch(...)` 를 하면 사파리가 제스처를 잃은 것으로 보고 거부한다
 *    → 그래서 공유할 텍스트를 먼저 받아두고, 버튼 클릭 시점에는 바로 호출한다.
 *  - 사용자가 공유 시트를 닫으면 `AbortError` 가 난다. 실패가 아니라 취소다.
 *  - `navigator.clipboard` 는 HTTPS 에서만 동작한다 (구형 대비 execCommand 폴백을 둔다).
 */

import { nativeShare } from './native-app';

export type ShareResult = 'shared' | 'copied' | 'canceled' | 'failed';

export function canUseShareSheet(text?: string): boolean {
  // iOS 앱: WKWebView 에는 `navigator.share` 가 없다 — 네이티브 공유 시트를 쓴다
  if (nativeShare()) return true;
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') return false;
  // canShare 가 있으면 실제로 보낼 수 있는 내용인지 먼저 확인한다
  if (typeof navigator.canShare === 'function' && text !== undefined) {
    return navigator.canShare({ text });
  }
  return true;
}

export async function shareOrCopy(payload: {
  title?: string;
  text: string;
  url?: string;
}): Promise<ShareResult> {
  const { title, text, url } = payload;

  /**
   * iOS 앱이면 네이티브 공유 시트(`@capacitor/share`). 제스처 제약이 없고,
   * 닫으면 "Share canceled" 로 거절된다 — 실패가 아니라 취소다.
   */
  const native = nativeShare();
  if (native) {
    try {
      await native.share({ ...(title ? { title } : {}), text, ...(url ? { url } : {}) });
      return 'shared';
    } catch (err) {
      if (/cancel/i.test((err as Error)?.message ?? '')) return 'canceled';
      return copy(text);
    }
  }

  if (canUseShareSheet(text)) {
    try {
      // url 을 따로 넘기면 일부 앱이 텍스트를 버리고 링크만 보낸다.
      // 요약처럼 본문이 중요한 경우가 많으므로 링크를 본문 끝에 포함해 함께 넘긴다.
      await navigator.share({ ...(title ? { title } : {}), text, ...(url ? { url } : {}) });
      return 'shared';
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return 'canceled';
      // 공유 시트가 실패하면 클립보드로 물러난다
    }
  }

  return copy(text);
}

export async function copy(text: string): Promise<ShareResult> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return 'copied';
    }
    // 구형 사파리 폴백
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok ? 'copied' : 'failed';
  } catch {
    return 'failed';
  }
}

export const RESULT_TEXT: Record<ShareResult, string> = {
  shared: '공유했습니다',
  copied: '복사됐습니다 — 카카오톡에 붙여넣어 주세요',
  canceled: '',
  failed: '공유하지 못했습니다',
};
