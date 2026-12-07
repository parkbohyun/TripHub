import Link from 'next/link';
import { redirect } from 'next/navigation';
import { TopBar } from '@/components/top-bar';
import { getCurrentUser } from '@/server/auth';
import { SignupForm } from './signup-form';

export const dynamic = 'force-dynamic';

export default async function SignupPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  /**
   * 이미 로그인한 사람이 이 주소로 오면 홈으로 보낸다 — 여기서 가입하면 지금 쓰던
   * 여행·정산과 분리된 빈 계정이 생긴다 (API 도 같은 이유로 409 를 준다).
   */
  const user = await getCurrentUser();
  if (user) redirect(next && next.startsWith('/') ? next : '/');

  return (
    <>
      <TopBar loggedIn={false} />
      <main className="mx-auto max-w-md px-6 py-12">
        <header className="pb-8">
          <h1 className="text-heading font-bold tracking-tight">이메일로 가입</h1>
          <p className="pt-2 text-body leading-relaxed text-(--color-ink-soft)">
            카카오 계정이 없어도 쓸 수 있습니다.{' '}
            <Link href={next ? `/login?next=${encodeURIComponent(next)}` : '/login'} className="text-(--color-brand-ink) underline">
              카카오로 시작
            </Link>
            하면 가입 절차가 없습니다.
          </p>
        </header>

        <SignupForm {...(next ? { next } : {})} />
      </main>
    </>
  );
}
