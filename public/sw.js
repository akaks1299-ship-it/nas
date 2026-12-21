/* 경남회관 NAS Service Worker
 *
 * 원칙
 * 1) 다른 오리진(Firebase Auth·Firestore, Google 로그인 팝업, OneDrive/Microsoft OAuth,
 *    Cloudflare Worker *.workers.dev, GitHub API, 폰트 CDN 등) 요청은 절대 가로채지 않는다.
 *    respondWith를 호출하지 않고 브라우저에 그대로 넘긴다.
 * 2) /nas/ 문서(navigation)는 네트워크 우선 — 배포하면 항상 최신 index.html이 뜨고,
 *    오프라인일 때만 캐시로 폴백한다.
 * 3) 새 버전은 skipWaiting + clients.claim 으로 즉시 적용한다.
 */

const CACHE_PREFIX = 'gyeongnam-nas-';
const CACHE_VERSION = 'v15';
const CACHE_NAME = `${CACHE_PREFIX}${CACHE_VERSION}`;
const BASE_PATH = '/nas/';

// 오프라인 최소 셸 (앱이 처음부터 완전히 동작하려면 로그인이 필요하므로 셸만 담는다)
const PRECACHE_URLS = [
  `${BASE_PATH}`,
  `${BASE_PATH}index.html`,
  `${BASE_PATH}manifest.webmanifest`,
  `${BASE_PATH}icon-192.png`,
  `${BASE_PATH}icon-512.png`,
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      // 개별 실패가 설치 자체를 막지 않게 한다(cache: 'reload'로 HTTP 캐시 우회).
      await Promise.allSettled(
        PRECACHE_URLS.map((url) => cache.add(new Request(url, { cache: 'reload' })))
      );
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

/** 요청을 캐시에 보관해도 되는지 (성공한 동일 오리진 기본 응답만) */
async function putInCache(request, response) {
  if (!response || !response.ok || response.type !== 'basic') return;
  const cache = await caches.open(CACHE_NAME);
  try {
    await cache.put(request, response.clone());
  } catch (error) {
    // 용량 초과 등 — 캐시 실패가 응답을 막지 않게 무시한다.
  }
}

async function networkFirst(request, fallbackUrl) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await fetch(request);
    await putInCache(request, response);
    return response;
  } catch (error) {
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;
    if (fallbackUrl) {
      const shell = await cache.match(fallbackUrl);
      if (shell) return shell;
    }
    throw error;
  }
}

async function staleWhileRevalidate(event) {
  const { request } = event;
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  const network = fetch(request)
    .then((response) => {
      void putInCache(request, response);
      return response;
    })
    .catch(() => undefined);

  if (cached) {
    event.waitUntil(network);
    return cached;
  }
  const response = await network;
  if (response) return response;
  throw new Error('offline');
}

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // GET 이외(POST·PUT 등)는 그대로 통과
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch (error) {
    return;
  }

  // 외부 도메인(Firebase, Google, Microsoft/OneDrive, workers.dev, CDN ...)은 가로채지 않는다.
  if (url.origin !== self.location.origin) return;

  // /nas/ 밖(같은 계정의 다른 GitHub Pages 프로젝트 등)도 건드리지 않는다.
  if (!url.pathname.startsWith(BASE_PATH)) return;

  // 서비스 워커 스크립트 자체, 부분 요청(Range), 분석/추적 쿼리는 손대지 않는다.
  if (url.pathname === `${BASE_PATH}sw.js`) return;
  if (request.headers.has('range')) return;

  // 문서(내비게이션)는 네트워크 우선 → 오프라인일 때만 셸 캐시
  if (request.mode === 'navigate' || request.destination === 'document') {
    event.respondWith(networkFirst(request, `${BASE_PATH}index.html`));
    return;
  }

  // 해시가 붙은 빌드 산출물·아이콘은 캐시 우선(백그라운드 갱신)
  if (url.pathname.startsWith(`${BASE_PATH}assets/`) || /\.(png|svg|ico|webmanifest)$/.test(url.pathname)) {
    event.respondWith(staleWhileRevalidate(event));
    return;
  }

  // 그 밖의 동일 오리진 GET 은 네트워크 우선
  event.respondWith(networkFirst(request));
});
