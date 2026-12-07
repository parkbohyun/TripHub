/**
 * 브랜드 마크.
 *
 * 전에는 `🧳` 이모지였다. 랜딩·로그인·상단 바에서 **제품을 대표하는 자리**에 플랫폼마다
 * 다른 그림이 들어갔고, OS 업데이트로 바뀔 수 있는 것을 로고로 쓴 셈이었다.
 *
 * ## 무엇을 그렸나
 *
 * **똑같이 나뉜 고리.** 세 조각이 같은 크기로 끊겨 원을 이룬다.
 *
 * 이 제품이 하는 말이 그것이다 — 여럿이 쓴 돈을 나누고(조각), 나눈 결과가 어긋나지 않게
 * 맞춘다(닫힌 원). README "무엇이 다른가" 의 1·2항(계산 근거를 보여준다 · 송금 횟수를
 * 최소로)이 둘 다 "깔끔하게 떨어진다" 로 모이는데, 그 성질을 형태로 둔 것이다.
 *
 * 여행 가방·비행기 같은 "여행" 기호를 쓰지 않은 이유: 이 앱에서 여행은 **그릇**이고
 * 실제로 하는 일은 정산이다. 모임(`kind: 'drink'`)은 여행이 아예 없이도 만들어진다.
 *
 * 조각은 `currentColor` 라 부모 글자색을 따른다 — 테마·상태에 저절로 맞는다.
 */
export function BrandMark({
  size = 24,
  className = '',
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      className={`shrink-0 ${className}`}
      aria-hidden="true"
    >
      {/*
        반지름 8 의 원 위에서 80도씩 세 조각, 사이는 40도씩 비운다.
        끝을 둥글려 작은 크기(상단 바 18px)에서도 조각이 뭉개지지 않게 한다.

        처음에는 간격을 20도로 뒀는데 **그려놓고 보니 그냥 원이었다.** 둥근 끝이
        선 굵기의 절반(≈11도)씩 양쪽으로 튀어나와 간격을 거의 다 먹었기 때문이다.
        40도로 벌려야 조각 사이가 실제로 보인다 — 나뉘어 있다는 게 이 마크의 전부다.
      */}
      <g fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
        <path d="M12 4A8 8 0 0 1 19.88 10.61" />
        <path d="M18.93 16A8 8 0 0 1 9.26 19.52" />
        <path d="M5.07 16A8 8 0 0 1 6.86 5.87" />
      </g>
    </svg>
  );
}

/**
 * 마크 + 글자. 로고가 쓰이는 자리는 전부 이걸 쓴다 — 간격과 굵기를 한 곳에서 정한다.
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
      <BrandMark size={mark} className="text-(--color-brand-ink)" />
      <span className={`${text} font-bold tracking-tight`}>TripHub</span>
    </span>
  );
}
