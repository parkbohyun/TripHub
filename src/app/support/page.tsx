import Link from 'next/link';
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
  title: '고객 지원 — TripHub',
  description: 'TripHub 문의 방법과 자주 묻는 질문 — 초대 링크, 정산 계산, 계정 삭제',
};

/**
 * 고객 지원 (App Store Connect 의 **지원 URL** — 필수 칸).
 *
 * **로그인 없이 열려야 한다.** 스토어 등록정보에 노출되고, 앱을 지운 사람도 읽어야 한다.
 * `/delete-account` · `/privacy` 와 같은 조건이라 같은 자리(인증 가드 밖)에 둔다.
 *
 * `/privacy` 로 대신하지 않는 이유: 연락처가 방침 문서 7절에 묻혀 있다. 지원 URL 은
 * "문제가 생긴 사람이 처음 여는 페이지" 라 연락 방법이 맨 위에 있어야 한다.
 *
 * 내용은 **코드에서 확인한 사실만** 쓴다 — 초대 링크는 `server/repo/invites.ts` 와
 * `members-board.tsx`(14일 · 편집 권한부터 생성), 정산은 `lib/settlement.ts`.
 * 기능이 바뀌면 이 페이지도 함께 고친다.
 */
export default function SupportPage() {
  return (
    <>
      <TopBar loggedIn={false} />
      <main className="mx-auto max-w-md px-5 pt-6 pb-16">
        <header className="pb-6">
          <Link href="/" className="text-meta text-(--color-ink-soft)">
            ← 처음으로
          </Link>
          <h1 className="pt-1 text-heading font-bold tracking-tight">고객 지원</h1>
          <p className="pt-1 text-meta leading-relaxed text-(--color-ink-soft)">
            <strong>TripHub</strong> (여행 일정·지출 정산 앱) 이용 중 궁금한 점이나 문제가
            있으면 아래로 연락해 주세요. 운영자는 디브입니다.
          </p>
        </header>

        <div className="space-y-6">
          <section>
            <SectionTitle>문의</SectionTitle>
            <Card className="space-y-2">
              <p className="text-body">
                <a href="mailto:dhub@d-hub.kr" className="underline">
                  dhub@d-hub.kr
                </a>
              </p>
              <p className="text-meta leading-relaxed text-(--color-ink-soft)">
                <strong>영업일 기준 7일 안에</strong> 답장드립니다. 문제를 알려 주실 때는 쓰시는
                기기(아이폰·안드로이드)와 어느 화면에서 일어났는지 함께 적어 주시면 빨리 확인할
                수 있습니다.
              </p>
            </Card>
          </section>

          <section>
            <SectionTitle>자주 묻는 질문</SectionTitle>
            <div className="space-y-3">
              <Faq q="초대 링크로 들어가지지 않아요">
                초대 링크는 만든 날로부터 <strong>14일</strong> 동안 쓸 수 있습니다. 기간이
                지났거나 여행 멤버가 링크를 사용 중지하면 열리지 않습니다. 여행 멤버에게{' '}
                <strong>멤버 화면에서 새 링크를 만들어</strong> 달라고 요청해 주세요.
              </Faq>
              <Faq q="정산 금액은 어떻게 계산되나요?">
                각 지출을 참여한 사람끼리 나눈 뒤(균등 · 비율 · 금액 지정), 사람마다 낸 돈과
                부담할 돈의 차이를 모아 <strong>누가 누구에게 얼마</strong>를 보낼지 정합니다.
                지출마다 계산 근거(예: “4명 균등 · 1인 36,000원”)가 함께 표시됩니다. 나누어
                떨어지지 않는 자투리는 결제한 사람이 조금 더 부담합니다.
              </Faq>
              <Faq q="계정을 삭제하고 싶어요">
                앱의 <strong>설정 → 맨 아래 “계정 삭제”</strong> 에서 바로 지울 수 있습니다.
                앱을 이미 지웠다면 위 이메일로 요청해 주세요. 지워지는 것과 남는 것은{' '}
                <Link href="/delete-account" className="underline">
                  계정 삭제 안내
                </Link>
                에 정리돼 있습니다.
              </Faq>
            </div>
          </section>

          <p className="text-caption leading-relaxed text-(--color-ink-soft)">
            수집하는 정보와 쓰는 곳은{' '}
            <Link href="/privacy" className="underline">
              개인정보처리방침
            </Link>
            에 있습니다.
          </p>
        </div>
      </main>
    </>
  );
}

function Faq({ q, children }: { q: string; children: React.ReactNode }) {
  return (
    <Card className="space-y-1.5">
      <h3 className="text-body font-medium">{q}</h3>
      <p className="text-meta leading-relaxed text-(--color-ink-soft)">{children}</p>
    </Card>
  );
}
