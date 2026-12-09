/**
 * 데모 여행 이름의 `[데모] ` 접두어를 떼거나 되붙인다.
 *
 *   node demo-prefix.mjs strip <id> ...
 *   node demo-prefix.mjs restore <id> ...
 *
 * **왜 필요한가**: 스토어 스크린샷에 `[데모]` 가 찍히면 그대로 심사에 올라간다.
 * 반대로 접두어가 없으면 `seed-demo.mjs --remove` 가 못 찾아 지워지지 않는다.
 * 그래서 캡처 직전에 떼고 끝나면 되붙인다.
 *
 * **반드시 id 로만 고른다.** 처음엔 이름으로 `where name = '오사카 3박4일'` 을 썼는데,
 * 같은 이름의 **실제 여행**이 있어서 그것까지 이름이 바뀌었다. 이름은 유일하지 않다 —
 * 데모와 실제를 가르는 유일한 기준은 id 다.
 */
import { execFileSync } from 'node:child_process';
import postgres from 'postgres';
import { nasTarget, sshArgs, sshHost } from '../../scripts/nas-target.mjs';

const PREFIX = '[데모] ';
const mode = process.argv[2];
const ids = process.argv.slice(3);
if ((mode !== 'strip' && mode !== 'restore') || ids.length === 0) {
  console.error('사용법: node demo-prefix.mjs strip|restore <id> ...');
  process.exit(1);
}

// 접속 좌표는 `.env.deploy`/환경변수에서만 온다 — 공개 저장소에 기본값을 두지 않는다 (R1)
const NAS = nasTarget();
const REMOTE_PORT = process.env.PG_REMOTE_PORT ?? '5433';
const LOCAL_PORT = process.env.PG_PROXY_LOCAL_PORT ?? '15434';

const raw = execFileSync('ssh', [...sshArgs(NAS), sshHost(NAS),
  `grep ^DATABASE_URL= ${NAS.dir}/.env`], { encoding: 'utf8' }).trim();
const url = raw
  .slice(raw.indexOf('=') + 1)
  .replace(`127.0.0.1:${REMOTE_PORT}`, `127.0.0.1:${LOCAL_PORT}`);
const sql = postgres(url, { max: 1, prepare: false, onnotice: () => {}, connect_timeout: 20 });

for (const id of ids) {
  const [row] = await sql`select id, name from trips where id = ${id}`;
  if (!row) { console.error(`  ${id}: 없는 여행 — 건너뜀`); continue; }

  const has = row.name.startsWith(PREFIX);
  if (mode === 'strip' && !has) { console.log(`  ${row.name}: 이미 접두어 없음`); continue; }
  if (mode === 'restore' && has) { console.log(`  ${row.name}: 이미 접두어 있음`); continue; }

  const next = mode === 'strip' ? row.name.slice(PREFIX.length) : PREFIX + row.name;
  await sql`update trips set name = ${next} where id = ${id}`;
  console.log(`  ${row.name} → ${next}`);
}

/* 실제 여행에 접두어가 잘못 붙지 않았는지 매번 확인한다 */
const tagged = await sql`select id, name from trips where name like ${PREFIX + '%'}`;
const stray = tagged.filter((r) => !ids.includes(r.id));
if (stray.length) {
  console.error('데모가 아닌 여행에 [데모] 가 붙어 있다:', stray.map((r) => `${r.id} ${r.name}`).join(', '));
  await sql.end();
  process.exit(1);
}
console.log(`확인: [데모] 붙은 여행 ${tagged.length}개 — 모두 지정한 id`);
await sql.end();
