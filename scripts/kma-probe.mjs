#!/usr/bin/env node
/**
 * 기상청 API 진단 스크립트.
 *
 * 특보 응답은 열 순서·필드 이름을 문서 기억으로 단정하면 안 된다.
 * 이 스크립트로 **실제 응답을 눈으로 보고** 파서를 확정한다.
 *
 * 사용법
 *   node scripts/kma-probe.mjs                                    # 서울 기준
 *   node scripts/kma-probe.mjs --lat 38.0755 --lng 128.6191 --stn 105
 *
 * 인증키는 `.env.local`(로컬) 또는 NAS `.env` 의 `KMA_API_KEY` 를 읽는다.
 * 발급처(apihub / 공공데이터포털)는 키 모양으로 판별한다 — 실측 결과:
 *   apihub 키: 22자 영숫자 · `authKey` · 미신청 API 는 403 "활용신청이 필요한 API"
 *   포털  키: 44자 이상 · `serviceKey` · 다른 키를 넣으면 401 평문 `Unauthorized`
 */

import { readFileSync } from 'node:fs';

for (const file of ['.env.local', '/volume1/docker/triphub/.env']) {
  try {
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
      if (m && process.env[m[1]] === undefined) {
        process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
      }
    }
  } catch {
    // 파일이 없으면 넘어간다 (환경변수로 직접 줄 수도 있다)
  }
}

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};

const KEY = process.env.KMA_API_KEY?.trim();
if (!KEY) {
  console.error('KMA_API_KEY 가 없습니다. apihub.kma.go.kr 또는 data.go.kr 에서 발급해 .env 에 넣어주세요.');
  process.exit(1);
}

const APIHUB = KEY.length <= 32 && /^[A-Za-z0-9_-]+$/.test(KEY);
const mask = (t) => String(t).replaceAll(KEY, '***');

/* ── 격자 변환 (src/lib/kma-grid.ts 의 사본 — 시작할 때 기준값으로 자체 검증한다) ─── */
const RE = 6371.00877, GRID = 5.0, SLAT1 = 30.0, SLAT2 = 60.0;
const OLON = 126.0, OLAT = 38.0, XO = 43, YO = 136, DEGRAD = Math.PI / 180;
const re = RE / GRID, slat1 = SLAT1 * DEGRAD, slat2 = SLAT2 * DEGRAD;
const olon = OLON * DEGRAD, olat = OLAT * DEGRAD;
const sn =
  Math.log(Math.cos(slat1) / Math.cos(slat2)) /
  Math.log(Math.tan(Math.PI * 0.25 + slat2 * 0.5) / Math.tan(Math.PI * 0.25 + slat1 * 0.5));
const sf = (Math.tan(Math.PI * 0.25 + slat1 * 0.5) ** sn * Math.cos(slat1)) / sn;
const ro = (re * sf) / Math.tan(Math.PI * 0.25 + olat * 0.5) ** sn;

function toGrid(lat, lng) {
  const ra = (re * sf) / Math.tan(Math.PI * 0.25 + lat * DEGRAD * 0.5) ** sn;
  let theta = lng * DEGRAD - olon;
  if (theta > Math.PI) theta -= 2 * Math.PI;
  if (theta < -Math.PI) theta += 2 * Math.PI;
  theta *= sn;
  return {
    nx: Math.floor(ra * Math.sin(theta) + XO + 0.5),
    ny: Math.floor(ro - ra * Math.cos(theta) + YO + 0.5),
  };
}

// 사본이 본체와 어긋나면 진단 자체를 못 믿는다
const seoulGrid = toGrid(37.5665, 126.978);
if (seoulGrid.nx !== 60 || seoulGrid.ny !== 127) {
  console.error(`격자 변환 사본이 틀렸습니다: 서울 → ${seoulGrid.nx},${seoulGrid.ny} (기대 60,127)`);
  process.exit(1);
}

function baseSlot(nowMs) {
  const kst = new Date(nowMs + 9 * 60 * 60_000);
  const minutes = kst.getUTCHours() * 60 + kst.getUTCMinutes();
  const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, '');
  for (const h of [23, 20, 17, 14, 11, 8, 5, 2]) {
    if (minutes >= h * 60 + 15) {
      return { baseDate: ymd(kst), baseTime: `${String(h).padStart(2, '0')}00` };
    }
  }
  return { baseDate: ymd(new Date(kst.getTime() - 86_400_000)), baseTime: '2300' };
}

function fcstUrl(params) {
  const qs = new URLSearchParams(params).toString();
  if (APIHUB) {
    return `https://apihub.kma.go.kr/api/typ02/openApi/VilageFcstInfoService_2.0/getVilageFcst?${qs}&authKey=${KEY}`;
  }
  const k = /%[0-9A-Fa-f]{2}/.test(KEY) ? KEY : encodeURIComponent(KEY);
  return `https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0/getVilageFcst?serviceKey=${k}&${qs}`;
}

async function call(label, url) {
  console.log(`\n── ${label}`);
  console.log('   ' + mask(url));
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(12_000) });
    const text = await res.text();
    const head = text.trimStart();
    if (!head.startsWith('{') && !head.startsWith('[')) {
      console.log(`   HTTP ${res.status} · JSON 아님 (${text.length}바이트)`);
      console.log('   ' + mask(text.replace(/\s+/g, ' ').slice(0, 400)));
      return { text };
    }
    const data = JSON.parse(text);
    if (data.result?.status && data.result.status !== 200) {
      console.log(`   HTTP ${res.status} · apihub 오류: ${data.result.message}`);
      return null;
    }
    const h = data.response?.header;
    console.log(`   HTTP ${res.status} · resultCode=${h?.resultCode} (${h?.resultMsg})`);
    return { data };
  } catch (e) {
    console.log('   실패: ' + mask(e.message));
    return null;
  }
}

const lat = Number(arg('lat', '37.5665'));
const lng = Number(arg('lng', '126.978'));
const { nx, ny } = toGrid(lat, lng);
const { baseDate, baseTime } = baseSlot(Date.now());

console.log(`인증키 ${KEY.length}자 → ${APIHUB ? 'apihub.kma.go.kr (authKey)' : 'data.go.kr (serviceKey)'}`);
console.log(`좌표 ${lat},${lng} → 격자 ${nx},${ny}`);
console.log(`발표 시각 base_date=${baseDate} base_time=${baseTime}`);

/* ── 1. 단기예보 ─────────────────────────────────────────────────────────── */
const fcstRes = await call(
  '단기예보 getVilageFcst',
  fcstUrl({
    pageNo: '1',
    numOfRows: '1000',
    dataType: 'JSON',
    base_date: baseDate,
    base_time: baseTime,
    nx: String(nx),
    ny: String(ny),
  }),
);

const items = fcstRes?.data?.response?.body?.items?.item ?? [];
if (items.length) {
  console.log(`   item ${items.length}개 · totalCount=${fcstRes.data.response.body.totalCount}`);
  console.log('   카테고리: ' + [...new Set(items.map((i) => i.category))].join(' '));
  console.log('   샘플: ' + JSON.stringify(items.slice(0, 3)));

  // 하루 단위로 접어서 눈으로 확인 (src/lib/kma-fcst.ts 와 같은 규칙)
  const byDate = new Map();
  for (const it of items) {
    const a = byDate.get(it.fcstDate) ?? { pop: 0, tmn: null, tmx: null, temps: [], sky: null, pty: null };
    const n = Number(it.fcstValue);
    if (it.category === 'POP') a.pop = Math.max(a.pop, n);
    if (it.category === 'TMN') a.tmn = n;
    if (it.category === 'TMX') a.tmx = n;
    if (it.category === 'TMP') a.temps.push(n);
    if (it.category === 'SKY' && it.fcstTime === '1200') a.sky = it.fcstValue;
    if (it.category === 'PTY' && it.fcstValue !== '0' && !a.pty) a.pty = it.fcstValue;
    byDate.set(it.fcstDate, a);
  }
  for (const [date, a] of [...byDate.entries()].sort()) {
    const lo = a.tmn ?? (a.temps.length ? Math.min(...a.temps) : null);
    const hi = a.tmx ?? (a.temps.length ? Math.max(...a.temps) : null);
    console.log(`   ${date}  ${lo}~${hi}°  강수확률 ${a.pop}%  SKY=${a.sky} PTY=${a.pty ?? 0}`);
  }
}

/* ── 2. 특보 (apihub 전용: 현재 발효 중인 것만 준다) ────────────────────── */
if (APIHUB) {
  const warn = await call(
    '특보현황 wrn_now_data (help=1 → 헤더 포함)',
    `https://apihub.kma.go.kr/api/typ01/url/wrn_now_data.php?fe=f&tm=&disp=0&help=1&authKey=${KEY}`,
  );
  if (warn?.text) {
    console.log('\n   ── 원문 (파서는 이 헤더에서 열 위치를 읽는다) ──');
    for (const line of warn.text.split(/\r?\n/).slice(0, 40)) console.log('   | ' + mask(line));
  }
} else {
  console.log('\n── 특보: 포털 키로는 wrn_now_data 를 쓸 수 없다 → 특보 기능은 비활성으로 둔다');
}

console.log('\n끝. 특보 원문의 열 이름을 보고 src/lib/kma-warn.ts 의 파서를 확정한다.');
