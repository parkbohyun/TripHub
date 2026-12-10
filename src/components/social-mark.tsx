/**
 * 소셜 로그인 브랜드 마크.
 *
 * ## 왜 `Icon` 에 넣지 않았나
 *
 * `components/icons.tsx` 는 **우리 아이콘**이다 — 선 굵기와 색(`currentColor`)을 한 곳에서
 * 맞춘다. 브랜드 마크는 정반대다: 색과 모양이 **남의 것**이고 우리가 고칠 수 없다.
 * 같은 파일에 두면 "아이콘 선 굵기를 1.75 로 통일" 같은 작업이 올 때 카카오 말풍선까지
 * 함께 바뀐다. 그래서 분리한다.
 *
 * ## 색은 각 브랜드의 가이드 값
 *
 * | | 바탕 | 마크 |
 * |---|---|---|
 * | 카카오 | `#FEE500` | `#191600` |
 * | 네이버 | `#03C75A` | 흰색 |
 * | 구글 | 흰색 + 테두리 | 4색 G |
 * | 애플 | 검정 | 흰색 |
 *
 * **바꾸면 안 된다.** 각 사의 로그인 버튼 가이드가 정한 값이고, 브랜드 색을 우리 토큰으로
 * 갈아 끼우면 심사에서 문제가 된다(구글·애플 모두 명시적으로 금지한다). 다크 모드에서도
 * 그대로 둔다 — 원형 바탕이 있으므로 어느 배경에서도 읽힌다.
 */

export type SocialProvider = 'kakao' | 'apple' | 'google' | 'naver';

export const SOCIAL_LABEL: Record<SocialProvider, string> = {
  kakao: '카카오',
  apple: 'Apple',
  google: '구글',
  naver: '네이버',
};

/**
 * 목적격 조사 — `카카오를` · `Apple을` · `구글을` · `네이버를`.
 *
 * 받침에 따라 달라지므로 **이름과 같은 자리에 적어 둔다.** 전에는 문장이 프로바이더마다
 * 따로 적혀 있어서 조사가 맞았는데, 이름을 변수로 끼워 넣는 순간 `구글를` 가 나온다.
 * 프로바이더를 더할 때 이 표도 함께 채워야 한다는 것이 타입으로 강제된다.
 *
 * `~로` 는 표가 필요 없다 — 넷 모두 받침이 없거나 `ㄹ` 이라 `카카오로`·`Apple로`·
 * `구글로`·`네이버로` 가 전부 맞다.
 */
export const SOCIAL_OBJECT_PARTICLE: Record<SocialProvider, '를' | '을'> = {
  kakao: '를',
  apple: '을',
  google: '을',
  naver: '를',
};

/** 원형 버튼의 지름. 버튼과 마크가 같은 값을 보게 한 곳에 둔다 */
export const SOCIAL_BUTTON_PX = 56;

/** 바탕색 · 테두리 — 버튼 쪽에서 쓴다 */
export const SOCIAL_SKIN: Record<SocialProvider, string> = {
  kakao: 'bg-[#FEE500]',
  naver: 'bg-[#03C75A]',
  apple: 'bg-black',
  /**
   * 구글만 **테두리가 필요하다.** 흰 바탕이라 라이트 모드에서 원의 경계가 사라진다 —
   * 구글 가이드도 흰 버튼에 `#DADCE0` 테두리를 요구한다.
   */
  google: 'bg-white border border-[#DADCE0]',
};

export function SocialMark({ provider, size = 24 }: { provider: SocialProvider; size?: number }) {
  if (provider === 'kakao') return <KakaoMark size={size} />;
  if (provider === 'naver') return <NaverMark size={size} />;
  if (provider === 'google') return <GoogleMark size={size} />;
  return <AppleMark size={size} />;
}

/** 카카오톡 말풍선 */
function KakaoMark({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M12 3C6.98 3 3 6.2 3 10.14c0 2.5 1.63 4.7 4.1 5.98-.18.65-.66 2.4-.76 2.77-.12.46.17.45.36.33.15-.1 2.4-1.63 3.37-2.29.63.09 1.27.14 1.93.14 5.02 0 9-3.2 9-7.14S17.02 3 12 3z"
        fill="#191600"
      />
    </svg>
  );
}

/**
 * 네이버 N.
 *
 * 20×20 격자의 공식 비율이다 — 왼쪽 세로획, 대각선, 오른쪽 세로획이 한 획으로 이어진다.
 * 바탕 초록 안에서 **위아래로 꽉 차는** 것이 네이버 로고의 모양이라 여백을 주지 않는다.
 */
function NaverMark({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true">
      <path d="M13.5 10.7 6.2 0H0v20h6.5V9.3L13.8 20H20V0h-6.5v10.7z" fill="#fff" />
    </svg>
  );
}

/** 구글 G — 4색 그대로. 단색으로 바꾸는 것은 구글 가이드가 금지한다 */
function GoogleMark({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M45.12 24.5c0-1.56-.14-3.06-.4-4.5H24v8.51h11.84c-.51 2.75-2.06 5.08-4.39 6.64v5.52h7.11c4.16-3.83 6.56-9.47 6.56-16.17z"
      />
      <path
        fill="#34A853"
        d="M24 46c5.94 0 10.92-1.97 14.56-5.33l-7.11-5.52c-1.97 1.32-4.49 2.1-7.45 2.1-5.73 0-10.58-3.87-12.3-9.07H4.34v5.7C7.96 41.07 15.4 46 24 46z"
      />
      <path
        fill="#FBBC05"
        d="M11.7 28.18C11.26 26.86 11 25.45 11 24s.26-2.86.7-4.18v-5.7H4.34C2.85 17.09 2 20.45 2 24s.85 6.91 2.34 9.88l7.36-5.7z"
      />
      <path
        fill="#EA4335"
        d="M24 10.75c3.23 0 6.13 1.11 8.41 3.29l6.31-6.31C34.91 4.18 29.93 2 24 2 15.4 2 7.96 6.93 4.34 14.12l7.36 5.7c1.72-5.2 6.57-9.07 12.3-9.07z"
      />
    </svg>
  );
}

/**
 * 애플 로고.
 *
 * **U+F8FF(글자)를 쓰지 않는다.** 그건 애플 기기의 시스템 폰트에만 있는 사설 영역
 * 문자라서, 원형 버튼 안에서 크기와 광학 중심을 맞출 수가 없다(글꼴마다 베이스라인이
 * 다르고 `line-height` 를 따라 떠다닌다). 애플 로그인 버튼은 **iOS 앱에서만** 보이지만,
 * 그렇다고 글자의 조판 규칙에 로고의 위치를 맡길 이유는 없다.
 *
 * 이 경로는 애플이 배포하는 로그인 버튼 리소스의 사과 모양이다 — 색(흰색)과 비율을
 * 바꾸지 않는다 (Sign in with Apple 가이드).
 */
function AppleMark({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#fff"
        d="M16.37 12.73c.02 2.4 2.1 3.2 2.13 3.21-.02.05-.33 1.14-1.1 2.26-.66.97-1.35 1.93-2.44 1.95-1.07.02-1.41-.63-2.63-.63-1.22 0-1.6.61-2.61.65-1.05.04-1.85-1.04-2.52-2-1.37-1.98-2.41-5.6-1-8.05.7-1.22 1.95-1.99 3.3-2.01 1.03-.02 2 .7 2.63.7.62 0 1.8-.86 3.04-.74.52.02 1.98.19 2.91 1.42-.08.05-1.74 1.02-1.72 3.04M14.5 4.84c.56-.68.94-1.62.84-2.56-.83.03-1.83.55-2.41 1.23-.52.6-.98 1.56-.86 2.48.92.07 1.87-.47 2.43-1.15"
      />
    </svg>
  );
}
