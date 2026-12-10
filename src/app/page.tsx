import Link from 'next/link';
import { headers } from 'next/headers';
import { SignInScreen } from '@/components/sign-in-screen';
import { InstallButton } from '@/components/install';
import { TopBar } from '@/components/top-bar';
import { Empty, Money } from '@/components/ui';
import { VerifyEmailNotice } from '@/components/verify-email-notice';
import { ddayLabel, periodLabel } from '@/lib/dates';
import { isIOSAppUA } from '@/lib/native-app';
import { getCurrentUser } from '@/server/auth';
import { listMyTrips } from '@/server/repo/trips';
import { NewTripButton } from './new-trip';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const user = await getCurrentUser();
  if (!user) return <Landing inIOSApp={isIOSAppUA((await headers()).get('user-agent'))} />;

  const all = await listMyTrips(user.id);
  const active = all.filter((t) => !t.archivedAt);
  const archived = all.filter((t) => t.archivedAt);
  // 여행과 모임는 목록에서도 섞지 않는다 — 성격이 다르고 개수도 모임가 훨씬 빨리 늘어난다
  const trips = active.filter((t) => t.kind !== 'drink');
  const drinks = active.filter((t) => t.kind === 'drink');
  const owed = active.reduce((sum, t) => sum + Math.min(0, t.myNet), 0);

  return (
    <>
      <TopBar loggedIn />
      <main className="mx-auto max-w-md px-5 pt-6 pb-16">
      <header className="pb-6">
        <p className="text-meta text-(--color-ink-soft)">{user.nickname}님</p>
        <h1 className="text-heading font-bold tracking-tight">내 여행 · 모임</h1>
      </header>

      {/*
        미확인 이메일 안내. **이메일 로그인을 쓰는 사람에게만** 띄운다 — 카카오만
        쓰는 계정에는 확인할 주소가 없다. 서버에서 판단해 필요한 사람에게만
        컴포넌트를 심는다(그래야 나머지 방문에 상태 조회 요청이 붙지 않는다).
      */}
      {user.email && !user.emailVerified && <VerifyEmailNotice />}

      {owed < 0 && (
        <p className="mb-5 rounded-(--radius-control) bg-(--color-brand-soft) px-4 py-3 text-body">
          아직 보낼 돈이 <Money minor={-owed} currency="KRW" className="font-semibold" />원 있습니다
        </p>
      )}

      {active.length === 0 && (
        <Empty icon="luggage">
          첫 여행이나 모임을 만들어 보세요.
          <br />
          만들고 나면 초대 링크로 친구를 부를 수 있습니다.
        </Empty>
      )}

      {trips.length > 0 && (
        <ul className="space-y-3 pb-4">
          {trips.map((trip) => (
            <li key={trip.id}>
              <TripCard trip={trip} />
            </li>
          ))}
        </ul>
      )}

      {/*
        모임은 여행과 별개다 — **목록은 따로** 둔다 (성격이 다르고 개수도 모임이 훨씬
        빨리 늘어난다). 만드는 버튼은 하나로 모았다: 전에는 각 목록 끝에 버튼이 하나씩
        있어서 "모임을 만들려면 아래까지 내려가야 한다" 는 걸 알아야 했다.
      */}
      {drinks.length > 0 && (
        <section className="pt-8">
          <h2 className="px-1 pb-2 text-meta font-semibold text-(--color-ink-soft)">
            모임 {drinks.length}건
          </h2>
          <ul className="space-y-3 pb-4">
            {drinks.map((trip) => (
              <li key={trip.id}>
                <TripCard trip={trip} />
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="pt-4">
        <NewTripButton
          defaultName={user.nickname}
          /**
           * 이메일 확인 전에는 **누를 수 없는 상태로 보여준다.** 서버도 403 으로
           * 막지만(`assertEmailVerified`), 폼을 다 채운 뒤 거부되면 입력을 날린다.
           */
          locked={Boolean(user.email) && !user.emailVerified}
        />
      </div>

      <div className="pt-4">
        <InstallButton variant="banner" />
      </div>

      {archived.length > 0 && (
        <section className="pt-8">
          <h2 className="px-1 pb-2 text-meta font-semibold text-(--color-ink-soft)">
            지난 여행 · 모임
          </h2>
          <ul className="space-y-3 opacity-70">
            {archived.map((trip) => (
              <li key={trip.id}>
                <TripCard trip={trip} />
              </li>
            ))}
          </ul>
        </section>
      )}
      </main>
    </>
  );
}

function TripCard({ trip }: { trip: Awaited<ReturnType<typeof listMyTrips>>[number] }) {
  const period = periodLabel(trip.startDate, trip.endDate);
  const dday = ddayLabel(trip.startDate, trip.endDate);

  return (
    <Link
      href={`/t/${trip.id}`}
      className="flex items-center gap-3.5 rounded-(--radius-card) border border-(--color-line) bg-(--color-card) p-4"
    >
      <span className="text-2xl">{trip.coverEmoji}</span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <p className="truncate font-semibold">{trip.name}</p>
          {dday && (
            <span className="shrink-0 rounded-(--radius-chip) bg-(--color-brand-soft) px-1.5 py-0.5 text-caption font-medium text-(--color-brand-ink)">
              {dday}
            </span>
          )}
        </div>
        <p className="truncate text-meta text-(--color-ink-soft)">
          {[period, `${trip.memberCount}명`].filter(Boolean).join(' · ')}
        </p>
      </div>
      {trip.myNet !== 0 && (
        <div className="shrink-0 text-right">
          <Money minor={trip.myNet} currency={trip.baseCurrency} signed size="list" />
          <p className="text-caption text-(--color-ink-soft)">
            {trip.myNet > 0 ? '받을 돈' : '보낼 돈'}
          </p>
        </div>
      )}
    </Link>
  );
}

/**
 * 로그인 전 첫 화면 — 내용은 전부 `components/sign-in-screen.tsx` 에 있다.
 *
 * `/login` 과 **같은 한 장**을 쓴다. 초대 링크나 보호된 주소로 들어온 사람은 `/login` 을
 * 먼저 보게 되는데, 그 사람에게는 **그쪽이 첫 화면**이다 — 두 곳이 다르게 생길 이유가 없다.
 *
 * 전에는 여기에 정산 예시 카드(`4명이 쓴 지출 12건 → 송금 3건`)가 있었다. 제품이 내놓는
 * 답을 보여준다는 뜻이었지만, 로그인하려고 온 사람에게는 **버튼까지 가는 길을 막는 것**
 * 이었다 (사용자 지적). 그 설명이 다시 필요해지면 로그인 화면이 아니라 소개 페이지에 둔다.
 */
function Landing({ inIOSApp }: { inIOSApp: boolean }) {
  return <SignInScreen inIOSApp={inIOSApp} />;
}
