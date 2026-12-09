import Link from 'next/link';
import { AppleSignIn } from '@/components/apple-sign-in';
import { FOCUS_RING } from '@/components/ui';

/**
 * 로그인 버튼 묶음 — 첫 화면(`/`)과 `/login` 이 **같은 것을 쓴다.**
 *
 * ## 누르면 곧바로 그 인증으로 간다
 *
 * 전에는 첫 화면의 카카오 버튼이 `/login` 으로 가서, 거기서 같은 선택지를 한 번 더
 * 골라야 했다 (사용자 지적). 이제 각 버튼이 곧장 인증을 시작한다.
 *
 * ## 문구는 모두 `○○로 계속하기`
 *
 * 애플 버튼은 HIG 가 허용하는 문구(로그인·계속하기·가입) 중에서만 고를 수 있고, 한 버튼이
 * 처음 온 사람과 다시 온 사람을 모두 받으니 `계속하기` 가 맞다. 나머지 둘을 거기에 맞춘다.
 *
 * ## 카카오는 `<a>` 다 — `next/link` 로 바꾸지 않는다
 *
 * iOS 앱은 웹뷰가 `/api/auth/kakao/start` 를 **실제로 로드하려 할 때** 가로채 시스템 인증
 * 창을 연다 (`ios/App/App/KakaoAuthPlugin.swift` 의 `shouldOverrideLoad`). 문서 전체를
 * 이동시켜야 그 순간이 생긴다.
 *
 * 애플은 iOS 앱에서만, 맨 위에, 같은 크기로 둔다 (지침 4.8). 웹에는 없다.
 */
export function SignInButtons({ inIOSApp, next }: { inIOSApp: boolean; next?: string }) {
  const q = next ? `?next=${encodeURIComponent(next)}` : '';
  return (
    <div className="space-y-2.5">
      {inIOSApp && <AppleSignIn {...(next ? { next } : {})} />}
      <a
        href={`/api/auth/kakao/start${q}`}
        className={`block rounded-(--radius-card) bg-[#FEE500] px-5 py-4 text-center text-body font-semibold text-[#191600] ${FOCUS_RING}`}
      >
        카카오로 계속하기
      </a>
      <Link
        href={`/login/email${q}`}
        className={`block rounded-(--radius-card) border border-(--color-line) bg-(--color-card) px-5 py-4 text-center text-body font-semibold shadow-(--shadow-card) ${FOCUS_RING}`}
      >
        이메일로 계속하기
      </Link>
    </div>
  );
}
