/**
 * iOS 앱(Capacitor 래퍼) 안에서 열렸는지 판별한다.
 *
 * **User-Agent 로 판별하는 이유**: 서버 컴포넌트에서도 읽을 수 있다. `window.Capacitor` 는
 * 클라이언트에서만 보여서, 그걸로 숨기면 서버가 먼저 그린 알림 토글이 한 번 보였다 사라진다.
 *
 * 이 토큰은 `capacitor.config.ts` 의 `ios.appendUserAgent` 가 붙인다 — **둘을 함께 고친다.**
 * 앱 바이너리가 붙이는 값이라 바꾸면 이미 깔린 앱과 어긋난다. 바꾸지 않는다.
 */
export const IOS_APP_UA_TOKEN = 'TripHubApp/iOS';

export function isIOSAppUA(userAgent: string | null | undefined): boolean {
  return typeof userAgent === 'string' && userAgent.includes(IOS_APP_UA_TOKEN);
}

/** 클라이언트 전용 */
export function isIOSApp(): boolean {
  return typeof navigator !== 'undefined' && isIOSAppUA(navigator.userAgent);
}

/**
 * 네이티브 공유 플러그인(`@capacitor/share`). 앱 웹뷰에는 Capacitor 가 `window.Capacitor` 를
 * 주입한다 — 웹 번들에 `@capacitor/core` 를 넣지 않고 전역으로 부른다 (웹에서는 없다).
 */
interface NativeShare {
  share(options: { title?: string; text?: string; url?: string }): Promise<unknown>;
}

export function nativeShare(): NativeShare | null {
  if (typeof window === 'undefined') return null;
  const cap = (window as { Capacitor?: { Plugins?: { Share?: NativeShare } } }).Capacitor;
  return cap?.Plugins?.Share ?? null;
}
