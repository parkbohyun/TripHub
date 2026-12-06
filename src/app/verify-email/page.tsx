import { Icon } from '@/components/icons';
import Link from 'next/link';
import { TopBar } from '@/components/top-bar';
import { getCurrentUser } from '@/server/auth';
import { VerifyEmailForm } from './verify-form';

export const dynamic = 'force-dynamic';

/**
 * 메일 확인 화면 — 확인 메일의 링크가 가리키는 곳.
 *
 * ## 이 페이지는 토큰을 **쓰지 않는다**
 *
 * 버튼을 눌러야 `POST /api/auth/verify-email` 이 나간다. 클릭이 한 번 늘어나지만
 * 그 대가로 실제로 흔한 고장을 막는다: **메일 보안 검사기가 링크를 먼저 열어 본다**
 * (Outlook SafeLinks, 백신, 메신저 미리보기). 링크를 여는 것만으로 확인이 끝나게
 * 만들면 사용자가 누르기 전에 토큰이 소비되고, 정작 사용자는 "이미 사용된 링크" 를
 * 본다 — 고치기도 어렵고 사용자 입장에서는 설명되지 않는 고장이다.
 *
 * ## 로그인을 요구하지 않는다
 *
 * 메일을 회사 PC·다른 브라우저에서 열 수 있다. 거기서 로그인을 요구하면 확인을
 * 못 하고, 메일을 "로그인된 기기로 옮겨서" 열라고 안내할 방법도 없다. 토큰이
 * 256비트 무작위라 그것만으로 충분한 증명이다 (`lib/email-token.ts`).
 *
 * 다만 **로그인 여부에 따라 끝난 뒤 보낼 곳이 다르다** — 그래서 여기서 한 번 본다.
 */
export default async function VerifyEmailPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;
  const user = await getCurrentUser();

  return (
    <>
      <TopBar loggedIn={user !== null} />
      <main className="mx-auto max-w-md px-6 py-12">
        <header className="pb-7">
          <Icon name="mail" size={36} className="text-(--color-ink-soft) opacity-60" />
          <h1 className="pt-3 text-heading font-bold tracking-tight">이메일 확인</h1>
        </header>

        {token ? (
          <VerifyEmailForm token={token} loggedIn={user !== null} />
        ) : (
          /**
           * 토큰 없이 이 주소에 온 경우다 (주소를 직접 입력했거나, 메일 클라이언트가
           * 링크를 자르거나 `?` 뒤를 떼어낸 경우). **메일함을 다시 보라고 안내한다** —
           * 여기서 할 수 있는 일이 없다.
           */
          <div className="space-y-4">
            <p className="text-body leading-relaxed text-(--color-ink-soft)">
              확인 링크가 올바르지 않습니다. 메일에 있는 링크를 <strong>전체</strong>
              복사해 다시 열어 주세요 — 메일 앱이 긴 링크를 줄이면서 끊는 경우가 있습니다.
            </p>
            <p className="text-body">
              <Link href={user ? '/settings' : '/login'} className="text-(--color-brand-ink) underline">
                {user ? '설정에서 다시 보내기' : '로그인하고 다시 보내기'}
              </Link>
            </p>
          </div>
        )}
      </main>
    </>
  );
}
