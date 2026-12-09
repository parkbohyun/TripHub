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

  /*
    우리 키 문제는 **기기 문제와 구분한다.** 전에는 둘 다 'failed' 라서 설정을 잘못 넣어 둔
    동안 멀쩡한 기기의 실패 횟수가 깎였고, 8회에서 등록이 지워졌다 (2026-12-09 에 실제로
    Sandbox 전용 키를 넣어 5/8 까지 갔다).
  */
  it('인증 오류는 설정 문제다 — 기기 탓이 아니다', () => {
    expect(classify(403, 'InvalidProviderToken')).toBe('config');
    expect(classify(403, 'ExpiredProviderToken')).toBe('config');
    expect(classify(403, 'MissingProviderToken')).toBe('config');
  });
  it('BadEnvironmentKeyInToken 도 설정 문제다 (키의 Environment 가 Sandbox 전용)', () => {
    expect(classify(403, 'BadEnvironmentKeyInToken')).toBe('config');
  });
  it('모르는 403 은 설정 문제로 넘기지 않는다', () => {
    expect(classify(403, 'SomethingElse')).toBe('failed');
    expect(classify(403, undefined)).toBe('failed');
  });
  it('연결 실패는 실패', () => expect(classify(0, 'ECONNRESET')).toBe('failed'));
});
