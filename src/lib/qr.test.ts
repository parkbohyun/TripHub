import { describe, expect, it } from 'vitest';
import qrcode from 'qrcode-generator';
import { QrError, qrSvgPath } from './qr';

/**
 * **기준 행렬을 손으로 적지 않는다.** QR 규격의 예제 행렬을 기억에 의존해 써 두면
 * 그게 바로 이 코드베이스가 피하는 "없는 사실 만들기" 다. 틀린 기준으로 통과하는
 * 테스트는 없는 것보다 나쁘다.
 *
 * 대신 **검증할 수 있는 것만** 검증한다.
 *  1. 구조 불변식 — 세 모서리의 파인더 패턴, 타이밍 패턴, 여백
 *  2. 라이브러리 출력과의 일치 — 우리가 한 일은 "모듈 → 경로" 변환뿐이므로
 *     `isDark()` 와 경로가 같은 그림을 가리키는지 비교할 수 있다
 *  3. 결정성·경계 — 같은 입력은 같은 출력, 너무 길면 거부
 */

const LINK = 'https://trip.d-hub.kr/i/4f0c8b2a-1d3e-4a5b-9c7d-8e0f1a2b3c4d';

/** 경로를 다시 모듈 격자로 되돌린다 — 변환이 정보를 잃지 않았는지 보려고 */
function pathToGrid(svg: ReturnType<typeof qrSvgPath>): boolean[][] {
  const grid = Array.from({ length: svg.size }, () => new Array<boolean>(svg.size).fill(false));
  // `M<x> <y>h<w>v1h-<w>z` 가 반복된다
  const re = /M(\d+) (\d+)h(\d+)v1h-\d+z/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(svg.path)) !== null) {
    const x = Number(m[1]);
    const y = Number(m[2]);
    const w = Number(m[3]);
    for (let i = 0; i < w; i += 1) grid[y]![x + i] = true;
  }
  return grid;
}

describe('qrSvgPath — 라이브러리 출력과 일치', () => {
  /**
   * 우리 코드가 하는 일은 `isDark()` 격자를 경로로 바꾸는 것뿐이다.
   * 그 변환이 한 모듈이라도 어긋나면 스캔이 안 된다 — 그런데 눈으로는 안 보인다.
   */
  it('경로를 되돌린 격자가 isDark() 와 전부 일치한다', () => {
    const svg = qrSvgPath(LINK);
    const grid = pathToGrid(svg);

    const qr = qrcode(0, 'M');
    qr.addData(LINK);
    qr.make();
    const n = qr.getModuleCount();
    expect(n).toBe(svg.modules);

    let checked = 0;
    for (let row = 0; row < n; row += 1) {
      for (let col = 0; col < n; col += 1) {
        // 여백 4모듈만큼 밀려 있다
        expect(grid[row + 4]![col + 4]).toBe(qr.isDark(row, col));
        checked += 1;
      }
    }
    expect(checked).toBe(n * n);
  });

  it('여백(quiet zone) 4모듈은 비어 있다 — 없으면 리더가 경계를 못 찾는다', () => {
    const svg = qrSvgPath(LINK);
    const grid = pathToGrid(svg);
    for (let i = 0; i < svg.size; i += 1) {
      for (const j of [0, 1, 2, 3, svg.size - 4, svg.size - 3, svg.size - 2, svg.size - 1]) {
        expect(grid[i]![j]).toBe(false); // 좌우 여백
        expect(grid[j]![i]).toBe(false); // 상하 여백
      }
    }
  });

  it('viewBox 크기 = 모듈 수 + 여백 양쪽', () => {
    const svg = qrSvgPath(LINK);
    expect(svg.size).toBe(svg.modules + 8);
  });
});

describe('구조 불변식', () => {
  /**
   * 파인더 패턴은 세 모서리의 7×7 이고 가운데 3×3 이 어둡다.
   * 이게 없으면 리더가 코드를 아예 인식하지 못한다.
   */
  it('세 모서리에 파인더 패턴이 있다', () => {
    const svg = qrSvgPath(LINK);
    const grid = pathToGrid(svg);
    const q = 4;
    const last = svg.modules - 7;

    const corners: [number, number][] = [
      [0, 0],
      [0, last],
      [last, 0],
    ];
    for (const [top, left] of corners) {
      // 바깥 테두리는 어둡다
      for (let i = 0; i < 7; i += 1) {
        expect(grid[top + q]![left + q + i]).toBe(true);
        expect(grid[top + q + 6]![left + q + i]).toBe(true);
        expect(grid[top + q + i]![left + q]).toBe(true);
        expect(grid[top + q + i]![left + q + 6]).toBe(true);
      }
      // 한 칸 안쪽 고리는 밝다
      for (let i = 1; i < 6; i += 1) {
        expect(grid[top + q + 1]![left + q + i]).toBe(false);
        expect(grid[top + q + 5]![left + q + i]).toBe(false);
      }
      // 가운데 3×3 은 어둡다
      for (let r = 2; r < 5; r += 1) {
        for (let c = 2; c < 5; c += 1) {
          expect(grid[top + q + r]![left + q + c]).toBe(true);
        }
      }
    }
  });

  /** 오른쪽 아래 모서리에는 파인더가 **없다** (그게 방향을 알려준다) */
  it('오른쪽 아래에는 파인더 패턴이 없다', () => {
    const svg = qrSvgPath(LINK);
    const grid = pathToGrid(svg);
    const q = 4;
    const last = svg.modules - 7;
    let allDarkBorder = true;
    for (let i = 0; i < 7; i += 1) {
      if (!grid[last + q]![last + q + i]) allDarkBorder = false;
    }
    expect(allDarkBorder).toBe(false);
  });

  /** 타이밍 패턴 — 6번째 줄/열이 어둡고 밝은 것이 번갈아 온다 */
  it('타이밍 패턴이 번갈아 나온다', () => {
    const svg = qrSvgPath(LINK);
    const grid = pathToGrid(svg);
    const q = 4;
    for (let col = 8; col < svg.modules - 8; col += 1) {
      expect(grid[q + 6]![q + col]).toBe(col % 2 === 0);
    }
  });
});

describe('결정성과 경계', () => {
  it('같은 입력은 같은 경로를 만든다', () => {
    expect(qrSvgPath(LINK).path).toBe(qrSvgPath(LINK).path);
  });

  it('다른 입력은 다른 경로를 만든다', () => {
    expect(qrSvgPath(`${LINK}x`).path).not.toBe(qrSvgPath(LINK).path);
  });

  it('내용이 길어지면 모듈 수가 늘어난다', () => {
    const short = qrSvgPath('https://trip.d-hub.kr/i/a');
    const long = qrSvgPath(LINK);
    expect(long.modules).toBeGreaterThanOrEqual(short.modules);
  });

  it('빈 문자열은 거부한다', () => {
    expect(() => qrSvgPath('')).toThrow(QrError);
  });

  /**
   * 40형(최대)에도 안 들어가면 거부한다. 라이브러리 오류 메시지를 그대로 올리지 않고
   * 우리 오류로 바꾸는 이유: 그건 사용자 잘못이 아니라 **우리 링크가 길어졌다는 신호**다.
   */
  it('너무 길면 QrError 로 거부한다 (라이브러리 예외를 그대로 올리지 않는다)', () => {
    expect(() => qrSvgPath('x'.repeat(5000))).toThrow(QrError);
  });

  it('한글·이모지가 섞여도 만든다', () => {
    const svg = qrSvgPath('오사카 여행 🧳 초대');
    expect(svg.modules).toBeGreaterThan(0);
    expect(svg.path.length).toBeGreaterThan(0);
  });

  /** 경로가 `M…h…v1h-…z` 형태만 담고 있어야 한다 — SVG 에 넣는 값이다 */
  it('경로에 예상 밖 문자가 없다', () => {
    expect(qrSvgPath(LINK).path).toMatch(/^(M\d+ \d+h\d+v1h-\d+z)+$/);
  });
});
