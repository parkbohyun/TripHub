/*
 * TripHub 서비스 워커 — 오프라인 읽기용.
 *
 * 정책
 *  1. `/_next/static/*` 와 아이콘: 캐시 우선 (내용이 바뀌면 파일명이 바뀌는 불변 자산)
 *  2. 화면(HTML): 네트워크 우선 → 실패 시 캐시 → 그것도 없으면 /offline
 *     여행 중 지하·기내에서 "마지막으로 본 일정과 정산"을 볼 수 있어야 한다.
 *  3. `/api/*`: 절대 캐시하지 않는다. 오래된 금액을 보여주는 건 안 보여주는 것보다 나쁘다.
 *  4. 로그아웃하면 화면 캐시를 전부 비운다 — 로그인 데이터가 기기에 남으면 안 된다.
 *
 * 캐시 이름에 버전을 박아두고, activate 에서 옛 버전을 지운다.
 */
const VERSION = 'v3'; // 캐시 이름 갱신 — 워커를 고치면 반드시 올린다
const STATIC_CACHE = `th-static-${VERSION}`;
const PAGE_CACHE = `th-pages-${VERSION}`;
const OFFLINE_URL = '/offline';

const PRECACHE = [OFFLINE_URL, '/icon-192.png', '/icon-512.png', '/apple-touch-icon.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      // 하나라도 실패하면 설치가 통째로 실패하므로 개별로 담는다
      .then((cache) => Promise.allSettled(PRECACHE.map((url) => cache.add(url))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('th-') && k !== STATIC_CACHE && k !== PAGE_CACHE)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

async function clearPageCache() {
  const keys = await caches.keys();
  await Promise.all(keys.filter((k) => k.startsWith('th-pages')).map((k) => caches.delete(k)));
}

self.addEventListener('message', (event) => {
  if (event.data?.type === 'clear-cache') event.waitUntil(clearPageCache());
});

/* ────────────────────────── 웹 푸시 ────────────────────────── */

self.addEventListener('push', (event) => {
  // 페이로드가 없거나 깨져 있어도 알림 자체는 띄운다 —
  // 브라우저는 push 를 받고 알림을 안 띄우면 "조용한 알림" 경고를 주고,
  // 반복되면 구독 권한을 회수한다.
  let data = { title: 'TripHub', body: '새 소식이 있습니다', url: '/' };
  try {
    if (event.data) data = { ...data, ...event.data.json() };
  } catch {
    /* 무시 */
  }

  event.waitUntil(
    (async () => {
      await self.registration.showNotification(data.title, {
        body: data.body,
        icon: '/icon-192.png',
        badge: '/favicon-32.png',
        // 같은 tag 끼리는 대체된다 — 정산 알림이 5개 쌓이면 오히려 안 읽는다
        tag: data.tag || 'triphub',
        renotify: true,
        data: { url: data.url || '/' },
      });
      await bumpBadge();
    })(),
  );
});

/**
 * 홈 화면 아이콘의 뱃지.
 *
 * **숫자를 세지 않는다.** 서비스 워커에는 "안 읽은 알림" 목록이 없다 — 알림은 tag 로 서로를
 * 대체하고, 사용자가 알림창에서 지운 것도 우리는 알 수 없다. 세는 척하면 아이콘에 `7` 이
 * 붙은 채로 영원히 남는다. 그래서 **점(개수 없는 뱃지)** 만 켠다: "볼 게 있다" 까지만 말한다.
 *
 * `setAppBadge()` 는 iOS 사파리에 없다. 지원하지 않으면 조용히 넘어간다 —
 * 뱃지는 부가 신호이고, 못 켠다고 알림 자체가 실패한 것은 아니다.
 */
async function bumpBadge() {
  try {
    if ('setAppBadge' in navigator) await navigator.setAppBadge();
  } catch {
    /* 권한·플랫폼 문제는 무시한다 */
  }
}

async function clearBadge() {
  try {
    if ('clearAppBadge' in navigator) await navigator.clearAppBadge();
  } catch {
    /* 무시 */
  }
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = event.notification.data?.url || '/';
  // 알림을 눌러 들어왔으면 본 것이다 — 아이콘의 점을 지운다
  event.waitUntil(clearBadge());

  event.waitUntil(
    (async () => {
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      // 이미 앱이 열려 있으면 새 창을 만들지 않고 그 창을 옮긴다
      for (const client of clients) {
        if (new URL(client.url).origin === self.location.origin) {
          await client.focus();
          if ('navigate' in client) await client.navigate(target);
          return;
        }
      }
      await self.clients.openWindow(target);
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (url.origin !== self.location.origin) return;

  // 로그아웃 응답을 받으면 기기에 남은 화면 캐시를 비운다
  if (request.method === 'POST' && url.pathname === '/api/auth/logout') {
    event.respondWith(fetch(request).then((res) => clearPageCache().then(() => res)));
    return;
  }

  if (request.method !== 'GET') return;

  // 금액·정산 데이터는 절대 캐시하지 않는다
  if (url.pathname.startsWith('/api/')) return;

  // 불변 자산: 캐시 우선
  if (url.pathname.startsWith('/_next/static/') || /\.(png|svg|ico|webmanifest)$/.test(url.pathname)) {
    event.respondWith(
      caches.match(request).then(
        (hit) =>
          hit ??
          fetch(request).then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(STATIC_CACHE).then((c) => c.put(request, copy));
            }
            return res;
          }),
      ),
    );
    return;
  }

  // 화면: 네트워크 우선, 끊기면 마지막으로 받은 화면
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(PAGE_CACHE).then((c) => c.put(request, copy));
          }
          return res;
        })
        .catch(async () => {
          const cached = await caches.match(request, { ignoreSearch: false });
          if (cached) return cached;
          const offline = await caches.match(OFFLINE_URL);
          return (
            offline ??
            new Response('오프라인입니다.', {
              status: 503,
              headers: { 'Content-Type': 'text/plain; charset=utf-8' },
            })
          );
        }),
    );
  }
});
