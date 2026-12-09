import { BrandMark } from '@/components/brand';
import { Icon } from '@/components/icons';
import Link from 'next/link';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { AppleSignIn } from '@/components/apple-sign-in';
import { isIOSAppUA } from '@/lib/native-app';
import { TopBar } from '@/components/top-bar';
import { FOCUS_RING } from '@/components/ui';
import { getCurrentUser } from '@/server/auth';
import { env } from '@/server/env';
import { EmailLogin } from './email-login';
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

  const inIOSApp = isIOSAppUA((await headers()).get('user-agent'));

  const startUrl = next
    ? `/api/auth/kakao/start?next=${encodeURIComponent(next)}`
    : '/api/auth/kakao/start';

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
        **iOS 앱에서는 애플 로그인을 카카오 위에 둔다** (지침 4.8). 같은 크기·같은 자리 무게여야
        하고, 이메일을 숨길 수 있는 경로는 이것뿐이다. 웹에는 없다 (`apple-sign-in.tsx` 주석).
      */}
      {inIOSApp && <AppleSignIn {...(next ? { next } : {})} />}

      <a
        href={startUrl}
        className="rounded-(--radius-card) bg-[#FEE500] px-5 py-4 text-center text-body font-semibold text-[#191600]"
      >
        카카오로 계속하기
      </a>

      {/*
        **간편 로그인이 무엇인지 적는다.** "카카오로 계속하기" 만 두면 처음 보는 사람은
        무엇이 넘어가는지 모른 채 누르거나, 모르니까 안 누른다. 둘 다 좋지 않다.
        접어두고 원하는 사람만 펼친다 — 버튼 위에 긴 글을 두면 버튼을 가린다.
      */}
      <details className="rounded-(--radius-control) border border-(--color-line) px-4 py-3">
        <summary
          className={`cursor-pointer list-none text-meta font-medium ${FOCUS_RING} rounded-(--radius-chip)`}
        >
          카카오 로그인, 무엇이 넘어가나요? <span aria-hidden>›</span>
        </summary>
        <div className="space-y-2 pt-3 text-meta leading-relaxed text-(--color-ink-soft)">
          <p>
            <strong>받는 것</strong> — 닉네임과 프로필 사진뿐입니다. 이름·전화번호·이메일·
            친구 목록은 받지 않습니다.
          </p>
          <p>
            <strong>저장하지 않는 것</strong> — 카카오 로그인 토큰입니다. 프로필을 한 번 읽고
            버립니다. 그래서 이 앱이 나중에 카카오에 접근할 수 없습니다.
          </p>
          <p>
            <strong>연결 끊기</strong> — 설정에서 계정을 삭제하면 카카오 연결이 끊어집니다.
            같은 카카오로 다시 로그인하면 <strong>새 계정</strong>이 만들어집니다.
          </p>
          <p>
            자세한 내용은{' '}
            <Link href="/privacy" className="text-(--color-brand-ink) underline">
              개인정보처리방침
            </Link>
            에 코드 기준으로 적어 두었습니다.
          </p>
        </div>
      </details>

      {/* 카카오 계정이 없는 사람을 위한 두 번째 경로 (0013) */}
      <EmailLogin {...(next ? { next } : {})} />

      {/*
        심사용 로그인은 환경변수가 있을 때만 존재한다. 값이 없으면 입구도, 라우트도 없다.
        TWA 에는 주소창이 없어서 심사자가 URL 을 직접 넣을 수 없으므로 화면에 둬야 한다.
      */}
      {env.reviewLogin && <ReviewLogin {...(next ? { next } : {})} />}
      </main>
    </>
  );
}
