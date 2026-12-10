import Link from 'next/link';
import { TopBar } from '@/components/top-bar';
import { Card, SectionTitle } from '@/components/ui';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: '계정 삭제 요청 — TripHub',
  description: 'TripHub 계정을 삭제하는 방법, 지워지는 항목과 남는 항목, 보관 기간',
  /**
   * 공개 문서다 — 루트 레이아웃의 전면 차단을 뒤집는다 (`layout.tsx` 의 `robots` 주석).
   * 이 주소는 플레이 데이터 보안 양식에 **직접 적혀 있어서** 검색 외에도 확인하러 온다.
   */
  robots: { index: true, follow: true },
};

/**
 * 계정 삭제 안내 (구글 플레이 데이터 보안의 **계정 삭제 URL**).
 *
 * **로그인 없이 열려야 한다.** 이 주소는 스토어 등록정보에 표시되고, 앱을 이미 지운
 * 사람도 읽어야 한다. (`/t/*` 처럼 인증 가드가 붙는 경로 밖에 두는 이유)
 *
 * 플레이가 이 페이지에 요구하는 것 네 가지 — 하나라도 빠지면 반려된다.
 *  1. 스토어에 표시되는 **앱 또는 개발자 이름**
 *  2. 삭제를 요청하려면 무엇을 해야 하는지 **눈에 띄게**
 *  3. **삭제되는 데이터와 보관되는 데이터**의 종류
 *  4. 보관되는 데이터의 **추가 보관 기간**
 *
 * 개인정보처리방침(`/privacy`)에도 같은 내용이 있지만 여러 절에 흩어져 있다.
 * 플레이는 "눈에 띄게 표시" 를 요구하므로 삭제만 다루는 페이지를 따로 둔다.
 *
 * 내용은 **코드에서 확인한 사실만** 쓴다 (`server/repo/account.ts` 의 `deleteAccount`).
 * 기능이 바뀌면 이 페이지와 `/privacy`, `docs/play-data-safety.md` 를 함께 고쳐야 한다.
 */
export default function DeleteAccountPage() {
  return (
    <>
      <TopBar loggedIn={false} />
      <main className="mx-auto max-w-md px-5 pt-6 pb-16">
        <header className="pb-6">
          <Link href="/" className="text-meta text-(--color-ink-soft)">
            ← 처음으로
          </Link>
          <h1 className="pt-1 text-heading font-bold tracking-tight">계정 삭제 요청</h1>
          <p className="pt-1 text-meta leading-relaxed text-(--color-ink-soft)">
            <strong>TripHub</strong> (여행 일정·지출 정산 앱) 계정을 삭제하는 방법입니다.
            운영자는 디브입니다.
          </p>
          <p className="pt-2 text-caption text-(--color-ink-soft)">최종 수정 2026-08-04</p>
        </header>

        <div className="space-y-6">
          <section>
            <SectionTitle>방법 1 — 앱에서 직접 (즉시 처리)</SectionTitle>
            <Card className="space-y-2">
              <p className="text-body leading-relaxed">
                <strong>앱 실행 → 오른쪽 위 “설정” → 맨 아래 “계정 삭제”</strong>
              </p>
              <p className="text-meta leading-relaxed text-(--color-ink-soft)">
                확인을 위해 <strong>닉네임을 직접 입력</strong>하면 그 자리에서 삭제됩니다.
                되돌릴 수 없습니다.
              </p>
              <p className="text-meta leading-relaxed text-(--color-ink-soft)">
                총무(모든 권한을 가진 사람)로 남아 있는 여행에 다른 멤버가 있으면 먼저 총무를
                넘기거나 그 여행을 정리해야 합니다. 그 여행의 정산이 주인 없이 남으면 다른
                멤버가 처리할 방법이 없기 때문입니다.
              </p>
            </Card>
          </section>

          <section>
            <SectionTitle>방법 2 — 이메일 요청 (앱을 이미 지웠을 때)</SectionTitle>
            <Card className="space-y-2">
              <p className="text-body">
                <a href="mailto:dhub@d-hub.kr" className="underline">
                  dhub@d-hub.kr
                </a>
              </p>
              <p className="text-meta leading-relaxed text-(--color-ink-soft)">
                제목에 <strong>“계정 삭제 요청”</strong>, 본문에 가입에 쓰신 카카오 계정과 앱에서
                쓰던 닉네임을 적어 보내 주세요. 본인 확인 후 <strong>영업일 기준 7일 안에</strong>{' '}
                처리하고 결과를 회신합니다.
              </p>
              <p className="text-meta leading-relaxed text-(--color-ink-soft)">
                아래 “남는 항목” 까지 모두 지우고 싶은 경우에도 이 주소로 요청하시면 됩니다.
              </p>
            </Card>
          </section>

          <section>
            <SectionTitle>삭제되는 항목 (즉시)</SectionTitle>
            <Card>
              <ul className="space-y-1.5 text-meta leading-relaxed">
                <Li>카카오 연결 (회원번호) — 다시는 이 계정으로 로그인되지 않습니다</Li>
                <Li>닉네임 · 프로필 사진 주소</Li>
                <Li>송금받을 계좌 (은행명 · 계좌번호)</Li>
                <Li>알림 구독 정보와 알림 설정</Li>
                <Li>모든 기기의 로그인 세션</Li>
                <Li>
                  <strong>나 혼자만 있던 여행</strong>은 일정·지출·정산까지 통째로 삭제
                </Li>
              </ul>
            </Card>
          </section>

          <section>
            <SectionTitle>남는 항목과 보관 기간</SectionTitle>
            <Card className="space-y-2">
              <ul className="space-y-1.5 text-meta leading-relaxed">
                <Li>지출 금액 · 분담 내역 · 정산 금액</Li>
                <Li>여행 안에서 쓰던 표시명 (예: “지훈”)</Li>
                <Li>변경 이력 (누가 언제 무엇을 바꿨는지)</Li>
              </ul>
              <p className="text-meta leading-relaxed">
                이것들은 <strong>같은 여행에 있던 다른 이용자의 정산 근거</strong>입니다. 지우면
                남은 멤버의 정산표에서 금액과 이름이 사라져 “누가 누구에게 얼마”가 깨집니다.
                그래서 계정 삭제로는 지우지 않습니다.
              </p>
              <p className="text-meta leading-relaxed">
                <strong>보관 기간</strong>: 그 여행이 남아 있는 동안 보관합니다. 별도의 자동 삭제
                기한은 없습니다. 여행의 총무가 그 여행을 영구 삭제하면 함께 사라집니다.
                기다리지 않고 지우려면 위 이메일로 요청해 주세요.
              </p>
            </Card>
          </section>

          <section>
            <SectionTitle>계정을 지우지 않고 일부만 지우기</SectionTitle>
            <Card>
              <ul className="space-y-1.5 text-meta leading-relaxed">
                <Li>여행 영구 삭제 — 그 여행의 일정·지출·정산·초대 링크가 함께 사라집니다</Li>
                <Li>송금받을 계좌 삭제 — 설정에서 언제든, 지우면 다른 멤버에게 보이지 않습니다</Li>
                <Li>알림 끄기 — 그 기기의 알림 구독 정보를 지웁니다</Li>
                <Li>모든 기기에서 로그아웃 — 남아 있는 세션을 모두 끊습니다</Li>
              </ul>
            </Card>
          </section>

          <p className="text-caption leading-relaxed text-(--color-ink-soft)">
            수집하는 정보 전체와 쓰는 곳은{' '}
            <Link href="/privacy" className="underline">
              개인정보처리방침
            </Link>{' '}
            에 있습니다.
          </p>
        </div>
      </main>
    </>
  );
}

function Li({ children }: { children: React.ReactNode }) {
  return (
    <li className="flex gap-2">
      <span aria-hidden className="text-(--color-ink-soft)">
        ·
      </span>
      <span>{children}</span>
    </li>
  );
}
