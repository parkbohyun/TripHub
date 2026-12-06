import { Icon } from '@/components/icons';
import Link from 'next/link';
import { InstallButton } from '@/components/install';
import { TopBar } from '@/components/top-bar';
import { Empty, FOCUS_RING, Money } from '@/components/ui';
import { VerifyEmailNotice } from '@/components/verify-email-notice';
import { ddayLabel, periodLabel } from '@/lib/dates';
import { getCurrentUser } from '@/server/auth';
import { listMyTrips } from '@/server/repo/trips';
import { NewTripButton } from './new-trip';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const user = await getCurrentUser();
  if (!user) return <Landing />;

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

function Landing() {
  return (
    <>
      <TopBar loggedIn={false} />
      <main className="mx-auto flex max-w-md flex-col justify-center gap-8 px-6 py-16">
      <div className="space-y-3">
        <Icon name="luggage" size={36} className="text-(--color-ink-soft) opacity-60" />
        <h1 className="text-heading font-bold tracking-tight">TripHub</h1>
        <p className="text-body leading-relaxed text-(--color-ink-soft)">
          같이 일정을 짜고, 지출은 자동으로 N분의 1.
          <br />
          여행 끝나고 누가 누구에게 얼마 보낼지까지 정리해 드립니다.
        </p>
      </div>

      {/*
        **들어오는 길을 둘 다 보여준다.**

        전에는 `카카오로 시작하기` 하나뿐이었다. 그 버튼은 `/login` 으로 가고 거기에
        이메일 경로가 있지만, **버튼 이름이 "카카오로" 라서 카카오가 없는 사람은 누르지
        않는다.** 가입 기능을 만들어 두고 첫 화면에서 막아 둔 셈이었다 (사용자 지적).

        카카오를 위에 두는 것은 유지한다 — 한 번 눌러 끝나는 쪽이 기본이어야 한다.
      */}
      <div className="space-y-2.5">
        <Link
          href="/login"
          className="block rounded-(--radius-card) bg-[#FEE500] px-5 py-4 text-center text-body font-semibold text-[#191600]"
        >
          카카오로 시작하기
        </Link>
        <Link
          href="/signup"
          className={`block rounded-(--radius-card) border border-(--color-line) bg-(--color-card) px-5 py-4 text-center text-body font-semibold shadow-(--shadow-card) ${FOCUS_RING}`}
        >
          이메일로 가입
        </Link>
        <p className="pt-1 text-center text-meta text-(--color-ink-soft)">
          이미 계정이 있나요?{' '}
          <Link href="/login" className="text-(--color-brand-ink) underline">
            로그인
          </Link>
        </p>
      </div>

      <p className="text-meta text-(--color-ink-soft)">
        초대 링크를 받으셨다면 링크를 그대로 열어 주세요.
      </p>

      {/* 로그인 전에도 읽을 수 있어야 한다 — 스토어 요건이고, 가입 전에 판단할 정보다 */}
      <p className="text-caption text-(--color-ink-soft)">
        <Link href="/privacy" className="underline">
          개인정보처리방침
        </Link>
      </p>
      </main>
    </>
  );
}
