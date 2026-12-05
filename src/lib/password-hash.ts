/**
 * 심사용 로그인 하나만을 위한 비밀번호 해시.
 *
 * **왜 scrypt 인가**: 노드 내장(`node:crypto`)이라 의존성이 늘지 않는다. bcrypt·argon2 는
 * 네이티브 빌드가 필요하고, 이 NAS 는 npm 빌드 도구가 없어 배포가 깨진다.
 *
 * **왜 라이브러리를 안 쓰나**: 검증할 계정이 **하나**뿐이고 가입·재설정 경로가 없다.
 * 필요한 건 "저장된 해시와 입력이 같은지" 뿐이다.
 *
 * 저장 형식 — 파라미터를 해시와 함께 적는다. 나중에 N 을 올려도 예전 해시를 계속 검증할 수 있다.
 *
 *   scrypt:<N>:<r>:<p>:<saltHex>:<keyHex>
 *
 * **구분자가 `$` 가 아니라 `:` 인 이유** (실제로 당한 문제다):
 * NAS 의 `run.sh` 는 `set -a; . .env` 로 **`.env` 를 셸에서 source** 한다. 그러면 값 안의
 * `$32768`·`$8`·`$1` 같은 부분이 셸 변수로 확장돼 **조용히 사라진다**. 파일에는 114자가
 * 멀쩡히 들어 있는데 앱이 읽는 값은 104자가 되고, 로그인은 이유 없이 실패한다.
 * (`run.sh` 도 함께 고쳤지만, 형식 자체가 `$` 를 안 쓰면 그런 환경에서도 안전하다.)
 * 16진수와 숫자에는 `:` 가 나오지 않으므로 구분자로 안전하다.
 */
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const KEY_LEN = 32;
/** 기본 파라미터. N=2^15 는 노드 기본 maxmem(32MB) 안에서 도는 값이다 */
const DEFAULT = { N: 32768, r: 8, p: 1 } as const;

export interface ScryptParams {
  N: number;
  r: number;
  p: number;
  salt: Buffer;
  key: Buffer;
}

/**
 * 저장된 문자열을 파라미터로 되돌린다. 형식이 조금이라도 어긋나면 **null** 이다.
 *
 * 예외를 던지지 않는 이유: 이 값은 환경변수에서 온다. 오타 하나로 로그인 라우트가
 * 500 을 뱉으면 원인을 찾기 어렵다 — null 을 받아 "기능 꺼짐" 으로 다루는 편이 낫다.
 */
export function parseHash(stored: string): ScryptParams | null {
  const parts = stored.split(':');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return null;

  const [, nStr, rStr, pStr, saltHex, keyHex] = parts as [
    string, string, string, string, string, string,
  ];
  const N = Number(nStr);
  const r = Number(rStr);
  const p = Number(pStr);
  if (!Number.isInteger(N) || !Number.isInteger(r) || !Number.isInteger(p)) return null;
  if (N < 1024 || r < 1 || p < 1) return null;
  if (!/^[0-9a-f]+$/i.test(saltHex) || !/^[0-9a-f]+$/i.test(keyHex)) return null;
  if (saltHex.length % 2 || keyHex.length % 2) return null;

  const salt = Buffer.from(saltHex, 'hex');
  const key = Buffer.from(keyHex, 'hex');
  if (salt.length < 8 || key.length !== KEY_LEN) return null;

  return { N, r, p, salt, key };
}

function derive(password: string, params: Omit<ScryptParams, 'key'>): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      password,
      params.salt,
      KEY_LEN,
      // maxmem 은 128*N*r 보다 커야 한다 — 기본값(32MB)으로는 N 을 더 올릴 수 없다
      { N: params.N, r: params.r, p: params.p, maxmem: 256 * params.N * params.r },
      (err, key) => (err ? reject(err) : resolve(key)),
    );
  });
}

/** 새 해시를 만든다. 비밀번호는 호출자(스크립트)가 표준입력으로 받는다 — 인자로 넘기지 않는다. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, { ...DEFAULT, salt });
  return [
    'scrypt', DEFAULT.N, DEFAULT.r, DEFAULT.p, salt.toString('hex'), key.toString('hex'),
  ].join(':');
}

/**
 * 검증. 형식이 깨졌으면 **false** — 예외를 던지지 않는다.
 *
 * 비교는 `timingSafeEqual` 로 한다. `===` 로 비교하면 앞자리부터 달라지는 지점에 따라
 * 응답 시간이 달라져 이론상 한 바이트씩 맞춰갈 수 있다.
 */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const params = parseHash(stored);
  if (!params) return false;
  const key = await derive(password, params);
  return key.length === params.key.length && timingSafeEqual(key, params.key);
}
