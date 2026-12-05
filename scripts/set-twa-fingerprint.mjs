#!/usr/bin/env node
/**
 * TWA 서명 지문을 NAS `.env` 에 넣고, 검증까지 한다.
 *
 * 왜 스크립트인가: `sed` 로 직접 고치면 콜론·인용부호에서 실수하기 쉽고, **형식이 틀리면
 * `/.well-known/assetlinks.json` 이 조용히 404 를 준다**(라우트가 형식 검사를 통과한 지문만
 * 넣는다). 그러면 "왜 TWA 가 주소창 모드로 열리지?" 를 한참 찾게 된다.
 * → 넣기 전에 형식을 검사하고, 넣은 뒤에 실제 응답까지 확인한다.
 *
 * **지문은 비밀이 아니다** (공개 검증용). 키스토어 파일과 비밀번호는 이 스크립트가 다루지 않는다.
 *
 * 사용법
 *   node scripts/set-twa-fingerprint.mjs <지문> [지문2 ...]
 *   node scripts/set-twa-fingerprint.mjs --show      현재 설정 확인만
 *
 * 플레이 앱 서명을 쓰면 지문이 **두 개** 필요하다:
 *   1) 업로드 키 지문        keytool -list -v -keystore android.keystore -alias android
 *   2) 플레이 앱 서명 키 지문  Play Console → 설정 → 앱 서명 → 앱 서명 키 인증서 SHA-256
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/* ── NAS 접속 정보는 deploy.mjs 와 같은 규칙으로 읽는다 ── */
const NAS = {
  host: process.env.NAS_HOST ?? '172.30.1.77',
  user: process.env.NAS_USER ?? 'parkbohyun',
  port: process.env.NAS_PORT ?? '9922',
  key:
    process.env.NAS_KEY ??
    join(process.env.USERPROFILE ?? process.env.HOME ?? '', '.ssh', 'synology_nas'),
  dir: process.env.NAS_DIR ?? '/volume1/docker/triphub',
};
const ORIGIN = process.env.APP_ORIGIN ?? 'https://trip.d-hub.kr';

function ssh(remote) {
  return execFileSync(
    'ssh',
    ['-i', NAS.key, '-p', NAS.port, `${NAS.user}@${NAS.host}`, remote],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
  ).trim();
}

/** 콜론으로 구분된 32바이트 16진수. 라우트(`assetlinks.json`)와 **같은 규칙**이어야 한다. */
const SHA256 = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/;

const args = process.argv.slice(2);

if (args.includes('--show') || args.length === 0) {
  const current = ssh(`grep -E '^TWA_' ${NAS.dir}/.env || echo '(TWA 항목 없음)'`);
  console.log('\nNAS .env:');
  console.log(current.replace(/^/gm, '  '));
  const res = await fetch(`${ORIGIN}/.well-known/assetlinks.json`).catch(() => null);
  console.log(`\nassetlinks.json: HTTP ${res?.status ?? '연결 실패'}`);
  if (res?.ok) console.log(JSON.stringify(await res.json(), null, 1).replace(/^/gm, '  '));
  else console.log('  (지문이 없거나 형식이 틀리면 404 — 그게 정상 동작이다)');
  if (args.length === 0) {
    console.log('\n지문을 넣으려면: node scripts/set-twa-fingerprint.mjs <지문> [지문2 ...]');
  }
  process.exit(0);
}

/* ── 형식 검사 — 넣기 전에 걸러야 404 를 헤매지 않는다 ── */
const prints = args.map((a) => a.trim().toUpperCase().replace(/^SHA256:\s*/i, ''));
const bad = prints.filter((p) => !SHA256.test(p));
if (bad.length > 0) {
  console.error('\n지문 형식이 올바르지 않습니다. 콜론으로 구분된 32바이트 16진수여야 합니다.');
  console.error('예: AB:CD:EF:...:12  (총 32쌍, 95자)');
  for (const p of bad) {
    console.error(`  ✗ ${p.slice(0, 40)}${p.length > 40 ? '…' : ''}  (${p.length}자)`);
  }
  console.error('\nkeytool -list -v -keystore android.keystore -alias android 의 SHA256 줄을 그대로 쓰세요.');
  process.exit(1);
}
if (new Set(prints).size !== prints.length) {
  console.error('\n같은 지문이 두 번 들어 있습니다.');
  process.exit(1);
}

const value = prints.join(',');
console.log(`\n지문 ${prints.length}개를 NAS .env 에 넣습니다.`);
for (const p of prints) console.log(`  ${p.slice(0, 17)}…${p.slice(-8)}`);

/**
 * `.env` 수정. 콜론이 들어가므로 sed 구분자를 `|` 로 쓴다.
 * 항목이 없으면 추가한다 (`.env.example` 에 문서화된 이름과 같아야 한다).
 */
const remote = [
  `E=${NAS.dir}/.env`,
  `cp "$E" "$E.bak"`,
  `if grep -q '^TWA_SHA256_FINGERPRINTS=' "$E"; then`,
  `  sed -i 's|^TWA_SHA256_FINGERPRINTS=.*|TWA_SHA256_FINGERPRINTS=${value}|' "$E"`,
  `else`,
  `  printf '\\nTWA_SHA256_FINGERPRINTS=%s\\n' '${value}' >> "$E"`,
  `fi`,
  `grep -E '^TWA_' "$E"`,
].join('\n');

console.log('\n── .env 수정');
console.log(ssh(remote).replace(/^/gm, '  '));

console.log('── 재시작');
ssh(`${NAS.dir}/run.sh restart`);
await new Promise((r) => setTimeout(r, 3000));
console.log(ssh(`${NAS.dir}/run.sh status`).replace(/^/gm, '  '));

/* ── 실제 응답 확인 ── 여기까지 봐야 "됐다" 고 말할 수 있다 ── */
console.log('\n── assetlinks.json 확인');
const res = await fetch(`${ORIGIN}/.well-known/assetlinks.json`, {
  cache: 'no-store',
}).catch(() => null);

if (!res?.ok) {
  console.error(`  ✗ HTTP ${res?.status ?? '연결 실패'} — 아직 404 라면 값이 반영되지 않았습니다.`);
  process.exit(1);
}
const body = await res.json();
const target = body?.[0]?.target;
const got = target?.sha256_cert_fingerprints ?? [];
console.log(`  package_name : ${target?.package_name}`);
console.log(`  지문 ${got.length}개 반영`);

const missing = prints.filter((p) => !got.includes(p));
if (target?.package_name !== 'kr.dhub.triphub' || missing.length > 0) {
  console.error('  ✗ 응답이 기대와 다릅니다.');
  if (missing.length > 0) console.error(`    빠진 지문: ${missing.length}개`);
  process.exit(1);
}

console.log('\n✓ 완료 — TWA 가 이 도메인을 검증할 수 있습니다.');
console.log('  앱을 설치해 열었을 때 주소창이 보이지 않으면 성공입니다.');
