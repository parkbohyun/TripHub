import { Icon, type IconName } from '@/components/icons';
import Link from 'next/link';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { AccountCard } from '@/components/account-card';
import { InstallButton } from '@/components/install';
import { DeleteAccount } from '@/components/delete-account';
import { LoginMethods } from '@/components/login-methods';
import { NativePushToggle } from '@/components/native-push';
import { NotifyPrefs } from '@/components/notify-prefs';
import { PayoutAccount } from '@/components/payout-account';
import { PushToggle } from '@/components/push-toggle';
import { ThemeChoicePicker } from '@/components/theme';
import { TopBar } from '@/components/top-bar';
import { Button, Card, SectionTitle } from '@/components/ui';
import { isIOSAppUA } from '@/lib/native-app';
import { SOCIAL_LABEL, type SocialProvider } from '@/components/social-mark';
import { getCurrentUser } from '@/server/auth';
import { configuredProviders } from '@/server/oauth';
import { loginMethods } from '@/server/repo/credentials';
import { listMyTrips } from '@/server/repo/trips';

export const dynamic = 'force-dynamic';

/**
 * 전역 설정 — 여행을 고르기 전에도 들어올 수 있어야 한다.
 *
 * 여기에 두는 것: 계정 · 화면 테마 · **알림(기기 단위)** · 송금받을 계좌 · 홈 화면 추가 · 로그아웃
 * 여행 설정에 두는 것: 여행 정보 · 멤버 · 초대 링크 · 보관/삭제
 *
 * 계좌도 같은 이유로 여기다. 사람에게 딸린 값이라 여행마다 다시 입력하게 하면 아무도 안 채운다.
 *
 * 알림 구독은 여행별이 아니라 **계정과 기기**에 붙는 값이라 여행 안에 있으면 오해를 부른다
 * ("이 여행만 알림 끄기"로 보인다).
 */
export default async function SettingsPage({
  searchParams,
}: {
  /**
   * 소셜 연결 결과 — 콜백이 `?<프로바이더>=linked|already|taken` 으로 돌려준다
   * (`server/kakao-login.ts` · `server/oauth-login.ts`).
   */
  searchParams: Promise<{ kakao?: string; apple?: string; naver?: string; google?: string }>;
}) {
  const params = await searchParams;
  const user = await getCurrentUser();
  if (!user) redirect('/login?next=/settings');

  /**
   * 넷 중 **먼저 발견한 하나**만 안내한다. 한 번의 왕복에서 둘이 함께 돌아오는 경우는
   * 없다 — 콜백이 하나씩 붙인다. 그래도 순서를 고정해 두면 쿼리가 손으로 조작돼도
   * 안내가 둘 뜨는 일이 없다.
   */
  const ORDER: SocialProvider[] = ['kakao', 'apple', 'naver', 'google'];
  const hit = ORDER.find((provider) => params[provider]);
  const linkResult = hit ? { provider: hit, kind: params[hit] as string } : undefined;

  /**
   * iOS 앱에서는 알림을 **APNs 로** 받는다 (`components/native-push.tsx`, 0021).
   * WKWebView 에서 웹 푸시는 아무 일도 하지 않으므로 웹 토글 대신 앱 토글을 둔다.
   * "홈 화면에 추가" 는 앱에서 의미가 없어 숨긴다. 받을 알림 종류는 웹과 같은 설정을 쓴다.
   */
  const iosApp = isIOSAppUA((await headers()).get('user-agent'));

  const trips = await listMyTrips(user.id);
  const active = trips.filter((t) => !t.archivedAt);

  /**
   * 계정 카드가 **실제로 연결된 수단**을 적는다. 전에는 `카카오 계정` 이 박혀 있었는데,
   * 애플·네이버·구글·이메일이 생긴 뒤로는 대부분의 계정에 틀린 설명이었다.
   *
   * 아래 `로그인 수단` 섹션은 같은 값을 `/api/me/password` 로 **다시** 가져온다. 거기는
   * 연결·해제가 그 자리에서 일어나는 화면이라 클라이언트 상태가 필요하고, 여기는 첫
   * 렌더에 바로 맞는 글자가 떠야 한다 — 서버에서 한 번 더 읽는 비용이 "카카오 계정" 이
   * 잠깐 보였다 바뀌는 것보다 싸다.
   */
  const methods = await loginMethods(user.id);
  const connectedSocials = (['kakao', 'apple', 'naver', 'google'] as const).filter(
    (p) => methods[p],
  );
  /** 이름·사진의 출처. 소셜이 여럿이면 먼저 연결된 쪽을 특정할 수 없으므로 적지 않는다 */
  const socialName = connectedSocials.length === 1 ? SOCIAL_LABEL[connectedSocials[0]!] : null;

  return (
    <>
      <TopBar loggedIn />
      <main className="mx-auto max-w-md px-5 pt-6 pb-16">
        <header className="pb-6">
          <Link href="/" className="text-meta text-(--color-ink-soft)">
            ← 내 여행
          </Link>
          <h1 className="pt-1 text-heading font-bold tracking-tight">설정</h1>
        </header>

        <section className="pb-6">
          <SectionTitle>계정</SectionTitle>
          <Card>
            {/* 이름을 누르면 이메일까지 펼쳐진다. 5탭 개발자 모드는 사진 쪽 (`account-card.tsx`) */}
            <AccountCard
              nickname={user.nickname}
              avatarUrl={user.avatarUrl}
              email={user.email}
              emailVerified={user.emailVerified}
              providers={connectedSocials}
              hasPassword={methods.password}
              tripCount={active.length}
            />
            <p className="pt-3 text-caption leading-relaxed text-(--color-ink-soft)">
              {socialName
                ? `이름과 프로필 사진은 ${socialName}에서 가져옵니다. `
                : ''}
              여행 안에서 쓰는 표시명은 여행별로 따로 정할 수 있습니다(여행 → 설정 → 멤버).
            </p>
          </Card>
        </section>

        {/*
          로그인 수단 — **계정 바로 아래**에 둔다. 비밀번호를 잊었을 때 복구 경로가
          카카오 연결뿐이라(재설정 메일이 없다 — `0014` 에서도 그대로다), 그 사실을
          찾아 들어가야 알게 되면 늦는다. 이메일 확인 상태도 여기서 보여준다.
        */}
        <section className="pb-6">
          <SectionTitle>로그인 수단</SectionTitle>
          <LoginMethods
            available={configuredProviders()}
            {...(linkResult ? { linkResult } : {})}
          />
        </section>

        <section className="pb-6">
          <SectionTitle>화면</SectionTitle>
          <Card className="space-y-2">
            <ThemeChoicePicker />
            <p className="text-caption text-(--color-ink-soft)">
              “시스템”은 기기의 다크 모드 설정을 따라갑니다.
            </p>
          </Card>
        </section>

        <section className="pb-6">
          <SectionTitle>송금받을 계좌</SectionTitle>
          <Card>
            <PayoutAccount />
          </Card>
        </section>

        <section className="pb-6">
          <SectionTitle>알림</SectionTitle>
          <Card>{iosApp ? <NativePushToggle /> : <PushToggle />}</Card>
        </section>

        <section className="pb-6">
          <SectionTitle>받을 알림 종류</SectionTitle>
          <Card>
            <NotifyPrefs />
          </Card>
        </section>

        {!iosApp && (
        <>
        <section className="pb-6">
          <SectionTitle>앱으로 쓰기</SectionTitle>
          <Card className="space-y-2">
            <InstallButton />
            <p className="text-caption leading-relaxed text-(--color-ink-soft)">
              홈 화면에 추가하면 주소창 없이 앱처럼 열리고, 오프라인에서도 마지막 화면을 볼 수
              있습니다. iPhone 은 알림을 받으려면 반드시 추가해야 합니다.
            </p>
          </Card>
        </section>
        </>
        )}

        {/* 스토어 배포 요건이기도 하지만, 남의 계좌번호를 다루는 앱이라 어차피 있어야 한다 */}
        <section className="pb-6">
          <SectionTitle>개인정보 · 지원</SectionTitle>
          <Link
            href="/privacy"
            className="flex items-center gap-3 rounded-(--radius-card) border border-(--color-line) bg-(--color-card) px-4 py-3.5"
          >
            <Icon name="lock" size={20} className="text-(--color-ink-soft)" />
            <span className="min-w-0 flex-1">
              <span className="block text-body font-medium">개인정보처리방침</span>
              <span className="block text-caption leading-relaxed text-(--color-ink-soft)">
                무엇을 저장하고 누구에게 보이는지 · 삭제 요청
              </span>
            </span>
            <span aria-hidden className="shrink-0 text-body text-(--color-ink-soft)">
              ›
            </span>
          </Link>
          <Link
            href="/support"
            className="mt-2 flex items-center gap-3 rounded-(--radius-card) border border-(--color-line) bg-(--color-card) px-4 py-3.5"
          >
            <Icon name="mail" size={20} className="text-(--color-ink-soft)" />
            <span className="min-w-0 flex-1">
              <span className="block text-body font-medium">고객 지원</span>
              <span className="block text-caption leading-relaxed text-(--color-ink-soft)">
                문의 이메일 · 자주 묻는 질문
              </span>
            </span>
            <span aria-hidden className="shrink-0 text-body text-(--color-ink-soft)">
              ›
            </span>
          </Link>
        </section>

        <section className="pb-6">
          <SectionTitle>로그아웃</SectionTitle>
          <Card className="space-y-3">
            <form action="/api/auth/logout" method="post">
              <Button type="submit" block>
                이 기기에서 로그아웃
              </Button>
            </form>

            <div>
              <form action="/api/auth/logout-all" method="post">
                <Button type="submit" variant="danger-outline" block>
                  모든 기기에서 로그아웃
                </Button>
              </form>
              <p className="pt-1 text-caption leading-relaxed text-(--color-ink-soft)">
                기기를 잃어버렸을 때 쓰세요. 다른 기기의 로그인이 모두 끊기고 알림 등록도
                해제됩니다. 여행 기록은 그대로 남습니다.
              </p>
            </div>
          </Card>
        </section>

        {/* 계정 삭제는 로그아웃과 분명히 떨어뜨려 둔다 — 되돌릴 수 없는 동작이다 */}
        <section className="pb-6">
          <SectionTitle>계정 삭제</SectionTitle>
          <Card className="border-(--color-minus)/30">
            <DeleteAccount nickname={user.nickname} />
          </Card>
          <p className="px-1 pt-2 text-caption leading-relaxed text-(--color-ink-soft)">
            앱을 지운 뒤에도{' '}
            <Link href="/privacy" className="underline">
              개인정보처리방침
            </Link>{' '}
            의 연락처로 삭제를 요청할 수 있습니다.
          </p>
        </section>
      </main>
    </>
  );
}
