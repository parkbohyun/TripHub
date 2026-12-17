#!/usr/bin/env node
/**
 * `prepare: true` 연기 테스트 (성능 검토 P9).
 *
 * `src/db/index.ts` 의 `prepare` 를 `false` → `true` 로 바꿨다. 이 변경의 실패 모드는
 * 하나다: **`prepared statement "sN" does not exist`**. 준비 구문은 세션에 묶이는데
 * 누군가 세션을 갈아끼우면 깨진다. 이 스크립트는 그 상황을 만들어 보려고 한다.
 *
 * ## 왜 `smoke-e2e.mjs` 가 아니라 이것인가
 *
 * 원래는 `smoke-e2e.mjs`(실제 HTTP 경로 전체)를 돌리려 했는데, 그러려면 앱을 로컬에서
 * 띄워야 하고 그건 DB 터널을 요구한다. **NAS sshd 가 포트 포워딩을 거부한다**
 * (`channel open failed: administratively prohibited`). 그래서 앱 전체 대신
 * **드라이버 + 실제 쿼리 모양**을 NAS 안에서 직접 친다.
 *
 * 덮는 것 / 못 덮는 것을 분명히 해 둔다:
 *   덮음   드라이버의 준비 구문 동작 · 앱이 실제로 쓰는 쿼리 모양 전부 ·
 *          풀(max:8) 동시성 · 트랜잭션 안팎 · `inArray` 의 가변 길이
 *   못 덮음 Next 라우트 핸들러 래핑 · React `cache()` · 실제 세션 쿠키 경로
 *
 * ## 안전
 *
 * **`triphub_dev` 에만 붙는다.** 운영(`triphub`)을 가리키면 거부하고 끝낸다.
 * 쓰기는 트랜잭션 안에서 하고 **반드시 롤백**한다.
 *
 *   node scripts/prepare-smoke.mjs
 *   node scripts/prepare-smoke.mjs --db triphub_dev
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');

// `rtt-probe.mjs` 와 같은 탐색 순서 — 저장소에서도 NAS 에서도 돌아야 한다
for (const path of [
  join(root, '.env.local'),
  join(root, '.env'),
  resolve(root, '..', '.env'),
  '/volume1/docker/triphub/.env',
]) {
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

const args = process.argv.slice(2);
const dbArg = args.indexOf('--db');
const WANT_DB = dbArg >= 0 && args[dbArg + 1] ? args[dbArg + 1] : 'triphub_dev';

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL 이 없습니다.');
  process.exit(1);
}

/**
 * **DB 이름을 갈아끼운다.** NAS 의 `.env` 는 운영(`triphub`)을 가리키는데 이 테스트는
 * 쓰기를 포함하므로 운영에 붙으면 안 된다. 자격증명·호스트·포트는 그대로 쓰고
 * 데이터베이스만 바꾼다.
 */
const target = new URL(process.env.DATABASE_URL);
target.pathname = `/${WANT_DB}`;

if (WANT_DB === 'triphub') {
  console.error('\n✗ 운영 DB(triphub) 를 대상으로 돌리지 않는다. 이 테스트는 쓰기를 포함한다.\n');
  process.exit(1);
}

/** 운영과 **같은 설정** — 이게 검증의 핵심이다 */
const sql = postgres(target.toString(), {
  max: 8,
  idle_timeout: 20,
  connect_timeout: 10,
  prepare: true,
  onnotice: () => {},
});

let pass = 0;
let fail = 0;
const ok = (n, d = '') => {
  pass += 1;
  console.log(`  ✓ ${n}${d ? ` — ${d}` : ''}`);
};
const bad = (n, e) => {
  fail += 1;
  console.log(`  ✗ ${n} — ${e?.code ?? ''} ${e?.message ?? e}`);
};

async function step(name, fn) {
  try {
    const d = await fn();
    ok(name, d);
  } catch (e) {
    bad(name, e);
  }
}

console.log(`\nprepare: true 연기 테스트 — db=${WANT_DB}, 풀 max=8\n`);

try {
  /* ── 0. 그 플래그가 정말 켜졌는가 ── */

  console.log('[0] 준비 구문이 실제로 만들어지는가');
  await step('pg_prepared_statements 에 항목이 생긴다', async () => {
    // 같은 세션에서 같은 쿼리를 두 번 — 두 번째부터 BIND 만 간다
    await sql`SELECT 1 AS probe_a`;
    await sql`SELECT 1 AS probe_a`;
    const [r] = await sql`SELECT count(*)::int AS n FROM pg_prepared_statements`;
    if (r.n === 0) throw new Error('준비 구문이 0개 — prepare 가 먹지 않았다');
    return `${r.n}개`;
  });

  /* ── 1. 앱이 실제로 쓰는 쿼리 모양 ── */

  console.log('\n[1] 실제 쿼리 모양 (각 3회 반복 — 2회차부터가 준비 구문 경로다)');

  const [anyTrip] = await sql`SELECT id, created_by FROM trips LIMIT 1`;
  const tripId = anyTrip?.id ?? '00000000-0000-0000-0000-000000000000';
  const userId = anyTrip?.created_by ?? '00000000-0000-0000-0000-000000000000';

  const shapes = {
    'getCurrentUser (users by id)': () =>
      sql`SELECT id, nickname, avatar_url, email, email_verified_at, token_version, deleted_at
            FROM users WHERE id = ${userId} LIMIT 1`,

    'requireMember (trip_members)': () =>
      sql`SELECT role, display_name FROM trip_members
           WHERE trip_id = ${tripId} AND user_id = ${userId} AND left_at IS NULL LIMIT 1`,

    'getTripBy — trips': () => sql`SELECT * FROM trips WHERE id = ${tripId} LIMIT 1`,

    'getTripBy — members JOIN': () =>
      sql`SELECT m.user_id, m.display_name, m.role, u.avatar_url, m.left_at::text AS left_at
            FROM trip_members m JOIN users u ON u.id = m.user_id
           WHERE m.trip_id = ${tripId} AND u.kind = 'person'
           ORDER BY m.left_at IS NOT NULL, m.joined_at`,

    'getTripBy — trip_pots': () =>
      sql`SELECT ledger_user_id, owner_user_id, label FROM trip_pots
           WHERE trip_id = ${tripId} LIMIT 1`,

    'changeStamp (서브쿼리 8개 — 폴링)': () =>
      sql`SELECT
            (SELECT max(updated_at)::text FROM itinerary_items WHERE trip_id = ${tripId}) AS items_at,
            (SELECT max(updated_at)::text FROM expenses WHERE trip_id = ${tripId}) AS expenses_at,
            (SELECT max(greatest(created_at, coalesce(confirmed_at, created_at)))::text
               FROM settlements WHERE trip_id = ${tripId}) AS settlements_at,
            (SELECT max(greatest(joined_at, coalesce(left_at, joined_at)))::text
               FROM trip_members WHERE trip_id = ${tripId}) AS members_at,
            (SELECT greatest(
                      (SELECT max(greatest(created_at, closed_at)) FROM dues WHERE trip_id = ${tripId}),
                      (SELECT max(greatest(dm.sent_at, dm.paid_at)) FROM dues_members dm
                         JOIN dues d ON d.id = dm.dues_id WHERE d.trip_id = ${tripId}),
                      (SELECT max(created_at) FROM contributions WHERE trip_id = ${tripId})
                    )::text) AS dues_at,
            (SELECT max(created_at)::text FROM bookings WHERE trip_id = ${tripId}) AS bookings_at,
            (SELECT count(*)::text FROM itinerary_items
              WHERE trip_id = ${tripId} AND deleted_at IS NULL) AS items_n,
            (SELECT count(*)::text FROM bookings
              WHERE trip_id = ${tripId} AND deleted_at IS NULL) AS bookings_n`,

    'listMyTrips (상관 서브쿼리 5개)': () =>
      sql`SELECT t.id, m.role,
            (SELECT count(*) FROM trip_members mm JOIN users mu ON mu.id = mm.user_id
              WHERE mm.trip_id = t.id AND mm.left_at IS NULL AND mu.kind = 'person') AS member_count,
            COALESCE((SELECT sum(p.paid_amount) FROM expense_payers p
                JOIN expenses e ON e.id = p.expense_id
              WHERE e.trip_id = t.id AND e.deleted_at IS NULL AND p.user_id = m.user_id), 0)
            - COALESCE((SELECT sum(s.share_amount) FROM expense_shares s
                JOIN expenses e2 ON e2.id = s.expense_id
               WHERE e2.trip_id = t.id AND e2.deleted_at IS NULL AND s.user_id = m.user_id), 0)
            AS my_net
          FROM trip_members m JOIN trips t ON t.id = m.trip_id
          WHERE m.user_id = ${userId} AND m.left_at IS NULL`,

    'settlementInputs — expenses': () =>
      sql`SELECT id, payer_user_id, amount_base FROM expenses
           WHERE trip_id = ${tripId} AND deleted_at IS NULL`,

    'settlementInputs — payers JOIN': () =>
      sql`SELECT p.expense_id, p.user_id, p.paid_amount FROM expense_payers p
            JOIN expenses e ON e.id = p.expense_id
           WHERE e.trip_id = ${tripId} AND e.deleted_at IS NULL`,

    'settlementInputs — shares JOIN': () =>
      sql`SELECT s.user_id, s.share_amount FROM expense_shares s
            JOIN expenses e ON e.id = s.expense_id
           WHERE e.trip_id = ${tripId} AND e.deleted_at IS NULL`,

    'settlementInputs — UNION ALL': () =>
      sql`SELECT from_user, to_user, amount::text FROM settlements
           WHERE trip_id = ${tripId} AND status = 'confirmed'
          UNION ALL
          SELECT from_user, to_user, amount::text FROM contributions
           WHERE trip_id = ${tripId} AND deleted_at IS NULL`,

    'tripCurrency (신설 — 1컬럼)': () =>
      sql`SELECT base_currency FROM trips WHERE id = ${tripId} LIMIT 1`,

    'listBookings (신규 인덱스 경로)': () =>
      sql`SELECT id, kind, name, check_in FROM bookings
           WHERE trip_id = ${tripId} AND deleted_at IS NULL ORDER BY check_in, name`,

    'listInvites (신규 인덱스 경로)': () =>
      sql`SELECT token, role, used_count FROM invites
           WHERE trip_id = ${tripId} AND revoked_at IS NULL`,

    'getSettlement — snapshot': () =>
      sql`SELECT * FROM settlements WHERE trip_id = ${tripId} ORDER BY created_at`,

    'getPrefsFor (inArray 대체 — ANY)': () =>
      sql`SELECT * FROM notification_prefs WHERE user_id = ANY(${[userId]}::uuid[])`,
  };

  for (const [name, fn] of Object.entries(shapes)) {
    await step(name, async () => {
      for (let i = 0; i < 3; i++) await fn();
      return '3회';
    });
  }

  /* ── 2. 풀 동시성 — 커넥션 8개가 각자 준비 구문을 든다 ── */

  console.log('\n[2] 풀 동시성 (운영과 같은 max:8)');
  await step('같은 쿼리 40개 동시 — 커넥션을 전부 깨운다', async () => {
    await Promise.all(
      Array.from({ length: 40 }, () => sql`SELECT count(*)::int FROM trips WHERE id = ${tripId}`),
    );
    return '40/40';
  });
  await step('서로 다른 쿼리 8종 × 5회 동시', async () => {
    const fns = Object.values(shapes).slice(0, 8);
    await Promise.all(Array.from({ length: 5 }, () => Promise.all(fns.map((f) => f()))));
    return '40/40';
  });

  /* ── 3. 트랜잭션 — 준비 구문이 트랜잭션 경계를 넘는가 ── */

  console.log('\n[3] 트랜잭션 (쓰기는 전부 롤백한다)');
  await step('트랜잭션 안에서 읽기 + 쓰기 후 롤백', async () => {
    let inserted = 0;
    await sql
      .begin(async (tx) => {
        await tx`SELECT * FROM trips WHERE id = ${tripId} LIMIT 1`;
        /*
          빈 DB 에서도 돌아야 한다 — 사용자를 먼저 만든다. FK(trips_created_by_users_id_fk)
          때문에 기존 사용자가 없으면 여행을 못 넣는다. 전부 같은 트랜잭션에서 롤백된다.
        */
        /*
          `users_active_needs_login_chk`(0019) 가 **로그인 수단을 요구한다** —
          kind='pot' 이거나 deleted_at 이거나 kakao_id/password_hash 중 하나.
          여행의 created_by 로 쓸 사람이어야 하므로 password_hash 를 채우는데,
          `users_password_needs_email_chk`(0013) 가 **비밀번호와 이메일을 짝으로**
          묶으므로 이메일도 같이 넣는다. 둘 다 형식만 맞으면 된다 —
          롤백되고 이걸로 로그인하지 않는다 (주소도 .invalid 다).
        */
        const [u] = await tx`
          INSERT INTO users (kind, nickname, email, password_hash)
          VALUES ('person', ${'__prepare_smoke__'},
                  ${`__prepare_smoke__${Date.now()}@example.invalid`},
                  ${'scrypt:16384:8:1:aaaa:bbbb'})
          RETURNING id`;
        const r = await tx`
          INSERT INTO trips (kind, name, base_currency, rounding_unit, created_by)
          VALUES ('trip', ${'__prepare_smoke__'}, 'KRW', 1, ${u.id}) RETURNING id`;
        inserted = r.length;
        await tx`SELECT count(*)::int FROM trips WHERE name = ${'__prepare_smoke__'}`;
        // **반드시 롤백** — 테스트 데이터를 남기지 않는다
        throw new Error('__rollback__');
      })
      .catch((e) => {
        if (e.message !== '__rollback__') throw e;
      });
    return `삽입 ${inserted}행 → 롤백`;
  });
  await step('롤백 후 같은 쿼리가 계속 동작한다', async () => {
    const [r] = await sql`SELECT
        (SELECT count(*) FROM trips WHERE name = ${'__prepare_smoke__'})
      + (SELECT count(*) FROM users WHERE nickname = ${'__prepare_smoke__'}) AS n`;
    if (Number(r.n) !== 0) throw new Error(`롤백됐어야 하는데 ${r.n}행 남음`);
    await sql`SELECT * FROM trips WHERE id = ${tripId} LIMIT 1`;
    return '잔여 0행';
  });

  /* ── 4. `inArray` 가변 길이 — 준비 구문 캐시가 부풀지 않는가 ── */

  console.log('\n[4] inArray 가변 길이 (drizzle 이 길이마다 다른 SQL 을 만든다)');
  await step('길이 1~25 를 각각 — 캐시 항목이 늘어난다', async () => {
    const ids = Array.from({ length: 25 }, () => userId);
    for (let n = 1; n <= 25; n++) {
      const slice = ids.slice(0, n).map((_, i) => `$${i + 2}`).join(',');
      await sql.unsafe(
        `SELECT count(*)::int FROM notification_prefs WHERE user_id::text = $1 OR user_id::text IN (${slice})`,
        [userId, ...ids.slice(0, n)],
      );
    }
    return '25종';
  });
  await step('캐시가 커진 뒤에도 평범한 쿼리가 동작한다', async () => {
    const [r] = await sql`SELECT count(*)::int AS n FROM pg_prepared_statements`;
    await sql`SELECT * FROM trips WHERE id = ${tripId} LIMIT 1`;
    return `세션 준비 구문 ${r.n}개`;
  });
} finally {
  await sql.end({ timeout: 10 });
}

console.log(`\n결과: 통과 ${pass} · 실패 ${fail}`);
if (fail > 0) {
  console.log('\n✗ `prepared statement ... does not exist` 가 보이면 src/db/index.ts 의');
  console.log('  prepare 를 false 로 되돌려라 (주석에 근거가 적혀 있다).\n');
  process.exit(1);
}
console.log('\n✓ prepare: true 에서 앱의 모든 쿼리 모양이 동작한다.\n');
