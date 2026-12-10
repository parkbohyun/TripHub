import { BrandMark } from '@/components/brand';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { SignInPanel } from '@/components/sign-in-panel';
import { SOCIAL_LABEL, type SocialProvider } from '@/components/social-mark';
import { isIOSAppUA } from '@/lib/native-app';
import { TopBar } from '@/components/top-bar';
import { getCurrentUser } from '@/server/auth';

/**
 * 실패 사유별 문구.
 *
 * **프로바이더 이름을 문장에 박지 않는다.** 전에는 `카카오 로그인을 취소했습니다` 처럼
 * 적혀 있었는데, 로그인 수단이 넷이 된 뒤로는 구글에서 취소한 사람에게 카카오를 말하게
 * 된다. 이름은 콜백이 `?p=` 로 알려주고(`server/oauth-login.ts`), 여기서 끼워 넣는다.
 * 카카오 콜백은 `?p=` 를 붙이지 않으므로 그때는 이름 없이 읽힌다 — 사유만으로도 뜻이 통한다.
 */
const MESSAGES: Record<string, (who: string) => string> = {
  denied: (who) => `${who}로그인을 취소했습니다.`,
  no_code: () => '로그인 응답이 올바르지 않습니다. 다시 시도해 주세요.',
  bad_state: () => '보안 확인에 실패했습니다. 처음부터 다시 시도해 주세요.',
  exchange_failed: (who) => `${who}인증에 실패했습니다. 잠시 후 다시 시도해 주세요.`,
};

function isSocialProvider(value: string | undefined): value is SocialProvider {
  return value === 'kakao' || value === 'apple' || value === 'google' || value === 'naver';
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ e?: string; p?: string; next?: string }>;
}) {
  const { e, p, next } = await searchParams;
  const user = await getCurrentUser();
  if (user) redirect(next && next.startsWith('/') ? next : '/');

  const inIOSApp = isIOSAppUA((await headers()).get('user-agent'));

  // `카카오 ` 처럼 뒤에 공백을 붙여 두면 이름이 없을 때 문장이 그대로 자연스럽다
  const who = isSocialProvider(p) ? `${SOCIAL_LABEL[p]} ` : '';
  const message = e ? (MESSAGES[e]?.(who) ?? '로그인에 실패했습니다. 다시 시도해 주세요.') : null;

  return (
    <>
      <TopBar loggedIn={false} />
      <main className="mx-auto flex max-w-md flex-col justify-center gap-8 px-6 py-16">
        <div className="space-y-3">
          <BrandMark size={32} />
          {/*
            첫 화면(`/`)과 **같은 주장을 같은 문장으로** 적는다. 전에는 여기만 "여행 일정과
            지출을 함께 관리합니다" 였는데, 초대 링크를 눌러 이 화면으로 바로 들어온 사람은
            첫 화면을 못 보므로 **이쪽이 그 사람에게는 첫 화면**이다.
          */}
          <h1 className="text-heading font-bold tracking-tight">복잡한 정산을 트립허브에서 한번에</h1>
          <p className="text-body leading-relaxed text-(--color-ink-soft)">
            같이 일정을 짜고 지출을 넣어두면, 누가 누구에게 얼마를 보낼지까지 정리해 드립니다.
          </p>
        </div>

        {message && (
          <p
            role="alert"
            className="rounded-(--radius-control) bg-(--color-brand-soft) px-4 py-3 text-body text-(--color-ink)"
          >
            {message}
          </p>
        )}

        {/*
          첫 화면과 **같은 묶음**이다. 로그인이 필요한 화면·초대 링크가 `?next=` 를 붙여
          이리로 보내므로 이 화면은 없앨 수 없다 (`sign-in-panel.tsx`).
        */}
        <SignInPanel inIOSApp={inIOSApp} {...(next ? { next } : {})} />
      </main>
    </>
  );
}
