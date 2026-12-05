#!/usr/bin/env node
/**
 * 카카오모빌리티 길찾기 API 가 이 키로 되는지 확인하는 진단 스크립트.
 *
 * 왜 필요한가: 이동 시간을 **직선거리로 추정**할지 **실제 경로로 받을지**가 이걸로 갈린다.
 * 기상청 때처럼 응답 모양을 추측해서 짜면 틀린다 — 먼저 실제로 불러보고 결정한다.
 *
 * 키는 절대 출력하지 않는다 (길이·앞뒤 몇 자만).
 *
 *   node scripts/directions-probe.mjs
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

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

const key = process.env.KAKAO_REST_API_KEY;
if (!key) {
  console.error('KAKAO_REST_API_KEY 가 없습니다.');
  process.exit(1);
}
console.log(`키: ${key.length}자 (${key.slice(0, 4)}…${key.slice(-2)})`);

/** 경복궁 → 남산서울타워 (좌표는 공개된 지점, 결과를 눈으로 검증할 수 있다) */
const ORIGIN = { name: '경복궁', lng: 126.977, lat: 37.5796 };
const DEST = { name: '남산서울타워', lng: 126.9883, lat: 37.5512 };

const url = new URL('https://apis-navi.kakaomobility.com/v1/directions');
url.searchParams.set('origin', `${ORIGIN.lng},${ORIGIN.lat}`);
url.searchParams.set('destination', `${DEST.lng},${DEST.lat}`);

console.log(`\n요청: ${ORIGIN.name} → ${DEST.name}`);
console.log(`  ${url.pathname}?${url.searchParams.toString()}`);

try {
  const res = await fetch(url, {
    headers: { Authorization: `KakaoAK ${key}` },
    signal: AbortSignal.timeout(10_000),
  });
  const text = await res.text();
  console.log(`\nHTTP ${res.status} ${res.statusText}`);
  console.log(`content-type: ${res.headers.get('content-type')}`);

  let data;
  try {
    data = JSON.parse(text);
  } catch {
    console.log('\n본문(앞 500자):');
    console.log(text.slice(0, 500));
    process.exit(res.ok ? 0 : 1);
  }

  const route = data?.routes?.[0];
  if (route?.summary) {
    const { distance, duration } = route.summary;
    console.log('\n✓ 실제 경로 응답을 받았다');
    console.log(`  result_code : ${route.result_code} (${route.result_msg})`);
    console.log(`  거리        : ${distance} m (${(distance / 1000).toFixed(1)} km)`);
    console.log(`  소요        : ${duration} 초 (${Math.round(duration / 60)} 분)`);
    console.log(`  summary 키  : ${Object.keys(route.summary).join(', ')}`);
    console.log(`  route 키    : ${Object.keys(route).join(', ')}`);
  } else {
    console.log('\n예상한 모양이 아니다 — 응답 전체:');
    console.log(JSON.stringify(data, null, 1).slice(0, 1200));
  }
} catch (err) {
  console.error(`\n실패: ${err?.name ?? ''} ${err?.message ?? err}`);
  process.exitCode = 1;
}
