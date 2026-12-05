import type { QrSvg } from '@/lib/qr';

/**
 * QR 그림. **서버에서 만든 경로를 그대로 그린다** — 클라이언트 JS 가 전혀 필요 없다.
 *
 * ## 색을 테마에 맞추지 않는다
 *
 * 이 앱의 다른 모든 것은 의미 색 변수를 쓰고 다크 모드를 따라간다. QR 은 **예외**다.
 * 리더는 밝은 바탕의 어두운 모듈을 찾는다. 다크 모드에서 바탕을 어둡게 하면
 * 대비가 뒤집혀 **스캔이 안 된다** (일부 리더는 반전도 읽지만 전부는 아니다).
 * 그래서 테마와 무관하게 흰 바탕 + 검은 모듈로 고정한다 — 화면 안에서 조금 튀는 것이
 * 못 읽히는 것보다 낫다.
 *
 * 여백(quiet zone)은 경로를 만들 때 `size` 에 이미 들어 있다 (`lib/qr.ts`).
 */
export function QrCode({
  svg,
  label,
  className = '',
}: {
  svg: QrSvg;
  /** 스크린리더용 — 그림만 있으면 무엇의 QR 인지 알 수 없다 */
  label: string;
  className?: string;
}) {
  return (
    <svg
      viewBox={`0 0 ${svg.size} ${svg.size}`}
      role="img"
      aria-label={label}
      /**
       * `shape-rendering: crispEdges` — 기본 보간을 쓰면 모듈 경계가 흐려진다.
       * 작은 화면에서 그 흐림이 모듈 하나를 애매하게 만들어 인식률을 떨어뜨린다.
       */
      shapeRendering="crispEdges"
      className={`block h-auto w-full max-w-[260px] rounded-(--radius-chip) bg-white ${className}`}
    >
      <path d={svg.path} fill="#000" />
    </svg>
  );
}
