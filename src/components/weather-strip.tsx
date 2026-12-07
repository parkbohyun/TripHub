import { Icon, type IconName } from '@/components/icons';
import { dayLabel, todayInSeoul } from '@/lib/dates';
import type { WeatherResult } from '@/server/weather';

/**
 * 여행 기간 날씨 — 날짜별 카드 한 줄.
 *
 * 서버 컴포넌트다. 날씨는 30분 캐시되는 정적인 값이고, 클라이언트에서 따로 불러오면
 * 화면이 두 번 그려지며 깜빡인다.
 *
 * **비가 오는 날을 눈에 띄게** 한다 — 여행 준비에서 실제로 행동이 바뀌는 정보는
 * 기온보다 강수 여부다(우산·실내 일정 교체).
 */
export function WeatherStrip({ weather }: { weather: WeatherResult }) {
  if (weather.days.length === 0) {
    if (!weather.reason && weather.warnings.length === 0) return null;
    return (
      <div>
        <WeatherWarnings warnings={weather.warnings} />
        {weather.reason && (
          <p className="px-1 text-caption leading-relaxed text-(--color-ink-soft)">
            {weather.reason}
          </p>
        )}
      </div>
    );
  }

  const today = todayInSeoul();
  const kmaDays = weather.days.filter((d) => d.source === 'kma').length;

  return (
    <div>
      <WeatherWarnings warnings={weather.warnings} />
      <div className="-mx-5 flex gap-2 overflow-x-auto scrollbar-none px-5 pb-1">
        {weather.days.map((day) => {
          const rainy = day.rainChance >= 60 || day.rainMm >= 1;
          const isToday = day.date === today;
          return (
            <div
              key={day.date}
              className={`flex w-[76px] shrink-0 flex-col items-center gap-0.5 rounded-(--radius-card) border py-2.5 ${
                isToday
                  ? 'border-(--color-brand) bg-(--color-brand-soft)'
                  : 'border-(--color-line) bg-(--color-card)'
              }`}
            >
              <span className="text-caption text-(--color-ink-soft)">
                {isToday ? '오늘' : dayLabel(day.date).replace(/^\d+\//, '')}
              </span>
              <span className="text-xl leading-none" aria-hidden>
                {day.icon}
              </span>
              <span className="text-caption leading-tight">{day.label}</span>
              <span className="tnum text-caption font-semibold">
                {day.tempMin}~{day.tempMax}°
              </span>
              {/* 강수 확률은 높을 때만 색으로 강조한다 — 늘 강조하면 신호가 죽는다 */}
              <span
                className={`tnum text-caption ${
                  rainy ? 'font-semibold text-(--color-brand-ink)' : 'text-(--color-ink-soft)'
                }`}
              >
                <Icon name="droplet" size={12} className="inline" /> {day.rainChance}%
              </span>
            </div>
          );
        })}
      </div>

      {weather.placeName && (
        <p className="px-1 pt-1.5 text-caption leading-relaxed text-(--color-ink-soft)">
          {weather.placeName} 기준 ·{' '}
          {/* 숫자의 출처를 밝힌다 — 기상청 값과 다르면 "왜 다른지" 로 바로 이어져야 한다 */}
          {kmaDays > 0 ? `${kmaDays}일은 기상청 단기예보, 나머지는 예보 모델` : '예보 모델'} ·
          예보는 수시로 바뀝니다
          <br />
          {/*
            **표기 의무.** Open-Meteo 무료 API 는 CC-BY 4.0 이고,
            "데이터가 표시되는 곳 옆에 출처와 라이선스 링크" 를 요구한다.
            지금까지 이 표기가 없어 라이선스를 위반하고 있었다.
            기상청 데이터도 공공누리 기준으로 출처를 밝힌다.
          */}
          예보 데이터{' '}
          <a
            href="https://open-meteo.com/"
            target="_blank"
            rel="noreferrer noopener"
            className="underline"
          >
            Open-Meteo
          </a>{' '}
          (
          <a
            href="https://creativecommons.org/licenses/by/4.0/"
            target="_blank"
            rel="noreferrer noopener"
            className="underline"
          >
            CC BY 4.0
          </a>
          ){kmaDays > 0 ? ' · 기상청' : ''}
        </p>
      )}
    </div>
  );
}

/**
 * 기상특보. 예보와 달리 **지금 벌어지는 일**이라 맨 위에 두고 색으로 세운다.
 * 태풍·호우 특보는 여행 자체를 미룰지 판단하는 정보다.
 */
function WeatherWarnings({ warnings }: { warnings: WeatherResult['warnings'] }) {
  if (warnings.length === 0) return null;

  return (
    <div className="mb-2 rounded-(--radius-card) border border-(--color-minus) bg-(--color-card) p-3">
      {warnings.map((w) => (
        <div key={w.title} className="flex items-start gap-2 py-0.5">
          <Icon name="alert" size={16} className="mt-0.5 text-(--color-minus)" />
          <div className="min-w-0">
            <p className="text-meta font-semibold text-(--color-minus)">
              {w.title} <span className="font-normal text-(--color-ink-soft)">· {w.region}</span>
            </p>
            {w.detail && (
              <p className="pt-0.5 text-caption leading-relaxed text-(--color-ink-soft)">
                {w.detail}
              </p>
            )}
          </div>
        </div>
      ))}
      <p className="pt-1 text-caption text-(--color-ink-soft)">기상청 특보 · 현재 발효 중</p>
    </div>
  );
}

/** 일정 화면의 날짜 탭 아래에 붙이는 한 줄 요약 */
export function WeatherLine({
  weather,
  date,
}: {
  weather: WeatherResult;
  date: string | null;
}) {
  if (!date) return null;
  const day = weather.days.find((d) => d.date === date);
  if (!day) return null;

  const rainy = day.rainChance >= 60 || day.rainMm >= 1;

  return (
    <p className="px-1 pb-3 text-caption text-(--color-ink-soft)">
      <span aria-hidden>{day.icon}</span> {day.label} · {day.tempMin}~{day.tempMax}°
      <span className={rainy ? 'pl-1.5 font-semibold text-(--color-brand-ink)' : 'pl-1.5'}>
        강수 {day.rainChance}%
        {rainy ? ' — 우산 챙기세요' : ''}
      </span>
      {/*
        여기도 예보 데이터가 보이는 자리다 — CC-BY 4.0 은 표시되는 위치마다 출처를 요구한다.
        한 줄짜리 표시라 문구는 최소로 하고, 전체 라이선스 안내는 `/privacy` 로 잇는다.
      */}
      <a
        href="https://open-meteo.com/"
        target="_blank"
        rel="noreferrer noopener"
        className="pl-1.5 underline"
      >
        {day.source === 'kma' ? '기상청·Open-Meteo' : 'Open-Meteo'}
      </a>
    </p>
  );
}
