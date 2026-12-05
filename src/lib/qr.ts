import qrcode from 'qrcode-generator';

/**
 * 초대 링크를 QR 로 만든다 — **옆에 있는 사람에게 보여주려고.**
 *
 * 공유 시트(`navigator.share`)와 카카오톡 공유는 이미 있다. 그걸로 안 되는 상황이
 * 하나 남아 있었다: **지금 눈앞에 있는 사람**. 메신저로 보내려면 상대 연락처가 있어야
 * 하는데, 처음 만난 자리에서 회비를 걷을 때는 그게 없다. 화면을 보여주고 찍게 하는 게
 * 가장 빠르다.
 *
 * ## 왜 직접 구현하지 않았나
 *
 * QR 인코더는 Reed-Solomon 오류정정·마스킹·BCH 포맷비트까지 포함해 500줄 규모이고,
 * **틀려도 티가 안 난다** — 스캔이 안 되는 것으로만 드러난다. 검증에 쓸 기준 행렬을
 * 손으로 적으면 그게 바로 이 코드베이스가 피하는 "없는 사실 만들기" 다.
 * `qrcode-generator`(MIT, Kazuhiko Arase)는 **의존성이 0개**이고 오래 쓰인 구현이다.
 * `qrcode` 패키지는 같은 일을 하지만 yargs·pngjs 를 끌고 온다(CLI 때문).
 *
 * ## 왜 SVG 경로 하나로 합치나
 *
 * 모듈 하나에 `<rect>` 를 쓰면 33×33 QR 에 사각형이 수백 개 생긴다. 경로 하나로 합치면
 * DOM 노드가 1개고, 서버 렌더 HTML 에 그대로 실려 **클라이언트 JS 가 전혀 필요 없다.**
 */

export interface QrSvg {
  /** 모듈 수 (여백 제외). viewBox 는 `margin` 을 더한 값이다. */
  modules: number;
  /** `viewBox="0 0 size size"` 에 쓸 값 (모듈 수 + 여백 양쪽) */
  size: number;
  /** 어두운 모듈을 모두 담은 단일 `d` 속성 값 */
  path: string;
}

/**
 * QR 의 **여백(quiet zone)** 은 규격이 4모듈을 요구한다. 없으면 리더가 코드의 경계를
 * 못 찾아 스캔 실패율이 올라간다 — 화면이 좁다고 줄이면 안 되는 값이다.
 */
const QUIET_ZONE = 4;

/**
 * 오류정정 레벨.
 *
 * `M`(약 15% 복원)을 쓴다. 화면에 띄워 바로 찍는 용도라 종이처럼 더럽혀질 일이 없고,
 * `H`(30%)로 올리면 같은 데이터에 모듈이 늘어 **작은 화면에서 모듈이 더 촘촘해진다** —
 * 그쪽이 오히려 스캔을 어렵게 한다.
 */
const EC_LEVEL = 'M' as const;

export class QrError extends Error {
  readonly code = 'QR';
}

/**
 * 문자열 → SVG 경로.
 *
 * 타입 번호 `0` 은 자동이다. 데이터가 40형(최대)에도 안 들어가면 라이브러리가 던지는데,
 * 그 메시지는 사용자에게 보여줄 것이 아니라 **우리 링크가 길어졌다는 신호**다.
 * 그래서 우리 오류로 바꿔 올린다 (`errors.ts` 가 400 으로 바꾼다).
 */
export function qrSvgPath(text: string): QrSvg {
  if (text.length === 0) throw new QrError('QR 로 만들 내용이 없습니다');

  let qr: ReturnType<typeof qrcode>;
  try {
    qr = qrcode(0, EC_LEVEL);
    qr.addData(text);
    qr.make();
  } catch {
    throw new QrError('QR 로 만들기에 내용이 너무 깁니다');
  }

  const modules = qr.getModuleCount();
  const size = modules + QUIET_ZONE * 2;

  /**
   * 한 줄에서 **연속된 어두운 모듈을 한 사각형으로 묶는다.** 모듈마다 쓰면 경로 문자열이
   * 세 배가 되고, 서버 렌더 HTML 에 그대로 실리므로 응답 크기에 바로 드러난다.
   */
  const parts: string[] = [];
  for (let row = 0; row < modules; row += 1) {
    let runStart = -1;
    for (let col = 0; col <= modules; col += 1) {
      const dark = col < modules && qr.isDark(row, col);
      if (dark && runStart < 0) runStart = col;
      if (!dark && runStart >= 0) {
        const width = col - runStart;
        parts.push(`M${runStart + QUIET_ZONE} ${row + QUIET_ZONE}h${width}v1h-${width}z`);
        runStart = -1;
      }
    }
  }

  return { modules, size, path: parts.join('') };
}
