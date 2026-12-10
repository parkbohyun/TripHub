import { env } from '@/server/env';
import { configuredProviders } from '@/server/oauth';
import { EmailLogin } from './email-login';
import { ReviewLogin } from './review-login';
import { SignInButtons } from './sign-in-buttons';

/**
 * 로그인 수단 전체 — **첫 화면(`/`)과 `/login` 이 이 하나를 쓴다.**
 *
 * 두 화면이 각자 조립하던 것을 묶었다. 전에는 `/login` 이 `SignInButtons` 만 쓰고 이메일
 * 폼은 `/login/email` 에 있었는데, 폼이 올라온 뒤로는 "소셜 넷 + 폼 + 심사용 입구" 라는
 * 조합이 두 화면에 똑같이 필요하다. 두 곳에 손으로 적어 두면 **한쪽에만 프로바이더를
 * 더하는 일**이 반드시 생긴다 — 이 프로젝트에서 이미 그렇게 어긋난 적이 있다
 * (`sign-in-buttons.tsx` 의 "누르면 곧바로" 주석).
 *
 * 서버 컴포넌트다: 어떤 프로바이더가 켜져 있는지(`configuredProviders`)와 심사용 입구가
 * 있는지(`env.reviewLogin`)는 **환경변수를 읽어야** 알 수 있고, 그 판단을 브라우저로
 * 내려보내면 키가 없는 환경에서도 버튼이 먼저 그려졌다가 사라진다.
 */
export function SignInPanel({ inIOSApp, next }: { inIOSApp: boolean; next?: string }) {
  const forward = next ? { next } : {};

  return (
    <div className="space-y-6">
      <SignInButtons inIOSApp={inIOSApp} providers={configuredProviders()} {...forward} />

      {/*
        구분선. 소셜을 위에 두는 이유는 **대부분이 그걸 쓴다**는 것이고, 이메일 폼을
        접지 않는 이유는 쓰는 사람에게 한 단계를 더 만들지 않겠다는 것이다 — 둘은
        충돌하지 않는다. 선 가운데 글자가 아래 폼이 무엇인지 말해 준다.
      */}
      <div className="flex items-center gap-3" aria-hidden="true">
        <span className="h-px flex-1 bg-(--color-line)" />
        <span className="text-caption text-(--color-ink-soft)">또는 이메일로</span>
        <span className="h-px flex-1 bg-(--color-line)" />
      </div>

      <EmailLogin {...forward} />

      {/*
        심사용 로그인은 환경변수가 **둘 다** 있을 때만 존재한다 (`env.reviewLogin`).
        값이 없으면 이 입구도, `/api/auth/review` 라우트도 없다.
      */}
      {env.reviewLogin && (
        <div className="flex border-t border-(--color-line) pt-4">
          <ReviewLogin {...forward} />
        </div>
      )}
    </div>
  );
}
