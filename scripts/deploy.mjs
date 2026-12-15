#!/usr/bin/env node
/**
 * 로컬 PC → NAS 배포.
 *
 * 로컬에 docker 가 없고 NAS 에는 npm 이 없다. 그래서 이미지를 만들지 않고
 * Next standalone 실행본만 tar 로 올린다. (계획서 9-2)
 *
 *   npm run deploy              점검 → 빌드 → 업로드 → NAS deploy.sh 실행
 *   npm run deploy -- --no-build   이미 빌드된 산출물로 배포
 *   npm run deploy -- --dry-run    tar 까지만 만들고 멈춤 (점검도 건너뛴다 — 로컬 전용 모드다)
 *   npm run deploy -- --check      배포 전 점검만 하고 끝 (아무것도 바꾸지 않는다)
 *   npm run deploy -- --sync-scripts  NAS 운영 스크립트(run.sh 등)만 갱신
 *
 * PowerShell 에서도 위 형태 그대로 쓰면 된다 — PowerShell 이 `--` 를 지워버리는 것은
 * 아래 `flag()` 가 받아낸다. 확실히 하고 싶으면 `node scripts/deploy.mjs --dry-run`.
 */
import { execFileSync, execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { nasTarget, sshArgs, sshHost } from './nas-target.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');

// 접속 좌표는 코드가 아니라 `.env.deploy`/환경변수에서 온다 — 없으면 여기서 멈춘다 (R1)
const NAS = nasTarget();

const args = process.argv.slice(2);

/**
 * 플래그를 읽는다 — **npm 이 삼킨 경우까지 본다.**
 *
 * PowerShell 5.1 은 네이티브 명령에 넘기는 `--` 를 **없애버린다.** 그래서
 * `npm run deploy -- --dry-run` 이 `npm run deploy --dry-run` 이 되고, npm 은 그것을
 * 스크립트 인자가 아니라 **자기 설정 플래그**로 먹는다. 결과적으로 `process.argv` 에는
 * 아무것도 남지 않는다 — 즉 **`--dry-run` 이라고 쳤는데 진짜 배포가 돈다.**
 * (Git Bash 에서는 정상적으로 전달된다. 이 저장소의 주 셸이 PowerShell 이라 더 위험하다.)
 *
 * 다행히 npm 은 먹은 플래그를 `npm_config_<이름>` 환경변수로 남긴다. 그래서 둘 다 본다.
 * 실제로 측정한 값은 이렇다 (npm 11 · PowerShell 5.1):
 *
 *     npm run deploy -- --check --no-build
 *       PowerShell : argv=[]                      npm_config_check="true"  npm_config_build=""
 *       Git Bash   : argv=["--check","--no-build"]  (npm_config_* 없음)
 *
 * `--no-build` 가 `npm_config_build="false"` 가 아니라 **빈 문자열**이 되는 것에 주의한다.
 * 추측하지 말고 위 측정값에 맞춘다.
 *
 * 긍정 플래그는 `"true"` 만 참으로 본다. 빈 문자열까지 참으로 치면 `--no-check` 가
 * **점검 전용 모드를 켜는** 꼴이 된다.
 *
 * 이 함수가 없으면 아래 안전장치가 전부 **셸에 따라 꺼진다.** 점검이 셸 종류에 따라
 * 동작하면 그건 점검이 아니다.
 */
function flag(name) {
  if (args.includes(`--${name}`)) return true;

  const envKey = (n) => `npm_config_${n.replaceAll('-', '_')}`;

  if (process.env[envKey(name)] === 'true') return true;

  // `--no-build` → npm 은 `npm_config_build` 를 ""(관측값) 또는 "false" 로 남긴다.
  // `--build` 였다면 "true" 이므로 여기 걸리지 않는다.
  if (name.startsWith('no-')) {
    const v = process.env[envKey(name.slice(3))];
    if (v === '' || v === 'false') return true;
  }

  return false;
}

const noBuild = flag('no-build');
const dryRun = flag('dry-run');
const syncScriptsOnly = flag('sync-scripts');
/** 점검만 하고 끝낸다 — 읽기만 하므로 운영에 아무 영향이 없다 */
const checkOnly = flag('check');

const tag = stamp();
const stage = join(root, '_out', tag);
const tarball = join(root, '_out', `triphub-${tag}.tar.gz`);

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

function step(msg) {
  console.log(`\n[36m── ${msg}[0m`);
}

function sh(cmd, opts = {}) {
  execSync(cmd, { cwd: root, stdio: 'inherit', ...opts });
}

function ssh(remoteCmd) {
  return execFileSync(
    'ssh',
    [...sshArgs(NAS), sshHost(NAS), remoteCmd],
    { stdio: 'inherit' },
  );
}

/**
 * 출력을 받아와야 하는 경우 (`ssh` 는 stdio 를 그대로 흘려보내므로 읽을 수 없다).
 *
 * `BatchMode=yes` 는 **주지 않는다.** 키에 암호가 걸려 있으면 그 옵션이 물음 자체를
 * 막아버려서, 뒤따르는 `scp` 는 물어보고 통과할 상황에 점검만 먼저 실패한다.
 * 나머지 ssh 호출과 같은 조건으로 붙는 것이 맞다.
 */
function sshCapture(remoteCmd) {
  return execFileSync(
    'ssh',
    [...sshArgs(NAS), '-o', 'ConnectTimeout=20', sshHost(NAS), remoteCmd],
    { encoding: 'utf8' },
  );
}

function scp(localPath, remotePath) {
  // -O : DSM 의 SSH 에는 SFTP 서브시스템이 없다. 최신 OpenSSH 기본값(SFTP)으로는
  //      "subsystem request failed" 로 실패하므로 레거시 SCP 프로토콜을 강제한다.
  return execFileSync(
    'scp',
    ['-O', '-i', NAS.key, '-P', NAS.port, localPath, `${sshHost(NAS)}:${remotePath}`],
    { stdio: 'inherit' },
  );
}

/* ── NAS 운영 스크립트만 갱신하는 모드 ── */
if (syncScriptsOnly) {
  step('NAS 운영 스크립트 동기화');
  const nasFiles = ['run.sh', 'deploy.sh', 'backup_triphub.sh', 'docker-compose.yml'];
  for (const f of nasFiles) {
    scp(join(root, 'deploy', 'nas', f), `${NAS.dir}/${f}`);
  }
  ssh(`chmod 755 ${NAS.dir}/run.sh ${NAS.dir}/deploy.sh ${NAS.dir}/backup_triphub.sh`);
  console.log('\n완료.');
  process.exit(0);
}

/* ── 0. 배포 전 점검: 운영 `.env` ──
 *
 * `src/server/env.ts` 의 `requiredSecret()` 은 `SESSION_SECRET` 이 32자 미만이면 **던진다**
 * (보안 검토 G-05). 그런데 그 게터는 요청 때 평가되므로, 비밀이 짧아도 **배포는 그냥
 * 성공하고 첫 인증 요청에서야 터진다.** `deploy.sh` 의 헬스체크(`/api/health`)도 세션을
 * 읽지 않아 통과한다 — 즉 "배포 성공" 이라고 적힌 뒤에 로그인만 죽는다.
 *
 * 그래서 **올리기 전에** 묻는다. 빌드보다도 먼저 한다 — 어차피 막을 거면 2분짜리 빌드를
 * 돌리고 나서 막을 이유가 없다.
 *
 * ## 값은 절대 가져오지 않는다
 *
 * 길이만 받는다. 비밀을 로컬로 끌어오면 콘솔·CI 로그·셸 히스토리에 남을 길이 생기고,
 * 그건 이 점검이 막으려는 것보다 큰 위험이다. 판단에 필요한 것은 길이뿐이다.
 * (`scripts/smoke-remote.mjs` 는 값을 가져오는데, 그건 세션 쿠키를 **직접 서명**해야
 *  하기 때문이다. 여기는 그럴 이유가 없다.)
 *
 * ## 우회 수단을 두지 않는다
 *
 * `--skip-preflight` 같은 것을 만들지 않았다. 비밀이 짧다는 것은 **세션 쿠키를 아무나
 * 위조할 수 있다**는 뜻이라 "알고 있으니 넘어가자" 가 성립하지 않는다. 급히 되돌려야
 * 하는 상황은 이 스크립트를 지나지 않는다 — 롤백은 NAS 에서 `deploy.sh --rollback` 이다.
 */

/** `src/server/env.ts` 의 `MIN_SECRET_CHARS` 와 **같은 값**이어야 한다 (`env.test.ts` 가 지킨다) */
const MIN_SECRET_CHARS = 32;

function preflight() {
  step('배포 전 점검 (운영 .env)');

  // substr($0,16) — `SESSION_SECRET=` 가 15자다. 값 안에 `=` 가 있어도 안전하다.
  // 앞뒤 공백을 떼고 재는 것은 `env.ts` 가 `v.trim().length` 로 재는 것과 맞추기 위해서다.
  const awk =
    `awk '/^SESSION_SECRET=/{s=substr($0,16); gsub(/^[ \\t\\r]+|[ \\t\\r]+$/,"",s);` +
    ` print "len=" length(s); found=1; exit} END{if(!found) print "len=none"}'`;

  let out;
  try {
    out = sshCapture(
      `if [ -f ${NAS.dir}/.env ]; then echo env=ok; ${awk} ${NAS.dir}/.env; else echo env=missing; fi`,
    );
  } catch {
    // 여기서 못 붙으면 업로드도 못 한다. 점검을 건너뛰는 대신 그 사실을 알리고 멈춘다.
    console.error(`\nNAS 에 접속하지 못했습니다 — 점검을 할 수 없어 배포를 멈춥니다.`);
    console.error(`  확인: ssh -i <키> -p <포트> <계정>@<호스트> "ls ${NAS.dir}"`);
    process.exit(1);
  }

  if (/env=missing/.test(out)) {
    console.error(`\n${NAS.dir}/.env 가 없습니다. 릴리스는 이 파일을 심볼릭 링크로 당겨 씁니다`);
    console.error('(deploy.sh 의 "시크릿은 릴리스에 포함하지 않고 링크로 주입한다").');
    process.exit(1);
  }

  const len = /len=(\d+|none)/.exec(out)?.[1];

  if (len === 'none' || len === undefined) {
    console.error(`\n${NAS.dir}/.env 에 SESSION_SECRET 줄이 없습니다.`);
    process.exit(1);
  }

  if (Number(len) < MIN_SECRET_CHARS) {
    console.error(
      `\nSESSION_SECRET 이 너무 짧습니다 (${len}자, 최소 ${MIN_SECRET_CHARS}자). 배포를 멈춥니다.`,
    );
    console.error('\n이 상태로 올리면 배포는 성공하고 **첫 인증 요청에서** 터집니다.');
    console.error('\n새 값 만들기:');
    console.error(
      '  node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'base64url\'))"',
    );
    console.error(`\n${NAS.dir}/.env 의 SESSION_SECRET 을 바꾸고 다시 배포하세요.`);
    console.error('**바꾸면 기존 세션이 전부 무효가 되어 전원이 한 번 로그아웃됩니다.**');
    process.exit(1);
  }

  // 길이만 적는다 — 값은 받아오지도 않았다
  console.log(`SESSION_SECRET 길이 ${len}자 (최소 ${MIN_SECRET_CHARS}자) — 통과`);
}

if (checkOnly) {
  preflight();
  console.log('\n점검만 하고 종료합니다 (--check). 아무것도 바꾸지 않았습니다.');
  process.exit(0);
} else if (dryRun) {
  console.log('\n--dry-run: 운영 .env 점검을 건너뜁니다 (NAS 에 붙지 않는 모드).');
} else {
  preflight();
}

/* ── 1. 빌드 ── */
if (!noBuild) {
  step('빌드 (next build --standalone)');
  sh('npm run build');
} else {
  console.log('빌드 생략 (--no-build)');
}

const standalone = join(root, '.next', 'standalone');
if (!existsSync(join(standalone, 'server.js'))) {
  console.error('\n.next/standalone/server.js 가 없습니다. next.config.mjs 의 output:"standalone" 을 확인하세요.');
  process.exit(1);
}

/* ── 2. 릴리스 조립 ──
 * standalone 은 server.js + 최소 node_modules 만 담는다.
 * 정적 파일(.next/static)과 public 은 Next 가 복사하지 않으므로 직접 넣는다.
 * 마이그레이션 SQL 과 실행기도 함께 올려 NAS 에서 적용할 수 있게 한다. */
step(`릴리스 조립: ${tag}`);
rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });

cpSync(standalone, stage, { recursive: true });
cpSync(join(root, '.next', 'static'), join(stage, '.next', 'static'), { recursive: true });
if (existsSync(join(root, 'public'))) {
  cpSync(join(root, 'public'), join(stage, 'public'), { recursive: true });
}
cpSync(join(root, 'drizzle'), join(stage, 'drizzle'), { recursive: true });

// 운영 도구는 릴리스에 같이 넣는다. NAS 에서 실행해야 하는 것들이고
// (SSH 로컬 포워딩이 안 되므로 DB 작업은 NAS 위에서 한다), 릴리스마다 따로 올리면 잊는다.
mkdirSync(join(stage, 'scripts'), { recursive: true });
for (const name of ['migrate.mjs', 'verify-db.mjs', 'smoke-e2e.mjs', 'seed-demo.mjs']) {
  cpSync(join(root, 'scripts', name), join(stage, 'scripts', name));
}

// migrate.mjs 는 앱 번들 밖에서 독립 실행된다.
// Next standalone 은 서버 코드를 번들링하므로 `postgres` 를 node_modules 에 남기지 않는다
// (남는 건 next/react/sharp 같은 external 뿐). 순수 JS 패키지이므로 그대로 동봉한다.
const pgSrc = join(root, 'node_modules', 'postgres');
if (!existsSync(pgSrc)) {
  console.error('node_modules/postgres 가 없습니다. npm install 을 먼저 실행하세요.');
  process.exit(1);
}
cpSync(pgSrc, join(stage, 'node_modules', 'postgres'), { recursive: true });

/* ── 3. tar ── */
step('압축');
// **상대 경로로만 호출한다.** PATH 에 GNU tar(Git 동봉)가 먼저 잡히면
// `F:\...` 를 `host:file` 로 해석해서 "Cannot connect to F:" 로 죽는다.
// 상대 경로에는 콜론이 없으므로 bsdtar/GNU tar 양쪽에서 안전하다.
sh(`tar -czf "_out/triphub-${tag}.tar.gz" -C "_out/${tag}" .`);
const mb = (statSync(tarball).size / 1024 / 1024).toFixed(1);
console.log(`${tarball} (${mb} MB)`);

if (dryRun) {
  console.log('\n--dry-run: 업로드하지 않고 종료합니다.');
  process.exit(0);
}

/* ── 4. 업로드 ── */
step('업로드');
ssh(`mkdir -p ${NAS.dir}/incoming ${NAS.dir}/releases`);
scp(tarball, `${NAS.dir}/incoming/triphub-${tag}.tar.gz`);

/* ── 5. NAS 배포 실행 ── */
step('NAS 배포 실행');
ssh(`${NAS.dir}/deploy.sh ${tag}`);

/* ── 6. 로컬 정리 ── */
rmSync(stage, { recursive: true, force: true });
console.log(`\n[32m배포 완료: ${tag}[0m`);
console.log(`  상태 확인: ssh … "${NAS.dir}/run.sh status"`);
console.log(`  롤백:      ssh … "${NAS.dir}/deploy.sh --rollback"`);
