import { Icon } from '@/components/icons';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { TopBar } from '@/components/top-bar';
import { getCurrentUser } from '@/server/auth';
import { ForgotPasswordForm } from './forgot-form';

export const dynamic = 'force-dynamic';

/**
 * 비밀번호 찾기 요청 화면.
 *
 * ## 조건을 **누르기 전에** 적는다
 *
 * 재설정 메일은 **확인된 주소에만** 간다 (`0015`). 그런데 응답은 계정 존재를
 * 숨기려고 늘 같은 문구다 — 그래서 조건을 모르는 사람은 "보냈습니다" 를 보고
 * **오지 않는 메일을 기다린다.** 조건을 먼저 적으면 그 사람이 스스로 안다:
 * "아, 내 주소는 확인을 안 했구나".
 *
 * 카카오 경로도 함께 안내한다. 카카오로 가입한 사람에게는 비밀번호가 없어서
 * 이 화면이 아무 일도 하지 않는데, 그 사실을 여기서 말하지 않으면 알 길이 없다.
 */
export default async function ForgotPasswordPage() {
  /**
   * 이미 로그인한 사람은 이 화면이 필요 없다 — 설정에서 **현재 비밀번호 확인 없이**
   * 바꿀 수는 없지만, 알고 있는 상태이므로 그쪽이 맞는 경로다. 메일을 왕복할 이유가 없다.
   */
  const user = await getCurrentUser();
  if (user) redirect('/settings');

  return (
    <>
      <TopBar loggedIn={false} />
      <main className="mx-auto max-w-md px-6 py-12">
        <header className="pb-7">
          <Icon name="key" size={36} className="text-(--color-ink-soft) opacity-60" />
          <h1 className="pt-3 text-heading font-bold tracking-tight">비밀번호 찾기</h1>
          <p className="pt-2 text-body leading-relaxed text-(--color-ink-soft)">
            가입하신 이메일로 재설정 링크를 보냅니다.
          </p>
        </header>

        <ForgotPasswordForm />

        <div className="space-y-3 pt-8 text-caption leading-relaxed text-(--color-ink-soft)">
          <p className="rounded-(--radius-control) bg-(--color-muted) px-3.5 py-3">
            <strong>이메일 확인을 끝낸 주소로만 보낼 수 있습니다.</strong> 가입 후 받은 확인
            메일의 링크를 누르지 않으셨다면 재설정 메일이 가지 않습니다 — 확인되지 않은 주소로
            계정을 넘길 수는 없기 때문입니다.
          </p>
          <p>
            <strong>카카오로 시작하셨다면</strong> 비밀번호가 없습니다.{' '}
            {/* 곧바로 카카오 인증으로 — `<a>` 여야 iOS 앱이 가로챈다 (`sign-in-buttons.tsx`) */}
            <a href="/api/auth/kakao/start" className="text-(--color-brand-ink) underline">
              카카오로 로그인
            </a>
            하시면 됩니다.
          </p>
        </div>

        <p className="pt-8 text-center text-meta text-(--color-ink-soft)">
          <Link href="/login/email" className="text-(--color-brand-ink) underline">
            로그인으로 돌아가기
          </Link>
        </p>
      </main>
    </>
  );
}
