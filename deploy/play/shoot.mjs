/**
 * 에뮬레이터의 TWA 화면을 순서대로 캡처한다.
 *
 *   node shoot.mjs <출력폴더> <번호:경로> ...
 *   node shoot.mjs out 01:/t/abc 02:/t/abc/plan
 *
 * **왜 딥링크로 이동하나**: TWA 는 주소창이 없어서 URL 을 직접 못 넣는다. 대신
 * `am start -a VIEW -d <url> kr.dhub.triphub` 로 보내면 Digital Asset Links 검증을 통한
 * 앱이 그 URL 을 자기 안에서 연다. 탭 좌표를 찍는 방식보다 화면이 바뀐 걸 확신할 수 있다.
 *
 * 캡처 크기는 `wm size 1080x1920` 로 미리 맞춰 둔다 — 플레이는 긴 변이 짧은 변의
 * 2배를 넘으면 거부하므로 기본값 1080×2220 으로는 못 올린다.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ADB = `${process.env.USERPROFILE}\\.bubblewrap\\android_sdk\\platform-tools\\adb.exe`;
const PKG = 'kr.dhub.triphub';
const ORIGIN = 'https://trip.d-hub.kr';

const [outDir, ...specs] = process.argv.slice(2);
if (!outDir || specs.length === 0) {
  console.error('사용법: node shoot.mjs <출력폴더> <번호:경로> ...');
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });

const adb = (...args) => execFileSync(ADB, args, { encoding: 'utf8' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** PNG 헤더에서 크기를 읽는다 — 규격 검사를 캡처 직후에 해야 나중에 다시 안 찍는다 */
function pngSize(buf) {
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

/**
 * 목표 URL 로 보내기 전에 **다른 URL 을 한 번 거친다.**
 *
 * 이미 그 URL 이 열려 있으면 `am start` 는 "Activity not started, intent has been
 * delivered to currently running top-most instance" 만 남기고 **아무것도 안 한다.**
 * 그러면 화면이 안 바뀐 채로 캡처돼서, 예전 내용이 찍힌 걸 모르고 넘어간다.
 * (이 함정으로 접두어가 남은 화면과 엉뚱한 탭을 각각 한 번씩 찍었다.)
 *
 * `am force-stop kr.dhub.triphub` 으로는 안 된다 — 실제로 화면을 들고 있는 건
 * **Chrome 의 커스텀 탭 태스크**라서 앱을 내려도 이전 URL 이 그대로 복원된다.
 */
const SENTINEL = '/privacy';

/** 이동이 실제로 일어났는지 확인한다. 안 일어났으면 캡처는 거짓말이 된다 */
function navigate(path) {
  const out = adb('shell', 'am', 'start', '-a', 'android.intent.action.VIEW',
    '-d', `${ORIGIN}${path}`, PKG);
  return !/Activity not started/i.test(out);
}

let failed = 0;
for (const spec of specs) {
  const i = spec.indexOf(':');
  const name = spec.slice(0, i);
  const path = spec.slice(i + 1);

  if (path !== SENTINEL) {
    navigate(SENTINEL);
    await sleep(3000);
  }
  if (!navigate(path)) {
    console.error(`${name}: 이동하지 않았다 (${path}) — 캡처 건너뜀`);
    failed++;
    continue;
  }
  await sleep(6000);

  const buf = execFileSync(ADB, ['exec-out', 'screencap', '-p'], { maxBuffer: 64 << 20 });
  const { w, h } = pngSize(buf);
  const file = join(outDir, `${name}.png`);
  writeFileSync(file, buf);

  // 플레이 규격: 각 변 320~3840, 긴 변 ≤ 짧은 변 × 2
  const short = Math.min(w, h);
  const long = Math.max(w, h);
  const ok = short >= 320 && long <= 3840 && long <= short * 2;
  if (!ok) failed++;
  console.log(`${name}.png  ${w}×${h}  ${(buf.length / 1024).toFixed(0)}KB  ${ok ? '규격 OK' : '규격 위반 ←'}  ${path}`);
}

if (failed) {
  console.error(`\n${failed}장이 플레이 규격에 어긋난다 — 업로드하면 거부된다`);
  process.exit(1);
}
