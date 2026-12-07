import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { oklchToHex, type Oklch, parseThemeTokens } from './contrast';

/**
 * **토큰을 우회하는 코드를 막는다.**
 *
 * 토큰은 만들어 두는 것만으로는 지켜지지 않는다. 실제로 그랬다 — 모서리·그림자 토큰에
 * 용도별 이름과 근거까지 적어 뒀는데, 화면은 글자 크기를 589곳에 손으로 박아 넣고
 * 모서리도 82곳에서 Tailwind 기본 클래스를 썼다. 한 번 정리해도 다음 기능에서 다시 샌다.
 *
 * 그래서 사람이 기억하는 대신 **여기서 센다.** 새로 들어오는 화면은 이 테스트를 통과해야 한다.
 *
 * 리뷰에서 눈으로 잡는 것보다 이쪽이 나은 이유: 어긋남은 한 번에 하나씩, 급할 때 들어온다.
 * 그때 막아야 쌓이지 않는다.
 */

const SRC = fileURLToPath(new URL('..', import.meta.url));

function tsxFiles(dir: string, found: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) tsxFiles(path, found);
    else if (name.endsWith('.tsx')) found.push(path);
  }
  return found;
}

/**
 * 주석은 지우고 센다.
 *
 * 이 저장소의 주석은 **왜 그렇게 했는지**를 길게 적는 편이라, 걷어낸 이모지와 옛 hex 값이
 * 설명 안에 그대로 인용돼 있다(`icons.tsx` 가 대표적이다). 그걸 위반으로 세면 "고치려면
 * 설명을 지워야 하는" 테스트가 된다 — 기록을 지우게 만드는 검사는 틀린 검사다.
 *
 * 줄 번호를 보존하려고 지운 자리를 같은 수의 줄바꿈으로 바꾼다.
 */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => '\n'.repeat((m.match(/\n/g) ?? []).length))
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

const FILES = tsxFiles(SRC).map((path) => ({
  path: path.slice(SRC.length).replace(/\\/g, '/'),
  text: stripComments(readFileSync(path, 'utf8')),
}));

/** 규칙을 어긴 자리를 `파일:줄` 로 모은다 — 개수만 알려주면 어디를 고쳐야 할지 모른다. */
function offenders(pattern: RegExp, skip?: (file: string) => boolean): string[] {
  const hits: string[] = [];
  for (const file of FILES) {
    if (skip?.(file.path)) continue;
    file.text.split('\n').forEach((line, i) => {
      for (const m of line.matchAll(pattern)) hits.push(`${file.path}:${i + 1}  ${m[0]}`);
    });
  }
  return hits;
}

describe('디자인 토큰이 우회되지 않는다', () => {
  it('글자 크기를 픽셀로 박지 않는다 — --text-* 를 쓴다', () => {
    expect(offenders(/text-\[\d+px\]/g)).toEqual([]);
  });

  it('모서리에 Tailwind 기본값을 쓰지 않는다 — --radius-* 를 쓴다', () => {
    // `rounded-full`(원형)과 `rounded-t-3xl`(시트)은 토큰이 담당하는 개념이 아니다
    expect(offenders(/\brounded-(?:sm|md|lg|xl|2xl|3xl)\b/g)).toEqual([]);
  });

  it('흰색·검정을 직접 쓰지 않는다 — 칠한 색 위의 글자는 --color-on-* 이다', () => {
    /**
     * `text-white` 가 다크 모드 주요 버튼을 2.27:1 로 만든 원인이다. 브랜드색은 다크에서
     * **밝아지는데** 그 위의 글자는 흰색 그대로였다.
     *
     * 아바타만 예외다 — 바탕색을 코드가 명도 고정으로 만들고(`avatar-color.ts`),
     * 360개 색상 전부에서 흰 글자가 AA 를 넘는 것을 `contrast.test.ts` 가 확인한다.
     */
    /**
     * 예외는 **색이 우리 것이 아닌 자리**뿐이다:
     *  - `ui.tsx` 아바타 — 바탕을 명도 고정으로 만들고 360색 전부를 검사한다
     *  - `map-board.tsx` 핀 번호 — `kind-color.test.ts` 가 6색 전부를 검사한다
     *  - `pay-row.tsx` 토스 버튼 — 타사 브랜드 가이드가 정한 조합
     *  - `qr-code.tsx` — 기계가 읽는 그림이다 (아래 hex 규칙에 같은 설명)
     */
    const PROVEN_ELSEWHERE = new Set([
      'components/ui.tsx',
      'app/t/[id]/map/map-board.tsx',
      'components/pay-row.tsx',
      'components/qr-code.tsx',
    ]);
    const hits = offenders(/\b(?:text|bg)-(?:white|black)\b/g, (file) =>
      PROVEN_ELSEWHERE.has(file),
    );
    expect(hits).toEqual([]);
  });

  it('UI 색을 hex 로 박지 않는다 — 타사 브랜드색만 예외다', () => {
    /**
     * 카카오(`#FEE500`/`#191600`)·토스(`#3182F6`)·지도 앱 색은 **타사 브랜드 가이드가
     * 값을 정한다.** 토큰으로 옮기면 우리 테마를 따라 바뀌어 버려서 브랜드를 틀리게 쓴다.
     * 그 외에는 토큰을 쓴다 — 지도 핀 6색이 여기 걸려서 `lib/kind-color.ts` 로 옮겨졌다.
     */
    const THIRD_PARTY = new Set([
      '#FEE500', // 카카오 노랑
      '#191600', // 카카오 글자
      '#3182F6', // 토스
      '#03C75A', // 네이버
      '#0E86F5', // 티맵
      '#fff', // 지도 마커 테두리 — SDK 가 만드는 DOM 이라 CSS 변수가 닿지 않는다
      '#000', // QR 모듈 — 아래 참고
    ]);
    /**
     * QR 코드는 **기계가 읽는 그림**이다. 검정 모듈 + 흰 여백은 규격이 요구하는
     * 조합이고, 테마를 따라 색을 바꾸면 인식률이 떨어지거나 아예 안 읽힌다.
     * 디자인 토큰이 닿으면 안 되는 자리다.
     *
     * `layout.tsx` 의 `themeColor` 도 값을 적을 수밖에 없지만(메타 태그는 문서보다
     * 먼저 읽혀서 CSS 변수가 닿지 않는다), 그냥 넘기지 않고 **아래에서 토큰과 같은지
     * 직접 비교한다.** 적어야 하는 값이라고 틀려도 되는 건 아니다.
     */
    const EXEMPT = new Set(['components/qr-code.tsx', 'app/layout.tsx']);
    const hits = offenders(/#[0-9A-Fa-f]{3,8}\b/g, (file) => EXEMPT.has(file)).filter(
      (hit) => !THIRD_PARTY.has(hit.slice(hit.lastIndexOf('#'))),
    );
    expect(hits).toEqual([]);
  });

  it('브라우저 크롬 색이 --color-surface 와 같다', () => {
    /**
     * 다르면 화면 맨 위에 이음매가 보이고, 설치형(TWA)에서는 상태바와 페이지가
     * 다른 색이 된다. 실제로 `--color-surface` 를 `oklch(0.99)` → `0.96` 으로 내렸을 때
     * 이 값만 `#ffffff` 로 남아 있었다 — 눈에 띄기 전에 여기서 걸려야 한다.
     */
    const layout = FILES.find((f) => f.path === 'app/layout.tsx');
    expect(layout, 'app/layout.tsx 를 찾지 못했습니다').toBeDefined();

    const css = readFileSync(fileURLToPath(new URL('../app/globals.css', import.meta.url)), 'utf8');
    const { light, dark } = parseThemeTokens(css);

    for (const [label, tokens] of [
      ['light', light],
      ['dark', dark],
    ] as const) {
      const surface = tokens['--color-surface'];
      expect(surface, `${label} 의 --color-surface 가 없습니다`).toBeDefined();
      const expected = oklchToHex(surface as Oklch);
      const found = new RegExp(`prefers-color-scheme: ${label}\\)'[^}]*?color: '(#[0-9a-fA-F]{6})'`)
        .exec(layout?.text ?? '')?.[1]
        ?.toLowerCase();
      expect(found, `${label} themeColor 를 읽지 못했습니다`).toBe(expected);
    }
  });

  it('이모지는 사용자가 고른 데이터일 때만 남는다', () => {
    /**
     * 이모지가 UI 아이콘이면 안 되는 이유는 `components/icons.tsx` 주석에 있다 —
     * 상태를 표현할 수 없고, 플랫폼마다 다른 그림이 나오고, 절제된 팔레트를 이긴다.
     *
     * 여행 표지 이모지는 **사용자가 고른 값**이라 남는다. 그 선택지를 들고 있는
     * 파일과, 카톡으로 나가는 문구만 예외다.
     */
    const DATA_FILES = new Set([
      'app/new-trip.tsx',
      'app/t/[id]/members/members-board.tsx',
    ]);
    const hits = offenders(
      /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}]/gu,
      (file) => DATA_FILES.has(file),
    );
    expect(hits).toEqual([]);
  });
});
