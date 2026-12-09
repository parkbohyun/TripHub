import { describe, expect, it } from 'vitest';
import { httpsAvatar } from './kakao';

/**
 * 카카오가 주는 프로필 사진 주소는 `http://` 다. 저장하기 전에 스킴만 올린다 —
 * 이유와 증상은 `server/kakao.ts` 의 `httpsAvatar()` 주석과 `drizzle/0023_https_avatar.sql`.
 */
describe('httpsAvatar', () => {
  it.each([
    ['썸네일', 'http://img1.kakaocdn.net/thumb/R640x640.q70/'],
    ['원본', 'http://k.kakaocdn.net/dn/rOA3I/jZyV3GI07z0/img_640x640.jpg'],
  ])('%s 의 http 를 https 로 올린다', (_label, url) => {
    expect(httpsAvatar(url)).toBe(`https://${url.slice('http://'.length)}`);
  });

  it('호스트와 경로는 건드리지 않는다', () => {
    expect(httpsAvatar('http://k.kakaocdn.net/dn/a/b.jpg?x=1#f')).toBe(
      'https://k.kakaocdn.net/dn/a/b.jpg?x=1#f',
    );
  });

  /**
   * 카카오 썸네일 주소는 **쿼리 안에 또 http 주소**를 품는다
   * (`?fname=http%3A%2F%2Ft1.kakaocdn.net%2F...`). 그건 그냥 문자열이라 건드리면 안 된다 —
   * 문자열 치환(`replace('http://', ...)`)으로 짰다면 여기서 깨진다.
   */
  it('쿼리 안에 든 http 문자열은 바꾸지 않는다', () => {
    const url =
      'http://img1.kakaocdn.net/thumb/R640x640.q70/?fname=http%3A%2F%2Ft1.kakaocdn.net%2Fa.jpeg';
    expect(httpsAvatar(url)).toBe(
      'https://img1.kakaocdn.net/thumb/R640x640.q70/?fname=http%3A%2F%2Ft1.kakaocdn.net%2Fa.jpeg',
    );
  });

  it.each([
    ['이미 https', 'https://k.kakaocdn.net/dn/a.jpg'],
    ['주소가 아님', 'kakaocdn.net/a.jpg'],
    ['빈 문자열', ''],
  ])('%s 는 그대로 둔다', (_label, url) => {
    expect(httpsAvatar(url)).toBe(url);
  });

  it('없으면 없는 채로 둔다', () => {
    expect(httpsAvatar(null)).toBeNull();
  });
});
