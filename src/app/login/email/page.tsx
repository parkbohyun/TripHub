import { redirect } from 'next/navigation';
import { TopBar } from '@/components/top-bar';
import { getCurrentUser } from '@/server/auth';
import { env } from '@/server/env';
import { EmailLogin } from '@/components/email-login';
import { ReviewLogin } from '@/components/review-login';

export const dynamic = 'force-dynamic';

/**
 * 이메일 로그인 **전용** 화면.
 *
 * 첫 화면에도 같은 폼이 있다(`components/email-login.tsx`) — 그래도 이 주소를 남기는 이유는
 * **가입·비밀번호 재설정 화면이 여기를 직접 가리키기 때문**이다 (`signup-form.tsx`,
 * `reset-form.tsx`, `forgot-password/page.tsx`). 그 경로로 온 사람은 이미 이메일을 쓰기로
 * 정했으므로 소셜 버튼을 다시 보여주지 않고, 입력칸에 커서를 올려 둔다.
 */
export default async function EmailLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  const user = await getCurrentUser();
  if (user) redirect(next && next.startsWith('/') ? next : '/');

  return (
    <>
      <TopBar loggedIn={false} />
      <main className="mx-auto flex max-w-md flex-col gap-8 px-6 py-12">
        <h1 className="text-heading font-bold tracking-tight">이메일로 로그인</h1>

        <EmailLogin autoFocus {...(next ? { next } : {})} />

        {/*
          심사용 로그인은 환경변수가 있을 때만 존재한다. 값이 없으면 입구도, 라우트도 없다.
          앱에는 주소창이 없어서 심사자가 URL 을 직접 넣을 수 없으므로 화면에 둬야 한다.
          첫 화면에도 같은 입구가 있다 (`docs/appstore-review-notes.md`) — 이 화면으로
          직접 들어온 심사자가 막히지 않도록 여기에도 남긴다.
        */}
        {env.reviewLogin && <ReviewLogin {...(next ? { next } : {})} />}
      </main>
    </>
  );
}
