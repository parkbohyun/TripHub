import { getCurrentUser } from './auth';
import { env } from './env';
import type { KakaoProfile } from './kakao';
import { linkKakaoToUser } from './repo/link-kakao';
import { upsertUserByKakao } from './repo/members';
import { setSessionCookie } from './session';

/** 같은 사이트 내부 경로만 허용한다 (오픈 리다이렉트 방지) */
export function safeReturnTo(value: string | undefined | null): string | undefined {
  return value && /^\/(?!\/)/.test(value) ? value : undefined;
}

/**
 * 카카오 프로필을 받은 뒤의 마무리 — **웹 콜백과 iOS 앱 교환(`app-complete`)이 함께 쓴다.**
 *
 * 둘을 한 곳에 두는 이유: "이미 로그인했으면 새 계정 대신 연결" 같은 규칙이 한쪽에만
 * 고쳐지면 앱과 웹에서 같은 카카오 계정이 다르게 처리된다.
 *
 * 반드시 **세션 쿠키가 있는 쪽에서** 불러야 한다. 앱에서는 시스템 인증 창이 아니라
 * 앱 웹뷰가 연 `app-complete` 에서 부른다 (`app-handoff.ts` 주석).
 */
export async function finishKakaoLogin(
  profile: KakaoProfile,
  returnTo: string | undefined,
): Promise<Response> {
  /**
   * **이미 로그인한 상태면 새 계정을 만들지 않고 연결한다.**
   *
   * 이메일·비밀번호로 가입한 사람에게 카카오 연결이 복구 경로가 되는데, 여기서 늘 새 계정을
   * 만들면 카카오를 누르는 순간 지금 쓰던 여행과 분리된 빈 계정으로 갈아타게 된다.
   *
   * 계정을 **합치지는 않는다.** 그 카카오가 다른 계정에 있으면 안내만 하고 아무것도
   * 바꾸지 않는다 (`link-kakao.ts` 주석 — 남의 정산 근거를 건드리는 일이다).
   */
  const current = await getCurrentUser();
  if (current) {
    const result = await linkKakaoToUser(current.id, profile.kakaoId);
    const dest = safeReturnTo(returnTo) ?? '/settings';
    const sep = dest.includes('?') ? '&' : '?';
    return Response.redirect(`${env.appOrigin}${dest}${sep}kakao=${result.kind}`, 302);
  }

  const user = await upsertUserByKakao(profile);
  await setSessionCookie({ sub: user.id, ver: user.tokenVersion });

  return Response.redirect(`${env.appOrigin}${safeReturnTo(returnTo) ?? '/'}`, 302);
}
