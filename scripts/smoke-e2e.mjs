#!/usr/bin/env node
/**
 * 전체 흐름 스모크 테스트 — 여행 생성 → 초대 → 참여 → 일정 → 지출 → 정산 확정 → 송금 확인.
 *
 * 카카오 로그인은 사람 손이 필요하므로, SESSION_SECRET 으로 세션 쿠키를 직접 서명해
 * 실제 HTTP 경로(Route Handler → repo → DB)를 그대로 통과시킨다.
 *
 * 테스트 데이터는 끝에 전부 삭제하고 기준선 복구까지 확인한다.
 * 실패해도 finally 에서 정리한다.
 *
 *   node scripts/smoke-e2e.mjs [--base http://127.0.0.1:3040]
 */
import { createECDH, createHash, createHmac, randomBytes } from 'node:crypto';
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

const baseArgIndex = process.argv.indexOf('--base');
const BASE = baseArgIndex > 0 ? process.argv[baseArgIndex + 1] : 'http://127.0.0.1:3040';
const sql = postgres(process.env.DATABASE_URL, { max: 2, prepare: false, onnotice: () => {} });

let pass = 0;
let fail = 0;
const ok = (name, detail = '') => {
  pass += 1;
  console.log(`  ✓ ${name}${detail ? ` — ${detail}` : ''}`);
};
const bad = (name, detail) => {
  fail += 1;
  console.log(`  ✗ ${name} — ${detail}`);
};
const check = (name, cond, detail = '') => (cond ? ok(name, detail) : bad(name, detail || '조건 불충족'));

/* ── 세션 쿠키 서명 (src/server/session.ts 와 같은 형식) ── */
const b64 = (buf) => Buffer.from(buf).toString('base64url');
function sessionCookie(userId, tokenVersion) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = b64(
    JSON.stringify({
      ver: tokenVersion,
      iss: 'triphub',
      sub: userId,
      iat: now,
      exp: now + 3600,
    }),
  );
  const data = `${header}.${payload}`;
  const sig = b64(createHmac('sha256', process.env.SESSION_SECRET).update(data).digest());
  return `th_session=${data}.${sig}`;
}

async function api(cookie, method, path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      Cookie: cookie,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text.slice(0, 200) };
  }
  return { status: res.status, body: json };
}

/**
 * 도래 스캔 실행 — **429(쿨다운)는 기다렸다 다시 부른다.**
 *
 * `/api/push/reminders/run` 에 10초 쿨다운이 생겼다(보안 검토 R12: 로그인한 사람이면
 * 누구나 전체 스캔을 반복시켜 NAS 커넥션을 소진시킬 수 있었다). 스모크는 이 엔드포인트를
 * 연달아 두 번 부르므로 여기서 기다려 준다 — 쿨다운을 테스트 때문에 없애면
 * 방어가 "테스트에서만 꺼지는" 것이 아니라 그냥 없는 것이 된다.
 */
async function runReminderScan(cookie) {
  for (let i = 0; i < 20; i += 1) {
    const res = await api(cookie, 'POST', '/api/push/reminders/run');
    if (res.status !== 429) return res;
    await new Promise((r) => setTimeout(r, 1000));
  }
  return { status: 429, body: { error: '쿨다운이 풀리지 않았다 (20초 대기)' } };
}

/**
 * 페이지(HTML) 요청. API 만 검사하면 **서버 렌더링 단계의 오류를 놓친다** —
 * `db.execute()` 가 timestamptz 를 문자열로 주는데 Date 로 다뤄서 페이지가 500 났던 적이 있다.
 * 그 버그는 "나간 멤버가 한 명 이상 있을 때만" 재현됐다. 그래서 데이터가 있는 상태로 렌더를 본다.
 */
async function page(cookie, path) {
  const res = await fetch(`${BASE}${path}`, { headers: { Cookie: cookie } });
  const html = await res.text();
  return {
    status: res.status,
    html,
    // Next 는 서버 예외를 이 문구로 감싼다 (Digest 만 노출)
    crashed: /server-side exception|Application error/i.test(html),
  };
}

/**
 * KST 기준 상대 날짜. **고정 날짜를 쓰지 않는다** —
 * 전에는 여행 기간이 `2026-10-17` 로 박혀 있어서, 그 날이 지나자
 * "D-day 배지가 렌더된다" 와 "국내 임박 예보는 기상청 값이다" 두 검사가
 * 제품 문제 없이 실패하기 시작했다. 늘 빨간 줄이 있는 검사는 신호가 되지 못한다.
 * (Intl 은 쓰지 않는다 — NAS 의 Node 18 은 small-icu 라 로케일이 폴백한다)
 */
const kstDay = (offsetDays) =>
  new Date(Date.now() + 9 * 60 * 60_000 + offsetDays * 86_400_000).toISOString().slice(0, 10);

/** 여행 기간 — 모레 출발 3박. 날씨 예보(약 16일)와 D-day 양쪽이 유효한 구간이다. */
const TRIP_START = kstDay(2);
const TRIP_END = kstDay(5);

let tripId = null;
/** 독립 모임(kind='drink') — 여행과 별개로 만들어지므로 정리도 따로 해야 한다 */
let drinkTripId = null;
/**
 * 검사 도중 따로 만든 여행·사용자. **정리에서 이름이나 kakao_id 로 못 찾는 것들**이라
 * id 를 모아둔다 — 계정 삭제 검사는 `kakao_id` 를 NULL 로 만들기 때문에
 * `kakao_id` 조건만으로 지우면 익명화된 행이 운영 DB에 영구히 남는다.
 */
const extraTripIds = [];
const extraUserIds = [];
/** 빈 목록으로 `= ANY()` 를 부를 수 없으므로 절대 매칭되지 않는 값을 쓴다 */
const NO_UUID = '00000000-0000-0000-0000-000000000000';

/**
 * 스모크가 쓰는 **모든** 음수 kakao_id. `testKakaoIds` 는 실행 중에 늘어나므로
 * "이전 실행이 남긴 것" 을 지우려면 전체 목록이 따로 필요하다.
 * 데모(-7001~)·DB검증(-1001~) 계정은 건드리지 않는다.
 */
const SMOKE_KAKAO_IDS = [-9001, -9002, -9003, -9004, -9005];

/**
 * 스모크 잔여물 정리. **실행 전과 후에 모두 부른다.**
 *
 * 스크립트가 중간에 죽으면 테스트 사용자와 그가 만든 여행이 남는다. 그러면
 *  - 다음 실행은 `users_kakao_id_unique` 충돌로 **시작조차 못 하고**,
 *  - 남은 여행의 `drink_sessions.created_by` 가 사용자를 참조해 `DELETE FROM users` 도 막힌다.
 * 둘 다 실제로 겪었다. 그래서 **사용자가 만든 것 전부**를 기준으로 지운다.
 *
 * 계정 삭제 검사는 `kakao_id` 를 NULL 로 만들기 때문에 kakao_id 조건만으로는
 * 익명화된 행을 못 찾는다 → `extraIds` 로 id 를 직접 넘긴다.
 */
async function purgeSmokeLeftovers(extraIds = []) {
  /**
   * 이메일 가입 계정은 `kakao_id` 가 **없다**(0013) — 그 조건만으로는 못 찾는다.
   * `.invalid` 는 RFC 2606 이 예약한 TLD 라 실제 주소와 절대 겹치지 않는다.
   */
  const rows = await sql`
    SELECT id FROM users
     WHERE kakao_id = ANY(${SMOKE_KAKAO_IDS})
        OR email LIKE 'smoke-%@triphub.invalid'
        OR id = ANY(${extraIds.length > 0 ? extraIds : [NO_UUID]})`;
  const ids = rows.map((r) => r.id);
  if (ids.length === 0) return 0;

  const trips = await sql`SELECT id FROM trips WHERE created_by = ANY(${ids})`;
  for (const t of trips) {
    await sql`DELETE FROM audit_log WHERE trip_id = ${t.id}`;
    await sql`DELETE FROM trips WHERE id = ${t.id}`; // 하위는 CASCADE
  }
  // 남의 여행에 멤버로만 들어간 흔적도 뗀다 (그 여행은 지우지 않는다)
  await sql`DELETE FROM trip_members WHERE user_id = ANY(${ids})`;
  await sql`DELETE FROM users WHERE id = ANY(${ids})`;

  /**
   * **모임통장의 장부상 계정**은 위 조건으로 찾히지 않는다 (0019) — `kakao_id` 도
   * `email` 도 없다. 여행을 지우면 `trip_pots` 가 CASCADE 로 사라지고,
   * **아무 통장도 가리키지 않는 사용자 행**이 남는다. 그래서 참조가 하나도 없는
   * 통장 계정만 따로 지운다. 운영 통장은 `trip_pots` 가 가리키고 있으므로 안전하다.
   */
  await sql`
    DELETE FROM users u
     WHERE u.kind = 'pot'
       AND NOT EXISTS (SELECT 1 FROM trip_pots p WHERE p.ledger_user_id = u.id)
       AND NOT EXISTS (SELECT 1 FROM trip_members m WHERE m.user_id = u.id)
       AND NOT EXISTS (SELECT 1 FROM expense_payers ep WHERE ep.user_id = u.id)
       AND NOT EXISTS (SELECT 1 FROM expenses e WHERE e.payer_user_id = u.id)
       AND NOT EXISTS (
         SELECT 1 FROM contributions c WHERE c.from_user = u.id OR c.to_user = u.id)
       AND NOT EXISTS (
         SELECT 1 FROM settlements s WHERE s.from_user = u.id OR s.to_user = u.id)`;
  return ids.length;
}
/** 테스트 계정은 kakao_id 음수로 만든다 — 실제 카카오 회원번호와 절대 겹치지 않는다. */
const testKakaoIds = [-9001, -9002, -9003];

/** 시작 시점 카운트. 운영 DB에 실제 데이터가 있어도 "증감 0" 으로 판정할 수 있게 한다. */
const countAll = async () => {
  const [row] = await sql`
    SELECT
      (SELECT count(*) FROM trips)::int trips,
      (SELECT count(*) FROM expenses)::int expenses,
      (SELECT count(*) FROM expense_shares)::int shares,
      (SELECT count(*) FROM settlements)::int settlements,
      (SELECT count(*) FROM itinerary_items)::int items,
      (SELECT count(*) FROM invites)::int invites,
      (SELECT count(*) FROM trip_members)::int members,
      (SELECT count(*) FROM users)::int users,
      (SELECT count(*) FROM audit_log)::int audits`;
  return row;
};
const before = await countAll();

try {
  console.log(`\n대상: ${BASE}`);
  console.log(`기존 데이터: 여행 ${before.trips}건 · 지출 ${before.expenses}건 · 사용자 ${before.users}명\n`);

  // 이전 실행이 죽어 남은 것이 있으면 먼저 치운다 (없으면 no-op)
  const staleUsers = await purgeSmokeLeftovers();
  if (staleUsers > 0) console.log(`이전 실행 잔여물 ${staleUsers}명 정리 후 시작\n`);

  /* ── 준비: 테스트 사용자 3명 (실제 계정은 건드리지 않는다) ── */
  const [owner] = await sql`
    INSERT INTO users (kakao_id, nickname) VALUES (${testKakaoIds[0]}, '스모크A')
    RETURNING id, nickname, token_version`;
  const [b] = await sql`
    INSERT INTO users (kakao_id, nickname) VALUES (${testKakaoIds[1]}, '스모크B')
    RETURNING id, token_version`;
  const [c] = await sql`
    INSERT INTO users (kakao_id, nickname) VALUES (${testKakaoIds[2]}, '스모크C')
    RETURNING id, token_version`;

  const A = sessionCookie(owner.id, owner.token_version);
  const B = sessionCookie(b.id, b.token_version);
  const C = sessionCookie(c.id, c.token_version);

  console.log('── 1. 인증 / 세션');
  const me = await api(A, 'GET', '/api/me');
  check('세션 쿠키로 /api/me 통과', me.status === 200 && me.body.user?.id === owner.id,
    `nickname=${me.body.user?.nickname}`);
  const anon = await api('', 'GET', '/api/trips');
  check('비로그인은 401', anon.status === 401);
  const forged = await api('th_session=a.b.c', 'GET', '/api/me');
  check('위조 쿠키는 로그인 안 된 상태로 처리', forged.status === 200 && forged.body.user === null);

  console.log('\n── 2. 여행 생성 / 초대 / 참여');
  const created = await api(A, 'POST', '/api/trips', {
    name: '스모크 테스트 여행',
    destination: '오사카',
    startDate: TRIP_START,
    endDate: TRIP_END,
    displayName: '스모크A',
  });
  check('여행 생성 201', created.status === 201 && Boolean(created.body.id));
  tripId = created.body.id;

  const invite = await api(A, 'POST', `/api/trips/${tripId}/invites`, { expiresInDays: 1 });
  check('초대 링크 발급', invite.status === 201 && typeof invite.body.token === 'string',
    `token 길이 ${invite.body.token?.length}`);

  const notMember = await api(B, 'GET', `/api/trips/${tripId}`);
  check('멤버 아닌 사람에게는 404 (403 아님)', notMember.status === 404);

  const acceptB = await api(B, 'POST', `/api/invites/${invite.body.token}/accept`, {
    displayName: '스모크B',
  });
  check('B 참여', acceptB.status === 200 && acceptB.body.tripId === tripId);
  const acceptC = await api(C, 'POST', `/api/invites/${invite.body.token}/accept`, {
    displayName: '스모크C',
  });
  check('C 참여', acceptC.status === 200);
  const again = await api(B, 'POST', `/api/invites/${invite.body.token}/accept`, {
    displayName: '스모크B',
  });
  check('이미 멤버면 사용 횟수를 소모하지 않음', again.body.alreadyMember === true);

  const trip = await api(A, 'GET', `/api/trips/${tripId}`);
  check('멤버 3명', trip.body.members?.length === 3);

  console.log('\n── 2-0. QR 초대 (관리 화면에 서버 렌더로 실린다)');
  {
    /**
     * QR 은 **서버에서** 만들어 HTML 에 경로로 실린다 (클라이언트 JS 를 늘리지 않으려고).
     * 그래서 렌더된 HTML 만 봐도 검증할 수 있다 — 단위 테스트(`lib/qr.test.ts` 13개)는
     * 모듈 격자가 맞는지 보고, 여기서는 **실제 화면에 실렸는지**를 본다.
     */
    const page1 = await page(A, `/t/${tripId}/members`);
    check('관리 화면이 렌더된다', !page1.crashed && page1.status === 200, `status=${page1.status}`);
    check('QR 버튼이 있다', page1.html.includes('QR 코드로 초대'));
    /**
     * QR 시트는 **눌러야 열린다**(초대가 여러 개일 때 큰 QR 을 다 깔지 않으려고).
     * 그래서 `<svg>` 는 초기 HTML 에 없다 — 대신 서버가 만든 **경로 데이터**가
     * 클라이언트 페이로드에 실려 있어야 한다. 그게 없으면 눌렀을 때 빈 시트가 뜬다.
     * (QR 자체가 맞는지는 `lib/qr.test.ts` 13개가 모듈 격자로 검증한다)
     */
    const qrPath = page1.html.match(/M\d+ \d+h\d+v1h-\d+z/);
    check(
      'QR 경로 데이터가 클라이언트 페이로드에 실려 있다',
      qrPath !== null,
      qrPath ? qrPath[0] : '없음',
    );
    /** QR 을 못 읽는 경우가 있다 → 링크를 글자로도 같이 보여준다 */
    check('QR 시트에 링크 글자도 함께 있다', page1.html.includes(`/i/${invite.body.token}`));
  }

  console.log('\n── 2-1. 초대 링크 권한 (편집자도 만들고 끌 수 있다)');
  {
    // B 는 editor 로 참여했다
    const byEditor = await api(B, 'POST', `/api/trips/${tripId}/invites`, { expiresInDays: 1 });
    check('편집자가 초대 링크 발급 201', byEditor.status === 201, byEditor.body.error);
    const listByEditor = await api(B, 'GET', `/api/trips/${tripId}/invites`);
    check('편집자가 초대 링크 목록 조회', listByEditor.status === 200);
    const revoked = await api(B, 'DELETE', `/api/invites/${byEditor.body.token}`);
    check('편집자가 초대 링크 중지', revoked.status === 200, revoked.body.error);

    // 편집자가 총무 초대 링크를 만들면 스스로 권한을 올리는 우회로가 된다
    const ownerInvite = await api(B, 'POST', `/api/trips/${tripId}/invites`, { role: 'owner' });
    check('편집자의 총무 초대 링크는 403', ownerInvite.status === 403, ownerInvite.body.error);
    const ownerInviteOk = await api(A, 'POST', `/api/trips/${tripId}/invites`, { role: 'owner' });
    check('총무는 총무 초대 링크 발급 가능', ownerInviteOk.status === 201);
    await api(A, 'DELETE', `/api/invites/${ownerInviteOk.body.token}`);

    // viewer 는 안 된다 — 링크 자체가 자격증명이다
    await api(A, 'PATCH', `/api/trips/${tripId}/members/${c.id}`, { role: 'viewer' });
    const byViewer = await api(C, 'POST', `/api/trips/${tripId}/invites`, { expiresInDays: 1 });
    check('보기 권한은 초대 링크 발급 403', byViewer.status === 403, byViewer.body.error);
    const viewerList = await api(C, 'GET', `/api/trips/${tripId}/invites`);
    check('보기 권한은 초대 링크 목록도 403', viewerList.status === 403);
    await api(A, 'PATCH', `/api/trips/${tripId}/members/${c.id}`, { role: 'editor' });
  }

  console.log('\n── 2-2. 총무 위임');
  {
    const notOwner = await api(B, 'POST', `/api/trips/${tripId}/members/${c.id}/transfer-owner`);
    check('총무가 아니면 위임 403', notOwner.status === 403, notOwner.body.error);

    const toSelf = await api(A, 'POST', `/api/trips/${tripId}/members/${owner.id}/transfer-owner`);
    check('자기 자신에게 위임은 400', toSelf.status === 400, toSelf.body.error);

    const handed = await api(A, 'POST', `/api/trips/${tripId}/members/${b.id}/transfer-owner`);
    check('총무 위임 200', handed.status === 200, handed.body.error);
    const roleOf = (body, uid) => body.members?.find((m) => m.userId === uid)?.role;
    check('받은 사람이 총무가 된다', roleOf(handed.body, b.id) === 'owner',
      String(roleOf(handed.body, b.id)));
    check('넘긴 사람은 편집으로 내려온다', roleOf(handed.body, owner.id) === 'editor',
      String(roleOf(handed.body, owner.id)));
    // 총무가 둘이 되면 누가 책임자인지 알 수 없다
    check('총무는 정확히 한 명', handed.body.members.filter((m) => m.role === 'owner').length === 1);

    const cantFinalize = await api(A, 'POST', `/api/trips/${tripId}/settlement/finalize`);
    check('넘긴 사람은 정산 확정 불가 403', cantFinalize.status === 403, cantFinalize.body.error);

    const alreadyOwner = await api(B, 'POST', `/api/trips/${tripId}/members/${b.id}/transfer-owner`);
    check('이미 총무인 자신에게 위임은 400', alreadyOwner.status === 400, alreadyOwner.body.error);

    // 원래대로 돌려놓는다 — 뒤의 검사들이 A 를 총무로 가정한다
    const back = await api(B, 'POST', `/api/trips/${tripId}/members/${owner.id}/transfer-owner`);
    check('되돌리기 (B → A)', back.status === 200 && roleOf(back.body, owner.id) === 'owner');
    check('되돌린 뒤 B 는 편집', roleOf(back.body, b.id) === 'editor');
  }

  console.log('\n── 3. 일정');
  const item1 = await api(A, 'POST', `/api/trips/${tripId}/items`, {
    title: '간사이공항 도착',
    kind: 'move',
    dayDate: TRIP_START,
    startTime: '14:30',
  });
  check('일정 생성', item1.status === 201 && Boolean(item1.body.id));
  const item2 = await api(B, 'POST', `/api/trips/${tripId}/items`, {
    title: '도톤보리 저녁',
    kind: 'eat',
    dayDate: TRIP_START,
  });
  check('다른 멤버도 일정 추가 가능(editor)', item2.status === 201);
  const moved = await api(A, 'PATCH', `/api/trips/${tripId}/items/${item2.body.id}`, {
    afterSortKey: null,
    beforeSortKey: item1.body.sortKey,
  });
  check('재배열 시 sortKey 가 앞으로 이동', moved.status === 200 && moved.body.sortKey < item1.body.sortKey,
    `${item1.body.sortKey} → ${moved.body.sortKey}`);

  // 서버가 "오늘"을 제대로 계산하는지 **렌더된 화면으로** 본다.
  // NAS 의 Node 18 은 small-icu 라 `Intl` 로케일이 en-US 로 폴백한다 →
  // 한때 `todayInSeoul()` 이 "07/30/2026" 을 내놓아 D-day 배지가 사라지고
  // "오늘 일정"이 항상 비어 있었다. 단위 테스트만으로는 런타임 차이를 못 잡는다.
  const todayKst = new Date(Date.now() + 9 * 60 * 60_000).toISOString().slice(0, 10);
  const todayItem = await api(A, 'POST', `/api/trips/${tripId}/items`, {
    title: '오늘일정확인용',
    kind: 'etc',
    dayDate: todayKst,
  });
  check('오늘 날짜 일정 생성', todayItem.status === 201);
  const homeToday = await page(A, `/t/${tripId}`);
  check(
    '여행 홈의 "오늘 일정"에 오늘 항목이 보인다 (서버 시간대 계산)',
    !homeToday.crashed && homeToday.html.includes('오늘일정확인용'),
  );
  // 여행 시작일이 미래(TRIP_START = 모레)이므로 D-day 배지가 있어야 한다
  check('D-day 배지가 렌더된다', /D-\d+/.test(homeToday.html), (homeToday.html.match(/D-\d+/) ?? [])[0]);
  await api(A, 'DELETE', `/api/trips/${tripId}/items/${todayItem.body.id}`);

  console.log('\n── 4. 지출 (분담액은 서버가 계산한다)');
  const members = trip.body.members.map((m) => m.userId);
  const e1 = await api(A, 'POST', `/api/trips/${tripId}/expenses`, {
    title: '숙소 3박',
    amount: 30_000,
    category: 'stay',
    payerUserId: owner.id,
    participants: members.map((userId) => ({ userId })),
  });
  check('균등 3인 30,000 생성', e1.status === 201, e1.body.explain);

  const e2 = await api(B, 'POST', `/api/trips/${tripId}/expenses`, {
    title: '저녁 식사',
    amount: 10_001,
    category: 'food',
    payerUserId: b.id,
    participants: members.map((userId) => ({ userId })),
  });
  check('나누어 떨어지지 않는 10,001 생성', e2.status === 201, e2.body.explain);

  const e3 = await api(C, 'POST', `/api/trips/${tripId}/expenses`, {
    title: '택시 (2명)',
    amount: 7_000,
    category: 'move',
    payerUserId: c.id,
    participants: [{ userId: owner.id }, { userId: c.id }],
  });
  check('일부만 분담하는 지출 생성', e3.status === 201);

  const bogus = await api(A, 'POST', `/api/trips/${tripId}/expenses`, {
    title: '외부인 포함',
    amount: 1_000,
    payerUserId: owner.id,
    participants: [{ userId: '00000000-0000-4000-8000-000000000000' }],
  });
  check('멤버 아닌 사람 분담은 400 거부', bogus.status === 400, bogus.body.error);

  const negative = await api(A, 'POST', `/api/trips/${tripId}/expenses`, {
    title: '음수',
    amount: -5_000,
    payerUserId: owner.id,
    participants: members.map((userId) => ({ userId })),
  });
  check('음수 금액 400 거부', negative.status === 400);

  // DB 에서 직접 합계 검증 — 트리거가 아니라 저장된 값 자체를 본다
  const [sums] = await sql`
    SELECT
      (SELECT sum(amount_base) FROM expenses WHERE trip_id = ${tripId} AND deleted_at IS NULL)::int total,
      (SELECT sum(share_amount) FROM expense_shares s
         JOIN expenses e ON e.id = s.expense_id
        WHERE e.trip_id = ${tripId} AND e.deleted_at IS NULL)::int shares`;
  check('지출 총액 = 분담액 총액', sums.total === sums.shares, `${sums.total} = ${sums.shares}`);
  check('총액이 47,001원', sums.total === 47_001, String(sums.total));

  console.log('\n── 5. 정산 계산');
  const st = await api(A, 'GET', `/api/trips/${tripId}/settlement`);
  check('정산 조회 200', st.status === 200);
  const netSum = st.body.members.reduce((s, m) => s + m.net, 0);
  check('순잔액 총합 = 0', netSum === 0, String(netSum));
  check('송금 건수 ≤ 멤버수-1', st.body.transfers.length <= 2, `${st.body.transfers.length}건`);
  check(
    '각 멤버 net = paid - owed',
    st.body.members.every((m) => m.net === m.paid - m.owed),
  );
  const transferTotal = st.body.transfers.reduce((s, t) => s + t.amount, 0);
  const creditTotal = st.body.members.filter((m) => m.net > 0).reduce((s, m) => s + m.net, 0);
  check('송금 총액 = 받을 돈 총액', transferTotal === creditTotal,
    `${transferTotal} = ${creditTotal}`);

  console.log('\n── 6. 확정 → 보냈어요 → 확인');
  const notOwner = await api(B, 'POST', `/api/trips/${tripId}/settlement/finalize`);
  check('총무가 아니면 확정 불가 403', notOwner.status === 403, notOwner.body.error);

  const finalized = await api(A, 'POST', `/api/trips/${tripId}/settlement/finalize`);
  check('정산 확정', finalized.status === 200 && finalized.body.snapshot.length > 0,
    `${finalized.body.snapshot.length}건 스냅샷`);

  const dup = await api(A, 'POST', `/api/trips/${tripId}/settlement/finalize`);
  check('중복 확정은 409', dup.status === 409, dup.body.error);

  const cookieOf = new Map([
    [owner.id, A],
    [b.id, B],
    [c.id, C],
  ]);

  console.log('\n── 6-1. 송금받을 계좌 / 토스 이체 링크');
  {
    const first = finalized.body.snapshot[0];
    const payer = cookieOf.get(first.fromUser); // 보내는 사람
    const payee = cookieOf.get(first.toUser); // 받는 사람

    const unregistered = await page(payer, `/t/${tripId}/settle`);
    check('계좌 미등록이면 안내 문구가 뜬다',
      unregistered.html.includes('계좌를 등록하지 않았습니다'));
    check('계좌 미등록이면 토스 링크가 없다', !unregistered.html.includes('supertoss://'));

    const half = await api(payee, 'PATCH', '/api/me/payout', { bankName: '국민', accountNo: null });
    check('은행만 보내면 400 (반쪽 등록 금지)', half.status === 400, half.body.error);

    const tooShort = await api(payee, 'PATCH', '/api/me/payout', {
      bankName: '국민', accountNo: '123',
    });
    check('계좌번호가 짧으면 400', tooShort.status === 400, tooShort.body.error);

    const saved = await api(payee, 'PATCH', '/api/me/payout', {
      bankName: '카카오뱅크', accountNo: '3333-01-1234567',
    });
    check('계좌 등록 200', saved.status === 200, saved.body.error);
    check('하이픈은 저장 시점에 제거된다', saved.body.account?.accountNo === '3333011234567',
      String(saved.body.account?.accountNo));

    const readBack = await api(payee, 'GET', '/api/me/payout');
    check('내 계좌 조회', readBack.body.account?.bankName === '카카오뱅크');
    const notMine = await api(payer, 'GET', '/api/me/payout');
    check('이 API 로는 남의 계좌가 안 나온다', notMine.body.account === null);

    /**
     * 내가 돈을 보낼 상대가 아닌 사람의 계좌는 **HTML 에 실리지 않아야 한다.**
     * 전원의 계좌를 내려보내면 필요 없는 노출이 된다 (settle/page.tsx 의 owedTo).
     */
    const owes = new Set(
      finalized.body.snapshot.filter((s) => s.fromUser === first.fromUser).map((s) => s.toUser),
    );
    const stranger = [owner.id, b.id, c.id].find((id) => id !== first.fromUser && !owes.has(id));
    if (stranger) {
      await api(cookieOf.get(stranger), 'PATCH', '/api/me/payout', {
        bankName: '토스뱅크', accountNo: '1000123456789',
      });
    }

    const withAccount = await page(payer, `/t/${tripId}/settle`);
    check('정산 화면 렌더 200', withAccount.status === 200 && !withAccount.crashed);
    check('토스 딥링크가 렌더된다', withAccount.html.includes('supertoss://send?amount='));
    check('딥링크 금액이 송금액과 같다', withAccount.html.includes(`amount=${first.amount}`),
      `amount=${first.amount}`);
    check('딥링크에 정규화된 계좌번호가 들어간다',
      withAccount.html.includes('accountNo=3333011234567'));
    // 한글 은행명은 반드시 인코딩된다 (원문이 URL 에 그대로 있으면 앱이 파라미터를 못 읽는다)
    check('은행명은 퍼센트 인코딩된다',
      withAccount.html.includes('bank=%') && !withAccount.html.includes('bank=카카오뱅크'));
    if (stranger) {
      check('내가 보낼 상대가 아닌 사람의 계좌는 HTML 에 없다',
        !withAccount.html.includes('1000123456789'));
    }

    // 받는 사람 화면에는 자기 자신에게 보내는 링크가 없다
    const payeeView = await page(payee, `/t/${tripId}/settle`);
    check('받는 사람 화면에는 자기 계좌 딥링크가 없다',
      !payeeView.html.includes('accountNo=3333011234567'));

    const shared = await api(A, 'GET', `/api/trips/${tripId}/summary?kind=settle`);
    check('공유 텍스트에 계좌번호가 없다', !shared.body.text.includes('3333011234567'));

    const removed = await api(payee, 'PATCH', '/api/me/payout', {
      bankName: null, accountNo: null,
    });
    check('계좌 삭제 (둘 다 null)', removed.status === 200 && removed.body.account === null);
    const goneView = await page(payer, `/t/${tripId}/settle`);
    check('삭제하면 딥링크가 사라진다', !goneView.html.includes('accountNo=3333011234567'));
    if (stranger) {
      await api(cookieOf.get(stranger), 'PATCH', '/api/me/payout', {
        bankName: null, accountNo: null,
      });
    }
  }

  for (const [index, s] of finalized.body.snapshot.entries()) {
    /**
     * **첫 건은 받는 사람이 `보냈어요` 를 건너뛰고 바로 확인한다.**
     *
     * 이게 이번 변경의 핵심이다. 보낸 사람이 표시를 잊으면 정산이 며칠씩 멈춰 있었다 —
     * 서버는 원래 `pending` 에서의 확인을 허용했는데 **화면이 혼자 막고 있었다.**
     * 나머지 건은 기존 흐름(보냈어요 → 받았어요)이 여전히 되는지 본다.
     */
    if (index === 0) {
      const direct = await api(cookieOf.get(s.toUser), 'POST', `/api/settlements/${s.id}/confirm`);
      check('받는 사람은 "보냈어요" 없이 바로 확인할 수 있다',
        direct.status === 200, direct.body.error);
      const gone = direct.body.snapshot?.find((x) => x.id === s.id);
      check('  └ 바로 확인해도 completed 로 남는다', gone?.status === 'confirmed',
        String(gone?.status));
      continue;
    }

    /**
     * **받는 사람도 "보냈어요" 를 표시할 수 있다.**
     * 상대가 보냈다고 했지만 통장에서 아직 확인하지 못한 상태를 기록하는 자리다.
     * (전에는 여기서 403 을 기대했다. 규칙이 바뀌었으므로 검사도 바꾼다)
     */
    const byReceiver = await api(cookieOf.get(s.toUser), 'POST', `/api/settlements/${s.id}/sent`);
    check('받는 사람도 "보냈어요" 표시 가능', byReceiver.status === 200, byReceiver.body.error);

    // 당사자가 아니면 여전히 막는다 — 남의 송금을 아무나 건드리면 안 된다
    const outsider = [owner.id, b.id, c.id].find((u) => u !== s.fromUser && u !== s.toUser);
    if (outsider) {
      const byOther = await api(cookieOf.get(outsider), 'POST', `/api/settlements/${s.id}/sent`);
      check('당사자가 아니면 "보냈어요" 403', byOther.status === 403, byOther.body.error);
    }

    const sent = await api(cookieOf.get(s.fromUser), 'POST', `/api/settlements/${s.id}/sent`);
    check('보내는 사람이 "보냈어요"', sent.status === 200);

    const stillOwed = sent.body.members.reduce((acc, m) => acc + Math.abs(m.net), 0);
    check('보냄 표시만으로는 잔액이 지워지지 않음', stillOwed > 0, `잔액 합 ${stillOwed}`);

    const wrongConfirm = await api(cookieOf.get(s.fromUser), 'POST', `/api/settlements/${s.id}/confirm`);
    check('보낸 사람이 "받았어요" 하면 403', wrongConfirm.status === 403);

    const confirmed = await api(cookieOf.get(s.toUser), 'POST', `/api/settlements/${s.id}/confirm`);
    check('받는 사람이 확인', confirmed.status === 200);
  }

  const final = await api(A, 'GET', `/api/trips/${tripId}/settlement`);
  check('전액 확인 후 정산 완료', final.body.settled === true && final.body.transfers.length === 0);
  check('모든 net 이 0', final.body.members.every((m) => m.net === 0));

  console.log('\n── 7. 공유 텍스트 / 폴링 지문');
  const summary = await api(A, 'GET', `/api/trips/${tripId}/summary?kind=all`);
  check('요약 텍스트 생성', summary.status === 200 && summary.body.text.includes('정산 완료'));
  check('요약에 일정이 포함', summary.body.text.includes('도톤보리'));
  const changes = await api(A, 'GET', `/api/trips/${tripId}/changes`);
  check('변경 지문 응답이 작다', JSON.stringify(changes.body).length < 400,
    `${JSON.stringify(changes.body).length} bytes`);

  console.log('\n── 7-1. 빈 PATCH 는 500 이 아니라 400 (No values to set)');
  {
    /**
     * `db.update().set({})` 는 drizzle 이 `Error: No values to set` 으로 던지고 **500** 이 된다.
     * 운영 로그에 이 예외가 반복해서 쌓이고 있었다 (사용자가 "간혹 exception" 으로 보고).
     *
     * 항상 채워지는 필드가 있는 곳(지출·일정의 `updated_by`)은 안전했고,
     * **없는 곳** 네 군데가 취약했다 → 전부 `requireChanges` 로 400 으로 끊는다.
     */
    const emptyTrip = await api(A, 'PATCH', `/api/trips/${tripId}`, {});
    check('여행 빈 PATCH → 400', emptyTrip.status === 400,
      `status=${emptyTrip.status} ${emptyTrip.body.error ?? ''}`);
    check('빈 PATCH 문구가 사용자 문장이다', emptyTrip.body.error === '변경할 내용이 없습니다',
      String(emptyTrip.body.error));

    const emptyMember = await api(A, 'PATCH', `/api/trips/${tripId}/members/${b.id}`, {});
    check('멤버 빈 PATCH → 400', emptyMember.status === 400, `status=${emptyMember.status}`);

    const pack = await api(A, 'POST', `/api/trips/${tripId}/packing`, { name: '빈패치확인용' });
    const emptyPack = await api(A, 'PATCH', `/api/trips/${tripId}/packing/${pack.body.id}`, {});
    check('준비물 빈 PATCH → 400', emptyPack.status === 400, `status=${emptyPack.status}`);
    await api(A, 'DELETE', `/api/trips/${tripId}/packing/${pack.body.id}`);

    const booking = await api(A, 'POST', `/api/trips/${tripId}/bookings`, {
      kind: 'etc', name: '빈패치확인용',
    });
    const emptyBooking = await api(A, 'PATCH', `/api/trips/${tripId}/bookings/${booking.body.id}`, {});
    check('예약 빈 PATCH → 400', emptyBooking.status === 400, `status=${emptyBooking.status}`);
    await api(A, 'DELETE', `/api/trips/${tripId}/bookings/${booking.body.id}`);

    // 정상 PATCH 는 그대로 동작해야 한다 (가드가 멀쩡한 요청을 막지 않는지)
    const realPatch = await api(A, 'PATCH', `/api/trips/${tripId}`, { name: '스모크 테스트 여행' });
    check('내용이 있는 PATCH 는 정상 동작', realPatch.status === 200, realPatch.body.error);
  }

  console.log('\n── 8. 삭제 / 권한');
  const bDeletesA = await api(B, 'DELETE', `/api/trips/${tripId}/expenses/${e1.body.id}`);
  check('남이 입력한 지출은 삭제 불가 403', bDeletesA.status === 403, bDeletesA.body.error);
  const ownerDeletes = await api(A, 'DELETE', `/api/trips/${tripId}/expenses/${e1.body.id}`);
  check('총무는 삭제 가능', ownerDeletes.status === 200);
  const afterDelete = await api(A, 'GET', `/api/trips/${tripId}/expenses`);
  check('삭제된 지출은 목록에서 사라짐', afterDelete.body.expenses.length === 2);
  const leaveWhileOwing = await api(B, 'DELETE', `/api/trips/${tripId}/members/${b.id}`);
  check(
    '정산 잔액이 남으면 나가기 차단',
    leaveWhileOwing.status === 400,
    leaveWhileOwing.body.error,
  );

  console.log('\n── 9. 준비물');
  const pack1 = await api(A, 'POST', `/api/trips/${tripId}/packing`, {
    name: '여권',
  });
  check('개인 준비물 추가', pack1.status === 201 && pack1.body.isShared === false);
  const pack2 = await api(B, 'POST', `/api/trips/${tripId}/packing`, {
    name: '보드게임',
    isShared: true,
  });
  check('공용 준비물 추가', pack2.status === 201 && pack2.body.isShared === true);

  const checked = await api(C, 'PATCH', `/api/trips/${tripId}/packing/${pack2.body.id}`, {
    checked: true,
  });
  check('체크 시 누가 했는지 남는다', checked.body.checkedBy === c.id && checked.body.checkedAt);
  const unchecked = await api(C, 'PATCH', `/api/trips/${tripId}/packing/${pack2.body.id}`, {
    checked: false,
  });
  check('체크 해제 시 기록도 지워진다', unchecked.body.checkedAt === null);

  const assigned = await api(A, 'PATCH', `/api/trips/${tripId}/packing/${pack2.body.id}`, {
    assignee: b.id,
  });
  check('공용 준비물 담당자 지정', assigned.body.assignee === b.id);

  const qtySet = await api(A, 'PATCH', `/api/trips/${tripId}/packing/${pack1.body.id}`, {
    qty: 5,
  });
  check('수량 직접 지정', qtySet.body.qty === 5);
  const qtyDown = await api(A, 'PATCH', `/api/trips/${tripId}/packing/${pack1.body.id}`, {
    qty: 4,
  });
  check('수량 감소', qtyDown.body.qty === 4);
  const qtyZero = await api(A, 'PATCH', `/api/trips/${tripId}/packing/${pack1.body.id}`, {
    qty: 0,
  });
  check('수량 0 은 거부 400', qtyZero.status === 400);
  const qtyOver = await api(A, 'PATCH', `/api/trips/${tripId}/packing/${pack1.body.id}`, {
    qty: 1000,
  });
  check('수량 상한(999) 초과 거부 400', qtyOver.status === 400);
  const [qtyRow] = await sql`
    SELECT qty FROM packing_items WHERE id = ${pack1.body.id}`;
  check('거부된 요청은 값을 바꾸지 않는다', qtyRow.qty === 4, `qty=${qtyRow.qty}`);

  const packDelByOther = await api(C, 'DELETE', `/api/trips/${tripId}/packing/${pack2.body.id}`);
  check('남이 추가한 준비물 삭제 불가 403', packDelByOther.status === 403);
  const packDel = await api(A, 'DELETE', `/api/trips/${tripId}/packing/${pack2.body.id}`);
  check('총무는 삭제 가능', packDel.status === 200);
  const packList = await api(A, 'GET', `/api/trips/${tripId}/packing`);
  check('삭제분 제외 목록', packList.body.items.length === 1);

  console.log('\n── 10. 예약 → 지출 승격');
  const bk = await api(A, 'POST', `/api/trips/${tripId}/bookings`, {
    kind: 'stay',
    name: '도톤보리 호텔 3박',
    confirmNo: 'ABC-123',
    amount: 300_000,
    currency: 'KRW',
    payerUserId: owner.id,
    // 체크인·체크아웃을 넣으면 일정 화면이 그 기간에 숙소를 띄워야 한다 (0012 과 함께 추가)
    checkIn: `${TRIP_START}T06:00:00.000Z`,   // KST 15:00
    checkOut: `${TRIP_END}T02:00:00.000Z`,    // KST 11:00
  });
  check('예약 생성', bk.status === 201 && bk.body.expenseId === null);

  /**
   * 숙소는 **예약 탭에만** 있었다. 일정 화면에서 "이 날 어디서 자는지" 를 보려면 탭을
   * 옮겨야 했고, 여러 밤 숙소는 중간 날짜에 아예 보이지 않았다.
   * 날짜 계산은 `lib/stay-days.ts` (단위 테스트 19개) — 여기서는 **렌더까지** 확인한다.
   */
  {
    const planStay = await page(A, `/t/${tripId}/plan`);
    check(
      '일정 화면 첫 날에 숙소가 뜬다 (체크인 시각 포함)',
      !planStay.crashed && planStay.html.includes('도톤보리 호텔 3박'),
      planStay.html.includes('체크인') ? '체크인 표기 있음' : '체크인 표기 없음',
    );
  }

  const noMoney = await api(A, 'POST', `/api/trips/${tripId}/bookings`, {
    kind: 'ticket',
    name: '금액 미정 티켓',
  });
  const promoteNoMoney = await api(
    A,
    'POST',
    `/api/trips/${tripId}/bookings/${noMoney.body.id}/promote`,
  );
  check('금액 없으면 승격 거부 400', promoteNoMoney.status === 400, promoteNoMoney.body.error);

  const promoted = await api(A, 'POST', `/api/trips/${tripId}/bookings/${bk.body.id}/promote`);
  check('예약 → 지출 승격', promoted.status === 200 && Boolean(promoted.body.expenseId));

  const [promotedRow] = await sql`
    SELECT e.amount_base::int amount, e.category, count(s.*)::int shares, e.memo
      FROM expenses e JOIN expense_shares s ON s.expense_id = e.id
     WHERE e.id = ${promoted.body.expenseId}
     GROUP BY e.id`;
  check(
    '승격된 지출이 멤버 전원 균등 분담',
    promotedRow.amount === 300_000 && promotedRow.shares === 3 && promotedRow.category === 'stay',
    JSON.stringify(promotedRow),
  );
  check('예약번호가 지출 메모로 넘어간다', promotedRow.memo?.includes('ABC-123'));

  const twice = await api(A, 'POST', `/api/trips/${tripId}/bookings/${bk.body.id}/promote`);
  check('두 번 승격은 409', twice.status === 409, twice.body.error);

  const linkOk = await api(A, 'POST', `/api/trips/${tripId}/links`, {
    url: 'https://example.com/맛집',
    title: '가고 싶은 맛집',
  });
  check('링크 추가', linkOk.status === 201);
  const linkBad = await api(A, 'POST', `/api/trips/${tripId}/links`, {
    url: 'javascript:alert(1)',
  });
  check('javascript: 스킴 거부 400', linkBad.status === 400, linkBad.body.error);
  const linkDel = await api(A, 'DELETE', `/api/trips/${tripId}/links/${linkOk.body.id}`);
  check('링크 삭제', linkDel.status === 200);

  console.log('\n── 11. 모임 차수 (차수별 참석자만 분담)');
  const sess = await api(A, 'POST', `/api/trips/${tripId}/drinks`, {
    label: '2일차 회식',
    sessionDate: '2026-10-18',
  });
  check('회식 생성', sess.status === 201);

  const r1 = await api(A, 'POST', `/api/trips/${tripId}/drinks/${sess.body.id}/rounds`, {
    placeName: '고기집',
    drinkKind: '소주',
    amount: 126_000,
    payerUserId: owner.id,
    attendees: [owner.id, b.id, c.id],
  });
  check('1차 생성 + 지출 자동 등록', r1.status === 201 && Boolean(r1.body.expenseId),
    `roundNo=${r1.body.roundNo}`);

  const r2 = await api(B, 'POST', `/api/trips/${tripId}/drinks/${sess.body.id}/rounds`, {
    placeName: '카페',
    amount: 84_000,
    payerUserId: b.id,
    attendees: [owner.id, b.id], // C 는 귀가
  });
  check('2차는 참석자 2명', r2.status === 201 && r2.body.roundNo === 2);

  const [r1shares] = await sql`
    SELECT count(*)::int n, min(share_amount)::int lo, max(share_amount)::int hi
      FROM expense_shares WHERE expense_id = ${r1.body.expenseId}`;
  check('1차는 3명이 42,000씩', r1shares.n === 3 && r1shares.lo === 42_000 && r1shares.hi === 42_000,
    JSON.stringify(r1shares));

  const [r2shares] = await sql`
    SELECT count(*)::int n, min(share_amount)::int lo
      FROM expense_shares WHERE expense_id = ${r2.body.expenseId}`;
  check('2차는 2명이 42,000씩 (귀가한 사람 제외)', r2shares.n === 2 && r2shares.lo === 42_000,
    JSON.stringify(r2shares));

  const noAmount = await api(A, 'POST', `/api/trips/${tripId}/drinks/${sess.body.id}/rounds`, {
    placeName: '노래방',
    attendees: [owner.id],
  });
  check('금액 없는 차수는 지출 없이 기록만', noAmount.status === 201 && noAmount.body.expenseId === null);

  const filled = await api(A, 'PATCH', `/api/trips/${tripId}/drinks/rounds/${noAmount.body.id}`, {
    amount: 60_000,
    payerUserId: owner.id,
  });
  check('나중에 금액을 넣으면 지출이 생긴다', Boolean(filled.body.expenseId));

  const cleared = await api(A, 'PATCH', `/api/trips/${tripId}/drinks/rounds/${noAmount.body.id}`, {
    amount: null,
  });
  check('금액을 비우면 지출이 정리된다', cleared.body.expenseId === null);

  const emptyAttendees = await api(
    A,
    'PATCH',
    `/api/trips/${tripId}/drinks/rounds/${r1.body.id}`,
    { attendees: [] },
  );
  check('참석자 0명은 거부 400', emptyAttendees.status === 400);

  const drinks = await api(A, 'GET', `/api/trips/${tripId}/drinks`);
  check('차수 목록 조회', drinks.body.sessions?.[0]?.rounds?.length === 3);
  const ownerStat = drinks.body.stats.find((s) => s.userId === owner.id);
  check('기록 집계 (drink_stats 뷰)', ownerStat?.roundsAttended === 3,
    `참석 ${ownerStat?.roundsAttended}차 · 결제 ${ownerStat?.payCount}회`);

  const roundDel = await api(A, 'DELETE', `/api/trips/${tripId}/drinks/rounds/${r2.body.id}`);
  check('차수 삭제', roundDel.status === 200);
  const [r2expense] = await sql`
    SELECT deleted_at IS NOT NULL AS gone FROM expenses WHERE id = ${r2.body.expenseId}`;
  check('차수를 지우면 연결된 지출도 정리된다', r2expense.gone === true);

  const sessDel = await api(A, 'DELETE', `/api/trips/${tripId}/drinks/${sess.body.id}`);
  check('회식 삭제', sessDel.status === 200);
  const [leftovers] = await sql`
    SELECT
      (SELECT count(*) FROM drink_rounds r
         JOIN drink_sessions s ON s.id = r.session_id
        WHERE s.trip_id = ${tripId})::int rounds,
      (SELECT count(*) FROM expenses
        WHERE trip_id = ${tripId} AND round_id IS NOT NULL AND deleted_at IS NULL)::int live_expenses`;
  check('회식 삭제 후 차수·지출 모두 정리', leftovers.rounds === 0 && leftovers.live_expenses === 0,
    JSON.stringify(leftovers));

  console.log('\n── 11-2. 지도 (일정 좌표)');
  {
    /**
     * 좌표는 **저장되고 다시 읽혀야** 지도에 찍힌다.
     * DB 에 컬럼만 있고 읽고 쓰는 코드가 없어서 지도가 영원히 비어 있던 상태였다.
     */
    const withCoords = await api(A, 'POST', `/api/trips/${tripId}/items`, {
      title: '오사카성 산책',
      kind: 'see',
      dayDate: '2026-10-18',
      placeName: '오사카성',
      placeUrl: 'https://place.map.kakao.com/12345',
      lat: 34.687_315,
      lng: 135.526_201,
    });
    check('좌표를 가진 일정 생성 201', withCoords.status === 201, withCoords.body.error);
    const mapItemId = withCoords.body.id;

    const listed = await api(A, 'GET', `/api/trips/${tripId}/items`);
    const found = listed.body.items?.find((i) => i.id === mapItemId);
    check('목록이 좌표를 함께 준다',
      found?.lat === 34.687315 && found?.lng === 135.526201,
      `lat=${found?.lat} lng=${found?.lng}`);

    // 좌표 없이 만든 일정은 null 로 남아야 한다 (0,0 으로 채우면 아프리카 앞바다에 찍힌다)
    const noCoords = await api(A, 'POST', `/api/trips/${tripId}/items`, {
      title: '이름만 적은 일정',
      dayDate: '2026-10-18',
      placeName: '어딘가',
    });
    const listed2 = await api(A, 'GET', `/api/trips/${tripId}/items`);
    const plain = listed2.body.items?.find((i) => i.id === noCoords.body.id);
    check('좌표를 안 주면 null 로 남는다 (0 이 아니다)',
      plain?.lat === null && plain?.lng === null,
      `lat=${plain?.lat} lng=${plain?.lng}`);

    // 좌표만 나중에 붙일 수 있어야 한다 (지도의 "장소 지정" 이 이 경로를 쓴다)
    const attached = await api(A, 'PATCH', `/api/trips/${tripId}/items/${noCoords.body.id}`, {
      placeName: '구로몬 시장',
      lat: 34.665_4,
      lng: 135.506_2,
    });
    check('나중에 좌표만 붙일 수 있다',
      attached.status === 200 && attached.body.lat === 34.6654,
      `lat=${attached.body.lat}`);

    // 오류 문구는 사용자에게 그대로 보여줄 수 있는 한국어 문장이어야 한다
    const badLat = await api(A, 'PATCH', `/api/trips/${tripId}/items/${mapItemId}`, { lat: 91 });
    check('범위를 벗어난 위도는 400', badLat.status === 400, badLat.body.error);
    check('위도 오류 문구가 한국어다', badLat.body.error === '위도가 올바르지 않습니다',
      String(badLat.body.error));
    const badLng = await api(A, 'PATCH', `/api/trips/${tripId}/items/${mapItemId}`, { lng: -181 });
    check('범위를 벗어난 경도는 400', badLng.status === 400, badLng.body.error);
    check('경도 오류 문구가 한국어다', badLng.body.error === '경도가 올바르지 않습니다',
      String(badLng.body.error));
    // 해외 좌표를 막으면 오사카 일정이 저장되지 않는다
    const overseas = await api(A, 'PATCH', `/api/trips/${tripId}/items/${mapItemId}`, {
      lat: 48.858_3, lng: 2.294_5,
    });
    check('해외 좌표도 저장된다 (국내로 좁히지 않는다)', overseas.status === 200,
      overseas.body.error);
    await api(A, 'PATCH', `/api/trips/${tripId}/items/${mapItemId}`, {
      lat: 34.687_315, lng: 135.526_201,
    });

    const mapPage = await page(A, `/t/${tripId}/map`);
    check('지도 화면 렌더 200', mapPage.status === 200 && !mapPage.crashed,
      mapPage.status !== 200 ? `status=${mapPage.status}` : '');
    check('지도 탭이 하단 바에 있다', mapPage.html.includes('>지도<'));
    const mapText = mapPage.html.replace(/<!--.*?-->/g, '');
    /**
     * 헤더 문구는 날짜 선택 여부로 갈린다: `4곳 · 전체 9곳` 또는 `1곳`.
     * (전에는 `N곳 표시 중` 이었다 — 문구를 바꿀 때 이 검사를 안 고쳐서 실패했다.
     *  화면 문구에 정확히 의존하는 검사는 이렇게 깨지니 숫자+단위만 본다)
     */
    check('표시 중인 장소 수가 보인다', /\d+곳/.test(mapText), mapText.match(/\d+곳[^<]*/)?.[0] ?? '');
    check('좌표 없는 일정은 따로 안내한다',
      mapText.includes('지도에 표시할 수 없는 일정'));
    check('장소 검색으로 일정 추가하는 자리가 있다',
      mapPage.html.includes('장소 검색해서 일정 추가'));

    // 보기 권한은 지도를 볼 수 있지만 고칠 수 없다
    await api(A, 'PATCH', `/api/trips/${tripId}/members/${c.id}`, { role: 'viewer' });
    const viewerMap = await page(C, `/t/${tripId}/map`);
    check('보기 권한도 지도 렌더 200', viewerMap.status === 200 && !viewerMap.crashed);
    check('보기 권한에게 추가 폼은 없다',
      !viewerMap.html.includes('장소 검색해서 일정 추가'));
    await api(A, 'PATCH', `/api/trips/${tripId}/members/${c.id}`, { role: 'editor' });

    await api(A, 'DELETE', `/api/trips/${tripId}/items/${mapItemId}`);
    await api(A, 'DELETE', `/api/trips/${tripId}/items/${noCoords.body.id}`);
  }

  console.log('\n── 11-3. 이동수단 / 구간 예상 시간');
  {
    const trip0 = await api(A, 'GET', `/api/trips/${tripId}`);
    check('기본 이동수단은 대중교통', trip0.body.transportMode === 'transit',
      String(trip0.body.transportMode));

    /**
     * 이동수단은 **기획 보조값**이라 편집자도 바꿀 수 있어야 한다
     * (기준 통화처럼 저장된 금액의 의미를 바꾸는 값이 아니다).
     */
    const byEditor = await api(B, 'PATCH', `/api/trips/${tripId}/transport`, {
      transportMode: 'car',
    });
    check('편집자도 이동수단을 바꿀 수 있다', byEditor.status === 200, byEditor.body.error);
    check('바꾼 값이 여행에 저장된다', byEditor.body.transportMode === 'car',
      String(byEditor.body.transportMode));

    const bad = await api(A, 'PATCH', `/api/trips/${tripId}/transport`, {
      transportMode: 'teleport',
    });
    check('없는 이동수단은 400', bad.status === 400, bad.body.error);
    check('이동수단 오류 문구가 한국어다', /이동수단은/.test(bad.body.error ?? ''),
      String(bad.body.error));

    await api(A, 'PATCH', `/api/trips/${tripId}/members/${c.id}`, { role: 'viewer' });
    const byViewer = await api(C, 'PATCH', `/api/trips/${tripId}/transport`, {
      transportMode: 'walk',
    });
    check('보기 권한은 이동수단을 바꿀 수 없다 403', byViewer.status === 403, byViewer.body.error);
    await api(A, 'PATCH', `/api/trips/${tripId}/members/${c.id}`, { role: 'editor' });

    /* ── 구간 계산 ── 경복궁 → 남산서울타워 → 부산역 */
    const points = [
      { lat: 37.5796, lng: 126.977 },
      { lat: 37.5512, lng: 126.9883 },
      { lat: 35.1151, lng: 129.0413 },
    ];
    const walk = await api(A, 'POST', `/api/trips/${tripId}/legs`, { mode: 'walk', points });
    check('구간 수 = 지점 수 - 1', walk.status === 200 && walk.body.legs?.length === 2,
      `${walk.body.legs?.length}개`);
    check('도보는 추정이고 범위를 함께 준다',
      walk.body.legs?.[0]?.source === 'estimate' && walk.body.legs[0].range?.lowSeconds > 0,
      String(walk.body.legs?.[0]?.source));
    check('추정 범위가 중앙값을 감싼다',
      walk.body.legs[0].range.lowSeconds < walk.body.legs[0].seconds &&
        walk.body.legs[0].range.highSeconds > walk.body.legs[0].seconds);

    const bike = await api(A, 'POST', `/api/trips/${tripId}/legs`, { mode: 'bike', points });
    check('자전거가 도보보다 빠르다',
      bike.body.legs[0].seconds < walk.body.legs[0].seconds,
      `${bike.body.legs[0].seconds} < ${walk.body.legs[0].seconds}`);

    /**
     * 자동차는 카카오모빌리티 실제 경로를 시도한다. 키가 없거나 쿼터가 막히면
     * 추정으로 물러나야 한다 — 어느 쪽이든 값은 나와야 하고, 출처가 표시돼야 한다.
     */
    const car = await api(A, 'POST', `/api/trips/${tripId}/legs`, { mode: 'car', points });
    const first = car.body.legs?.[0];
    check('자동차 구간에 출처가 붙는다',
      first?.source === 'kakao' || first?.source === 'estimate', String(first?.source));
    check('실제 경로면 범위가 없다 (단일값이다)',
      first?.source !== 'kakao' || first.range === undefined,
      `source=${first?.source} range=${JSON.stringify(first?.range)}`);
    check('경복궁→남산 자동차 시간이 상식 범위 (5~90분)',
      first?.seconds > 300 && first?.seconds < 5400,
      `${Math.round((first?.seconds ?? 0) / 60)}분 · ${first?.source}`);
    check('서울→부산 구간이 서울 안 구간보다 오래 걸린다',
      car.body.legs[1].seconds > car.body.legs[0].seconds);

    // 지점이 하나면 구간이 없다 (빈 배열이어야 하고 오류가 아니다)
    const single = await api(A, 'POST', `/api/trips/${tripId}/legs`, {
      mode: 'car', points: [points[0]],
    });
    check('지점 1개면 구간 0개', single.status === 200 && single.body.legs?.length === 0);

    const tooMany = await api(A, 'POST', `/api/trips/${tripId}/legs`, {
      mode: 'walk',
      points: Array.from({ length: 31 }, () => points[0]),
    });
    check('지점 상한을 넘으면 400', tooMany.status === 400, tooMany.body.error);
    const badPoint = await api(A, 'POST', `/api/trips/${tripId}/legs`, {
      mode: 'walk', points: [{ lat: 91, lng: 0 }, points[0]],
    });
    check('범위를 벗어난 좌표는 400', badPoint.status === 400);

    // 우리 키로 나가는 외부 호출이다 — 비로그인은 막혀야 한다
    const anonLegs = await api('', 'POST', `/api/trips/${tripId}/legs`, { mode: 'walk', points });
    check('비로그인은 구간 계산 401', anonLegs.status === 401, `status=${anonLegs.status}`);

    await api(A, 'PATCH', `/api/trips/${tripId}/transport`, { transportMode: 'transit' });
  }

  console.log('\n── 11-1. 독립 모임 (여행과 별개로 생성)');
  {
    const madeDrink = await api(A, 'POST', '/api/trips', {
      kind: 'drink',
      name: '스모크 회식',
      startDate: TRIP_START,
      coverEmoji: '🍻',
      displayName: '스모크A',
    });
    check('모임 생성 201', madeDrink.status === 201 && Boolean(madeDrink.body.id),
      madeDrink.body.error);
    drinkTripId = madeDrink.body.id;

    const [row] = await sql`SELECT kind, end_date, destination FROM trips WHERE id = ${drinkTripId}`;
    check('kind = drink 로 저장된다', row?.kind === 'drink', String(row?.kind));
    // 모임는 하루다 — 종료일을 채우면 목록에 "10.17 ~ 10.17" 로 찍힌다
    check('종료일·목적지는 비어 있다', row?.end_date === null && row?.destination === null,
      `end=${row?.end_date} dest=${row?.destination}`);

    // 만들자마자 차수를 적을 수 있어야 한다 (같은 것을 두 번 만들게 하지 않는다)
    const sessions = await api(A, 'GET', `/api/trips/${drinkTripId}/drinks`);
    check('1차 회식이 자동으로 만들어진다',
      sessions.status === 200 && sessions.body.sessions?.length === 1,
      `${sessions.body.sessions?.length}건`);
    check('자동 생성된 회식 이름이 모임 이름과 같다',
      sessions.body.sessions?.[0]?.label === '스모크 회식',
      String(sessions.body.sessions?.[0]?.label));

    const list = await api(A, 'GET', '/api/trips');
    const mine = list.body.trips?.find((t) => t.id === drinkTripId);
    check('목록이 kind 를 함께 준다 (여행/모임 분리용)', mine?.kind === 'drink',
      String(mine?.kind));
    const normalTrip = list.body.trips?.find((t) => t.id === tripId);
    check('기존 여행은 kind = trip 으로 남는다', normalTrip?.kind === 'trip',
      String(normalTrip?.kind));

    /**
     * kind 는 만들 때만 정한다 — 나중에 바뀌면 탭 구성이 통째로 달라져 길을 잃는다.
     *
     * **상태 코드도 확인한다.** 전에는 DB 값만 봤는데, 그 사이 서버는 500 을 내고 있었다
     * (`updateTripSchema` 가 `kind` 를 걷어내 `{}` 가 되고 → `db.set({})` → `No values to set`).
     * 값만 보는 검사는 이런 실패를 통과시킨다.
     */
    const kindPatch = await api(A, 'PATCH', `/api/trips/${drinkTripId}`, { kind: 'trip' });
    const [after] = await sql`SELECT kind FROM trips WHERE id = ${drinkTripId}`;
    check('PATCH 로 kind 를 바꿀 수 없다', after?.kind === 'drink', String(after?.kind));
    check('kind 만 보낸 PATCH 는 500 이 아니라 400', kindPatch.status === 400,
      `status=${kindPatch.status} ${kindPatch.body.error ?? ''}`);

    // 모임 홈은 차수 화면이다 (여행 홈에는 날씨·일정이 있어 쓸 데가 없다)
    const home = await page(A, `/t/${drinkTripId}`);
    check('모임 홈은 차수 화면으로 보낸다',
      home.status === 200 && !home.crashed && home.html.includes('차수별'),
      home.status !== 200 ? `status=${home.status}` : '');
    check('모임 화면에 일정 탭이 없다', !home.html.includes('>일정<'));
    check('모임 화면에 차수 탭이 있다', home.html.includes('>차수<'));
    check('모임에도 지출·정산 탭은 있다',
      home.html.includes('>지출<') && home.html.includes('>정산<'));

    // 정산 엔진은 여행과 같은 것을 쓴다 — 모임만 다른 규칙으로 계산되면 그게 분쟁거리다
    const drinkExpense = await api(A, 'POST', `/api/trips/${drinkTripId}/expenses`, {
      title: '1차 고기집',
      amount: 90_000,
      category: 'drink',
      payerUserId: owner.id,
      participants: [{ userId: owner.id }],
    });
    check('모임 지출 등록', drinkExpense.status === 201, drinkExpense.body.error);
    const drinkSettle = await api(A, 'GET', `/api/trips/${drinkTripId}/settlement`);
    check('모임도 같은 정산 엔진을 통과한다',
      drinkSettle.status === 200 && drinkSettle.body.total === 90_000,
      `총 ${drinkSettle.body.total}`);
    check('혼자면 순잔액 0', drinkSettle.body.members?.[0]?.net === 0);

    const homeList = await page(A, '/');
    /**
     * 생성 입구는 **버튼 하나**다. 전에는 "새 여행 만들기"·"새 모임 만들기" 가 각 목록
     * 끝에 하나씩 있었고, 그러면 모임을 만들려면 여행 목록을 지나 아래까지 내려가야
     * 한다는 걸 알아야 했다. 이제 `+ 만들기` 를 누르고 종류를 고른다.
     *
     * 종류 선택 화면은 클라이언트에서 열리므로 여기서는 검사하지 않는다 —
     * 이 스모크는 서버가 보낸 HTML 만 본다. 대신 **옛 버튼이 남아 있지 않은지**를
     * 함께 본다(둘 다 있으면 바꾸다 만 상태다).
     */
    check(
      '홈에 생성 버튼이 하나로 모여 있다',
      homeList.html.includes('+ 만들기') &&
        !homeList.html.includes('새 여행 만들기') &&
        !homeList.html.includes('새 모임 만들기'),
    );
    /**
     * React 는 인접한 텍스트 노드 사이에 `<!-- -->` 를 넣는다.
     * `모임 {n}건` 은 HTML 에 `모임 <!-- -->1<!-- -->건` 으로 나오므로
     * 값이 섞인 문구를 검사할 때는 **주석을 먼저 지운다.**
     */
    const homeText = homeList.html.replace(/<!--.*?-->/g, '');
    check('홈 목록에 모임 섹션이 뜬다', homeText.includes('모임 1건'));
  }

  console.log('\n── 11-4. 쓸 탭 고르기 (enabled_tabs, 0012)');
  {
    /**
     * 안 쓰는 탭이 남아 있으면 눌러보고 **빈 화면을 만나게 된다.** 그래서 총무가 끌 수 있다.
     * 끌 수 있는 것은 계획 기능(일정·지도·준비물·예약)뿐이고 **지출·정산은 끌 수 없다** —
     * 끌 수 있게 하면 "정산 앱인데 정산이 없는 여행" 이 만들어진다.
     */
    const before = await page(A, `/t/${tripId}`);
    check('기본은 전부 켜짐 — 준비물 바로가기가 보인다', before.html.includes('준비물'));

    const off = await api(A, 'PATCH', `/api/trips/${tripId}`, {
      enabledTabs: ['plan', 'map'],
    });
    check('탭 설정 저장 200', off.status === 200, off.body.error);

    const after = await page(A, `/t/${tripId}`);
    check('끈 탭은 홈 더보기에서 사라진다', !after.html.includes('>준비물<'));
    check('켠 탭은 그대로 보인다 (일정 섹션)', after.html.includes('전체 일정'));
    /** 입력한 내용이 지워지지 않는다 — 탭만 숨기는 것이다 */
    const packStill = await api(A, 'GET', `/api/trips/${tripId}/packing`);
    check('끈 탭의 데이터는 지워지지 않는다', packStill.status === 200, `${packStill.body.length ?? '?'}건`);

    const bad1 = await api(A, 'PATCH', `/api/trips/${tripId}`, { enabledTabs: ['plans'] });
    check('모르는 탭 키는 400', bad1.status === 400, `status=${bad1.status}`);
    const bad2 = await api(A, 'PATCH', `/api/trips/${tripId}`, { enabledTabs: ['settle'] });
    check('끌 수 없는 탭(settle)은 400', bad2.status === 400, `status=${bad2.status}`);

    // 되돌리기: null = 전부 켜짐
    const back = await api(A, 'PATCH', `/api/trips/${tripId}`, { enabledTabs: null });
    check('null 로 전부 켜짐 복귀 200', back.status === 200, back.body.error);
    const restored = await page(A, `/t/${tripId}`);
    check('되돌리면 준비물이 다시 보인다', restored.html.includes('준비물'));
  }

  console.log('\n── 11-5. 모임통장 · 회비 모으기 (0016)');
  {
    /**
     * **지출 정산과 다른 장부다.** 금액을 총무가 정하고, 받는 쪽이 사람이 아닐 수도
     * 있다(모임통장). 그래서 `settlements`·`contributions` 를 건드리지 않았고,
     * 여기서도 **정산 금액이 회비 때문에 움직이지 않는지**를 함께 본다.
     *
     * 이 섹션이 지키는 두 가지가 가장 중요하다:
     *  1. **"보냈어요" 를 납부로 세지 않는다** — 토스는 이체 결과를 알려주지 않으므로
     *     그걸 모인 돈으로 더하면 우리가 만들어낸 거짓 기록이 된다.
     *  2. **본인은 자기 입금을 확인할 수 없다** — 허용하면 확인이 자기 신고가 되고
     *     총무 장부가 아무것도 보증하지 못한다.
     */
    const duesUrl = `/api/trips/${tripId}/dues`;
    const potUrl = `/api/trips/${tripId}/pot`;
    const memberUrl = (did, uid) => `${duesUrl}/${did}/members/${uid}`;
    const findDues = (body, id) => body.dues?.find((d) => d.id === id);

    /* ── 모임통장 ── */
    const noPot = await api(A, 'GET', potUrl);
    check('등록 전 모임통장은 null', noPot.status === 200 && noPot.body.pot === null,
      JSON.stringify(noPot.body));

    /**
     * 모임통장을 고르면서 등록은 안 된 상태 — 조용히 통과시키면 계좌 없는 회비가
     * 만들어지고, 참여자는 보낼 곳이 없는 요청을 받는다.
     */
    const potless = await api(A, 'POST', duesUrl, {
      title: '통장 없이 걷기',
      amount: 10_000,
      targetUserIds: [owner.id],
      account: { source: 'pot' },
    });
    check('모임통장 미등록인데 source=pot 이면 400', potless.status === 400, potless.body.error);

    const potByEditor = await api(B, 'PUT', potUrl, {
      bankName: '카카오뱅크', accountNo: '3333-02-7654321', holderName: '스모크모임',
    });
    check('비총무의 모임통장 등록은 403', potByEditor.status === 403, potByEditor.body.error);

    const potSaved = await api(A, 'PUT', potUrl, {
      label: '', bankName: '카카오뱅크', accountNo: '3333-02-7654321', holderName: '스모크모임',
    });
    check('모임통장 등록 200', potSaved.status === 200, potSaved.body.error);
    check('하이픈은 저장 시점에 제거된다', potSaved.body.pot?.accountNo === '3333027654321',
      String(potSaved.body.pot?.accountNo));
    check('통장 이름을 비우면 "모임통장" 으로 채운다', potSaved.body.pot?.label === '모임통장',
      String(potSaved.body.pot?.label));
    /**
     * **주인은 필수다** (0019). 안 보내면 등록하는 사람이 주인이 된다 — 공동 계좌에
     * 책임자가 없는 상태를 만들지 않는 것이 요청 항목이었다.
     */
    check('★ 주인을 안 보내면 등록한 사람(총무)이 주인이 된다',
      potSaved.body.pot?.ownerUserId === owner.id,
      String(potSaved.body.pot?.ownerUserId));
    check('★ 등록과 동시에 장부상 계정이 생긴다 (주인과 다른 행)',
      typeof potSaved.body.pot?.ledgerUserId === 'string' &&
        potSaved.body.pot.ledgerUserId !== owner.id,
      String(potSaved.body.pot?.ledgerUserId));
    /** 주인은 이 여행의 사람 멤버여야 한다 — 아니면 알림도 송금도 아무도 하지 않는다 */
    const potBadOwner = await api(A, 'PUT', potUrl, {
      bankName: '카카오뱅크', accountNo: '3333027654321', holderName: '스모크모임',
      ownerUserId: NO_UUID,
    });
    check('멤버가 아닌 사람을 통장 주인으로 지정하면 400',
      potBadOwner.status === 400, `${potBadOwner.status} ${potBadOwner.body.error}`);
    /** 통장 계정 자신을 주인으로 지정할 수도 없다 — 0018 의 모델로 되돌아간 것이다 */
    const potSelfOwner = await api(A, 'PUT', potUrl, {
      bankName: '카카오뱅크', accountNo: '3333027654321', holderName: '스모크모임',
      ownerUserId: potSaved.body.pot?.ledgerUserId,
    });
    check('통장 계정 자신을 주인으로 지정하면 400',
      potSelfOwner.status === 400, `${potSelfOwner.status} ${potSelfOwner.body.error}`);
    /** 거부 이유를 **정확히** 말한다 — 그 행은 멤버이고, 사람이 아니라서 안 되는 것이다 */
    check('  └ "멤버가 아니다" 가 아니라 "통장이라서" 라고 말한다',
      /모임통장 자신은/.test(potSelfOwner.body.error ?? ''), potSelfOwner.body.error);

    /**
     * **모임통장 계좌번호는 멤버 전원이 본다.** 개인 계좌(`/api/me/payout`)와 다른
     * 판단인데, 모임통장은 그 모임의 공동 계좌라서 회비를 내려면 알아야 한다 —
     * 총무가 매번 알려주는 것을 대신하는 게 이 기능이다.
     */
    const potRead = await api(B, 'GET', potUrl);
    check('모임통장은 멤버 전원이 계좌번호까지 본다 (공동 계좌)',
      potRead.status === 200 && potRead.body.pot?.accountNo === '3333027654321',
      String(potRead.body.pot?.accountNo));
    // 멤버가 아닌 사람에게는 여행의 존재부터 알려주지 않는다 (B 는 모임의 멤버가 아니다)
    if (drinkTripId) {
      const potNotMine = await api(B, 'GET', `/api/trips/${drinkTripId}/pot`);
      check('멤버 아닌 여행의 모임통장은 404 (403 아님)', potNotMine.status === 404,
        `status=${potNotMine.status}`);
    }

    /* ── 생성 ── */
    // C 는 일부러 대상에서 뺀다 — 아래 "계좌 가리기" 검사가 그 사람으로 본다
    const d1 = await api(A, 'POST', duesUrl, {
      title: '숙소비 회비',
      amount: 30_000,
      dueDate: kstDay(3),
      memo: '여행 전까지',
      targetUserIds: [owner.id, b.id],
      account: { source: 'pot' },
    });
    check('모임통장으로 회비 생성 201', d1.status === 201, d1.body.error);
    check('수령 계좌가 모임통장 스냅샷으로 들어간다',
      d1.body.account?.source === 'pot' && d1.body.account?.accountNo === '3333027654321',
      JSON.stringify(d1.body.account));
    check('목표 금액 = 1인 금액 × 대상자 수', d1.body.progress?.target === 60_000,
      `target=${d1.body.progress?.target}`);
    check('만든 직후 모인 돈은 0', d1.body.progress?.collected === 0 && d1.body.progress?.paidCount === 0,
      JSON.stringify(d1.body.progress));
    const d1Id = d1.body.id;

    const byEditor = await api(B, 'POST', duesUrl, {
      title: '편집자가 만든 회비', amount: 1_000,
      targetUserIds: [b.id], account: { source: 'pot' },
    });
    check('비총무의 회비 생성은 403', byEditor.status === 403, byEditor.body.error);

    const notMemberTarget = await api(A, 'POST', duesUrl, {
      title: '남을 대상자로', amount: 1_000,
      targetUserIds: [NO_UUID], account: { source: 'pot' },
    });
    check('이 여행의 멤버가 아닌 대상자는 400', notMemberTarget.status === 400,
      notMemberTarget.body.error);

    /* ── 계좌 가리기 ── */
    /**
     * 대상이 아닌 멤버에게 계좌번호를 실어 보낼 이유가 없다 — 보낼 돈이 없는 사람이다.
     * 은행명·예금주는 남긴다: 그것만으로는 송금할 수 없고, 목록에서 "어디로 걷는
     * 회비인지" 는 알아야 한다.
     */
    const asC = await api(C, 'GET', duesUrl);
    check('대상자가 아니면 계좌번호가 비어 있다',
      asC.status === 200 && findDues(asC.body, d1Id)?.account.accountNo === null,
      String(findDues(asC.body, d1Id)?.account.accountNo));
    check('  └ 은행명·예금주는 보인다', findDues(asC.body, d1Id)?.account.bankName === '카카오뱅크');
    check('  └ 대상이 아니면 mine 은 null', findDues(asC.body, d1Id)?.mine === null);
    const asB = await api(B, 'GET', duesUrl);
    check('대상자에게는 계좌번호가 내려온다',
      findDues(asB.body, d1Id)?.account.accountNo === '3333027654321',
      String(findDues(asB.body, d1Id)?.account.accountNo));
    check('  └ 내 몫이 mine 으로 따로 온다', findDues(asB.body, d1Id)?.mine?.amount === 30_000,
      JSON.stringify(findDues(asB.body, d1Id)?.mine));

    /* ── 납부 상태 ── */
    const sent = await api(B, 'PATCH', memberUrl(d1Id, b.id), { status: 'sent' });
    check('본인이 "보냈어요" 표시 200', sent.status === 200, sent.body.error);
    /**
     * **이 검사가 "자동 입금 확인을 하지 않는다" 는 보증이다.** 토스는 이체 결과를
     * 알려주지 않으므로 "보냈어요" 는 확인 대기(pending)일 뿐이고 모인 돈이 아니다.
     */
    check('★ "보냈어요" 는 모인 돈에 더하지 않는다 (자동 입금 확인 없음)',
      sent.body.progress?.collected === 0 && sent.body.progress?.pending === 30_000,
      `collected=${sent.body.progress?.collected} pending=${sent.body.progress?.pending}`);
    check('  └ 확인 대기 인원으로 잡힌다',
      sent.body.progress?.sentCount === 1 && sent.body.progress?.paidCount === 0);

    const selfPaid = await api(B, 'PATCH', memberUrl(d1Id, b.id), { status: 'paid' });
    check('★ 본인은 자기 입금을 확인할 수 없다 403', selfPaid.status === 403, selfPaid.body.error);

    const otherPerson = await api(B, 'PATCH', memberUrl(d1Id, owner.id), { status: 'sent' });
    check('남의 납부 상태는 바꿀 수 없다 403', otherPerson.status === 403, otherPerson.body.error);

    const notTarget = await api(A, 'PATCH', memberUrl(d1Id, c.id), { status: 'paid' });
    check('대상자가 아닌 사람을 지정하면 404', notTarget.status === 404, notTarget.body.error);

    const confirmed = await api(A, 'PATCH', memberUrl(d1Id, b.id), {
      status: 'paid', note: '현금으로 받음',
    });
    check('총무의 입금 확인 200', confirmed.status === 200, confirmed.body.error);
    check('  └ 모인 돈·납부 인원이 늘고 확인 대기가 빈다',
      confirmed.body.progress?.collected === 30_000 && confirmed.body.progress?.paidCount === 1
        && confirmed.body.progress?.pending === 0,
      JSON.stringify(confirmed.body.progress));
    check('  └ 미납 잔액은 목표 − 모임', confirmed.body.progress?.outstanding === 30_000,
      `outstanding=${confirmed.body.progress?.outstanding}`);

    const [paidRow] = await sql`
      SELECT status, confirmed_by, note,
             sent_at IS NOT NULL AS sent, paid_at IS NOT NULL AS paid
        FROM dues_members WHERE dues_id = ${d1Id} AND user_id = ${b.id}`;
    check('  └ 누가 확인했는지 남는다 ("내가 안 눌렀는데" 를 가릴 수 있어야 한다)',
      paidRow?.confirmed_by === owner.id && paidRow.paid === true && paidRow.sent === true,
      `confirmed_by=${paidRow?.confirmed_by} note=${paidRow?.note}`);

    const reverted = await api(A, 'PATCH', memberUrl(d1Id, b.id), { status: 'unpaid' });
    check('총무가 미납으로 되돌리면 모인 돈도 원복',
      reverted.status === 200 && reverted.body.progress?.collected === 0,
      `collected=${reverted.body.progress?.collected}`);
    // 상태와 시각은 한 몸이다 — 한쪽만 바뀌면 DB CHECK 에 걸려 500 이 된다
    const [cleanRow] = await sql`
      SELECT sent_at, paid_at, confirmed_by FROM dues_members
       WHERE dues_id = ${d1Id} AND user_id = ${b.id}`;
    check('  └ 되돌리면 보낸·확인 시각을 함께 비운다',
      cleanRow?.sent_at === null && cleanRow.paid_at === null && cleanRow.confirmed_by === null,
      JSON.stringify(cleanRow));

    /**
     * **회비는 지출 정산을 움직이지 않는다.** 운영자 결정대로 모임통장을 정산 엔진에
     * 넣지 않았다 — 넣으면 `minimalTransfers` 가 차액을 최대 채권자에게 몰아넣어
     * 조용히 금액이 왜곡된다. 그래서 "회비를 걷어도 정산 금액은 그대로" 를 못 박는다.
     */
    const settleWithDues = await api(A, 'GET', `/api/trips/${tripId}/settlement`);
    check('회비가 있어도 정산 순잔액 총합은 0 (두 장부는 섞이지 않는다)',
      settleWithDues.status === 200
        && settleWithDues.body.members.reduce((s, m) => s + m.net, 0) === 0,
      settleWithDues.body.error);


    /* ── 회비 → 정산 반영 (0017) ── */
    /**
     * **두 장부를 섞는 것이 아니라, 다리를 사람이 놓게 해 준 것이다.**
     *
     * 위 검사("회비를 걷어도 정산 금액은 그대로")는 지금도 참이다. 달라진 것은
     * 총무가 버튼을 누르면 **평범한 `contributions` 행**이 대신 적힌다는 것뿐이고,
     * 엔진은 그것이 회비에서 왔는지 모른 채 늘 하던 계산을 한다.
     *
     * 여기서 보는 것은 세 가지다:
     *   1. 확인된 납부만 반영되는가 (`sent` 는 반영하지 않는다)
     *   2. **두 번 눌러도 두 번 반영되지 않는가** — 이 기능의 가장 위험한 사고다
     *   3. 반영하면 실제로 정산 잔액이 움직이는가
     */
    const applyUrl = (did) => `/api/trips/${tripId}/dues/${did}/apply`;

    const dApply = await api(A, 'POST', duesUrl, {
      title: '반영 검사 회비', amount: 20_000,
      targetUserIds: [b.id, c.id], account: { source: 'pot' },
    });
    check('반영 검사용 회비 생성 201', dApply.status === 201, dApply.body.error);
    const dApplyId = dApply.body.id;

    // b 는 입금 확인까지, c 는 "보냈어요" 까지만 — 둘을 가르는 것이 핵심이다
    await api(B, 'PATCH', memberUrl(dApplyId, b.id), { status: 'sent' });
    await api(A, 'PATCH', memberUrl(dApplyId, b.id), { status: 'paid' });
    await api(C, 'PATCH', memberUrl(dApplyId, c.id), { status: 'sent' });

    const notOwner = await api(B, 'POST', applyUrl(dApplyId), {});
    check('비총무의 정산 반영은 403', notOwner.status === 403, notOwner.body.error);

    const netBefore = await api(A, 'GET', `/api/trips/${tripId}/settlement`);
    const netIn = (r, id) => r.body.members.find((m) => m.userId === id)?.net ?? 0;
    /** 모임통장으로 걷은 회비라서 받는 쪽은 **통장 자신**이다 (0019) */
    const potLedgerId = netBefore.body.potUserId;
    check('정산 요약이 통장의 장부상 계정을 알려준다',
      typeof potLedgerId === 'string', String(potLedgerId));

    /**
     * **받는 사람을 보내지 않는다** (0019). 모임통장으로 걷은 회비는 받는 쪽이
     * 통장 자신이라 서버가 정한다 — 전에는 사람을 골라야 했고, 그 선택이 공금을
     * 한 사람의 개인 잔액에 넣던 입구였다.
     */
    const applied = await api(A, 'POST', applyUrl(dApplyId), {});
    check('★ 정산 반영 200 · 확인된 납부 1건만 들어간다 ("보냈어요" 는 제외)',
      applied.status === 200 && applied.body.added === 1 && applied.body.amount === 20_000,
      JSON.stringify(applied.body));
    check('★ 받는 쪽은 통장이다 (사람을 고르지 않는다)',
      applied.body.toUser === potLedgerId,
      `toUser=${applied.body.toUser} ledger=${potLedgerId}`);

    /**
     * **같은 버튼을 두 번 눌러도 두 번 반영되지 않는다.** 서버 코드가 아니라 DB 의
     * 부분 유니크 인덱스가 막는다 (`0017`). 코드로 막으면 동시 요청 두 개가
     * 조회를 둘 다 통과한다.
     */
    const again = await api(A, 'POST', applyUrl(dApplyId), {});
    check('★ 두 번 눌러도 중복 반영되지 않는다 (added=0)',
      again.status === 200 && again.body.added === 0 && again.body.skipped === 1,
      JSON.stringify(again.body));

    const netAfter = await api(A, 'GET', `/api/trips/${tripId}/settlement`);
    /**
     * **움직이는 것은 통장의 잔액이다** (0019).
     *
     * `0018` 까지는 이 자리에서 "총무가 받을 돈이 20,000 줄어든다" 를 봤다 — 걷은 돈이
     * 총무 앞으로 적혔기 때문이고, 그게 담당자 잔액에 공금이 섞이던 바로 그 경로다.
     * 이제 통장이 받으므로 **총무의 개인 잔액은 움직이지 않는다.**
     */
    check('★ 반영하면 통장이 받은 돈으로 20,000 이 잡힌다',
      netIn(netBefore, potLedgerId) - netIn(netAfter, potLedgerId) === 20_000,
      `pot before=${netIn(netBefore, potLedgerId)} after=${netIn(netAfter, potLedgerId)}`);
    check('★ 총무의 개인 잔액은 움직이지 않는다 (공금이 섞이지 않는다)',
      netIn(netBefore, owner.id) === netIn(netAfter, owner.id),
      `owner before=${netIn(netBefore, owner.id)} after=${netIn(netAfter, owner.id)}`);
    check('  └ 낸 사람(b)의 받을 돈이 20,000 늘어난다',
      netIn(netAfter, b.id) - netIn(netBefore, b.id) === 20_000,
      `b before=${netIn(netBefore, b.id)} after=${netIn(netAfter, b.id)}`);
    check('  └ 반영 뒤에도 순잔액 총합은 여전히 0',
      netAfter.body.members.reduce((s, m) => s + m.net, 0) === 0);

    // 뒤늦게 c 의 입금을 확인하면, 같은 버튼이 **그 사람만** 추가로 반영한다
    await api(A, 'PATCH', memberUrl(dApplyId, c.id), { status: 'paid' });
    const third = await api(A, 'POST', applyUrl(dApplyId), {});
    check('나중에 확인된 사람만 추가로 반영된다 (added=1)',
      third.status === 200 && third.body.added === 1 && third.body.skipped === 1,
      JSON.stringify(third.body));

    const duesAfterApply = await api(A, 'GET', duesUrl);
    const appliedRow = findDues(duesAfterApply.body, dApplyId);
    check('  └ 화면이 "몇 명분 반영됐는지" 를 안다 (appliedCount=2)',
      appliedRow?.appliedCount === 2, `appliedCount=${appliedRow?.appliedCount}`);


    /* ── 모임통장을 장부의 참여자로 (0019) ── */
    /**
     * **`0018` 이 틀렸던 지점을 여기서 못 박는다.**
     *
     * 그때는 통장을 FK 에 넣을 수 없다고 보고 **담당자(사람)** 를 결제자로 적었다.
     * 그래서 담당자 한 명의 잔액에 "내 몫" 과 "내가 들고 있는 공금" 이 섞였고,
     * 담당자를 바꿔도 기존 통장 지출의 결제자는 따라오지 않아 통장 돈이 두 사람에게
     * 쪼개졌다 (운영 DB 에서 실제로 그랬다).
     *
     * `0019` 는 통장에 **사람이 아닌 장부상 계정**을 준다. 아래가 확인하는 것:
     *   1. 결제자가 **통장 계정**이다 (요청의 `payerUserId` 를 무시한다)
     *   2. **순잔액 총합이 여전히 0** — 통장이 장부의 참여자라서 자동으로 유지된다
     *   3. 통장이 잔액을 가지고, **주인의 개인 잔액은 영향을 받지 않는다**
     *   4. **주인을 바꿔도 기존 거래가 그대로다**
     *   5. 통장은 **사람 수에 들어가지 않는다** (1인 평균 · 멤버 목록)
     */
    const potExpenseUrl = `/api/trips/${tripId}/expenses`;

    // 주인을 c 로 바꿔 둔다 — 결제자가 주인이 **아니라** 통장 계정인지 보려면 달라야 한다
    const potOwner = await api(A, 'PUT', potUrl, {
      label: '스모크모임 통장',
      bankName: '카카오뱅크',
      accountNo: '3333027654321',
      holderName: '스모크모임',
      ownerUserId: c.id,
    });
    check('모임통장에 주인을 지정할 수 있다 200',
      potOwner.status === 200 && potOwner.body.pot?.ownerUserId === c.id,
      JSON.stringify(potOwner.body.pot));
    const ledgerId = potOwner.body.pot?.ledgerUserId;
    check('★ 통장에 장부상 계정이 생긴다 (주인과 다른 행)',
      typeof ledgerId === 'string' && ledgerId !== c.id, String(ledgerId));

    /** 통장 계정은 **사람 수에 들어가지 않는다** — 멤버 목록에 나오면 안 된다 */
    const tripRead = await api(A, 'GET', `/api/trips/${tripId}`);
    check('★ 통장은 멤버 목록에 없다 (사람 수에 안 들어감)',
      !(tripRead.body.members ?? []).some((m) => m.userId === ledgerId),
      JSON.stringify((tripRead.body.members ?? []).map((m) => m.displayName)));

    const beforePot = await api(A, 'GET', `/api/trips/${tripId}/settlement`);
    const sumNet = (r) => r.body.members.reduce((s, m) => s + m.net, 0);
    const netOf = (r, id) => r.body.members.find((m) => m.userId === id)?.net ?? 0;
    const peopleCountBefore = beforePot.body.memberCount;

    const potExp = await api(A, 'POST', potExpenseUrl, {
      title: '모임통장에서 숙소비',
      amount: 90_000,
      category: 'stay',
      // 일부러 **틀린 결제자**를 보낸다 — 서버가 통장 계정으로 덮어써야 한다
      payerUserId: owner.id,
      paidFromPot: true,
      participants: [{ userId: owner.id }, { userId: b.id }, { userId: c.id }],
    });
    check('모임통장 결제 지출 생성 201', potExp.status === 201, potExp.body.error);

    const potExpList = await api(A, 'GET', potExpenseUrl);
    const potRow = potExpList.body.expenses.find((e) => e.id === potExp.body.id);
    check('★ 결제자는 요청값도 주인도 아니라 **통장 계정**이다',
      potRow?.payerUserId === ledgerId,
      `payerUserId=${potRow?.payerUserId} ledger=${ledgerId} owner=${c.id}`);
    check('  └ 통장에서 나갔다는 표시가 남는다',
      potRow?.paidFromPot === true, `paidFromPot=${potRow?.paidFromPot}`);
    check('  └ 결제자는 한 명이다 (통장 돈을 나눠 낸 것으로 적지 않는다)',
      potRow?.payers?.length === 1 && potRow.payers[0].paidAmount === 90_000,
      JSON.stringify(potRow?.payers));

    /** **이 기능이 깨뜨릴 수 있었던 불변식.** 여기가 0 이 아니면 금액이 왜곡된 것이다 */
    const afterPot = await api(A, 'GET', `/api/trips/${tripId}/settlement`);
    check('★ 모임통장 결제 뒤에도 순잔액 총합은 0 (불변식 유지)',
      sumNet(afterPot) === 0, `before=${sumNet(beforePot)} after=${sumNet(afterPot)}`);

    /**
     * **0018 과 가장 크게 달라지는 지점.** 그때는 담당자(c)의 받을 돈이 늘어났다 —
     * 공금이 그 사람 잔액에 들어갔기 때문이다. 이제는 통장이 그 돈을 가진다.
     */
    check('★ 통장이 낸 돈으로 잡힌다 (통장 잔액이 늘어난다)',
      netOf(afterPot, ledgerId) > netOf(beforePot, ledgerId),
      `pot before=${netOf(beforePot, ledgerId)} after=${netOf(afterPot, ledgerId)}`);
    check('★ 주인의 개인 잔액에는 공금이 섞이지 않는다 (분담액만큼만 줄어든다)',
      netOf(beforePot, c.id) - netOf(afterPot, c.id) === 30_000,
      `owner before=${netOf(beforePot, c.id)} after=${netOf(afterPot, c.id)}`);

    /** 통장은 **분담하지 않는다** — 분담액이 붙으면 통장 잔액에 자기 몫이 섞인다 */
    check('  └ 통장의 부담은 0 이다',
      (afterPot.body.members.find((m) => m.userId === ledgerId)?.owed ?? -1) === 0,
      JSON.stringify(afterPot.body.members.find((m) => m.userId === ledgerId)));

    /** **1인 평균이 사람 수로 나뉜다** — 통장을 세면 한 명분만큼 작아진다 */
    check('★ 1인 평균이 사람 수 기준이다 (통장을 세지 않는다)',
      afterPot.body.memberCount === peopleCountBefore &&
        afterPot.body.average === Math.round(afterPot.body.total / afterPot.body.memberCount),
      `memberCount=${afterPot.body.memberCount} avg=${afterPot.body.average} total=${afterPot.body.total}`);

    /** 금액만 고치는 수정에서 통장 표시가 지워지면 안 된다 */
    const potPatch = await api(A, 'PATCH', `${potExpenseUrl}/${potExp.body.id}`, {
      amount: 60_000,
    });
    check('금액만 고쳐도 통장 결제 표시가 유지된다', potPatch.status === 200, potPatch.body.error);
    const afterPatch = await api(A, 'GET', potExpenseUrl);
    const patched = afterPatch.body.expenses.find((e) => e.id === potExp.body.id);
    check('  └ 표시·결제자 모두 그대로',
      patched?.paidFromPot === true && patched.payerUserId === ledgerId,
      `paidFromPot=${patched?.paidFromPot} payer=${patched?.payerUserId}`);
    check('  └ 고친 뒤에도 순잔액 총합은 0',
      sumNet(await api(A, 'GET', `/api/trips/${tripId}/settlement`)) === 0);

    /**
     * **주인을 바꿔도 기존 거래 기록이 그대로다** (요청 항목).
     *
     * `0018` 에서는 담당자를 바꾸면 이미 입력한 통장 지출의 결제자가 따라오지 않아
     * 출금은 옛 담당자, 입금은 새 담당자로 갈라졌다 — 통장 역할이 두 사람이 됐다.
     * 이제 돈은 통장 계정 앞으로 적혀 있고 그 id 는 바뀌지 않는다.
     */
    const handover = await api(A, 'PUT', potUrl, {
      label: '스모크모임 통장',
      bankName: '카카오뱅크',
      accountNo: '3333027654321',
      holderName: '스모크모임',
      ownerUserId: b.id,
    });
    check('통장 주인을 다른 멤버로 바꿀 수 있다 200',
      handover.status === 200 && handover.body.pot?.ownerUserId === b.id,
      JSON.stringify(handover.body.pot));
    check('★ 주인이 바뀌어도 장부상 계정은 그대로다',
      handover.body.pot?.ledgerUserId === ledgerId,
      `ledger=${handover.body.pot?.ledgerUserId} was=${ledgerId}`);

    const afterHandover = await api(A, 'GET', potExpenseUrl);
    const stillPot = afterHandover.body.expenses.find((e) => e.id === potExp.body.id);
    check('★ 주인을 바꿔도 기존 통장 지출의 결제자가 그대로다 (0018 의 버그)',
      stillPot?.payerUserId === ledgerId, `payer=${stillPot?.payerUserId}`);
    check('  └ 주인 변경 뒤에도 순잔액 총합은 0',
      sumNet(await api(A, 'GET', `/api/trips/${tripId}/settlement`)) === 0);

    /** 통장을 정산 받을 사람으로 지정할 수는 없다 — 받은 돈을 다시 보내는 주체가 아니다 */
    const potAsPayee = await api(A, 'POST', `/api/trips/${tripId}/settlement/finalize`, {
      payeeUserId: ledgerId,
    });
    check('모임통장을 정산 받을 사람으로 지정하면 400',
      potAsPayee.status === 400, `${potAsPayee.status} ${potAsPayee.body.error}`);

    /** 통장에 거래가 있으면 **지울 수 없다** — 통장 잔액이 뜻을 잃는다 */
    const potDelete = await api(A, 'DELETE', potUrl);
    check('거래 기록이 있는 모임통장은 지울 수 없다 409',
      potDelete.status === 409, `${potDelete.status} ${potDelete.body.error}`);

    // 뒷정리 — 이 지출은 아래 검사들의 잔액 기준을 흔든다
    await api(A, 'DELETE', `${potExpenseUrl}/${potExp.body.id}`);
    check('모임통장 지출 삭제 후 순잔액 총합 0',
      sumNet(await api(A, 'GET', `/api/trips/${tripId}/settlement`)) === 0);

    // 주인을 원래대로 (아래 검사들이 c 를 기준으로 보지 않도록 명시적으로 되돌린다)
    await api(A, 'PUT', potUrl, {
      label: '스모크모임 통장',
      bankName: '카카오뱅크',
      accountNo: '3333027654321',
      holderName: '스모크모임',
      ownerUserId: c.id,
    });

    /* ── 보기 권한 (함정 3) ── */
    /**
     * `requireMember(id, 'editor')` 를 걸면 **보기 권한만 있는 납부 대상자가 자기
     * 납부를 표시할 수 없다.** 그래서 라우트는 멤버인지만 보고 `canTransition` 이
     * 판정한다 — 정산의 "보냈어요/받았어요" 와 같은 모양이다.
     */
    const d2 = await api(A, 'POST', duesUrl, {
      title: '보기 권한 회비', amount: 5_000,
      targetUserIds: [c.id], account: { source: 'pot' },
    });
    check('회비 생성 (보기 권한 검사용) 201', d2.status === 201, d2.body.error);
    await api(A, 'PATCH', `/api/trips/${tripId}/members/${c.id}`, { role: 'viewer' });
    const viewerSent = await api(C, 'PATCH', memberUrl(d2.body.id, c.id), { status: 'sent' });
    check('★ 보기 권한만 있어도 내 납부는 표시할 수 있다', viewerSent.status === 200,
      viewerSent.body.error);
    const viewerCreate = await api(C, 'POST', duesUrl, {
      title: '보기 권한이 만든 회비', amount: 1_000,
      targetUserIds: [c.id], account: { source: 'pot' },
    });
    check('  └ 그래도 회비를 만들 수는 없다 403', viewerCreate.status === 403, viewerCreate.body.error);
    await api(A, 'PATCH', `/api/trips/${tripId}/members/${c.id}`, { role: 'editor' });

    /* ── 수정 ── */
    // d1 은 위에서 전원 미납으로 되돌아갔다 → 금액을 고칠 수 있다
    const amountUp = await api(A, 'PATCH', `${duesUrl}/${d1Id}`, { amount: 40_000 });
    check('아무도 안 냈으면 금액 수정 200', amountUp.status === 200, amountUp.body.error);
    check('  └ 대상자 전원의 배정 금액이 갱신된다',
      amountUp.body.progress?.target === 80_000
        && amountUp.body.members?.every((m) => m.amount === 40_000),
      `target=${amountUp.body.progress?.target}`);

    await api(B, 'PATCH', memberUrl(d1Id, b.id), { status: 'sent' });
    const amountBlocked = await api(A, 'PATCH', `${duesUrl}/${d1Id}`, { amount: 50_000 });
    check('★ 누군가 보낸 뒤에는 금액 수정 409', amountBlocked.status === 409, amountBlocked.body.error);
    const [kept] = await sql`SELECT amount FROM dues WHERE id = ${d1Id}`;
    check('  └ 거부된 요청은 금액을 바꾸지 않는다', Number(kept.amount) === 40_000,
      `amount=${kept.amount}`);
    const targetsBlocked = await api(A, 'PATCH', `${duesUrl}/${d1Id}`, {
      targetUserIds: [owner.id],
    });
    check('  └ 대상자 변경도 409 (낸 기록이 사라진다)', targetsBlocked.status === 409,
      targetsBlocked.body.error);

    // 제목·마감일·메모는 돈의 흐름을 바꾸지 않는다 → 납부가 있어도 고칠 수 있다
    const textOk = await api(A, 'PATCH', `${duesUrl}/${d1Id}`, {
      title: '숙소비 회비 (수정)', dueDate: null,
    });
    check('제목·마감일은 납부가 있어도 200',
      textOk.status === 200 && textOk.body.title === '숙소비 회비 (수정)' && textOk.body.dueDate === null,
      textOk.body.error);

    const emptyPatch = await api(A, 'PATCH', `${duesUrl}/${d1Id}`, {});
    check('빈 PATCH 는 500 이 아니라 400', emptyPatch.status === 400, `status=${emptyPatch.status}`);
    /**
     * **입력 오류가 500 이 되지 않는지** 본다. 이 라우트는 본문을 먼저 읽어 분기하므로
     * `parseBody` 를 쓸 수 없고, `schema.parse()` 를 직접 부르면 `ZodError` 가 그대로
     * 올라가 500 이 된다(`toResponse` 가 모르는 타입이다). `parseValue` 가 그걸 막는다.
     */
    const badAmount = await api(A, 'PATCH', `${duesUrl}/${d1Id}`, { amount: -1 });
    check('음수 금액은 500 이 아니라 400 (parseValue)', badAmount.status === 400,
      `status=${badAmount.status}`);
    const badDate = await api(A, 'PATCH', `${duesUrl}/${d1Id}`, { dueDate: '2026/12/20' });
    check('잘못된 날짜 형식도 400', badDate.status === 400, `status=${badDate.status}`);

    /* ── 종료 / 재개 / 삭제 ── */
    const closed = await api(A, 'PATCH', `${duesUrl}/${d1Id}`, { status: 'closed' });
    check('회비 종료 200', closed.status === 200 && closed.body.status === 'closed', closed.body.error);
    const afterClose = await api(A, 'PATCH', memberUrl(d1Id, b.id), { status: 'paid' });
    check('  └ 종료된 회비는 총무도 상태를 바꿀 수 없다 409', afterClose.status === 409,
      afterClose.body.error);
    const closeTwice = await api(A, 'PATCH', `${duesUrl}/${d1Id}`, { status: 'closed' });
    check('  └ 이미 종료된 회비 재종료는 409', closeTwice.status === 409, closeTwice.body.error);

    const reopened = await api(A, 'PATCH', `${duesUrl}/${d1Id}`, { status: 'open' });
    check('다시 열기 200', reopened.status === 200 && reopened.body.status === 'open',
      reopened.body.error);
    // 상태와 종료 시각은 한 몸이다 (`dues_closed_pair_chk`)
    const [pair] = await sql`SELECT status, closed_at FROM dues WHERE id = ${d1Id}`;
    check('  └ 상태와 종료 시각이 함께 되돌아간다',
      pair?.status === 'open' && pair.closed_at === null, JSON.stringify(pair));

    const delByEditor = await api(B, 'DELETE', `${duesUrl}/${d1Id}`);
    check('비총무의 회비 삭제는 403', delByEditor.status === 403, delByEditor.body.error);
    const del = await api(A, 'DELETE', `${duesUrl}/${d1Id}`);
    check('회비 삭제 200', del.status === 200, del.body.error);
    const afterDel = await api(A, 'GET', duesUrl);
    check('  └ 목록에서 사라진다', findDues(afterDel.body, d1Id) === undefined);
    const restoredDues = await api(A, 'POST', `${duesUrl}/${d1Id}/restore`);
    check('되돌리기 200', restoredDues.status === 200, restoredDues.body.error);
    const afterRestore = await api(A, 'GET', duesUrl);
    check('  └ 목록으로 돌아온다 (납부 기록까지)',
      findDues(afterRestore.body, d1Id)?.title === '숙소비 회비 (수정)'
        && findDues(afterRestore.body, d1Id)?.progress.sentCount === 1,
      JSON.stringify(findDues(afterRestore.body, d1Id)?.progress));

    /* ── 수령 계좌 세 경로 ── */
    const custom = await api(A, 'POST', duesUrl, {
      title: '전용 계좌 회비', amount: 7_000, targetUserIds: [owner.id],
      account: {
        source: 'custom', bankName: '신한', accountNo: '110-123-456789', holderName: '스모크총무',
      },
    });
    check('직접 입력(custom) 계좌로 생성 201', custom.status === 201, custom.body.error);
    check('  └ 계좌번호는 숫자만 저장된다', custom.body.account?.accountNo === '110123456789',
      String(custom.body.account?.accountNo));

    // 6-1 에서 계좌를 지웠는지와 무관하게 같은 결과가 나오도록 먼저 비운다
    await api(A, 'PATCH', '/api/me/payout', { bankName: null, accountNo: null });
    const memberNoAccount = await api(A, 'POST', duesUrl, {
      title: '계좌 없는 수령자', amount: 1_000, targetUserIds: [b.id],
      account: { source: 'member', userId: owner.id },
    });
    check('계좌 미등록 멤버를 수령자로 지정하면 400', memberNoAccount.status === 400,
      memberNoAccount.body.error);

    await api(A, 'PATCH', '/api/me/payout', { bankName: '토스뱅크', accountNo: '1000-9999-8888' });
    const memberDues = await api(A, 'POST', duesUrl, {
      title: '총무 계좌 회비', amount: 3_000, targetUserIds: [b.id],
      account: { source: 'member', userId: owner.id },
    });
    check('멤버 계좌(member)로 생성 201', memberDues.status === 201, memberDues.body.error);
    check('  └ 누구 계좌인지 남는다', memberDues.body.account?.payeeUserId === owner.id,
      String(memberDues.body.account?.payeeUserId));
    check('  └ 예금주는 여행 내 표시명을 쓴다 (계정 닉네임이 아니다)',
      memberDues.body.account?.holderName === '스모크A',
      String(memberDues.body.account?.holderName));

    /**
     * **스냅샷이라는 것을 여기서 못 박는다.** 참조만 두면 총무가 나중에 개인 계좌를
     * 바꿀 때 이미 끝난 회비의 "어디로 보냈는지" 가 조용히 달라진다 — 그건 기록이
     * 아니라 거짓이 된다.
     */
    await api(A, 'PATCH', '/api/me/payout', { bankName: '국민', accountNo: '1234-5678-9012' });
    const afterPayoutChange = await api(A, 'GET', duesUrl);
    check('★ 개인 계좌를 바꿔도 이미 만든 회비의 수령 계좌는 그대로 (스냅샷)',
      findDues(afterPayoutChange.body, memberDues.body.id)?.account.accountNo === '100099998888',
      String(findDues(afterPayoutChange.body, memberDues.body.id)?.account.accountNo));
    // 앞 섹션이 남긴 상태로 되돌린다 — 뒤의 화면 검사가 계좌 미등록을 가정한다
    await api(A, 'PATCH', '/api/me/payout', { bankName: null, accountNo: null });

    /* ── 모임통장 수정 / 삭제 ── */
    const potUpdated = await api(A, 'PUT', potUrl, {
      label: '산악회 통장', bankName: '카카오뱅크', accountNo: '3333-02-1111111',
      holderName: '스모크산악회',
    });
    check('모임통장은 여행당 하나 — 다시 저장하면 덮어쓴다',
      potUpdated.status === 200 && potUpdated.body.pot?.accountNo === '3333021111111'
        && potUpdated.body.pot?.label === '산악회 통장',
      potUpdated.body.error);
    const [potCount] = await sql`SELECT count(*)::int n FROM trip_pots WHERE trip_id = ${tripId}`;
    check('  └ 행이 둘로 늘지 않는다', potCount.n === 1, `${potCount.n}건`);
    const afterPotEdit = await api(A, 'GET', duesUrl);
    check('★ 모임통장을 바꿔도 이미 만든 회비의 수령 계좌는 그대로 (스냅샷)',
      findDues(afterPotEdit.body, d1Id)?.account.accountNo === '3333027654321',
      String(findDues(afterPotEdit.body, d1Id)?.account.accountNo));

    /**
     * **거래 기록이 있는 통장은 지울 수 없다** (0019).
     *
     * `0018` 까지는 지워도 안전했다 — 통장은 표시용이고 돈은 담당자 앞으로 적혀
     * 있었다. 이제 통장 계정이 **잔액을 가진다.** 등록을 지우면 그 계정이 어느
     * 통장인지 알 수 없어지고, 정산 화면에 이름도 뜻도 없는 잔액 한 줄이 남는다.
     * 이 여행에는 위에서 회비를 반영한 `contributions` 가 있으므로 거부돼야 한다.
     */
    const potDeleteBlocked = await api(A, 'DELETE', potUrl);
    check('★ 거래 기록이 있는 모임통장은 지울 수 없다 409',
      potDeleteBlocked.status === 409, `${potDeleteBlocked.status} ${potDeleteBlocked.body.error}`);
    check('  └ 왜 못 지우는지와 대안(고치기)을 함께 말한다',
      /거래 기록/.test(potDeleteBlocked.body.error ?? '') &&
        /고칠 수 있습니다/.test(potDeleteBlocked.body.error ?? ''),
      potDeleteBlocked.body.error);

    /**
     * 쓰지 않은 통장은 그대로 지워진다 — 제약이 "등록을 되돌릴 수 없다" 로 번지면
     * 잘못 등록한 사람이 갇힌다. 거래가 없는 다른 여행에서 확인한다.
     */
    if (drinkTripId) {
      const sidePotUrl = `/api/trips/${drinkTripId}/pot`;
      await api(A, 'PUT', sidePotUrl, {
        label: '임시 통장', bankName: '토스뱅크', accountNo: '1000123456',
        holderName: '스모크임시',
      });
      const sideDeleted = await api(A, 'DELETE', sidePotUrl);
      check('거래 없는 모임통장은 지울 수 있다 200',
        sideDeleted.status === 200 && sideDeleted.body.pot === null, sideDeleted.body.error);
      const [sideLeft] = await sql`
        SELECT count(*)::int n FROM trip_pots WHERE trip_id = ${drinkTripId}`;
      check('  └ 등록도 장부상 계정도 함께 정리된다', sideLeft.n === 0, `${sideLeft.n}건`);
    }

    const afterPotDelete = await api(A, 'GET', duesUrl);
    check('  └ 통장을 손대도 이미 만든 회비의 수령 계좌는 그대로 (스냅샷)',
      findDues(afterPotDelete.body, d1Id)?.account.accountNo === '3333027654321');

    /* ── 화면 렌더 ── */
    const settlePage = await page(A, `/t/${tripId}/settle`);
    check('정산 화면에 회비 섹션이 렌더된다',
      settlePage.status === 200 && !settlePage.crashed && settlePage.html.includes('회비 모으기'),
      settlePage.status !== 200 ? `status=${settlePage.status}` : settlePage.crashed ? '서버 예외' : '');
    check('  └ 납부 현황이 함께 그려진다', settlePage.html.includes('납부'));
    const participantPage = await page(B, `/t/${tripId}/settle`);
    check('참여자 화면에도 내 회비가 보인다',
      participantPage.status === 200 && !participantPage.crashed
        && participantPage.html.includes('회비 모으기'),
      `status=${participantPage.status}`);

    /**
     * **지출이 0원이어도 회비 섹션이 보여야 한다.** 정산 화면은 지출이 없으면
     * 나머지를 전부 숨기는데, 회비는 지출과 무관하게 걷는다(모임은 지출 0인 상태에서
     * 먼저 회비를 걷는 경우가 흔하다). 그 분기 안에 넣으면 정작 필요한 순간에
     * 입구가 사라진다 — 그래서 `summary.total === 0` 분기 **밖**에 뒀다.
     */
    const bare = await api(A, 'POST', '/api/trips', {
      kind: 'drink', name: '스모크 회비만', startDate: TRIP_START, displayName: '스모크A',
    });
    if (bare.status === 201) {
      extraTripIds.push(bare.body.id);
      const barePage = await page(A, `/t/${bare.body.id}/settle`);
      check('★ 지출이 0원인 모임에서도 회비 섹션이 보인다',
        barePage.status === 200 && !barePage.crashed
          && barePage.html.includes('회비 모으기')
          && barePage.html.includes('지출을 입력하면'),
        barePage.status !== 200 ? `status=${barePage.status}` : '',
      );
    } else {
      bad('지출 0원 모임 생성', `status=${bare.status}`);
    }
  }

  console.log('\n── 12. 오프라인 큐 멱등성 / PWA / 장소 검색');
  // 같은 clientRequestId 로 두 번 보내면 지출이 두 배가 되어서는 안 된다 (오프라인 재시도)
  const reqId = '11111111-2222-4333-8444-555555555555';
  const offlineBody = {
    title: '오프라인 입력 지출',
    amount: 9_000,
    payerUserId: owner.id,
    participants: [{ userId: owner.id }, { userId: b.id }, { userId: c.id }],
    clientRequestId: reqId,
  };
  const first = await api(A, 'POST', `/api/trips/${tripId}/expenses`, offlineBody);
  check('큐 항목 최초 전송', first.status === 201 && Boolean(first.body.id));
  const second = await api(A, 'POST', `/api/trips/${tripId}/expenses`, offlineBody);
  check(
    '같은 멱등키 재전송은 중복 저장하지 않음',
    second.status === 201 && second.body.id === first.body.id && second.body.duplicate === true,
    second.body.duplicate ? '기존 지출 반환' : `id=${second.body.id}`,
  );

  const parallel = await Promise.all(
    Array.from({ length: 4 }, () => api(A, 'POST', `/api/trips/${tripId}/expenses`, offlineBody)),
  );
  check(
    '동시 4회 전송에도 하나만 존재',
    parallel.every((r) => r.body.id === first.body.id),
  );

  const [dupRows] = await sql`
    SELECT count(*)::int n, COALESCE(sum(amount_base),0)::int total FROM expenses
     WHERE trip_id = ${tripId} AND client_request_id = ${reqId} AND deleted_at IS NULL`;
  check('DB 에 1건 · 9,000원만 기록', dupRows.n === 1 && dupRows.total === 9_000,
    JSON.stringify(dupRows));

  const badKey = await api(A, 'POST', `/api/trips/${tripId}/expenses`, {
    ...offlineBody,
    clientRequestId: 'not-a-uuid',
  });
  check('멱등키가 UUID 가 아니면 400', badKey.status === 400);

  // PWA 자산 — 홈화면 설치와 오프라인 읽기의 전제조건
  for (const [path, type] of [
    ['/manifest.webmanifest', 'manifest'],
    ['/sw.js', 'javascript'],
    ['/icon-192.png', 'image/png'],
    ['/icon-512.png', 'image/png'],
    ['/apple-touch-icon.png', 'image/png'],
  ]) {
    const res = await fetch(`${BASE}${path}`);
    check(
      `PWA 자산 ${path}`,
      res.ok && (res.headers.get('content-type') ?? '').includes(type),
      res.ok ? `content-type=${res.headers.get('content-type')}` : `status=${res.status}`,
    );
  }
  const offlinePage = await page(A, '/offline');
  check('오프라인 안내 페이지', offlinePage.status === 200 && offlinePage.html.includes('연결이 끊겼습니다'));

  const logout = await fetch(`${BASE}/api/auth/logout`, {
    method: 'POST',
    headers: { Cookie: A },
    redirect: 'manual',
  });
  check(
    '로그아웃은 JSON 이 아니라 리다이렉트',
    logout.status === 303 && (logout.headers.get('location') ?? '').endsWith('/'),
    `status=${logout.status} location=${logout.headers.get('location')}`,
  );

  const placeAnon = await fetch(`${BASE}/api/places/search?q=도톤보리`);
  /**
   * **주소로도 찾아져야 한다.** 카카오 로컬은 이름(`keyword.json`)과 주소(`address.json`)가
   * 다른 엔드포인트라, 키워드만 쓰면 주소를 붙여넣었을 때 0건이 나온다.
   * 실제로 숙소를 주소로 등록하려던 사용자가 검색이 안 된다고 보고했다.
   */
  {
    const addr = '강원특별자치도 양구군 방산면 송현리 136-4';
    const byAddr = await api(A, 'GET', `/api/places/search?q=${encodeURIComponent(addr)}`);
    check('주소로 장소 검색이 된다', byAddr.status === 200 && byAddr.body.places?.length > 0,
      byAddr.status === 200 ? `${byAddr.body.places?.length}건` : `status=${byAddr.status}`);
    const first = byAddr.body.places?.[0];
    check('주소 결과에 좌표가 있다',
      Number.isFinite(first?.lat) && Number.isFinite(first?.lng),
      `lat=${first?.lat} lng=${first?.lng}`);
    check('주소 결과도 지도 링크를 준다', typeof first?.url === 'string' && first.url.length > 0);
    check('주소 결과 좌표가 국내 범위다',
      first?.lat > 33 && first?.lat < 39 && first?.lng > 124 && first?.lng < 132,
      `${first?.lat},${first?.lng}`);

    // 이름 검색도 여전히 되어야 한다 (주소 검색을 붙이면서 깨지지 않았는지)
    const byName = await api(A, 'GET', '/api/places/search?q=' + encodeURIComponent('경복궁'));
    check('이름으로도 여전히 검색된다', byName.status === 200 && byName.body.places?.length > 0,
      `${byName.body.places?.length}건`);
    // 좌표가 같은 중복이 섞여 나오면 목록에서 같은 곳이 두 번 보인다
    const keys = (byName.body.places ?? []).map((p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`);
    check('같은 좌표가 중복으로 오지 않는다', new Set(keys).size === keys.length,
      `${keys.length}건 중 유일 ${new Set(keys).size}건`);
  }

  check('장소 검색은 로그인 필요 401', placeAnon.status === 401);
  const placeShort = await api(A, 'GET', '/api/places/search?q=%EA%B0%80');
  check('두 글자 미만 검색 거부 400', placeShort.status === 400);
  const place = await api(A, 'GET', '/api/places/search?q=%EB%8F%84%ED%86%A4%EB%B3%B4%EB%A6%AC');
  check(
    '장소 검색 응답 (503 = 카카오 콘솔에서 카카오맵 미활성)',
    place.status === 200 || place.status === 503,
    place.status === 200
      ? `${place.body.places?.length ?? 0}건`
      : `503 — ${place.body.error?.slice(0, 40)}`,
  );

  console.log('\n── 12-1. 여행지 날씨');
  // 여행 생성 시 destination='오사카' 로 넣었다 → 지오코딩 + 예보가 되어야 한다.
  // 외부 지오코더가 특정 질의에서만 8초 타임아웃을 내는 일이 실제로 있었다.
  // 일시 실패는 캐시하지 않도록 고쳤으므로 **한 번 더 시도**하면 살아난다.
  let weather = await api(A, 'GET', `/api/trips/${tripId}/weather`);
  if (!weather.body.placeName) {
    console.log(`     (지오코딩 재시도 — ${weather.body.reason})`);
    weather = await api(A, 'GET', `/api/trips/${tripId}/weather`);
  }
  check('날씨 조회 200', weather.status === 200);
  check(
    '목적지 좌표를 찾아 지명을 함께 돌려준다',
    typeof weather.body.placeName === 'string' && weather.body.placeName.length > 0,
    weather.body.placeName ?? `reason=${weather.body.reason}`,
  );
  check(
    '예보가 없으면 데이터 대신 이유를 준다',
    // 여행 날짜가 16일 예보 밖이면 days 가 빈다 (TRIP_START 는 모레라 보통 들어온다).
    // 어느 쪽이든 **없는 값을 지어내지 않는 것**이 요구사항이다.
    weather.body.days.length > 0 || typeof weather.body.reason === 'string',
    weather.body.days.length > 0
      ? `${weather.body.days.length}일치 예보`
      : `이유: ${weather.body.reason?.slice(0, 42)}`,
  );

  const [geoRow] = await sql`
    SELECT lat, lng, geo_name, geo_timezone, geocoded_at IS NOT NULL AS tried
      FROM trips WHERE id = ${tripId}`;
  check(
    '좌표를 여행에 캐시한다 (매번 지오코딩하지 않는다)',
    geoRow.tried === true && geoRow.lat !== null && geoRow.geo_timezone !== null,
    `${geoRow.geo_name} (${geoRow.geo_timezone})`,
  );

  // 목적지를 바꾸면 좌표 캐시가 무효화되어야 한다 — 안 그러면 다른 도시 날씨를 보여준다
  await api(A, 'PATCH', `/api/trips/${tripId}`, { destination: '삿포로' });
  const [geoCleared] = await sql`SELECT lat, geocoded_at FROM trips WHERE id = ${tripId}`;
  check(
    '목적지 변경 시 좌표 캐시 무효화',
    geoCleared.lat === null && geoCleared.geocoded_at === null,
  );

  const weather2 = await api(A, 'GET', `/api/trips/${tripId}/weather`);
  check(
    '새 목적지로 다시 조회된다',
    weather2.status === 200 && (weather2.body.placeName !== null || weather2.body.reason !== null),
    weather2.body.placeName ?? weather2.body.reason?.slice(0, 30),
  );

  // 국내 지명은 카카오 주소 검색으로 찾아야 한다.
  // Open-Meteo 지오코더는 "부산"을 경북의 마을로, "강릉"을 북한으로 찍는다.
  await api(A, 'PATCH', `/api/trips/${tripId}`, { destination: '부산' });
  const domestic = await api(A, 'GET', `/api/trips/${tripId}/weather`);
  const [domesticGeo] = await sql`SELECT lat, lng, geo_name, geo_timezone FROM trips WHERE id = ${tripId}`;
  check(
    '국내 목적지는 국내 좌표로 찍힌다 (해외 지오코더 오작동 방지)',
    domesticGeo.geo_timezone === 'Asia/Seoul' &&
      Math.abs(domesticGeo.lat - 35.18) < 0.3 &&
      Math.abs(domesticGeo.lng - 129.08) < 0.3,
    `${domesticGeo.geo_name} (${domesticGeo.lat}, ${domesticGeo.lng})`,
  );
  check('국내 목적지도 예보가 온다', domestic.status === 200 && domestic.body.placeName !== null);

  await api(A, 'PATCH', `/api/trips/${tripId}`, { destination: null });
  const weather3 = await api(A, 'GET', `/api/trips/${tripId}/weather`);
  check(
    '목적지가 없으면 안내만 준다',
    weather3.body.days.length === 0 && Boolean(weather3.body.reason?.includes('목적지')),
    weather3.body.reason,
  );
  await api(A, 'PATCH', `/api/trips/${tripId}`, { destination: '오사카' });

  // 예보 범위 안으로 날짜를 옮겨 **실제 데이터가 들어오는 경로**를 본다.
  // 위 검사만으로는 "항상 빈 배열" 이어도 통과하기 때문이다.
  // (`kstDay` 는 맨 위의 것을 쓴다 — 여기서 같은 이름으로 다시 선언하면 그 선언이
  //  이 블록 전체를 가려, **앞쪽 섹션에서 부른 호출이 TDZ 로 죽는다.** 실제로 죽었다)
  const soon = await api(A, 'PATCH', `/api/trips/${tripId}`, {
    startDate: kstDay(1),
    endDate: kstDay(3),
  });
  check(
    '여행 날짜를 예보 범위 안으로 이동',
    soon.status === 200,
    `${soon.status} ${soon.body?.error ?? soon.body?.message ?? JSON.stringify(soon.body).slice(0, 80)}`,
  );

  const nearW = await api(A, 'GET', `/api/trips/${tripId}/weather`);
  check(
    '예보 범위 안이면 실제 예보가 온다',
    nearW.body.days.length === 3,
    `${nearW.body.days.length}일치`,
  );
  const d0 = nearW.body.days[0];
  check(
    '예보 값이 정상 범위 — 기온·강수확률·설명',
    Boolean(d0) &&
      d0.tempMin <= d0.tempMax &&
      d0.tempMin > -60 &&
      d0.tempMax < 60 &&
      d0.rainChance >= 0 &&
      d0.rainChance <= 100 &&
      d0.label !== '알 수 없음' &&
      d0.icon.length > 0,
    d0 && `${d0.date} ${d0.icon}${d0.label} ${d0.tempMin}~${d0.tempMax}° 💧${d0.rainChance}%`,
  );
  check(
    '여행 기간 밖 날짜는 섞이지 않는다',
    nearW.body.days.every((d) => d.date >= kstDay(1) && d.date <= kstDay(3)),
    nearW.body.days.map((d) => d.date).join(' '),
  );

  // 국내 목적지 + 임박한 날짜 = 기상청 경로가 실제로 타는 조건.
  // 키가 없거나 활용신청 전(403)이어도 **화면과 API 는 정상이어야 한다** (부가 정보다).
  await api(A, 'PATCH', `/api/trips/${tripId}`, { destination: '서울' });
  const domesticSoon = await api(A, 'GET', `/api/trips/${tripId}/weather`);
  check(
    '국내·임박 여행도 예보가 온다 (기상청 실패해도 폴백)',
    domesticSoon.status === 200 && domesticSoon.body.days.length === 3,
    `${domesticSoon.body.days.length}일치 · 출처 ${[...new Set(domesticSoon.body.days.map((d) => d.source))].join(',')}`,
  );
  check(
    '모든 날짜에 출처가 붙는다',
    domesticSoon.body.days.every((d) => d.source === 'kma' || d.source === 'model'),
  );
  if (process.env.KMA_API_KEY) {
    /**
     * 키가 있으면 국내 임박 구간은 기상청에서 와야 한다.
     *
     * **실패 문구가 원인을 말해야 한다.** 전에는 `12-07:model …` 만 찍혀서, 실패할
     * 때마다 "우리 연동이 깨졌나 / 기상청이 죽었나" 를 손으로 조사했다(실제로 그랬다).
     * 이제 서버가 `kmaSkipped` 로 이유를 돌려주므로 그걸 함께 적는다:
     *   `napping`  직전 실패로 쉬는 중 (10분) — 기다리면 낫는다
     *   `error`    지금 호출이 실패했다 — 앱 로그에 원인이 있다
     *   `empty`    응답은 왔는데 쓸 날짜가 없었다 — 발표 시각 경계일 수 있다
     *   `no-region` 주소에서 예보구역을 못 찾았다 — 우리 쪽 문제다
     *   `overseas`·`disabled` 는 이 검사에 오지 않는다 (국내 + 키 있음)
     */
    const sources = domesticSoon.body.days.map((d) => `${d.date.slice(5)}:${d.source}`).join(' ');
    const why = domesticSoon.body.kmaSkipped;
    check(
      '국내 임박 예보는 기상청 값이다 (KMA_API_KEY 있을 때)',
      domesticSoon.body.days.some((d) => d.source === 'kma'),
      why ? `${sources} · 건너뛴 이유=${why}` : sources,
    );
    /**
     * 기상청 값을 썼다면 이유가 없어야 하고, 안 썼다면 이유가 있어야 한다.
     * **둘 다 null 이면 진단 값이 쓸모없다** — 이유를 채우지 않은 경로가 생긴 것이다.
     */
    check(
      '  └ 기상청을 못 쓴 경우 이유가 함께 온다',
      domesticSoon.body.days.some((d) => d.source === 'kma') ? why === null : typeof why === 'string',
      `kmaSkipped=${String(why)}`,
    );
  }
  check(
    '특보 배열은 항상 존재한다',
    Array.isArray(domesticSoon.body.warnings),
    // 발효 중 특보가 없을 수도 있다(정상). 있으면 무엇이 걸렸는지 남긴다.
    domesticSoon.body.warnings?.map((w) => `${w.title}(${w.region})`).join(', ') ||
      '현재 발효 중 특보 없음',
  );
  await api(A, 'PATCH', `/api/trips/${tripId}`, { destination: '오사카' });

  const weatherPage = await page(A, `/t/${tripId}`);
  check(
    '여행 화면에 날씨가 렌더된다',
    !weatherPage.crashed && weatherPage.html.includes('여행지 날씨') && weatherPage.html.includes('예보는 수시로'),
  );
  const planPage = await page(A, `/t/${tripId}/plan`);
  check('일정 화면에 날씨 한 줄이 렌더된다', !planPage.crashed && planPage.html.includes('강수 '));

  // 원래 날짜로 되돌린다 (뒤 검사들이 여행 기간을 전제로 한다)
  await api(A, 'PATCH', `/api/trips/${tripId}`, { startDate: TRIP_START, endDate: TRIP_END });

  console.log('\n── 13. 웹 푸시');
  const keyRes = await api(A, 'GET', '/api/push/subscribe');
  check(
    'VAPID 공개키 노출 (87자 base64url)',
    keyRes.status === 200 && keyRes.body.publicKey?.length === 87,
    `len=${keyRes.body.publicKey?.length}`,
  );
  check('처음에는 등록 기기 0대', keyRes.body.devices === 0);

  const keyAnon = await fetch(`${BASE}/api/push/subscribe`);
  check('비로그인은 구독 정보 접근 불가 401', keyAnon.status === 401);

  const testNoDevice = await api(A, 'POST', '/api/push/test');
  check('등록 기기 없이 테스트 발송은 400', testNoDevice.status === 400, testNoDevice.body.error);

  // 실제 브라우저 구독은 만들 수 없지만, **암호화가 통과하는 진짜 키**를 만들어 넣는다.
  // 아무 값이나 넣으면 web-push 가 암호화 단계에서 실패해서(auth 16바이트 미만 등)
  // 발송·정리 경로를 전혀 지나가지 않고 로그만 더럽힌다.
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const pushKeys = {
    p256dh: ecdh.getPublicKey().toString('base64url'), // 65바이트 비압축 EC 점
    auth: randomBytes(16).toString('base64url'), // 규격상 16바이트여야 한다
  };
  const fakeEndpoint = `https://fcm.googleapis.com/fcm/send/smoke-${reqId}`;
  const sub = await api(A, 'POST', '/api/push/subscribe', {
    endpoint: fakeEndpoint,
    keys: pushKeys,
  });
  check('구독 등록', sub.status === 200 && sub.body.devices === 1);

  const subAgain = await api(A, 'POST', '/api/push/subscribe', {
    endpoint: fakeEndpoint,
    keys: pushKeys,
  });
  check('같은 기기 재등록은 기기 수가 늘지 않음', subAgain.body.devices === 1);

  const badSub = await api(A, 'POST', '/api/push/subscribe', {
    endpoint: 'http://insecure.example.com/x',
    keys: { p256dh: 'x', auth: 'y' },
  });
  check('https 아닌 endpoint 거부 400', badSub.status === 400);

  const testSend = await api(A, 'POST', '/api/push/test');
  check(
    '테스트 발송 시도 (가짜 구독이므로 만료 정리 또는 실패)',
    testSend.status === 200 &&
      (testSend.body.pruned > 0 || testSend.body.failed > 0 || testSend.body.sent > 0),
    JSON.stringify(testSend.body),
  );

  const [subLeft] = await sql`
    SELECT count(*)::int n FROM push_subscriptions WHERE endpoint = ${fakeEndpoint}`;
  // 푸시 서비스가 404/410 을 주면 지워지고, 네트워크 오류면 남는다 — 둘 다 정상 동작이다
  check(
    subLeft.n === 0 ? '만료 구독이 자동 정리됨' : '일시적 실패는 구독을 남긴다',
    true,
    subLeft.n === 0 ? 'pruned' : 'kept (재시도 대상)',
  );

  // 연속 실패가 쌓인 구독은 정리되어야 한다 (기기 폐기·브라우저 초기화).
  // 네트워크 응답에 의존하지 않게 fail_count 를 직접 올려 판정 경로만 확인한다.
  await sql`
    UPDATE push_subscriptions SET fail_count = 8 WHERE endpoint = ${fakeEndpoint}`;
  await api(A, 'POST', '/api/push/test');
  const [worn] = await sql`
    SELECT count(*)::int n FROM push_subscriptions WHERE endpoint = ${fakeEndpoint}`;
  check('연속 실패한 구독은 자동 정리된다', worn.n === 0, `남은 행 ${worn.n}`);

  // 정리된 뒤에는 다시 "기기 없음" 상태여야 한다
  const afterPrune = await api(A, 'GET', '/api/push/subscribe');
  check('정리 후 기기 0대', afterPrune.body.devices === 0);

  // 해제 경로도 확인하려면 구독을 하나 더 만든다
  await api(A, 'POST', '/api/push/subscribe', { endpoint: fakeEndpoint, keys: pushKeys });
  const unsub = await api(A, 'DELETE', '/api/push/subscribe', { endpoint: fakeEndpoint });
  check('구독 해제', unsub.status === 200 && unsub.body.devices === 0);

  const otherUnsub = await api(B, 'DELETE', '/api/push/subscribe', { endpoint: fakeEndpoint });
  check('남의 구독은 지울 수 없다 (내 것만)', otherUnsub.status === 200);

  const jsKeyAnon = await fetch(`${BASE}/api/kakao/js-key`);
  check('카카오 JS 키는 로그인 필요 401', jsKeyAnon.status === 401);
  const jsKey = await api(A, 'GET', '/api/kakao/js-key');
  check(
    '카카오 JS 키 조회 (없으면 null → 카카오 공유 버튼 숨김)',
    jsKey.status === 200 && (jsKey.body.jsKey === null || typeof jsKey.body.jsKey === 'string'),
    jsKey.body.jsKey ? '설정됨' : 'null (미설정 — 공유 시트/복사로 동작)',
  );

  console.log('\n── 13-1. 알림 종류 설정');
  const prefsDefault = await api(A, 'GET', '/api/push/prefs');
  check(
    '설정이 없으면 전부 켜진 기본값',
    prefsDefault.status === 200 &&
      ['settle', 'expense', 'plan', 'member', 'packing', 'booking'].every(
        (k) => prefsDefault.body[k] === true,
      ) &&
      prefsDefault.body.planLeadMinutes === 30,
  );

  const prefsOff = await api(A, 'PATCH', '/api/push/prefs', { expense: false, plan: false });
  check(
    '카테고리 끄기',
    prefsOff.status === 200 && prefsOff.body.expense === false && prefsOff.body.plan === false,
  );
  check('건드리지 않은 카테고리는 유지', prefsOff.body.settle === true);

  const prefsLead = await api(A, 'PATCH', '/api/push/prefs', { planLeadMinutes: 120 });
  check('일정 알림 시점 변경', prefsLead.body.planLeadMinutes === 120);

  const prefsBadLead = await api(A, 'PATCH', '/api/push/prefs', { planLeadMinutes: 7 });
  check('허용되지 않은 시점은 400', prefsBadLead.status === 400);

  const prefsAnon = await fetch(`${BASE}/api/push/prefs`);
  check('비로그인은 401', prefsAnon.status === 401);

  const [prefRow] = await sql`
    SELECT expense, plan, settle, plan_lead_minutes FROM notification_prefs
     WHERE user_id = ${owner.id}`;
  check(
    'DB 에 저장됨',
    prefRow?.expense === false && prefRow?.plan === false && prefRow?.settle === true &&
      prefRow?.plan_lead_minutes === 120,
    JSON.stringify(prefRow),
  );

  // 되돌려 둔다 (뒤 검사가 기본값을 기대한다)
  await api(A, 'PATCH', '/api/push/prefs', {
    expense: true,
    plan: true,
    planLeadMinutes: 30,
  });

  console.log('\n── 13-2. 일정 도래 알림');
  // 40분 뒤 일정을 만들면 리드 타임 30분 기준으로는 아직 대상이 아니다
  const soonDate = new Date(Date.now() + 40 * 60_000);
  const kst = new Date(soonDate.getTime() + 9 * 60 * 60_000); // 서울 기준 벽시계
  const isoDay = kst.toISOString().slice(0, 10);
  const hhmm = kst.toISOString().slice(11, 16);
  const dueItem = await api(A, 'POST', `/api/trips/${tripId}/items`, {
    title: '도래 알림 테스트',
    dayDate: isoDay,
    startTime: hhmm,
  });
  check('시각이 있는 일정 생성', dueItem.status === 201);

  const [beforeScan] = await sql`
    SELECT reminded_at IS NULL AS pending FROM itinerary_items WHERE id = ${dueItem.body.id}`;
  check('아직 알림 보내지 않은 상태', beforeScan.pending === true);

  const scan = await runReminderScan(A);
  check('도래 스캔 실행', scan.status === 200, JSON.stringify(scan.body));

  const [afterScan] = await sql`
    SELECT reminded_at IS NULL AS pending FROM itinerary_items WHERE id = ${dueItem.body.id}`;
  check(
    '리드 타임(30분)보다 먼 일정은 아직 표시되지 않는다',
    afterScan.pending === true,
    '40분 후 일정 · 대상 아님',
  );

  // 시각을 10분 뒤로 당기면 대상이 된다
  const near = new Date(Date.now() + 10 * 60_000 + 9 * 60 * 60_000);
  await api(A, 'PATCH', `/api/trips/${tripId}/items/${dueItem.body.id}`, {
    dayDate: near.toISOString().slice(0, 10),
    startTime: near.toISOString().slice(11, 16),
  });
  const scan2 = await runReminderScan(A);
  check('임박한 일정은 스캔 대상', scan2.body.scanned >= 1, JSON.stringify(scan2.body));
  const [afterScan2] = await sql`
    SELECT reminded_at IS NOT NULL AS done FROM itinerary_items WHERE id = ${dueItem.body.id}`;
  check('발송 표시가 남아 재발송되지 않는다', afterScan2.done === true);

  // 시각을 다시 바꾸면 표시가 풀려 다시 알린다
  await api(A, 'PATCH', `/api/trips/${tripId}/items/${dueItem.body.id}`, {
    startTime: '23:59',
  });
  const [reset] = await sql`
    SELECT reminded_at IS NULL AS pending FROM itinerary_items WHERE id = ${dueItem.body.id}`;
  check('시각을 바꾸면 다시 알릴 대상이 된다', reset.pending === true);

  await api(A, 'DELETE', `/api/trips/${tripId}/items/${dueItem.body.id}`);

  console.log('\n── 14. 나간 멤버 정리');
  // C 는 지출 분담 기록이 있으므로 나가는 것 자체가 막힌다 → 정산 흔적이 없는 멤버를 새로 만든다
  const [d] = await sql`
    INSERT INTO users (kakao_id, nickname) VALUES (-9004, '스모크D')
    RETURNING id, token_version`;
  testKakaoIds.push(-9004);
  const D = sessionCookie(d.id, d.token_version);

  const inviteD = await api(A, 'POST', `/api/trips/${tripId}/invites`, {});
  await api(D, 'POST', `/api/invites/${inviteD.body.token}/accept`, { displayName: '스모크D' });
  const leaveD = await api(D, 'DELETE', `/api/trips/${tripId}/members/${d.id}`);
  check('기록 없는 멤버는 나갈 수 있다', leaveD.status === 200);

  // ── 나간 멤버가 있는 상태에서 모든 화면을 실제로 렌더해 본다 ──
  const pages = [
    ['/', '내 여행'],
    [`/t/${tripId}`, '더보기'],
    [`/t/${tripId}/plan`, '일정'],
    [`/t/${tripId}/expense`, '지출'],
    [`/t/${tripId}/settle`, '정산'],
    [`/t/${tripId}/members`, '나간 멤버'],
    [`/t/${tripId}/pack`, '준비물'],
    [`/t/${tripId}/booking`, '예약'],
    [`/t/${tripId}/drink`, '모임'],
  ];
  for (const [path, needle] of pages) {
    const p = await page(A, path);
    const rendered = p.status === 200 && !p.crashed && p.html.includes(needle);
    check(
      `페이지 렌더 ${path.replace(tripId, '<trip>')}`,
      rendered,
      // 실패했을 때만 이유를 붙인다 (성공에 실패 문구가 붙으면 로그가 거짓말이 된다)
      rendered
        ? ''
        : p.status !== 200
          ? `status=${p.status}`
          : p.crashed
            ? '서버 예외 발생'
            : `"${needle}" 문구 없음`,
    );
  }
  const membersPage = await page(A, `/t/${tripId}/members`);
  check('나간 멤버 이름이 화면에 표시됨', membersPage.html.includes('스모크D'));

  // ── 관리 화면: 이름은 "관리", 여행 정보는 전원에게, 초대는 편집자까지 ──
  check('관리 화면 제목이 "관리"', membersPage.html.includes('>관리<'));
  check('상단 바 링크도 "관리" (계정 설정과 구분)', membersPage.html.includes('>관리</a>'));
  check('총무 화면에 여행 정보가 보인다', membersPage.html.includes('여행 정보'));
  check('총무 화면에 총무 넘기기 버튼이 있다', membersPage.html.includes('총무 넘기기'));
  {
    const editorView = await page(B, `/t/${tripId}/members`);
    check('편집자도 관리 화면 렌더 200', editorView.status === 200 && !editorView.crashed);
    check('편집자에게도 여행 정보가 보인다', editorView.html.includes('여행 정보'));
    check('편집자에게 기간·정산 단위가 보인다', editorView.html.includes('원 단위 정산'));
    check('편집자에게 수정 버튼은 없다', !editorView.html.includes('>수정<'));
    check('편집자에게 초대 링크 섹션이 있다', editorView.html.includes('초대 링크'));
    check('편집자에게 총무 넘기기 버튼은 없다', !editorView.html.includes('총무 넘기기'));
    check('편집자에게 여행 삭제 섹션은 없다', !editorView.html.includes('여행 영구 삭제'));

    await api(A, 'PATCH', `/api/trips/${tripId}/members/${b.id}`, { role: 'viewer' });
    const viewerView = await page(B, `/t/${tripId}/members`);
    check('보기 권한도 관리 화면 렌더 200', viewerView.status === 200 && !viewerView.crashed);
    check('보기 권한에게도 여행 정보가 보인다', viewerView.html.includes('여행 정보'));
    check('보기 권한에게 초대 링크 섹션은 없다', !viewerView.html.includes('초대 링크'));
    await api(A, 'PATCH', `/api/trips/${tripId}/members/${b.id}`, { role: 'editor' });
  }

  // 전역 설정 — 여행을 고르기 전에도 들어갈 수 있어야 한다
  const settings = await page(A, '/settings');
  check(
    '설정 화면 렌더',
    settings.status === 200 && !settings.crashed && settings.html.includes('모든 기기에서 로그아웃'),
    settings.status !== 200 ? `status=${settings.status}` : '',
  );
  check('설정에 알림 섹션이 있다', settings.html.includes('알림'));
  check('설정에 송금받을 계좌 섹션이 있다', settings.html.includes('송금받을 계좌'));
  check(
    '상단 바에 설정 링크가 있다',
    (await page(A, '/')).html.includes('/settings'),
  );
  /**
   * **공유 링크를 로그인 없이 여는 건 정상 경로다.** 정산 링크를 받은 사람은 대개
   * 로그인 안 된 상태로 누른다. 전에는 여행 화면 전부가 여기서 **500**
   * (`Application error: a server-side exception…`) 이었다 —
   * 페이지 렌더에는 `handler()` 래퍼가 없어서 `requireMember` 가 던진 HttpError 가
   * 그대로 올라갔기 때문이다. 화면에서 올바른 응답은 예외가 아니라 **이동**이다.
   */
  for (const seg of ['', '/plan', '/settle', '/expense', '/members', '/pack', '/booking', '/drink', '/map']) {
    const res = await fetch(`${BASE}/t/${tripId}${seg}`, { redirect: 'manual' });
    const ok = res.status === 307 || res.status === 302;
    const location = res.headers.get('location') ?? '';
    check(
      `비로그인 여행 화면 ${seg || '(홈)'} → 로그인으로 이동 (500 아님)`,
      ok && location.includes('/login'),
      ok ? '' : `status=${res.status}`,
    );
    if (ok) {
      /**
       * 로그인 후 그 여행으로 돌아와야 한다. **정확한 하위 경로까지는 보장하지 않는다** —
       * 레이아웃이 먼저 리다이렉트하고 자식 경로를 모르기 때문이다(auth.ts 주석 참고).
       * 최소한 그 여행으로는 되돌아와야 한다.
       */
      check(
        `  └ next 로 그 여행 경로를 넘긴다`,
        decodeURIComponent(location).includes(`/t/${tripId}`),
        decodeURIComponent(location).slice(0, 90),
      );
    }
  }

  /**
   * 로그인했지만 멤버가 아니면 **404** 다. 403 을 주면 "그 여행이 있다" 는 뜻이 되어
   * tripId 대입 탐색의 단서가 된다. 500 이어도 안 된다.
   * (B 는 `drinkTripId` 의 멤버가 아니다 — A 혼자 만든 모임다)
   */
  if (drinkTripId) {
    const notMinePage = await page(B, `/t/${drinkTripId}/settle`);
    check('멤버 아닌 여행 화면은 404 (500·403 아님)', notMinePage.status === 404,
      `status=${notMinePage.status}`);
  }

  /**
   * 개인정보처리방침은 **로그인 없이** 열려야 한다 — 구글 플레이가 공개 URL 을 요구하고,
   * 앱을 지운 사람도 읽을 수 있어야 한다.
   */
  const privacyAnon = await page('', '/privacy');
  check('개인정보처리방침은 비로그인으로 열린다',
    privacyAnon.status === 200 && !privacyAnon.crashed, `status=${privacyAnon.status}`);
  check('  └ 삭제 요청 경로가 적혀 있다', privacyAnon.html.includes('삭제'));
  check('  └ 문의 이메일이 있다', privacyAnon.html.includes('mailto:'));
  check('랜딩에 개인정보처리방침 링크가 있다',
    (await page('', '/')).html.includes('/privacy'));

  /**
   * Digital Asset Links. 지문이 없으면 **404** 여야 한다 —
   * 빈 배열을 주면 크롬이 "검증했고 결과 없음" 으로 캐시해 TWA 가 주소창 모드로 굳는다.
   */
  const assetlinks = await fetch(`${BASE}/.well-known/assetlinks.json`);
  const configured = assetlinks.status === 200;
  check('assetlinks 는 미설정이면 404, 설정되면 200',
    configured || assetlinks.status === 404, `status=${assetlinks.status}`);
  if (configured) {
    const body = await assetlinks.json();
    const target = body?.[0]?.target;
    check('  └ 패키지명과 지문이 들어 있다',
      Boolean(target?.package_name) && Array.isArray(target?.sha256_cert_fingerprints)
        && target.sha256_cert_fingerprints.length > 0);
    /**
     * 패키지명은 **한 번 올리면 못 바꾼다.** 여기서 값이 달라지면 이미 배포된 앱의
     * 도메인 검증이 조용히 깨져 주소창 모드로 굳는다 → 확정값을 못 박는다.
     */
    check('  └ 패키지명이 확정값과 같다', target.package_name === 'kr.dhub.triphub',
      String(target.package_name));
    check('  └ 지문 형식이 SHA-256 이다',
      target.sha256_cert_fingerprints.every((f) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(f)));
    check('  └ no-store 가 아니다 (크롬이 캐시할 수 있어야 한다)',
      !(assetlinks.headers.get('cache-control') ?? '').includes('no-store'),
      String(assetlinks.headers.get('cache-control')));
  } else {
    console.log('    (TWA 환경변수 미설정 — 배포 시 설정하면 200 이 된다)');
  }

  /** 지원 URL — App Store Connect 필수 칸. 개인정보처리방침과 같은 조건(비로그인) */
  const supportAnon = await page('', '/support');
  check('고객 지원은 비로그인으로 열린다',
    supportAnon.status === 200 && !supportAnon.crashed, `status=${supportAnon.status}`);
  check('  └ 문의 이메일이 있다', supportAnon.html.includes('mailto:'));

  /**
   * Apple App Site Association. Team ID 가 없으면 **404** —
   * 빈 details 를 주면 애플 CDN 이 "연결 없음" 으로 캐시한다.
   */
  const aasa = await fetch(`${BASE}/.well-known/apple-app-site-association`);
  check('AASA 는 미설정이면 404, 설정되면 200',
    aasa.status === 200 || aasa.status === 404, `status=${aasa.status}`);
  if (aasa.status === 200) {
    check('  └ application/json 이다',
      (aasa.headers.get('content-type') ?? '').includes('application/json'),
      String(aasa.headers.get('content-type')));
    const appIds = (await aasa.json())?.applinks?.details?.[0]?.appIDs ?? [];
    /** 번들 ID 는 등록 후 못 바꾼다 — 값이 달라지면 Universal Link 가 조용히 사파리로 샌다 */
    check('  └ appID 가 <TeamID>.kr.dhub.triphub 이다',
      appIds.length === 1 && /^[A-Z0-9]{10}\.kr\.dhub\.triphub$/.test(appIds[0]), String(appIds));
  } else {
    console.log('    (APPLE_TEAM_ID 미설정 — 배포 시 설정하면 200 이 된다)');
  }

  /**
   * iOS 앱 카카오 로그인 교환 (`app-handoff.ts`). 위조·형식 오류 코드는 **세션 없이**
   * 로그인 화면으로 돌려보내야 한다. 정상 경로는 카카오 계정이 있어야 해서 여기서 못 본다.
   */
  const forgedHandoff = await fetch(
    `${BASE}/api/auth/kakao/app-complete?code=forgedHandoff&verifier=${'a'.repeat(43)}`,
    { redirect: 'manual' },
  );
  check('app-complete 는 위조 코드를 로그인 화면으로 돌려보낸다',
    forgedHandoff.status === 302 && (forgedHandoff.headers.get('location') ?? '').includes('/login?e='),
    `status=${forgedHandoff.status} location=${forgedHandoff.headers.get('location')}`);
  check('  └ 세션 쿠키를 주지 않는다',
    !(forgedHandoff.headers.get('set-cookie') ?? '').includes('th_session='));

  /**
   * Sign in with Apple (`server/apple.ts`). 정상 경로는 애플 계정이 있어야 해서 못 본다.
   * 여기서 보는 것은 **위조 토큰이 세션이 되지 않는 것**이다 — nonce 쿠키가 없으면 400,
   * nonce 를 받아도 서명이 없는 토큰이면 401.
   */
  const appleNoNonce = await fetch(`${BASE}/api/auth/apple/native`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identityToken: 'x'.repeat(40) }),
  });
  check('apple/native 는 nonce 없는 요청을 거부한다', appleNoNonce.status === 400,
    `status=${appleNoNonce.status}`);
  const appleNonce = await fetch(`${BASE}/api/auth/apple/nonce`, { method: 'POST' });
  const nonceCookie = (appleNonce.headers.get('set-cookie') ?? '').split(';')[0];
  const appleForged = await fetch(`${BASE}/api/auth/apple/native`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: nonceCookie },
    body: JSON.stringify({ identityToken: 'eyJhbGciOiJub25lIn0.eyJzdWIiOiJ4In0.' + 'x'.repeat(20) }),
  });
  check('apple/native 는 위조 신원 토큰을 거부한다',
    appleNonce.ok && nonceCookie.startsWith('th_apple_nonce=') && appleForged.status === 401,
    `nonce=${appleNonce.status} forged=${appleForged.status}`);
  check('  └ 세션 쿠키를 주지 않는다',
    !(appleForged.headers.get('set-cookie') ?? '').includes('th_session='));

  /** iOS 앱 알림 기기 등록 (0021) — 로그인 없이 등록할 수 없고, 모양이 틀린 토큰은 받지 않는다 */
  const apnsAnon = await fetch(`${BASE}/api/push/apns`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: 'a'.repeat(64) }),
  });
  check('push/apns 는 로그인 없이 등록하지 않는다', apnsAnon.status === 401, `status=${apnsAnon.status}`);
  const apnsBad = await fetch(`${BASE}/api/push/apns`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: 'not-a-token' }),
  });
  check('push/apns 는 모양이 틀린 토큰을 거부한다', apnsBad.status === 400, `status=${apnsBad.status}`);

  const settingsAnon = await page('', '/settings');
  check(
    '비로그인은 로그인 화면으로 보낸다',
    settingsAnon.status === 200 && settingsAnon.html.includes('카카오'),
  );

  // 모든 기기에서 로그아웃 = token_version 증가 → 기존 세션 전부 무효
  const [beforeVer] = await sql`SELECT token_version FROM users WHERE id = ${c.id}`;
  const logoutAll = await fetch(`${BASE}/api/auth/logout-all`, {
    method: 'POST',
    headers: { Cookie: C },
    redirect: 'manual',
  });
  check('모든 기기 로그아웃은 리다이렉트', logoutAll.status === 303);
  /**
   * 세션이 이미 없어도 **리다이렉트**여야 한다. 401 을 주면 form POST 라서
   * 브라우저가 `{"error":"로그인이 필요합니다"}` 를 화면에 그대로 띄운다
   * (운영 로그에 이 예외가 16번 쌓여 있었다). 로그아웃은 실패할 이유가 없는 동작이다.
   */
  const logoutAllAnon = await fetch(`${BASE}/api/auth/logout-all`, {
    method: 'POST',
    redirect: 'manual',
  });
  check('세션 없이 모든 기기 로그아웃도 리다이렉트 (401 아님)', logoutAllAnon.status === 303,
    `status=${logoutAllAnon.status}`);
  const logoutAnon = await fetch(`${BASE}/api/auth/logout`, {
    method: 'POST',
    redirect: 'manual',
  });
  check('세션 없이 로그아웃도 리다이렉트', logoutAnon.status === 303,
    `status=${logoutAnon.status}`);
  const [afterVer] = await sql`SELECT token_version FROM users WHERE id = ${c.id}`;
  check(
    'token_version 이 올라간다',
    afterVer.token_version === beforeVer.token_version + 1,
    `${beforeVer.token_version} → ${afterVer.token_version}`,
  );
  const staleSession = await api(C, 'GET', '/api/me');
  check('옛 세션 쿠키는 무효화된다', staleSession.body.user === null);
  // 이후 검사를 위해 C 의 쿠키를 새 버전으로 갱신한다
  const C2 = sessionCookie(c.id, afterVer.token_version);
  const revived = await api(C2, 'GET', '/api/me');
  check('새 버전 쿠키는 정상 동작', revived.body.user?.id === c.id);

  const byEditorPurge = await api(B, 'DELETE', `/api/trips/${tripId}/members/${d.id}/purge`);
  check('총무가 아니면 정리 불가 403', byEditorPurge.status === 403, byEditorPurge.body.error);

  const purgeSelf = await api(A, 'DELETE', `/api/trips/${tripId}/members/${owner.id}/purge`);
  check('자기 자신은 정리 불가', purgeSelf.status === 400, purgeSelf.body.error);

  const purgeActive = await api(A, 'DELETE', `/api/trips/${tripId}/members/${b.id}/purge`);
  check('참여 중인 멤버는 정리 대상이 아니다 404', purgeActive.status === 404);

  const purged = await api(A, 'DELETE', `/api/trips/${tripId}/members/${d.id}/purge`);
  check('기록 없는 나간 멤버 정리', purged.status === 200 && purged.body.left.length === 0);

  const [purgeRow] = await sql`
    SELECT count(*)::int n FROM trip_members
     WHERE trip_id = ${tripId} AND user_id = ${d.id}`;
  check('trip_members 행이 사라짐', purgeRow.n === 0);
  const [purgeAudit] = await sql`
    SELECT diff->>'displayName' AS name FROM audit_log
     WHERE trip_id = ${tripId} AND action = 'member.purge' LIMIT 1`;
  check('정리 이력에 표시명이 남는다', purgeAudit?.name === '스모크D', purgeAudit?.name);

  // 기록이 있는 사람은 나가기 자체가 막히므로, 강제로 left_at 만 채워 '정리 불가' 판정을 확인한다
  await sql`
    UPDATE trip_members SET left_at = now()
     WHERE trip_id = ${tripId} AND user_id = ${c.id}`;
  const purgeWithHistory = await api(A, 'DELETE', `/api/trips/${tripId}/members/${c.id}/purge`);
  check(
    '기록이 있으면 정리 거부 400',
    purgeWithHistory.status === 400 && /기록이 남아 있어/.test(purgeWithHistory.body.error ?? ''),
    purgeWithHistory.body.error?.slice(0, 70),
  );
  await sql`
    UPDATE trip_members SET left_at = NULL
     WHERE trip_id = ${tripId} AND user_id = ${c.id}`;

  console.log('\n── 15. 보관 / 여행 삭제 (총무 전용)');
  const archive = await api(A, 'PATCH', `/api/trips/${tripId}`, { archived: true });
  check('보관 처리', archive.status === 200 && archive.body.archivedAt !== null);
  const unarchive = await api(A, 'PATCH', `/api/trips/${tripId}`, { archived: false });
  check('보관 해제', unarchive.status === 200 && unarchive.body.archivedAt === null);

  const byEditor = await api(B, 'DELETE', `/api/trips/${tripId}`, {
    confirmName: '스모크 테스트 여행',
  });
  check('총무가 아니면 삭제 불가 403', byEditor.status === 403, byEditor.body.error);

  const wrongName = await api(A, 'DELETE', `/api/trips/${tripId}`, { confirmName: '아무거나' });
  check('이름이 다르면 삭제 거부 400', wrongName.status === 400, wrongName.body.error);

  const noName = await api(A, 'DELETE', `/api/trips/${tripId}`, { confirmName: '' });
  check('이름 없이 삭제 거부 400', noName.status === 400);

  const stillThere = await api(A, 'GET', `/api/trips/${tripId}`);
  check('거부된 삭제 시도 후에도 여행은 그대로', stillThere.status === 200);

  const deleted = await api(A, 'DELETE', `/api/trips/${tripId}`, {
    confirmName: '스모크 테스트 여행',
  });
  check('이름이 맞으면 삭제', deleted.status === 200);

  const gone = await api(A, 'GET', `/api/trips/${tripId}`);
  check('삭제 후 접근 불가 404', gone.status === 404);

  const [cascade] = await sql`
    SELECT
      (SELECT count(*) FROM expenses WHERE trip_id = ${tripId})::int expenses,
      (SELECT count(*) FROM expense_shares s
         WHERE NOT EXISTS (SELECT 1 FROM expenses e WHERE e.id = s.expense_id))::int orphan_shares,
      (SELECT count(*) FROM trip_members WHERE trip_id = ${tripId})::int members,
      (SELECT count(*) FROM settlements WHERE trip_id = ${tripId})::int settlements,
      (SELECT count(*) FROM itinerary_items WHERE trip_id = ${tripId})::int items,
      (SELECT count(*) FROM invites WHERE trip_id = ${tripId})::int invites`;
  check(
    'CASCADE 로 하위 데이터가 모두 정리됨',
    Object.values(cascade).every((v) => v === 0),
    JSON.stringify(cascade),
  );

  const [auditLeft] = await sql`
    SELECT count(*)::int n FROM audit_log
     WHERE trip_id = ${tripId} AND action = 'trip.delete'`;
  check('삭제 감사 기록은 남는다 (audit_log 는 FK 없음)', auditLeft.n === 1);
  // tripId 는 그대로 둔다 — finally 에서 살아남은 audit_log 를 지워야 기준선이 복구된다.
  // trips 재삭제는 no-op 이라 문제 없다.
  console.log('\n── 15-1. 계정 삭제');
  {
    /**
     * 구글 플레이는 계정을 만들 수 있는 앱에 **인앱 삭제**를 요구한다.
     * 그런데 이 앱의 계정 삭제는 단순 DELETE 가 아니다 — `users.id` 를 19곳이 참조하고,
     * 그중 지출·분담·정산은 **다른 사람의 정산 근거**다.
     * 그래서 "로그인을 끊고 개인정보를 지운다" 로 정의했고, 그 규칙을 여기서 못 박는다.
     *
     * **자체 데이터로 검사한다.** 앞 섹션의 여행·멤버 상태에 얽히면 검사가 조용히
     * 무의미해진다 — 처음에는 여행이 이미 삭제된 뒤에 돌아서 미리보기가 빈 배열이었다.
     */
    const [e] = await sql`
      INSERT INTO users (kakao_id, nickname, bank_name, account_no)
      VALUES (-9005, '스모크E', '국민', '9999999999') RETURNING id, token_version`;
    testKakaoIds.push(-9005);
    const E = sessionCookie(e.id, e.token_version);

    // T2: E 가 유일한 총무이고 다른 멤버(A)가 있다 + E 에게 분담 기록이 있다
    const [t2] = await sql`
      INSERT INTO trips (name, created_by) VALUES ('스모크 계정삭제 공동', ${e.id}) RETURNING id`;
    // T3: E 혼자인 여행 → 통째로 사라져야 한다
    const [t3] = await sql`
      INSERT INTO trips (name, created_by) VALUES ('스모크 계정삭제 단독', ${e.id}) RETURNING id`;
    extraTripIds.push(t2.id, t3.id);
    extraUserIds.push(e.id);

    await sql`
      INSERT INTO trip_members (trip_id, user_id, role, display_name) VALUES
        (${t2.id}, ${e.id}, 'owner', '스모크E'),
        (${t2.id}, ${owner.id}, 'editor', '스모크A'),
        (${t3.id}, ${e.id}, 'owner', '스모크E')`;

    await sql.begin(async (tx) => {
      const [exp] = await tx`
        INSERT INTO expenses (trip_id, title, amount, amount_base, payer_user_id, created_by)
        VALUES (${t2.id}, '계정삭제 검증 지출', 10000, 10000, ${owner.id}, ${owner.id})
        RETURNING id`;
      await tx`
        INSERT INTO expense_payers (expense_id, user_id, paid_amount)
        VALUES (${exp.id}, ${owner.id}, 10000)`;
      await tx`
        INSERT INTO expense_shares (expense_id, user_id, share_amount) VALUES
          (${exp.id}, ${owner.id}, 5000), (${exp.id}, ${e.id}, 5000)`;
    });

    const preview = await api(E, 'GET', '/api/me/deletion');
    check('삭제 미리보기 200', preview.status === 200, preview.body.error);
    check('  └ 혼자인 여행은 통째로 사라진다고 알려준다',
      Boolean(preview.body.tripsToDelete?.some((t) => t.id === t3.id)),
      JSON.stringify(preview.body.tripsToDelete));
    check('  └ 총무가 나뿐인 여행은 막힌다고 알려준다',
      Boolean(preview.body.blockedTrips?.some((t) => t.id === t2.id)),
      JSON.stringify(preview.body.blockedTrips));

    // 되돌릴 수 없는 동작이므로 닉네임 확인 없이는 실행되지 않는다
    const wrongName = await api(E, 'DELETE', '/api/me', { confirmName: '아무거나' });
    check('닉네임이 틀리면 400', wrongName.status === 400, wrongName.body.error);

    // 총무가 나뿐인 여행이 있으면 거부 — 지우고 나면 그 여행을 관리할 사람이 없다
    const blocked = await api(E, 'DELETE', '/api/me', { confirmName: '스모크E' });
    check('총무가 나뿐인 여행이 있으면 삭제 거부',
      blocked.status === 400 && /총무/.test(blocked.body.error ?? ''), blocked.body.error);
    const [alive] = await sql`SELECT deleted_at FROM users WHERE id = ${e.id}`;
    check('  └ 거부된 뒤에도 계정은 그대로', alive.deleted_at === null);

    // 총무를 넘기면 진행된다
    await sql`
      UPDATE trip_members SET role = 'owner' WHERE trip_id = ${t2.id} AND user_id = ${owner.id}`;
    await sql`
      UPDATE trip_members SET role = 'editor' WHERE trip_id = ${t2.id} AND user_id = ${e.id}`;

    const [sharesBefore] = await sql`
      SELECT count(*)::int n FROM expense_shares s JOIN expenses x ON x.id = s.expense_id
       WHERE x.trip_id = ${t2.id} AND s.user_id = ${e.id}`;

    const gone = await api(E, 'DELETE', '/api/me', { confirmName: '스모크E' });
    check('총무를 넘긴 뒤에는 삭제된다', gone.status === 200, gone.body.error);
    check('  └ 혼자인 여행이 함께 삭제된다', gone.body.deletedTrips === 1,
      String(gone.body.deletedTrips));

    const [after] = await sql`
      SELECT kakao_id, nickname, avatar_url, bank_name, account_no, token_version,
             deleted_at IS NOT NULL AS deleted FROM users WHERE id = ${e.id}`;
    check('  └ 카카오 연결이 끊긴다 (kakao_id NULL)', after.kakao_id === null,
      String(after.kakao_id));
    check('  └ 닉네임·사진·계좌가 지워진다',
      after.nickname === '탈퇴한 사용자' && after.avatar_url === null
        && after.bank_name === null && after.account_no === null,
      `${after.nickname} bank=${after.bank_name}`);
    check('  └ deleted_at 이 찍힌다', after.deleted === true);
    check('  └ token_version 이 올라가 세션이 끊긴다',
      Number(after.token_version) > Number(e.token_version),
      `${e.token_version} → ${after.token_version}`);

    const oldCookie = await api(E, 'GET', '/api/me');
    check('  └ 기존 쿠키는 무효 (로그인 상태 아님)', oldCookie.body.user === null);

    const [t3gone] = await sql`SELECT count(*)::int n FROM trips WHERE id = ${t3.id}`;
    check('혼자인 여행은 실제로 사라진다', t3gone.n === 0);

    /**
     * **가장 중요한 검사**: 남의 정산 근거가 남아야 한다.
     * 이게 깨지면 다른 멤버의 정산표가 `?` 가 되고 금액 합계가 무너진다.
     */
    const [sharesAfter] = await sql`
      SELECT count(*)::int n FROM expense_shares s JOIN expenses x ON x.id = s.expense_id
       WHERE x.trip_id = ${t2.id} AND s.user_id = ${e.id}`;
    check('분담 기록은 남는다 (남의 정산 근거)',
      sharesAfter.n === sharesBefore.n && sharesAfter.n > 0,
      `${sharesBefore.n} → ${sharesAfter.n}`);

    const [nameAfter] = await sql`
      SELECT display_name, left_at IS NOT NULL AS "left" FROM trip_members
       WHERE trip_id = ${t2.id} AND user_id = ${e.id}`;
    check('여행 내 표시명은 남고 나간 처리된다',
      nameAfter?.display_name === '스모크E' && nameAfter.left === true,
      `${nameAfter?.display_name} left=${nameAfter?.left}`);

    // 남은 멤버 화면이 계속 계산돼야 한다 (A 가 이제 T2 의 총무다)
    const settle = await api(A, 'GET', `/api/trips/${t2.id}/settlement`);
    check('남은 멤버의 정산이 계속 계산된다', settle.status === 200, settle.body.error);
    check('  └ 순잔액 총합은 여전히 0',
      settle.body.members.reduce((s, m) => s + m.net, 0) === 0);
    const settlePage = await page(A, `/t/${t2.id}/settle`);
    check('  └ 정산 화면도 깨지지 않는다', settlePage.status === 200 && !settlePage.crashed,
      `status=${settlePage.status}`);

    const [subs] = await sql`
      SELECT (SELECT count(*)::int FROM push_subscriptions WHERE user_id = ${e.id}) AS subs,
             (SELECT count(*)::int FROM notification_prefs WHERE user_id = ${e.id}) AS prefs`;
    check('알림 구독·설정이 지워진다', subs.subs === 0 && subs.prefs === 0);

    const twice = await api(E, 'DELETE', '/api/me', { confirmName: '스모크E' });
    check('이미 삭제된 계정은 다시 못 지운다', twice.status === 401 || twice.status === 400,
      `status=${twice.status}`);

    /**
     * 같은 카카오로 다시 로그인하면 **새 계정**이 만들어져야 한다 —
     * 지운 계정이 되살아나면 삭제가 아니다 (`kakao_id` 가 NULL 이라 매칭되지 않는다).
     */
    const [resurrect] = await sql`SELECT count(*)::int n FROM users WHERE kakao_id = -9005`;
    check('지운 계정은 카카오 회원번호로 더 이상 찾히지 않는다', resurrect.n === 0);
  }

  /* ────────────────────────────────────────────────────────────── */
  console.log('\n── 15-2. 이메일·비밀번호 로그인 (0013)');
  {
    /**
     * 매 실행마다 다른 주소를 쓴다 — 같은 주소면 이전 실행의 잔여물과 충돌하고,
     * 그 충돌이 "중복 거부" 검사를 거짓 통과시킨다.
     * `.invalid` 는 RFC 2606 예약 TLD 라 실제 주소가 아니다.
     */
    const mail = `smoke-${Date.now()}@triphub.invalid`;
    const pw = 'smoke-xkvbmqwtzr-9';
    const raw = (path, body, cookie) =>
      fetch(`${BASE}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
        body: JSON.stringify(body),
        redirect: 'manual',
      });

    const short = await raw('/api/auth/signup', {
      email: mail, password: 'short1', nickname: '스모크메일', agreedToTerms: true,
    });
    check('짧은 비밀번호는 400', short.status === 400, `status=${short.status}`);

    const noAgree = await raw('/api/auth/signup', {
      email: mail, password: pw, nickname: '스모크메일', agreedToTerms: false,
    });
    check('약관 미동의는 400 (기본 동의 처리 없음)', noAgree.status === 400, `status=${noAgree.status}`);

    const signup = await raw('/api/auth/signup', {
      email: mail, password: pw, nickname: '스모크메일', agreedToTerms: true,
    });
    check('이메일 가입 201', signup.status === 201, `status=${signup.status}`);
    const signupCookie = (signup.headers.get('set-cookie') ?? '').split(';')[0];
    check('가입 직후 세션 쿠키가 내려온다', signupCookie.startsWith('th_session='));

    const me = await fetch(`${BASE}/api/me`, { headers: { Cookie: signupCookie } });
    const meBody = await me.json();
    check('가입 계정으로 /api/me 가 열린다', meBody.user?.nickname === '스모크메일',
      meBody.user?.nickname ?? 'null');

    /**
     * **정리 목록에 id 를 넣어 둔다.** 아래에서 이 계정을 탈퇴시키는데, 탈퇴하면
     * `email`·`kakao_id` 가 모두 NULL 이 되어 정리 조건(`purgeSmokeLeftovers`)에
     * 걸리지 않는다 — 그대로 두면 **실행마다 익명화된 행이 하나씩 쌓인다.**
     * (실제로 두 번 쌓였다: 15 → 16 → 17)
     */
    if (meBody.user?.id) extraUserIds.push(meBody.user.id);

    /* ──────────────── 메일 확인 (0014) ──────────────── */

    const signupBody = await signup.json();
    /**
     * **예약 도메인(`.invalid`)으로는 메일을 보내지 않는다.**
     *
     * 이게 이 블록에서 가장 중요한 검사다. 보내면 매 실행마다 하드 반송 1건이
     * 쌓이고, 반송이 쌓이면 발송 평판이 깎여 **진짜 사용자 메일이 스팸함으로 간다.**
     * 테스트가 운영 발송 평판을 깎는 구조는 만들지 않는다 (`lib/mail-address.ts`).
     */
    check('가입 응답이 메일 발송 여부를 알려준다', typeof signupBody.mailed === 'boolean',
      `mailed=${signupBody.mailed}`);
    check('예약 도메인(.invalid)으로는 메일을 보내지 않는다', signupBody.mailed === false,
      `mailed=${signupBody.mailed}`);

    const [fresh] = await sql`
      SELECT email_verified_at FROM users WHERE email = ${mail} AND deleted_at IS NULL`;
    check('가입 직후는 미확인 상태다', fresh?.email_verified_at === null,
      String(fresh?.email_verified_at));

    /** 메일은 못 보냈지만 **토큰은 발급돼야 한다** — 재발송 한도 계산의 근거다 */
    const [issued] = await sql`
      SELECT count(*)::int AS n FROM email_verifications
       WHERE email = ${mail} AND consumed_at IS NULL AND invalidated_at IS NULL`;
    check('확인 토큰이 발급된다 (발송 실패와 무관하게)', issued.n === 1, `살아있는 토큰 ${issued.n}개`);

    const vStatus = await fetch(`${BASE}/api/me/email-verification`, {
      headers: { Cookie: signupCookie },
    });
    const vBody = await vStatus.json();
    check('확인 상태 조회 200', vStatus.status === 200, `status=${vStatus.status}`);
    check('  └ 미확인으로 보고한다', vBody.verified === false, `verified=${vBody.verified}`);
    check('  └ 방금 보냈으므로 재발송이 막혀 있다', vBody.canSend === false, `canSend=${vBody.canSend}`);
    /**
     * **발송 수단이 실제로 켜져 있는가.**
     *
     * 위의 `mailed=false` 만으로는 "예약 도메인이라 안 보냈다" 와 "토큰이 없어서
     * 못 보냈다" 를 구분할 수 없다 — 둘 다 `false` 다. 토큰이 빠진 채로 배포되면
     * **진짜 사용자의 확인 메일이 조용히 안 나가고**, 아무 오류도 보이지 않는다.
     * 그 상태를 잡는 검사는 이것뿐이다.
     */
    check('  └ 메일 발송 수단이 설정돼 있다 (POSTMARK_SERVER_TOKEN)',
      vBody.mailerEnabled === true, `mailerEnabled=${vBody.mailerEnabled}`);

    /** 쿨다운(60초)은 **서버가** 판정한다 — 화면이 따로 세면 기준이 두 벌이 된다 */
    const tooSoon = await fetch(`${BASE}/api/me/email-verification`, {
      method: 'POST', headers: { Cookie: signupCookie },
    });
    check('쿨다운 중 재발송은 429', tooSoon.status === 429, `status=${tooSoon.status}`);

    /**
     * **미확인 주소에는 재설정 메일을 보내지 않는다** (0015).
     *
     * 이 계정은 지금 미확인이다. 그런데 응답은 **확인된 계정과 똑같아야** 한다 —
     * 다르게 답하면 "이 주소는 가입돼 있고 확인까지 끝났다" 를 알려주는 셈이다.
     * 그래서 응답(200)이 아니라 **토큰이 생기지 않았다**는 사실로 검사한다.
     */
    /**
     * ── 확인 전에는 **쓰기가 막힌다** (운영자 결정 — `assertEmailVerified`) ──
     *
     * `0014` 는 "막지 않고 알리기만" 이었다. 사용자가 직접 써 보고 "인증 전에는
     * 여행 만들기 같은 기능을 못 쓰게 해 달라" 고 해서 바꿨다.
     *
     * 여기서 확인해야 하는 것은 **막힌다**는 사실과 **빠져나올 길은 열려 있다**는
     * 사실 둘 다다. 후자가 막히면 사용자가 계정에 갇힌다.
     */
    const lockedCreate = await fetch(`${BASE}/api/trips`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: signupCookie },
      body: JSON.stringify({ name: '잠금테스트', baseCurrency: 'KRW', roundingUnit: 1 }),
    });
    const lockedBody = await lockedCreate.json();
    check('확인 전에는 여행 만들기가 403', lockedCreate.status === 403,
      `status=${lockedCreate.status}`);
    check('  └ 이유를 문구로 알려준다', /이메일 확인/.test(lockedBody.error ?? ''),
      lockedBody.error ?? '');
    const [noTrip] = await sql`SELECT count(*)::int AS n FROM trips WHERE name = '잠금테스트'`;
    check('  └ 여행이 만들어지지 않는다', noTrip.n === 0, `${noTrip.n}건`);

    /** 읽기는 막지 않는다 — 아무것도 안 보이면 무엇을 확인하라는 건지 알 수 없다 */
    const lockedRead = await fetch(`${BASE}/api/trips`, { headers: { Cookie: signupCookie } });
    check('  └ 읽기(목록 조회)는 막지 않는다', lockedRead.status === 200,
      `status=${lockedRead.status}`);
    /** 잠긴 상태에서 빠져나오는 길 — 확인 메일 재발송은 막히면 안 된다 */
    const lockedStatus = await fetch(`${BASE}/api/me/email-verification`, {
      headers: { Cookie: signupCookie },
    });
    check('  └ 확인 상태 조회는 막지 않는다 (빠져나올 길)', lockedStatus.status === 200,
      `status=${lockedStatus.status}`);
    /** 홈 화면이 **왜 못 만드는지** 를 적어야 한다 — 눌러보고 알게 하면 안 된다 */
    const lockedHome = await fetch(`${BASE}/`, { headers: { Cookie: signupCookie } });
    const lockedHomeHtml = await lockedHome.text();
    check('  └ 홈이 만들기 잠금 이유를 적는다',
      /이메일 확인을 끝내면 만들 수 있습니다/.test(lockedHomeHtml));

    const resetUnverified = await raw('/api/auth/password-reset', { email: mail });
    check('미확인 주소의 재설정 요청도 200 (계정 상태를 숨긴다)',
      resetUnverified.status === 200, `status=${resetUnverified.status}`);
    const [noReset] = await sql`
      SELECT count(*)::int AS n FROM password_resets WHERE email = ${mail}`;
    check('  └ 미확인 주소에는 토큰을 만들지 않는다', noReset.n === 0, `토큰 ${noReset.n}개`);

    const badToken = await raw('/api/auth/verify-email', { token: 'not-a-real-token-value-xyz' });
    check('없는 토큰은 404', badToken.status === 404, `status=${badToken.status}`);

    /**
     * 확인 흐름을 끝까지 돌린다.
     *
     * 원본 토큰은 **어디에도 저장되지 않으므로**(SHA-256 해시만 남는다) 발급된 것을
     * 꺼내 쓸 수 없다. 그래서 **우리가 아는 토큰의 해시를 직접 심고** 공개 API 로
     * 확인한다 — 소비 경로는 운영 코드 그대로 지나간다. 운영 코드에 테스트용
     * 뒷문(토큰을 응답에 담는 등)을 만들지 않기 위한 방법이다.
     */
    const myToken = `smoke-${randomBytes(24).toString('base64url')}`;
    const myHash = createHash('sha256').update(myToken, 'utf8').digest('hex');
    const [owner] = await sql`SELECT id FROM users WHERE email = ${mail} AND deleted_at IS NULL`;
    // 살아있는 토큰은 계정당 하나뿐이다 → 기존 것을 먼저 죽인다 (운영 코드와 같은 순서)
    await sql`UPDATE email_verifications SET invalidated_at = now()
               WHERE user_id = ${owner.id} AND consumed_at IS NULL AND invalidated_at IS NULL`;
    await sql`INSERT INTO email_verifications (user_id, email, token_hash, expires_at)
              VALUES (${owner.id}, ${mail}, ${myHash}, now() + interval '1 day')`;

    /**
     * **페이지를 여는 것만으로는 확인되지 않아야 한다.**
     *
     * 메일 보안 검사기(Outlook SafeLinks·백신·메신저 미리보기)가 링크를 먼저 열어
     * 본다. GET 에서 소비하면 사용자가 누르기 전에 토큰이 쓰여서, 정작 사용자는
     * "이미 사용된 링크" 를 본다 — 가장 흔한 실제 고장이다.
     */
    const verifyPage = await fetch(`${BASE}/verify-email?token=${encodeURIComponent(myToken)}`);
    const verifyHtml = await verifyPage.text();
    check('확인 페이지가 열린다', verifyPage.status === 200, `status=${verifyPage.status}`);
    check('  └ 누를 버튼이 있다', /이메일 확인하기/.test(verifyHtml));
    const [stillLive] = await sql`
      SELECT consumed_at FROM email_verifications WHERE token_hash = ${myHash}`;
    check('  └ 페이지를 열어도 토큰이 소비되지 않는다 (메일 검사기 방어)',
      stillLive?.consumed_at === null, String(stillLive?.consumed_at));

    const confirmed = await raw('/api/auth/verify-email', { token: myToken });
    const confirmedBody = await confirmed.json();
    check('토큰으로 확인하면 200', confirmed.status === 200, `status=${confirmed.status}`);
    check('  └ 확인된 주소를 돌려준다', confirmedBody.email === mail, confirmedBody.email ?? 'null');

    const [verified] = await sql`
      SELECT email_verified_at FROM users WHERE id = ${owner.id}`;
    check('  └ DB 에 확인 시각이 기록된다', verified?.email_verified_at !== null);
    const [used] = await sql`
      SELECT consumed_at FROM email_verifications WHERE token_hash = ${myHash}`;
    check('  └ 토큰이 사용 처리된다', used?.consumed_at !== null);

    /**
     * **확인이 끝나면 잠금이 풀려야 한다.** 막는 것만 검사하면 "영원히 막혀 있는"
     * 버그를 못 잡는다 — 그게 더 나쁜 고장이다.
     */
    const unlocked = await fetch(`${BASE}/api/trips`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: signupCookie },
      body: JSON.stringify({ name: '잠금해제테스트', baseCurrency: 'KRW', roundingUnit: 1 }),
    });
    check('확인 후에는 여행 만들기가 된다', unlocked.status === 201, `status=${unlocked.status}`);
    const unlockedBody = await unlocked.json().catch(() => ({}));
    if (unlockedBody.id) extraTripIds.push(unlockedBody.id);

    /** 같은 링크를 다시 누르면 — 할 일이 없다고 말해야 한다 (다시 받으라고 하면 안 된다) */
    const replay = await raw('/api/auth/verify-email', { token: myToken });
    const replayBody = await replay.json();
    check('같은 토큰 재사용은 410', replay.status === 410, `status=${replay.status}`);
    check('  └ "이미 확인" 이라고 알려준다 (재발송을 권하지 않는다)',
      /이미 확인/.test(replayBody.error ?? ''), replayBody.error ?? '');

    /** 만료 토큰 — 생성 시각도 과거로 둬야 `expires_at > created_at` 을 지킨다 */
    const oldToken = `smoke-${randomBytes(24).toString('base64url')}`;
    const oldHash = createHash('sha256').update(oldToken, 'utf8').digest('hex');
    await sql`INSERT INTO email_verifications (user_id, email, token_hash, created_at, expires_at)
              VALUES (${owner.id}, ${mail}, ${oldHash},
                      now() - interval '2 days', now() - interval '1 day')`;
    const expired = await raw('/api/auth/verify-email', { token: oldToken });
    const expiredBody = await expired.json();
    check('만료된 토큰은 410', expired.status === 410, `status=${expired.status}`);
    check('  └ 만료라고 알려준다 (새로 받으면 된다)',
      /만료/.test(expiredBody.error ?? ''), expiredBody.error ?? '');

    const afterVerify = await fetch(`${BASE}/api/me/email-verification`, {
      headers: { Cookie: signupCookie },
    });
    const afterBody = await afterVerify.json();
    check('확인 후에는 확인됨으로 보고한다', afterBody.verified === true,
      `verified=${afterBody.verified}`);
    /** 확인이 끝난 계정에 확인 메일을 또 보낼 이유가 없다 */
    const resendDone = await fetch(`${BASE}/api/me/email-verification`, {
      method: 'POST', headers: { Cookie: signupCookie },
    });
    check('확인된 계정의 재발송은 409', resendDone.status === 409, `status=${resendDone.status}`);

    const noTokenPage = await fetch(`${BASE}/verify-email`);
    const noTokenHtml = await noTokenPage.text();
    check('토큰 없이 확인 페이지를 열면 안내가 나온다',
      noTokenPage.status === 200 && /올바르지 않습니다/.test(noTokenHtml),
      `status=${noTokenPage.status}`);

    const dup = await raw('/api/auth/signup', {
      email: mail, password: pw, nickname: '중복', agreedToTerms: true,
    });
    const dupBody = await dup.json();
    check('같은 이메일 재가입 거부', dup.status === 409, `status=${dup.status}`);
    check('중복이라고 알려주지 않는다 (계정 열거 방지)',
      !/이미|가입돼|존재/.test(dupBody.error ?? ''), dupBody.error ?? '');

    const wrongPw = await raw('/api/auth/login', { email: mail, password: `${pw}x` });
    const wrongPwBody = await wrongPw.json();
    check('틀린 비밀번호는 401', wrongPw.status === 401, `status=${wrongPw.status}`);

    const noUser = await raw('/api/auth/login', {
      email: `nobody-${Date.now()}@triphub.invalid`, password: pw,
    });
    const noUserBody = await noUser.json();
    check('없는 이메일도 401', noUser.status === 401, `status=${noUser.status}`);
    /** 두 실패가 **같은 문구**여야 한다 — 다르면 이메일 존재를 알려주는 신호가 된다 */
    check('두 실패 문구가 동일하다 (어느 쪽이 틀렸는지 숨긴다)',
      wrongPwBody.error === noUserBody.error, `${wrongPwBody.error} / ${noUserBody.error}`);

    const login = await raw('/api/auth/login', { email: mail, password: pw });
    check('올바른 자격증명은 200', login.status === 200, `status=${login.status}`);
    const loginCookie = (login.headers.get('set-cookie') ?? '').split(';')[0];
    check('로그인 세션 쿠키가 내려온다', loginCookie.startsWith('th_session='));

    /** 대소문자가 달라도 같은 계정이다 (저장은 소문자, DB CHECK 가 강제) */
    const upper = await raw('/api/auth/login', { email: mail.toUpperCase(), password: pw });
    check('대문자 이메일로도 로그인된다', upper.status === 200, `status=${upper.status}`);

    const methods = await fetch(`${BASE}/api/me/password`, { headers: { Cookie: loginCookie } });
    const methodsBody = await methods.json();
    check('로그인 수단 조회 200', methods.status === 200);
    check('  └ 비밀번호 있음 · 카카오 없음',
      methodsBody.password === true && methodsBody.kakao === false,
      `pw=${methodsBody.password} kakao=${methodsBody.kakao}`);
    check('  └ 이메일을 돌려준다', methodsBody.email === mail, methodsBody.email ?? 'null');

    const noCurrent = await fetch(`${BASE}/api/me/password`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: loginCookie },
      body: JSON.stringify({ password: 'another-xkvbmqwtzr-1' }),
    });
    check('현재 비밀번호 없이 변경하면 400 (세션 탈취 방어)',
      noCurrent.status === 400, `status=${noCurrent.status}`);

    const newPw = 'smoke-qzdjfhrptw-7';
    const changed = await fetch(`${BASE}/api/me/password`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: loginCookie },
      body: JSON.stringify({ password: newPw, currentPassword: pw }),
    });
    check('현재 비밀번호와 함께 변경하면 200', changed.status === 200, `status=${changed.status}`);
    const rotated = (changed.headers.get('set-cookie') ?? '').split(';')[0];
    check('변경 후 새 쿠키를 내려준다 (요청한 기기는 유지)', rotated.startsWith('th_session='));

    /**
     * `token_version` 이 올라가 **다른 기기 세션이 끊긴다.** 가입 때 받은 쿠키가
     * 바로 그 "다른 기기" 다 — 그게 계속 통하면 비밀번호를 바꾼 의미가 없다.
     */
    const oldSession = await fetch(`${BASE}/api/me`, { headers: { Cookie: signupCookie } });
    const oldBody = await oldSession.json();
    check('변경 전 세션은 무효화된다 (다른 기기 로그아웃)', oldBody.user === null,
      oldBody.user ? '아직 유효' : 'null');

    const oldPwLogin = await raw('/api/auth/login', { email: mail, password: pw });
    check('옛 비밀번호로는 로그인 안 된다', oldPwLogin.status === 401, `status=${oldPwLogin.status}`);
    const newPwLogin = await raw('/api/auth/login', { email: mail, password: newPw });
    check('새 비밀번호로 로그인된다', newPwLogin.status === 200, `status=${newPwLogin.status}`);
    const finalCookie = (newPwLogin.headers.get('set-cookie') ?? '').split(';')[0];

    const del = await fetch(`${BASE}/api/me`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Cookie: finalCookie },
      body: JSON.stringify({ confirmName: '스모크메일' }),
    });
    check('이메일 계정 탈퇴 200', del.status === 200, `status=${del.status}`);

    const afterDelete = await raw('/api/auth/login', { email: mail, password: newPw });
    check('탈퇴 후에는 비밀번호로도 못 들어온다',
      afterDelete.status === 401, `status=${afterDelete.status}`);

    const [gone] = await sql`
      SELECT email, password_hash FROM users
       WHERE nickname = '탈퇴한 사용자' AND deleted_at IS NOT NULL
       ORDER BY deleted_at DESC LIMIT 1`;
    check('  └ 이메일·비밀번호가 DB 에서 비워진다',
      gone?.email === null && gone?.password_hash === null,
      `email=${gone?.email} pw=${gone?.password_hash}`);

    /** 재가입이 가능해야 한다 — 전역 UNIQUE 였으면 그 주소는 영원히 못 쓴다 */
    const reSignup = await raw('/api/auth/signup', {
      email: mail, password: newPw, nickname: '재가입', agreedToTerms: true,
    });
    check('탈퇴한 주소로 재가입 가능', reSignup.status === 201, `status=${reSignup.status}`);
    const reCookie = (reSignup.headers.get('set-cookie') ?? '').split(';')[0];

    /* ──────────────── 비밀번호 재설정 (0015) ──────────────── */

    /**
     * 재가입한 계정으로 재설정 흐름을 돌린다. 앞의 계정은 이미 탈퇴시켰고,
     * 재설정은 **비밀번호를 바꿔 모든 세션을 끊으므로** 위의 검사들 뒤에 둬야 한다.
     *
     * 확인 상태는 SQL 로 직접 만든다 — 확인 경로는 위에서 이미 끝까지 검사했고,
     * 여기서 보려는 것은 **확인된 계정에서 재설정이 되는가** 다.
     */
    const [resetUser] = await sql`
      SELECT id FROM users WHERE email = ${mail} AND deleted_at IS NULL`;
    await sql`UPDATE users SET email_verified_at = now() WHERE id = ${resetUser.id}`;

    const askReset = await raw('/api/auth/password-reset', { email: mail });
    const askBody = await askReset.json();
    check('재설정 요청 200', askReset.status === 200, `status=${askReset.status}`);
    /** 문구가 "가입된 주소라면" 으로 조건부여야 한다 — 단정하면 존재를 알려준다 */
    check('  └ 가입 여부를 단정하지 않는 문구', /가입된 주소/.test(askBody.message ?? ''),
      askBody.message ?? '');

    const [reset1] = await sql`
      SELECT token_hash FROM password_resets
       WHERE user_id = ${resetUser.id} AND consumed_at IS NULL AND invalidated_at IS NULL`;
    check('  └ 확인된 주소에는 토큰이 발급된다', reset1 !== undefined);

    /**
     * 쿨다운 중 다시 요청해도 **429 가 아니라 200** 이어야 한다.
     * 429 는 "그 주소에 계정이 있다" 는 뜻이 된다 — 없는 주소는 한도에 걸릴 일이 없다.
     */
    const askAgain = await raw('/api/auth/password-reset', { email: mail });
    check('쿨다운 중 재요청도 200 (429 로 존재를 알려주지 않는다)',
      askAgain.status === 200, `status=${askAgain.status}`);
    const [reset2] = await sql`
      SELECT token_hash FROM password_resets
       WHERE user_id = ${resetUser.id} AND consumed_at IS NULL AND invalidated_at IS NULL`;
    check('  └ 토큰이 새로 발급되지는 않는다 (쿨다운)',
      reset2?.token_hash === reset1?.token_hash);

    const askUnknown = await raw('/api/auth/password-reset', {
      email: `nosuch-${Date.now()}@triphub.invalid`,
    });
    check('없는 주소의 재설정 요청도 200', askUnknown.status === 200, `status=${askUnknown.status}`);

    /** 우리가 아는 토큰을 심어 공개 API 로 끝까지 돌린다 (운영 코드에 뒷문을 두지 않는다) */
    const resetToken = `smoke-${randomBytes(24).toString('base64url')}`;
    const resetHash = createHash('sha256').update(resetToken, 'utf8').digest('hex');
    await sql`UPDATE password_resets SET invalidated_at = now()
               WHERE user_id = ${resetUser.id} AND consumed_at IS NULL AND invalidated_at IS NULL`;
    await sql`INSERT INTO password_resets (user_id, email, token_hash, expires_at)
              VALUES (${resetUser.id}, ${mail}, ${resetHash}, now() + interval '1 hour')`;

    const resetPage = await fetch(`${BASE}/reset-password?token=${encodeURIComponent(resetToken)}`);
    const resetHtml = await resetPage.text();
    check('재설정 페이지가 열린다', resetPage.status === 200, `status=${resetPage.status}`);
    check('  └ 새 비밀번호 입력이 있다', /비밀번호 바꾸기/.test(resetHtml));
    /** 모든 기기 로그아웃은 **누르기 전에** 알려야 한다 */
    check('  └ 모든 기기 로그아웃을 미리 알린다', /모든 기기/.test(resetHtml));

    const deadPage = await fetch(`${BASE}/reset-password?token=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa`);
    const deadHtml = await deadPage.text();
    check('죽은 링크는 입력 전에 알려준다',
      deadPage.status === 200 && /쓸 수 없습니다/.test(deadHtml) && !/비밀번호 바꾸기/.test(deadHtml),
      `status=${deadPage.status}`);

    /**
     * **길이 규칙이 재설정에도 적용된다.** 가입은 10자 이상인데 재설정만 짧은 값을
     * 받아주면, 재설정이 비밀번호 정책을 우회하는 경로가 된다.
     *
     * "약한 비밀번호" 는 **거부 대상이 아니다** — 전부 막으면 기억 못 하는 값을 만들고
     * 결국 어딘가에 적어둔다(`password-strength.ts`). 등급은 안내로만 쓴다.
     */
    const shortReset = await raw('/api/auth/password-reset/confirm', {
      token: resetToken, password: 'short',
    });
    check('재설정도 10자 미만을 거부한다', shortReset.status === 400, `status=${shortReset.status}`);
    const [survived] = await sql`
      SELECT consumed_at FROM password_resets WHERE token_hash = ${resetHash}`;
    /** 거부된 요청이 **토큰을 태워버리면 안 된다** — 사용자는 다시 입력하면 되어야 한다 */
    check('  └ 거부된 요청은 토큰을 소비하지 않는다', survived?.consumed_at === null,
      String(survived?.consumed_at));

    const resetPw = 'smoke-rjvbdlqwzx-3';
    const didReset = await raw('/api/auth/password-reset/confirm', {
      token: resetToken, password: resetPw,
    });
    const didBody = await didReset.json();
    check('토큰으로 비밀번호를 바꾼다', didReset.status === 200, `status=${didReset.status}`);
    check('  └ 어느 주소인지 돌려준다', didBody.email === mail, didBody.email ?? 'null');

    /**
     * **모든 기기에서 로그아웃**돼야 한다. 재설정을 하는 이유 중 하나가 "누가 내
     * 계정에 들어왔다" 이고, 그때 다른 기기 세션이 살아 있으면 의미가 없다.
     */
    const afterReset = await fetch(`${BASE}/api/me`, { headers: { Cookie: reCookie } });
    const afterResetBody = await afterReset.json();
    check('  └ 기존 세션이 전부 끊긴다', afterResetBody.user === null,
      afterResetBody.user ? '아직 유효' : 'null');

    const newLogin = await raw('/api/auth/login', { email: mail, password: resetPw });
    check('  └ 새 비밀번호로 로그인된다', newLogin.status === 200, `status=${newLogin.status}`);
    const resetCookie = (newLogin.headers.get('set-cookie') ?? '').split(';')[0];

    const replayReset = await raw('/api/auth/password-reset/confirm', {
      token: resetToken, password: 'smoke-another-pw-91',
    });
    check('같은 재설정 토큰 재사용은 410', replayReset.status === 410, `status=${replayReset.status}`);

    /**
     * **설정에서 비밀번호를 바꾸면 살아있는 재설정 링크가 죽어야 한다.**
     *
     * 안 죽이면: 공격자가 재설정을 요청해 둔다 → 주인이 눈치채고 비밀번호를 바꾼다
     * → **공격자의 링크가 아직 살아 있어서** 그걸로 다시 바꿔 계정을 가져간다.
     * 주인이 할 수 있는 조치를 무력화하는 경로다.
     */
    const pendingToken = `smoke-${randomBytes(24).toString('base64url')}`;
    const pendingHash = createHash('sha256').update(pendingToken, 'utf8').digest('hex');
    await sql`INSERT INTO password_resets (user_id, email, token_hash, expires_at)
              VALUES (${resetUser.id}, ${mail}, ${pendingHash}, now() + interval '1 hour')`;
    const selfChange = await fetch(`${BASE}/api/me/password`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: resetCookie },
      body: JSON.stringify({ password: 'smoke-pwchange-7731', currentPassword: resetPw }),
    });
    check('설정에서 비밀번호 변경 200', selfChange.status === 200, `status=${selfChange.status}`);
    const [killed] = await sql`
      SELECT invalidated_at FROM password_resets WHERE token_hash = ${pendingHash}`;
    check('  └ 대기 중인 재설정 링크가 무효화된다', killed?.invalidated_at !== null,
      String(killed?.invalidated_at));
    const useKilled = await raw('/api/auth/password-reset/confirm', {
      token: pendingToken, password: 'smoke-takeover-4412',
    });
    check('  └ 그 링크로는 비밀번호를 바꿀 수 없다', useKilled.status === 410,
      `status=${useKilled.status}`);

    const forgotPage = await fetch(`${BASE}/forgot-password`);
    const forgotHtml = await forgotPage.text();
    check('비밀번호 찾기 화면이 열린다', forgotPage.status === 200, `status=${forgotPage.status}`);
    /** 확인된 주소만 받는다는 조건을 **누르기 전에** 적어야 한다 */
    check('  └ 확인된 주소만 가능하다고 미리 알린다',
      /확인을 끝낸 주소/.test(forgotHtml) || /확인된 주소/.test(forgotHtml));
    check('  └ 카카오 가입자를 위한 안내가 있다', /카카오로 시작하셨다면/.test(forgotHtml));

    const signupPage = await fetch(`${BASE}/signup`);
    const signupHtml = await signupPage.text();
    check('가입 화면이 열린다 (비로그인)', signupPage.status === 200);
    /**
     * **복구의 전제 조건을 가입 화면에서 알려야 한다.**
     *
     * 전에는 "재설정 메일이 없다" 를 알렸고 그게 사실이었다(`0013`). 이제는 있지만
     * **확인된 주소에만** 보낸다(`0015`) — 확인 메일을 미뤄 둔 사람이 비밀번호를
     * 잊은 뒤에 알게 되면 늦는다. 그래서 검사 대상이 "없다는 안내" 에서
     * "확인이 필요하다는 안내" 로 바뀌었다.
     */
    check('  └ 확인 메일을 열어야 한다고 미리 알린다', /확인 메일을 꼭 열어/.test(signupHtml));
    check('  └ 재설정이 확인된 주소에만 간다고 알린다', /확인된 주소에만/.test(signupHtml));
    check('  └ 복구 경로(카카오 연결)를 안내한다', /카카오 연결/.test(signupHtml));
    /** 입력 전에 "이 주소로 확인 메일이 간다" 를 알려야 한다 (아무 주소나 적지 않게) */
    check('  └ 이메일 칸에 확인 메일 발송을 적는다', /확인 메일<\/strong>이 갑니다/.test(signupHtml));

    /**
     * **고른 방법이 곧바로 그 인증으로 이어져야 한다** (`sign-in-buttons.tsx`).
     *
     * 전에는 랜딩의 `카카오로 시작하기` 가 `/login` 으로 가서 같은 선택지를 한 번 더
     * 골라야 했고, 이메일 폼도 그 화면에 접혀 있었다 (사용자 지적). 그 다음 단계로
     * **소셜은 원형 아이콘 한 줄, 이메일 폼은 첫 화면에 펼친 상태**가 됐다 (0024).
     * 이제 아무것도 "고르지" 않는다 — 누르면 바로 그 인증이고, 이메일은 이미 열려 있다.
     *
     * 문구 대신 `aria-label` 을 본다. 버튼에 글자가 없으므로 **보조기기용 이름이 곧
     * 그 버튼의 이름**이고, 그게 빠지면 아이콘만 있는 버튼은 아무것도 아닌 원이 된다.
     */
    const loginPage = await fetch(`${BASE}/login?next=${encodeURIComponent('/i/abc')}`);
    const loginHtml = await loginPage.text();
    check('로그인 화면의 소셜 버튼에 접근성 이름이 있다',
      /aria-label="카카오로 계속하기"/.test(loginHtml));
    check('  └ 카카오 버튼이 인가 주소로 바로 가고 next 를 넘긴다',
      /href="\/api\/auth\/kakao\/start\?next=%2Fi%2Fabc"/.test(loginHtml));
    check('  └ 이메일 폼이 같은 화면에 펼쳐져 있다 (고르는 단계가 없다)',
      /type="email"/.test(loginHtml) && !/이메일로 계속하기/.test(loginHtml));
    check('  └ 간편 로그인 설명 접이식은 없앴다', !/무엇이 넘어가나요/.test(loginHtml));

    const emailPage = await fetch(`${BASE}/login/email`);
    const emailHtml = await emailPage.text();
    check('이메일 로그인 화면이 열린다', emailPage.status === 200, `status=${emailPage.status}`);
    check('  └ 폼이 처음부터 펼쳐져 있다 (이메일 칸이 있다)', /type="email"/.test(emailHtml));
    check('  └ 가입 링크가 있다', /이메일로 가입/.test(emailHtml) && /href="\/signup"/.test(emailHtml));
    check('  └ 비밀번호 찾기가 있다',
      /비밀번호를 잊으셨나요/.test(emailHtml) && /forgot-password/.test(emailHtml));
    check('  └ 다른 로그인 수단을 다시 보여주지 않는다',
      !/aria-label="카카오로 계속하기"/.test(emailHtml));

    /** 가입·재설정 모두 확인 칸이 있다 (사용자 요청) */
    check('가입 화면에 비밀번호 확인 칸이 있다', /비밀번호 확인/.test(signupHtml));

    /**
     * **켜진 프로바이더만 그려진다** (`server/oauth.ts` 의 `configuredProviders`).
     * 키가 없으면 버튼이 없어야 하고, 있으면 그 주소로 가야 한다 — 둘 중 어느 쪽인지는
     * 스모크가 환경을 보고 판단할 수 없으므로 **짝이 맞는지**만 본다.
     */
    /** `next` 없는 `/login` — 위 `loginHtml` 은 `?next=` 가 붙어 href 가 달라진다 */
    const loginPlainHtml = await (await fetch(`${BASE}/login`)).text();
    for (const provider of ['naver', 'google']) {
      const hasButton = new RegExp(`href="/api/auth/${provider}/start"`).test(loginPlainHtml);
      const startRes = await fetch(`${BASE}/api/auth/${provider}/start`, { redirect: 'manual' });
      const configured = startRes.status !== 404;
      check(`${provider} 버튼과 라우트가 같은 상태다 (${configured ? '켜짐' : '꺼짐'})`,
        hasButton === configured, `button=${hasButton} route=${startRes.status}`);
    }

    const welcome = await fetch(`${BASE}/welcome`, { redirect: 'manual' });
    check('온보딩은 비로그인이면 로그인으로 보낸다',
      welcome.status === 307 || welcome.status === 302, `status=${welcome.status}`);
  }

  /**
   * 구글 OAuth 브랜드 심사가 **실제로 반려한 네 가지**를 검사한다 (2026-12-11).
   *
   * 사람이 눈으로 보면 전부 괜찮아 보였던 것이 핵심이다 — 브랜드도 분명하고 방침도
   * 72KB 였다. 그런데 심사 도구가 보는 것은 **응답 본문과 메타 태그**뿐이고, 거기서는
   * 넷 다 틀려 있었다. 그래서 눈이 아니라 바이트로 확인한다.
   *
   * `curl` 과 같은 조건에서 본다: 자바스크립트를 실행하지 않고 SSR 결과만 읽는다.
   * 클라이언트에서 그려지는 글자는 심사자에게 없는 것과 같다.
   */
  console.log('\n── 16. 공개 소개 페이지 (구글 OAuth 브랜드 심사 조건)');
  {
    const landing = await fetch(`${BASE}/`);
    const landingHtml = await landing.text();
    check('첫 화면이 로그인 없이 열린다', landing.status === 200, `status=${landing.status}`);

    /**
     * **본문에 앱 이름이 로마자로 있어야 한다.** 구글 동의 화면의 앱 이름(`TripHub`)과
     * 대조되는 자리다. 반려 당시 `/` 본문에는 `TripHub` 가 **0회**였다 — 제목 태그에만
     * 있었고 보이는 글자는 `트립허브`, 로고는 `aria-hidden` SVG 였다.
     *
     * `<body>` 안쪽만 센다. `<title>`·`og:*` 는 심사자가 "홈페이지에 적힌 이름" 으로
     * 보지 않는다.
     */
    const landingBody = landingHtml.replace(/^[\s\S]*?<body[^>]*>/, '');
    check('  └ 본문에 앱 이름 "TripHub" 가 있다 (동의 화면과 같은 글자)',
      landingBody.includes('TripHub'));
    check('  └ 앱의 목적을 설명한다', /여행 일정을\s*<\/?strong>?\s*함께 짜고|함께 짜고/.test(landingBody)
      && /정산/.test(landingBody));

    /** 로그인 화면이 첫 화면을 **대신하지 않아야** 한다 — 반려 사유 그대로다 */
    check('  └ 첫 화면 자체가 로그인 폼이 아니다', !/type="password"/.test(landingBody));
    check('  └ 로그인은 링크로 간다', /href="\/login"/.test(landingBody));

    /**
     * **`index` 와 `follow` 둘 다 필요하다.** 심사 도구는 홈페이지에서 방침 링크를
     * 따라가 읽는데, 루트 레이아웃이 사이트 전체에 걸어 둔 `nofollow` 때문에 따라오지
     * 못해 "방침에 충분한 내용이 없다" 로 반려됐다. 내용이 아니라 접근 문제였다.
     */
    for (const [path, label] of [
      ['/', '첫 화면'],
      ['/privacy', '개인정보처리방침'],
      ['/support', '고객 지원'],
      ['/delete-account', '계정 삭제'],
    ]) {
      const res = await fetch(`${BASE}${path}`);
      const html = await res.text();
      const meta = /<meta name="robots" content="([^"]*)"/.exec(html)?.[1] ?? '(없음)';
      check(`  └ ${label}(${path})이 색인·추적 가능하다`,
        res.status === 200 && !/noindex/.test(meta) && !/nofollow/.test(meta),
        `status=${res.status} robots=${meta}`);
    }

    /** 반대쪽 — 로그인·여행 화면은 계속 막혀 있어야 한다 (기본값이 차단인지 확인) */
    const loginRobots = /<meta name="robots" content="([^"]*)"/.exec(
      await (await fetch(`${BASE}/login`)).text())?.[1] ?? '(없음)';
    check('  └ 로그인 화면은 색인하지 않는다', /noindex/.test(loginRobots), `robots=${loginRobots}`);

    check('첫 화면에 방침 링크가 있다', /href="\/privacy"/.test(landingBody));

    /**
     * 구글 API 서비스 사용자 데이터 정책이 요구하는 **제한적 사용** 문장과, 받는
     * 범위(`openid profile`)가 방침에 적혀 있는지 본다. `server/oauth.ts` 가 보내는
     * 범위와 문서가 어긋나면 그 자체가 반려 사유다.
     */
    const privacyHtml = await (await fetch(`${BASE}/privacy`)).text();
    check('방침에 구글 사용자 데이터 절이 있다', /구글 계정으로 로그인하면/.test(privacyHtml));
    check('  └ 요청하는 범위를 글자로 적는다',
      /openid/.test(privacyHtml) && /profile/.test(privacyHtml));
    check('  └ 제한적 사용 약속이 있다', /제한적 사용/.test(privacyHtml));
    check('  └ 이메일을 요청하지 않는다고 적는다', /이메일 주소를 요청하지 않습니다/.test(privacyHtml));
    check('  └ 연결 해제·삭제 방법을 적는다', /연결된 앱/.test(privacyHtml));

    /** 사이트맵이 공개 네 개를 가리키고, **운영 주소**로 적혀 있어야 한다 */
    const sitemapRes = await fetch(`${BASE}/sitemap.xml`);
    const sitemapXml = await sitemapRes.text();
    check('사이트맵이 열린다', sitemapRes.status === 200, `status=${sitemapRes.status}`);
    check('  └ 공개 페이지 네 개가 들어 있다',
      ['/privacy', '/support', '/delete-account'].every((p) => sitemapXml.includes(`${BASE}${p}`))
        && sitemapXml.includes(`<loc>${BASE}/</loc>`));
    /**
     * 윈도우에서 빌드해 NAS 로 옮기므로, 정적으로 구우면 **빌드 환경의 기본값**
     * (`http://localhost:3000`)이 운영 사이트에 박힌다 (`app/sitemap.ts` 주석).
     */
    check('  └ 빌드 환경의 localhost 가 섞이지 않았다', !/localhost/.test(sitemapXml));

    const robotsTxt = await (await fetch(`${BASE}/robots.txt`)).text();
    check('robots.txt 가 사이트맵을 가리킨다', robotsTxt.includes(`${BASE}/sitemap.xml`));
    /**
     * 클라우드플레어 관리형 `robots.txt` 가 AI 학습 크롤러 차단 목록을 **엣지에서
     * 덧붙인다.** 우리 파일이 그걸 대체해 버리면 조용히 사라지므로 확인한다
     * (`app/robots.ts` 주석).
     *
     * **운영 도메인에서만 검사한다.** 로컬에는 클라우드플레어가 없으니 그 목록도 없는 게
     * 맞다 — 거기서 실패시키면 "로컬 스모크는 원래 몇 개 실패한다" 를 배우게 되고,
     * 그러면 진짜 실패도 함께 묻힌다.
     */
    if (new URL(BASE).hostname.endsWith('d-hub.kr')) {
      check('  └ 클라우드플레어 AI 크롤러 차단이 남아 있다', /GPTBot/.test(robotsTxt),
        'app/robots.ts 가 관리형 내용을 대체했을 수 있다');
    } else {
      console.log('   (클라우드플레어 robots 검사는 운영 도메인에서만 — 건너뜀)');
    }
  }

  console.log('\n── 17. 심사용 로그인 (구글 플레이 심사자 경로)');
  {
    /**
     * 이 경로는 **아이디가 하나로 고정**돼 있어 비밀번호만 노리는 공격이 가능하다.
     * 그래서 확인할 것은 두 가지다.
     *  1) 환경변수가 없으면 **404** — 켜져 있는지조차 알려주지 않아야 한다
     *  2) 켜져 있으면 아무 자격증명으로는 **절대 통과하지 못한다**
     *
     * 실제 아이디·비밀번호는 스모크가 모른다(알 필요도 없다). 그래서 "통과하지 않는다" 만 본다.
     */
    const probe = (body) =>
      fetch(`${BASE}/api/auth/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        redirect: 'manual',
      });

    const res = await probe({ id: 'smoke-not-a-real-id', password: 'smoke-not-a-real-password' });
    const enabled = res.status !== 404;
    console.log(`   심사용 로그인: ${enabled ? '켜짐' : '꺼짐 (404)'}`);

    /**
     * 입구는 `/login/email` 맨 아래에만 있다 — 실제 이용자가 쓰지 않는 입구를 모두가
     * 보는 화면에 올려 두지 않는다.
     *
     * **그래서 거기까지 가는 길을 여기서 검사한다.** 앱에는 주소창이 없으므로 심사자가
     * 닿는 유일한 방법이 링크 세 개다 — `이메일로 새 계정 만들기` → `로그인` →
     * `심사용 로그인`. 하나만 끊겨도 심사자는 앱에 들어올 수 없고, 그건 거부 사유가 된다
     * (`docs/appstore-review-notes.md`, `deploy/play/app-access.md`).
     *
     * 1단계가 `/login` 이 아니라 `/signup` 인 이유: `/login` 에는 입구가 없고, 가입
     * 화면만 `/login/email` 을 직접 가리킨다 (`signup-form.tsx`).
     */
    const landingForReview = await (await fetch(`${BASE}/`)).text();
    check('첫 화면에 /signup 링크가 있다 (심사 경로 1/3)',
      /href="\/signup"/.test(landingForReview));
    const signupForReview = await (await fetch(`${BASE}/signup`)).text();
    check('  └ 가입 화면에 /login/email 링크가 있다 (2/3)',
      /href="\/login\/email"/.test(signupForReview));

    const emailLoginHtml = await (await fetch(`${BASE}/login/email`)).text();
    check(`  └ /login/email 의 심사용 입구가 설정과 맞다 (${enabled ? '있음' : '없음'})`,
      /심사용 로그인/.test(emailLoginHtml) === enabled);

    /** 첫 화면과 로그인 화면에는 **없어야** 한다 */
    check('첫 화면에는 심사용 입구가 없다', !/심사용 로그인/.test(landingForReview));
    check('로그인 화면에도 심사용 입구가 없다',
      !/심사용 로그인/.test(await (await fetch(`${BASE}/login`)).text()));

    if (!enabled) {
      check('꺼져 있으면 POST 가 404', res.status === 404, `status=${res.status}`);
    } else {
      check('틀린 자격증명은 401', res.status === 401, `status=${res.status}`);
      check(
        '실패 응답이 세션 쿠키를 주지 않는다',
        !/th_session=[^;]/.test(res.headers.get('set-cookie') ?? ''),
      );
      // 아이디가 맞는지 틀렸는지 구분해 주면 아이디를 먼저 맞추고 비밀번호만 공격할 수 있다
      const body = await res.json().catch(() => ({}));
      check(
        '오류 문구가 아이디/비밀번호 중 무엇이 틀렸는지 알려주지 않는다',
        typeof body.error === 'string' && !/아이디가|비밀번호가 틀/.test(body.error),
        `error=${body.error}`,
      );
    }

    const noBody = await fetch(`${BASE}/api/auth/review`, { method: 'POST' });
    check(
      '본문 없는 요청은 400 또는 404 (500 이 아니다)',
      noBody.status === 400 || noBody.status === 404,
      `status=${noBody.status}`,
    );

    const wrongMethod = await fetch(`${BASE}/api/auth/review`, { method: 'GET' });
    check('GET 은 허용되지 않는다', wrongMethod.status === 405 || wrongMethod.status === 404,
      `status=${wrongMethod.status}`);
  }

} catch (err) {
  bad('예외 발생', err?.message ?? String(err));
  if (err?.stack) console.log(err.stack.split('\n').slice(1, 4).join('\n'));
} finally {

  console.log('\n── 18. 정리');
  for (const id of [tripId, drinkTripId, ...extraTripIds]) {
    if (!id) continue;
    await sql`DELETE FROM audit_log WHERE trip_id = ${id}`;
    await sql`DELETE FROM trips WHERE id = ${id}`; // 하위 테이블은 CASCADE
  }
  // 계정 삭제 검사가 kakao_id 를 NULL 로 만들므로 id 목록을 함께 넘긴다
  await purgeSmokeLeftovers(extraUserIds);

  /**
   * **전역 카운트 증감으로 판정하지 않는다.**
   * 서비스가 운영 중이면 테스트가 도는 동안 실제 사용자가 지출을 넣는다(실제로 그런 일이 있었다).
   * 그러면 "증감 0" 은 우리 잔여물과 남의 정상 활동을 구분하지 못한다.
   * → **우리가 만든 것만** 이름을 지목해 사라졌는지 확인한다.
   */
  const scope = tripId ?? NO_UUID;
  const drinkScope = drinkTripId ?? '00000000-0000-0000-0000-000000000000';
  const [residue] = await sql`
    SELECT
      -- id 로도 확인한다: 계정 삭제 검사가 kakao_id 를 NULL 로 만들기 때문에
      -- kakao_id 조건만 보면 익명화된 잔여 행을 놓친다
      (SELECT count(*) FROM users
        WHERE kakao_id = ANY(${testKakaoIds})
           OR id = ANY(${extraUserIds.length > 0 ? extraUserIds : [NO_UUID]}))::int users,
      (SELECT count(*) FROM trips
        WHERE id = ANY(${extraTripIds.length > 0 ? extraTripIds : [NO_UUID]}))::int extra_trips,
      (SELECT count(*) FROM trips           WHERE id = ${drinkScope})::int drink_trips,
      (SELECT count(*) FROM drink_sessions   WHERE trip_id = ${drinkScope})::int drink_sessions,
      (SELECT count(*) FROM trips           WHERE id = ${scope})::int trips,
      (SELECT count(*) FROM trip_members    WHERE trip_id = ${scope})::int members,
      (SELECT count(*) FROM expenses        WHERE trip_id = ${scope})::int expenses,
      (SELECT count(*) FROM itinerary_items WHERE trip_id = ${scope})::int items,
      (SELECT count(*) FROM invites         WHERE trip_id = ${scope})::int invites,
      (SELECT count(*) FROM settlements     WHERE trip_id = ${scope})::int settlements,
      (SELECT count(*) FROM packing_items   WHERE trip_id = ${scope})::int packing,
      (SELECT count(*) FROM bookings        WHERE trip_id = ${scope})::int bookings,
      (SELECT count(*) FROM links           WHERE trip_id = ${scope})::int links,
      (SELECT count(*) FROM drink_sessions  WHERE trip_id = ${scope})::int drinks,
      -- 회비·모임통장 (0016). 계좌번호가 들어 있으므로 남으면 안 된다
      (SELECT count(*) FROM dues            WHERE trip_id = ${scope})::int dues,
      (SELECT count(*) FROM trip_pots       WHERE trip_id = ${scope})::int pots,
      (SELECT count(*) FROM audit_log       WHERE trip_id = ${scope})::int audits,
      (SELECT count(*) FROM push_subscriptions p
         WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.id = p.user_id))::int orphan_push,
      (SELECT count(*) FROM notification_prefs n
         WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.id = n.user_id))::int orphan_prefs,
      -- 확인 토큰에는 **이메일 주소가 들어 있다** (0014). 계정이 사라졌는데 남으면
      -- 지웠다고 한 주소가 그대로 남는다. CASCADE 가 걸려 있지만 확인은 따로 한다.
      (SELECT count(*) FROM email_verifications e
         WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.id = e.user_id))::int orphan_verifications,
      (SELECT count(*) FROM email_verifications
        WHERE email LIKE 'smoke-%@triphub.invalid')::int smoke_verifications,
      -- 재설정 토큰도 같다 (0015) — 계정이 사라졌는데 남으면 지웠다고 한 주소가 남는다
      (SELECT count(*) FROM password_resets p
         WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.id = p.user_id))::int orphan_resets,
      (SELECT count(*) FROM password_resets
        WHERE email LIKE 'smoke-%@triphub.invalid')::int smoke_resets`;

  const clean = Object.values(residue).every((v) => v === 0);
  check(
    '테스트 데이터 완전 삭제',
    clean,
    clean ? '잔여 0' : `잔여 ${JSON.stringify(residue)}`,
  );

  // 남의 데이터와 무관한 전역 불변식만 따로 본다
  const [orphans] = await sql`
    SELECT
      (SELECT count(*) FROM expense_shares s
        WHERE NOT EXISTS (SELECT 1 FROM expenses e WHERE e.id = s.expense_id))::int shares,
      (SELECT count(*) FROM trip_members m
        WHERE NOT EXISTS (SELECT 1 FROM trips t WHERE t.id = m.trip_id))::int members,
      -- 회비 쪽은 CASCADE 가 두 단(trips → dues → dues_members) 이어서 따로 본다
      (SELECT count(*) FROM dues d
        WHERE NOT EXISTS (SELECT 1 FROM trips t WHERE t.id = d.trip_id))::int dues,
      (SELECT count(*) FROM dues_members m
        WHERE NOT EXISTS (SELECT 1 FROM dues d WHERE d.id = m.dues_id))::int dues_members,
      (SELECT count(*) FROM trip_pots p
        WHERE NOT EXISTS (SELECT 1 FROM trips t WHERE t.id = p.trip_id))::int pots`;
  check(
    '고아 행 없음 (분담·멤버·회비)',
    Object.values(orphans).every((v) => v === 0),
    JSON.stringify(orphans),
  );

  const now = await countAll();
  console.log(
    `\n참고 — 현재 운영 데이터: 여행 ${now.trips}건 · 지출 ${now.expenses}건 · 사용자 ${now.users}명` +
      ` (시작 시점: ${before.trips}/${before.expenses}/${before.users})`,
  );

  console.log(`\n결과: ${pass} 통과 / ${fail} 실패\n`);
  await sql.end({ timeout: 5 });
  process.exit(fail === 0 ? 0 : 1);
}
