// OneDrive Worker 라우팅 self-test — 실제 Microsoft 자격증명 없이 mock으로 검증합니다.
// 실행: node worker/test-onedrive.mjs
import worker from './worker.js';

const PROJECT_ID = 'brave-gate-dlhpf';
const b64url = (buf) =>
  Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');

function makeMockKv() {
  const map = new Map();
  return {
    _map: map,
    async get(key) {
      const v = map.get(key);
      return v === undefined ? null : v;
    },
    async put(key, value) {
      map.set(key, value);
    },
    async delete(key) {
      map.delete(key);
    },
  };
}

async function makeIdToken() {
  const pair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify']
  );
  const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'RS256', typ: 'JWT', kid: 'test-kid' };
  const payload = {
    aud: PROJECT_ID,
    iss: `https://securetoken.google.com/${PROJECT_ID}`,
    sub: 'test-uid',
    user_id: 'test-uid',
    email: 'test@example.com',
    iat: now,
    exp: now + 3600,
  };
  const signingInput = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(signingInput));
  return { token: `${signingInput}.${b64url(new Uint8Array(sig))}`, jwk: { ...jwk, kid: 'test-kid', alg: 'RS256', use: 'sig' } };
}

const jsonRes = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

let jwkForMock = null;
const graphCalls = [];

async function mockFetch(input, init = {}) {
  const url = typeof input === 'string' ? input : input.url;
  if (url.includes('googleapis.com/service_accounts')) {
    return jsonRes({ keys: [jwkForMock] });
  }
  if (url.includes('login.microsoftonline.com') && url.endsWith('/oauth2/v2.0/token')) {
    const body = new URLSearchParams(String(init.body || ''));
    if (body.get('grant_type') === 'authorization_code') {
      return jsonRes({ access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 3600, token_type: 'Bearer' });
    }
    if (body.get('grant_type') === 'refresh_token') {
      const rt = body.get('refresh_token');
      if (rt !== 'refresh-1' && rt !== 'refresh-2') return jsonRes({ error: 'invalid_grant', error_description: 'bad refresh' }, 400);
      return jsonRes({ access_token: 'access-2', refresh_token: 'refresh-2', expires_in: 3600, token_type: 'Bearer' });
    }
    return jsonRes({ error: 'unsupported_grant_type' }, 400);
  }
  if (url.startsWith('https://graph.microsoft.com/v1.0/')) {
    graphCalls.push({ url, method: init.method || 'GET', auth: init.headers?.get?.('Authorization') });
    if (url.includes('/me/drive?')) {
      return jsonRes({
        id: 'drive-1',
        driveType: 'personal',
        quota: { total: 1099511627776, used: 99285876736, remaining: 1000225751040, deleted: 0 },
        owner: { user: { displayName: 'dobeom cha', email: 'ckehqja@gmail.com' } },
      });
    }
    if (url.includes('/createUploadSession')) {
      return jsonRes({ uploadUrl: 'https://upload.example/session/1', expirationDateTime: '2026-12-16T18:00:00Z' });
    }
    if (url.includes('/me/drive/items/ITEM123?') || url.includes('/me/drive/items/ITEM123?')) {
      return jsonRes({
        id: 'ITEM123',
        name: 'onedrive-test.txt',
        size: 11,
        eTag: 'etag-1',
        '@microsoft.graph.downloadUrl': 'https://download.example/item123',
      });
    }
    if (url.includes('/me/drive/items/ITEM123') && (init.method || 'GET') === 'DELETE') {
      return new Response(null, { status: 204 });
    }
    if (url.includes('/content') && (init.method || 'GET') === 'PUT') {
      return jsonRes({ id: 'ZERO1', name: 'zero.txt', size: 0, eTag: 'e0' });
    }
    if (url.includes('/content')) {
      return new Response('hello world', { status: 200, headers: { 'Content-Type': 'text/plain' } });
    }
    return jsonRes({ error: { message: 'not mocked: ' + url } }, 404);
  }
  throw new Error('unmocked fetch: ' + url);
}

const kv = makeMockKv();
const env = {
  FIREBASE_PROJECT_ID: PROJECT_ID,
  ALLOWED_ORIGINS: 'https://akaks1299-ship-it.github.io',
  MS_CLIENT_ID: 'test-client-id',
  MS_CLIENT_SECRET: 'test-client-secret',
  MS_TENANT: 'consumers',
  ONEDRIVE_ROOT_FOLDER: 'TeamVault-NAS',
  ONEDRIVE_KV: kv,
};

const origin = 'https://akaks1299-ship-it.github.io';
const results = [];
function check(name, cond, extra = '') {
  results.push({ name, ok: Boolean(cond), extra });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`);
}

async function call(path, { method = 'GET', token, body, headers = {} } = {}) {
  const h = { Origin: origin, ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const req = new Request(`https://worker.example${path}`, {
    method,
    headers: h,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return worker.fetch(req, env);
}

globalThis.fetch = mockFetch;

// 1) health
let res = await call('/health');
let data = await res.json();
check('health returns onedrive configured+kv', data.ok === true && data.onedrive?.configured === true && data.onedrive?.kvBound === true, JSON.stringify(data.onedrive));

// 2) unauthenticated onedrive call is rejected
res = await call('/onedrive/status');
check('onedrive/status without token -> 401', res.status === 401, `status=${res.status}`);

// make token
const { token, jwk } = await makeIdToken();
jwkForMock = jwk;

// 3) status before auth
res = await call('/onedrive/status', { token });
data = await res.json();
check('status configured, not connected', data.configured === true && data.connected === false && data.needsAuth === true, JSON.stringify(data));

// 4) auth-url
res = await call('/onedrive/auth-url', { token, method: 'POST', body: {} });
data = await res.json();
const authUrl = String(data.authUrl || '');
check(
  'auth-url generated with consumers endpoint + redirect + state',
  data.ok === true &&
    authUrl.startsWith('https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize?') &&
    authUrl.includes('redirect_uri=https%3A%2F%2Fworker.example%2Fonedrive%2Fcallback') &&
    authUrl.includes('scope=Files.ReadWrite+offline_access+User.Read'),
  authUrl.slice(0, 120)
);
const state = new URL(authUrl).searchParams.get('state');

// 5) callback state mismatch rejected
res = await call('/onedrive/callback?code=abc&state=wrong');
check('callback rejects wrong state (400)', res.status === 400);

// 6) callback success stores refresh token
res = await call(`/onedrive/callback?code=abc&state=${state}`);
let html = await res.text();
check('callback succeeds and stores refresh token', res.status === 200 && html.includes('연결이 완료되었습니다') && kv._map.get('onedrive:refresh_token') === 'refresh-1');

// 7) status connected (token refresh rotates refresh token in KV)
res = await call('/onedrive/status', { token });
data = await res.json();
check(
  'status connected + quota + access token cached',
  data.connected === true &&
    data.quota?.total === 1099511627776 &&
    data.quota?.remaining === 1000225751040 &&
    data.ownerEmail === 'ckehqja@gmail.com' &&
    Boolean(kv._map.get('onedrive:token')),
  JSON.stringify({ q: data.quota, owner: data.ownerEmail })
);
// 캐시를 비워 refresh token grant를 강제 → Microsoft가 준 새 refresh token(refresh-2)이 KV에 저장되는지
kv._map.delete('onedrive:token');
res = await call('/onedrive/quota', { token });
data = await res.json();
check(
  'refresh grant rotates refresh token in KV (refresh-1 -> refresh-2)',
  data.ok === true && kv._map.get('onedrive:refresh_token') === 'refresh-2',
  String(kv._map.get('onedrive:refresh_token'))
);

// 8) quota
res = await call('/onedrive/quota', { token });
data = await res.json();
check('quota endpoint', data.ok === true && data.quota.used === 99285876736);

// 9) upload session
res = await call('/onedrive/upload-session', { token, method: 'POST', body: { path: 'ws/ws_1/2026-12', fileName: 'fil_1_test.txt', fileSize: 11 } });
data = await res.json();
const lastCreate = graphCalls.filter((c) => c.url.includes('createUploadSession')).pop();
check(
  'upload-session returns uploadUrl and encodes TeamVault-NAS path',
  data.ok === true &&
    data.uploadUrl === 'https://upload.example/session/1' &&
    lastCreate &&
    lastCreate.url.includes('/me/drive/root:/TeamVault-NAS/ws/ws_1/2026-12/fil_1_test.txt:/createUploadSession') &&
    lastCreate.url.includes('createUploadSession'),
  lastCreate?.url
);

// 10) upload session rejects traversal
res = await call('/onedrive/upload-session', { token, method: 'POST', body: { path: '../etc', fileName: 'x', fileSize: 1 } });
data = await res.json();
check('upload-session blocks path traversal', data.ok === false, String(data.error));

// 11) zero-byte file
res = await call('/onedrive/upload-session', { token, method: 'POST', body: { path: 'ws/1', fileName: 'zero.txt', fileSize: 0 } });
data = await res.json();
check('upload-session 0-byte uses direct PUT and returns item id', data.ok === true && data.done === true && data.item?.id === 'ZERO1', JSON.stringify(data.item));

// 12) download-url
res = await call('/onedrive/download-url', { token, method: 'POST', body: { itemId: 'ITEM123' } });
data = await res.json();
check('download-url returns graph downloadUrl', data.ok === true && data.downloadUrl === 'https://download.example/item123');

// 13) content proxy
res = await call('/onedrive/content?itemId=ITEM123', { token });
const bodyText = await res.text();
check('content proxy streams file with CORS', res.status === 200 && bodyText === 'hello world' && res.headers.get('Access-Control-Allow-Origin') === origin);

// 14) delete
res = await call('/onedrive/delete', { token, method: 'POST', body: { itemId: 'ITEM123' } });
data = await res.json();
check('delete calls Graph DELETE', data.ok === true && graphCalls.some((c) => c.url.endsWith('/me/drive/items/ITEM123') && c.method === 'DELETE'));

// 15) bad itemId rejected
res = await call('/onedrive/delete', { token, method: 'POST', body: { itemId: '../x' } });
data = await res.json();
check('delete rejects invalid itemId', data.ok === false, String(data.error));

// 16) R2 presign path still reachable (env has no R2 creds -> 500 config error, not 404)
res = await call('/presign', { token, method: 'POST', body: { method: 'GET', key: 'ws/test.txt' } });
data = await res.json();
check('R2 /presign route unchanged (config error expected without R2 env)', res.status === 500 && String(data.error).includes('R2 환경 변수'), String(data.error));

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) process.exit(1);
