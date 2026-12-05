#!/usr/bin/env node
/**
 * EUC-KR(CP949) → Unicode 변환표 생성기.
 *
 * **왜 필요한가:** 기상청 특보 API(`typ01/url/wrn_now_data.php`)는 EUC-KR 로만 응답한다
 * (`charset=utf-8` 을 붙여도 무시된다 — 실측). 그런데 NAS 의 Node 18 은 **small-icu** 로
 * 빌드돼 있어서 `new TextDecoder('euc-kr')` 가 `RangeError` 를 던진다.
 *
 * **왜 라이브러리를 안 쓰나:** 표만 있으면 20줄로 끝나는 일이다. 배포는 Next standalone
 * 번들이라 의존성을 하나 늘릴 때마다 번들·복사 경로를 다시 확인해야 한다.
 *
 * 이 스크립트는 **full-icu 가 있는 개발 머신에서만** 돌린다(결과물을 커밋한다).
 *   node scripts/gen-euckr-table.mjs
 */

import { writeFileSync } from 'node:fs';

let dec;
try {
  dec = new TextDecoder('euc-kr', { fatal: false });
} catch {
  console.error('이 머신의 Node 는 euc-kr 을 못 읽습니다 (small-icu). full-icu 환경에서 실행하세요.');
  process.exit(1);
}

const LEAD_MIN = 0x81;
const LEAD_MAX = 0xfe;
const TRAIL_MIN = 0x41;
const TRAIL_MAX = 0xfe;

const rows = [];
for (let lead = LEAD_MIN; lead <= LEAD_MAX; lead += 1) {
  let row = '';
  for (let trail = TRAIL_MIN; trail <= TRAIL_MAX; trail += 1) {
    const ch = dec.decode(new Uint8Array([lead, trail]));
    // 매핑이 없는 자리는 U+FFFD 로 온다 → 그대로 두고 디코더가 '?' 로 처리한다
    row += ch.length === 1 ? ch : '�';
  }
  rows.push(row);
}

const table = rows.join('');
const expected = (LEAD_MAX - LEAD_MIN + 1) * (TRAIL_MAX - TRAIL_MIN + 1);
if (table.length !== expected) {
  console.error(`표 길이가 예상과 다릅니다: ${table.length} (기대 ${expected})`);
  process.exit(1);
}

// 자체 검증: 한국어 문장이 왕복하는지
const probe = '폭염경보 강원특별자치도 양양군평지 호우주의보';
const encoded = Buffer.from(probe, 'utf8'); // 인코딩은 못 하므로 표에서 역으로 확인
let found = 0;
for (const ch of probe.replace(/\s/g, '')) if (table.includes(ch)) found += 1;
if (found < probe.replace(/\s/g, '').length) {
  console.error('표에 한글이 빠졌습니다.');
  process.exit(1);
}
void encoded;

const out = `/**
 * EUC-KR(CP949) 변환표 — \`scripts/gen-euckr-table.mjs\` 로 생성했다. **손으로 고치지 말 것.**
 *
 * 선행 바이트 0x${LEAD_MIN.toString(16)}~0x${LEAD_MAX.toString(16)}, 후행 바이트
 * 0x${TRAIL_MIN.toString(16)}~0x${TRAIL_MAX.toString(16)} 을 순서대로 이어 붙인 문자열이다.
 * 매핑이 없는 자리는 U+FFFD.
 */

export const EUCKR_LEAD_MIN = 0x${LEAD_MIN.toString(16)};
export const EUCKR_LEAD_MAX = 0x${LEAD_MAX.toString(16)};
export const EUCKR_TRAIL_MIN = 0x${TRAIL_MIN.toString(16)};
export const EUCKR_TRAIL_MAX = 0x${TRAIL_MAX.toString(16)};
export const EUCKR_TRAIL_SPAN = ${TRAIL_MAX - TRAIL_MIN + 1};

export const EUCKR_TABLE =
  ${JSON.stringify(table)};
`;

writeFileSync('src/lib/euckr-table.ts', out, 'utf8');
console.log(`src/lib/euckr-table.ts 생성 완료 — ${table.length}자 (${(out.length / 1024).toFixed(0)}KB)`);
