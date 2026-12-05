/*
 * 운영 URL 로 스모크 실행. NAS `.env` 에서 필요한 값만 가져와 자식 환경으로 넘긴다.
 *
 * 경로를 `join()` 으로 만드는 이유: 셸 히어독을 거치면 `'\\.ssh\\key'` 의 백슬래시가
 * 먹혀 `.sshkey` 가 된다. 그러면 ssh 가 엉뚱한 키로 붙으려다 연결이 끊긴다.
 *
 * SESSION_SECRET 도 함께 가져오는 이유: 스모크는 세션 쿠키를 **직접 서명**하므로
 * 개발용 시크릿으로 서명하면 서버가 전부 401 로 막고, 그게 기능 고장처럼 보인다.
 */
import { execFileSync, spawn } from 'node:child_process';
import { join } from 'node:path';

const KEY = join(process.env.USERPROFILE ?? process.env.HOME ?? '', '.ssh', 'synology_nas');
const raw = execFileSync(
  'ssh',
  [
    '-i', KEY, '-p', '9922', 'parkbohyun@172.30.1.77',
    'grep -E "^(DATABASE_URL|SESSION_SECRET|KAKAO_REST_API_KEY)=" /volume1/docker/triphub/.env',
  ],
  { encoding: 'utf8' },
);

const env = {};
for (const line of raw.split(/\r?\n/)) {
  const i = line.indexOf('=');
  if (i > 0) env[line.slice(0, i)] = line.slice(i + 1).trim();
}
env.DATABASE_URL = env.DATABASE_URL.replace('127.0.0.1:5433', '127.0.0.1:15434');
console.log('NAS 에서 가져온 항목:', Object.keys(env).join(', '));

const c = spawn(process.execPath, ['scripts/smoke-e2e.mjs', '--base', 'https://trip.d-hub.kr'], {
  env: { ...process.env, ...env },
  stdio: 'inherit',
});
c.on('exit', (code) => process.exit(code ?? 1));
