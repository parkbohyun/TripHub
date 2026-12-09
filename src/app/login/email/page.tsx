import { redirect } from 'next/navigation';
import { TopBar } from '@/components/top-bar';
import { getCurrentUser } from '@/server/auth';
import { env } from '@/server/env';
import { EmailLogin } from './email-login';
import { ReviewLogin } from './review-login';

export const dynamic = 'force-dynamic';

/**
 * 이메일 로그인 — 첫 화면·`/login` 에서 `이메일로 계속하기` 를 누르면 오는 곳.
 *
 * 이메일을 **이미 고른 사람**이 오므로 다른 로그인 수단을 다시 보여주지 않고, 폼도 처음부터
 * 펼쳐 둔다. 전에는 `/login` 안에 접힌 폼이 있어서 이메일을 쓰려는 사람도 세 선택지를 한 번
 * 더 거쳤다 (사용자 지적).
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

        <EmailLogin {...(next ? { next } : {})} />

        {/*
          심사용 로그인은 환경변수가 있을 때만 존재한다. 값이 없으면 입구도, 라우트도 없다.
          앱에는 주소창이 없어서 심사자가 URL 을 직접 넣을 수 없으므로 화면에 둬야 한다.
          경로: 첫 화면 → 이메일로 계속하기 → 심사용 로그인 (`docs/appstore-review-notes.md`).
        */}
        {env.reviewLogin && <ReviewLogin {...(next ? { next } : {})} />}
      </main>
    </>
  );
}
