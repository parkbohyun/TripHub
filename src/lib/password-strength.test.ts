import { describe, expect, it } from 'vitest';
import {
  MAX_LENGTH,
  MIN_LENGTH,
  passwordStrength,
  STRENGTH_LABEL,
} from './password-strength';

const level = (pw: string, email?: string) => passwordStrength(pw, email).level;

describe('막는 조건 (blocked)', () => {
  it('빈 값', () => {
    const s = passwordStrength('');
    expect(s.blocked).toBe(true);
    expect(s.score).toBe(0);
  });

  it(`${MIN_LENGTH}자보다 짧으면 막는다`, () => {
    const s = passwordStrength('a'.repeat(MIN_LENGTH - 1));
    expect(s.blocked).toBe(true);
    // 몇 자인지 알려준다 — "짧습니다" 만 적으면 몇 자를 더 쳐야 하는지 알 수 없다
    expect(s.hint).toContain(`${MIN_LENGTH - 1}자`);
  });

  it(`정확히 ${MIN_LENGTH}자는 통과한다 (경계)`, () => {
    expect(passwordStrength('삐약삐약도망가자'.repeat(2).slice(0, MIN_LENGTH)).blocked).toBe(false);
  });

  /** scrypt 는 입력 길이에 비례해 느려진다 — 무제한이면 그것만으로 서버를 묶을 수 있다 */
  it(`${MAX_LENGTH}자를 넘으면 막는다`, () => {
    expect(passwordStrength('a'.repeat(MAX_LENGTH + 1)).blocked).toBe(true);
    expect(passwordStrength('x7!Qm'.repeat(MAX_LENGTH / 5)).blocked).toBe(false);
  });
});

describe('길이가 길어도 바닥인 것들', () => {
  /**
   * 이게 이 파일의 핵심이다. 흔한 구성 규칙 기반 표시기는 아래 값들을 "강함" 으로
   * 표시하는데, 그건 공격자가 가장 먼저 넣어보는 종류다.
   */
  it('Password1! 은 약함이다 (종류 4개여도)', () => {
    expect(level('Password1!')).toBe('weak');
  });

  it('P@ssw0rd!! 처럼 치환해도 약함이다', () => {
    expect(level('P@ssw0rd!!')).toBe('weak');
  });

  it('qwertyuiop123 은 약함이다', () => {
    expect(level('qwertyuiop123')).toBe('weak');
  });

  it('같은 글자 반복은 약함이다', () => {
    expect(level('aaaaaaaaaaaa')).toBe('weak');
    expect(level('111111111111')).toBe('weak');
  });

  it('연속된 숫자·알파벳은 약함이다', () => {
    expect(level('1234567890')).toBe('weak');
    expect(level('abcdefghij')).toBe('weak');
    expect(level('9876543210')).toBe('weak');
  });

  /** 아이디를 아는 사람에게는 이미 알려진 값이다 — 길이로는 안 걸러진다 */
  it('이메일 앞부분이 들어가면 약함이다', () => {
    expect(level('bohyun2653pw', 'bohyun2653@gmail.com')).toBe('weak');
  });

  it('이메일을 안 주면 그 검사는 건너뛴다', () => {
    expect(level('bohyun2653pw')).not.toBe('weak');
  });

  it('짧은 이메일 앞부분(2자)은 오탐을 만들지 않는다', () => {
    // 'ab' 가 우연히 들어간 긴 비밀번호를 약함으로 떨어뜨리면 안 된다
    expect(level('우리동네고양이가방에들어가', 'ab@x.com')).not.toBe('weak');
  });

  it('약함이어도 저장은 막지 않는다 — 안내다', () => {
    expect(passwordStrength('Password1!').blocked).toBe(false);
  });
});

describe('길이가 등급을 정한다', () => {
  /** 추측 비용은 길이에 지수로 붙는다 — 종류보다 길이가 크다 */
  it('한글 문장은 기호 없이도 안전하다', () => {
    expect(level('말을타고달리는기분이좋다')).toBe('strong');
  });

  /**
   * 한글 음절은 11,172자 중에서, 라틴 소문자는 26자 중에서 고른다.
   * 길이를 그냥 세면 한글 패스프레이즈가 "보통" 으로 나오고, 그건 이 파일이
   * 고치겠다고 한 결함(안전한 비밀번호를 약하다고 말하는 것)을 다시 만드는 것이다.
   */
  it('같은 글자 수여도 한글이 라틴보다 높게 나온다', () => {
    const korean = passwordStrength('우리동네고양이가방에'); // 10자
    const latin = passwordStrength('xkvbmqwtzr'); // 10자
    expect(korean.score).toBeGreaterThan(latin.score);
  });

  it('최소 길이 검사는 **실제 글자 수**로 한다 (가중 길이가 아니다)', () => {
    // 한글 6자는 가중 길이 15 지만, 몇 자 더 쳐야 하는지 정확히 알려줘야 한다
    const s = passwordStrength('우리집고양이');
    expect(s.blocked).toBe(true);
    expect(s.hint).toContain('6자');
  });

  it('16자 이상은 안전', () => {
    expect(level('xkvbmqwtzrphdjfg')).toBe('strong');
  });

  it('13자 + 종류 3개 이상은 안전', () => {
    expect(level('Xk7vbmQwtzrP9')).toBe('strong');
  });

  it('13자면 종류가 적어도 좋음', () => {
    expect(level('xkvbmqwtzrphd')).toBe('good');
  });

  it('10~12자 + 종류 3개면 좋음', () => {
    expect(level('Xk7vbmQwtz')).toBe('good');
  });

  it('10~12자 + 종류 2개 이하면 보통', () => {
    expect(level('xkvbmqwtzr')).toBe('fair');
  });

  it('점수가 등급과 함께 올라간다', () => {
    const scores = [
      passwordStrength('xkvbmqwtzr').score,
      passwordStrength('xkvbmqwtzrphd').score,
      passwordStrength('xkvbmqwtzrphdjfg').score,
    ];
    expect(scores).toEqual([2, 3, 4]);
  });
});

describe('표시', () => {
  it('모든 등급에 한국어 라벨이 있다', () => {
    for (const lv of ['blocked', 'weak', 'fair', 'good', 'strong'] as const) {
      expect(STRENGTH_LABEL[lv]).toBeTruthy();
    }
  });

  it('항상 무엇을 할지 알려주는 문구가 있다', () => {
    for (const pw of ['', 'abc', 'Password1!', 'xkvbmqwtzr', '말을타고달리는기분이좋다']) {
      expect(passwordStrength(pw).hint.length).toBeGreaterThan(0);
    }
  });

  it('같은 입력은 같은 결과다', () => {
    expect(passwordStrength('Xk7vbmQwtz')).toEqual(passwordStrength('Xk7vbmQwtz'));
  });
});
