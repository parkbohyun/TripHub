import { describe, expect, it } from 'vitest';
import {
  hashEquals,
  hashToken,
  isTokenHash,
  looksLikeToken,
  MAX_SENDS_PER_DAY,
  newToken,
  RESEND_COOLDOWN_MS,
  resendGate,
  tokenState,
  VERIFY_TTL_MS,
} from './email-token';

describe('newToken', () => {
  it('base64url 만 쓴다 — URL 에 그대로 들어간다', () => {
    for (let i = 0; i < 50; i += 1) {
      expect(newToken()).toMatch(/^[A-Za-z0-9_-]+$/);
    }
  });

  it('32바이트 → 43자', () => {
    expect(newToken()).toHaveLength(43);
  });

  /**
   * 같은 값이 두 번 나오면 **한 사람의 링크로 다른 사람의 메일이 확인된다.**
   * 50번으로 무작위성을 증명할 수는 없지만, 상수를 돌려주는 실수는 잡힌다.
   */
  it('매번 다르다', () => {
    const seen = new Set(Array.from({ length: 50 }, () => newToken()));
    expect(seen.size).toBe(50);
  });
});

describe('hashToken', () => {
  it('소문자 16진수 64자 — DB CHECK 와 같은 모양', () => {
    const h = hashToken(newToken());
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(isTokenHash(h)).toBe(true);
  });

  it('같은 입력 → 같은 해시 (조회가 성립한다)', () => {
    const t = newToken();
    expect(hashToken(t)).toBe(hashToken(t));
  });

  it('1비트만 달라도 완전히 다른 해시', () => {
    expect(hashToken('aaaa')).not.toBe(hashToken('aaab'));
  });

  /** 해시에서 원본이 복원되면 저장하는 의미가 없다 — 길이부터 다르다 */
  it('원본을 담고 있지 않다', () => {
    const t = newToken();
    expect(hashToken(t)).not.toContain(t);
  });
});

describe('isTokenHash', () => {
  it('대문자 16진수는 거부 — 저장 형태는 소문자 하나로 고정한다', () => {
    expect(isTokenHash('A'.repeat(64))).toBe(false);
  });

  it('길이가 다르면 거부', () => {
    expect(isTokenHash('a'.repeat(63))).toBe(false);
    expect(isTokenHash('a'.repeat(65))).toBe(false);
  });
});

describe('looksLikeToken', () => {
  it('진짜 토큰은 통과', () => {
    expect(looksLikeToken(newToken())).toBe(true);
  });

  it.each([
    ['빈 문자열', ''],
    ['너무 짧다', 'abc'],
    ['base64url 아닌 문자', 'a'.repeat(42) + '+'],
    ['공백 포함', 'a'.repeat(20) + ' ' + 'b'.repeat(20)],
  ])('%s → 거부 (DB 를 치지 않는다)', (_label, value) => {
    expect(looksLikeToken(value)).toBe(false);
  });

  it.each([null, undefined, 123, {}, []])('문자열이 아니면 거부: %s', (value) => {
    expect(looksLikeToken(value)).toBe(false);
  });
});

describe('hashEquals', () => {
  it('같으면 참', () => {
    const h = hashToken('x');
    expect(hashEquals(h, h)).toBe(true);
  });

  it('다르면 거짓', () => {
    expect(hashEquals(hashToken('x'), hashToken('y'))).toBe(false);
  });

  /** 길이가 다를 때 `timingSafeEqual` 은 던진다 — 먼저 걸러야 한다 */
  it('길이가 달라도 던지지 않는다', () => {
    expect(() => hashEquals('a', 'bb')).not.toThrow();
    expect(hashEquals('a', 'bb')).toBe(false);
  });
});

describe('tokenState', () => {
  const now = new Date('2026-12-06T12:00:00Z');
  const future = new Date(now.getTime() + VERIFY_TTL_MS);
  const past = new Date(now.getTime() - 1000);

  it('아무것도 없고 기간 안이면 live', () => {
    expect(tokenState({ expiresAt: future, consumedAt: null, invalidatedAt: null }, now)).toBe('live');
  });

  it('사용됐으면 consumed', () => {
    expect(tokenState({ expiresAt: future, consumedAt: now, invalidatedAt: null }, now)).toBe('consumed');
  });

  it('무효화됐으면 invalidated', () => {
    expect(tokenState({ expiresAt: future, consumedAt: null, invalidatedAt: now }, now)).toBe('invalidated');
  });

  it('기간이 지났으면 expired', () => {
    expect(tokenState({ expiresAt: past, consumedAt: null, invalidatedAt: null }, now)).toBe('expired');
  });

  /** 경계: 만료 시각 **정각은 만료**다 (`<=`) — 애매한 1밀리초를 허용하지 않는다 */
  it('만료 시각 정각은 expired', () => {
    expect(tokenState({ expiresAt: now, consumedAt: null, invalidatedAt: null }, now)).toBe('expired');
  });

  /**
   * **사용됨이 만료를 이긴다.** 쓴 뒤 하루가 지나면 두 조건이 동시에 참인데,
   * 그때 맞는 안내는 "이미 확인이 끝났습니다"(할 일 없음)이고
   * "만료됐습니다"(다시 보내라)가 아니다.
   */
  it('사용됨 + 만료 → consumed 로 본다', () => {
    expect(tokenState({ expiresAt: past, consumedAt: past, invalidatedAt: null }, now)).toBe('consumed');
  });

  it('무효화 + 만료 → invalidated 로 본다', () => {
    expect(tokenState({ expiresAt: past, consumedAt: null, invalidatedAt: past }, now)).toBe('invalidated');
  });

  it('사용됨 + 무효화 → consumed 가 먼저', () => {
    expect(tokenState({ expiresAt: future, consumedAt: past, invalidatedAt: past }, now)).toBe('consumed');
  });
});

describe('resendGate', () => {
  const now = new Date('2026-12-06T12:00:00Z');

  it('한 번도 안 보냈으면 허용', () => {
    expect(resendGate({ sentAt: null, sentInWindow: 0 }, now)).toEqual({ allowed: true });
  });

  it('쿨다운 안이면 막고 언제부터 되는지 알려준다', () => {
    const sentAt = new Date(now.getTime() - 10_000);
    const gate = resendGate({ sentAt, sentInWindow: 1 }, now);
    expect(gate.allowed).toBe(false);
    if (gate.allowed) throw new Error('unreachable');
    expect(gate.reason).toBe('cooldown');
    expect(gate.retryAt?.getTime()).toBe(sentAt.getTime() + RESEND_COOLDOWN_MS);
  });

  it('쿨다운이 지나면 허용', () => {
    const sentAt = new Date(now.getTime() - RESEND_COOLDOWN_MS);
    expect(resendGate({ sentAt, sentInWindow: 1 }, now).allowed).toBe(true);
  });

  /** 하루 한도가 차면 쿨다운과 무관하게 막는다 — 한도 검사가 먼저다 */
  it('하루 한도를 넘으면 쿨다운이 지났어도 막는다', () => {
    const sentAt = new Date(now.getTime() - 10 * 60 * 1000);
    const gate = resendGate({ sentAt, sentInWindow: MAX_SENDS_PER_DAY }, now);
    expect(gate.allowed).toBe(false);
    if (gate.allowed) throw new Error('unreachable');
    expect(gate.reason).toBe('quota');
    // 미끄러지는 창이라 "언제" 를 정확히 말할 수 없다 → null (화면이 하루로 안내한다)
    expect(gate.retryAt).toBeNull();
  });

  it('한도 직전(4회)은 쿨다운만 지나면 허용', () => {
    const sentAt = new Date(now.getTime() - RESEND_COOLDOWN_MS - 1);
    expect(resendGate({ sentAt, sentInWindow: MAX_SENDS_PER_DAY - 1 }, now).allowed).toBe(true);
  });
});
