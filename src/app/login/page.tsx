import { redirect } from 'next/navigation';
import { TopBar } from '@/components/top-bar';
import { getCurrentUser } from '@/server/auth';
import { env } from '@/server/env';
import { ReviewLogin } from './review-login';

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

  const startUrl = next
    ? `/api/auth/kakao/start?next=${encodeURIComponent(next)}`
    : '/api/auth/kakao/start';

  return (
    <>
      <TopBar loggedIn={false} />
      <main className="mx-auto flex max-w-md flex-col justify-center gap-8 px-6 py-16">
      <div className="space-y-3">
        <p className="text-5xl">🧳</p>
        <h1 className="text-2xl font-bold tracking-tight">TripHub</h1>
        <p className="text-[15px] leading-relaxed text-(--color-ink-soft)">
          여행 일정과 지출을 함께 관리합니다.
          <br />
          정산 대상을 정확히 가리기 위해 로그인이 필요합니다.
        </p>
      </div>

      {e && (
        <p className="rounded-xl bg-(--color-brand-soft) px-4 py-3 text-[14px] text-(--color-ink)">
          {MESSAGES[e] ?? '로그인에 실패했습니다. 다시 시도해 주세요.'}
        </p>
      )}

      <a
        href={startUrl}
        className="rounded-2xl bg-[#FEE500] px-5 py-4 text-center text-[15px] font-semibold text-[#191600]"
      >
        카카오로 계속하기
      </a>

      <p className="text-[13px] leading-relaxed text-(--color-ink-soft)">
        닉네임과 프로필 사진만 받아옵니다. 카카오 토큰은 저장하지 않습니다.
      </p>

      {/*
        심사용 로그인은 환경변수가 있을 때만 존재한다. 값이 없으면 입구도, 라우트도 없다.
        TWA 에는 주소창이 없어서 심사자가 URL 을 직접 넣을 수 없으므로 화면에 둬야 한다.
      */}
      {env.reviewLogin && <ReviewLogin {...(next ? { next } : {})} />}
      </main>
    </>
  );
}
