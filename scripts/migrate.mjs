#!/usr/bin/env node
/**
 * 마이그레이션 적용기.
 *
 * drizzle-kit 은 SQL 파일 "작성"에만 쓴다 (`npm run db:generate`).
 * 실제 적용은 이 스크립트가 한다. 이유:
 *   - NAS 런타임은 node v18.18.2 이고 npm 이 없다. standalone 실행본에는
 *     앱이 실제로 import 하는 모듈만 포함되므로 drizzle-orm 의 migrator 는
 *     릴리스에 들어있지 않을 수 있다. `postgres` 하나만으로 동작해야 안전하다.
 *   - 트리거·뷰·부분 인덱스가 섞인 커스텀 SQL 을 그대로 적용해야 한다.
 *
 * 사용법
 *   node scripts/migrate.mjs            적용
 *   node scripts/migrate.mjs --status   적용 현황만 출력
 *   node scripts/migrate.mjs --dry-run  적용할 파일만 출력
 */
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const migrationsDir = join(root, 'drizzle');

/* ── .env 로딩 (Node 18 호환: --env-file 사용하지 않음) ── */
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
    let value = line.slice(eq + 1).trim();
    if (value.length > 1 && /^(".*"|'.*')$/.test(value)) value = value.slice(1, -1);
    process.env[key] = value;
  }
}

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL 이 없습니다. .env / .env.local 을 확인하세요.');
  process.exit(1);
}

const mode = process.argv.includes('--status')
  ? 'status'
  : process.argv.includes('--dry-run')
    ? 'dry-run'
    : 'apply';

const files = existsSync(migrationsDir)
  ? readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort()
  : [];

if (files.length === 0) {
  console.error(`마이그레이션 파일이 없습니다: ${migrationsDir}`);
  process.exit(1);
}

const sql = postgres(url, { max: 1, idle_timeout: 5, connect_timeout: 15, prepare: false });

/**
 * 적용 기록용 해시.
 *
 * **줄바꿈을 LF 로 맞춘 뒤 해시한다.** 그냥 바이트를 해시하면 Windows 체크아웃에서
 * `core.autocrlf` 가 CRLF 로 바꿔 놓는 순간 **내용이 같은데 해시가 달라진다.**
 * 실제로 겪었다: `0018` 을 한 글자도 고치지 않았는데 "적용 후 내용이 변경됨" 경고가
 * 떴고, 그 경고가 `exitCode = 2` 를 만들어 **배포 전체가 멈췄다**(`deploy.sh` 는
 * 마이그레이션 실패를 교체 중단으로 본다). SQL 의 의미는 줄바꿈 종류와 무관하므로,
 * 여기서 정규화하는 것이 맞다.
 */
const hashOf = (text) =>
  createHash('sha256').update(String(text).replace(/\r\n/g, '\n')).digest('hex').slice(0, 16);

/**
 * 옛 방식(바이트 그대로) 해시의 **모든 줄바꿈 변형.**
 *
 * 기록된 해시가 어느 줄바꿈으로 올라간 파일에서 나왔는지는 알 수 없다 — 같은 저장소를
 * Windows 와 Linux 에서 번갈아 배포했으면 파일마다 다르다(실제로 0018 은 LF 해시,
 * 0017·0019 는 CRLF 해시로 기록돼 있었다). 그래서 **양쪽을 다 비교한다.**
 * 하나라도 맞으면 내용이 같은 것이고, 그건 드리프트가 아니다.
 */
const legacyHashesOf = (text) => {
  const lf = String(text).replace(/\r\n/g, '\n');
  const h = (s) => createHash('sha256').update(Buffer.from(s, 'utf8')).digest('hex').slice(0, 16);
  return new Set([h(text), h(lf), h(lf.replace(/\n/g, '\r\n'))]);
};

try {
  await sql`
    CREATE TABLE IF NOT EXISTS __migrations (
      name        text PRIMARY KEY,
      hash        text NOT NULL,
      applied_at  timestamptz NOT NULL DEFAULT now()
    )
  `;

  const applied = new Map(
    (await sql`SELECT name, hash FROM __migrations`).map((r) => [r.name, r.hash]),
  );

  let pending = 0;
  let drift = 0;

  for (const name of files) {
    const body = readFileSync(join(migrationsDir, name), 'utf8');
    const hash = hashOf(body);
    const prev = applied.get(name);

    if (prev) {
      if (prev !== hash) {
        /**
         * **줄바꿈만 다른 경우는 드리프트가 아니다.** 옛 기록은 바이트를 그대로
         * 해시했으므로, 같은 파일이 CRLF 로 체크아웃되면 값이 달라진다. 그때는
         * 기록을 새 방식으로 **다시 적고** 넘어간다 — 내용은 한 글자도 다르지 않다.
         */
        if (legacyHashesOf(body).has(prev)) {
          if (mode === 'apply') {
            await sql`UPDATE __migrations SET hash = ${hash} WHERE name = ${name}`;
            console.log(`✓ ${name} (줄바꿈만 달라 기록 해시를 갱신했습니다)`);
          } else {
            console.log(`✓ ${name} (기록 해시가 옛 방식 — 적용 시 갱신됩니다)`);
          }
          continue;
        }
        // 이미 적용한 파일을 나중에 고친 경우 — 되돌릴 수 없으므로 경고만 하고 건너뛴다.
        console.warn(`⚠ ${name}: 적용 후 내용이 변경됨 (DB=${prev} 파일=${hash}).`);
        console.warn('  이미 적용된 마이그레이션은 수정하지 말고 새 파일을 추가하세요.');
        drift += 1;
      } else if (mode === 'status') {
        console.log(`✓ ${name}`);
      }
      continue;
    }

    pending += 1;
    if (mode !== 'apply') {
      console.log(`… ${name} (미적용)`);
      continue;
    }

    const statements = body
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && !/^(--[^\n]*\n?)*$/.test(s));

    process.stdout.write(`→ ${name} (${statements.length} statements) … `);
    await sql.begin(async (tx) => {
      for (const statement of statements) {
        await tx.unsafe(statement);
      }
      await tx`INSERT INTO __migrations (name, hash) VALUES (${name}, ${hash})`;
    });
    console.log('완료');
  }

  if (mode === 'status') {
    console.log(`\n총 ${files.length}개 · 미적용 ${pending}개 · 불일치 ${drift}개`);
  } else if (pending === 0) {
    console.log('적용할 마이그레이션이 없습니다 (최신 상태).');
  }

  if (drift > 0 && mode === 'apply') process.exitCode = 2;
} catch (err) {
  console.error('\n마이그레이션 실패:');
  console.error(err?.message ?? err);
  if (err?.position) console.error(`  position: ${err.position}`);
  process.exitCode = 1;
} finally {
  await sql.end({ timeout: 5 });
}
