#!/usr/bin/env node
/**
 * DB 계약 검증. 마이그레이션이 "적용됐다"가 아니라 **실제로 막는가**를 확인한다.
 *
 * 모든 검사는 트랜잭션 안에서 하고 마지막에 롤백한다 → 운영 DB에 잔여물이 없다.
 * 지연 제약 트리거는 COMMIT 시점에 발동하므로, 롤백만 하면 트리거가 아예 안 돈다.
 * 그래서 `SET CONSTRAINTS ALL IMMEDIATE` 로 그 자리에서 발동시킨 뒤 결과를 본다.
 *
 *   node scripts/verify-db.mjs
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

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
    let v = line.slice(eq + 1).trim();
    if (v.length > 1 && /^(".*"|'.*')$/.test(v)) v = v.slice(1, -1);
    process.env[key] = v;
  }
}

const sql = postgres(process.env.DATABASE_URL, {
  max: 1,
  connect_timeout: 15,
  prepare: false,
  onnotice: () => {},
});

let pass = 0;
let fail = 0;

function ok(name, detail = '') {
  pass += 1;
  console.log(`  ✓ ${name}${detail ? ` — ${detail}` : ''}`);
}
function bad(name, detail) {
  fail += 1;
  console.log(`  ✗ ${name} — ${detail}`);
}

/** fn 이 예외를 던져야 통과 */
async function expectReject(name, fn) {
  try {
    await fn();
    bad(name, '거부되지 않았다 (통과되면 안 되는 작업)');
  } catch (err) {
    ok(name, firstLine(err.message));
  }
}

async function expectPass(name, fn) {
  try {
    await fn();
    ok(name);
  } catch (err) {
    bad(name, firstLine(err.message));
  }
}

const firstLine = (s = '') => String(s).split('\n')[0].slice(0, 90);

/** 검사용 여행 하나를 만들고 콜백 실행 후 반드시 롤백 */
async function scenario(fn) {
  try {
    await sql.begin(async (tx) => {
      const [u1] = await tx`
        INSERT INTO users (kakao_id, nickname) VALUES (-1001, '검증A')
        RETURNING id`;
      const [u2] = await tx`
        INSERT INTO users (kakao_id, nickname) VALUES (-1002, '검증B')
        RETURNING id`;
      const [u3] = await tx`
        INSERT INTO users (kakao_id, nickname) VALUES (-1003, '검증C')
        RETURNING id`;
      const [trip] = await tx`
        INSERT INTO trips (name, created_by) VALUES ('검증용 여행', ${u1.id})
        RETURNING id`;
      await tx`
        INSERT INTO trip_members (trip_id, user_id, role, display_name) VALUES
          (${trip.id}, ${u1.id}, 'owner',  '검증A'),
          (${trip.id}, ${u2.id}, 'editor', '검증B'),
          (${trip.id}, ${u3.id}, 'editor', '검증C')`;

      await fn(tx, { tripId: trip.id, a: u1.id, b: u2.id, c: u3.id });

      throw new RollbackSignal();
    });
  } catch (err) {
    if (!(err instanceof RollbackSignal)) throw err;
  }
}

class RollbackSignal extends Error {}

/**
 * 지출 1건 + **결제자 1줄**.
 *
 * 0011 부터 `sum(expense_payers.paid_amount) = amount_base` 가 불변식이라, 결제자 행 없이
 * 지출만 넣으면 커밋 시점에 거부된다. 분담액 시나리오를 검증하려면 결제자 쪽은
 * 항상 맞춰둬야 한다 — 그래서 헬퍼가 둘을 함께 넣는다.
 */
const insertExpense = async (tx, tripId, payer, amount) => {
  const [e] = await tx`
    INSERT INTO expenses (trip_id, title, amount, amount_base, payer_user_id, created_by)
    VALUES (${tripId}, '검증 지출', ${amount}, ${amount}, ${payer}, ${payer})
    RETURNING id`;
  await tx`
    INSERT INTO expense_payers (expense_id, user_id, paid_amount)
    VALUES (${e.id}, ${payer}, ${amount})`;
  return [e];
};

console.log('\n── 1. 스키마 존재 확인');
{
  const tables = await sql`
    SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
     ORDER BY table_name`;
  const names = tables.map((t) => t.table_name);
  const expected = [
    'audit_log', 'bookings', 'contributions', 'drink_rounds', 'drink_sessions',
    'expense_payers', 'expense_shares',
    'expenses', 'invites', 'itinerary_items', 'links', 'packing_items',
    'settlements', 'trip_members', 'trips', 'users',
  ];
  const missing = expected.filter((t) => !names.includes(t));
  if (missing.length === 0) ok(`${expected.length}개 테이블`, `${names.length}개 확인 (__migrations 포함)`);
  else bad('테이블 누락', missing.join(', '));

  const triggers = await sql`
    SELECT tgname FROM pg_trigger WHERE NOT tgisinternal ORDER BY tgname`;
  const tg = triggers.map((t) => t.tgname);
  for (const name of [
    'trg_expense_shares_sum', 'trg_expenses_share_sum',
    'trg_expense_payers_sum', 'trg_expenses_payer_sum',
    'trg_expenses_touch', 'trg_itinerary_touch',
  ]) {
    tg.includes(name) ? ok(`트리거 ${name}`) : bad(`트리거 ${name}`, '없음');
  }

  const [view] = await sql`SELECT count(*)::int n FROM pg_views WHERE viewname = 'drink_stats'`;
  view.n === 1 ? ok('뷰 drink_stats') : bad('뷰 drink_stats', '없음');

  const idx = await sql`
    SELECT indexname FROM pg_indexes
     WHERE schemaname = 'public' AND indexdef LIKE '%WHERE%'`;
  const partial = idx.map((i) => i.indexname);
  for (const name of [
    'expenses_alive_idx', 'itinerary_alive_idx', 'trip_members_active_idx',
    'contributions_alive_idx', 'users_email_active_uq',
  ]) {
    partial.includes(name) ? ok(`부분 인덱스 ${name}`) : bad(`부분 인덱스 ${name}`, '없음');
  }
}

console.log('\n── 2. 핵심 불변식: sum(share_amount) = amount_base');
await scenario(async (tx, ids) => {
  const [e] = await insertExpense(tx, ids.tripId, ids.a, 10_000);
  await tx`
    INSERT INTO expense_shares (expense_id, user_id, share_amount) VALUES
      (${e.id}, ${ids.a}, 3334), (${e.id}, ${ids.b}, 3333), (${e.id}, ${ids.c}, 3333)`;
  await expectPass('합계 일치 (3334+3333+3333 = 10000)', () => tx`SET CONSTRAINTS ALL IMMEDIATE`);
});

await scenario(async (tx, ids) => {
  const [e] = await insertExpense(tx, ids.tripId, ids.a, 10_000);
  await tx`
    INSERT INTO expense_shares (expense_id, user_id, share_amount) VALUES
      (${e.id}, ${ids.a}, 3333), (${e.id}, ${ids.b}, 3333), (${e.id}, ${ids.c}, 3333)`;
  await expectReject('합계 1원 부족 (9999 ≠ 10000) → 거부', () =>
    tx`SET CONSTRAINTS ALL IMMEDIATE`);
});

// 주의: SET CONSTRAINTS ALL IMMEDIATE 는 트랜잭션 전체를 즉시 검사 모드로 바꾼다.
// 따라서 각 시나리오는 **모든 DML 을 먼저 끝낸 뒤 마지막에 한 번만** 검사한다
// (= 실제 COMMIT 시점과 같은 조건).
await scenario(async (tx, ids) => {
  const [e] = await insertExpense(tx, ids.tripId, ids.a, 10_000);
  await tx`
    INSERT INTO expense_shares (expense_id, user_id, share_amount) VALUES
      (${e.id}, ${ids.a}, 5000), (${e.id}, ${ids.b}, 5000)`;
  // 분담은 그대로 두고 지출 금액만 올리는 경우 (반대편 트리거)
  await tx`UPDATE expenses SET amount_base = 20000 WHERE id = ${e.id}`;
  await expectReject('지출 금액만 변경 → 거부', () => tx`SET CONSTRAINTS ALL IMMEDIATE`);
});

await scenario(async (tx, ids) => {
  const [e] = await insertExpense(tx, ids.tripId, ids.a, 10_000);
  await tx`
    INSERT INTO expense_shares (expense_id, user_id, share_amount) VALUES
      (${e.id}, ${ids.a}, 5000), (${e.id}, ${ids.b}, 5000)`;
  await tx`UPDATE expenses SET deleted_at = now() WHERE id = ${e.id}`;
  await tx`DELETE FROM expense_shares WHERE expense_id = ${e.id} AND user_id = ${ids.b}`;
  await expectPass('soft delete 된 지출은 검증 대상 제외', () =>
    tx`SET CONSTRAINTS ALL IMMEDIATE`);
});

await scenario(async (tx, ids) => {
  // 살아있는 지출의 분담을 전부 지우면 순잔액 총합이 0이 되지 않는다 → 막아야 한다
  const [e] = await insertExpense(tx, ids.tripId, ids.a, 10_000);
  await tx`
    INSERT INTO expense_shares (expense_id, user_id, share_amount) VALUES
      (${e.id}, ${ids.a}, 5000), (${e.id}, ${ids.b}, 5000)`;
  await tx`DELETE FROM expense_shares WHERE expense_id = ${e.id}`;
  await expectReject('살아있는 지출의 분담 전체 삭제 → 거부', () =>
    tx`SET CONSTRAINTS ALL IMMEDIATE`);
});

await scenario(async (tx, ids) => {
  // 분담 대상 교체(전부 지우고 다시 넣기)는 정상 동작이어야 한다 — updateExpense 가 이렇게 한다
  const [e] = await insertExpense(tx, ids.tripId, ids.a, 9_000);
  await tx`
    INSERT INTO expense_shares (expense_id, user_id, share_amount) VALUES
      (${e.id}, ${ids.a}, 4500), (${e.id}, ${ids.b}, 4500)`;
  await tx`DELETE FROM expense_shares WHERE expense_id = ${e.id}`;
  await tx`
    INSERT INTO expense_shares (expense_id, user_id, share_amount) VALUES
      (${e.id}, ${ids.a}, 3000), (${e.id}, ${ids.b}, 3000), (${e.id}, ${ids.c}, 3000)`;
  await expectPass('분담 대상 교체(삭제 후 재삽입)는 통과', () =>
    tx`SET CONSTRAINTS ALL IMMEDIATE`);
});

console.log('\n── 2-2. 결제자 불변식: sum(paid_amount) = amount_base (0011)');

/** 결제자 행을 직접 통제해야 하므로 헬퍼를 쓰지 않는다 */
const rawExpense = (tx, tripId, payer, amount) => tx`
  INSERT INTO expenses (trip_id, title, amount, amount_base, payer_user_id, created_by)
  VALUES (${tripId}, '결제자 검증 지출', ${amount}, ${amount}, ${payer}, ${payer})
  RETURNING id`;

const addShares = (tx, expenseId, pairs) => Promise.all(
  pairs.map(([userId, share]) => tx`
    INSERT INTO expense_shares (expense_id, user_id, share_amount)
    VALUES (${expenseId}, ${userId}, ${share})`),
);

await scenario(async (tx, ids) => {
  const [e] = await rawExpense(tx, ids.tripId, ids.a, 30_000);
  await tx`
    INSERT INTO expense_payers (expense_id, user_id, paid_amount) VALUES
      (${e.id}, ${ids.a}, 20000), (${e.id}, ${ids.b}, 10000)`;
  await addShares(tx, e.id, [[ids.a, 10_000], [ids.b, 10_000], [ids.c, 10_000]]);
  await expectPass('두 명이 나눠 결제 (20000+10000 = 30000)', () =>
    tx`SET CONSTRAINTS ALL IMMEDIATE`);
});

await scenario(async (tx, ids) => {
  const [e] = await rawExpense(tx, ids.tripId, ids.a, 30_000);
  await tx`
    INSERT INTO expense_payers (expense_id, user_id, paid_amount) VALUES
      (${e.id}, ${ids.a}, 20000), (${e.id}, ${ids.b}, 9000)`;
  await addShares(tx, e.id, [[ids.a, 15_000], [ids.b, 15_000]]);
  await expectReject('결제 합계 1000원 부족 → 거부', () => tx`SET CONSTRAINTS ALL IMMEDIATE`);
});

await scenario(async (tx, ids) => {
  // 결제자 행을 아예 안 넣는 경우 — 정산에서 돈이 사라지는 것과 같다
  const [e] = await rawExpense(tx, ids.tripId, ids.a, 10_000);
  await addShares(tx, e.id, [[ids.a, 5_000], [ids.b, 5_000]]);
  await expectReject('결제자 행 없음 → 거부', () => tx`SET CONSTRAINTS ALL IMMEDIATE`);
});

await scenario(async (tx, ids) => {
  // 대표 결제자(payer_user_id)가 실제 결제자 목록에 없으면 두 곳이 어긋난 것이다
  const [e] = await rawExpense(tx, ids.tripId, ids.a, 10_000);
  await tx`
    INSERT INTO expense_payers (expense_id, user_id, paid_amount)
    VALUES (${e.id}, ${ids.b}, 10000)`;
  await addShares(tx, e.id, [[ids.a, 5_000], [ids.b, 5_000]]);
  await expectReject('대표 결제자가 결제자 목록에 없음 → 거부', () =>
    tx`SET CONSTRAINTS ALL IMMEDIATE`);
});

await scenario(async (tx, ids) => {
  const [e] = await rawExpense(tx, ids.tripId, ids.a, 10_000);
  await tx`
    INSERT INTO expense_payers (expense_id, user_id, paid_amount)
    VALUES (${e.id}, ${ids.a}, 10000)`;
  await addShares(tx, e.id, [[ids.a, 5_000], [ids.b, 5_000]]);
  await tx`UPDATE expenses SET deleted_at = now() WHERE id = ${e.id}`;
  await tx`DELETE FROM expense_payers WHERE expense_id = ${e.id}`;
  await expectPass('soft delete 된 지출은 결제자 검증도 제외', () =>
    tx`SET CONSTRAINTS ALL IMMEDIATE`);
});

await scenario(async (tx, ids) => {
  // updateExpense 가 하는 일 — 결제자를 전부 지우고 다시 넣는다
  const [e] = await rawExpense(tx, ids.tripId, ids.a, 10_000);
  await tx`
    INSERT INTO expense_payers (expense_id, user_id, paid_amount)
    VALUES (${e.id}, ${ids.a}, 10000)`;
  await addShares(tx, e.id, [[ids.a, 5_000], [ids.b, 5_000]]);
  await tx`DELETE FROM expense_payers WHERE expense_id = ${e.id}`;
  await tx`
    INSERT INTO expense_payers (expense_id, user_id, paid_amount) VALUES
      (${e.id}, ${ids.a}, 4000), (${e.id}, ${ids.b}, 6000)`;
  // 대표 결제자도 함께 바뀌어야 한다 (가장 많이 낸 사람 = b)
  await tx`UPDATE expenses SET payer_user_id = ${ids.b} WHERE id = ${e.id}`;
  await expectPass('결제자 교체(삭제 후 재삽입)는 통과', () =>
    tx`SET CONSTRAINTS ALL IMMEDIATE`);
});

await scenario(async (tx, ids) => {
  await expectReject('결제 금액 0 거부', async () => {
    const [e] = await rawExpense(tx, ids.tripId, ids.a, 10_000);
    await tx`
      INSERT INTO expense_payers (expense_id, user_id, paid_amount)
      VALUES (${e.id}, ${ids.a}, 0)`;
  });
});

console.log('\n── 2-3. 보낸 돈 (contributions, 0011)');
await scenario(async (tx, ids) => {
  await expectPass('정상 기록', () => tx`
    INSERT INTO contributions (trip_id, from_user, to_user, amount, created_by)
    VALUES (${ids.tripId}, ${ids.b}, ${ids.a}, 30000, ${ids.b})`);
});
await scenario(async (tx, ids) => {
  await expectReject('자기 자신에게 보낸 기록 거부', () => tx`
    INSERT INTO contributions (trip_id, from_user, to_user, amount, created_by)
    VALUES (${ids.tripId}, ${ids.a}, ${ids.a}, 30000, ${ids.a})`);
});
await scenario(async (tx, ids) => {
  await expectReject('금액 0 이하 거부', () => tx`
    INSERT INTO contributions (trip_id, from_user, to_user, amount, created_by)
    VALUES (${ids.tripId}, ${ids.b}, ${ids.a}, 0, ${ids.b})`);
});

console.log('\n── 2-4. 여행 탭 선택 (enabled_tabs, 0012)');
await scenario(async (tx, ids) => {
  /**
   * NULL 과 빈 배열은 **다른 뜻**이다. NULL = 전부 켜짐(기본), `{}` = 계획 기능 전부 끔.
   * 둘을 같게 다루면 탭을 전부 끈 여행이 다음 조회에서 전부 켜져서 돌아온다.
   */
  const [row] = await tx`SELECT enabled_tabs FROM trips WHERE id = ${ids.tripId}`;
  row.enabled_tabs === null
    ? ok('새 여행은 NULL 이다 (= 전부 켜짐, 백필 없음)')
    : bad('새 여행이 NULL 이 아니다', JSON.stringify(row.enabled_tabs));
});

await scenario(async (tx, ids) => {
  await expectPass(
    '일부만 켜기',
    () => tx`UPDATE trips SET enabled_tabs = ARRAY['plan','pack'] WHERE id = ${ids.tripId}`,
  );
});
await scenario(async (tx, ids) => {
  await expectPass(
    '전부 끄기 (빈 배열)',
    () => tx`UPDATE trips SET enabled_tabs = ARRAY[]::text[] WHERE id = ${ids.tripId}`,
  );
});
await scenario(async (tx, ids) => {
  // 오타가 들어가면 그 탭이 조용히 사라지고 화면에는 단서가 남지 않는다
  await expectReject(
    "모르는 탭 키('plans') 거부",
    () => tx`UPDATE trips SET enabled_tabs = ARRAY['plans'] WHERE id = ${ids.tripId}`,
  );
});
await scenario(async (tx, ids) => {
  // 지출·정산은 끌 수 없다 — 이 앱의 존재 이유다
  await expectReject(
    "끌 수 없는 탭('settle') 거부",
    () => tx`UPDATE trips SET enabled_tabs = ARRAY['settle'] WHERE id = ${ids.tripId}`,
  );
});
await scenario(async (tx, ids) => {
  await expectPass(
    'NULL 로 되돌리기 (전부 켜짐)',
    () => tx`UPDATE trips SET enabled_tabs = NULL WHERE id = ${ids.tripId}`,
  );
});

console.log('\n── 2-5. 이메일·비밀번호 로그인 (0013)');
await scenario(async (tx) => {
  /**
   * `0010` 은 "살아있는 계정은 카카오가 있어야 한다" 였다. 경로가 둘이 되면서
   * "**로그인 수단이 하나 이상**" 으로 넓혔다 — 지키려는 성질은 그대로다.
   */
  await expectPass('비밀번호만 있는 활성 계정 허용', () => tx`
    INSERT INTO users (nickname, email, password_hash)
    VALUES ('이메일가입', 'a@example.com', 'scrypt:32768:8:1:ab:cd')`);
});
await scenario(async (tx) => {
  await expectReject('로그인 수단이 하나도 없는 활성 계정 거부', () => tx`
    INSERT INTO users (nickname) VALUES ('수단없음')`);
});
await scenario(async (tx) => {
  // 이메일이 곧 아이디다 — 없으면 로그인할 방법이 없는 비밀번호가 된다
  await expectReject('이메일 없는 비밀번호 거부', () => tx`
    INSERT INTO users (nickname, password_hash) VALUES ('이메일없음', 'scrypt:1:1:1:a:b')`);
});
await scenario(async (tx) => {
  await expectReject('대문자 섞인 이메일 거부 (소문자로만 저장)', () => tx`
    INSERT INTO users (nickname, email, password_hash)
    VALUES ('대문자', 'A@example.com', 'scrypt:1:1:1:a:b')`);
});
await scenario(async (tx) => {
  await expectReject('@ 없는 이메일 거부', () => tx`
    INSERT INTO users (nickname, email, password_hash)
    VALUES ('모양', 'not-an-email', 'scrypt:1:1:1:a:b')`);
});
await scenario(async (tx) => {
  // 해시 형식이 깨지면 로그인이 조용히 실패한다 (`parseHash` 가 null 을 돌려준다)
  await expectReject('scrypt 형식이 아닌 해시 거부', () => tx`
    INSERT INTO users (nickname, email, password_hash)
    VALUES ('형식', 'b@example.com', 'bcrypt:whatever')`);
});
await scenario(async (tx) => {
  await tx`
    INSERT INTO users (nickname, email, password_hash)
    VALUES ('첫번째', 'dup@example.com', 'scrypt:1:1:1:a:b')`;
  await expectReject('살아있는 계정끼리 이메일 중복 거부', () => tx`
    INSERT INTO users (nickname, email, password_hash)
    VALUES ('두번째', 'dup@example.com', 'scrypt:1:1:1:a:b')`);
});
await scenario(async (tx) => {
  /**
   * 탈퇴하면 이메일을 비우므로(`deleteAccount`) 그 주소로 다시 가입할 수 있어야 한다.
   * 전역 UNIQUE 였으면 탈퇴 행이 주소를 쥐고 있어 **영원히 재가입 불가**가 된다.
   */
  const [gone] = await tx`
    INSERT INTO users (nickname, email, password_hash)
    VALUES ('탈퇴예정', 'reuse@example.com', 'scrypt:1:1:1:a:b') RETURNING id`;
  await tx`UPDATE users SET email = NULL, password_hash = NULL, kakao_id = NULL,
             deleted_at = now() WHERE id = ${gone.id}`;
  await expectPass('탈퇴 후 같은 이메일로 재가입 가능', () => tx`
    INSERT INTO users (nickname, email, password_hash)
    VALUES ('재가입', 'reuse@example.com', 'scrypt:1:1:1:a:b')`);
});
await scenario(async (tx) => {
  // 탈퇴 계정은 수단이 없어도 된다 (그게 탈퇴의 정의다)
  const [u] = await tx`
    INSERT INTO users (kakao_id, nickname) VALUES (-1009, '탈퇴') RETURNING id`;
  await expectPass('탈퇴 계정은 로그인 수단 없이 남을 수 있다', () => tx`
    UPDATE users SET kakao_id = NULL, email = NULL, password_hash = NULL,
           deleted_at = now() WHERE id = ${u.id}`);
});

console.log('\n── 2-6. 메일 확인 (0014)');

/** 확인 토큰 테스트에 쓸 계정 하나를 만든다 */
async function makeEmailUser(tx, email) {
  const [u] = await tx`
    INSERT INTO users (nickname, email, password_hash)
    VALUES ('확인테스트', ${email}, 'scrypt:1:1:1:a:b') RETURNING id`;
  return u.id;
}
/** 64자 16진수 해시 (앞에 라벨을 넣고 나머지를 0 으로 채운다) */
const hash64 = (label) => (label + '0'.repeat(64)).slice(0, 64);

await scenario(async (tx) => {
  const uid = await makeEmailUser(tx, 'v1@example.com');
  await expectPass('확인 토큰 삽입', () => tx`
    INSERT INTO email_verifications (user_id, email, token_hash, expires_at)
    VALUES (${uid}, 'v1@example.com', ${hash64('aa')}, now() + interval '1 day')`);
});
await scenario(async (tx) => {
  const uid = await makeEmailUser(tx, 'v2@example.com');
  // 16진수 64자가 아니면 거부 — 저장 형태를 한 가지로 고정한다
  await expectReject('토큰 해시 모양이 틀리면 거부 (짧음)', () => tx`
    INSERT INTO email_verifications (user_id, email, token_hash, expires_at)
    VALUES (${uid}, 'v2@example.com', 'abc', now() + interval '1 day')`);
});
await scenario(async (tx) => {
  const uid = await makeEmailUser(tx, 'v3@example.com');
  await expectReject('토큰 해시 대문자 거부', () => tx`
    INSERT INTO email_verifications (user_id, email, token_hash, expires_at)
    VALUES (${uid}, 'v3@example.com', ${'A'.repeat(64)}, now() + interval '1 day')`);
});
await scenario(async (tx) => {
  const uid = await makeEmailUser(tx, 'v4@example.com');
  await expectReject('대문자 섞인 이메일 거부 (조회 형태 고정)', () => tx`
    INSERT INTO email_verifications (user_id, email, token_hash, expires_at)
    VALUES (${uid}, 'V4@example.com', ${hash64('bb')}, now() + interval '1 day')`);
});
await scenario(async (tx) => {
  const uid = await makeEmailUser(tx, 'v5@example.com');
  // 이미 만료된 토큰을 만들 수 있으면 "유효기간" 이라는 말이 의미를 잃는다
  await expectReject('만료가 생성보다 앞서면 거부', () => tx`
    INSERT INTO email_verifications (user_id, email, token_hash, expires_at)
    VALUES (${uid}, 'v5@example.com', ${hash64('cc')}, now() - interval '1 day')`);
});
await scenario(async (tx) => {
  const uid = await makeEmailUser(tx, 'v6@example.com');
  await tx`
    INSERT INTO email_verifications (user_id, email, token_hash, expires_at)
    VALUES (${uid}, 'v6@example.com', ${hash64('dd')}, now() + interval '1 day')`;
  /**
   * **한 계정에 살아있는 토큰은 하나.** 이게 "새로 보내면 이전 링크가 죽는다" 를
   * 구조로 강제한다 — 코드에만 두면 무효화를 빠뜨린 경로가 생기는 순간
   * 메일함의 옛 링크가 전부 살아 있는 상태가 되고, 증상이 없다.
   */
  await expectReject('살아있는 토큰 두 개 거부', () => tx`
    INSERT INTO email_verifications (user_id, email, token_hash, expires_at)
    VALUES (${uid}, 'v6@example.com', ${hash64('ee')}, now() + interval '1 day')`);
});
await scenario(async (tx) => {
  const uid = await makeEmailUser(tx, 'v7@example.com');
  await tx`
    INSERT INTO email_verifications (user_id, email, token_hash, expires_at, consumed_at)
    VALUES (${uid}, 'v7@example.com', ${hash64('ff')}, now() + interval '1 day', now())`;
  // 쓴 토큰은 자리를 비켜 준다 (재발송이 가능해야 한다)
  await expectPass('사용된 토큰이 있으면 새 토큰 허용', () => tx`
    INSERT INTO email_verifications (user_id, email, token_hash, expires_at)
    VALUES (${uid}, 'v7@example.com', ${hash64('ab')}, now() + interval '1 day')`);
});
await scenario(async (tx) => {
  const uid = await makeEmailUser(tx, 'v8@example.com');
  await tx`
    INSERT INTO email_verifications (user_id, email, token_hash, expires_at, invalidated_at)
    VALUES (${uid}, 'v8@example.com', ${hash64('ac')}, now() + interval '1 day', now())`;
  await expectPass('무효화된 토큰이 있으면 새 토큰 허용', () => tx`
    INSERT INTO email_verifications (user_id, email, token_hash, expires_at)
    VALUES (${uid}, 'v8@example.com', ${hash64('ad')}, now() + interval '1 day')`);
});
await scenario(async (tx) => {
  const uid = await makeEmailUser(tx, 'v9@example.com');
  // 둘 다 찍히면 사용자에게 "확인됐다" 와 "죽었다" 중 무엇을 말할지 알 수 없다
  await expectReject('사용됨과 무효화를 동시에 찍으면 거부', () => tx`
    INSERT INTO email_verifications (user_id, email, token_hash, expires_at, consumed_at, invalidated_at)
    VALUES (${uid}, 'v9@example.com', ${hash64('ae')}, now() + interval '1 day', now(), now())`);
});
await scenario(async (tx) => {
  const uid = await makeEmailUser(tx, 'v10@example.com');
  await tx`
    INSERT INTO email_verifications (user_id, email, token_hash, expires_at)
    VALUES (${uid}, 'v10@example.com', ${hash64('af')}, now() + interval '1 day')`;
  /**
   * 계정 행을 **정말로 지우면** 토큰도 함께 지워진다. 탈퇴는 행을 남기므로
   * 이 경로를 타지 않고 `deleteAccount` 가 직접 지운다 — 그래서 둘 다 필요하다.
   */
  await tx`DELETE FROM users WHERE id = ${uid}`;
  const [left] = await tx`SELECT count(*)::int AS n FROM email_verifications WHERE user_id = ${uid}`;
  if (left.n === 0) ok('계정 삭제 시 토큰도 삭제 (CASCADE)');
  else bad('계정 삭제 시 토큰도 삭제 (CASCADE)', `남은 토큰 ${left.n}개`);
});
await scenario(async (tx) => {
  const uid = await makeEmailUser(tx, 'v11@example.com');
  await expectPass('확인 시각 기록 허용', () => tx`
    UPDATE users SET email_verified_at = now() WHERE id = ${uid}`);
});
await scenario(async (tx) => {
  /**
   * **주소가 없는데 확인됨은 있을 수 없다.** 이 제약이 실제로 잡는 것은 탈퇴다 —
   * 탈퇴가 `email` 만 비우고 `email_verified_at` 을 남기면 여기서 막힌다.
   */
  const uid = await makeEmailUser(tx, 'v12@example.com');
  await tx`UPDATE users SET email_verified_at = now() WHERE id = ${uid}`;
  await expectReject('확인된 상태로 이메일만 비우면 거부', () => tx`
    UPDATE users SET email = NULL WHERE id = ${uid}`);
});
await scenario(async (tx) => {
  const uid = await makeEmailUser(tx, 'v13@example.com');
  await tx`UPDATE users SET email_verified_at = now() WHERE id = ${uid}`;
  await expectPass('이메일과 확인 시각을 함께 비우면 허용 (탈퇴 경로)', () => tx`
    UPDATE users SET email = NULL, email_verified_at = NULL, password_hash = NULL,
           kakao_id = NULL, deleted_at = now() WHERE id = ${uid}`);
});

console.log('\n── 2-7. 비밀번호 재설정 (0015)');

await scenario(async (tx) => {
  const uid = await makeEmailUser(tx, 'r1@example.com');
  await expectPass('재설정 토큰 삽입', () => tx`
    INSERT INTO password_resets (user_id, email, token_hash, expires_at)
    VALUES (${uid}, 'r1@example.com', ${hash64('ba')}, now() + interval '1 hour')`);
});
await scenario(async (tx) => {
  const uid = await makeEmailUser(tx, 'r2@example.com');
  await expectReject('토큰 해시 모양이 틀리면 거부', () => tx`
    INSERT INTO password_resets (user_id, email, token_hash, expires_at)
    VALUES (${uid}, 'r2@example.com', 'nope', now() + interval '1 hour')`);
});
await scenario(async (tx) => {
  const uid = await makeEmailUser(tx, 'r3@example.com');
  await expectReject('대문자 섞인 이메일 거부', () => tx`
    INSERT INTO password_resets (user_id, email, token_hash, expires_at)
    VALUES (${uid}, 'R3@example.com', ${hash64('bc')}, now() + interval '1 hour')`);
});
await scenario(async (tx) => {
  const uid = await makeEmailUser(tx, 'r4@example.com');
  await expectReject('만료가 생성보다 앞서면 거부', () => tx`
    INSERT INTO password_resets (user_id, email, token_hash, expires_at)
    VALUES (${uid}, 'r4@example.com', ${hash64('bd')}, now() - interval '1 hour')`);
});
await scenario(async (tx) => {
  const uid = await makeEmailUser(tx, 'r5@example.com');
  await tx`
    INSERT INTO password_resets (user_id, email, token_hash, expires_at)
    VALUES (${uid}, 'r5@example.com', ${hash64('be')}, now() + interval '1 hour')`;
  /**
   * **이쪽이 메일 확인보다 중요하다.** 재설정 링크가 메일함에 여러 개 살아 있으면
   * 그중 아무거나 하나로 계정을 가져갈 수 있다.
   */
  await expectReject('살아있는 재설정 토큰 두 개 거부', () => tx`
    INSERT INTO password_resets (user_id, email, token_hash, expires_at)
    VALUES (${uid}, 'r5@example.com', ${hash64('bf')}, now() + interval '1 hour')`);
});
await scenario(async (tx) => {
  const uid = await makeEmailUser(tx, 'r6@example.com');
  await tx`
    INSERT INTO password_resets (user_id, email, token_hash, expires_at, invalidated_at)
    VALUES (${uid}, 'r6@example.com', ${hash64('ca')}, now() + interval '1 hour', now())`;
  await expectPass('무효화된 토큰이 있으면 새 토큰 허용 (재요청)', () => tx`
    INSERT INTO password_resets (user_id, email, token_hash, expires_at)
    VALUES (${uid}, 'r6@example.com', ${hash64('cb')}, now() + interval '1 hour')`);
});
await scenario(async (tx) => {
  const uid = await makeEmailUser(tx, 'r7@example.com');
  await expectReject('사용됨과 무효화를 동시에 찍으면 거부', () => tx`
    INSERT INTO password_resets (user_id, email, token_hash, expires_at, consumed_at, invalidated_at)
    VALUES (${uid}, 'r7@example.com', ${hash64('cc')}, now() + interval '1 hour', now(), now())`);
});
await scenario(async (tx) => {
  const uid = await makeEmailUser(tx, 'r8@example.com');
  await tx`
    INSERT INTO password_resets (user_id, email, token_hash, expires_at)
    VALUES (${uid}, 'r8@example.com', ${hash64('cd')}, now() + interval '1 hour')`;
  await tx`DELETE FROM users WHERE id = ${uid}`;
  const [left] = await tx`SELECT count(*)::int AS n FROM password_resets WHERE user_id = ${uid}`;
  if (left.n === 0) ok('계정 삭제 시 재설정 토큰도 삭제 (CASCADE)');
  else bad('계정 삭제 시 재설정 토큰도 삭제 (CASCADE)', `남은 토큰 ${left.n}개`);
});
await scenario(async (tx) => {
  // 요청 IP 는 선택이다 (프록시 헤더가 없을 수 있고, IP 는 개인정보다)
  const uid = await makeEmailUser(tx, 'r9@example.com');
  await expectPass('요청 IP 없이도 발급 가능', () => tx`
    INSERT INTO password_resets (user_id, email, token_hash, expires_at, requested_ip)
    VALUES (${uid}, 'r9@example.com', ${hash64('ce')}, now() + interval '1 hour', NULL)`);
});

console.log('\n── 2-8. 모임통장 · 회비 모으기 (0016)');

/** 회비 한 건을 만든다 (수령 계좌는 전용 입력 모양) */
const insertDues = (tx, tripId, userId, over = {}) => {
  const v = {
    title: '8월 회비',
    amount: 30000,
    account_source: 'custom',
    payee_user_id: null,
    bank_name: '카카오뱅크',
    account_no: '3333011234567',
    holder_name: '모임통장',
    status: 'open',
    closed_at: null,
    ...over,
  };
  return tx`
    INSERT INTO dues (trip_id, title, amount, account_source, payee_user_id,
                      bank_name, account_no, holder_name, status, closed_at, created_by)
    VALUES (${tripId}, ${v.title}, ${v.amount}, ${v.account_source}, ${v.payee_user_id},
            ${v.bank_name}, ${v.account_no}, ${v.holder_name}, ${v.status}, ${v.closed_at}, ${userId})
    RETURNING id`;
};

/**
 * 통장의 **장부상 계정**을 만든다 (0019). 사람이 아니고 로그인 수단이 전부 NULL 이다.
 * 이 여행의 멤버로도 넣는다 — 결제자·수령자 자리에 들어가려면 멤버여야 한다.
 */
const insertPotLedger = async (tx, tripId, label = '모임통장') => {
  const [u] = await tx`
    INSERT INTO users (nickname, kind) VALUES (${label}, 'pot') RETURNING id`;
  await tx`
    INSERT INTO trip_members (trip_id, user_id, role, display_name)
    VALUES (${tripId}, ${u.id}, 'viewer', ${label})`;
  return u.id;
};

/** 모임통장 한 건 (주인 + 장부상 계정까지 갖춘 정상 모양) */
const insertPot = async (tx, tripId, owner, over = {}) => {
  const ledger = over.ledger ?? (await insertPotLedger(tx, tripId));
  await tx`
    INSERT INTO trip_pots (trip_id, bank_name, account_no, holder_name,
                           owner_user_id, ledger_user_id, created_by)
    VALUES (${tripId}, ${over.bank ?? '카카오뱅크'}, ${over.account ?? '3333011234567'},
            ${over.holder ?? '산악회'}, ${over.owner ?? owner}, ${ledger}, ${owner})`;
  return ledger;
};

await scenario(async (tx, ids) => {
  await expectPass('모임통장 등록 (주인 + 장부상 계정)', () => insertPot(tx, ids.tripId, ids.a));
});
await scenario(async (tx, ids) => {
  // 계좌번호는 **숫자만** 저장한다 — 읽는 쪽에서 다듬지 않기 위한 불변식
  await expectReject('모임통장 계좌번호에 하이픈 거부', () =>
    insertPot(tx, ids.tripId, ids.a, { account: '3333-01-1234567' }));
});
await scenario(async (tx, ids) => {
  await expectReject('모임통장 예금주 빈 값 거부', () =>
    insertPot(tx, ids.tripId, ids.a, { holder: '' }));
});
await scenario(async (tx, ids) => {
  await insertPot(tx, ids.tripId, ids.a);
  /**
   * **여행당 하나.** 두 개가 생길 수 있으면 "이 여행의 모임통장" 을 찾을 때마다
   * 선택 기준이 필요해진다 (기본키가 `trip_id` 인 이유).
   */
  await expectReject('모임통장 두 개 거부', () =>
    insertPot(tx, ids.tripId, ids.a, { bank: '토스뱅크', account: '1000123456' }));
});

await scenario(async (tx, ids) => {
  await expectPass('회비 생성', () => insertDues(tx, ids.tripId, ids.a));
});
await scenario(async (tx, ids) => {
  await expectReject('회비 금액 0 이하 거부', () =>
    insertDues(tx, ids.tripId, ids.a, { amount: 0 }));
});
await scenario(async (tx, ids) => {
  await expectReject('회비 수령 출처 이상값 거부', () =>
    insertDues(tx, ids.tripId, ids.a, { account_source: 'bitcoin' }));
});
await scenario(async (tx, ids) => {
  /**
   * `member` 면 누구 계좌인지 반드시 있어야 한다 — 없으면 "개인 계좌로 받는데
   * 누구인지 모르는" 행이 남는다.
   */
  await expectReject('member 출처인데 대상자 없으면 거부', () =>
    insertDues(tx, ids.tripId, ids.a, { account_source: 'member', payee_user_id: null }));
});
await scenario(async (tx, ids) => {
  await expectReject('pot 출처인데 대상자가 있으면 거부', () =>
    insertDues(tx, ids.tripId, ids.a, { account_source: 'pot', payee_user_id: ids.a }));
});
await scenario(async (tx, ids) => {
  await expectPass('member 출처 + 대상자 허용', () =>
    insertDues(tx, ids.tripId, ids.a, { account_source: 'member', payee_user_id: ids.a }));
});
await scenario(async (tx, ids) => {
  /**
   * 종료 상태와 종료 시각은 **한 몸이다.** 한쪽만 바뀌면 "종료됐는데 언제인지 모르는"
   * 또는 "시각은 있는데 걷는 중인" 행이 남는다.
   */
  await expectReject('종료 상태인데 종료 시각 없으면 거부', () =>
    insertDues(tx, ids.tripId, ids.a, { status: 'closed', closed_at: null }));
});
await scenario(async (tx, ids) => {
  const [d] = await insertDues(tx, ids.tripId, ids.a);
  await expectReject('걷는 중인데 종료 시각이 있으면 거부', () => tx`
    UPDATE dues SET closed_at = now() WHERE id = ${d.id}`);
});
await scenario(async (tx, ids) => {
  const [d] = await insertDues(tx, ids.tripId, ids.a);
  await expectPass('상태와 시각을 함께 바꾸면 종료 허용', () => tx`
    UPDATE dues SET status = 'closed', closed_at = now() WHERE id = ${d.id}`);
});
await scenario(async (tx, ids) => {
  await expectReject('회비 계좌번호에 하이픈 거부', () =>
    insertDues(tx, ids.tripId, ids.a, { account_no: '3333-01-1234567' }));
});

await scenario(async (tx, ids) => {
  const [d] = await insertDues(tx, ids.tripId, ids.a);
  await expectPass('납부 대상자 배정', () => tx`
    INSERT INTO dues_members (dues_id, user_id, amount) VALUES (${d.id}, ${ids.a}, 30000)`);
});
await scenario(async (tx, ids) => {
  const [d] = await insertDues(tx, ids.tripId, ids.a);
  await tx`INSERT INTO dues_members (dues_id, user_id, amount) VALUES (${d.id}, ${ids.a}, 30000)`;
  // 같은 사람을 두 번 배정하면 목표 금액이 두 배가 된다
  await expectReject('같은 사람 중복 배정 거부', () => tx`
    INSERT INTO dues_members (dues_id, user_id, amount) VALUES (${d.id}, ${ids.a}, 30000)`);
});
await scenario(async (tx, ids) => {
  const [d] = await insertDues(tx, ids.tripId, ids.a);
  await tx`INSERT INTO dues_members (dues_id, user_id, amount) VALUES (${d.id}, ${ids.a}, 30000)`;
  /**
   * `paid` 와 `paid_at` 은 한 몸이다. 시각 없이 완료로 만들면 "언제 확인했는지
   * 모르는 납부" 가 생기고, 그게 분쟁의 근거가 되어야 하는 값이다.
   */
  await expectReject('납부 완료인데 확인 시각 없으면 거부', () => tx`
    UPDATE dues_members SET status = 'paid' WHERE dues_id = ${d.id} AND user_id = ${ids.a}`);
});
await scenario(async (tx, ids) => {
  const [d] = await insertDues(tx, ids.tripId, ids.a);
  await tx`INSERT INTO dues_members (dues_id, user_id, amount) VALUES (${d.id}, ${ids.a}, 30000)`;
  // 확인된 납부에는 **누가 확인했는지**가 있어야 한다
  await expectReject('납부 완료인데 확인자 없으면 거부', () => tx`
    UPDATE dues_members SET status = 'paid', paid_at = now()
     WHERE dues_id = ${d.id} AND user_id = ${ids.a}`);
});
await scenario(async (tx, ids) => {
  const [d] = await insertDues(tx, ids.tripId, ids.a);
  await tx`INSERT INTO dues_members (dues_id, user_id, amount) VALUES (${d.id}, ${ids.a}, 30000)`;
  await expectPass('상태·시각·확인자를 함께 쓰면 허용', () => tx`
    UPDATE dues_members SET status = 'paid', paid_at = now(), confirmed_by = ${ids.a}
     WHERE dues_id = ${d.id} AND user_id = ${ids.a}`);
});
await scenario(async (tx, ids) => {
  const [d] = await insertDues(tx, ids.tripId, ids.a);
  await tx`INSERT INTO dues_members (dues_id, user_id, amount) VALUES (${d.id}, ${ids.a}, 30000)`;
  await expectReject('보냈어요인데 보낸 시각 없으면 거부', () => tx`
    UPDATE dues_members SET status = 'sent' WHERE dues_id = ${d.id} AND user_id = ${ids.a}`);
});
await scenario(async (tx, ids) => {
  const [d] = await insertDues(tx, ids.tripId, ids.a);
  await tx`INSERT INTO dues_members (dues_id, user_id, amount, status, sent_at)
           VALUES (${d.id}, ${ids.a}, 30000, 'sent', now())`;
  /**
   * 미납으로 되돌릴 때 시각을 **함께 비우는 것을 강제한다.** 안 비우면 "미납인데
   * 보낸 시각이 있는" 행이 남고, 그게 화면에서 어떻게 보일지 아무도 정하지 않았다.
   */
  await expectReject('미납으로 되돌리면서 보낸 시각을 남기면 거부', () => tx`
    UPDATE dues_members SET status = 'unpaid' WHERE dues_id = ${d.id} AND user_id = ${ids.a}`);
});
await scenario(async (tx, ids) => {
  const [d] = await insertDues(tx, ids.tripId, ids.a);
  await tx`INSERT INTO dues_members (dues_id, user_id, amount, status, sent_at)
           VALUES (${d.id}, ${ids.a}, 30000, 'sent', now())`;
  await expectPass('시각을 함께 비우면 미납 허용', () => tx`
    UPDATE dues_members SET status = 'unpaid', sent_at = NULL, paid_at = NULL
     WHERE dues_id = ${d.id} AND user_id = ${ids.a}`);
});
await scenario(async (tx, ids) => {
  const [d] = await insertDues(tx, ids.tripId, ids.a);
  await tx`INSERT INTO dues_members (dues_id, user_id, amount) VALUES (${d.id}, ${ids.a}, 30000)`;
  // 회비를 지우면 배정도 함께 사라진다 (남으면 어느 회비의 납부인지 알 수 없다)
  await tx`DELETE FROM dues WHERE id = ${d.id}`;
  const [left] = await tx`SELECT count(*)::int AS n FROM dues_members WHERE dues_id = ${d.id}`;
  if (left.n === 0) ok('회비 삭제 시 배정도 삭제 (CASCADE)');
  else bad('회비 삭제 시 배정도 삭제 (CASCADE)', `남은 배정 ${left.n}개`);
});
await scenario(async (tx, ids) => {
  await tx`
    INSERT INTO trip_pots (trip_id, bank_name, account_no, holder_name, created_by)
    VALUES (${ids.tripId}, '카카오뱅크', '3333011234567', '산악회', ${ids.a})`;
  const [d] = await insertDues(tx, ids.tripId, ids.a);
  await tx`INSERT INTO dues_members (dues_id, user_id, amount) VALUES (${d.id}, ${ids.a}, 30000)`;
  // 여행을 지우면 모임통장·회비·배정이 전부 사라진다
  await tx`DELETE FROM audit_log WHERE trip_id = ${ids.tripId}`;
  await tx`DELETE FROM trips WHERE id = ${ids.tripId}`;
  const [p] = await tx`SELECT count(*)::int AS n FROM trip_pots WHERE trip_id = ${ids.tripId}`;
  const [dd] = await tx`SELECT count(*)::int AS n FROM dues WHERE id = ${d.id}`;
  const [dm] = await tx`SELECT count(*)::int AS n FROM dues_members WHERE dues_id = ${d.id}`;
  if (p.n === 0 && dd.n === 0 && dm.n === 0) ok('여행 삭제 시 모임통장·회비 전부 삭제 (CASCADE)');
  else bad('여행 삭제 시 모임통장·회비 전부 삭제', `pot=${p.n} dues=${dd.n} members=${dm.n}`);
});

console.log('\n── 2-9. 회비 → 정산 반영 (0017)');

/**
 * **이 블록이 지키는 것이 B안의 안전장치 전부다.**
 *
 * 가장 위험한 사고는 같은 회비가 두 번 반영되는 것이다. 그러면 아무도 눈치채지
 * 못한 채 전원의 잔액이 틀어진다. 서버 코드가 아니라 **DB 가 막는지**를 여기서 본다 —
 * 코드로 막으면 동시 요청 두 개가 조회를 둘 다 통과한다.
 */
await scenario(async (tx, ids) => {
  const [d] = await insertDues(tx, ids.tripId, ids.a);
  await tx`
    INSERT INTO contributions (trip_id, from_user, to_user, amount, dues_id, created_by)
    VALUES (${ids.tripId}, ${ids.b}, ${ids.a}, 30000, ${d.id}, ${ids.a})`;
  await expectReject('같은 회비·같은 사람을 두 번 반영하면 거부', () => tx`
    INSERT INTO contributions (trip_id, from_user, to_user, amount, dues_id, created_by)
    VALUES (${ids.tripId}, ${ids.b}, ${ids.a}, 30000, ${d.id}, ${ids.a})`);
});

await scenario(async (tx, ids) => {
  const [d] = await insertDues(tx, ids.tripId, ids.a);
  await tx`
    INSERT INTO contributions (trip_id, from_user, to_user, amount, dues_id, created_by)
    VALUES (${ids.tripId}, ${ids.b}, ${ids.a}, 30000, ${d.id}, ${ids.a})`;
  /** 같은 회비라도 **다른 사람**은 들어가야 한다 (한 명씩 입금 확인되는 흐름) */
  await expectPass('같은 회비라도 다른 사람은 반영 가능', () => tx`
    INSERT INTO contributions (trip_id, from_user, to_user, amount, dues_id, created_by)
    VALUES (${ids.tripId}, ${ids.c}, ${ids.a}, 30000, ${d.id}, ${ids.a})`);
});

await scenario(async (tx, ids) => {
  const [d] = await insertDues(tx, ids.tripId, ids.a);
  const [c] = await tx`
    INSERT INTO contributions (trip_id, from_user, to_user, amount, dues_id, created_by)
    VALUES (${ids.tripId}, ${ids.b}, ${ids.a}, 30000, ${d.id}, ${ids.a}) RETURNING id`;
  /**
   * **삭제가 막다른 길이 되면 안 된다.** 잘못 반영한 줄을 지우고 다시 반영할 수
   * 있어야 한다 — 부분 인덱스에 `deleted_at IS NULL` 을 넣은 이유다.
   */
  await tx`UPDATE contributions SET deleted_at = now() WHERE id = ${c.id}`;
  await expectPass('지운 뒤에는 다시 반영할 수 있다', () => tx`
    INSERT INTO contributions (trip_id, from_user, to_user, amount, dues_id, created_by)
    VALUES (${ids.tripId}, ${ids.b}, ${ids.a}, 30000, ${d.id}, ${ids.a})`);
});

await scenario(async (tx, ids) => {
  /**
   * 손으로 적는 기존 기록(`dues_id IS NULL`)은 이 제약 밖이다 — 같은 상대에게
   * 여러 번 보내는 일은 정상이고, 그건 회비에서 온 줄이 아니다.
   */
  await tx`
    INSERT INTO contributions (trip_id, from_user, to_user, amount, created_by)
    VALUES (${ids.tripId}, ${ids.b}, ${ids.a}, 10000, ${ids.a})`;
  await expectPass('회비에서 오지 않은 기록은 중복 제약을 받지 않는다', () => tx`
    INSERT INTO contributions (trip_id, from_user, to_user, amount, created_by)
    VALUES (${ids.tripId}, ${ids.b}, ${ids.a}, 10000, ${ids.a})`);
});

await scenario(async (tx, ids) => {
  const [d] = await insertDues(tx, ids.tripId, ids.a);
  const [c] = await tx`
    INSERT INTO contributions (trip_id, from_user, to_user, amount, dues_id, created_by)
    VALUES (${ids.tripId}, ${ids.b}, ${ids.a}, 30000, ${d.id}, ${ids.a}) RETURNING id`;
  /**
   * 회비를 지워도 **돈 기록은 남는다** (`ON DELETE SET NULL`). CASCADE 였다면
   * 회비를 지우는 순간 이미 정산에 반영된 금액이 조용히 사라지고 전원의 잔액이
   * 바뀐다. 회비를 지우는 것과 "그 돈은 오가지 않은 것으로 한다" 는 다른 결정이다.
   */
  await tx`DELETE FROM dues WHERE id = ${d.id}`;
  const [row] = await tx`SELECT dues_id FROM contributions WHERE id = ${c.id}`;
  if (row && row.dues_id === null) ok('회비를 지워도 반영된 돈 기록은 남는다 (SET NULL)');
  else bad('회비 삭제 시 SET NULL', `dues_id=${row ? row.dues_id : '행 없음'}`);
});


console.log('\n── 2-10. 모임통장의 장부상 계정 (0019)');

/**
 * **이 블록이 0019 의 안전장치 전부다.**
 *
 * 통장을 사람으로 치환했던 `0018` 의 증상(담당자 한 명의 잔액에 공금이 섞임)은
 * 앱 코드가 통장을 멤버 목록에서 거르는 것으로 막는다. 그 한 곳을 지나지 않는 경로가
 * 생기면 — 새 기능, 오프라인 큐의 옛 payload, 손으로 넣는 SQL — 통장이 사람처럼
 * 튀어나와 **조용히 금액을 왜곡한다.** 그래서 DB 가 마지막 방어선이어야 한다.
 */

await scenario(async (tx, ids) => {
  /**
   * 통장 계정은 **영원히 로그인할 수 없다.** 여기가 열리면 그 계정은 모임 전체의
   * 금전 기록이 달린 "아무도 모르는 공용 계정" 이 된다.
   */
  const ledger = await insertPotLedger(tx, ids.tripId);
  await expectReject('통장 계정에 카카오 로그인 거부', () =>
    tx`UPDATE users SET kakao_id = -9001 WHERE id = ${ledger}`);
});

await scenario(async (tx, ids) => {
  const ledger = await insertPotLedger(tx, ids.tripId);
  await expectReject('통장 계정에 이메일·비밀번호 거부', () =>
    tx`UPDATE users SET email = 'pot@example.com', password_hash = 'scrypt:x'
        WHERE id = ${ledger}`);
});

await scenario(async (tx, ids) => {
  /**
   * 통장 계정은 **로그인 수단이 없어도 살아 있어야 한다.** `0013` 의
   * "활성 계정은 로그인 수단이 하나 이상" 이 통장에는 적용되지 않는다는 확인이다 —
   * 이게 막히면 통장을 아예 만들 수 없다.
   */
  await expectPass('로그인 수단 없는 통장 계정 허용', () => insertPotLedger(tx, ids.tripId));
});

await scenario(async (tx, ids) => {
  await expectReject('주인 없는 모임통장 거부 (주인 지정 필수)', async () => {
    const ledger = await insertPotLedger(tx, ids.tripId);
    await tx`
      INSERT INTO trip_pots (trip_id, bank_name, account_no, holder_name,
                             ledger_user_id, created_by)
      VALUES (${ids.tripId}, '카카오뱅크', '3333011234567', '산악회', ${ledger}, ${ids.a})`;
  });
});

await scenario(async (tx, ids) => {
  await expectReject('장부상 계정 없는 모임통장 거부', () => tx`
    INSERT INTO trip_pots (trip_id, bank_name, account_no, holder_name,
                           owner_user_id, created_by)
    VALUES (${ids.tripId}, '카카오뱅크', '3333011234567', '산악회', ${ids.a}, ${ids.a})`);
});

await scenario(async (tx, ids) => {
  /**
   * 주인과 장부상 계정이 같으면 **`0018` 의 모델로 되돌아간 것**이다 — 주인의 개인
   * 잔액에 공금이 다시 섞인다.
   */
  await expectReject('주인 = 장부상 계정 거부', () => tx`
    INSERT INTO trip_pots (trip_id, bank_name, account_no, holder_name,
                           owner_user_id, ledger_user_id, created_by)
    VALUES (${ids.tripId}, '카카오뱅크', '3333011234567', '산악회',
            ${ids.a}, ${ids.a}, ${ids.a})`);
});

await scenario(async (tx, ids) => {
  const ledger = await insertPot(tx, ids.tripId, ids.a);
  /**
   * **통장은 지출을 분담하지 않는다.** 분담액이 붙으면 통장 잔액에 "통장 자신의 몫" 이
   * 섞여, 이 변경이 없애려던 증상이 되돌아온다.
   */
  const [e] = await tx`
    INSERT INTO expenses (trip_id, title, amount, amount_base, payer_user_id,
                          paid_from_pot, created_by)
    VALUES (${ids.tripId}, '숙소', 9000, 9000, ${ledger}, true, ${ids.a})
    RETURNING id`;
  await tx`
    INSERT INTO expense_payers (expense_id, user_id, paid_amount)
    VALUES (${e.id}, ${ledger}, 9000)`;
  await expectReject('통장에 분담액 붙이면 거부', async () => {
    await tx`
      INSERT INTO expense_shares (expense_id, user_id, share_amount)
      VALUES (${e.id}, ${ids.a}, 3000), (${e.id}, ${ids.b}, 3000),
             (${e.id}, ${ledger}, 3000)`;
    await tx`SET CONSTRAINTS ALL IMMEDIATE`;
  });
});

await scenario(async (tx, ids) => {
  const ledger = await insertPot(tx, ids.tripId, ids.a);
  /** 통장은 **회비를 내지 않는다** — 들어가면 목표 금액이 한 명분 늘고 영원히 미납이다 */
  const [d] = await insertDues(tx, ids.tripId, ids.a);
  await expectReject('통장을 회비 납부 대상으로 넣으면 거부', async () => {
    await tx`
      INSERT INTO dues_members (dues_id, user_id, amount)
      VALUES (${d.id}, ${ledger}, 30000)`;
    await tx`SET CONSTRAINTS ALL IMMEDIATE`;
  });
});

await scenario(async (tx, ids) => {
  const ledger = await insertPot(tx, ids.tripId, ids.a);
  /**
   * 통장이 결제자인데 `paid_from_pot = false` 면 화면은 사람 이름을 찾으려 하고
   * 못 찾는다. 두 곳이 어긋난 상태를 DB 가 막는다.
   */
  await expectReject('통장 결제자 + paid_from_pot=false 거부', async () => {
    const [e] = await tx`
      INSERT INTO expenses (trip_id, title, amount, amount_base, payer_user_id,
                            paid_from_pot, created_by)
      VALUES (${ids.tripId}, '숙소', 10000, 10000, ${ledger}, false, ${ids.a})
      RETURNING id`;
    await tx`
      INSERT INTO expense_payers (expense_id, user_id, paid_amount)
      VALUES (${e.id}, ${ledger}, 10000)`;
    await tx`
      INSERT INTO expense_shares (expense_id, user_id, share_amount)
      VALUES (${e.id}, ${ids.a}, 10000)`;
    await tx`SET CONSTRAINTS ALL IMMEDIATE`;
  });
});

await scenario(async (tx, ids) => {
  const ledger = await insertPot(tx, ids.tripId, ids.a);
  /** 정상 경로는 통과해야 한다 — 위 제약들이 통장 결제 자체를 막으면 기능이 없다 */
  await expectPass('통장 결제 지출 (정상)', async () => {
    const [e] = await tx`
      INSERT INTO expenses (trip_id, title, amount, amount_base, payer_user_id,
                            paid_from_pot, created_by)
      VALUES (${ids.tripId}, '숙소', 10000, 10000, ${ledger}, true, ${ids.a})
      RETURNING id`;
    await tx`
      INSERT INTO expense_payers (expense_id, user_id, paid_amount)
      VALUES (${e.id}, ${ledger}, 10000)`;
    await tx`
      INSERT INTO expense_shares (expense_id, user_id, share_amount)
      VALUES (${e.id}, ${ids.a}, 5000), (${e.id}, ${ids.b}, 5000)`;
    await tx`SET CONSTRAINTS ALL IMMEDIATE`;
  });
});

await scenario(async (tx, ids) => {
  const ledger = await insertPot(tx, ids.tripId, ids.a);
  /**
   * **주인을 바꿔도 거래 기록은 그대로다** — 이 변경의 요점이다.
   * `0018` 에서는 담당자를 바꾸면 기존 통장 지출의 결제자가 따라오지 않아
   * 통장 돈이 두 사람에게 쪼개졌다.
   */
  const [e] = await tx`
    INSERT INTO expenses (trip_id, title, amount, amount_base, payer_user_id,
                          paid_from_pot, created_by)
    VALUES (${ids.tripId}, '숙소', 10000, 10000, ${ledger}, true, ${ids.a})
    RETURNING id`;
  await tx`
    INSERT INTO expense_payers (expense_id, user_id, paid_amount)
    VALUES (${e.id}, ${ledger}, 10000)`;
  await tx`
    INSERT INTO expense_shares (expense_id, user_id, share_amount)
    VALUES (${e.id}, ${ids.a}, 5000), (${e.id}, ${ids.b}, 5000)`;

  await tx`UPDATE trip_pots SET owner_user_id = ${ids.b} WHERE trip_id = ${ids.tripId}`;
  await tx`SET CONSTRAINTS ALL IMMEDIATE`;

  const [row] = await tx`SELECT payer_user_id FROM expenses WHERE id = ${e.id}`;
  const [pot] = await tx`SELECT ledger_user_id FROM trip_pots WHERE trip_id = ${ids.tripId}`;
  row.payer_user_id === ledger && pot.ledger_user_id === ledger
    ? ok('주인을 바꿔도 통장 거래의 결제자는 그대로')
    : bad('주인 변경', `payer=${row.payer_user_id} ledger=${pot.ledger_user_id}`);
});

await scenario(async (tx, ids) => {
  const ledger = await insertPot(tx, ids.tripId, ids.a);
  /** 통장은 오간 돈의 한쪽이 될 수 있다 (회비 반영 · 여행 중 선환급) */
  await expectPass('통장으로 보낸 돈 기록 허용', () => tx`
    INSERT INTO contributions (trip_id, from_user, to_user, amount, created_by)
    VALUES (${ids.tripId}, ${ids.b}, ${ledger}, 30000, ${ids.a})`);
});

await scenario(async (tx, ids) => {
  const ledger = await insertPot(tx, ids.tripId, ids.a);
  /**
   * 한 계정이 두 통장의 장부가 되면 두 모임의 돈이 한 잔액에 섞인다 — 이 변경이
   * 없애려는 바로 그 증상이다.
   */
  const [t2] = await tx`
    INSERT INTO trips (name, created_by) VALUES ('검증용 여행', ${ids.a}) RETURNING id`;
  await tx`
    INSERT INTO trip_members (trip_id, user_id, role, display_name)
    VALUES (${t2.id}, ${ids.a}, 'owner', '검증A')`;
  await expectReject('한 계정이 두 통장의 장부가 되는 것 거부', () =>
    insertPot(tx, t2.id, ids.a, { ledger }));
});


console.log('\n── 3. CHECK 제약');
await scenario(async (tx, ids) => {
  await expectReject('금액 0 이하 거부', () => insertExpense(tx, ids.tripId, ids.a, 0));
});
await scenario(async (tx, ids) => {
  await expectReject('자기 자신에게 송금 거부', () => tx`
    INSERT INTO settlements (trip_id, from_user, to_user, amount)
    VALUES (${ids.tripId}, ${ids.a}, ${ids.a}, 1000)`);
});
await scenario(async (tx, ids) => {
  await expectReject('송금액 0 이하 거부', () => tx`
    INSERT INTO settlements (trip_id, from_user, to_user, amount)
    VALUES (${ids.tripId}, ${ids.a}, ${ids.b}, 0)`);
});
await scenario(async (tx, ids) => {
  await expectReject('반올림 단위 이상값(7) 거부', () => tx`
    UPDATE trips SET rounding_unit = 7 WHERE id = ${ids.tripId}`);
});
await scenario(async (tx, ids) => {
  await expectReject('종료일이 시작일보다 앞 → 거부', () => tx`
    UPDATE trips SET start_date = '2026-10-20', end_date = '2026-10-17'
     WHERE id = ${ids.tripId}`);
});
await scenario(async (tx, ids) => {
  await expectReject('같은 차수 번호 중복 거부', async () => {
    const [s] = await tx`
      INSERT INTO drink_sessions (trip_id, label, session_date, created_by)
      VALUES (${ids.tripId}, '검증 회식', '2026-10-18', ${ids.a}) RETURNING id`;
    await tx`INSERT INTO drink_rounds (session_id, round_no) VALUES (${s.id}, 1)`;
    await tx`INSERT INTO drink_rounds (session_id, round_no) VALUES (${s.id}, 1)`;
  });
});

console.log('\n── 4. updated_at 자동 갱신');
await scenario(async (tx, ids) => {
  const [e] = await insertExpense(tx, ids.tripId, ids.a, 5_000);
  await tx`INSERT INTO expense_shares (expense_id, user_id, share_amount)
           VALUES (${e.id}, ${ids.a}, 5000)`;
  // touch 트리거는 BEFORE UPDATE 라 지연 제약과 무관하게 즉시 동작한다
  const [before] = await tx`SELECT updated_at FROM expenses WHERE id = ${e.id}`;
  await tx`UPDATE expenses SET title = '제목 변경' WHERE id = ${e.id}`;
  const [after] = await tx`SELECT updated_at FROM expenses WHERE id = ${e.id}`;
  after.updated_at > before.updated_at
    ? ok('expenses.updated_at 자동 갱신')
    : bad('expenses.updated_at', '갱신되지 않음');
});

console.log('\n── 4-1. 송금받을 계좌 제약 (users)');
// 계좌번호는 앱이 저장 전에 숫자만으로 정규화한다(lib/toss.ts). DB 는 그게 실제로
// 지켜지는지 막아준다 — 정규화를 한 군데서 빠뜨리면 하이픈이 섞인 값이 들어오고
// 그러면 딥링크가 조용히 안 열린다.
// 한 시나리오에 거부 검사를 두 개 넣지 않는다: 실패한 문장이 트랜잭션을 abort 시킨다.

await scenario(async (tx, ids) => {
  await expectPass('정상 등록 (은행명 + 숫자 계좌번호)', () =>
    tx`UPDATE users SET bank_name = '카카오뱅크', account_no = '3333011234567'
        WHERE id = ${ids.a}`);
});

await scenario(async (tx, ids) => {
  await expectReject('하이픈 섞인 계좌번호 → 거부', () =>
    tx`UPDATE users SET bank_name = '국민', account_no = '3333-01-1234567'
        WHERE id = ${ids.a}`);
});

await scenario(async (tx, ids) => {
  await expectReject('계좌번호 5자리 → 거부', () =>
    tx`UPDATE users SET bank_name = '국민', account_no = '12345' WHERE id = ${ids.a}`);
});

await scenario(async (tx, ids) => {
  await expectReject('은행명만 채움 (반쪽 등록) → 거부', () =>
    tx`UPDATE users SET bank_name = '국민' WHERE id = ${ids.a}`);
});

await scenario(async (tx, ids) => {
  await expectReject('계좌번호만 채움 (반쪽 등록) → 거부', () =>
    tx`UPDATE users SET account_no = '3333011234567' WHERE id = ${ids.a}`);
});

await scenario(async (tx, ids) => {
  await expectReject('은행명이 공백뿐 → 거부', () =>
    tx`UPDATE users SET bank_name = '   ', account_no = '3333011234567'
        WHERE id = ${ids.a}`);
});

await scenario(async (tx, ids) => {
  await expectPass('둘 다 NULL (미등록 상태) 은 허용', () =>
    tx`UPDATE users SET bank_name = NULL, account_no = NULL WHERE id = ${ids.a}`);
});

console.log('\n── 5. drink_stats 뷰 조회');
await expectPass('뷰 조회 가능', () => sql`SELECT * FROM drink_stats LIMIT 1`);

console.log('\n── 6. 잔여물 확인 (모든 시나리오 롤백됨)');
{
  /**
   * **이 스크립트가 만든 것만** 센다.
   *
   * 전에는 `kakao_id < 0` 전체를 잔여물로 봤는데, 음수 kakao_id 는 데모 계정(-7001~)과
   * 심사용 계정(-5001)도 쓴다(마이그레이션 `0010` 주석 참고). 그래서 운영 DB 에서는
   * **항상 실패**했고, 늘 빨간 줄이 하나 있는 검사는 아무도 읽지 않게 된다.
   * 여기서 쓰는 픽스처는 -1001~-1003 과 '검증용 여행' 뿐이므로 그 범위만 본다.
   */
  const [row] = await sql`
    SELECT
      (SELECT count(*) FROM users WHERE kakao_id IN (-1001, -1002, -1003))::int AS test_users,
      (SELECT count(*) FROM trips WHERE name = '검증용 여행')::int AS test_trips`;
  row.test_users === 0 && row.test_trips === 0
    ? ok('운영 DB에 잔여 데이터 없음')
    : bad('잔여 데이터', `users=${row.test_users} trips=${row.test_trips}`);
}

console.log(`\n결과: ${pass} 통과 / ${fail} 실패\n`);
await sql.end({ timeout: 5 });
process.exit(fail === 0 ? 0 : 1);
