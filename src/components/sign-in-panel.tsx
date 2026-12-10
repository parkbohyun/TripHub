import { configuredProviders } from '@/server/oauth';
import { EmailLogin } from './email-login';
import { SignInButtons } from './sign-in-buttons';

/**
 * 로그인 수단 전체 — `/login` 이 쓴다 (`sign-in-screen.tsx`).
 *
 * 전에는 첫 화면(`/`)도 같은 것을 조립했다. 두 곳에 손으로 적어 두면 **한쪽에만
 * 프로바이더를 더하는 일**이 반드시 생기므로 컴포넌트로 묶었는데 — 이 프로젝트에서 이미
 * 그렇게 어긋난 적이 있다 (`sign-in-buttons.tsx` 의 "누르면 곧바로" 주석) — 지금은 `/` 가
 * 소개 페이지가 되어 호출부가 하나뿐이다. 그래도 합쳐 둔 것을 되돌리지 않는다:
 * 로그인 수단을 더할 때 봐야 할 파일이 한 개라는 성질은 호출부 수와 무관하게 유용하다.
 *
 * 서버 컴포넌트다: 어떤 프로바이더가 켜져 있는지(`configuredProviders`)는 **환경변수를
 * 읽어야** 알 수 있고, 그 판단을 브라우저로 내려보내면 키가 없는 환경에서도 버튼이 먼저
 * 그려졌다가 사라진다.
 *
 * ## 심사용 입구는 여기 없다
 *
 * `심사용 로그인` 은 `/login/email` 맨 아래에만 둔다. 로그인 화면은 **스크롤 없이 한
 * 화면**이어야 하고(사용자 요청), 실제 이용자가 쓸 일이 없는 입구가 거기서 한 줄을
 * 차지할 이유가 없다. 앱에는 주소창이 없지만 **탭으로 닿는 길이 있다**:
 * `/` → `이메일로 새 계정 만들기` → `이미 계정이 있나요? 로그인` → `/login/email`.
 * 이 길이 끊기면 심사자가 앱에 들어올 수 없으므로, 세 링크 중 하나라도 건드릴 때는
 * `docs/appstore-review-notes.md` 를 같이 본다. 스모크 테스트가 세 단계를 각각 따로
 * 확인한다 — 하나만 끊겨도 심사가 막히는데 코드만 봐서는 보이지 않는다.
 */
export function SignInPanel({ inIOSApp, next }: { inIOSApp: boolean; next?: string }) {
  const forward = next ? { next } : {};

  return (
    <div className="space-y-4">
      <SignInButtons inIOSApp={inIOSApp} providers={configuredProviders()} {...forward} />

      {/*
        구분선. 소셜을 위에 두는 이유는 **대부분이 그걸 쓴다**는 것이고, 이메일 폼을
        접지 않는 이유는 쓰는 사람에게 한 단계를 더 만들지 않겠다는 것이다.

        이 줄이 **원들이 무엇인지도 말해 준다.** 아이콘만 있는 버튼 위에 "소셜 계정으로
        계속하기" 라는 설명을 따로 달았었는데, 바로 아래 "또는 이메일로" 가 있으면
        위쪽이 이메일이 아닌 다른 로그인이라는 뜻이 이미 전달된다 — 한 줄을 아낀다.
        보조기기에는 각 버튼의 `aria-label` 이 `카카오로 계속하기` 로 읽힌다.
      */}
      <div className="flex items-center gap-3" aria-hidden="true">
        <span className="h-px flex-1 bg-(--color-line)" />
        <span className="text-caption text-(--color-ink-soft)">또는 이메일로</span>
        <span className="h-px flex-1 bg-(--color-line)" />
      </div>

      <EmailLogin {...forward} />
    </div>
  );
}
