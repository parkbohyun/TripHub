/**
 * 비밀번호 강도 — **클라이언트에서만** 계산한다.
 *
 * 입력 중인 비밀번호를 서버로 보내 점수를 받아오는 구조는 만들지 않는다.
 * 그러면 아직 쓰지도 않은 비밀번호가 네트워크와 서버 로그를 지나간다.
 *
 * ## 점수를 정직하게 만든다
 *
 * 흔한 강도 표시기는 **구성 규칙**(대문자·숫자·특수문자)을 세어 점수를 준다. 그러면
 * `Password1!` 이 "강함" 으로 나오는데 그건 공격자가 가장 먼저 넣어보는 종류다.
 * 반대로 `말을타고달리는기분이좋다` 는 "약함" 으로 나온다 — 훨씬 안전한데도.
 *
 * 그래서 이렇게 본다.
 *  1. **길이가 가장 크다.** 추측 비용은 길이에 지수로 붙는다.
 *  2. **흔한 비밀번호·패턴은 점수를 깎지 않고 바닥으로 내린다.** 사전에 있으면
 *     길이가 길어도 몇 초에 뚫린다 — 깎아서 "보통" 으로 두면 거짓말이다.
 *  3. 문자 종류는 **보조**로만 센다.
 *
 * ## 막는 것과 알려주는 것을 구분한다
 *
 * `blocked` 는 저장을 거부하는 조건이고(서버도 같은 기준으로 다시 본다),
 * `score` 는 안내다. 약하다고 전부 막으면 사용자는 기억 못 하는 비밀번호를 만들고
 * 결국 어딘가에 적어둔다.
 */

export type StrengthLevel = 'blocked' | 'weak' | 'fair' | 'good' | 'strong';

export interface PasswordStrength {
  level: StrengthLevel;
  /** 0~4 — 막대 칸 수에 그대로 쓴다 */
  score: 0 | 1 | 2 | 3 | 4;
  /** 지금 무엇이 문제인지 / 무엇을 하면 좋은지. 화면에 그대로 적는다. */
  hint: string;
  /** 저장을 거부해야 하는가 (서버도 같은 판단을 다시 한다) */
  blocked: boolean;
}

/** 이보다 짧으면 받지 않는다. 구성 규칙 대신 길이로 받친다. */
export const MIN_LENGTH = 10;
/**
 * 상한. scrypt 는 입력 길이에 비례해 느려지므로 무제한으로 두면
 * 긴 문자열을 반복 전송하는 것만으로 서버를 묶어둘 수 있다.
 */
export const MAX_LENGTH = 128;

/**
 * 흔한 비밀번호. **전체 사전을 담지 않는다** — 수십만 개를 번들에 넣으면 앱이 무거워지고,
 * 어차피 빠져나가는 것이 있다. 여기 목록은 "실제로 자주 들어오는 것" 만이고,
 * 진짜 방어는 길이 요구·횟수 제한·느린 해시다.
 *
 * 소문자·숫자만 남긴 형태로 비교한다 — `P@ssw0rd!` 를 `password` 로 되돌리기 위해서다.
 */
const COMMON = new Set([
  'password',
  'passwd',
  'qwerty',
  'qwertyuiop',
  'asdfghjkl',
  'zxcvbnm',
  'iloveyou',
  'admin',
  'administrator',
  'welcome',
  'letmein',
  'monkey',
  'dragon',
  'sunshine',
  'princess',
  'football',
  'baseball',
  'trustno',
  'whatever',
  'starwars',
  'computer',
  'samsung',
  'korea',
  'seoul',
  'triphub',
  'test',
  'abc',
  'abcd',
  'abcdefg',
]);

/** `P@ssw0rd!` → `password` — 흔한 치환을 되돌려 사전 비교에 쓴다 */
function canonical(input: string): string {
  return input
    .toLowerCase()
    .replace(/[@４4]/g, 'a')
    .replace(/[3€]/g, 'e')
    .replace(/[1!|ㅣ]/g, 'i')
    .replace(/0/g, 'o')
    .replace(/[$5]/g, 's')
    .replace(/7/g, 't')
    .replace(/[^a-z가-힣]/g, '');
}

/** `aaaa`, `111111` 처럼 한 글자 반복 */
function isRepeated(input: string): boolean {
  return input.length > 0 && new Set(input).size <= 2;
}

/** `1234`, `abcd`, `9876` 처럼 연속 — 길이의 절반 이상이 연속이면 참 */
function hasLongRun(input: string): boolean {
  let best = 1;
  let up = 1;
  let down = 1;
  for (let i = 1; i < input.length; i += 1) {
    const diff = input.charCodeAt(i) - input.charCodeAt(i - 1);
    up = diff === 1 ? up + 1 : 1;
    down = diff === -1 ? down + 1 : 1;
    best = Math.max(best, up, down);
  }
  return best >= Math.max(4, Math.ceil(input.length / 2));
}

/** 문자 종류 수 (소문자·대문자·숫자·그 외) — **보조** 지표다 */
function variety(input: string): number {
  let n = 0;
  if (/[a-z]/.test(input)) n += 1;
  if (/[A-Z]/.test(input)) n += 1;
  if (/\d/.test(input)) n += 1;
  if (/[^A-Za-z\d]/.test(input)) n += 1;
  return n;
}

/**
 * 한글 음절 하나를 **라틴 글자 2.5개로 센다.**
 *
 * 처음에는 길이를 그냥 셌는데 그러면 `말을타고달리는기분이좋다`(12자)가 "보통" 으로
 * 나왔다 — 이 파일이 고치겠다고 한 바로 그 결함(안전한 비밀번호를 약하다고 말하는 것)을
 * 내가 다시 만든 셈이다.
 *
 * 한글 음절은 11,172자 중에서 고르고, 라틴 소문자는 26자 중에서 고른다. 사람이 흔한
 * 음절만 쓴다고 보수적으로 잡아도 음절당 선택 폭이 훨씬 넓다 —
 * `log2(500) / log2(26) ≈ 1.9` 이고, 여기에 여유를 둬 **2.5** 를 쓴다.
 *
 * **진짜 엔트로피를 재는 척하지 않는다.** 사람이 고른 비밀번호는 무작위가 아니라서
 * 문자 집합 크기로 계산한 비트 수는 늘 과대평가다. 이 값은 등급을 나누는 가중치일 뿐이고,
 * 사전·패턴에 걸리는 것은 그 전에 이미 바닥으로 내려간다.
 */
const HANGUL_WEIGHT = 2.5;

/**
 * 등급을 나눌 때 쓰는 길이. **최소 길이 검사에는 쓰지 않는다** —
 * 거기서는 "몇 자 더 치면 되는지" 를 정확히 알려줘야 하므로 실제 글자 수를 쓴다.
 */
function effectiveLength(input: string): number {
  let n = 0;
  for (const ch of input) {
    // 한글 음절 + 자모 (가-힣, ㄱ-ㅎ, ㅏ-ㅣ)
    n += /[가-힣ㄱ-ㆎ]/.test(ch) ? HANGUL_WEIGHT : 1;
  }
  return n;
}

/**
 * 강도 판정.
 *
 * `email` 을 받는 이유: 이메일(또는 그 앞부분)을 그대로 비밀번호로 쓰는 일이 흔하고,
 * 그건 **아이디를 아는 사람에게 이미 알려진 값**이다. 길이로는 걸러지지 않는다.
 */
export function passwordStrength(password: string, email?: string): PasswordStrength {
  if (password.length === 0) {
    return { level: 'blocked', score: 0, hint: '비밀번호를 입력해 주세요', blocked: true };
  }
  if (password.length < MIN_LENGTH) {
    return {
      level: 'blocked',
      score: 0,
      hint: `${MIN_LENGTH}자 이상이어야 합니다 (지금 ${password.length}자)`,
      blocked: true,
    };
  }
  if (password.length > MAX_LENGTH) {
    return {
      level: 'blocked',
      score: 0,
      hint: `${MAX_LENGTH}자까지 쓸 수 있습니다`,
      blocked: true,
    };
  }

  const canon = canonical(password);
  const local = email?.split('@')[0]?.toLowerCase() ?? '';

  /**
   * 아래 세 가지는 **길이가 길어도 바닥**이다. 점수를 깎아 "보통" 으로 두면
   * 안전하다고 알려주는 셈이 된다.
   */
  if (isRepeated(password)) {
    return { level: 'weak', score: 1, hint: '같은 글자 반복은 쉽게 추측됩니다', blocked: false };
  }
  if (hasLongRun(password)) {
    return {
      level: 'weak',
      score: 1,
      hint: '연속된 글자·숫자(1234, abcd)는 쉽게 추측됩니다',
      blocked: false,
    };
  }
  if (canon.length >= 3 && [...COMMON].some((c) => canon.includes(c))) {
    return {
      level: 'weak',
      score: 1,
      hint: '흔한 단어가 들어 있습니다 — 숫자·기호를 섞어도 금방 추측됩니다',
      blocked: false,
    };
  }
  if (email && local.length >= 3 && canon.includes(canonical(local))) {
    return {
      level: 'weak',
      score: 1,
      hint: '이메일과 비슷합니다 — 아이디를 아는 사람에게는 이미 알려진 값입니다',
      blocked: false,
    };
  }

  /**
   * 여기까지 왔으면 길이로 등급을 나눈다. 문자 종류는 한 칸 올려주는 정도로만 쓴다 —
   * `Password1!`(종류 4개)이 `말을타고달리는기분` 보다 안전하지 않기 때문이다.
   *
   * 길이는 **가중 길이**다 (`effectiveLength`) — 한글 음절은 선택 폭이 훨씬 넓다.
   */
  const len = effectiveLength(password);
  const kinds = variety(password);

  if (len >= 16 || (len >= 13 && kinds >= 3)) {
    return { level: 'strong', score: 4, hint: '안전합니다', blocked: false };
  }
  if (len >= 13 || kinds >= 3) {
    return {
      level: 'good',
      score: 3,
      hint: '괜찮습니다 — 조금 더 길게 쓰면 더 안전합니다',
      blocked: false,
    };
  }
  return {
    level: 'fair',
    score: 2,
    hint: '길게 쓰는 것이 기호를 섞는 것보다 효과가 큽니다',
    blocked: false,
  };
}

export const STRENGTH_LABEL: Record<StrengthLevel, string> = {
  blocked: '사용할 수 없음',
  weak: '약함',
  fair: '보통',
  good: '좋음',
  strong: '안전',
};
