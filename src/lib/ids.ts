import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
// 혼동되는 글자(0/O, 1/l/I)를 뺀 56자. 카톡으로 링크를 주고받다 손으로 옮겨 적는 경우가 있다.

/**
 * 초대 토큰. 22자 × log2(56) ≈ 127bit — 무작위 대입으로 맞힐 수 없다.
 * 링크를 아는 사람은 참여할 수 있으므로 토큰 자체가 자격증명이다. 짧게 만들지 않는다.
 */
export function inviteToken(length = 22): string {
  const bytes = randomBytes(length * 2);
  let out = '';
  for (let i = 0; out.length < length && i < bytes.length; i += 1) {
    const b = bytes[i]!;
    // 256 % 56 ≠ 0 이므로 편향을 없애기 위해 나머지 구간을 버린다
    if (b >= 256 - (256 % ALPHABET.length)) continue;
    out += ALPHABET[b % ALPHABET.length];
  }
  return out.length === length ? out : out + inviteToken(length - out.length);
}

export function uuid(): string {
  return randomUUID();
}

/** CSRF nonce (state 파라미터) */
export function nonce(): string {
  return randomBytes(16).toString('base64url');
}

/** 길이 노출·타이밍 차이를 줄인 문자열 비교 */
export function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}
