#!/usr/bin/env node
/**
 * 메일 발송 점검.
 *
 * 설정이 맞는지(토큰·발신 서명·DNS) 확인하는 가장 확실한 방법은 **한 통 보내 보는
 * 것**이다. 서버 설정만으로는 알 수 없다 — 발신 주소에 서명이 없거나 계정이 승인
 * 대기 상태면 그 사실은 발송 시점에야 드러난다.
 *
 *   node scripts/mail-test.mjs you@example.com
 *
 * ## 보내는 주소에 주의한다
 *
 * **아무 주소로나 보내지 않는다.** 존재하지 않는 주소로 보내면 하드 반송이 쌓이고,
 * 그게 쌓이면 발송 평판이 떨어져 **진짜 사용자 메일이 스팸함으로 간다.** 예약
 * 도메인(`.invalid` 등)은 앱과 같은 규칙으로 여기서도 막는다.
 *
 * 본문에 토큰·링크를 넣지 않는다 — 이것은 "경로가 살아 있는가" 만 보는 점검이다.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

for (const file of ['.env.local', '.env']) {
  const path = join(root, file);
  if (!existsSync(path)) continue;
  for (const raw of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (process.env[key] !== undefined) continue;
    let v = line.slice(eq + 1).trim();
    if (v.length > 1 && /^(".*"|'.*')$/.test(v)) v = v.slice(1, -1);
    process.env[key] = v;
  }
}

const to = process.argv[2];
if (!to) {
  console.error('받는 주소가 필요합니다:  node scripts/mail-test.mjs you@example.com');
  process.exit(2);
}

/** `src/lib/mail-address.ts` 와 같은 규칙 — 표준이 "실재하지 않는다" 고 한 것만 막는다 */
const RESERVED_TLDS = ['test', 'example', 'invalid', 'localhost'];
const RESERVED_DOMAINS = ['example.com', 'example.net', 'example.org'];
const domain = to.slice(to.lastIndexOf('@') + 1).toLowerCase();
if (
  !to.includes('@') ||
  !domain.includes('.') ||
  RESERVED_DOMAINS.includes(domain) ||
  RESERVED_TLDS.includes(domain.slice(domain.lastIndexOf('.') + 1))
) {
  console.error(`보낼 수 없는 주소입니다 (예약 도메인 또는 형식 오류): ${to}`);
  console.error('반송이 쌓이면 발송 평판이 떨어져 실제 사용자 메일이 스팸함으로 갑니다.');
  process.exit(2);
}

const token = (process.env.POSTMARK_SERVER_TOKEN ?? '').trim();
if (!token) {
  console.error('POSTMARK_SERVER_TOKEN 이 없습니다 (.env / .env.local 확인)');
  process.exit(1);
}
const from = (process.env.MAIL_FROM ?? '').trim() || 'TripHub <dhub@d-hub.kr>';

console.log(`발신: ${from}`);
console.log(`수신: ${to}`);

const res = await fetch('https://api.postmarkapp.com/email', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'X-Postmark-Server-Token': token,
  },
  body: JSON.stringify({
    From: from,
    To: to,
    Subject: '[TripHub] 메일 발송 점검',
    TextBody: [
      'TripHub 메일 발송 경로 점검입니다.',
      '',
      '이 메일이 보이면 토큰·발신 서명·DNS 가 모두 정상입니다.',
      '확인 링크는 들어 있지 않습니다 — 점검용이라 아무 동작도 하지 않습니다.',
    ].join('\n'),
    Tag: 'triphub-mailtest',
    MessageStream: 'outbound',
    TrackOpens: false,
    TrackLinks: 'None',
  }),
  signal: AbortSignal.timeout(15_000),
});

const data = await res.json().catch(() => null);

if (res.ok && data?.MessageID) {
  console.log(`\n✓ 발송 접수됨 — MessageID ${data.MessageID}`);
  console.log('  Postmark 가 받았다는 뜻입니다. 실제 배달은 Activity 에서 확인하세요.');
  process.exit(0);
}

console.error(`\n✗ 발송 실패 — HTTP ${res.status} / ErrorCode ${data?.ErrorCode ?? '?'}`);
console.error(`  ${data?.Message ?? '(본문 없음)'}`);
/** 자주 나오는 것만 짚어 준다 — 나머지는 Postmark 문서를 보는 편이 빠르다 */
if (data?.ErrorCode === 300) console.error('  → 발신 주소에 서명이 없거나 주소 형식이 잘못됐습니다.');
if (data?.ErrorCode === 401) console.error('  → 토큰이 틀렸습니다 (Server API token 인지 확인).');
if (data?.ErrorCode === 402) console.error('  → 계정이 아직 승인되지 않았거나 비활성 상태입니다.');
if (data?.ErrorCode === 406) console.error('  → 그 주소가 비활성 수신자입니다 (이전 반송·스팸 신고).');
process.exit(1);
