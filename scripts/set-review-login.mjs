#!/usr/bin/env node
/**
 * 심사용 로그인(구글 플레이 심사자 전용) 아이디·비밀번호를 NAS `.env` 에 넣는다.
 *
 *   node scripts/set-review-login.mjs            아이디·비밀번호를 물어서 설정
 *   node scripts/set-review-login.mjs --show     현재 설정 상태만 확인
 *   node scripts/set-review-login.mjs --off      기능 끄기 (환경변수 제거)
 *
 * **비밀번호는 입력을 감춘 채로 받는다. 명령줄 인자로 받지 않는다** —
 * 인자로 주면 셸 히스토리와 프로세스 목록(`ps`)에 그대로 남는다.
 * 그래서 이 스크립트는 **사람이 직접 터미널에서** 실행해야 한다(TTY 필요).
 *
 * 저장되는 것은 비밀번호가 아니라 scrypt 해시다. `.env` 가 유출돼도 원문은 복원되지 않는다.
 *
 * 마지막에 **실제 로그인 요청을 보내 확인**한다 — 넣었다고 되는 게 아니라
 * 라우트가 200 을 주는 것까지 봐야 "됐다" 고 말할 수 있다.
 */
import { execFileSync } from 'node:child_process';
import { randomBytes, scrypt } from 'node:crypto';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

/**
 * 해시 생성. `src/lib/password-hash.ts` 와 **같은 형식·같은 파라미터**여야 한다.
 * (노드는 `.ts` 를 직접 import 할 수 없어 앱 코드를 재사용하지 못한다.)
 *
 * 형식이 어긋나면 앱의 `parseHash` 가 null 을 주고 로그인이 조용히 실패한다 —
 * 그래서 이 스크립트는 마지막에 **실제 로그인 요청을 보내 확인**한다. 그 검사가
 * 여기 상수와 앱 상수가 맞는지 확인해 주는 유일한 장치다.
 */
const SCRYPT = { N: 32768, r: 8, p: 1, keyLen: 32 };

function hashPassword(pw) {
  return new Promise((res, rej) => {
    const salt = randomBytes(16);
    scrypt(
      pw,
      salt,
      SCRYPT.keyLen,
      { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, maxmem: 256 * SCRYPT.N * SCRYPT.r },
      (e, key) =>
        e
          ? rej(e)
          : res(
              ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('hex'), key.toString('hex')].join(':'),
            ),
    );
  });
}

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
  return execFileSync('ssh', ['-i', NAS.key, '-p', NAS.port, `${NAS.user}@${NAS.host}`, remote], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  }).trim();
}

const args = process.argv.slice(2);

/** 현재 상태 — **해시는 앞 12자만 보여준다.** 전체를 찍으면 로그·스크롤백에 남는다 */
function show() {
  const raw = ssh(
    `grep -E '^REVIEW_LOGIN_' ${NAS.dir}/.env || echo '(REVIEW_LOGIN 항목 없음 — 기능 꺼짐)'`,
  );
  console.log('\nNAS .env:');
  for (const line of raw.split('\n')) {
    const m = /^REVIEW_LOGIN_HASH=(.*)$/.exec(line);
    console.log('  ' + (m ? `REVIEW_LOGIN_HASH=${m[1].slice(0, 12)}… (${m[1].length}자)` : line));
  }
}

if (args.includes('--show')) {
  show();
  const res = await fetch(`${ORIGIN}/api/auth/review`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: 'probe', password: 'probe' }),
  }).catch(() => null);
  console.log(`\n/api/auth/review: HTTP ${res?.status ?? '연결 실패'}`);
  console.log(
    res?.status === 404
      ? '  404 = 기능 꺼짐 (환경변수 없음)'
      : res?.status === 401
        ? '  401 = 기능 켜짐 (아이디/비밀번호 불일치 — 정상 응답)'
        : '  예상과 다른 응답입니다.',
  );
  process.exit(0);
}

if (args.includes('--off')) {
  console.log('\n심사용 로그인을 끕니다 (환경변수 제거).');
  console.log(
    ssh(
      [
        `E=${NAS.dir}/.env`,
        `cp "$E" "$E.bak"`,
        `sed -i '/^REVIEW_LOGIN_ID=/d;/^REVIEW_LOGIN_HASH=/d' "$E"`,
        `grep -cE '^REVIEW_LOGIN_' "$E" || true`,
      ].join('\n'),
    ).replace(/^/gm, '  '),
  );
  ssh(`${NAS.dir}/run.sh restart`);
  await new Promise((r) => setTimeout(r, 3000));
  const res = await fetch(`${ORIGIN}/api/auth/review`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: 'x', password: 'x' }),
  }).catch(() => null);
  if (res?.status !== 404) {
    console.error(`\n✗ 아직 꺼지지 않았습니다 (HTTP ${res?.status ?? '연결 실패'})`);
    process.exit(1);
  }
  console.log('\n✓ 꺼졌습니다 — 라우트가 404, 로그인 화면의 입구도 사라집니다.');
  process.exit(0);
}

/* ── 입력 받기 ── */
if (!process.stdin.isTTY) {
  console.error('\n이 스크립트는 터미널에서 직접 실행해야 합니다 (비밀번호 입력을 감추기 위해).');
  console.error('  PowerShell:  node scripts/set-review-login.mjs');
  process.exit(1);
}

const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });

/**
 * 입력 에코를 끄는 지점은 `rl.output.write` 가 아니라 **`rl._writeToOutput`** 이다.
 * readline 은 키를 받을 때마다 이 내부 훅으로 되쓰기 때문에, output 스트림만 막으면
 * 프롬프트만 사라지고 비밀번호는 그대로 화면에 찍힌다.
 */
let muted = false;
const origWrite = rl._writeToOutput.bind(rl);
rl._writeToOutput = (s) => {
  if (!muted) origWrite(s);
};

const ask = (q) => new Promise((res) => rl.question(q, res));

async function askHidden(q) {
  process.stdout.write(q);
  muted = true;
  const answer = await new Promise((res) => rl.question('', res));
  muted = false;
  process.stdout.write('\n');
  return answer;
}

console.log('\n심사용 로그인 설정 — 구글 플레이 심사자가 카카오 계정 없이 들어오는 경로입니다.');
console.log('여기 넣는 아이디·비밀번호를 Play Console → 앱 콘텐츠 → 앱 액세스 권한에 그대로 적습니다.\n');

const id = (await ask('아이디 (예: play-reviewer): ')).trim();
if (!id || /\s/.test(id)) {
  console.error('아이디는 공백 없이 한 줄이어야 합니다.');
  rl.close();
  process.exit(1);
}

const pw = await askHidden('비밀번호 (화면에 표시되지 않습니다): ');
const pw2 = await askHidden('비밀번호 확인: ');
rl.close();

if (pw !== pw2) {
  console.error('\n두 번 입력한 비밀번호가 다릅니다.');
  process.exit(1);
}
if (pw.length < 12) {
  // 아이디가 하나로 고정돼 있어 공격자는 비밀번호만 노린다 — 짧으면 안 된다
  console.error('\n비밀번호는 12자 이상으로 하세요 (아이디가 고정이라 비밀번호만 공격받습니다).');
  process.exit(1);
}

const hash = await hashPassword(pw);
if (!/^scrypt:\d+:\d+:\d+:[0-9a-f]{32}:[0-9a-f]{64}$/.test(hash)) {
  console.error('\n해시 형식이 예상과 다릅니다 — 앱이 검증하지 못합니다.');
  process.exit(1);
}
if (hash.includes('$')) {
  // `run.sh` 가 `.env` 를 셸에서 source 하므로 `$` 가 들어가면 값이 조용히 잘린다
  console.error('\n해시에 $ 가 들어 있습니다 — .env 를 거치며 잘립니다.');
  process.exit(1);
}

/* ── .env 반영 ── 줄을 지우고 다시 추가한다 (sed 치환은 특수문자에서 실수하기 쉽다) ── */
console.log('\n── .env 수정');
console.log(
  ssh(
    [
      `E=${NAS.dir}/.env`,
      `cp "$E" "$E.bak"`,
      `sed -i '/^REVIEW_LOGIN_ID=/d;/^REVIEW_LOGIN_HASH=/d' "$E"`,
      `printf '\\nREVIEW_LOGIN_ID=%s\\nREVIEW_LOGIN_HASH=%s\\n' '${id}' '${hash}' >> "$E"`,
      `grep -c '^REVIEW_LOGIN_' "$E"`,
    ].join('\n'),
  ).replace(/^/gm, '   항목 수: '),
);

console.log('── 재시작');
ssh(`${NAS.dir}/run.sh restart`);
await new Promise((r) => setTimeout(r, 4000));
console.log(ssh(`${NAS.dir}/run.sh status`).replace(/^/gm, '  '));

/* ── 실제 로그인으로 확인 ── */
console.log('\n── 로그인 확인');
const post = (body) =>
  fetch(`${ORIGIN}/api/auth/review`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    redirect: 'manual',
  }).catch(() => null);

const wrong = await post({ id, password: pw + 'x' });
console.log(`  틀린 비밀번호 → HTTP ${wrong?.status ?? '연결 실패'} ${wrong?.status === 401 ? '✓' : '✗'}`);

const right = await post({ id, password: pw });
console.log(`  맞는 비밀번호 → HTTP ${right?.status ?? '연결 실패'} ${right?.ok ? '✓' : '✗'}`);
const gotCookie = /th_session=/.test(right?.headers.get('set-cookie') ?? '');
console.log(`  세션 쿠키 발급 → ${gotCookie ? '✓' : '✗'}`);

if (wrong?.status !== 401 || !right?.ok || !gotCookie) {
  console.error('\n✗ 확인에 실패했습니다. NAS 로그를 보세요: run.sh logs');
  process.exit(1);
}

console.log('\n✓ 완료. Play Console → 앱 콘텐츠 → 앱 액세스 권한에 이 아이디와 비밀번호를 넣으세요.');
console.log('  문구: deploy/play/app-access.md');
console.log('  비밀번호는 이 화면에 찍히지 않았습니다 — 비밀번호 관리자에 따로 저장하세요.');
