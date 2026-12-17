import Link from 'next/link';
import { BrandMark } from '@/components/brand';
import { TopBar } from '@/components/top-bar';
import { Card, SectionTitle } from '@/components/ui';

/**
 * **정적으로 내보낸다** (성능 검토 P7). 이 화면은 세션도 쿼리도 읽지 않는 순수 마크업이다.
 * 전에는 `force-dynamic` 이 붙어 있어 요청마다 다시 렌더됐다 — 스토어 심사 링크와
 * 등재 정보가 이 경로를 가리키므로 외부에서 긁어 가는 트래픽까지 서버 렌더를 태웠다.
 *
 * 내용이 바뀌면 **재배포해야 반영된다.** 이 세 화면(about·privacy·support)은 코드에
 * 적힌 문서라 어차피 배포로만 바뀐다.
 */
export const metadata = {
  title: 'TripHub 소개 — 여행 일정을 함께 짜고 지출을 정산하는 서비스',
  description:
    'TripHub 은 친구·가족과 여행이나 모임의 일정을 함께 짜고, 각자 쓴 지출을 모아 누가 누구에게 얼마를 보낼지까지 계산해 주는 서비스입니다. 기능·로그인 방식·받는 정보를 로그인 없이 확인할 수 있습니다.',
  /**
   * **이 페이지만 색인을 허용한다.** 루트 레이아웃은 `robots: index:false` 다
   * (`layout.tsx` 15행 — 초대 링크 기반 서비스라 `/t/*` 는 계속 막아야 한다).
   *
   * 여기만 여는 이유: 이 주소가 **서비스를 소개하는 공개 창구**다. 구글 OAuth 심사는
   * 앱 홈페이지가 "로그인 없이 열리고, 앱이 무엇을 하는지 설명하는" 페이지일 것을
   * 요구하고, 검색에서 찾을 수 없는 페이지는 그 역할을 절반만 한다.
   * 여행 내부 화면은 이 설정과 무관하게 계속 막혀 있다.
   */
  robots: { index: true, follow: true },
  alternates: { canonical: 'https://trip.d-hub.kr/about' },
};

/**
 * 서비스 소개 — **로그인 없이 열리는 공개 페이지.**
 *
 * ## 왜 이 페이지가 따로 있는가
 *
 * 첫 화면(`/`)은 로그인 화면이다. 로그인하려고 온 사람이 버튼까지 가는 길을 막지 않으려고
 * 제품 설명을 다 걷어냈고(`components/sign-in-screen.tsx` 주석), 그때 "설명이 다시
 * 필요해지면 로그인 화면이 아니라 소개 페이지에 둔다" 고 정했다. 그 소개 페이지가 여기다.
 *
 * 필요해진 계기는 **구글 OAuth 앱 심사 반송**(2026-12)이다. 두 가지를 지적받았다:
 *   1. 홈페이지보다 로그인 페이지가 먼저 나온다
 *   2. 홈페이지에 앱의 목적에 관한 설명이 없다
 * 구글은 앱 홈페이지가 ⑴ 로그인 없이 열리고 ⑵ 앱의 기능을 설명하며 ⑶ 같은 도메인의
 * 개인정보처리방침으로 연결될 것을 요구한다. 그래서 `/privacy` 와 **같은 호스트**에 둔다 —
 * `d-hub.kr` 쪽에 두면 방침과 홈페이지의 도메인이 갈라진다.
 * → 구글 클라우드 콘솔의 **애플리케이션 홈페이지**를 `https://trip.d-hub.kr/about` 로 둔다.
 *
 * ## 내용 규칙
 *
 * `/privacy` · `/support` 와 같다 — **코드에서 확인한 사실만** 쓴다. 없는 기능을 적으면
 * 심사자가 직접 눌러 보고 되묻는다. 특히:
 *  - 구글 로그인 scope 는 `openid profile` 뿐이다 (`server/oauth.ts`). **이메일을 받지
 *    않는다**는 문장은 scope 에 `email` 을 더하는 순간 거짓이 된다
 *  - 소셜 로그인 토큰은 저장하지 않는다 (Apple 갱신 토큰만 예외 — 연결 해제용)
 *  - 초대 링크 유효기간 14일 (`server/repo/invites.ts`)
 *  - 영수증 사진 업로드·기기 위치(GPS)는 **없다**
 *  - 요금 정책은 코드로 확인할 수 없으므로 **적지 않는다**
 */
export default function AboutPage() {
  return (
    <>
      <TopBar loggedIn={false} />
      <main className="mx-auto max-w-md px-5 pt-6 pb-16">
        <header className="pb-7">
          <BrandMark size={28} />
          <h1 className="pt-2.5 text-display font-bold tracking-tight">
            복잡한 정산을
            <br />
            트립허브에서 한번에
          </h1>
          <p className="pt-2.5 text-meta leading-relaxed text-(--color-ink-soft)">
            <strong>TripHub</strong>(트립허브)은 친구·가족과 여행이나 모임의 일정을 함께 짜고,
            각자 쓴 돈을 모아 <strong>누가 누구에게 얼마를 보낼지</strong>까지 계산해 주는
            서비스입니다. 웹 브라우저에서 바로 쓰고, 홈 화면에 설치해 앱처럼 쓸 수도 있습니다.
          </p>
          <div className="flex flex-wrap gap-2 pt-4">
            <Link
              href="/login"
              className="inline-flex min-h-11 items-center justify-center rounded-(--radius-control) bg-(--color-brand) px-5 py-3 text-body font-semibold text-(--color-on-brand)"
            >
              트립허브 시작하기
            </Link>
            <Link
              href="/support"
              className="inline-flex min-h-11 items-center justify-center rounded-(--radius-control) border border-(--color-control-line) px-5 py-3 text-body font-semibold"
            >
              고객 지원
            </Link>
          </div>
        </header>

        <div className="space-y-7">
          <section>
            <SectionTitle>무엇을 하는 서비스인가</SectionTitle>
            <div className="space-y-3">
              <Feature title="여행·모임을 만들고 초대 링크로 부릅니다">
                여행과 모임(술자리처럼 하루 쓰고 끝나는 자리)을 따로 만들 수 있습니다. 만든 뒤
                초대 링크를 보내면 멤버로 들어옵니다. 링크는 만든 날로부터{' '}
                <strong>14일</strong> 동안 쓸 수 있고, 멤버가 언제든 사용을 중지할 수 있습니다.
              </Feature>
              <Feature title="일정을 함께 짭니다">
                날짜별로 제목·시각·장소·메모를 넣습니다. 장소는 검색해서 고르면 지도와 길찾기로
                이어지고, 여행지의 날씨 예보가 함께 보입니다.
              </Feature>
              <Feature title="지출을 넣으면 정산이 자동으로 계산됩니다">
                금액·통화·결제한 사람·나눌 사람을 넣으면 됩니다. 나누는 방식은 균등 · 비율 ·
                금액 지정 세 가지입니다. 그 결과로{' '}
                <strong>송금 횟수를 줄인 정산 목록</strong>(누가 누구에게 얼마)이 나오고, 지출마다
                계산 근거(예: “4명 균등 · 1인 36,000원”)가 함께 표시됩니다.
              </Feature>
              <Feature title="모임통장과 회비도 관리합니다">
                총무가 모임통장을 등록하면 멤버가 회비를 보낼 곳이 보이고, 회비별 납부 현황을
                한눈에 확인할 수 있습니다.
              </Feature>
            </div>
          </section>

          <section>
            <SectionTitle>로그인 방법과 받는 정보</SectionTitle>
            <Card className="space-y-3">
              <p className="text-meta leading-relaxed">
                카카오 · <strong>구글</strong> · 네이버 계정으로 들어오거나, 이메일과 비밀번호로
                가입할 수 있습니다. (iOS 앱에서는 Apple로 로그인도 제공합니다.)
              </p>
              <p className="text-meta leading-relaxed text-(--color-ink-soft)">
                <strong className="text-(--color-ink)">
                  구글로 로그인하면 받는 것은 사용자 식별자 · 이름 · 프로필 사진 주소뿐입니다.
                </strong>{' '}
                요청하는 범위가 <code className="text-caption">openid profile</code> 뿐이어서{' '}
                <strong>이메일 주소는 구글에 아예 요청하지 않습니다.</strong> 받은 정보는 로그인과
                여행 안에서 사람을 구분하는 데만 씁니다. 메일을 보내거나 광고에 쓰지 않습니다.
              </p>
              <p className="text-meta leading-relaxed text-(--color-ink-soft)">
                로그인할 때 프로필을 한 번 읽고 바로 버립니다 —{' '}
                <strong className="text-(--color-ink)">소셜 로그인 토큰은 저장하지 않습니다.</strong>{' '}
                그쪽 계정의 비밀번호는 저희가 볼 수 없고, 저장된 지메일·구글 드라이브 등 다른
                구글 데이터에는 접근하지 않습니다.
              </p>
              <p className="text-meta leading-relaxed text-(--color-ink-soft)">
                수집하는 항목과 보관 기간은{' '}
                <Link href="/privacy" className="underline">
                  개인정보처리방침
                </Link>
                에 전부 적어 두었습니다.
              </p>
            </Card>
          </section>

          <section>
            <SectionTitle>하지 않는 것</SectionTitle>
            <Card className="space-y-2">
              <p className="text-meta leading-relaxed text-(--color-ink-soft)">
                · <strong className="text-(--color-ink)">기기 위치(GPS)를 쓰지 않습니다.</strong>{' '}
                저장되는 좌표는 사용자가 검색해서 고른 장소와 여행 목적지뿐입니다.
              </p>
              <p className="text-meta leading-relaxed text-(--color-ink-soft)">
                · <strong className="text-(--color-ink)">사진첩·카메라에 접근하지 않습니다.</strong>{' '}
                영수증 사진 업로드 기능은 없습니다.
              </p>
              <p className="text-meta leading-relaxed text-(--color-ink-soft)">
                · 여행의 일정·지출·정산은 <strong className="text-(--color-ink)">그 여행의 멤버에게만</strong>{' '}
                보입니다. 멤버가 아닌 사람은 여행이 있는지도 알 수 없습니다.
              </p>
            </Card>
          </section>

          <section>
            <SectionTitle>계정을 지우고 싶을 때</SectionTitle>
            <Card>
              <p className="text-meta leading-relaxed text-(--color-ink-soft)">
                앱의 <strong className="text-(--color-ink)">설정 → 맨 아래 “계정 삭제”</strong> 에서
                직접 지울 수 있습니다. 무엇이 지워지고 무엇이 남는지는{' '}
                <Link href="/delete-account" className="underline">
                  계정 삭제 안내
                </Link>
                에 정리해 두었습니다.
              </p>
            </Card>
          </section>

          <section>
            <SectionTitle>만든 곳</SectionTitle>
            <Card className="space-y-1.5">
              <p className="text-meta leading-relaxed">
                TripHub 은 <strong>디브(D-HUB)</strong> 가 만들고 운영합니다.
              </p>
              <p className="text-meta leading-relaxed text-(--color-ink-soft)">
                문의:{' '}
                <a href="mailto:dhub@d-hub.kr" className="underline">
                  dhub@d-hub.kr
                </a>{' '}
                (영업일 기준 7일 안에 답장드립니다)
              </p>
              <p className="text-meta leading-relaxed text-(--color-ink-soft)">
                사업자 정보:{' '}
                <a href="https://d-hub.kr/" className="underline">
                  d-hub.kr
                </a>
              </p>
            </Card>
          </section>
        </div>

        <p className="pt-7 text-center text-caption text-(--color-ink-soft)">
          <Link href="/privacy" className="underline">
            개인정보처리방침
          </Link>
          <span className="px-2 text-(--color-line)" aria-hidden>
            ·
          </span>
          <Link href="/support" className="underline">
            고객 지원
          </Link>
          <span className="px-2 text-(--color-line)" aria-hidden>
            ·
          </span>
          <Link href="/login" className="underline">
            로그인
          </Link>
        </p>
      </main>
    </>
  );
}

function Feature({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card className="space-y-1.5">
      <h3 className="text-body font-medium">{title}</h3>
      <p className="text-meta leading-relaxed text-(--color-ink-soft)">{children}</p>
    </Card>
  );
}
