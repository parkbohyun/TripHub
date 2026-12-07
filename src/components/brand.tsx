/**
 * 브랜드 마크.
 *
 * ## 왜 바뀌었나 — 마크가 두 벌이면 둘 다 틀린다
 *
 * 전에는 여기에 **똑같이 나뉜 고리 세 조각**이 있었다. 그 논증은 지금 읽어도 설득력이
 * 있었다 — 돈을 나누고(조각), 나눈 결과가 어긋나지 않게 맞춘다(닫힌 원). 문제는
 * `scripts/gen-icons.mjs` 가 **정반대로 결정했다**는 것이다: 스토어·홈 화면·파비콘에
 * 배포된 앱 아이콘은 여행가방 + 금화다.
 *
 * 둘 다 혼자서는 말이 되는데 같이 쓰면 둘 다 틀린다. 홈 화면에서 가방 아이콘을 눌러
 * 들어온 사용자가 상단 바에서 고리를 본다. 두 벌을 유지하는 한 한쪽을 고칠 때마다
 * 반대쪽이 어긋난다 — 토큰이 두 곳에 있을 때와 같은 구조의 문제다.
 *
 * **배포된 PNG 쪽으로 통일한다.** 앱 아이콘은 사용자가 매일 보고 손가락으로 누르는
 * 그림이고 스토어 자산으로 이미 나가 있다. 상단 바 쪽이 바뀌는 비용이 훨씬 싸다.
 *
 * ## 좌표의 원본
 *
 * `scripts/gen-icons.mjs` 의 512 그리드 도형에 `24/512 = 0.046875` 를 곱한 값이다.
 * **그 파일이 원본이고 여기는 사본이다.** 색이 두 곳에 적히므로 `design-tokens.test.ts` 가
 * 두 값이 같은지 직접 비교한다 — 적어야 하는 값이라고 틀려도 되는 건 아니다.
 *
 * PNG 를 `<img>` 로 쓰지 않는 이유: 18px 자리에 192px PNG 를 줄이면 뭉개지고, 요청이
 * 하나 더 생긴다. 이 마크는 상단 바에 항상 있다.
 */

/** `scripts/gen-icons.mjs` 의 `BRAND` 와 같은 값이어야 한다 (테스트가 확인한다) */
const BRAND = '#3b6fd4';
/** `scripts/gen-icons.mjs` 의 `GOLD` 와 같은 값이어야 한다 */
const GOLD = '#e8b552';
/** `scripts/gen-icons.mjs` 의 `WHITE` — 가방 본체 */
const WHITE = '#ffffff';

export function BrandMark({
  size = 24,
  className = '',
}: {
  size?: number;
  className?: string;
}) {
  /**
   * **작은 크기에서는 띠와 바퀴를 생략한다.**
   *
   * 18px 상단 바에 전체 도형을 넣고 렌더해 봤더니 띠가 1.4px 라 회색 줄무늬로 보이고
   * 바퀴는 점이 됐다 — 가방이 아니라 얼룩이었다. 생략하면 파란 타일 + 흰 가방 + 금화가
   * 분명하게 읽힌다. 작은 크기용 변형을 따로 두는 것은 아이콘 디자인의 표준 관행이고,
   * 20px 에서 못 그릴 디테일을 넣는 것은 없는 것만 못하다.
   */
  const detail = size >= 24;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      className={`shrink-0 ${className}`}
      aria-hidden="true"
    >
      <rect width="24" height="24" rx="5.25" fill={BRAND} />
      {/* 손잡이 */}
      <path
        d="M9.19 6.19V5.16a1.31 1.31 0 0 1 1.31-1.31h3a1.31 1.31 0 0 1 1.31 1.31v1.03"
        fill="none"
        stroke={WHITE}
        strokeWidth="1.22"
        strokeLinecap="round"
      />
      {/* 가방 본체 */}
      <rect x="4.88" y="6.19" width="14.25" height="11.81" rx="1.88" fill={WHITE} />
      {detail && (
        <>
          {/* 가방 띠 */}
          <rect x="8.25" y="6.19" width="1.41" height="11.81" fill={BRAND} opacity="0.35" />
          <rect x="14.34" y="6.19" width="1.41" height="11.81" fill={BRAND} opacity="0.35" />
          {/* 바퀴 */}
          <rect x="7.03" y="18.38" width="1.88" height="1.22" rx="0.61" fill={WHITE} />
          <rect x="10.78" y="18.38" width="1.88" height="1.22" rx="0.61" fill={WHITE} />
        </>
      )}
      {/*
        동전 (정산). 테두리는 작은 크기에서도 남긴다 — 그게 없으면 금화가 흰 가방에 붙어
        덩어리가 된다. 반면 안쪽 글자 획은 0.75 라 18px 에서 0.56 장치픽셀이 된다:
        띠·바퀴와 같은 이유로 생략한다.
      */}
      <circle cx="16.5" cy="16.69" r="3.38" fill={GOLD} stroke={BRAND} strokeWidth="0.94" />
      {detail && (
        <path
          d="M15.47 15.47h2.06M15.47 16.69h2.06M16.5 15.47v2.44"
          stroke={BRAND}
          strokeWidth="0.75"
          strokeLinecap="round"
          fill="none"
        />
      )}
    </svg>
  );
}

/**
 * 마크 + 글자. 로고가 쓰이는 자리는 전부 이걸 쓴다 — 간격과 굵기를 한 곳에서 정한다.
 *
 * 마크에 글자색 클래스를 주지 않는다: 더 이상 `currentColor` 를 따르지 않는다
 * (배포된 PNG 와 같은 고정 3색이다). 주면 아무 일도 안 하면서 다음 사람을 헷갈리게 한다.
 */
export function Wordmark({
  size = 'md',
  className = '',
}: {
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}) {
  const mark = size === 'lg' ? 30 : size === 'md' ? 22 : 18;
  const text =
    size === 'lg' ? 'text-heading' : size === 'md' ? 'text-title' : 'text-body';
  return (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      <BrandMark size={mark} />
      <span className={`${text} font-bold tracking-tight`}>TripHub</span>
    </span>
  );
}
