import { describe, expect, it } from 'vitest';
import { deliverability, domainOf } from './mail-address';

describe('domainOf', () => {
  it('마지막 @ 뒤를 쓴다', () => {
    expect(domainOf('a@b@example.org')).toBe('example.org');
  });

  it('소문자로 돌려준다', () => {
    expect(domainOf('Me@Gmail.COM')).toBe('gmail.com');
  });

  it.each([
    ['@ 없음', 'nobody'],
    ['로컬파트 없음', '@gmail.com'],
    ['도메인 없음', 'me@'],
    ['빈 문자열', ''],
  ])('%s → null', (_label, value) => {
    expect(domainOf(value)).toBeNull();
  });
});

describe('deliverability — 실제 주소는 막지 않는다', () => {
  it.each([
    'me@gmail.com',
    'me@naver.com',
    'me@d-hub.kr',
    'me@kakao.com',
    'first.last+tag@sub.domain.co.kr',
    // 한 글자 TLD 나 긴 TLD 도 막지 않는다 — 우리가 판단할 일이 아니다
    'me@x.photography',
  ])('%s → 발송 허용', (email) => {
    expect(deliverability(email)).toEqual({ deliverable: true });
  });
});

describe('deliverability — 표준이 "실재하지 않는다" 고 한 것만 막는다', () => {
  /**
   * 스모크 테스트가 쓰는 주소다. 이걸 보내면 **매 실행마다 하드 반송 1건**이 쌓이고
   * 발송 평판이 깎여 진짜 사용자 메일이 스팸함으로 간다.
   */
  it('.invalid (스모크 테스트 주소) → 차단', () => {
    const r = deliverability('smoke-123@triphub.invalid');
    expect(r.deliverable).toBe(false);
    if (r.deliverable) throw new Error('unreachable');
    expect(r.reason).toBe('reserved-tld:invalid');
  });

  it.each([
    ['.test', 'me@foo.test', 'reserved-tld:test'],
    ['.example', 'me@foo.example', 'reserved-tld:example'],
    ['.localhost', 'me@app.localhost', 'reserved-tld:localhost'],
    ['example.com', 'me@example.com', 'reserved-domain:example.com'],
    ['example.net', 'me@example.net', 'reserved-domain:example.net'],
    ['example.org', 'me@example.org', 'reserved-domain:example.org'],
  ])('%s → 차단', (_label, email, reason) => {
    const r = deliverability(email);
    expect(r.deliverable).toBe(false);
    if (r.deliverable) throw new Error('unreachable');
    expect(r.reason).toBe(reason);
  });

  it('대소문자를 섞어도 막는다', () => {
    expect(deliverability('me@Example.COM').deliverable).toBe(false);
    expect(deliverability('me@FOO.Invalid').deliverable).toBe(false);
  });

  /** `example.com` 의 하위 도메인은 예약 대상이 아니다 — 넓혀 막지 않는다 */
  it('sub.example.com 은 TLD 가 com 이라 허용', () => {
    expect(deliverability('me@sub.example.com')).toEqual({ deliverable: true });
  });

  it('점 없는 도메인은 외부로 나갈 수 없다 → 차단', () => {
    const r = deliverability('root@localhost');
    expect(r.deliverable).toBe(false);
    if (r.deliverable) throw new Error('unreachable');
    expect(r.reason).toBe('bare-domain');
  });

  it('@ 가 없으면 차단', () => {
    expect(deliverability('nobody').deliverable).toBe(false);
  });
});
