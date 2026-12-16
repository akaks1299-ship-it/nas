/**
 * TeamVault NAS — Cloudflare R2 presigned URL Worker
 * ------------------------------------------------------------------
 * 브라우저가 파일 본문을 Worker로 보내지 않습니다. 이 Worker는 Firebase
 * 로그인 토큰을 검증한 뒤, R2(S3 호환) Presigned URL만 발급합니다.
 * 실제 업로드/다운로드/삭제는 브라우저가 R2와 직접 수행합니다.
 *
 * 필요한 환경 변수 (Workers > Settings > Variables and Secrets)
 *   R2_ACCOUNT_ID        : Cloudflare 계정 ID                (text)
 *   R2_BUCKET_NAME       : teamvault-nas                     (text)
 *   FIREBASE_PROJECT_ID  : brave-gate-dlhpf                  (text)
 *   R2_ACCESS_KEY_ID     : R2 API 토큰 Access Key ID          (secret)
 *   R2_SECRET_ACCESS_KEY : R2 API 토큰 Secret Access Key      (secret)
 *   ALLOWED_ORIGINS      : (선택) 쉼표로 구분한 허용 오리진 목록
 *
 * 엔드포인트
 *   GET  /health   : 인증 없이 동작 확인
 *   POST /presign  : Authorization: Bearer <Firebase ID Token> 필요
 *                    body { method: "PUT"|"GET"|"HEAD"|"DELETE", key: "ws/.../file.pdf", expiresIn?: 3600 }
 *                    응답 { ok: true, url, method, expiresIn, key }
 */

const JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

const DEFAULT_ALLOWED_ORIGINS = [
  'https://akaks1299-ship-it.github.io',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
];

const ALLOWED_METHODS = new Set(['GET', 'PUT', 'HEAD', 'DELETE']);
const MAX_EXPIRES = 3600;
const KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,511}$/;

const enc = new TextEncoder();

/* ----------------------------- helpers ----------------------------- */

function json(body, status, cors) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors },
  });
}

function toHex(buffer) {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function sha256Hex(data) {
  const bytes = typeof data === 'string' ? enc.encode(data) : data;
  return toHex(await crypto.subtle.digest('SHA-256', bytes));
}

async function hmac(keyBytes, data) {
  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const bytes = typeof data === 'string' ? enc.encode(data) : data;
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, bytes));
}

function rfc3986(value) {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase()
  );
}

function encodeS3Path(key) {
  return key
    .split('/')
    .map((segment) => rfc3986(segment))
    .join('/');
}

function b64urlToBytes(value) {
  const padded = value + '='.repeat((4 - (value.length % 4)) % 4);
  const base64 = padded.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

function b64urlToString(value) {
  return new TextDecoder().decode(b64urlToBytes(value));
}

function resolveOrigin(request, env) {
  const origin = request.headers.get('Origin') || '';
  const configured = (env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const list = configured.length > 0 ? configured : DEFAULT_ALLOWED_ORIGINS;
  if (!origin) return '';
  for (const rule of list) {
    if (rule === '*') return origin;
    if (rule === origin) return origin;
    if (rule.includes('*')) {
      const [prefix, suffix] = rule.split('*');
      if (origin.startsWith(prefix) && origin.endsWith(suffix)) return origin;
    }
  }
  return '';
}

/* -------------------------- Firebase JWT --------------------------- */

let jwksCache = { fetchedAt: 0, keys: [] };

async function getJwks() {
  const now = Date.now();
  if (jwksCache.keys.length > 0 && now - jwksCache.fetchedAt < 60 * 60 * 1000) {
    return jwksCache.keys;
  }
  const res = await fetch(JWKS_URL, { cf: { cacheTtl: 3600 } });
  if (!res.ok) throw new Error(`JWKS 조회 실패 (${res.status})`);
  const data = await res.json();
  jwksCache = { fetchedAt: now, keys: Array.isArray(data.keys) ? data.keys : [] };
  return jwksCache.keys;
}

async function verifyFirebaseIdToken(token, projectId) {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('ID 토큰 형식이 올바르지 않습니다.');

  const [rawHeader, rawPayload, rawSignature] = parts;
  let header;
  let payload;
  try {
    header = JSON.parse(b64urlToString(rawHeader));
    payload = JSON.parse(b64urlToString(rawPayload));
  } catch {
    throw new Error('ID 토큰을 해석할 수 없습니다. 다시 로그인해 주세요.');
  }

  if (header.alg !== 'RS256') throw new Error('지원하지 않는 토큰 알고리즘입니다.');

  const keys = await getJwks();
  const jwk = keys.find((k) => k.kid === header.kid) || keys[0];
  if (!jwk) throw new Error('서명 키를 찾을 수 없습니다.');

  const cryptoKey = await crypto.subtle.importKey(
    'jwk',
    { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );

  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    b64urlToBytes(rawSignature),
    enc.encode(`${rawHeader}.${rawPayload}`)
  );
  if (!valid) throw new Error('토큰 서명이 올바르지 않습니다.');

  const now = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= now) {
    throw new Error('만료된 로그인 세션입니다. 다시 로그인해 주세요.');
  }
  if (typeof payload.iat === 'number' && payload.iat > now + 300) {
    throw new Error('발급 시각이 올바르지 않은 토큰입니다.');
  }
  if (payload.aud !== projectId) throw new Error('대상 프로젝트가 일치하지 않습니다.');
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error('발급자가 일치하지 않습니다.');
  }
  const subject = payload.sub || payload.user_id;
  if (!subject) throw new Error('사용자 식별자가 없는 토큰입니다.');

  return { uid: String(subject), email: payload.email || '' };
}

/* -------------------------- SigV4 presign -------------------------- */

async function presignS3Url(env, { method, key, expiresIn }) {
  const accountId = env.R2_ACCOUNT_ID;
  const bucket = env.R2_BUCKET_NAME;
  const accessKeyId = env.R2_ACCESS_KEY_ID;
  const secretAccessKey = env.R2_SECRET_ACCESS_KEY;

  const host = `${accountId}.r2.cloudflarestorage.com`;
  const region = 'auto';
  const service = 's3';
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const canonicalUri = `/${rfc3986(bucket)}/${encodeS3Path(key)}`;

  const params = new URLSearchParams();
  params.set('X-Amz-Algorithm', 'AWS4-HMAC-SHA256');
  params.set('X-Amz-Credential', `${accessKeyId}/${credentialScope}`);
  params.set('X-Amz-Date', amzDate);
  params.set('X-Amz-Expires', String(expiresIn));
  params.set('X-Amz-SignedHeaders', 'host');

  const canonicalQuery = Array.from(params.entries())
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([k, v]) => `${rfc3986(k)}=${rfc3986(v)}`)
    .join('&');

  const canonicalRequest = [
    method,
    canonicalUri,
    canonicalQuery,
    `host:${host}\n`,
    'host',
    'UNSIGNED-PAYLOAD',
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    await sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = await hmac(enc.encode(`AWS4${secretAccessKey}`), dateStamp);
  const kRegion = await hmac(kDate, region);
  const kService = await hmac(kRegion, service);
  const kSigning = await hmac(kService, 'aws4_request');
  const signature = toHex(await hmac(kSigning, stringToSign));

  return `https://${host}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

/* ------------------------------ router ----------------------------- */

export default {
  async fetch(request, workerEnv) {
    const url = new URL(request.url);
    const origin = resolveOrigin(request, workerEnv);
    const cors = {
      'Access-Control-Allow-Origin': origin || 'null',
      Vary: 'Origin',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization,Content-Type',
      'Access-Control-Max-Age': '3600',
    };

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (path === '/' || path === '/health') {
      return json(
        {
          ok: true,
          service: 'teamvault-nas-r2',
          bucket: workerEnv.R2_BUCKET_NAME || '',
          firebaseProjectId: workerEnv.FIREBASE_PROJECT_ID || '',
          allowedOrigins: (workerEnv.ALLOWED_ORIGINS || '')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
        },
        200,
        cors
      );
    }

    if (path !== '/presign' && path !== '/api/presign') {
      return json({ ok: false, error: 'not_found' }, 404, cors);
    }

    if (request.method !== 'POST') {
      return json({ ok: false, error: 'POST 요청만 지원합니다.' }, 405, cors);
    }

    const authHeader = request.headers.get('Authorization') || '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!bearer) {
      return json({ ok: false, error: '로그인이 필요합니다. (Authorization: Bearer <ID Token>)' }, 401, cors);
    }

    const projectId = workerEnv.FIREBASE_PROJECT_ID || '';
    if (!projectId) {
      return json({ ok: false, error: 'Worker에 FIREBASE_PROJECT_ID가 설정되지 않았습니다.' }, 500, cors);
    }

    let caller;
    try {
      caller = await verifyFirebaseIdToken(bearer, projectId);
    } catch (err) {
      return json({ ok: false, error: err instanceof Error ? err.message : '토큰 검증 실패' }, 401, cors);
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return json({ ok: false, error: 'JSON 본문이 필요합니다.' }, 400, cors);
    }

    const method = String(body.method || 'GET').toUpperCase();
    if (!ALLOWED_METHODS.has(method)) {
      return json({ ok: false, error: '허용되지 않은 메서드입니다.' }, 400, cors);
    }

    const key = String(body.key || '').replace(/^\/+/, '');
    if (!KEY_PATTERN.test(key) || key.includes('..')) {
      return json({ ok: false, error: '올바르지 않은 객체 키입니다.' }, 400, cors);
    }

    const requested = Number(body.expiresIn);
    const expiresIn = Number.isFinite(requested) && requested > 0
      ? Math.min(Math.floor(requested), MAX_EXPIRES)
      : MAX_EXPIRES;

    if (!workerEnv.R2_ACCOUNT_ID || !workerEnv.R2_BUCKET_NAME || !workerEnv.R2_ACCESS_KEY_ID || !workerEnv.R2_SECRET_ACCESS_KEY) {
      return json({ ok: false, error: 'Worker의 R2 환경 변수가 설정되지 않았습니다.' }, 500, cors);
    }

    try {
      const signedUrl = await presignS3Url(workerEnv, { method, key, expiresIn });
      return json({ ok: true, url: signedUrl, method, key, expiresIn, uid: caller.uid }, 200, cors);
    } catch (err) {
      return json(
        { ok: false, error: err instanceof Error ? err.message : 'Presigned URL 발급 실패' },
        500,
        cors
      );
    }
  },
};

export { presignS3Url, verifyFirebaseIdToken };
