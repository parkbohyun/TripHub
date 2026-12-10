/** 화면 전반에서 재사용하는 최소 단위들. 서버·클라이언트 양쪽에서 쓸 수 있게 순수하게 둔다. */

import Link from 'next/link';
import { avatarColor } from '@/lib/avatar-color';
import { Icon, type IconName } from './icons';

export function Card({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`rounded-(--radius-card) border border-(--color-line) bg-(--color-card) p-4 shadow-(--shadow-card) ${className}`}
    >
      {children}
    </div>
  );
}

/* ────────────────────────────── 버튼 ───────────────────────────── */

/**
 * 포커스 링. `Button` 이 쓰고, 버튼으로 바꾸면 어색한 것들도 가져다 쓴다 —
 * 체크박스, 수량 ±, 카드 전체를 덮는 탭 영역. 생김새는 달라도 **키보드로 도달한다는 점은
 * 같다.** 색·여백은 각자 가져가고 포커스 표시만 공유한다. 포커스가 없는 조작 지점이
 * 하나라도 남으면 키보드·스위치 사용자는 거기서 막힌다.
 *
 * `ring` 이 아니라 `outline` 인 이유: ring 은 box-shadow 라서 그림자 토큰과 충돌하고,
 * outline 은 레이아웃을 밀지 않는다. `focus-visible` 이므로 마우스 클릭에는 나타나지 않는다.
 */
export const FOCUS_RING =
  'outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-focus)';

export type ButtonVariant =
  | 'primary'
  | 'secondary'
  | 'tonal'
  | 'ghost'
  | 'link'
  | 'danger'
  | 'danger-outline'
  | 'danger-solid';
export type ButtonSize = 'sm' | 'md' | 'lg';
/** 일시적 피드백 상태. `error`·`success` 는 누른 결과를 **버튼 자리에서** 알려준다. */
export type ButtonState = 'idle' | 'loading' | 'error' | 'success';

/**
 * 모든 화면이 쓰는 단 하나의 버튼.
 *
 * **왜 컴포넌트로 묶는가**: 전에는 버튼마다 클래스를 손으로 적었다. 그 결과
 * `focus-visible` 이 **한 곳도 없었고**(키보드·스위치 접근성 전무), 눌림 상태도 없었고,
 * 비활성은 `disabled:opacity-50` 을 기억한 곳만 적용돼 있었다. 상태를 눈으로 맞추는 건
 * 처음엔 되지만 화면이 늘면 반드시 어긋난다 — 그래서 **상태를 타입으로** 만든다.
 *
 * 9개 상태를 전부 여기서 책임진다:
 *  기본 / 호버 / 눌림 / 포커스 / 비활성 / 로딩 / 오류 / 성공 / 선택됨
 *
 * 눌림은 **모든 변형이 같은 방식**(살짝 눌리는 축소)이다. 변형마다 다른 색으로 표현하면
 * 네 종류 × 아홉 상태를 따로 기억해야 하고, 그게 지금의 어긋남을 만든 원인이다.
 */
export function Button({
  children,
  variant = 'secondary',
  size = 'md',
  state = 'idle',
  selected = false,
  block = false,
  loadingLabel,
  className = '',
  disabled,
  type = 'button',
  ...rest
}: Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & {
  children: React.ReactNode;
  variant?: ButtonVariant;
  size?: ButtonSize;
  state?: ButtonState;
  /** 토글·필터처럼 "지금 고른 것" 을 표시해야 하는 버튼 */
  selected?: boolean;
  /** 폭을 꽉 채운다 (`w-full`) */
  block?: boolean;
  /** 로딩 중 글자를 바꾼다. 없으면 글자를 두고 스피너만 앞에 붙인다. */
  loadingLabel?: string;
}) {
  const loading = state === 'loading';
  return (
    <button
      // 네이티브 기본값은 `submit` 이다. 폼 안의 보조 버튼이 폼을 제출해 버리는 사고가
      // 실제로 잦아서 기본을 `button` 으로 둔다 — 제출 버튼은 명시적으로 적는다.
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      // 선택 상태는 색만으로 표현하면 스크린리더에 전달되지 않는다
      aria-pressed={selected || undefined}
      className={[
        BUTTON_BASE,
        BUTTON_SIZE[size],
        buttonTone({ variant, state, selected }),
        block ? 'w-full' : '',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      {...rest}
    >
      {loading && <Spinner />}
      {loading && loadingLabel ? loadingLabel : children}
    </button>
  );
}

/**
 * 버튼처럼 보이는 **링크.** 생김새는 `Button` 과 같은 표(`BUTTON_*`)에서 가져온다.
 *
 * `Button` 으로 대신할 수 없다 — 그건 `<button>` 이고, 주소를 여는 것은 링크여야 한다
 * (가운데 클릭·새 탭·링크 복사가 되고, 보조기기가 "링크" 로 읽는다). 반대로 클래스
 * 문자열을 호출부에서 손으로 적는 것도 안 된다: `danger-outline` 주석에 적힌 사고가
 * 그렇게 생겼다 — 세 곳 중 한 곳에서 규칙이 빠졌고 아무도 몰랐다.
 *
 * **상태 관련 props 를 받지 않는다.** 링크에는 로딩·오류·선택됨이 없다. 있는 척하면
 * `aria-busy` 가 붙은 링크처럼 뜻이 없는 것이 생긴다.
 */
export function ButtonLink({
  children,
  href,
  variant = 'secondary',
  size = 'md',
  block = false,
  className = '',
  ...rest
}: Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, 'children' | 'href'> & {
  children: React.ReactNode;
  href: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  block?: boolean;
}) {
  return (
    <Link
      href={href}
      className={[
        BUTTON_BASE,
        BUTTON_SIZE[size],
        BUTTON_VARIANT[variant],
        block ? 'w-full' : '',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      {...rest}
    >
      {children}
    </Link>
  );
}

/**
 * 색 계열을 **딱 하나만** 고른다.
 *
 * 전에는 variant 클래스에 오류/성공 클래스를 덧붙였다. 그러면 `text-white`(primary)와
 * `text-(--color-minus)`(오류)가 한 요소에 같이 붙고, 어느 쪽이 이기는지는 클래스 속성의
 * 순서가 아니라 **생성된 CSS 파일 안의 순서**가 정한다 — 즉 Tailwind 가 클래스를 어떤 순서로
 * 내보내느냐에 따라 결과가 바뀐다. 상태를 배타적으로 고르면 그 불확실성이 사라진다.
 *
 * 우선순위: 오류·성공(방금 벌어진 일) > 선택됨(지속 상태) > 기본
 */
function buttonTone(a: {
  variant: ButtonVariant;
  state: ButtonState;
  selected: boolean;
}): string {
  if (a.state === 'error') {
    return 'border border-(--color-minus) bg-(--color-minus)/10 text-(--color-minus)';
  }
  if (a.state === 'success') {
    return 'border border-(--color-plus) bg-(--color-plus)/10 text-(--color-plus)';
  }
  return a.selected ? BUTTON_SELECTED[a.variant] : BUTTON_VARIANT[a.variant];
}

const BUTTON_BASE = [
  'inline-flex shrink-0 items-center justify-center gap-1.5 font-semibold',
  /**
   * 바꿀 속성을 **이름으로 적는다.** `transition-all` 로 두면 폭·높이까지 전환돼
   * 글자 수가 바뀔 때 버튼이 출렁인다.
   *
   * 150ms + `--ease-out`: 누른 직후 바로 움직여야 "받았다" 로 읽힌다. `ease-in` 은
   * 그 순간에 아무 일도 안 일어나서 같은 시간인데도 굼떠 보인다.
   */
  'transition-[color,background-color,border-color,filter,transform] duration-150 ease-(--ease-out)',
  // 눌림 — 터치에서는 색보다 확실한 신호다. 모든 변형이 같은 방식으로 눌린다.
  'active:scale-[0.97]',
  FOCUS_RING,
  'disabled:cursor-not-allowed disabled:opacity-50 disabled:active:scale-100',
].join(' ');

/**
 * `min-h-11`(44px)이 전부에 붙는 이유: 손가락이 닿는 것의 최소 크기다.
 * `sm` 은 글자·여백만 보면 32px 이라 목록 카드마다 붙는 `수정`·`삭제` 가 전부 그 아래였다.
 * 높이만 보장하고 **글자 크기는 그대로** 둔다 — 작아 보이되 누르기는 쉬운 쪽이 맞다.
 */
const BUTTON_SIZE: Record<ButtonSize, string> = {
  sm: 'min-h-11 rounded-(--radius-chip) px-3 py-2 text-caption',
  md: 'min-h-11 rounded-(--radius-control) px-4 py-3 text-body',
  lg: 'min-h-12 rounded-(--radius-control) px-5 py-3.5 text-body',
};

const BUTTON_VARIANT: Record<ButtonVariant, string> = {
  /**
   * 글자색이 `text-white` 가 아니라 `--color-on-brand` 인 이유: 다크 모드에서 브랜드색은
   * **밝아진다**(어두운 바탕 위에서 글자로 읽혀야 하므로). 그 밝은 색을 바탕으로 쓰는 이 버튼에
   * 흰 글자를 얹으면 2.27:1 이 나왔다 — 주요 버튼이 사실상 안 읽혔다.
   * `--color-on-brand` 는 라이트에서 흰색, 다크에서 어두운 잉크로 **뒤집힌다.**
   */
  primary: 'bg-(--color-brand) text-(--color-on-brand) hover:brightness-110',
  secondary:
    'border border-(--color-line) bg-(--color-card) hover:bg-(--color-muted) shadow-(--shadow-card)',
  /**
   * 칩·세그먼트 — 테두리 없이 연한 바탕. 여러 개가 나란히 붙는 자리(테마 선택, 이모지,
   * 필터)에 쓴다. 테두리를 주면 선이 두 겹으로 겹쳐 보여 지저분하다.
   */
  tonal: 'bg-(--color-muted) font-medium text-(--color-ink-soft) hover:brightness-95',
  // 보조 동작 — 테두리가 없어 무게가 가볍다 (취소·닫기)
  ghost: 'font-medium text-(--color-ink-soft) hover:bg-(--color-muted)',
  /**
   * 글자만 있는 동작 — "전체 선택", "자세히" 처럼 문단·헤더 옆에 붙는 것들.
   * `ghost` 와 다른 점은 **브랜드색** 이라 눌릴 것으로 읽힌다는 것이다.
   */
  link: 'font-medium text-(--color-brand-ink) hover:underline',
  /**
   * 위험 동작 — **테두리가 없는 게 기본**이다. 목록 카드마다 붙는 작은 `삭제` 가 압도적으로
   * 많고, 거기에 빨간 테두리를 두르면 화면이 경고판이 된다. 무게가 필요한 자리는
   * `danger-outline` 이다 (아래).
   *
   * `ghost` 에 빨간 글자를 얹는 식으로 만들지 않는 이유: `text-…` 가 두 개 붙으면 어느 쪽이
   * 이기는지는 생성된 CSS 순서가 정한다 — `buttonTone` 주석과 같은 문제다.
   */
  danger: 'font-medium text-(--color-minus) hover:bg-(--color-minus)/10',
  /**
   * 위험 동작이되 **버튼으로 보여야 하는** 자리 — 전체 폭으로 홀로 서거나, `secondary` 와
   * 한 카드 안에 나란히 놓이는 것들(모든 기기에서 로그아웃, 계정 삭제 1단계, 여행 삭제).
   *
   * **왜 variant 인가.** 원래 처방은 "필요한 자리에서만 `className` 으로 테두리를 더한다"
   * 였다. 그 처방이 세 호출부 중 **한 곳에서 빠졌고**(설정의 `모든 기기에서 로그아웃`),
   * 나머지 둘은 같은 클래스 문자열을 손으로 베껴 쓰고 있었다. 호출부가 기억해야 하는 규칙은
   * 샌다 — 그래서 이름을 준다. 설정 화면에서 `이 기기에서 로그아웃`(테두리 + 그림자)과
   * `모든 기기에서 로그아웃`(아무 chrome 없음)이 같은 카드 안에 나란히 있었고, 둘째는
   * 버튼이 아니라 빨간 글씨 한 줄로 읽혔다. 기기를 잃어버렸을 때 눌러야 하는 것이
   * 누를 것으로 안 보이는 건 결함이다.
   *
   * **테두리가 `/70` 인 이유 — 계산해서 정했다.** 컨트롤 경계는 WCAG 1.4.11 의 3:1 대상이다
   * (§1 "경계도 역할이 두 개다"). 눈으로 고른 `/40` 은 카드 바탕 위에서 **2.02:1** 로 미달이고,
   * `/60` 도 라이트에서 2.99:1 로 아슬하게 모자란다. `/70` 이 라이트·다크 × 카드·페이지·muted
   * 여섯 조합 전부에서 3:1 을 넘는 첫 값이다 (`contrast.test.ts` 가 확인한다).
   *
   * 100% 로 두지 않는 이유는 무게가 아니라 **충돌**이다: `buttonTone` 의 `error` 상태가
   * 꽉 찬 빨간 테두리 + `/10` 바탕이라, 같은 모양이 되면 "위험한 버튼" 과 "방금 실패한 버튼" 이
   * 구별되지 않는다.
   */
  'danger-outline':
    'border border-(--color-minus)/70 bg-(--color-card) font-medium text-(--color-minus) hover:bg-(--color-minus)/10',
  /**
   * **되돌릴 수 없는** 동작 하나에만 쓴다 (여행 영구 삭제, 계정 삭제).
   * 빨간 글자 버튼이 화면에 여럿 있는데 그중 진짜 끝인 것을 같은 무게로 두면 구분되지 않는다.
   * 여기도 `className` 으로 색을 덮지 않고 변형을 따로 둔다 — 색을 두 번 적으면
   * 어느 쪽이 이기는지가 생성된 CSS 순서에 달린다.
   */
  'danger-solid': 'bg-(--color-minus) text-(--color-on-minus) hover:brightness-110',
};

/**
 * 선택됨 — 테두리까지 브랜드색으로 바꾼다. 배경만 연하게 바꾸면 다크 모드에서
 * 선택/미선택 차이가 거의 보이지 않는다(둘 다 어두운 회색이다).
 */
const BUTTON_SELECTED: Record<ButtonVariant, string> = {
  primary: 'bg-(--color-brand) text-(--color-on-brand) brightness-110',
  secondary: 'border border-(--color-brand) bg-(--color-brand-soft) text-(--color-brand-ink)',
  tonal: 'bg-(--color-brand-soft) font-semibold text-(--color-brand-ink)',
  ghost: 'bg-(--color-brand-soft) text-(--color-brand-ink)',
  link: 'font-semibold text-(--color-brand-ink) underline',
  danger: 'border border-(--color-minus) bg-(--color-minus)/10 text-(--color-minus)',
  // 토글로 쓰이지 않는 변형이다 — `danger` 와 같은 선택 표시를 쓴다
  'danger-outline': 'border border-(--color-minus) bg-(--color-minus)/10 text-(--color-minus)',
  'danger-solid': 'bg-(--color-minus) text-(--color-on-minus) brightness-110',
};

/** 로딩 표시. `aria-hidden` — 상태는 `aria-busy` 가 이미 전달한다. */
function Spinner() {
  return (
    <svg
      className="animate-spin"
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2" />
      <path
        d="M8 1.5A6.5 6.5 0 0 1 14.5 8"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * 입력칸 공통 클래스.
 *
 * 포커스를 버튼과 **다르게** 테두리 색으로 표현한다. 입력칸은 포커스가 글자를 치는 동안
 * 계속 유지되는데, 그 내내 바깥 링이 떠 있으면 읽기를 방해한다. 반대로 버튼의 포커스는
 * 순간적이라 링이 적합하다 — 같은 상태라도 쓰임이 다르면 표현이 달라야 한다.
 */
export const INPUT_CLASS =
  'w-full rounded-(--radius-control) border border-(--color-control-line) bg-(--color-card) px-3.5 py-3 text-input outline-none focus:border-(--color-brand)';

/**
 * 금액 입력칸 — **폼이 묻는 것이 금액일 때** 쓴다 (지출·술자리 정산·보낸 돈·회비).
 *
 * 글자가 24px 인 이유는 `DESIGN.md` §0 과 같다 — 이 제품이 다루는 값이 금액이고,
 * 폼에서도 그 값이 주인공이어야 한다. 오른쪽 정렬 + `tnum` 은 자릿수가 늘어도
 * 숫자가 제자리에서 자라게 한다.
 *
 * 전에는 이 문자열이 **세 곳에 손으로 복사**돼 있었고(`expense` · `drink` · `settle`),
 * 그중 하나는 `py-3` 으로 혼자 어긋나 있었다. 회비 금액만 `INPUT_CLASS`(16px)를 써서
 * 같은 화면의 금액 입력 두 개가 8px 달랐다.
 */
export const AMOUNT_INPUT_CLASS =
  'w-full rounded-(--radius-control) border border-(--color-control-line) bg-(--color-card) px-3.5 py-4 text-right text-amount font-bold tnum outline-none focus:border-(--color-brand)';

/** 값이 잘못된 입력칸 — 테두리로 알린다(문구는 입력칸 바로 아래에 따로 적는다) */
export const INPUT_CLASS_ERROR =
  'w-full rounded-(--radius-control) border border-(--color-minus) bg-(--color-card) px-3.5 py-3 text-input outline-none focus:border-(--color-minus)';

/* ────────────────────────────── 아바타 ───────────────────────────── */

/**
 * 프로필 사진. 없으면 **이름의 첫 글자**로 대체한다.
 *
 * 왜 공통 이모지(🙂)가 아니라 글자인가: 멤버 목록은 여러 명이 세로로 쌓이는 자리다.
 * 사진 없는 사람이 둘 이상이면 똑같은 얼굴이 반복돼 누가 누구인지 구분에 도움이 되지 않는다.
 * 글자는 최소한 다르다. (설정 화면처럼 **한 명만** 보이는 자리는 이모지로도 충분하다)
 *
 * 색은 userId 해시로 고정한다 — 다시 열어도, 다른 멤버가 봐도 같은 색이어야 사람을
 * 색으로 기억할 수 있다. 무작위로 고르면 그 기억이 매번 깨진다.
 */
export function Avatar({
  src,
  name,
  userId,
  size = 32,
  className = '',
}: {
  src?: string | null;
  /** 사진이 없을 때 첫 글자를 따올 이름 */
  name: string;
  /** 색을 고정하는 키. 없으면 이름으로 대신한다. */
  userId?: string;
  size?: number;
  className?: string;
}) {
  const box = { width: size, height: size };

  if (src) {
    return (
      // next/image 최적화를 끄고 있어 img 를 그대로 쓴다 (설정 화면과 같은 이유)
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={src}
        // 이름은 옆에 글자로 이미 있다 — 읽어주면 같은 이름을 두 번 듣는다
        alt=""
        width={size}
        height={size}
        style={box}
        className={`shrink-0 rounded-full object-cover ${className}`}
      />
    );
  }

  const initial = [...name.trim()][0] ?? '?';
  return (
    <span
      aria-hidden="true"
      style={{ ...box, backgroundColor: avatarColor(userId ?? name) }}
      className={`flex shrink-0 items-center justify-center rounded-full font-semibold text-white ${className}`}
    >
      <span style={{ fontSize: Math.round(size * 0.42) }}>{initial}</span>
    </span>
  );
}

/* ────────────────────────────── 스켈레톤 ───────────────────────────── */

/**
 * 로딩 자리 표시. **실제 콘텐츠와 같은 높이**로 두는 것이 핵심이다 —
 * 작게 깔아두면 데이터가 들어온 순간 화면이 밀려 눌리던 버튼이 도망간다.
 *
 * `aria-hidden` 인 이유: 스크린리더에 "빈 상자 여섯 개" 를 읽어줄 이유가 없다.
 * 로딩 사실은 감싸는 쪽이 `aria-busy` 로 알린다.
 */
export function Skeleton({ className = '' }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`animate-pulse rounded-(--radius-chip) bg-(--color-muted) ${className}`}
    />
  );
}

/** 카드 한 장 분량의 스켈레톤 — 목록 화면이 공통으로 쓴다 */
export function SkeletonCard() {
  return (
    <div className="rounded-(--radius-card) border border-(--color-line) bg-(--color-card) p-4">
      <div className="flex items-center gap-3">
        <Skeleton className="h-9 w-9 rounded-full" />
        <div className="flex-1 space-y-2">
          <Skeleton className="h-3.5 w-2/5" />
          <Skeleton className="h-3 w-3/5" />
        </div>
        <Skeleton className="h-4 w-16" />
      </div>
    </div>
  );
}

/** 목록 화면용 — `aria-busy` 로 "지금 불러오는 중" 을 한 번만 알린다 */
export function SkeletonList({ rows = 3 }: { rows?: number }) {
  return (
    <div role="status" aria-busy="true" aria-label="불러오는 중" className="space-y-2.5">
      {Array.from({ length: rows }, (_, i) => (
        <SkeletonCard key={i} />
      ))}
    </div>
  );
}

export function SectionTitle({
  children,
  action,
}: {
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex items-end justify-between px-1 pb-2">
      <h2 className="text-meta font-semibold tracking-tight text-(--color-ink-soft)">
        {children}
      </h2>
      {action}
    </div>
  );
}

/**
 * 빈 상태. 아이콘은 **연하게** 둔다 — 여기서 읽어야 할 것은 "무엇을 하면 되는지" 이지
 * 그림이 아니다. 전에는 32px 짜리 총천연색 이모지라 안내 문구보다 먼저 보였다.
 */
export function Empty({ icon, children }: { icon: IconName; children: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 py-10 text-center">
      <Icon name={icon} size={28} className="text-(--color-ink-soft) opacity-60" />
      <p className="text-body leading-relaxed text-(--color-ink-soft)">{children}</p>
    </div>
  );
}

/**
 * 금액 자리의 크기. **호출부가 픽셀을 고르지 못하게** 역할로만 받는다.
 *
 * 전에는 `className` 으로 크기를 넘겼고, 그 결과 정산 결과가 `text-2xl`, 같은 금액이
 * 목록에서는 14px 이었다 — 이 제품이 내놓는 답(README "무엇이 다른가" 1·2항)이
 * 메타데이터와 같은 무게로 놓였다. `Button` 과 같은 이유로 타입으로 만든다.
 *
 *   inline : 문장 안에 섞여 나오는 금액 ("총 1,519,000 · 내 부담 403,500")
 *   list   : 목록 행 오른쪽의 금액 — 그 행에서 가장 먼저 읽혀야 한다
 *   hero   : 화면이 내놓는 결론. **화면당 하나만** 쓴다
 */
export type MoneySize = 'inline' | 'list' | 'hero';

const MONEY_SIZE: Record<MoneySize, string> = {
  inline: '',
  /**
   * 목록 행의 금액은 **같은 행의 제목(`text-body`)보다 한 단계 크다** — 그래야 행에서 먼저
   * 읽힌다. `text-amount`(24px)까지 키우지 않는 이유: 목록 행은 제목+메타 두 줄이라
   * 24px 를 넣으면 금액이 행을 눌러 버리고, 목록이 "금액의 나열" 로만 보인다.
   */
  list: 'text-title font-semibold',
  hero: 'text-display font-bold tracking-tight',
};

/** 금액 — 부호에 따라 색을 준다. 받을 돈/보낼 돈을 색으로 먼저 읽게 한다. */
export function Money({
  minor,
  currency,
  signed = false,
  size = 'inline',
  className = '',
}: {
  minor: number;
  currency: string;
  signed?: boolean;
  size?: MoneySize;
  className?: string;
}) {
  const color =
    !signed || minor === 0
      ? ''
      : minor > 0
        ? 'text-(--color-plus)'
        : 'text-(--color-minus)';
  const prefix = signed && minor > 0 ? '+' : '';
  return (
    <span className={`tnum ${MONEY_SIZE[size]} ${color} ${className}`}>
      {prefix}
      {formatMinor(minor, currency)}
    </span>
  );
}

/**
 * 내 정산 결론 — **여행 홈과 정산 탭이 같은 컴포넌트를 쓴다.**
 *
 * 전에는 여행 홈에만 있었다. 그래서 홈에서 `보낼 돈 −369,500` 을 32px 로 보고
 * `정산 보기` 를 눌러 들어가면 **그 숫자가 사라지고** 15px 금액 목록이 나왔다 —
 * 들어갈수록 정보가 줄어들었다. 두 화면이 각자 그리면 같은 숫자를 다르게 그리게 되고,
 * 그때 어느 쪽이 맞는지는 사용자가 판단해야 한다.
 *
 * `hero` 는 **화면당 하나**다(`MoneySize` 주석). 이 카드를 쓴 화면은 다른 곳에
 * `hero` 를 쓰지 않는다.
 */
export function SettlementSummary({
  net,
  total,
  average,
  myPaid,
  currency,
  note,
}: {
  /** 내 순잔액. 양수 = 받을 돈, 음수 = 보낼 돈 */
  net: number;
  total: number;
  average: number;
  myPaid: number;
  currency: string;
  /** 반올림 단위 안내 등 — 화면마다 덧붙일 말이 다르다 */
  note?: string;
}) {
  return (
    <Card>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-body text-(--color-ink-soft)">
          {net > 0 ? '받을 돈' : net < 0 ? '보낼 돈' : '정산 완료'}
        </span>
        <Money minor={net} currency={currency} signed size="hero" />
      </div>
      <dl className="mt-3 grid grid-cols-3 gap-2 border-t border-(--color-line) pt-3 text-center">
        <Stat label="총 지출" value={total} currency={currency} />
        <Stat label="1인 평균" value={average} currency={currency} />
        <Stat label="내가 낸 돈" value={myPaid} currency={currency} />
      </dl>
      {note && <p className="pt-2 text-center text-caption text-(--color-ink-soft)">{note}</p>}
    </Card>
  );
}

function Stat({ label, value, currency }: { label: string; value: number; currency: string }) {
  return (
    <div>
      <dt className="text-caption text-(--color-ink-soft)">{label}</dt>
      <dd className="text-body font-semibold">
        <Money minor={value} currency={currency} />
      </dd>
    </div>
  );
}

const DECIMALS: Record<string, number> = { KRW: 0, JPY: 0, VND: 0 };

/** money.ts 의 formatAmount 와 같은 규칙 — 클라이언트 번들을 얇게 유지하려고 따로 둔다 */
export function formatMinor(minor: number, currency: string): string {
  const d = DECIMALS[currency.toUpperCase()] ?? 2;
  const sign = minor < 0 ? '-' : '';
  const abs = Math.abs(minor);
  const scale = 10 ** d;
  const int = Math.floor(abs / scale).toLocaleString('ko-KR');
  if (d === 0) return `${sign}${int}`;
  return `${sign}${int}.${String(abs % scale).padStart(d, '0')}`;
}

export const CATEGORY_LABEL: Record<string, string> = {
  food: '식사',
  drink: '음료',
  stay: '숙박',
  move: '이동',
  ticket: '입장·티켓',
  shop: '쇼핑',
  etc: '기타',
};

/**
 * 분류 아이콘. 이모지가 아니라 **이름**이다 — 그리는 건 `Icon` 이 한다.
 *
 * 전에는 `etc` 만 `•` 였다. 다른 여섯 개는 총천연색 이모지인데 혼자 점이라,
 * 같은 자리에 오는데도 무게가 전혀 달랐다. 이제 일곱 개가 같은 선 굵기로 그려진다.
 */
export const CATEGORY_ICON: Record<string, IconName> = {
  food: 'utensils',
  drink: 'coffee',
  stay: 'bed',
  move: 'bus',
  ticket: 'ticket',
  shop: 'shoppingBag',
  etc: 'dot',
};

export const KIND_LABEL: Record<string, string> = {
  move: '이동',
  stay: '숙박',
  eat: '식사',
  see: '관광',
  play: '놀기',
  etc: '기타',
};

export const KIND_ICON: Record<string, IconName> = {
  move: 'bus',
  stay: 'bed',
  eat: 'utensils',
  see: 'camera',
  play: 'sparkles',
  etc: 'dot',
};

/**
 * **예약 종류** — 위의 일정 종류와 다른 목록이다 (`booking_kind` enum).
 *
 * 예약 화면과 일정 화면이 **같은 목록을 써야 한다** (0022): 일정에서 적은 예약은
 * 예약 탭에 그대로 나오므로, 두 화면이 라벨이나 아이콘을 따로 들고 있으면 같은
 * 예약이 화면마다 다른 이름으로 보인다.
 */
export const BOOKING_KINDS = [
  { value: 'stay', label: '숙소', icon: 'bed' },
  { value: 'flight', label: '항공', icon: 'plane' },
  { value: 'train', label: '기차', icon: 'train' },
  { value: 'bus', label: '버스', icon: 'bus' },
  { value: 'car', label: '렌터카', icon: 'car' },
  { value: 'ticket', label: '티켓', icon: 'ticket' },
  { value: 'etc', label: '기타', icon: 'dot' },
] as const satisfies readonly { value: string; label: string; icon: IconName }[];

export type BookingKindValue = (typeof BOOKING_KINDS)[number]['value'];

export const BOOKING_KIND_MAP: Record<
  string,
  { value: string; label: string; icon: IconName } | undefined
> = Object.fromEntries(BOOKING_KINDS.map((k) => [k.value, k]));
