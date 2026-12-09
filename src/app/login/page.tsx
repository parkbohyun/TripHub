import { BrandMark } from '@/components/brand';
import { Icon } from '@/components/icons';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { SignInButtons } from '@/components/sign-in-buttons';
import { isIOSAppUA } from '@/lib/native-app';
import { TopBar } from '@/components/top-bar';
import { getCurrentUser } from '@/server/auth';

const MESSAGES: Record<string, string> = {
  denied: '카카오 로그인을 취소했습니다.',
  no_code: '로그인 응답이 올바르지 않습니다. 다시 시도해 주세요.',
  bad_state: '보안 확인에 실패했습니다. 처음부터 다시 시도해 주세요.',
  exchange_failed: '카카오 인증에 실패했습니다. 잠시 후 다시 시도해 주세요.',
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ e?: string; next?: string }>;
}) {
  const { e, next } = await searchParams;
  const user = await getCurrentUser();
  if (user) redirect(next && next.startsWith('/') ? next : '/');

  const inIOSApp = isIOSAppUA((await headers()).get('user-agent'));

  return (
    <>
      <TopBar loggedIn={false} />
      <main className="mx-auto flex max-w-md flex-col justify-center gap-8 px-6 py-16">
      <div className="space-y-3">
        <BrandMark size={32} />
        <h1 className="text-heading font-bold tracking-tight">TripHub</h1>
        <p className="text-body leading-relaxed text-(--color-ink-soft)">
          여행 일정과 지출을 함께 관리합니다.
          <br />
          정산 대상을 정확히 가리기 위해 로그인이 필요합니다.
        </p>
      </div>

      {e && (
        <p className="rounded-(--radius-control) bg-(--color-brand-soft) px-4 py-3 text-body text-(--color-ink)">
          {MESSAGES[e] ?? '로그인에 실패했습니다. 다시 시도해 주세요.'}
        </p>
      )}

      {/*
        첫 화면과 **같은 버튼 묶음**이다. 로그인이 필요한 화면·초대 링크가 `?next=` 를 붙여
        이리로 보내므로 이 화면은 없앨 수 없다 — 대신 여기서도 한 번 누르면 곧바로 인증으로
        간다. 이메일 폼과 심사용 입구는 `/login/email` 에 있다.
      */}
      <SignInButtons inIOSApp={inIOSApp} {...(next ? { next } : {})} />
      </main>
    </>
  );
}
