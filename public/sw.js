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
const CACHE_VERSION = 'v51.12.29';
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

function extractAssetUrls(text) {
  const urls = new Set();
  const pattern = /(?:src|href)=["']([^"']+)["']|["']((?:\/nas\/)?assets\/[A-Za-z0-9._/-]+)["']/g;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    const raw = match[1] || match[2];
    if (!raw) continue;
    try {
      const url = new URL(raw, `${self.location.origin}${BASE_PATH}`);
      if (url.origin === self.location.origin && url.pathname.startsWith(`${BASE_PATH}assets/`)) {
        urls.add(url.href);
      }
    } catch (error) {
      // 해석할 수 없는 주소는 precache 대상에서 제외한다.
    }
  }
  return urls;
}

async function precacheShell(cache) {
  const urls = new Set(PRECACHE_URLS.map((url) => new URL(url, self.location.origin).href));

  // index.html이 가리키는 해시 JS/CSS까지 설치 시점에 함께 담아야
  // 설치 직후 오프라인으로 열어도 셸이 완성된다.
  try {
    const indexUrl = `${BASE_PATH}index.html`;
    const response = await fetch(new Request(indexUrl, { cache: 'reload' }));
    if (response.ok) {
      const html = await response.clone().text();
      await cache.put(indexUrl, response.clone());
      await cache.put(BASE_PATH, response.clone());
      for (const assetUrl of extractAssetUrls(html)) urls.add(assetUrl);
    }
  } catch (error) {
    // 오프라인 설치 등 — 아래 개별 precache 시도만으로 계속 진행한다.
  }

  // 개별 실패가 설치 자체를 막지 않게 한다(cache: 'reload'로 HTTP 캐시 우회).
  await Promise.allSettled(
    [...urls].map((url) => cache.add(new Request(url, { cache: 'reload' })))
  );
}

/**
 * 같은 캐시 이름 안에서 더 이상 index.html(및 그 JS)이 참조하지 않는
 * 옛 해시 자산을 지운다. 동적 import 청크는 메인 JS 본문에서 찾아 보존한다.
 */
async function pruneStaleAssets(cache) {
  try {
    const indexResponse = await cache.match(`${BASE_PATH}index.html`);
    if (!indexResponse) return;
    const currentAssets = extractAssetUrls(await indexResponse.clone().text());
    if (currentAssets.size === 0) return;

    for (const assetUrl of [...currentAssets]) {
      if (!assetUrl.endsWith('.js')) continue;
      const scriptResponse = await cache.match(assetUrl);
      if (!scriptResponse) continue;
      const scriptText = await scriptResponse.clone().text();
      for (const referenced of extractAssetUrls(scriptText)) currentAssets.add(referenced);
      // Vite 동적 import는 파일명만으로 청크를 참조하기도 한다.
      const fileNames = scriptText.match(/[A-Za-z0-9._-]+\.(?:js|css)/g) || [];
      for (const fileName of fileNames) {
        currentAssets.add(new URL(`${BASE_PATH}assets/${fileName}`, self.location.origin).href);
      }
    }

    const requests = await cache.keys();
    await Promise.all(
      requests
        .filter((request) => {
          const url = new URL(request.url);
          return url.pathname.startsWith(`${BASE_PATH}assets/`) && !currentAssets.has(url.href);
        })
        .map((request) => cache.delete(request))
    );
  } catch (error) {
    // 정리 실패가 앱 실행을 막지 않게 무시한다.
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await precacheShell(cache);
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
      const cache = await caches.open(CACHE_NAME);
      await pruneStaleAssets(cache);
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
    const requestUrl = new URL(request.url);
    if (requestUrl.pathname === BASE_PATH || requestUrl.pathname === `${BASE_PATH}index.html`) {
      // 새 index.html을 받았으면 이전 해시 자산이 같은 캐시에 쌓이지 않게 정리한다.
      // 단, 새 자산이 아직 캐시에 없을 수 있으므로 index가 참조하는 자산은 먼저 담는다.
      try {
        const html = await response.clone().text();
        await Promise.allSettled(
          [...extractAssetUrls(html)].map(async (url) => {
            if (!(await cache.match(url))) {
              await cache.add(new Request(url, { cache: 'reload' }));
            }
          })
        );
      } catch (error) {
        // 자산 precache 실패는 문서 응답을 막지 않는다.
      }
      await pruneStaleAssets(cache);
    }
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

/* ------------------------- 업로드 푸시 알림 ------------------------- */
// Worker(POST /push/notify)가 Web Push로 보낸 알림을 표시합니다.
// payload: { title, body, url }

self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch (error) {
    payload = { body: event.data ? event.data.text() : '' };
  }
  const title = payload.title || '경남회관 NAS';
  const options = {
    body: payload.body || '새 파일이 올라왔습니다.',
    icon: `${BASE_PATH}icon-192.png`,
    badge: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAYAAADimHc4AAABEElEQVR4nO3cwYqEMBQAwbj//8/uZW8LYxxwehKqzgrhtU/w4hgAAAAAAAAAADs6ri44z/P8xEFeOY7j8pyr+qkPMOMbHoKnLBFgjH0jLBNgV0sF2HELlgowxn4Rlgswxl4Rlgwwxj4RlvgOWMU73yvLbsA3Ov/cuUeAB9yJIMBDZiMI8KCZV5IAMQFiAsQEiAkQEyAmQEyAmAAxAWICxASICRATICZATICYADEBYgLEBIgJEBMgJkBMgJgAMQFiAsQEiAkQEyAmQEyAmAAxAWICxASICRATICZATIDYZYCdf5j3CVfzswGxqQC24D0zc5veABHumZ3XrVeQCHPuzOntgfqT1n8eUAAAAAAAvtQvB808ZGEBepgAAAAASUVORK5CYII=',
    tag: 'nas-upload',
    renotify: true,
    vibrate: [200, 100, 200],
    data: { url: payload.url || BASE_PATH },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = new URL(
    (event.notification.data && event.notification.data.url) || BASE_PATH,
    self.location.origin
  ).href;
  event.waitUntil(
    (async () => {
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of clients) {
        if (client.url.startsWith(`${self.location.origin}${BASE_PATH}`) && 'focus' in client) {
          await client.focus();
          return;
        }
      }
      await self.clients.openWindow(targetUrl);
    })()
  );
});

// 구독이 교체되면 같은 키로 다시 구독해 둡니다. Firestore 문서 갱신은
// 다음에 앱을 열 때 클라이언트(syncPushSubscription)가 맞춥니다.
self.addEventListener('pushsubscriptionchange', (event) => {
  const applicationServerKey =
    event.oldSubscription && event.oldSubscription.options
      ? event.oldSubscription.options.applicationServerKey
      : null;
  if (!applicationServerKey) return;
  event.waitUntil(
    self.registration.pushManager
      .subscribe({ userVisibleOnly: true, applicationServerKey })
      .catch(() => undefined)
  );
});
