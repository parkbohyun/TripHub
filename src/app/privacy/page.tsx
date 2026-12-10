import Link from 'next/link';
import { TopBar } from '@/components/top-bar';
import { Card, SectionTitle } from '@/components/ui';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: '개인정보처리방침 — TripHub',
  description: 'TripHub 이 수집하는 정보, 쓰는 곳, 보관 기간, 삭제 방법',
  /**
   * 루트 레이아웃의 전면 차단을 뒤집는다 (`layout.tsx` 의 `robots` 주석).
   *
   * **`follow` 가 특히 중요하다.** 구글 OAuth 심사가 홈페이지에서 이 링크를 따라와
   * 읽는데, `nofollow` 때문에 따라오지 못해 "방침에 충분한 내용이 없다" 로 반려됐다
   * (2026-12-11). 이 페이지 자체도 `/delete-account` 로 링크하므로 양쪽 다 필요하다.
   */
  robots: { index: true, follow: true },
};

/**
 * 개인정보처리방침.
 *
 * **로그인 없이 열려야 한다.** 구글 플레이는 공개 URL 을 요구하고, 앱을 지운 사람도
 * 읽을 수 있어야 한다. (`/t/*` 처럼 인증 가드가 붙는 경로 밖에 둔 이유)
 *
 * 내용은 **코드에서 확인한 사실만** 쓴다. 관례적인 문구를 채우면 실제 동작과 어긋나고,
 * 그건 이용자에게 하는 거짓말이다. 특히
 *  - 카카오 access_token 은 저장하지 않는다 (`server/kakao.ts`)
 *  - 네이버·구글도 같다 — 프로필을 한 번 읽고 버린다 (`server/oauth.ts`). **이메일은
 *    구글에 아예 요청하지 않는다**(`scope: 'openid profile'`) — scope 에 `email` 을
 *    더하는 순간 아래 표의 문장이 거짓이 된다
 *  - 영수증 사진 업로드는 **구현돼 있지 않다** (컬럼만 있고 항상 비어 있다)
 *  - **개인** 계좌번호는 같은 여행에서 나에게 돈을 보낼 사람에게만 내려간다 (`repo/payout.ts`)
 *  - **모임통장** 계좌번호는 그 여행의 **멤버 전원**에게 내려간다 (`api/trips/[id]/pot`) —
 *    공동 계좌라서 개인 계좌와 기준이 다르다. 두 문장을 한 줄로 묶어 쓰면 거짓이 된다.
 *  - 회비의 계좌번호는 **납부 대상자와 총무에게만** 내려간다 (`repo/dues.ts` 의 `visibleAccount`)
 * 기능이 바뀌면 이 문서도 같이 바꿔야 한다.
 */
export default function PrivacyPage() {
  return (
    <>
      <TopBar loggedIn={false} />
      <main className="mx-auto max-w-md px-5 pt-6 pb-16">
        <header className="pb-6">
          <Link href="/" className="text-meta text-(--color-ink-soft)">
            ← 처음으로
          </Link>
          <h1 className="pt-1 text-heading font-bold tracking-tight">개인정보처리방침</h1>
          <p className="pt-1 text-meta text-(--color-ink-soft)">
            TripHub 은 여행 일정과 지출을 함께 관리하고 정산하는 서비스입니다. 아래는 이 서비스가
            실제로 저장하는 것과 쓰는 곳입니다.
          </p>
          <p className="pt-2 text-caption text-(--color-ink-soft)">최종 수정 2026-12-11</p>
        </header>

        <Section title="1. 수집하는 정보">
          <Table
            rows={[
              ['카카오 회원번호 · 닉네임 · 프로필 사진 주소', '로그인, 여행 안에서 사람 구분'],
              [
                'Apple 사용자 식별자 · 이름 (iOS 앱에서 Apple로 로그인한 경우)',
                '로그인, 닉네임. 이메일은 요청하지 않습니다',
              ],
              ['Apple 갱신 토큰', '계정 삭제 시 Apple 연결을 해제하는 데만 씁니다'],
              [
                '네이버 · 구글 사용자 식별자 · 닉네임 · 프로필 사진 주소 (그 계정으로 로그인한 경우)',
                '로그인, 여행 안에서 사람 구분. 이메일은 받지 않습니다',
              ],
              ['여행 내 표시명', '동명이인 구분 (카카오 닉네임과 별도로 정할 수 있음)'],
              ['여행 정보 (이름 · 목적지 · 기간 · 기준 통화)', '일정·정산 계산'],
              ['일정 (제목 · 시각 · 장소명 · 장소 좌표 · 메모)', '일정 표시, 지도 표시'],
              ['지출 (금액 · 통화 · 결제자 · 분담 내역 · 메모)', '정산 계산'],
              ['정산 기록 (누가 누구에게 얼마 · 보냄/확인 시각)', '정산 진행 상태'],
              ['송금받을 계좌 (은행명 · 계좌번호)', '직접 등록한 경우에만. 송금 링크·계좌 복사'],
              [
                '모임통장 (은행명 · 계좌번호 · 예금주)',
                '여행의 총무가 등록한 경우에만. 회비를 보낼 곳으로 그 여행의 멤버에게 표시',
              ],
              [
                '회비 (제목 · 금액 · 납부 대상자 · 마감일 · 납부 상태 · 총무 메모)',
                '회비 납부 현황 관리. 회비를 받을 계좌는 만든 시점의 값을 복사해 둡니다 (나중에 계좌를 바꿔도 이미 끝난 회비의 기록이 달라지지 않도록)',
              ],
              ['여행지 좌표 · 지명 · 시간대', '목적지로 날씨를 찾기 위한 캐시'],
              ['알림 구독 정보 (푸시 엔드포인트 · 키 · 브라우저 정보)', '알림을 켠 기기에만 발송'],
              ['iOS 앱 알림 기기 토큰 (Apple 푸시 알림 서비스)', '알림을 켠 iPhone 에만 발송. 로그아웃하면 지웁니다'],
              [
                '이메일 · 비밀번호 (이메일로 가입한 경우에만)',
                '로그인 확인용. 비밀번호는 scrypt 해시로만 저장하고 원문은 보관하지 않습니다. 가입 시 이 주소로 확인 메일 1통을 보내며, 그 외 알림·광고 발송에는 쓰지 않습니다.',
              ],
              [
                '비밀번호 재설정 요청 기록 (시각 · 요청 IP)',
                '재설정을 요청한 경우에만. "내 계정에 재설정 메일이 왔다" 는 신고를 확인하는 용도',
              ],
              ['변경 이력 (누가 언제 무엇을 바꿨는지)', '분쟁 시 근거. 금액이 바뀐 기록이 남아야 함'],
            ]}
          />
          <Note>
            <strong>소셜 로그인 토큰은 저장하지 않습니다.</strong> 카카오·네이버·구글 모두
            로그인할 때 프로필을 한 번 읽고 바로 버립니다. 그쪽 비밀번호는 저희가 볼 수
            없습니다. (Apple 갱신 토큰만 예외인데, 계정 삭제 시 연결 해제에만 씁니다.)
          </Note>
          <Note>
            <strong>영수증 사진 업로드 기능은 없습니다.</strong> 카메라·사진첩에 접근하지 않습니다.
          </Note>
          <Note>
            <strong>기기 위치(GPS)를 쓰지 않습니다.</strong> 저장되는 좌표는 사용자가 검색해서 고른
            장소와 여행 목적지의 좌표뿐입니다.
          </Note>
        </Section>

        <Section title="2. 누구에게 보이는지">
          <ul className="space-y-2 text-meta leading-relaxed">
            <Li>
              여행의 일정·지출·정산은 <strong>그 여행의 멤버에게만</strong> 보입니다. 멤버가 아닌
              사람은 여행이 존재하는지도 알 수 없습니다.
            </Li>
            <Li>
              <strong>개인 계좌</strong>(설정에 등록한 송금받을 계좌)의 계좌번호는 같은 여행에서{' '}
              <strong>나에게 돈을 보낼 사람에게만</strong> 보입니다. 여행 멤버 전체에게 뿌리지
              않습니다. 정산 요약 공유 텍스트나 카카오톡 메시지에도 들어가지 않습니다.
            </Li>
            <Li>
              <strong>모임통장</strong>의 계좌번호는 <strong>그 여행의 멤버 전원에게 보입니다.</strong>{' '}
              개인 계좌와 다른 기준인데, 모임통장은 그 모임의 공동 계좌이고 회비를 내려면 알아야
              하기 때문입니다. 개인 계좌를 모임통장으로 등록하면 멤버 전원이 보게 되므로, 그
              점을 알고 등록해 주세요.
            </Li>
            <Li>
              <strong>회비를 받을 계좌번호</strong>는 그 회비의 <strong>납부 대상자와 총무에게만</strong>{' '}
              보입니다. 대상자가 아닌 멤버에게는 은행명·예금주만 보이고 계좌번호는 내려가지
              않습니다.
            </Li>
            <Li>
              초대 링크를 가진 사람은 그 여행에 참여할 수 있습니다. 링크는 자격증명이므로 필요할
              때만 만들고 다 모이면 중지하세요.
            </Li>
            <Li>광고를 넣지 않고, 광고·분석 목적으로 제3자에게 정보를 넘기지 않습니다.</Li>
          </ul>
        </Section>

        <Section title="3. 외부 서비스로 나가는 정보">
          <p className="pb-3 text-meta leading-relaxed text-(--color-ink-soft)">
            아래 기능을 쓸 때만, 그 기능에 필요한 값만 나갑니다.
          </p>
          <Table
            rows={[
              ['카카오 (로그인)', '로그인 시 카카오가 주는 프로필 (회원번호·닉네임·사진)'],
              ['Apple (로그인 · iOS 앱)', '로그인 확인, 계정 삭제 시 연결 해제 요청'],
              ['네이버 (로그인)', '로그인 시 네이버가 주는 프로필 (식별자·닉네임·사진)'],
              [
                '구글 (로그인 · 미국)',
                '로그인 시 구글이 주는 프로필 (식별자·이름·사진). 이메일은 요청하지 않습니다',
              ],
              ['카카오 (장소 검색 · 지도)', '검색어, 지도에 표시할 좌표'],
              ['카카오모빌리티 (자동차 길찾기)', '구간의 출발·도착 좌표'],
              ['기상청', '여행지 좌표 (격자 변환값)'],
              ['Open-Meteo (예보)', '여행지 좌표 또는 지명'],
              ['웹 푸시 서비스 (구글·애플 등)', '알림 내용과 기기 구독 정보'],
              ['Apple 푸시 알림 서비스 (iOS 앱)', '알림 내용과 기기 토큰'],
              [
                'Postmark (메일 발송 · 미국)',
                '이메일로 가입한 경우에만. 받는 주소와 메일 본문(닉네임·확인 링크 또는 재설정 링크)',
              ],
            ]}
          />
          {/*
            메일 발송은 **위탁**이다 — 처리자와 무엇이 나가는지를 적어야 한다.
            "이메일을 보낸다" 만 적고 누가 보내는지 빠뜨리면 실제와 다른 문서가 된다.
          */}
          <Note>
            <strong>메일은 Postmark(Wildbit, 미국)를 통해 발송합니다.</strong> 보내는 메일은
            <strong>가입 확인</strong>과 <strong>비밀번호 재설정</strong> 두 가지뿐입니다. 발송에
            필요한 받는 주소와 본문만 전달하며, 열람·클릭 추적은 끄고 보냅니다. 광고·소식 메일은
            보내지 않습니다.
          </Note>
          <Note>
            송금 링크(토스)와 길찾기 링크(카카오맵·네이버지도·T맵)는{' '}
            <strong>기기에서 해당 앱을 여는 것</strong>이며, 저희 서버가 그 앱에 정보를 보내지
            않습니다. 링크에는 금액·계좌번호 또는 좌표가 포함될 수 있고, 그 뒤의 처리는 각 앱의
            방침을 따릅니다.
          </Note>
          <Note>
            예보 데이터는{' '}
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
            ) 와 <strong>기상청</strong> 자료를 씁니다.
          </Note>
        </Section>

        {/*
          **구글 OAuth 심사가 이 절을 요구한다.** 받는 범위(scope)·쓰는 곳·넘기지 않는다는
          사실·삭제 방법을 한자리에 모아 적어야 하고, 특히 **제한적 사용(Limited Use)**
          약속이 문장으로 들어 있어야 한다. 위 1·3절에 같은 내용이 표의 한 줄씩으로
          흩어져 있었는데, 심사자는 "구글" 로 검색해서 이 문단을 찾는다.

          `scope` 를 글자 그대로 적는다(`openid profile`) — `server/oauth.ts` 가 보내는
          값과 같아야 한다. 거기에 `email` 을 더하는 순간 이 절이 거짓이 된다.
        */}
        <Section title="4. 구글 계정으로 로그인하면">
          <p className="pb-3 text-meta leading-relaxed">
            구글 로그인을 쓰실 때만 해당합니다. 저희가 구글에 요청하는 범위는{' '}
            <strong>
              <code>openid</code> 와 <code>profile</code>
            </strong>{' '}
            둘뿐입니다.
          </p>
          <Table
            rows={[
              ['구글 사용자 식별자 (sub)', '이 계정이 누구인지 알아보는 데만 씁니다'],
              ['이름', '처음 닉네임으로 넣습니다. 설정에서 바꿀 수 있습니다'],
              ['프로필 사진 주소', '여행 안에서 사람을 구분하는 데 보여줍니다'],
            ]}
          />
          <Note>
            <strong>이메일 주소를 요청하지 않습니다.</strong> 구글 동의 화면에도 이메일 항목이
            뜨지 않습니다. 저희가 저장하는 이메일은 이메일로 직접 가입하신 경우의 그 주소뿐입니다.
          </Note>
          <Note>
            <strong>Gmail · 드라이브 · 캘린더 · 연락처에 접근하지 않습니다.</strong> 위 두 범위로는
            애초에 접근할 수 없고, 더 요청하지도 않습니다.
          </Note>
          <Note>
            <strong>구글 로그인 토큰을 저장하지 않습니다.</strong> 로그인할 때 위 세 가지를 한 번
            읽고 바로 버립니다. 그 뒤로는 저희 서버가 구글에 아무것도 묻지 않습니다.
          </Note>
          {/*
            이 문단이 Limited Use 약속이다. 구글 API 서비스 사용자 데이터 정책의 요구사항이고,
            문장을 흐리면 반려된다 — "광고에 쓰지 않는다 · 사람이 읽지 않는다 · 팔지 않는다"
            세 가지가 모두 있어야 한다.
          */}
          <Note>
            <strong>구글에서 받은 정보는 로그인과 사람 구분에만 씁니다.</strong> 광고에 쓰지
            않고, 제3자에게 팔거나 넘기지 않으며, 운영자가 열어 보지 않습니다 — 보안 문제
            대응이나 법령에 따른 경우, 또는 이용자가 직접 요청한 경우만 예외입니다. 이 서비스는
            구글 API 서비스 사용자 데이터 정책의{' '}
            <a
              href="https://developers.google.com/terms/api-services-user-data-policy"
              target="_blank"
              rel="noreferrer noopener"
              className="underline"
            >
              제한적 사용 요구사항
            </a>
            을 따릅니다.
          </Note>
          <Note>
            <strong>연결을 끊는 방법은 두 가지입니다.</strong> 설정 → 로그인 수단에서 구글
            연결만 해제하거나(다른 로그인 수단이 하나 이상 있어야 합니다), 설정 → 계정
            삭제로 계정 전체를 지우면 구글 식별자도 함께 지워집니다. 구글 계정{' '}
            <a
              href="https://myaccount.google.com/connections"
              target="_blank"
              rel="noreferrer noopener"
              className="underline"
            >
              연결된 앱
            </a>{' '}
            에서 직접 해제하셔도 됩니다.
          </Note>
        </Section>

        <Section title="5. 보관과 삭제">
          <ul className="space-y-2 text-meta leading-relaxed">
            <Li>
              여행을 <strong>영구 삭제</strong>하면 그 여행의 일정·지출·정산·초대 링크·모임통장·회비가
              함께 사라집니다 (여행 만든 사람만 가능).
            </Li>
            <Li>
              <strong>송금받을 계좌</strong>는 설정에서 언제든 지울 수 있고, 지우면 다른 멤버에게
              더 이상 보이지 않습니다.
            </Li>
            <Li>
              <strong>모임통장</strong>은 총무가 언제든 지울 수 있습니다. 다만 <strong>이미 만든
              회비에 복사된 계좌 정보는 그 회비에 남습니다</strong> — 이미 돈을 보낸 사람의 “어디로
              보냈는지” 가 달라지지 않아야 하기 때문입니다. 그 기록까지 지우려면 해당 회비를
              삭제하세요.
            </Li>
            <Li>
              여행에서 나가도 <strong>과거 지출·정산에 붙은 표시명은 남습니다.</strong> 지우면 다른
              멤버의 정산표에서 이름이 사라져 계산 근거가 깨지기 때문입니다. 재무 기록이 없는
              멤버는 완전히 정리할 수 있습니다.
            </Li>
            <Li>
              알림을 끄거나 <strong>모든 기기에서 로그아웃</strong>하면 그 기기의 알림 구독 정보를
              지웁니다.
            </Li>
            <Li>
              변경 이력은 분쟁 근거로 남깁니다. 여행을 삭제해도 “언제 무엇이 지워졌는지” 기록은
              남을 수 있습니다.
            </Li>
          </ul>
          <Note>
            <strong>계정 삭제는 앱 안에서 직접 할 수 있습니다</strong> — 설정 → 계정 삭제.
            카카오·Apple 연결이 끊기고(Apple 에는 연결 해제를 요청합니다){' '}
            <strong>이메일·비밀번호도 함께 지워져</strong> 어떤 경로로도
            로그인되지 않습니다. 닉네임·프로필 사진·계좌·알림 설정이 지워지며, 모든 기기에서
            로그아웃됩니다. 같은 카카오 계정(또는 같은 이메일)으로 다시 가입하면{' '}
            <strong>새 계정</strong>이 만들어집니다(지운 계정은 되살아나지 않습니다).
          </Note>
          <Note>
            계정을 삭제해도 <strong>지출·정산 금액과 여행 내 표시명은 남습니다.</strong> 그것이
            같은 여행에 있던 <strong>다른 사람의 정산 근거</strong>이기 때문입니다 — 지우면 그
            사람들의 계산이 깨집니다. <strong>나 혼자만 있던 여행은 통째로 삭제됩니다.</strong>
          </Note>
          <Note>
            남은 기록까지 지우고 싶거나 앱을 이미 지우셨다면 아래 연락처로 요청해 주세요. 본인
            확인 후 처리합니다.
          </Note>
          <Note>
            삭제 절차만 따로 정리한 페이지가 있습니다 —{' '}
            <Link href="/delete-account" className="underline">
              계정 삭제 요청
            </Link>
          </Note>
        </Section>

        <Section title="6. 안전하게 다루는 방법">
          <ul className="space-y-2 text-meta leading-relaxed">
            <Li>모든 통신은 HTTPS 로 암호화됩니다.</Li>
            <Li>
              로그인 상태는 서명된 쿠키로 관리하며,{' '}
              <strong>모든 기기에서 로그아웃</strong>을 누르면 기존 로그인이 한 번에 무효화됩니다.
            </Li>
            <Li>
              인증이 필요한 응답은 캐시하지 않도록 서버가 못을 박습니다. 금액 데이터는 기기에
              캐시하지 않습니다.
            </Li>
            <Li>
              <strong>최근 선택한 장소</strong>는 다시 찾기 편하도록 기기에만 저장되고{' '}
              <strong>서버로 보내지 않습니다</strong>. 장소 검색창의 <strong>지우기</strong> 를
              누르면 즉시 삭제됩니다. 화면 테마 설정과 오프라인 입력 대기열도 같은 방식으로
              기기에만 둡니다.
            </Li>
            <Li>
              <strong>비밀번호는 원문을 저장하지 않습니다.</strong> scrypt 해시로만 두고, 로그인
              시 해시를 비교합니다. 비밀번호를 바꾸면 <strong>다른 기기의 로그인이 끊깁니다</strong>.
              로그인 시도 횟수를 제한해 비밀번호 추측을 막습니다.
            </Li>
            <Li>
              <strong>가입하신 주소가 본인 것인지 확인합니다.</strong> 가입 시 확인 링크를 1통
              보내고, 그 링크는 <strong>24시간 동안 한 번만</strong> 쓸 수 있습니다. 새로 보내면
              이전 링크는 무효가 됩니다. 확인하지 않아도 서비스는 그대로 쓸 수 있습니다.
            </Li>
            <Li>
              <strong>비밀번호 재설정은 확인된 주소에만 보냅니다.</strong> 확인되지 않은 주소로
              재설정 링크를 보내면, 그 주소를 쓰는 사람에게 계정을 넘기는 셈이 되기
              때문입니다. 링크는 <strong>1시간 동안 한 번만</strong> 쓸 수 있고, 비밀번호를
              바꾸면 <strong>로그인된 모든 기기에서 로그아웃</strong>됩니다.
            </Li>
            <Li>
              <strong>재설정 요청은 가입 여부를 알려주지 않습니다.</strong> 어떤 주소를 넣어도
              응답이 같습니다 — 다르게 답하면 "누가 가입했는지" 확인하는 도구가 됩니다.
              요청 IP 를 기록하는데, 이는 "내 계정에 재설정 메일이 왔다" 는 신고를 확인하는
              용도로만 씁니다.
            </Li>
            <Li>
              데이터베이스는 외부에 열려 있지 않고, 서버 내부에서만 접근합니다. 정기 백업을 둡니다.
            </Li>
          </ul>
        </Section>

        <Section title="7. 아동">
          <p className="text-meta leading-relaxed">
            만 14세 미만 아동을 대상으로 하지 않으며, 해당 연령대의 정보를 의도적으로 수집하지
            않습니다.
          </p>
        </Section>

        <Section title="8. 문의 · 삭제 요청">
          <Card className="space-y-1.5">
            <p className="text-meta">
              운영자 <strong>디브</strong>
            </p>
            <p className="text-meta">
              이메일{' '}
              <a href="mailto:dhub@d-hub.kr" className="underline">
                dhub@d-hub.kr
              </a>
            </p>
            <p className="pt-1 text-caption leading-relaxed text-(--color-ink-soft)">
              열람 · 정정 · 삭제 · 처리 정지 요청을 받습니다. 앱을 지운 뒤에도 이 페이지와
              이메일로 요청할 수 있습니다.
            </p>
          </Card>
        </Section>

        <p className="pt-2 text-caption leading-relaxed text-(--color-ink-soft)">
          이 방침이 바뀌면 이 페이지에 최종 수정일과 함께 올립니다. 중요한 변경은 앱 안에서도
          알립니다.
        </p>
      </main>
    </>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="pb-6">
      <SectionTitle>{title}</SectionTitle>
      {children}
    </section>
  );
}

function Table({ rows }: { rows: [string, string][] }) {
  return (
    <Card className="divide-y divide-(--color-line) p-0">
      {rows.map(([what, why]) => (
        <div key={what} className="px-4 py-2.5">
          <p className="text-meta">{what}</p>
          <p className="pt-0.5 text-caption leading-relaxed text-(--color-ink-soft)">{why}</p>
        </div>
      ))}
    </Card>
  );
}

function Note({ children }: { children: React.ReactNode }) {
  return (
    <p className="mt-2 rounded-(--radius-control) bg-(--color-muted) px-3.5 py-2.5 text-caption leading-relaxed">
      {children}
    </p>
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
