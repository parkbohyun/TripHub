import Link from 'next/link';
import { Icon, type IconName } from './icons';
import { InstallButton } from './install';
import { TopBar } from './top-bar';
import { ButtonLink, Money } from './ui';

/**
 * 공개 소개 페이지 — 로그인하지 않은 사람이 `/` 에서 보는 화면.
 *
 * ## 왜 생겼나 — 구글 OAuth 브랜드 심사 반려
 *
 * `/` 가 **로그인 화면 그 자체**였다. 구글은 네 가지를 지적했고, 그중 셋이 이 한 가지에서
 * 나왔다:
 *
 * | 지적 | 실제 상태 |
 * |---|---|
 * | 로그인 페이지가 홈페이지보다 먼저 나온다 | `/` 가 곧 로그인 화면이었다 |
 * | 홈페이지에 앱 목적 설명이 없다 | 소셜 버튼과 이메일 폼뿐이었다 |
 * | 동의 화면의 앱 이름(`TripHub`)이 홈페이지와 다르다 | **본문에 `TripHub` 글자가 0회였다** — 제목 태그에만 있고, 보이는 글자는 `트립허브`, 로고는 `aria-hidden` SVG였다 |
 *
 * 마지막 항목이 특히 함정이었다. 사람 눈에는 브랜드가 분명해 보이는데, 심사자가 보는
 * 본문 텍스트에는 그 이름이 **한 번도** 없었다. 그래서 이 화면의 `h1` 은 로마자 `TripHub`
 * 으로 시작한다 — 구글 클라우드 콘솔의 앱 이름과 **글자 단위로 같아야** 한다. 콘솔 쪽
 * 이름을 바꾸려면 여기도 같이 바꾼다.
 *
 * ## 로그인 화면은 여기 없다
 *
 * 로그인은 `/login` 에 그대로 두고(스크롤 없는 한 화면 — 사용자 요청), 여기서는 버튼으로
 * 보낸다. 소개와 로그인을 한 장에 합치면 둘 중 하나가 반드시 진다: 소개를 위에 놓으면
 * 로그인이 스크롤 아래로 가고, 로그인을 위에 놓으면 구글이 지적한 상태로 되돌아간다.
 *
 * 앱(iOS 래퍼 · TWA)도 `/` 로 들어오므로 **로그아웃 상태의 앱 사용자는 이 화면을 먼저
 * 본다.** `start_url` 을 `/login` 으로 바꿔 한 탭을 아끼는 방법이 있지만 하지 않았다 —
 * 이미 설치된 기기의 매니페스트가 갱신되는 시점을 통제할 수 없고, 로그인한 사람(앱 실행의
 * 대부분)은 어차피 `/` 에서 바로 여행 목록을 받는다. 로그아웃 상태는 계정 수명에 한두 번뿐이다.
 *
 * ## 적힌 기능은 전부 있는 기능이다
 *
 * 소개 문구는 과장하기 쉬운 자리다. 여기 적힌 것은 모두 `privacy/page.tsx` 의 수집 항목
 * 표에 대응하는 실제 기능이고, 그 표는 코드에서 확인한 사실만 담기로 되어 있다. 없는
 * 기능(영수증 사진, 위치 추적)은 쓰지 않는다 — 심사자가 확인하는 문서와 어긋나면 그
 * 자체가 반려 사유가 된다.
 */
export function LandingScreen() {
  return (
    <>
      <TopBar loggedIn={false} />
      <main className="mx-auto max-w-md px-6 pt-10 pb-16">
        <Hero />
        <Features />
        <SettlementProof />
        <Platforms />
        <PrivacyStance />
        <Footer />
      </main>
    </>
  );
}

function Hero() {
  return (
    <section>
      {/*
        `TripHub` 가 **본문 첫 글자**다. 구글 동의 화면의 앱 이름과 같은지를 심사자가
        여기서 확인한다. 한글 표기(트립허브)는 바로 아래 문단에 한 번 붙여 둔다 —
        둘 다 쓰이는 이름이고, 어느 쪽으로 검색해도 같은 서비스임이 보여야 한다.
      */}
      <h1 className="tracking-tight">
        <span className="block text-display font-bold">TripHub</span>
        <span className="block pt-1 text-heading font-bold text-(--color-brand-ink)">
          같이 계획하고, 깔끔하게 정산
        </span>
      </h1>

      <p className="pt-4 text-body leading-relaxed text-(--color-ink-soft)">
        TripHub(트립허브)은 친구·가족과 <strong className="text-(--color-ink)">여행 일정을
        함께 짜고</strong>, 각자 쓴 돈을 모아{' '}
        <strong className="text-(--color-ink)">누가 누구에게 얼마를 보내면 되는지까지</strong>{' '}
        계산해 주는 서비스입니다. 여행뿐 아니라 술자리·동호회 같은 모임의 회비와 모임통장도
        같은 방식으로 관리합니다.
      </p>

      <div className="flex flex-col gap-2.5 pt-6">
        <ButtonLink href="/login" variant="primary" size="lg" block>
          로그인하고 시작하기
        </ButtonLink>
        {/*
          가입 링크를 따로 둔다. `/login` 안에도 있지만, 처음 온 사람에게 "로그인" 한
          단어만 보이면 **계정이 있어야 하는 서비스**로 읽힌다.
        */}
        <ButtonLink href="/signup" variant="secondary" size="lg" block>
          이메일로 새 계정 만들기
        </ButtonLink>
      </div>
    </section>
  );
}

const FEATURES: { icon: IconName; title: string; body: string }[] = [
  {
    icon: 'calendar',
    title: '일정을 같이 짠다',
    body: '날짜별로 일정을 쌓고, 장소를 검색해 지도에 찍습니다. 자동차 길찾기와 여행지 날씨 예보를 함께 봅니다.',
  },
  {
    icon: 'receipt',
    title: '지출을 그때그때 넣는다',
    body: '누가 냈는지와 분담 방식을 함께 적습니다. 통화가 섞여도 되고, 신호가 없는 곳에서 넣은 입력은 연결되면 올라갑니다.',
  },
  {
    icon: 'wallet',
    title: '정산은 자동으로',
    body: '전부 더해 송금 횟수가 가장 적게 되도록 정리합니다. 보낼 사람에게만 계좌가 보이고, 송금 앱으로 바로 넘어갑니다.',
  },
  {
    icon: 'users',
    title: '회비와 모임통장',
    body: '총무가 모임통장을 등록하고 회비를 걷습니다. 누가 냈고 누가 안 냈는지가 한눈에 보입니다.',
  },
];

function Features() {
  return (
    <section className="pt-12">
      <h2 className="text-title font-bold tracking-tight">무엇을 해 주는지</h2>
      <ul className="space-y-3 pt-4">
        {FEATURES.map((f) => (
          <li
            key={f.title}
            className="flex gap-3.5 rounded-(--radius-card) border border-(--color-line) bg-(--color-card) p-4 shadow-(--shadow-card)"
          >
            <span className="flex size-9 shrink-0 items-center justify-center rounded-(--radius-control) bg-(--color-brand-soft) text-(--color-brand-ink)">
              <Icon name={f.icon} size={18} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-body font-semibold">{f.title}</p>
              <p className="pt-1 text-meta leading-relaxed text-(--color-ink-soft)">{f.body}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * 정산 결과의 예시.
 *
 * 전에 `/` 의 로그인 화면에 있다가 **지워졌다** — 로그인하려고 온 사람에게는 버튼까지 가는
 * 길을 막는 것이었기 때문이다(사용자 지적). 그때 주석에 "그 설명이 다시 필요해지면 로그인
 * 화면이 아니라 소개 페이지에 둔다" 고 적었고, 지금이 그 자리다. 소개 페이지에서는
 * 이것이 본문이다 — 제품이 실제로 내놓는 답의 모양이다.
 */
function SettlementProof() {
  const transfers = [
    { from: '지훈', to: '가람', amount: 369_500 },
    { from: '나은', to: '가람', amount: 256_500 },
    { from: '나은', to: '다온', amount: 17_500 },
  ];

  return (
    <section className="pt-12">
      <h2 className="text-title font-bold tracking-tight">정산 결과는 이렇게 나옵니다</h2>
      <div className="mt-4 rounded-(--radius-card) border border-(--color-line) bg-(--color-card) p-5 shadow-(--shadow-card)">
        <p className="text-caption font-medium text-(--color-ink-soft)">예시 · 4명이 쓴 지출 12건</p>
        <p className="pt-1 text-title font-semibold">송금 3건으로 끝</p>

        <ul className="space-y-2.5 pt-4">
          {transfers.map((t) => (
            <li key={`${t.from}-${t.to}`} className="flex items-center gap-2.5">
              <span className="text-body font-medium">{t.from}</span>
              <Icon name="chevronRight" size={14} className="text-(--color-ink-soft)" />
              <span className="text-body font-medium">{t.to}</span>
              {/* 점선이 이름과 금액을 잇는다 — 줄이 늘어도 어느 금액이 어느 줄인지 흔들리지 않는다 */}
              <span
                aria-hidden
                className="h-px min-w-4 flex-1 border-b border-dashed border-(--color-line)"
              />
              <Money minor={t.amount} currency="KRW" className="text-body font-semibold" />
            </li>
          ))}
        </ul>

        {/*
          **왜 이 숫자인지까지 보여준다** 는 것이 이 제품의 관점이다(README 1항).
          소개에서도 결과만 던지지 않고 근거를 한 줄 붙인다.
        */}
        <p className="mt-4 rounded-(--radius-control) bg-(--color-muted) px-3.5 py-2.5 text-meta leading-relaxed text-(--color-ink-soft)">
          나누어 떨어지지 않으면 남는 1원까지 누가 더 냈는지 적어 둡니다. 받은 쪽이
          <strong className="font-medium text-(--color-ink)"> 받았어요</strong> 를 눌러야 잔액이
          지워집니다.
        </p>
      </div>
    </section>
  );
}

function Platforms() {
  return (
    <section className="pt-12">
      <h2 className="text-title font-bold tracking-tight">어디서 쓰나</h2>
      <p className="pt-3 text-meta leading-relaxed text-(--color-ink-soft)">
        브라우저에서 바로 씁니다. 설치하지 않아도 모든 기능이 같습니다. 홈 화면에 추가하면
        앱처럼 전체 화면으로 열리고 알림을 받을 수 있습니다. iPhone 과 안드로이드 앱도
        같은 계정을 씁니다.
      </p>
      <div className="pt-4">
        <InstallButton />
      </div>
      <p className="pt-3 text-caption leading-relaxed text-(--color-ink-soft)">
        같이 가는 사람은 계정을 먼저 만들 필요가 없습니다 — 초대 링크를 열고 로그인하면
        그 여행에 바로 들어옵니다.
      </p>
    </section>
  );
}

/**
 * 개인정보 관련 입장. **소개 페이지에 둘 이유가 분명하다** — 지출과 계좌번호를 다루는
 * 서비스에 로그인할지 말지를 사람들은 여기서 정한다.
 *
 * 구글 OAuth 심사가 "홈페이지에서 방침으로 가는 링크" 를 확인하는 자리이기도 하다.
 * 아래 `Footer` 에도 링크가 있지만, 그건 어느 페이지에나 있는 상투적인 자리다.
 */
function PrivacyStance() {
  return (
    <section className="pt-12">
      <h2 className="text-title font-bold tracking-tight">돈과 개인정보를 다루는 방식</h2>
      <ul className="space-y-2 pt-4 text-meta leading-relaxed">
        <Li>
          <strong>광고가 없습니다.</strong> 광고·분석 목적으로 어디에도 정보를 넘기지 않습니다.
        </Li>
        <Li>
          <strong>소셜 로그인 토큰을 저장하지 않습니다.</strong> 카카오·네이버·구글은 로그인할
          때 프로필을 한 번 읽고 바로 버립니다. 그쪽 비밀번호는 저희가 볼 수 없습니다.
        </Li>
        <Li>
          <strong>계좌번호는 필요한 사람에게만 보입니다.</strong> 개인 계좌는 나에게 돈을 보낼
          사람에게만 내려가고, 여행 멤버 전체에게 뿌리지 않습니다.
        </Li>
        <Li>
          <strong>기기 위치(GPS)를 쓰지 않고, 사진첩·카메라에 접근하지 않습니다.</strong>
        </Li>
        <Li>
          <strong>계정 삭제는 앱 안에서 직접 됩니다</strong> — 설정 → 계정 삭제. 지우는 항목과
          남는 항목은{' '}
          <Link href="/delete-account" className="underline">
            계정 삭제 요청
          </Link>{' '}
          에 적어 두었습니다.
        </Li>
      </ul>
      <p className="pt-4 text-meta leading-relaxed">
        무엇을 저장하고 어디에 쓰는지 전부 적은 문서가 있습니다 —{' '}
        <Link href="/privacy" className="font-medium text-(--color-brand-ink) underline">
          개인정보처리방침
        </Link>
      </p>
    </section>
  );
}

function Footer() {
  return (
    <footer className="mt-12 border-t border-(--color-line) pt-6">
      <p className="text-meta">
        <strong>TripHub</strong> · 운영자 디브
      </p>
      <p className="pt-1 text-meta text-(--color-ink-soft)">
        문의{' '}
        <a href="mailto:dhub@d-hub.kr" className="underline">
          dhub@d-hub.kr
        </a>
      </p>
      <p className="pt-3 text-caption text-(--color-ink-soft)">
        <Link href="/privacy" className="underline">
          개인정보처리방침
        </Link>
        <Sep />
        <Link href="/support" className="underline">
          고객 지원
        </Link>
        <Sep />
        <Link href="/delete-account" className="underline">
          계정 삭제
        </Link>
      </p>
    </footer>
  );
}

function Sep() {
  return (
    <span className="px-2 text-(--color-line)" aria-hidden>
      ·
    </span>
  );
}

function Li({ children }: { children: React.ReactNode }) {
  return (
    <li className="flex gap-2">
      <span aria-hidden className="text-(--color-ink-soft)">
        ·
      </span>
      <span className="min-w-0 flex-1">{children}</span>
    </li>
  );
}
