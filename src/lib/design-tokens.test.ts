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

/**
 * **`.ts` 도 읽는다.** 전에는 `.tsx` 만 읽었고, 그 한 줄이 이 파일을 반쯤 눈멀게 했다:
 * 이모지가 **들어 있던** 곳은 `lib/trip-tabs.ts`·`lib/travel.ts` 의 상수 테이블이었고
 * `.ts` 라 한 번도 읽힌 적이 없다. 테스트는 초록이었고 이모지는 화면에 남아 있었다.
 *
 * 그린 아이콘을 쓰는 규칙은 **아이콘을 그리는 파일**이 아니라 **아이콘 이름을 들고 있는
 * 파일**에서 깨진다 — 거기가 보통 `.ts` 다.
 *
 * 다만 **규칙마다 보는 범위가 다르다**(아래 `TSX_ONLY`·`UI_SOURCE` 참고). 넓히면서
 * 전부에 같은 범위를 주면 메일 템플릿의 hex 같은, 애초에 이 규칙의 대상이 아닌 것들이
 * 쏟아진다 — 그걸 통과시키려고 예외를 쌓으면 검사가 거짓말을 하기 시작한다.
 */
function sourceFiles(dir: string, found: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sourceFiles(path, found);
    else if (name.endsWith('.tsx') || name.endsWith('.ts')) found.push(path);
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

const FILES = sourceFiles(SRC).map((path) => {
  const raw = readFileSync(path, 'utf8');
  return {
    path: path.slice(SRC.length).replace(/\\/g, '/'),
    text: stripComments(raw),
    // 줄 단위 예외 표시(`allow-…`)는 주석 안에 있으므로 **지우기 전** 원본에서 찾아야 한다.
    // `stripComments` 가 줄 번호를 보존하므로 두 배열의 인덱스는 서로 맞는다.
    rawLines: raw.split('\n'),
  };
});

/**
 * **Tailwind 클래스 규칙**(글자 크기·모서리·흰검정·hex)이 보는 범위.
 *
 * 이 넷은 전부 "화면에 붙는 클래스" 에 대한 규칙이라 `.tsx` 밖에서는 의미가 없다.
 * `.ts` 까지 넓히면 `app/manifest.ts`(설치 배너 색 — 매니페스트는 CSS 변수를 못 읽는다)와
 * `server/mail/templates.ts`(메일 HTML — 메일 클라이언트는 CSS 변수를 못 읽는다)가 걸리는데,
 * 둘 다 **토큰을 우회한 게 아니라 토큰이 닿지 않는 자리**다. 범위를 좁히는 쪽이 맞다.
 */
const TSX_ONLY = (file: string) => !file.endsWith('.tsx');

/**
 * **이모지 규칙**이 보는 범위 — 우리 UI 를 그리는 코드.
 *
 * `server/` 는 제외한다. 거기서 나가는 이모지는 **카톡 메시지·메일·푸시 본문**이고,
 * 그건 우리 화면이 아니라 **다른 앱이 그리는 글**이다. `Icon` 이 닿을 수 없는 자리에
 * "아이콘으로 그려라" 를 요구하면 규칙이 아니라 방해가 된다.
 *
 * `*.test.ts(x)` 도 제외한다 — 테스트는 아무것도 렌더하지 않는다. 거기 이모지는 입력값이다.
 *
 * `lib/euckr-table.ts` 는 **사람이 쓰는 파일이 아니다**(`scripts/gen-euckr-table.mjs` 가 만든다).
 * 거기 들어 있는 ★·♨ 는 EUC-KR 이 실제로 담고 있는 글자이고, 줄 단위 표시를 붙여도
 * 다음 생성에서 지워진다. 예외의 범위를 파일로 두는 게 맞는 유일한 경우다 —
 * 근거("이 파일 전체가 생성된 문자표다")가 파일 전체에 걸려 있다.
 */
const GENERATED = new Set(['lib/euckr-table.ts']);
const UI_SOURCE = (file: string) =>
  file.startsWith('server/') || /\.test\.tsx?$/.test(file) || GENERATED.has(file);

/**
 * 규칙을 어긴 자리를 `파일:줄` 로 모은다 — 개수만 알려주면 어디를 고쳐야 할지 모른다.
 *
 * `allow` 는 **줄 단위** 예외다. 파일 단위로 두면 안 되는 이유를 이 파일이 직접 겪었다:
 * 여행 표지 이모지(사용자가 고른 데이터)를 이유로 `new-trip.tsx` 전체를 면제했더니
 * **같은 파일 안의 UI 아이콘 이모지까지 같이 면제됐다.** 예외의 범위는 그 예외를 정당화하는
 * 근거의 범위와 같아야 한다.
 */
function offenders(
  pattern: RegExp,
  options: { skip?: (file: string) => boolean; allow?: RegExp } = {},
): string[] {
  const hits: string[] = [];
  for (const file of FILES) {
    if (options.skip?.(file.path)) continue;
    file.text.split('\n').forEach((line, i) => {
      if (options.allow?.test(file.rawLines[i] ?? '')) return;
      for (const m of line.matchAll(pattern)) hits.push(`${file.path}:${i + 1}  ${m[0]}`);
    });
  }
  return hits;
}

describe('디자인 토큰이 우회되지 않는다', () => {
  it('글자 크기를 픽셀로 박지 않는다 — --text-* 를 쓴다', () => {
    expect(offenders(/text-\[\d+px\]/g, { skip: TSX_ONLY })).toEqual([]);
  });

  it('모서리에 Tailwind 기본값을 쓰지 않는다 — --radius-* 를 쓴다', () => {
    // `rounded-full`(원형)과 `rounded-t-3xl`(시트)은 토큰이 담당하는 개념이 아니다
    expect(offenders(/\brounded-(?:sm|md|lg|xl|2xl|3xl)\b/g, { skip: TSX_ONLY })).toEqual([]);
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
     *  - `apple-sign-in.tsx` · `login-methods.tsx`(Apple 연결 버튼) — 애플 HIG 가 정한 검정 바탕·흰 글자
     *  - `social-mark.tsx` — **바탕색 표 그 자체다** (0024). 애플은 검정, 구글은 흰 바탕을
     *    각 사의 로그인 버튼 가이드가 정하고, 구글·애플 모두 색 변경을 명시적으로 금지한다.
     *    우리 토큰으로 갈아 끼우면 다크 모드에서 브랜드를 틀리게 쓰는 것이 된다.
     *  - `qr-code.tsx` — 기계가 읽는 그림이다 (아래 hex 규칙에 같은 설명)
     */
    const PROVEN_ELSEWHERE = new Set([
      'components/ui.tsx',
      'app/t/[id]/map/map-board.tsx',
      'components/pay-row.tsx',
      'components/qr-code.tsx',
      'components/apple-sign-in.tsx',
      'components/login-methods.tsx',
      'components/social-mark.tsx',
    ]);
    const hits = offenders(/\b(?:text|bg)-(?:white|black)\b/g, {
      skip: (file) => TSX_ONLY(file) || PROVEN_ELSEWHERE.has(file),
    });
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
      /**
       * 구글 G 의 4색과 흰 버튼 테두리 (0024). 구글 브랜드 가이드는 **단색으로 바꾸거나
       * 재착색하는 것을 금지한다** — 네 색을 토큰으로 옮기면 그 금지를 어기게 된다.
       * 테두리(`#DADCE0`)도 가이드가 정한 값이다: 흰 버튼이 흰 배경에서 사라지지 않게 한다.
       */
      '#4285F4', // 구글 파랑
      '#34A853', // 구글 초록
      '#FBBC05', // 구글 노랑
      '#EA4335', // 구글 빨강
      '#DADCE0', // 구글 흰 버튼 테두리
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

    /**
     * **배포된 PNG 자산과 같은 그림이어야 하는 색.**
     *
     * 브랜드 마크는 `public/icon-*.png`(스토어·홈 화면·파비콘)와 **같은 도형·같은 색**이다.
     * 그 PNG 는 테마를 따르지 않으므로 마크만 토큰을 따르면 두 그림이 갈린다 —
     * 마크가 두 벌이던 상태로 되돌아간다. 값의 원본은 `scripts/gen-icons.mjs` 이고,
     * 두 값이 같은지는 아래 '브랜드 마크 색이 …' 가 직접 비교한다.
     *
     * `THIRD_PARTY` 에 끼워 넣지 않는 이유: 그건 **남의 색**을 모아둔 곳이다. 우리 브랜드색을
     * 거기 넣으면 자료구조가 거짓말을 하고, 다음 사람이 `#3b6fd4` 를 타사 색으로 읽는다.
     * 예외가 다르면 이름도 달라야 한다.
     */
    const PINNED_TO_SHIPPED_ASSET = new Set(['#3b6fd4', '#e8b552', '#ffffff']);

    const hits = offenders(/#[0-9A-Fa-f]{3,8}\b/g, {
      skip: (file) => TSX_ONLY(file) || EXEMPT.has(file),
    })
      .filter((hit) => !THIRD_PARTY.has(hit.slice(hit.lastIndexOf('#'))))
      .filter(
        (hit) =>
          !(
            hit.startsWith('components/brand.tsx:') &&
            PINNED_TO_SHIPPED_ASSET.has(hit.slice(hit.lastIndexOf('#')))
          ),
      );
    expect(hits).toEqual([]);
  });

  it('브랜드 마크 색이 배포된 앱 아이콘과 같다', () => {
    /**
     * `components/brand.tsx`(상단 바·랜딩·로그인)와 `scripts/gen-icons.mjs`(스토어·홈 화면·
     * 파비콘 PNG)는 **같은 그림**이어야 한다. 값이 두 곳에 적혀 있으므로 한쪽만 고치는 일이
     * 반드시 생긴다 — `layout.tsx` 의 `themeColor` 를 토큰과 비교하는 것과 같은 이유로
     * 여기서 직접 맞춰 본다. 두 벌이던 마크를 한 벌로 합친 작업을 조용히 되돌리지 않게.
     */
    const script = readFileSync(
      fileURLToPath(new URL('../../scripts/gen-icons.mjs', import.meta.url)),
      'utf8',
    );
    const brand = FILES.find((f) => f.path === 'components/brand.tsx');
    expect(brand, 'components/brand.tsx 를 찾지 못했습니다').toBeDefined();

    for (const name of ['BRAND', 'WHITE', 'GOLD']) {
      const inScript = new RegExp(`const ${name} = '(#[0-9a-fA-F]{3,8})'`).exec(script)?.[1];
      const inMark = new RegExp(`const ${name} = '(#[0-9a-fA-F]{3,8})'`).exec(brand?.text ?? '')?.[1];
      expect(inScript, `gen-icons.mjs 에서 ${name} 을 읽지 못했습니다`).toBeDefined();
      expect(inMark, `brand.tsx 에서 ${name} 을 읽지 못했습니다`).toBeDefined();
      expect(inMark?.toLowerCase(), `${name} 이 두 곳에서 다릅니다`).toBe(inScript?.toLowerCase());
    }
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
     * 여행 표지 이모지는 **사용자가 고른 값**이라 남는다. 예외는 그 선택지가 **적혀 있는
     * 줄**에만 준다 — 그 줄 끝에 `allow-emoji: 이유` 주석을 붙이면 그 줄만 넘어간다.
     *
     * 전에는 예외가 **파일 단위**였다. 근거(표지 선택지)는 배열 리터럴 한 줄짜리인데
     * 면제는 파일 전체에 걸렸고, 그래서 같은 파일에서 그려지던 UI 아이콘 이모지
     * (`쓸 탭 고르기` 의 📋🗺️🎒🏨)가 **같이 면제돼 통과했다.**
     */
    const hits = offenders(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}]/gu, {
      skip: UI_SOURCE,
      allow: /allow-emoji/,
    });
    expect(hits).toEqual([]);
  });
});

describe('같은 개념은 같은 아이콘으로 그린다', () => {
  /**
   * **사용자가 지적한 바로 그 문제를 막는다.** "쓸 탭 고르기" 의 `일정` 은 📋 인데
   * 그 탭을 켜면 탭바에는 `calendar` 가 나왔다 — 고르는 대상과 그 결과가 같은 것임을
   * 화면이 말해주지 않았다.
   *
   * 이모지 검사만으로는 이걸 못 잡는다. 📋 를 아무 아이콘 이름으로나 바꿔도 통과하기
   * 때문이다. 타입(`IconName`)도 못 잡는다 — `calendar` 든 `bed` 든 둘 다 올바른 이름이다.
   * **같은 라벨이 화면마다 다른 그림으로 나오는 것**은 사람 눈으로만 보이던 종류의 어긋남이고,
   * 그래서 여기서 센다.
   *
   * 아이콘 테이블을 import 하지 않고 **본문에서 읽는** 이유: 이 테이블들은 `'use client'`
   * 컴포넌트 안에 있거나 모듈 밖으로 내보내지 않는다. 검사하려고 export 를 늘리면
   * 테스트가 제품 코드의 모양을 바꾸게 된다 — `layout.tsx` 의 `themeColor` 를 읽는
   * 위 검사와 같은 방식을 쓴다.
   */
  it('라벨이 같으면 아이콘도 같다', () => {
    const byLabel = new Map<string, { icon: string; where: string }>();
    const conflicts: string[] = [];

    for (const file of FILES) {
      file.text.split('\n').forEach((line, i) => {
        // `{ … label: '지출', icon: 'receipt' … }` — 순서는 파일마다 다르다
        const label = /label: '([^']+)'/.exec(line)?.[1];
        const icon = /icon: '([^']+)'/.exec(line)?.[1];
        if (!label || !icon) return;

        const where = `${file.path}:${i + 1}`;
        const seen = byLabel.get(label);
        if (!seen) byLabel.set(label, { icon, where });
        else if (seen.icon !== icon) {
          conflicts.push(`'${label}' — ${seen.where} 는 ${seen.icon}, ${where} 는 ${icon}`);
        }
      });
    }

    expect(conflicts).toEqual([]);
    // 검사가 아무것도 못 읽고 통과하는 쪽으로 사라지지 않게 한다
    expect(byLabel.size).toBeGreaterThan(10);
  });
});
