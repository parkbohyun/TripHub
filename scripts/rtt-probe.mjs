#!/usr/bin/env node
/**
 * DB 왕복 지연(RTT) 측정.
 *
 * `docs/performance-review-2026-12-16.md` 의 모든 "왕복 N회" 항목은 **1회 왕복이 몇 ms
 * 인가**를 곱해야 실제 비용이 된다. 그 숫자를 여기서 잰다.
 *
 * ## 어디서 돌리느냐가 측정의 전부다
 *
 * 이 앱은 **운영에서 웹이 NAS 호스트의 node 프로세스로 돈다**
 * (`deploy/nas/run.sh:13`, `docker-compose.yml:3` 주석). DB 는 같은 NAS 의 컨테이너이고
 * `127.0.0.1:5433` 으로만 열려 있다(`docker-compose.yml:48`). 즉 **운영 경로는 루프백**이다.
 *
 * 반면 개발 머신에서는 SSH 터널을 통해 붙는다(`127.0.0.1:15432`). 그건 네트워크 홉이다.
 * 두 숫자는 한 자릿수 배가 아니라 **자릿수가 다르다.** 그래서 둘 다 재고, 어느 쪽을 쟀는지
 * 반드시 출력한다 — 터널 숫자를 운영 숫자로 착각하면 엉뚱한 것을 최적화하게 된다.
 *
 * 사용법
 *   node scripts/rtt-probe.mjs                 # .env.local 의 DATABASE_URL (개발/터널)
 *   node scripts/rtt-probe.mjs --samples 200   # 표본 수 (기본 100)
 *   node scripts/rtt-probe.mjs --trip <uuid>   # 실제 여행으로 핫 경로까지 잰다
 *
 * NAS 에서 운영 숫자를 재려면 (이게 진짜 숫자다):
 *   scp scripts/rtt-probe.mjs <nas>:/volume1/docker/triphub/
 *   ssh <nas> 'cd /volume1/docker/triphub && \
 *     /var/packages/Node.js_v18/target/usr/local/bin/node rtt-probe.mjs'
 *
 * **읽기 전용이다.** SELECT 만 하고 아무것도 쓰지 않는다 — 운영 DB 에서 돌려도 안전하다.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect } from 'node:net';
import postgres from 'postgres';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');

/**
 * `.env` 를 찾는 **여러 자리**를 본다. 이 스크립트는 저장소 안에서도 돌고 NAS 에
 * 복사돼서도 도는데, 두 곳의 배치가 다르다:
 *
 *   저장소   <repo>/scripts/rtt-probe.mjs      → `<repo>/.env.local`
 *   NAS     current/scripts/rtt-probe.mjs     → `/volume1/docker/triphub/.env`
 *                                                (= current 의 **한 단계 위**)
 *
 * NAS 의 `current` 는 릴리스 디렉터리를 가리키는 심볼릭 링크고 `.env` 는 그 바깥에
 * 있다(배포해도 설정이 안 날아가게). 그래서 `root` 하나만 보면 NAS 에서 못 찾는다.
 * 절대 경로를 하나 끼워 넣는 것은 `kma-probe.mjs` 가 이미 쓰는 방식이다.
 *
 * 이미 설정된 환경변수는 **덮지 않는다** — `DATABASE_URL=... node rtt-probe.mjs` 로
 * 직접 주는 경로를 막지 않기 위해서다.
 */
const ENV_CANDIDATES = [
  join(root, '.env.local'),
  join(root, '.env'),
  join(here, '.env.local'),
  join(here, '.env'),
  resolve(root, '..', '.env'),
  '/volume1/docker/triphub/.env',
];

for (const path of ENV_CANDIDATES) {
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
const argOf = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const SAMPLES = Number(argOf('samples', '100'));
const TRIP = argOf('trip', null);

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL 이 없습니다 (.env.local 또는 .env).');
  process.exit(1);
}

const target = new URL(url);
const host = target.hostname;
const port = Number(target.port || 5432);

/* ────────────────────────── 통계 ────────────────────────── */

/**
 * 평균을 쓰지 않고 분위수를 쓴다. 왕복 지연은 꼬리가 길어서(GC·스케줄링·TCP 재전송)
 * 평균 하나로는 "보통 얼마인가" 와 "가끔 얼마나 나쁜가" 가 둘 다 묻힌다.
 */
function stats(samples) {
  const s = [...samples].sort((a, b) => a - b);
  const at = (q) => s[Math.min(s.length - 1, Math.floor(s.length * q))];
  return { n: s.length, min: s[0], p50: at(0.5), p95: at(0.95), max: s[s.length - 1] };
}

const ms = (v) => `${v.toFixed(3)}ms`;
const line = (label, st) =>
  `  ${label.padEnd(34)} p50 ${ms(st.p50).padStart(10)}   p95 ${ms(st.p95).padStart(10)}   min ${ms(st.min).padStart(10)}   max ${ms(st.max).padStart(10)}`;

/** 한 번 재고 경과 ms 를 돌려준다 (ns 해상도 — 루프백은 0.1ms 아래로 내려간다) */
async function timed(fn) {
  const t = process.hrtime.bigint();
  await fn();
  return Number(process.hrtime.bigint() - t) / 1e6;
}

async function measure(label, fn, n = SAMPLES) {
  // 워밍업 — 첫 호출에는 연결 수립·플래닝·JIT 가 섞인다
  for (let i = 0; i < 3; i++) await fn();
  const out = [];
  for (let i = 0; i < n; i++) out.push(await timed(fn));
  return { label, st: stats(out) };
}

/* ────────────────────────── 1. TCP 연결 ────────────────────────── */

/**
 * Postgres 프로토콜 이전의 **순수 TCP 왕복**. 이게 지연의 바닥이다 —
 * 어떤 쿼리도 이보다 빠를 수 없다. 터널이면 여기서부터 값이 뛴다.
 */
function tcpConnectMs() {
  return new Promise((resolve, reject) => {
    const t = process.hrtime.bigint();
    const sock = connect({ host, port });
    sock.once('connect', () => {
      const dt = Number(process.hrtime.bigint() - t) / 1e6;
      sock.destroy();
      resolve(dt);
    });
    sock.once('error', reject);
    sock.setTimeout(5000, () => {
      sock.destroy();
      reject(new Error('TCP 연결 타임아웃'));
    });
  });
}

/* ────────────────────────── 실행 ────────────────────────── */

console.log(`\nDB RTT 측정 — ${host}:${port} / db=${target.pathname.slice(1)}`);
console.log(`표본 ${SAMPLES}회\n`);

/**
 * 어느 경로를 재고 있는지 **먼저** 말한다. 이 줄이 없으면 나중에 숫자만 남아
 * 터널 측정인지 운영 측정인지 알 수 없게 된다.
 */
const looksLikeTunnel = (host === '127.0.0.1' || host === 'localhost') && port !== 5433;
if (looksLikeTunnel) {
  console.log('  ⚠ 터널 경로로 보인다 (포트가 5433 이 아니다).');
  console.log('    이 숫자는 **개발 경로**다. 운영은 NAS 루프백이라 훨씬 빠르다.');
  console.log('    운영 숫자는 NAS 에서 직접 돌려야 한다 (스크립트 상단 주석 참조).\n');
} else if (port === 5433) {
  console.log('  ✓ 운영과 같은 좌표(127.0.0.1:5433)다 — 루프백 경로로 보인다.\n');
}

const tcp = [];
try {
  for (let i = 0; i < Math.min(SAMPLES, 30); i++) tcp.push(await tcpConnectMs());
} catch (err) {
  /**
   * 여기서 죽는 건 거의 항상 **터널이 안 떠 있는 것**이다. 스택을 뱉으면
   * `ECONNREFUSED` 아래에 묻혀서 무엇을 해야 하는지가 안 보인다.
   */
  console.error(`\n  ✗ ${host}:${port} 에 붙지 못했다 — ${err.message}\n`);
  if (looksLikeTunnel) {
    console.error('    SSH 터널이 떠 있는지 확인하라. README 의 터널 절차를 따른다.');
    console.error(`    (${host}:${port} 로 포워딩돼 있어야 한다)`);
  } else {
    console.error('    Postgres 컨테이너가 떠 있는지 확인하라:');
    console.error('      sudo /usr/local/bin/docker-compose ps');
  }
  console.error('');
  process.exit(1);
}
console.log('[1] TCP 연결 (프로토콜 이전의 바닥값)');
console.log(line('tcp connect', stats(tcp)));

/**
 * `prepare` 를 켠 클라이언트와 끈 클라이언트를 **따로** 만든다.
 * 검토 문서 P9 가 "확인하고 켜라" 인데, 그 확인이 바로 이 두 줄의 비교다.
 */
const base = { max: 1, idle_timeout: 20, connect_timeout: 10, onnotice: () => {} };
const sqlNoPrep = postgres(url, { ...base, prepare: false });
const sqlPrep = postgres(url, { ...base, prepare: true });

try {
  console.log('\n[2] 최소 쿼리 왕복 — prepare 끔(현재 설정) vs 켬');
  const r1 = await measure('SELECT 1  (prepare: false)', () => sqlNoPrep`SELECT 1`);
  const r2 = await measure('SELECT 1  (prepare: true)', () => sqlPrep`SELECT 1`);
  console.log(line(r1.label, r1.st));
  console.log(line(r2.label, r2.st));

  const gain = r1.st.p50 - r2.st.p50;
  const pct = (gain / r1.st.p50) * 100;
  console.log(
    `\n  → prepare 켜면 p50 기준 ${ms(Math.abs(gain))} ${gain > 0 ? '빠름' : '느림'} (${pct.toFixed(1)}%)`,
  );
  console.log('    * SELECT 1 은 플래닝이 거의 없다 — 복잡한 쿼리일수록 차이가 커진다.');
  console.log('      [4] 의 실제 핫 쿼리 비교를 같이 보라.');

  /* ── 3. 순차 vs 병렬 — P1/P2 가 주장하는 바로 그 차이 ── */

  console.log('\n[3] 독립 쿼리 7개: 순차 await vs Promise.all');
  console.log('    (검토 문서 P1 — settlementInputs 가 7회 순차다)');
  const seven = Array.from({ length: 7 }, (_, i) => i);
  const seq = await measure(
    '7회 순차 (현재 모양)',
    async () => {
      for (const i of seven) await sqlNoPrep`SELECT ${i}::int`;
    },
    Math.max(20, Math.floor(SAMPLES / 4)),
  );
  const par = await measure(
    '7회 Promise.all (고친 모양)',
    () => Promise.all(seven.map((i) => sqlNoPrep`SELECT ${i}::int`)),
    Math.max(20, Math.floor(SAMPLES / 4)),
  );
  console.log(line(seq.label, seq.st));
  console.log(line(par.label, par.st));
  console.log(
    `\n  → 묶으면 p50 ${ms(seq.st.p50)} → ${ms(par.st.p50)} (${(seq.st.p50 / par.st.p50).toFixed(1)}배)`,
  );
  console.log('    * max:1 풀이라 Promise.all 도 커넥션 1개를 공유해 파이프라이닝된다.');
  console.log('      실제 앱(풀 8)에서는 이보다 더 벌어진다.');

  /* ── 4. 실제 핫 쿼리 ── */

  if (TRIP) {
    console.log('\n[4] 실제 핫 쿼리 (--trip 지정됨)');

    // 폴링이 5초마다 치는 바로 그 쿼리 (repo/trips.ts:491)
    const stamp = () => sqlNoPrep`
      SELECT
        (SELECT max(updated_at)::text FROM itinerary_items WHERE trip_id = ${TRIP}) AS items_at,
        (SELECT max(updated_at)::text FROM expenses        WHERE trip_id = ${TRIP}) AS expenses_at,
        (SELECT max(greatest(created_at, coalesce(confirmed_at, created_at)))::text
           FROM settlements WHERE trip_id = ${TRIP}) AS settlements_at,
        (SELECT max(greatest(joined_at, coalesce(left_at, joined_at)))::text
           FROM trip_members WHERE trip_id = ${TRIP}) AS members_at,
        (SELECT count(*)::text FROM itinerary_items
          WHERE trip_id = ${TRIP} AND deleted_at IS NULL) AS items_n,
        (SELECT count(*)::text FROM expenses
          WHERE trip_id = ${TRIP} AND deleted_at IS NULL) AS expenses_n`;

    // P3 이 "인덱스가 없다" 고 지목한 쿼리 (repo/bookings.ts:67)
    const bookings = () => sqlNoPrep`
      SELECT id, kind, name, check_in FROM bookings
       WHERE trip_id = ${TRIP} AND deleted_at IS NULL
       ORDER BY check_in, name`;

    // P1 이 "컬럼 하나 때문에 전부 읽는다" 고 지목한 것 중 가장 무거운 쿼리
    const shares = () => sqlNoPrep`
      SELECT s.user_id, s.share_amount FROM expense_shares s
        JOIN expenses e ON e.id = s.expense_id
       WHERE e.trip_id = ${TRIP} AND e.deleted_at IS NULL`;

    // 그 6곳이 실제로 원했던 것 — 이 차이가 P1 의 크기다
    const currency = () => sqlNoPrep`SELECT base_currency FROM trips WHERE id = ${TRIP}`;

    for (const [label, fn] of [
      ['changeStamp (폴링, 5초마다)', stamp],
      ['listBookings (인덱스 없음)', bookings],
      ['expense_shares 전체 (P1 이 끌어오는 것)', shares],
      ['base_currency 1컬럼 (P1 이 원하는 것)', currency],
    ]) {
      const r = await measure(label, fn, Math.max(20, Math.floor(SAMPLES / 2)));
      console.log(line(r.label, r.st));
    }

    const prepGain = await measure(
      'changeStamp (prepare: true)',
      () => sqlPrep`
        SELECT
          (SELECT max(updated_at)::text FROM itinerary_items WHERE trip_id = ${TRIP}) AS items_at,
          (SELECT max(updated_at)::text FROM expenses        WHERE trip_id = ${TRIP}) AS expenses_at,
          (SELECT max(greatest(created_at, coalesce(confirmed_at, created_at)))::text
             FROM settlements WHERE trip_id = ${TRIP}) AS settlements_at,
          (SELECT max(greatest(joined_at, coalesce(left_at, joined_at)))::text
             FROM trip_members WHERE trip_id = ${TRIP}) AS members_at,
          (SELECT count(*)::text FROM itinerary_items
            WHERE trip_id = ${TRIP} AND deleted_at IS NULL) AS items_n,
          (SELECT count(*)::text FROM expenses
            WHERE trip_id = ${TRIP} AND deleted_at IS NULL) AS expenses_n`,
      Math.max(20, Math.floor(SAMPLES / 2)),
    );
    console.log(line(prepGain.label, prepGain.st));
  } else {
    console.log('\n[4] 실제 핫 쿼리 — 건너뜀');
    console.log('    여행 id 를 주면 changeStamp·listBookings 까지 잰다:');
    console.log('      node scripts/rtt-probe.mjs --trip <uuid>');
    const [t] = await sqlNoPrep`SELECT id, name FROM trips ORDER BY created_at DESC LIMIT 1`;
    if (t) console.log(`    예: --trip ${t.id}   (가장 최근 여행: ${t.name})`);
  }

  /* ── 5. 검토 문서에 곱할 숫자 ── */

  const rtt = stats(tcp).p50;
  const q = (await measure('x', () => sqlNoPrep`SELECT 1`, 30)).st.p50;
  console.log('\n[5] 검토 문서(performance-review-2026-12-16.md)에 곱할 값');
  console.log(`    왕복 1회 ≈ ${ms(q)}  (TCP 바닥값 ${ms(rtt)})`);
  console.log(`      P1 settlementInputs  7회 순차 ≈ ${ms(q * 7)}  → 묶으면 ≈ ${ms(q)}`);
  console.log(`      P2 getSettlement    10회 순차 ≈ ${ms(q * 10)} → 묶으면 ≈ ${ms(q * 3)}`);
  console.log(`      P5 폴링 1틱          3회 순차 ≈ ${ms(q * 3)}  (5초마다, 사용자마다)`);
  console.log('    * 쿼리 실행 시간은 뺀 순수 왕복분이다. [4] 가 실행분까지 포함한 값이다.');
  console.log('');
} finally {
  await sqlNoPrep.end({ timeout: 5 });
  await sqlPrep.end({ timeout: 5 });
}
