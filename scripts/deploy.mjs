#!/usr/bin/env node
/**
 * 로컬 PC → NAS 배포.
 *
 * 로컬에 docker 가 없고 NAS 에는 npm 이 없다. 그래서 이미지를 만들지 않고
 * Next standalone 실행본만 tar 로 올린다. (계획서 9-2)
 *
 *   npm run deploy              빌드 → 업로드 → NAS deploy.sh 실행
 *   npm run deploy -- --no-build   이미 빌드된 산출물로 배포
 *   npm run deploy -- --dry-run    tar 까지만 만들고 멈춤
 *   npm run deploy -- --sync-scripts  NAS 운영 스크립트(run.sh 등)만 갱신
 */
import { execFileSync, execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');

const NAS = {
  host: process.env.NAS_HOST ?? '172.30.1.77',
  port: process.env.NAS_PORT ?? '9922',
  user: process.env.NAS_USER ?? 'parkbohyun',
  key: process.env.NAS_KEY ?? join(process.env.USERPROFILE ?? process.env.HOME ?? '', '.ssh', 'synology_nas'),
  dir: process.env.NAS_DIR ?? '/volume1/docker/triphub',
};

const args = process.argv.slice(2);
const noBuild = args.includes('--no-build');
const dryRun = args.includes('--dry-run');
const syncScriptsOnly = args.includes('--sync-scripts');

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
    ['-i', NAS.key, '-p', NAS.port, `${NAS.user}@${NAS.host}`, remoteCmd],
    { stdio: 'inherit' },
  );
}

function scp(localPath, remotePath) {
  // -O : DSM 의 SSH 에는 SFTP 서브시스템이 없다. 최신 OpenSSH 기본값(SFTP)으로는
  //      "subsystem request failed" 로 실패하므로 레거시 SCP 프로토콜을 강제한다.
  return execFileSync(
    'scp',
    ['-O', '-i', NAS.key, '-P', NAS.port, localPath, `${NAS.user}@${NAS.host}:${remotePath}`],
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
