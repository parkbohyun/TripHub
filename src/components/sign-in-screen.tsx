import Link from 'next/link';
import { BrandMark } from './brand';
import { SignInPanel } from './sign-in-panel';

/**
 * 로그인 전 화면 — **첫 화면(`/`)과 `/login` 이 같은 한 장을 쓴다.**
 *
 * ## 스크롤 없이 한 화면 (사용자 요청)
 *
 * 전에는 이 화면에 상단 바, 정산 예시 카드(`4명이 쓴 지출 12건 → 송금 3건`), 초대 링크
 * 안내, 심사용 입구까지 있었다. 다 합치면 로그인하려는 사람이 **버튼을 보려고 스크롤을
 * 해야 했다.** 로그인 화면에서 해야 할 일은 하나뿐이므로, 그 하나가 처음부터 다 보이게
 * 남길 것만 남겼다:
 *
 * | 뺀 것 | 왜 |
 * |---|---|
 * | 상단 바 | 로고가 `/` 로 가는 링크인데 여기가 이미 `/` 다. 테마 토글은 설정에 있다 |
 * | 정산 예시 카드 | 제품 설명이다. 로그인하려고 온 사람에게는 가로막는 것이다 |
 * | 초대 링크 안내 | 초대 링크는 그냥 열면 `/i/<토큰>` 으로 간다 — 여기서 설명할 일이 아니다 |
 * | 심사용 입구 | `/login/email` 로 옮겼다 (`sign-in-panel.tsx` 주석의 경로) |
 *
 * ## `min-h-[100svh]` + `justify-center`
 *
 * `svh`(small viewport height)를 쓴다 — 모바일 브라우저의 주소창이 접혔다 펴져도 값이
 * 변하지 않아서, 스크롤할 때 화면이 덜컥거리지 않는다. 키보드가 올라와도 마찬가지다.
 * `min-h` 라서 글꼴이 아주 크거나 화면이 아주 작으면 **넘치는 대신 스크롤된다** —
 * 잘라내는 것보다 낫다.
 */
export function SignInScreen({
  inIOSApp,
  next,
  /** 로그인 실패 안내 — `/login` 만 넘긴다 (`?e=` · `?p=`) */
  notice,
}: {
  inIOSApp: boolean;
  next?: string;
  notice?: string | null;
}) {
  return (
    <main className="mx-auto flex min-h-[100svh] max-w-md flex-col justify-center gap-5 px-6 py-4">
      <div className="space-y-2.5">
        <BrandMark size={28} />
        {/*
          한 가지만 주장한다. 셋(일정·지출·정산)을 같은 무게로 늘어놓으면 무엇이 이 앱의
          쓸모인지가 흐려진다.
        */}
        <h1 className="text-display font-bold tracking-tight">
          복잡한 정산을
          <br />
          트립허브에서 한번에
        </h1>
        <p className="text-meta leading-relaxed text-(--color-ink-soft)">
          같이 일정을 짜고 지출을 넣어두면, 누가 누구에게 얼마를 보낼지까지 정리해 드립니다.
        </p>
      </div>

      {notice && (
        <p
          role="alert"
          className="rounded-(--radius-control) bg-(--color-brand-soft) px-4 py-3 text-meta text-(--color-ink)"
        >
          {notice}
        </p>
      )}

      <SignInPanel inIOSApp={inIOSApp} {...(next ? { next } : {})} />

      {/*
        로그인 전에도 읽을 수 있어야 한다 — 스토어 요건이고, 가입 전에 판단할 정보다.

        `서비스 소개`(`/about`)를 **맨 앞에** 둔다. 이 화면에는 제품 설명이 없어서, 무엇을
        하는 서비스인지 보려고 온 사람에게는 여기가 막다른 길이었다 (구글 OAuth 심사가
        지적한 것도 같은 것이다 — `app/about/page.tsx` 주석).
      */}
      <p className="text-center text-caption text-(--color-ink-soft)">
        <Link href="/about" className="underline">
          서비스 소개
        </Link>
        <span className="px-2 text-(--color-line)" aria-hidden>
          ·
        </span>
        <Link href="/privacy" className="underline">
          개인정보처리방침
        </Link>
        <span className="px-2 text-(--color-line)" aria-hidden>
          ·
        </span>
        <Link href="/support" className="underline">
          고객 지원
        </Link>
      </p>
    </main>
  );
}
