import { describe, expect, it } from 'vitest';
import { apnsBody, classify, collapseId } from './apns';

describe('apnsBody', () => {
  it('제목·본문은 aps.alert 에, 열 경로는 aps 밖에 둔다', () => {
    const body = JSON.parse(apnsBody({ title: '정산 확정', body: '지훈에게 9,000원', url: '/t/1/settle', tag: 'settle-1' }));
    expect(body).toEqual({
      aps: { alert: { title: '정산 확정', body: '지훈에게 9,000원' }, sound: 'default', 'thread-id': 'settle-1' },
      url: '/t/1/settle',
    });
  });
  it('tag 가 없으면 thread-id 를 넣지 않는다', () => {
    expect(JSON.parse(apnsBody({ title: 'a', body: 'b', url: '/' })).aps['thread-id']).toBeUndefined();
  });
});

describe('collapseId', () => {
  it('64바이트 이하는 그대로', () => {
    expect(collapseId('settle-0f8e3c1a-1234-4abc-9def-0123456789ab')).toBe('settle-0f8e3c1a-1234-4abc-9def-0123456789ab');
  });
  it('64바이트를 넘으면 자른다 (넘으면 APNs 가 400)', () => {
    const id = collapseId('x'.repeat(100));
    expect(Buffer.byteLength(id ?? '', 'utf8')).toBe(64);
  });
  it('한글을 자를 때 깨진 글자를 남기지 않는다', () => {
    const id = collapseId('가'.repeat(30)) ?? ''; // 90바이트
    expect(Buffer.byteLength(id, 'utf8')).toBeLessThanOrEqual(64);
    expect(id).not.toContain('�');
  });
  it('없으면 없다', () => {
    expect(collapseId(undefined)).toBeUndefined();
  });
});

describe('classify', () => {
  it('200 은 성공', () => expect(classify(200, undefined)).toBe('sent'));
  it('410 은 지울 토큰', () => expect(classify(410, 'Unregistered')).toBe('gone'));
  it('400 Unregistered 도 지울 토큰', () => expect(classify(400, 'Unregistered')).toBe('gone'));
  it('BadDeviceToken 은 다른 환경을 시도한다', () => expect(classify(400, 'BadDeviceToken')).toBe('wrong-env'));
  it('인증 오류는 토큰을 지우지 않는다 (우리 키 문제다)', () => {
    expect(classify(403, 'InvalidProviderToken')).toBe('failed');
  });
  it('연결 실패는 실패', () => expect(classify(0, 'ECONNRESET')).toBe('failed'));
});
