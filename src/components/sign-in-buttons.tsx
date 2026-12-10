'use client';

import { useState } from 'react';
/**
 * **반드시 `import type` 으로 둔다.** `server/oauth.ts` 는 `server/env.ts` → `node:fs` 로
 * 이어지므로, 값으로 가져오면 클라이언트 번들에 노드 모듈이 끌려 들어와 빌드가 깨진다.
 * 타입만 가져오면 컴파일 단계에서 사라지고, 프로바이더 목록의 원본은 한 곳에 남는다.
 */
import type { OAuthProviderId } from '@/server/oauth';
import { runAppleSignIn } from './apple-sign-in';
import { SOCIAL_LABEL, SOCIAL_SKIN, SocialMark, type SocialProvider } from './social-mark';
import { FOCUS_RING } from './ui';

/**
 * 소셜 로그인 — **아이콘만 든 원형 버튼 한 줄.** 첫 화면(`/`)과 `/login` 이 같은 것을 쓴다.
 *
 * ## 왜 원형 아이콘인가
 *
 * 전에는 `○○로 계속하기` 라고 적힌 **가로로 꽉 찬 버튼이 세로로 쌓여** 있었다. 수단이
 * 둘(카카오·이메일)일 때는 괜찮았지만 넷이 되면(카카오·애플·구글·네이버) 화면의 절반이
 * 버튼이 되고, 그 아래 이메일 폼까지 두면 첫 화면에서 **제품을 보여줄 자리가 없다.**
 * 네 개를 한 줄로 접으면 그 자리가 돌아온다.
 *
 * ## 글자가 없어도 되는가
 *
 * 버튼 자체에는 없다. 보조기기에는 `aria-label` 로 `카카오로 계속하기` 처럼 **원래 문구가
 * 그대로** 읽힌다 — 아이콘만 두고 레이블까지 없애는 것은 접근성에서 가장 흔한 사고다.
 * 눈으로 보는 사람에게는 **바로 아래 구분선**이 `또는 이메일로` 라고 말해 준다
 * (`sign-in-panel.tsx`): 그러면 위쪽 원들이 이메일이 아닌 로그인이라는 뜻이 선다.
 *
 * ## 애플만 `<button>` 이고 나머지는 `<a>` 다 — `next/link` 로 바꾸지 않는다
 *
 * iOS 앱은 웹뷰가 `/api/auth/<프로바이더>/start` 를 **실제로 로드하려 할 때** 가로채
 * 시스템 인증 창을 연다 (`ios/App/App/SocialAuthPlugin.swift` 의 `shouldOverrideLoad`).
 * 문서 전체를 이동시켜야 그 순간이 생긴다. 애플은 그 흐름이 아니라 네이티브 창
 * (`ASAuthorizationController`)이라 자바스크립트로 부른다.
 *
 * ## 애플은 iOS 앱에서만, 같은 크기로 (지침 4.8)
 *
 * 제3자 로그인을 쓰는 앱은 이메일을 숨길 수 있는 대체 로그인을 **같은 비중으로** 제공해야
 * 한다. 넷이 지름·여백이 똑같은 원이므로 그 조건이 모양으로 보장된다 — 어느 하나를
 * 작게 만들 방법이 없다. 웹에는 애플 버튼이 없다(웹용 애플 로그인은 Services ID·도메인
 * 검증이 따로 필요하고, 지침이 요구하는 곳은 앱이다).
 */
export function SignInButtons({
  inIOSApp,
  providers,
  next,
}: {
  inIOSApp: boolean;
  /**
   * **키가 설정된** 네이버·구글만 넘어온다 (`server/oauth.ts` 의 `configuredProviders`).
   * 설정되지 않은 프로바이더의 버튼은 그려지지 않는다 — 눌렀더니 404 인 버튼을 두는 것보다
   * 없는 것이 낫다.
   */
  providers: OAuthProviderId[];
  next?: string;
}) {
  const q = next ? `?next=${encodeURIComponent(next)}` : '';
  const [appleBusy, setAppleBusy] = useState(false);
  const [appleError, setAppleError] = useState<string | null>(null);

  async function startApple() {
    if (appleBusy) return;
    setAppleBusy(true);
    setAppleError(null);
    setAppleError(await runAppleSignIn(next));
    setAppleBusy(false);
  }

  return (
    <div className="space-y-3">
      {/* `justify-center` + `gap` — 버튼 수가 둘이든 넷이든 가운데 정렬이 유지된다 */}
      <div className="flex items-center justify-center gap-4">
        <SocialLink provider="kakao" href={`/api/auth/kakao/start${q}`} />

        {inIOSApp && <AppleCircle busy={appleBusy} onClick={startApple} />}

        {providers.includes('google') && (
          <SocialLink provider="google" href={`/api/auth/google/start${q}`} />
        )}
        {providers.includes('naver') && (
          <SocialLink provider="naver" href={`/api/auth/naver/start${q}`} />
        )}
      </div>

      {appleError && (
        <p role="alert" className="text-center text-meta text-(--color-minus)">
          {appleError}
        </p>
      )}
    </div>
  );
}

/**
 * 지름·그림자·포커스를 한 곳에서 정한다 — 넷이 다르게 생기면 지침 4.8 이 깨진다.
 *
 * 48px 다. 화면 하나에 담으려고 56px 에서 줄였는데, **44pt 아래로는 내리지 않는다** —
 * 애플 HIG·머티리얼이 함께 정한 최소 터치 영역이고, 그 밑으로 가면 지침 4.8 이 아니라
 * 손가락이 문제가 된다.
 */
const CIRCLE =
  'flex h-12 w-12 shrink-0 items-center justify-center rounded-full shadow-(--shadow-card) ' +
  'transition-opacity active:opacity-70 disabled:opacity-60';

function SocialLink({ provider, href }: { provider: SocialProvider; href: string }) {
  return (
    <a
      href={href}
      aria-label={`${SOCIAL_LABEL[provider]}로 계속하기`}
      className={`${CIRCLE} ${SOCIAL_SKIN[provider]} ${FOCUS_RING}`}
    >
      <SocialMark provider={provider} size={provider === 'naver' ? 18 : 23} />
    </a>
  );
}

/**
 * 애플만 `<button>` 이다 — 네이티브 창을 자바스크립트로 연다(위 주석).
 * 그래서 **진행 중** 상태가 존재하고, 그걸 흐려지는 것 외에 글자로도 알려야 한다.
 */
function AppleCircle({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      aria-label={busy ? '확인 중…' : `${SOCIAL_LABEL.apple}로 계속하기`}
      aria-busy={busy}
      className={`${CIRCLE} ${SOCIAL_SKIN.apple} ${FOCUS_RING}`}
    >
      <SocialMark provider="apple" size={23} />
    </button>
  );
}
