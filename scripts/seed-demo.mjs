#!/usr/bin/env node
/**
 * 문서·스크린샷용 데모 여행 생성/삭제.
 *
 * **왜 필요한가**: 운영 DB에는 실제 사람의 이름과 실제 금액이 들어 있다.
 * 그대로 캡처해 공개 저장소에 올리면 동의하지 않은 사람의 금전 정보가 공개된다.
 * 그래서 가상의 멤버·금액으로 만든 여행을 따로 만들어 캡처하고, 끝나면 지운다.
 *
 *   node scripts/seed-demo.mjs --create                            데모 여행 생성
 *   node scripts/seed-demo.mjs --create --owner -5001              심사용 계정 소유로 생성
 *   node scripts/seed-demo.mjs --create --owner dhub@d-hub.kr      이메일 계정 소유로 생성
 *   node scripts/seed-demo.mjs --remove                            데모 데이터 전부 삭제
 *
 * 소유자는 기본적으로 **가장 먼저 로그인한 실제 사용자**다 — 그 사람의 브라우저로
 * 로그인된 상태에서 캡처하기 때문이다. 데모 멤버들은 kakao_id 음수로 만든다.
 *
 * `--owner` 는 kakao_id(음수 허용) 또는 이메일을 받는다. 기본 조회가 `kakao_id > 0` 이라서
 * **심사용 계정(-5001)은 반드시 `--owner` 로 지정해야** 한다.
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
    const k = line.slice(0, eq).trim();
    if (process.env[k] !== undefined) continue;
    let v = line.slice(eq + 1).trim();
    if (v.length > 1 && /^(".*"|'.*')$/.test(v)) v = v.slice(1, -1);
    process.env[k] = v;
  }
}

const sql = postgres(process.env.DATABASE_URL, { max: 1, prepare: false, onnotice: () => {} });

const DEMO_NAME = '[데모] 오사카 3박4일';
/**
 * 국내 데모가 따로 필요한 이유: **지도 스크린샷**.
 *
 * 카카오 로컬 검색은 국내만 된다 — 오사카 장소는 좌표를 얻을 방법이 없다.
 * 좌표를 손으로 박아넣으면 지도에 엉뚱한 곳이 찍힌 화면을 공개하는 셈이라,
 * 국내 여행 데모를 하나 더 두고 **좌표는 카카오에서 받아온다**.
 */
const DEMO_NAME_KR = '[데모] 부산 2박3일';
const DEMO_NAMES = [DEMO_NAME, DEMO_NAME_KR];

const KAKAO_KEYWORD_URL = 'https://dapi.kakao.com/v2/local/search/keyword.json';

/**
 * 장소 이름 → 좌표. **앱이 쓰는 것과 같은 카카오 로컬 검색**을 쓴다.
 *
 * 좌표를 시드에 상수로 박지 않는 이유: 내가 확인할 수 없는 값을 적으면 그건 지어낸 값이다.
 * 검색이 실패하면 좌표 없이 넣는다 — 그 일정은 "지도에 표시할 수 없는 일정" 으로 나온다.
 * 틀린 좌표보다 없는 좌표가 낫다.
 */
async function resolvePlace(query) {
  const key = process.env.KAKAO_REST_API_KEY;
  if (!key) return null;
  try {
    const url = new URL(KAKAO_KEYWORD_URL);
    url.searchParams.set('query', query);
    url.searchParams.set('size', '1');
    const res = await fetch(url, {
      headers: { Authorization: `KakaoAK ${key}` },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const doc = (await res.json())?.documents?.[0];
    if (!doc) return null;
    const lat = Number(doc.y);
    const lng = Number(doc.x);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return { name: doc.place_name, lat, lng, url: doc.place_url ?? null };
  } catch {
    return null;
  }
}
/** 데모 멤버 — 실제 카카오 회원번호와 겹치지 않는 음수 */
const DEMO_KAKAO = [-7001, -7002, -7003];
/**
 * 계좌번호는 **한눈에 가짜로 보이는 값**을 쓴다 — 이 화면은 공개 저장소에 올라간다.
 * (앱이 저장할 때와 같은 규칙: 숫자만, 6~20자리. DB CHECK 가 한 번 더 막는다)
 */
const DEMO_MEMBERS = [
  { kakao: -7001, name: '가람', bank: '카카오뱅크', account: '3333012345678' },
  { kakao: -7002, name: '나은', bank: '토스뱅크', account: '1000123456789' },
  { kakao: -7003, name: '다온', bank: '국민', account: '12345678901' },
];

/** 정산 엔진(src/lib/settlement.ts)과 같은 규칙: 내림 배분 + 잔여는 결제자 우선 1원씩 */
function splitEqual(amount, participants, payer) {
  const n = participants.length;
  const base = Math.floor(amount / n);
  let remainder = amount - base * n;
  const order = [...participants].sort((a, b) =>
    a === payer ? -1 : b === payer ? 1 : a < b ? -1 : 1,
  );
  return order.map((userId) => {
    const share = base + (remainder > 0 ? 1 : 0);
    if (remainder > 0) remainder -= 1;
    return [userId, share];
  });
}

async function remove() {
  const trips = await sql`SELECT id FROM trips WHERE name = ANY(${DEMO_NAMES})`;
  for (const t of trips) {
    await sql`DELETE FROM audit_log WHERE trip_id = ${t.id}`;
    await sql`DELETE FROM trips WHERE id = ${t.id}`; // 하위는 CASCADE
  }
  await sql`DELETE FROM users WHERE kakao_id = ANY(${DEMO_KAKAO})`;
  console.log(`데모 데이터 삭제: 여행 ${trips.length}건 · 멤버 ${DEMO_MEMBERS.length}명`);
}

/** 오늘을 기준으로 여행 날짜를 잡는다 — D-day 와 "오늘 일정"이 화면에 보여야 한다 */
function tripDates() {
  const today = new Date();
  const iso = (d) => d.toISOString().slice(0, 10);
  const plus = (n) => new Date(today.getTime() + n * 86_400_000);
  return { start: iso(plus(-1)), day2: iso(today), day3: iso(plus(1)), end: iso(plus(2)) };
}

/**
 * `--owner <kakao_id | 이메일>` 를 읽는다. 없으면 null (기본 소유자 사용).
 *
 * 음수 kakao_id 도 받는다 — 심사용 계정이 `-5001` 이다. `-5001` 은 `--` 로 시작하지
 * 않으므로 "다음 인자가 또 다른 옵션" 검사에 걸리지 않는다.
 */
function ownerArg() {
  const i = process.argv.indexOf('--owner');
  if (i < 0) return null;
  const v = process.argv[i + 1];
  if (!v || v.startsWith('--')) {
    throw new Error('--owner 뒤에 kakao_id 또는 이메일을 적어주세요 (예: --owner -5001)');
  }
  return v;
}

/**
 * 데모 여행의 소유자를 찾는다.
 *
 * 기본값은 **가장 먼저 로그인한 실제 사용자**다 — 문서·스크린샷용으로는 그게 맞다.
 * 그 사람의 브라우저로 로그인된 상태에서 캡처하기 때문이다.
 *
 * **심사용 계정에 붙일 때는 반드시 `--owner` 를 줘야 한다.** 기본 조회가 `kakao_id > 0`
 * 이라서 심사 계정(`-5001`)은 절대 선택되지 않는다 — 음수 대역이 스크립트 전용이기 때문이다.
 *
 * 탈퇴한 계정이 걸릴 걱정은 없다: 탈퇴는 `kakao_id` 와 `email` 을 **비운다**(NULL).
 * 그래서 세 조회 모두 살아 있는 계정만 찾는다.
 */
async function findOwner() {
  const want = ownerArg();

  if (want === null) {
    const [row] = await sql`
      SELECT id, nickname FROM users WHERE kakao_id > 0 ORDER BY created_at LIMIT 1`;
    if (!row) throw new Error('실제 사용자가 없습니다. 먼저 카카오 로그인을 해주세요.');
    return row;
  }

  if (/^-?\d+$/.test(want)) {
    const [row] = await sql`
      SELECT id, nickname FROM users WHERE kakao_id = ${Number(want)} LIMIT 1`;
    if (!row) {
      throw new Error(
        `kakao_id=${want} 인 사용자가 없습니다.` +
          (Number(want) === -5001
            ? ' 심사 계정은 **한 번 로그인해야** 만들어집니다 — /login/email 의 심사용 입구로 먼저 들어오세요.'
            : ''),
      );
    }
    return row;
  }

  const email = want.toLowerCase();
  const [row] = await sql`SELECT id, nickname FROM users WHERE email = ${email} LIMIT 1`;
  if (!row) throw new Error(`이메일이 ${email} 인 사용자가 없습니다 (가입 후 다시 실행하세요).`);
  return row;
}

async function create() {
  await remove(); // 재실행 가능하게

  const owner = await findOwner();

  const members = [];
  for (const m of DEMO_MEMBERS) {
    // 계좌는 데모 멤버에게만 넣는다 — 실제 사용자의 계정 정보는 건드리지 않는다.
    // 데모 멤버는 --remove 에서 users 행째로 지워지므로 계좌도 함께 사라진다.
    const [row] = await sql`
      INSERT INTO users (kakao_id, nickname, bank_name, account_no)
      VALUES (${m.kakao}, ${m.name}, ${m.bank}, ${m.account})
      RETURNING id`;
    members.push({ id: row.id, name: m.name });
  }

  const d = tripDates();
  const [trip] = await sql`
    INSERT INTO trips (name, destination, start_date, end_date, cover_emoji, created_by)
    VALUES (${DEMO_NAME}, '오사카', ${d.start}, ${d.end}, '🗼', ${owner.id})
    RETURNING id`;

  await sql`
    INSERT INTO trip_members (trip_id, user_id, role, display_name) VALUES
      (${trip.id}, ${owner.id}, 'owner', '지훈')`;
  for (const m of members) {
    await sql`
      INSERT INTO trip_members (trip_id, user_id, role, display_name)
      VALUES (${trip.id}, ${m.id}, 'editor', ${m.name})`;
  }

  const all = [owner.id, ...members.map((m) => m.id)];

  /* ── 일정 ── */
  const items = [
    [d.start, '09:20', '간사이공항 도착', 'move', '간사이 국제공항'],
    [d.start, '12:00', '난바 호텔 체크인', 'stay', '도톤보리 호텔'],
    [d.start, '18:30', '도톤보리 저녁', 'eat', '이치란 라멘 도톤보리점'],
    [d.day2, '10:00', '오사카성 산책', 'see', '오사카성 공원'],
    [d.day2, '14:00', '구로몬 시장', 'see', '구로몬 이치바'],
    [d.day2, '19:00', '회식 1차', 'play', '츠루하시 고기집'],
    [d.day3, '11:00', '유니버설 스튜디오', 'play', '유니버설 스튜디오 재팬'],
    [d.end, '13:40', '귀국 비행기', 'move', '간사이 국제공항'],
  ];
  let sortKey = 1024;
  for (const [day, time, title, kind, place] of items) {
    await sql`
      INSERT INTO itinerary_items
        (trip_id, day_date, sort_key, start_time, title, kind, place_name, created_by, updated_by)
      VALUES (${trip.id}, ${day}, ${sortKey}, ${time}, ${title}, ${kind}, ${place},
              ${owner.id}, ${owner.id})`;
    sortKey += 1024;
  }

  /* ── 지출 (분담액 합계 = 총액 규칙을 지켜서 넣는다) ── */
  /**
   * 결제자 구성은 **소유자(지훈)가 보내는 쪽이 되도록** 잡는다.
   *
   * 캡처는 실제 로그인 계정(= 이 여행의 소유자)의 브라우저로 한다. 소유자가 받는 쪽이면
   * 그 화면에는 [토스로 보내기] 버튼이 아예 안 생겨서 이체 기능을 문서에 담을 수 없다.
   * 다른 멤버 화면을 보려면 세션 쿠키를 위조하거나 실제 계정에 계좌를 넣어야 하는데,
   * 둘 다 하지 않는다 — 결제자만 바꾸면 같은 총액으로 방향을 뒤집을 수 있다.
   *
   * 총액은 그대로 1,519,000원. 순잔액 합은 0 이어야 하고 송금은 3건(= 멤버수−1)이 된다.
   */
  const expenses = [
    ['숙소 3박', 612_000, 'stay', members[0].id, all, d.start],
    ['간사이 하루카 왕복', 144_000, 'move', members[0].id, all, d.start],
    ['도톤보리 저녁', 96_000, 'food', members[1].id, all, d.start],
    ['구로몬 시장 간식', 34_000, 'food', owner.id, all, d.day2],
    ['유니버설 입장권', 356_000, 'ticket', members[2].id, all, d.day3],
    ['택시 (2명)', 7_000, 'move', members[2].id, [owner.id, members[2].id], d.day2],
  ];

  // **지출과 분담은 반드시 한 트랜잭션**이다. 따로 커밋하면 0002 의 합계 검증 트리거가
  // "분담액 합계(0) ≠ 지출 총액" 으로 막는다 — 앱도 같은 규칙으로 저장한다.
  for (const [title, amount, category, payer, participants, day] of expenses) {
    await sql.begin(async (tx) => {
      const [e] = await tx`
        INSERT INTO expenses
          (trip_id, occurred_at, title, category, amount, amount_base, payer_user_id,
           created_by, updated_by)
        VALUES (${trip.id}, ${`${day}T12:00:00+09:00`}, ${title}, ${category},
                ${amount}, ${amount}, ${payer}, ${owner.id}, ${owner.id})
        RETURNING id`;
      // 결제자 행도 같은 트랜잭션에 넣는다 — 0011 의 합계 트리거가 커밋 시점에 본다
      await tx`
        INSERT INTO expense_payers (expense_id, user_id, paid_amount)
        VALUES (${e.id}, ${payer}, ${amount})`;
      for (const [userId, share] of splitEqual(amount, participants, payer)) {
        await tx`
          INSERT INTO expense_shares (expense_id, user_id, share_amount)
          VALUES (${e.id}, ${userId}, ${share})`;
      }
    });
  }

  /* ── 준비물 ── */
  const packing = [
    ['여권', false, null, false],
    ['유심 / eSIM', false, null, true],
    ['보조배터리', false, null, true],
    ['멀티탭', true, members[0].id, false],
    ['상비약', true, members[1].id, true],
    ['셀카봉', true, null, false],
  ];
  let pk = 1024;
  for (const [name, shared, assignee, checked] of packing) {
    await sql`
      INSERT INTO packing_items
        (trip_id, name, is_shared, assignee, sort_key, checked_at, checked_by, created_by)
      VALUES (${trip.id}, ${name}, ${shared}, ${assignee}, ${pk},
              ${checked ? new Date() : null}, ${checked ? owner.id : null}, ${owner.id})`;
    pk += 1024;
  }

  /* ── 예약 · 링크 ── */
  await sql`
    INSERT INTO bookings (trip_id, kind, name, check_in, check_out, address, confirm_no,
                          amount, currency, payer_user_id, created_by)
    VALUES (${trip.id}, 'stay', '도톤보리 호텔 3박', ${`${d.start}T15:00:00+09:00`},
            ${`${d.end}T11:00:00+09:00`}, '오사카 주오구 도톤보리 1-2-3', 'HTL-4821',
            612000, 'KRW', ${owner.id}, ${owner.id})`;
  await sql`
    INSERT INTO bookings (trip_id, kind, name, check_in, confirm_no, created_by)
    VALUES (${trip.id}, 'flight', '인천 → 간사이 (OZ112)', ${`${d.start}T06:40:00+09:00`},
            'AIR-77301', ${owner.id})`;
  await sql`
    INSERT INTO links (trip_id, url, title, kind, added_by)
    VALUES (${trip.id}, 'https://example.com/dotonbori-food', '도톤보리 맛집 정리', 'ref', ${owner.id})`;

  /* ── 모임 차수 (차수별 참석자가 다른 것을 보여준다) ── */
  const [session] = await sql`
    INSERT INTO drink_sessions (trip_id, label, session_date, created_by)
    VALUES (${trip.id}, '2일차 회식', ${d.day2}, ${owner.id})
    RETURNING id`;

  // 결제자는 반드시 참석자 중 한 명이어야 한다 — 아니면 "안 마신 사람이 냈다"가 되어 화면이 이상하다
  const rounds = [
    [1, '츠루하시 고기집', '소주', 126_000, members[0].id, all],
    [2, '난바 야키토리', '맥주', 84_000, members[0].id, [owner.id, members[0].id, members[1].id]],
    [3, '노래방', null, 60_000, members[0].id, [owner.id, members[0].id]],
  ];
  for (const [no, place, drink, amount, payer, attendees] of rounds) {
    await sql.begin(async (tx) => {
      const [e] = await tx`
        INSERT INTO expenses
          (trip_id, occurred_at, title, category, amount, amount_base, payer_user_id,
           created_by, updated_by)
        VALUES (${trip.id}, ${`${d.day2}T21:00:00+09:00`},
                ${`2일차 회식 ${no}차 · ${place}`}, 'drink',
                ${amount}, ${amount}, ${payer}, ${owner.id}, ${owner.id})
        RETURNING id`;
      await tx`
        INSERT INTO expense_payers (expense_id, user_id, paid_amount)
        VALUES (${e.id}, ${payer}, ${amount})`;
      for (const [userId, share] of splitEqual(amount, attendees, payer)) {
        await tx`
          INSERT INTO expense_shares (expense_id, user_id, share_amount)
          VALUES (${e.id}, ${userId}, ${share})`;
      }
      const [r] = await tx`
        INSERT INTO drink_rounds (session_id, round_no, place_name, drink_kind, amount,
                                  payer_user_id, attendees, expense_id)
        VALUES (${session.id}, ${no}, ${place}, ${drink}, ${amount}, ${payer},
                ${attendees}, ${e.id})
        RETURNING id`;
      await tx`UPDATE expenses SET round_id = ${r.id} WHERE id = ${e.id}`;
    });
  }

  /* ── 초대 링크 (멤버 화면용) ── */
  await sql`
    INSERT INTO invites (token, trip_id, created_by, role, expires_at, max_uses)
    VALUES ('DemoInviteToken1234ab', ${trip.id}, ${owner.id}, 'editor',
            now() + interval '14 days', 10)`;

  const [total] = await sql`
    SELECT count(*)::int n, sum(amount_base)::int total FROM expenses
     WHERE trip_id = ${trip.id} AND deleted_at IS NULL`;

  console.log(`\n데모 여행 생성 완료`);
  console.log(`  이름   : ${DEMO_NAME}`);
  console.log(`  소유자 : ${owner.nickname} (표시명 '지훈')`);
  console.log(`  멤버   : 지훈 · ${DEMO_MEMBERS.map((m) => m.name).join(' · ')}`);
  console.log(`  기간   : ${d.start} ~ ${d.end} (오늘이 2일차)`);
  console.log(`  일정   : ${items.length}건`);
  console.log(`  지출   : ${total.n}건 · ${total.total.toLocaleString('ko-KR')}원`);

  /**
   * 순잔액을 출력한다. 캡처 전에 **소유자가 보내는 쪽인지** 눈으로 확인해야 한다 —
   * 아니면 [토스로 보내기] 버튼이 없는 화면을 찍게 된다.
   * 여기서 송금 경로까지 다시 구현하지는 않는다(정산 엔진을 두 번 쓰면 둘이 어긋난다).
   */
  const nets = await sql`
    SELECT m.display_name AS name,
           COALESCE((SELECT sum(e.amount_base) FROM expenses e
                      WHERE e.trip_id = ${trip.id} AND e.deleted_at IS NULL
                        AND e.payer_user_id = m.user_id), 0)
         - COALESCE((SELECT sum(s.share_amount) FROM expense_shares s
                      JOIN expenses e2 ON e2.id = s.expense_id
                      WHERE e2.trip_id = ${trip.id} AND e2.deleted_at IS NULL
                        AND s.user_id = m.user_id), 0) AS net
      FROM trip_members m
     WHERE m.trip_id = ${trip.id}
     ORDER BY net`;
  const sum = nets.reduce((a, r) => a + Number(r.net), 0);
  console.log(`  순잔액 : ${nets.map((r) => `${r.name} ${Number(r.net) > 0 ? '+' : ''}${Number(r.net).toLocaleString('ko-KR')}`).join(' · ')}`);
  console.log(`           합계 ${sum} ${sum === 0 ? '✓' : '✗ (0 이어야 한다)'}`);
  const ownerNet = Number(nets.find((r) => r.name === '지훈')?.net ?? 0);
  console.log(
    `  캡처용 : 소유자(지훈) 는 ${ownerNet < 0 ? '보내는 쪽 ✓ — 정산 화면에 [토스로 보내기] 가 보인다' : '받는 쪽 ✗ — 이체 버튼이 안 보인다'}`,
  );
  console.log(`  URL    : /t/${trip.id}`);

  await createDomestic(owner, members);
}

/**
 * 국내 데모 (지도 스크린샷용).
 *
 * 오사카 데모와 **같은 멤버**를 쓴다 — 같은 사람들이 두 여행을 하는 것이고,
 * 멤버를 또 만들면 정리할 때 놓치기 쉽다.
 *
 * 좌표는 카카오에서 받아온다(`resolvePlace`). 실패한 장소는 좌표 없이 들어가고
 * 화면의 "지도에 표시할 수 없는 일정" 에 나온다 — 틀린 좌표보다 없는 좌표가 낫다.
 */
async function createDomestic(owner, members) {
  const today = new Date();
  const iso = (d) => d.toISOString().slice(0, 10);
  const plus = (n) => iso(new Date(today.getTime() + n * 86_400_000));
  // 다가오는 여행으로 둔다 — D-day 배지와 예보(16일 이내)가 함께 보인다
  const d = { start: plus(7), day2: plus(8), end: plus(9) };

  const [trip] = await sql`
    INSERT INTO trips (name, destination, start_date, end_date, cover_emoji, created_by,
                       transport_mode)
    VALUES (${DEMO_NAME_KR}, '부산', ${d.start}, ${d.end}, '🌊', ${owner.id}, 'transit')
    RETURNING id`;

  await sql`
    INSERT INTO trip_members (trip_id, user_id, role, display_name)
    VALUES (${trip.id}, ${owner.id}, 'owner', '지훈')`;
  for (const m of members) {
    await sql`
      INSERT INTO trip_members (trip_id, user_id, role, display_name)
      VALUES (${trip.id}, ${m.id}, 'editor', ${m.name})`;
  }

  /**
   * 2일차에 네 곳을 **가까이** 모아둔다 (감천문화마을 → 용두산공원 → 자갈치시장 → 국제시장).
   * 지도에서 동선과 구간 시간이 한 화면에 들어와야 기능이 보인다.
   */
  const plan = [
    [d.start, '10:20', '김해공항 도착', 'move', '김해국제공항'],
    [d.start, '14:00', '해운대 바다', 'see', '해운대해수욕장'],
    [d.start, '18:30', '광안리 저녁', 'eat', '광안리해수욕장'],
    [d.day2, '10:00', '감천문화마을 산책', 'see', '감천문화마을'],
    [d.day2, '13:00', '용두산공원', 'see', '부산타워'],
    [d.day2, '15:00', '자갈치시장 회', 'eat', '자갈치시장'],
    [d.day2, '16:30', '국제시장 구경', 'see', '국제시장'],
    [d.end, '09:30', '해동용궁사', 'see', '해동용궁사'],
    [d.end, '14:00', 'KTX 귀가', 'move', '부산역'],
  ];

  let sortKey = 1024;
  let located = 0;
  const misses = [];
  for (const [day, time, title, kind, query] of plan) {
    const place = await resolvePlace(query);
    if (place) located += 1;
    else misses.push(query);
    await sql`
      INSERT INTO itinerary_items
        (trip_id, day_date, sort_key, start_time, title, kind, place_name, place_url,
         lat, lng, created_by, updated_by)
      VALUES (${trip.id}, ${day}, ${sortKey}, ${time}, ${title}, ${kind},
              ${place?.name ?? query}, ${place?.url ?? null},
              ${place?.lat ?? null}, ${place?.lng ?? null}, ${owner.id}, ${owner.id})`;
    sortKey += 1024;
  }

  /* ── 지출 (분담 합계 = 총액 규칙을 지킨다) ── */
  const all = [owner.id, ...members.map((m) => m.id)];
  const expenses = [
    ['KTX 왕복', 236_000, 'move', members[0].id, all, d.start],
    ['해운대 숙소 2박', 320_000, 'stay', owner.id, all, d.start],
    ['자갈치시장 회', 84_000, 'food', members[1].id, all, d.day2],
    ['국제시장 간식', 18_000, 'food', members[2].id, all, d.day2],
  ];
  for (const [title, amount, category, payer, participants, day] of expenses) {
    await sql.begin(async (tx) => {
      const [e] = await tx`
        INSERT INTO expenses
          (trip_id, occurred_at, title, category, amount, amount_base, payer_user_id,
           created_by, updated_by)
        VALUES (${trip.id}, ${`${day}T12:00:00+09:00`}, ${title}, ${category},
                ${amount}, ${amount}, ${payer}, ${owner.id}, ${owner.id})
        RETURNING id`;
      // 결제자 행도 같은 트랜잭션에 넣는다 — 0011 의 합계 트리거가 커밋 시점에 본다
      await tx`
        INSERT INTO expense_payers (expense_id, user_id, paid_amount)
        VALUES (${e.id}, ${payer}, ${amount})`;
      for (const [userId, share] of splitEqual(amount, participants, payer)) {
        await tx`
          INSERT INTO expense_shares (expense_id, user_id, share_amount)
          VALUES (${e.id}, ${userId}, ${share})`;
      }
    });
  }

  console.log(`\n국내 데모 여행 생성 완료 (지도 스크린샷용)`);
  console.log(`  이름   : ${DEMO_NAME_KR}`);
  console.log(`  기간   : ${d.start} ~ ${d.end} (다가오는 여행)`);
  console.log(`  일정   : ${plan.length}건 · 좌표 확인 ${located}건`);
  if (misses.length > 0) {
    console.log(`  ⚠ 좌표 못 찾음: ${misses.join(', ')} → 지도에 안 찍힘 (틀린 좌표는 넣지 않는다)`);
  }
  console.log(`  2일차  : 4곳 (동선·구간 시간 화면용)`);
  console.log(`  이동수단: 대중교통 (추정 범위 + "추정" 배지가 보이는 상태)`);
  console.log(`  URL    : /t/${trip.id}/map\n`);
}

try {
  if (process.argv.includes('--remove')) await remove();
  else if (process.argv.includes('--create')) await create();
  else console.log('사용법: node scripts/seed-demo.mjs --create | --remove');
} catch (err) {
  console.error('실패:', err?.message ?? err);
  process.exitCode = 1;
} finally {
  await sql.end({ timeout: 5 });
}
