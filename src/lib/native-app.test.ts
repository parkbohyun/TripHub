import { describe, expect, it } from 'vitest';
import { IOS_APP_UA_TOKEN, isIOSAppUA } from './native-app';

describe('isIOSAppUA', () => {
  const safari =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';

  it('앱 웹뷰(토큰이 붙은 UA)만 참이다', () => {
    expect(isIOSAppUA(`${safari} ${IOS_APP_UA_TOKEN}`)).toBe(true);
  });

  it('사파리·안드로이드 TWA·UA 없음은 거짓이다 — 웹 이용자에게 알림 토글이 사라지면 안 된다', () => {
    expect(isIOSAppUA(safari)).toBe(false);
    expect(isIOSAppUA('Mozilla/5.0 (Linux; Android 14) Chrome/130 Mobile')).toBe(false);
    expect(isIOSAppUA(null)).toBe(false);
    expect(isIOSAppUA('')).toBe(false);
  });

  it('토큰 값이 바뀌지 않았다 — 이미 깔린 앱 바이너리가 이 값을 붙인다', () => {
    expect(IOS_APP_UA_TOKEN).toBe('TripHubApp/iOS');
  });
});
