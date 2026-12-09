/**
 * NAS 접속 좌표를 읽는 **한 곳**.
 *
 * ## 왜 기본값을 없앴나 (보안 검토 R1)
 *
 * 이 저장소는 공개다. 예전에는 다섯 개 스크립트가 각각
 * `process.env.NAS_HOST ?? '172.30.1.77'` 처럼 **내부 IP·SSH 포트·계정명을 기본값으로**
 * 들고 있었다. 사설 IP 라 밖에서 바로 닿지는 않지만, "포트 9922 + 계정명" 조합은
 * DDNS·포트포워딩·VPN 경로를 아는 사람에게 그대로 재료가 된다. 공개 저장소에서
 * 공격자가 추측하지 않아도 되는 것을 하나라도 줄이는 것이 이 모듈의 목적이다.
 *
 * ## 그래서 어떻게 읽는가
 *
 * 1. 셸 환경변수
 * 2. 저장소 루트의 `.env.deploy` (gitignore 의 `.env.*` 에 이미 걸린다)
 *
 * 없으면 **멈춘다.** 기본값으로 조용히 엉뚱한 곳에 붙는 것보다 낫다 —
 * 배포 스크립트가 틀린 호스트에 `rsync` 하는 사고는 되돌리기 어렵다.
 *
 * 값 채우는 법은 `.env.deploy.example` 에 있다.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEPLOY_ENV = join(root, '.env.deploy');

/** `.env.deploy` 를 읽어 **비어 있는 키만** 채운다 (셸 환경변수가 항상 이긴다). */
function loadDeployEnv() {
  if (!existsSync(DEPLOY_ENV)) return;
  for (const line of readFileSync(DEPLOY_ENV, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq < 1) continue;
    const key = t.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    if (process.env[key]) continue;
    let value = t.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

const HELP = [
  '',
  'NAS 접속 정보가 없습니다. 둘 중 하나로 채우세요.',
  '',
  '  1) 저장소 루트에 .env.deploy 를 만든다 (gitignore 됨)',
  '       cp .env.deploy.example .env.deploy   # 값을 채운다',
  '  2) 셸 환경변수로 넘긴다',
  '       NAS_HOST=… NAS_USER=… NAS_PORT=… npm run deploy',
  '',
  '값은 공개 저장소에 들어가면 안 된다 — 코드에 적지 말 것 (보안 검토 R1).',
  '',
].join('\n');

function need(name) {
  loadDeployEnv();
  const v = process.env[name]?.trim();
  if (!v) {
    console.error(`환경변수 ${name} 가 없습니다.${HELP}`);
    process.exit(1);
  }
  return v;
}

function optional(name, fallback) {
  loadDeployEnv();
  return process.env[name]?.trim() || fallback;
}

/**
 * SSH 키 경로. **이것만 기본값을 둔다** — 경로는 각자 PC 안의 위치일 뿐이고
 * 서버를 가리키지 않아서 공개돼도 공격자에게 주는 정보가 없다.
 */
function defaultKey() {
  const home = process.env.USERPROFILE ?? process.env.HOME ?? '';
  return join(home, '.ssh', 'synology_nas');
}

/** 배포 대상 NAS. 필수 값이 하나라도 없으면 그 자리에서 종료한다. */
export function nasTarget() {
  return {
    host: need('NAS_HOST'),
    user: need('NAS_USER'),
    port: optional('NAS_PORT', '22'),
    key: optional('NAS_KEY', defaultKey()),
    dir: optional('NAS_DIR', '/volume1/docker/triphub'),
  };
}

/** `ssh`/`scp` 에 그대로 넘길 공통 인자 */
export function sshArgs(nas) {
  return ['-i', nas.key, '-p', nas.port];
}

/** `user@host` */
export function sshHost(nas) {
  return `${nas.user}@${nas.host}`;
}

/** 서비스 공개 주소. 역시 기본값을 두지 않는다. */
export function appOrigin() {
  return need('APP_ORIGIN').replace(/\/$/, '');
}
