import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { TopBar } from '@/components/top-bar';
import { VerifyEmailNotice } from '@/components/verify-email-notice';
import { isIOSAppUA } from '@/lib/native-app';
import { getCurrentUser } from '@/server/auth';
import { WelcomeSteps } from './welcome-steps';

export const dynamic = 'force-dynamic';

/**
 * 온보딩. 가입·첫 로그인 직후 한 번 보여준다.
 *
 * **"봤는지" 를 저장하지 않는다.** 여기 있는 것은 전부 건너뛸 수 있고 설정에서 다시
 * 할 수 있어서, 컬럼을 하나 더 두고 지키는 값이 없다. 가입 응답이 이 경로로 보내고
 * (`/api/auth/signup` 의 `next`), 끝내면 홈으로 `replace` 해서 뒤로 가기로 돌아오지
 * 않는다 — 그걸로 "한 번" 이 된다.
 *
 * 로그인은 필요하다 — 여기서 이름을 바꾸고 알림을 켠다. 다만 `requireUser()` 를
 * **쓰지 않는다** — 그건 `HttpError` 를 던지고, 페이지 렌더에는 `handler()` 래퍼가 없어서
 * 그대로 올라가 **500** 이 된다(스모크가 잡았다). 화면에서 올바른 응답은 예외가 아니라
 * **이동**이다 — 설정 화면도 같은 방식이다.
 */
export default async function WelcomePage({
  searchParams,
}: {
  /** 가입 응답이 넘겨준 확인 메일 발송 결과 (`?mail=sent|failed`) */
  searchParams: Promise<{ mail?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect('/login?next=/welcome');

  const { mail } = await searchParams;
  // iOS 앱 1.0 은 알림이 없어 알림 단계를 건너뛴다 (설정 화면과 같은 이유)
  const iosApp = isIOSAppUA((await headers()).get('user-agent'));

  return (
    <>
      <TopBar loggedIn />
      <main className="mx-auto max-w-md px-6 py-12">
        {/*
          **가입 직후가 메일을 확인할 가장 좋은 시점이다** — 메일함을 열어 볼 이유가
          지금 가장 분명하고, 여기서 놓치면 다음은 홈 배너를 우연히 볼 때다.
          그래서 온보딩 단계 **위에** 둔다.

          발송 결과(`?mail=`)를 그대로 전달한다. 못 보낸 경우에 "보냈습니다" 라고
          적으면, 오지 않는 메일을 기다리게 된다.
        */}
        {user.email && !user.emailVerified && (
          <VerifyEmailNotice
            {...(mail === 'sent' || mail === 'failed' ? { initialMail: mail } : {})}
          />
        )}
        <WelcomeSteps withNotify={!iosApp} nickname={user.nickname} />
      </main>
    </>
  );
}
