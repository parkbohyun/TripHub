/**
 * 계정 입력의 정규화·거부 규칙. **DB 를 모른다.**
 *
 * 전에는 `server/repo/credentials.ts` 안에 있었다. 비밀번호 재설정
 * (`repo/password-reset.ts`)이 같은 규칙을 써야 하는데, 저장소끼리 서로를
 * 불러오면 **순환 참조**가 생긴다 (재설정이 자격증명을, 자격증명이 재설정의
 * 토큰 무효화를 부른다). 규칙 자체는 DB 가 필요 없으므로 아래로 내렸다.
 *
 * 여기 있는 것은 **한 가지 질문에만** 답한다: 이 값을 받아들일 것인가.
 * 저장·조회는 저장소가 한다.
 */
import { badRequest } from './errors';
import { MAX_LENGTH, MIN_LENGTH, passwordStrength } from './password-strength';

/**
 * 저장·조회에 쓰는 이메일 정규형.
 *
 * **소문자로 고정한다** — DB CHECK(`users_email_shape_chk`)가 강제하므로 여기서
 * 맞춰 두지 않으면 저장이 거부된다. 더 중요한 이유는 조회다: 대소문자만 다른 두
 * 모양을 허용하면 `A@x.com` 으로 가입하고 `a@x.com` 으로 로그인하는 사람이 생긴다.
 */
export function normalizeEmail(input: string): string {
  return input.trim().toLowerCase();
}

/**
 * 비밀번호가 받아들일 수 있는 값인지. **클라이언트 판정을 믿지 않는다** —
 * 강도 표시기는 같은 함수를 쓰지만 그건 안내이고, 거부는 서버가 다시 한다.
 *
 * `blocked` 만 거부한다. 약한 것은 막지 않는다 — 전부 막으면 기억 못 하는
 * 비밀번호를 만들고 결국 어딘가에 적어둔다.
 */
export function assertUsablePassword(password: string, email?: string): void {
  if (password.length < MIN_LENGTH) {
    throw badRequest(`비밀번호는 ${MIN_LENGTH}자 이상이어야 합니다`);
  }
  if (password.length > MAX_LENGTH) {
    throw badRequest(`비밀번호는 ${MAX_LENGTH}자까지 쓸 수 있습니다`);
  }
  const strength = passwordStrength(password, email);
  if (strength.blocked) throw badRequest(strength.hint);
}
