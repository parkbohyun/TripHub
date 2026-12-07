import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Icon, type IconName } from '@/components/icons';
import { Avatar, Card, Empty, KIND_ICON, Money, SectionTitle } from '@/components/ui';
import { enabledTabs, type OptionalTab } from '@/lib/trip-tabs';
import { ddayLabel, dayLabel, periodLabel, todayInSeoul } from '@/lib/dates';
import { requireMemberPage } from '@/server/auth';
import { listItems } from '@/server/repo/itinerary';
import { getSettlement } from '@/server/repo/settle';
import { getTrip } from '@/server/repo/trips';
import { tripWeather } from '@/server/weather';
import { WeatherStrip } from '@/components/weather-strip';
import { ShareButton } from './share-button';

export const dynamic = 'force-dynamic';

export default async function TripHome({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requireMemberPage(id, { next: `/t/${id}` });

  /**
   * 모임에는 여행 홈이 필요한 게 없다 — 목적지 날씨도, 일정도, 준비물도 없다.
   * 차수 화면이 곧 홈이다. 여기서 리다이렉트하면 탭바(`DRINK_TABS`)와 목록 카드 링크가
   * 모두 같은 곳으로 모인다.
   */
  const kind = (await getTrip(ctx)).kind;
  if (kind === 'drink') redirect(`/t/${id}/drink`);

  const [trip, items, settlement, weather] = await Promise.all([
    getTrip(ctx),
    listItems(ctx),
    getSettlement(ctx),
    tripWeather(ctx),
  ]);

  const today = todayInSeoul();
  const dday = ddayLabel(trip.startDate, trip.endDate);
  const nameOf = new Map(trip.members.map((m) => [m.userId, m.displayName]));
  /** 총무가 켜둔 계획 탭 — 탭바와 "더보기" 격자가 같은 설정을 봐야 한다 */
  const onTabs = enabledTabs(trip.enabledTabs);
  const me = settlement.members.find((m) => m.userId === ctx.userId);
  const todayItems = items.filter((i) => i.dayDate === today);
  const nextItems = items.filter((i) => i.dayDate && i.dayDate > today).slice(0, 3);

  /** 하단 탭바에 없는 화면들. `tab: null` 은 끌 수 없다는 뜻이다. */
  const moreLinks: { href: string; icon: IconName; label: string; tab: string | null }[] = [
    { href: `/t/${id}/pack`, icon: 'backpack', label: '준비물', tab: 'pack' },
    { href: `/t/${id}/booking`, icon: 'bed', label: '예약·링크', tab: 'booking' },
    { href: `/t/${id}/drink`, icon: 'utensils', label: '모임', tab: null },
  ];

  return (
    <>
      <header className="pb-6">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-3xl">{trip.coverEmoji}</p>
            <h1 className="pt-1 text-heading font-bold tracking-tight">{trip.name}</h1>
            <p className="text-meta text-(--color-ink-soft)">
              {[trip.destination, periodLabel(trip.startDate, trip.endDate)]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
          {dday && (
            <span className="mt-1 shrink-0 rounded-(--radius-chip) bg-(--color-brand-soft) px-2.5 py-1 text-meta font-semibold text-(--color-brand-ink)">
              {dday}
            </span>
          )}
        </div>
      </header>

      {/* 날씨 — 여행 준비에서 실제로 행동이 바뀌는 정보(우산·실내 일정)라 위쪽에 둔다 */}
      <section className="pb-6">
        <SectionTitle>여행지 날씨</SectionTitle>
        <WeatherStrip weather={weather} />
      </section>

      {/* 내 정산 현황 — 이 앱에서 가장 자주 확인하는 숫자다 */}
      <section className="pb-6">
        <SectionTitle
          action={
            <Link href={`/t/${id}/settle`} className="text-caption text-(--color-brand-ink)">
              정산 보기
            </Link>
          }
        >
          내 정산 현황
        </SectionTitle>
        <Card>
          {settlement.total === 0 ? (
            <p className="py-2 text-center text-body text-(--color-ink-soft)">
              아직 지출이 없습니다
            </p>
          ) : (
            <>
              {/* 이 화면이 내놓는 결론 — `hero` 는 화면당 하나뿐이다 */}
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-body text-(--color-ink-soft)">
                  {me && me.net > 0 ? '받을 돈' : me && me.net < 0 ? '보낼 돈' : '정산 완료'}
                </span>
                <Money minor={me?.net ?? 0} currency={trip.baseCurrency} signed size="hero" />
              </div>
              <dl className="mt-3 grid grid-cols-3 gap-2 border-t border-(--color-line) pt-3 text-center">
                <Stat label="총 지출" value={settlement.total} currency={trip.baseCurrency} />
                <Stat label="1인 평균" value={settlement.average} currency={trip.baseCurrency} />
                <Stat label="내가 낸 돈" value={me?.paid ?? 0} currency={trip.baseCurrency} />
              </dl>
            </>
          )}
        </Card>
      </section>

      {/*
        오늘 일정 — **일정 탭을 끄면 이 섹션도 숨긴다.** 탭만 없애고 여기에 남겨두면
        "전체 일정" 링크가 없는 화면으로 보낸다.
      */}
      {onTabs.has('plan') && (
      <section className="pb-6">
        <SectionTitle
          action={
            <Link href={`/t/${id}/plan`} className="text-caption text-(--color-brand-ink)">
              전체 일정
            </Link>
          }
        >
          {todayItems.length > 0 ? `오늘 · ${dayLabel(today)}` : '다가오는 일정'}
        </SectionTitle>
        <Card className="divide-y divide-(--color-line) p-0">
          {(todayItems.length > 0 ? todayItems : nextItems).length === 0 ? (
            <Empty icon="calendar">아직 일정이 없습니다</Empty>
          ) : (
            (todayItems.length > 0 ? todayItems : nextItems).map((item) => (
              <div key={item.id} className="flex items-center gap-3 px-4 py-3">
                <Icon name={KIND_ICON[item.kind] ?? 'dot'} size={20} className="text-(--color-ink-soft)" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-body">{item.title}</p>
                  <p className="text-caption text-(--color-ink-soft)">
                    {[
                      todayItems.length === 0 && item.dayDate ? dayLabel(item.dayDate) : null,
                      item.startTime?.slice(0, 5),
                      item.placeName,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
              </div>
            ))
          )}
        </Card>
      </section>
      )}

      {/* 멤버 */}
      <section className="pb-6">
        <SectionTitle
          action={
            <Link href={`/t/${id}/members`} className="text-caption text-(--color-brand-ink)">
              관리
            </Link>
          }
        >
          멤버 {trip.members.filter((m) => !m.leftAt).length}명
        </SectionTitle>
        <Card>
          <ul className="flex flex-wrap gap-2">
            {trip.members
              .filter((m) => !m.leftAt)
              .map((m) => (
                <li
                  key={m.userId}
                  className="flex items-center gap-1.5 rounded-full bg-(--color-muted) py-1 pr-3 pl-1 text-meta"
                >
                  <Avatar src={m.avatarUrl} name={m.displayName} userId={m.userId} size={22} />
                  {m.displayName}
                  {m.role === 'owner' && (
                    <span className="text-caption text-(--color-ink-soft)">총무</span>
                  )}
                </li>
              ))}
          </ul>
        </Card>
      </section>

      {/* 하단 탭바에 없는 화면들 — 여기서 들어간다 */}
      <section className="pb-6">
        <SectionTitle>더보기</SectionTitle>
        {/*
          **탭바와 같은 설정을 본다.** 전에 모임 탭 구성을 `tab-bar.tsx` 안에만 두었더니
          이 격자가 그걸 모르고 없는 화면으로 보내는 링크를 그렸다. 끈 탭은 여기서도 빠진다.
          모임(차수)은 끌 수 없다 — 여행 안에서 회식을 적는 경로다.
        */}
        <div className="grid grid-cols-3 gap-2">
          {moreLinks
            .filter((entry) => entry.tab === null || onTabs.has(entry.tab as OptionalTab))
            .map((entry) => (
            <Link
              key={entry.href}
              href={entry.href}
              className="flex flex-col items-center gap-1 rounded-(--radius-card) border border-(--color-line) bg-(--color-card) py-3.5"
            >
              <Icon name={entry.icon} size={22} className="text-(--color-ink-soft)" />
              <span className="text-caption font-medium">{entry.label}</span>
            </Link>
          ))}
        </div>
      </section>

      <div className="flex gap-2">
        <ShareButton tripId={id} kind="all" label="전체 요약" />
        <ShareButton tripId={id} kind="settle" label="정산 요약" />
      </div>

      {settlement.snapshot.length > 0 && (
        <p className="pt-4 text-center text-caption text-(--color-ink-soft)">
          진행 중인 정산 {settlement.snapshot.filter((s) => s.status !== 'confirmed').length}건
          {settlement.addedAfterFinalize > 0 &&
            ` · 확정 이후 추가된 지출 ${settlement.addedAfterFinalize}건`}
        </p>
      )}

      <p className="pt-6 text-center text-caption text-(--color-ink-soft)">
        {nameOf.get(ctx.userId)} 님으로 참여 중
      </p>
    </>
  );
}

function Stat({
  label,
  value,
  currency,
}: {
  label: string;
  value: number;
  currency: string;
}) {
  return (
    <div>
      <dt className="text-caption text-(--color-ink-soft)">{label}</dt>
      <dd className="text-body font-semibold">
        <Money minor={value} currency={currency} />
      </dd>
    </div>
  );
}
