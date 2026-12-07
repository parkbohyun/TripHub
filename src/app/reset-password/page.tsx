import { Icon } from '@/components/icons';
import Link from 'next/link';
import { TopBar } from '@/components/top-bar';
import { checkResetToken } from '@/server/repo/password-reset';
import { ResetPasswordForm } from './reset-form';

export const dynamic = 'force-dynamic';

/**
 * 새 비밀번호를 정하는 화면 — 재설정 메일의 링크가 가리키는 곳.
 *
 * ## 토큰을 **쓰지 않고 상태만 본다**
 *
 * 열리는 것만으로 비밀번호가 바뀔 수는 없으므로(바꿀 값이 아직 없다) 메일 검사기
 * 문제는 여기서는 생기지 않는다. 대신 **죽은 링크인지 미리 확인**한다 —
 * 비밀번호를 두 번 치고 나서 "만료됐습니다" 를 보면 두 번 일한 셈이 된다.
 *
 * `checkResetToken` 은 아무것도 바꾸지 않고 유효성만 돌려준다. 이메일 주소는
 * **돌려주지 않는다**: 유출된 링크 하나가 그 계정의 주소까지 알려줄 이유가 없고,
 * 화면에 적어야 할 이유도 없다.
 *
 * 로그인을 요구하지 않는다 — 비밀번호를 잊은 사람은 로그인할 수 없다.
 */
export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;
  const state = token ? await checkResetToken(token) : { valid: false };

  return (
    <>
      <TopBar loggedIn={false} />
      <main className="mx-auto max-w-md px-6 py-12">
        <header className="pb-7">
          <Icon name="key" size={36} className="text-(--color-ink-soft) opacity-60" />
          <h1 className="pt-3 text-heading font-bold tracking-tight">새 비밀번호</h1>
        </header>

        {token && state.valid ? (
          <ResetPasswordForm token={token} />
        ) : (
          /**
           * 토큰이 없거나 죽었다. **왜 죽었는지는 구분하지 않는다** — 만료·사용됨·
           * 밀려남 중 어느 쪽이든 사용자가 할 일은 하나다(다시 요청). 세부 이유를
           * 여기서 알려주려면 토큰 존재 여부를 응답에 담아야 하고, 그건 유출된
           * 링크에 정보를 하나 더 주는 일이다.
           */
          <div className="space-y-5">
            <div className="rounded-(--radius-card) bg-(--color-minus)/10 px-4 py-3.5 text-body leading-relaxed text-(--color-minus)">
              이 재설정 링크는 쓸 수 없습니다. 만료되었거나 이미 사용되었거나, 더 최근에 요청한
              메일이 있습니다.
            </div>
            <p className="text-body leading-relaxed">
              <Link href="/forgot-password" className="text-(--color-brand-ink) underline">
                재설정 메일을 다시 요청
              </Link>
              하시면 새 링크를 보내 드립니다.
            </p>
            <p className="text-caption leading-relaxed text-(--color-ink-soft)">
              메일 앱이 긴 링크를 줄이면서 끊는 경우가 있습니다. 여러 통 받으셨다면{' '}
              <strong>가장 마지막 메일</strong>의 링크를 열어 주세요.
            </p>
          </div>
        )}
      </main>
    </>
  );
}
