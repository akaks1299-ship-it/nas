/**
 * TeamVault-NAS Storage Worker — Cloudflare R2 presigned URL + Microsoft OneDrive
 * -------------------------------------------------------------------------------
 * 브라우저가 파일 본문을 Worker로 보내지 않는 것이 기본입니다.
 *   · R2      : Worker가 Firebase 로그인 토큰을 검증한 뒤 R2 Presigned URL을 발급하고,
 *               브라우저가 R2와 직접 PUT/GET/DELETE 합니다.
 *   · OneDrive: Worker가 Firebase 로그인 토큰을 검증한 뒤 Microsoft Graph의 업로드 세션 /
 *               다운로드 URL / 삭제 / 용량 조회를 대신 호출합니다. Microsoft OAuth 토큰
 *               (refresh token 포함)은 Worker(KV + secret)에만 있고 앱 번들·저장소에 없습니다.
 *
 * 필요한 환경 변수 (Workers > Settings > Variables and Secrets)
 *   R2_ACCOUNT_ID         : Cloudflare 계정 ID                (text)
 *   R2_BUCKET_NAME        : teamvault-nas                     (text)
 *   FIREBASE_PROJECT_ID   : brave-gate-dlhpf                  (text)
 *   R2_ACCESS_KEY_ID      : R2 API 토큰 Access Key ID          (secret)
 *   R2_SECRET_ACCESS_KEY  : R2 API 토큰 Secret Access Key      (secret)
 *   ALLOWED_ORIGINS       : (선택) 쉼표로 구분한 허용 오리진 목록
 *   MS_CLIENT_ID          : Entra 앱 등록 Application (client) ID
 *   MS_CLIENT_SECRET      : Entra 앱 등록 Client Secret          (secret)
 *   MS_REFRESH_TOKEN      : 초기 Microsoft OAuth refresh token   (secret, 선택: KV가 없을 때만 사용)
 *   MS_TENANT             : (선택) 기본 consumers (개인 계정)
 *   ONEDRIVE_ROOT_FOLDER  : (선택) 기본 TeamVault-NAS
 *   ONEDRIVE_KV           : (바인딩) 토큰 회전 저장용 KV 네임스페이스
 *   VAPID_PRIVATE_KEY     : 업로드 푸시 알림 VAPID 개인키 (secret, base64url raw 또는 JWK JSON)
 *   VAPID_SUBJECT         : (선택) VAPID sub 클레임, 기본 https://akaks1299-ship-it.github.io/nas/
 *
 * 엔드포인트
 *   GET  /health                     : 인증 없이 동작 확인
 *   POST /presign                    : R2 미사용으로 비활성화 (410). 단 옛 파일 삭제(DELETE)만 멤버 editor 이상 허용
 *   OneDrive API는 X-Workspace-Id 헤더 + 워크스페이스 멤버십·역할 확인을 거칩니다.
 *   (status/quota/download-url/content=viewer, upload-session/upload-proxy/delete=editor, auth-url=admin)
 *   GET  /onedrive/callback          : Microsoft OAuth 리다이렉트 콜백 (state 검증)
 *   POST /onedrive/auth-url          : Microsoft 계정 권한 승인 URL 생성 (ID Token 필요)
 *   GET  /onedrive/status            : OneDrive 연결 상태 + 계정 + 드라이브 용량
 *   GET  /onedrive/quota             : OneDrive 드라이브 용량(total/used/remaining)
 *   POST /onedrive/upload-session    : { path, fileName, fileSize } → createUploadSession URL
 *   POST /onedrive/upload-proxy : 파일 본문(raw)을 받아 Worker가 대신 업로드 (경로·파일명은 X-Upload-Path/X-Upload-File-Name 헤더, encodeURIComponent)
 *        (브라우저가 업로드 세션 호스트 연결을 막을 때의 폴백, 50MB 이하, editor 이상)
 *   POST /onedrive/download-url      : { itemId } → @microsoft.graph.downloadUrl
 *   GET  /onedrive/content?itemId=   : (CORS 대비 프록시) 파일 본문 스트리밍
 *   POST /onedrive/delete            : { itemId } → OneDrive 항목 삭제
 *   POST /push/notify                : { kind: 'workPhoto'|'file'|'folder', uploaderName, count, fileName } → 그 종류를 켜 둔 멤버 기기로 푸시 알림 (editor 이상)
 *   POST /push/test                  : 호출자 본인의 구독 기기로만 테스트 푸시 (멤버) → { sent, failed, removed, subscriptions }
 *   POST /gunchim/alarm              : { subscription, fireTimes, syncCode } → 검침 알람 푸시 등록 (KV 저장)
 *   DELETE /gunchim/alarm            : { subscription, syncCode } → 검침 알람 푸시 등록 취소
 *   scheduled (크론 매분)             : 발송 시각 된 검침 알람 푸시 발송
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

/* ------------------------- OneDrive constants ---------------------- */

const MS_SCOPE = 'Files.ReadWrite offline_access User.Read';
const MS_DEFAULT_TENANT = 'consumers';
const ONEDRIVE_ROOT_DEFAULT = 'TeamVault-NAS';
const ONEDRIVE_KV_TOKEN = 'onedrive:token';
const ONEDRIVE_KV_REFRESH = 'onedrive:refresh_token';
const ONEDRIVE_KV_STATE = 'onedrive:oauth_state';
const MAX_CHUNK_SIZE = 60 * 1024 * 1024; // Graph upload session chunk limit (60 MiB)
// 프록시 업로드 상한: Worker가 본문을 메모리에 올려 청크로 나눠 보내므로 50MB로 제한합니다.
const MAX_PROXY_UPLOAD_BYTES = 50 * 1024 * 1024;
const PROXY_CHUNK_BYTES = 10 * 1024 * 1024; // 320KiB의 배수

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

function randomState() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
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
  if (payload.email_verified !== true) {
    throw new Error('이메일 인증이 완료되지 않은 계정입니다.');
  }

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

/* ---------------------- OneDrive (Microsoft Graph) ---------------------- */

function onedriveKv(env) {
  return env.ONEDRIVE_KV || null;
}

async function kvGet(env, key) {
  const kv = onedriveKv(env);
  if (!kv) return null;
  try {
    return await kv.get(key);
  } catch {
    return null;
  }
}

async function kvPut(env, key, value, options) {
  const kv = onedriveKv(env);
  if (!kv) return false;
  try {
    await kv.put(key, value, options);
    return true;
  } catch {
    return false;
  }
}

async function kvDelete(env, key) {
  const kv = onedriveKv(env);
  if (!kv) return;
  try {
    await kv.delete(key);
  } catch {
    // ignore
  }
}

function msTenant(env) {
  return String(env.MS_TENANT || MS_DEFAULT_TENANT).trim() || MS_DEFAULT_TENANT;
}

function msTokenEndpoint(env) {
  return `https://login.microsoftonline.com/${msTenant(env)}/oauth2/v2.0/token`;
}

function msAuthorizeEndpoint(env) {
  return `https://login.microsoftonline.com/${msTenant(env)}/oauth2/v2.0/authorize`;
}

function oneDriveRootFolder(env) {
  return String(env.ONEDRIVE_ROOT_FOLDER || ONEDRIVE_ROOT_DEFAULT).trim() || ONEDRIVE_ROOT_DEFAULT;
}

function onedriveError(message, code, status = 500) {
  const err = new Error(message);
  err.code = code;
  err.status = status;
  return err;
}

function oneDriveConfigured(env) {
  return Boolean(env.MS_CLIENT_ID && env.MS_CLIENT_SECRET);
}

async function hasOneDriveRefreshToken(env) {
  if (env.MS_REFRESH_TOKEN) return true;
  const stored = await kvGet(env, ONEDRIVE_KV_REFRESH);
  return Boolean(stored);
}

/**
 * Microsoft Graph용 access token을 반환합니다.
 * KV의 캐시(만료 60초 전까지) → refresh token grant 순으로 갱신하며, Microsoft가
 * 새 refresh token을 내려 주면 KV에 즉시 저장해 자동 회전을 따라갑니다.
 */
async function getMsAccessToken(env, { forceRefresh = false } = {}) {
  if (!oneDriveConfigured(env)) {
    throw onedriveError('Worker에 MS_CLIENT_ID / MS_CLIENT_SECRET이 설정되지 않았습니다.', 'onedrive_not_configured', 500);
  }

  if (!forceRefresh) {
    const cachedRaw = await kvGet(env, ONEDRIVE_KV_TOKEN);
    if (cachedRaw) {
      try {
        const cached = JSON.parse(cachedRaw);
        if (cached.accessToken && cached.expiresAt && cached.expiresAt - Date.now() > 60 * 1000) {
          return { accessToken: cached.accessToken, fromCache: true };
        }
      } catch {
        // 캐시 손상 시 새로 발급
      }
    }
  }

  const refreshToken = (await kvGet(env, ONEDRIVE_KV_REFRESH)) || env.MS_REFRESH_TOKEN || '';
  if (!refreshToken) {
    throw onedriveError('OneDrive 권한 승인이 필요합니다. 저장소 설정에서 Microsoft 계정으로 연결해 주세요.', 'onedrive_not_connected', 409);
  }

  const body = new URLSearchParams();
  body.set('client_id', env.MS_CLIENT_ID);
  body.set('client_secret', env.MS_CLIENT_SECRET);
  body.set('grant_type', 'refresh_token');
  body.set('refresh_token', refreshToken);
  body.set('scope', MS_SCOPE);

  const res = await fetch(msTokenEndpoint(env), {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    const detail = String(data.error_description || data.error || `HTTP ${res.status}`).slice(0, 300);
    const code = data.error === 'invalid_grant' ? 'onedrive_reauth_required' : 'onedrive_token_error';
    throw onedriveError(`OneDrive 토큰 갱신 실패: ${detail}`, code, 502);
  }

  if (data.refresh_token && data.refresh_token !== refreshToken) {
    await kvPut(env, ONEDRIVE_KV_REFRESH, String(data.refresh_token));
  }

  const expiresIn = Number(data.expires_in) || 3600;
  const expiresAt = Date.now() + expiresIn * 1000;
  await kvPut(env, ONEDRIVE_KV_TOKEN, JSON.stringify({ accessToken: data.access_token, expiresAt }), {
    expirationTtl: Math.max(120, expiresIn),
  });

  return { accessToken: data.access_token, fromCache: false };
}

async function graphFetch(env, urlOrPath, init = {}, allowRetry = true) {
  const { accessToken } = await getMsAccessToken(env);
  const url = /^https:\/\//i.test(urlOrPath)
    ? urlOrPath
    : `https://graph.microsoft.com/v1.0${urlOrPath}`;
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${accessToken}`);
  const res = await fetch(url, { ...init, headers });
  if (res.status === 401 && allowRetry) {
    await getMsAccessToken(env, { forceRefresh: true });
    return graphFetch(env, url, init, false);
  }
  return res;
}

function sanitizeOneDriveSegment(segment) {
  return (
    String(segment || '')
      .replace(/[\\/:*?"<>|#%{}^~[\]`]/g, '_')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 200) || 'file'
  );
}

function normalizeOneDriveFolderPath(raw) {
  const parts = String(raw || '')
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.some((p) => p === '.' || p === '..')) {
    throw onedriveError('올바르지 않은 저장 경로입니다.', 'invalid_path', 400);
  }
  return parts.slice(0, 16).map(sanitizeOneDriveSegment).join('/');
}

function encodeGraphDrivePath(fullPath) {
  return fullPath
    .split('/')
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

function normalizeItemId(raw) {
  const itemId = String(raw || '').trim();
  if (!itemId || itemId.length > 400 || /[/\\?#\s]/.test(itemId)) {
    throw onedriveError('올바르지 않은 OneDrive 항목 ID입니다.', 'invalid_item_id', 400);
  }
  return encodeURIComponent(itemId);
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function htmlPage(rawTitle, rawMessage, ok) {
  const title = escapeHtml(rawTitle);
  const message = escapeHtml(rawMessage);
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${title}</title>
<style>body{font-family:system-ui,-apple-system,'Noto Sans KR',sans-serif;background:#f8fafc;color:#0f172a;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;padding:24px}
.card{background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:28px 30px;max-width:460px;width:100%;box-shadow:0 10px 30px rgba(15,23,42,.06)}
h1{font-size:18px;margin:0 0 10px}p{font-size:13px;line-height:1.6;color:#475569;margin:0 0 8px}
.badge{display:inline-block;font-size:11px;font-weight:700;padding:3px 8px;border-radius:999px;margin-bottom:12px;background:${ok ? '#ecfdf5' : '#fef2f2'};color:${ok ? '#047857' : '#b91c1c'};border:1px solid ${ok ? '#a7f3d0' : '#fecaca'}}
a.btn{display:inline-block;margin-top:12px;font-size:12px;font-weight:600;color:#fff;background:#2563eb;padding:8px 14px;border-radius:8px;text-decoration:none}
</style></head>
<body><div class="card"><span class="badge">${ok ? '연결 완료' : '연결 실패'}</span><h1>${title}</h1><p>${message}</p>
<a class="btn" href="https://akaks1299-ship-it.github.io/nas/">경남회관 NAS 열기</a>
<script>window.setTimeout(function(){try{window.close();}catch(e){}}, 1200);</script>
</div></body></html>`;
}

async function handleOneDriveCallback(request, env, url) {
  const code = url.searchParams.get('code') || '';
  const state = url.searchParams.get('state') || '';
  const oauthError = url.searchParams.get('error') || '';
  const oauthErrorDesc = url.searchParams.get('error_description') || '';

  if (oauthError) {
    return new Response(
      htmlPage('OneDrive 연결 실패', `Microsoft가 동의를 거부했거나 오류를 반환했습니다: ${oauthErrorDesc || oauthError}`, false),
      { status: 400, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    );
  }
  if (!code || !state) {
    return new Response(htmlPage('OneDrive 연결 실패', '인증 코드 또는 state 값이 없습니다.', false), {
      status: 400,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  }

  const expectedState = await kvGet(env, ONEDRIVE_KV_STATE);
  if (!expectedState || expectedState !== state) {
    return new Response(
      htmlPage('OneDrive 연결 실패', '인증 요청 상태가 만료되었거나 일치하지 않습니다. 저장소 설정에서 다시 시도해 주세요.', false),
      { status: 400, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    );
  }
  await kvDelete(env, ONEDRIVE_KV_STATE);

  if (!oneDriveConfigured(env)) {
    return new Response(
      htmlPage('OneDrive 연결 실패', 'Worker에 MS_CLIENT_ID / MS_CLIENT_SECRET이 설정되어 있지 않습니다.', false),
      { status: 500, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    );
  }

  const redirectUri = `${url.origin}/onedrive/callback`;
  const body = new URLSearchParams();
  body.set('client_id', env.MS_CLIENT_ID);
  body.set('client_secret', env.MS_CLIENT_SECRET);
  body.set('grant_type', 'authorization_code');
  body.set('code', code);
  body.set('redirect_uri', redirectUri);
  body.set('scope', MS_SCOPE);

  let data;
  try {
    const tokenRes = await fetch(msTokenEndpoint(env), {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    data = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || !data.access_token || !data.refresh_token) {
      const detail = String(data.error_description || data.error || `HTTP ${tokenRes.status}`).slice(0, 300);
      return new Response(
        htmlPage('OneDrive 연결 실패', `토큰 교환에 실패했습니다: ${detail}`, false),
        { status: 502, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
      );
    }
  } catch (err) {
    return new Response(
      htmlPage('OneDrive 연결 실패', `토큰 교환 중 오류: ${err instanceof Error ? err.message : '알 수 없는 오류'}`, false),
      { status: 502, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    );
  }

  const stored = await kvPut(env, ONEDRIVE_KV_REFRESH, String(data.refresh_token));
  if (!stored) {
    return new Response(
      htmlPage('OneDrive 연결 실패', 'Worker KV(ONEDRIVE_KV)에 refresh token을 저장하지 못했습니다. KV 바인딩을 확인해 주세요.', false),
      { status: 500, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    );
  }
  const expiresIn = Number(data.expires_in) || 3600;
  await kvPut(
    env,
    ONEDRIVE_KV_TOKEN,
    JSON.stringify({ accessToken: data.access_token, expiresAt: Date.now() + expiresIn * 1000 }),
    { expirationTtl: Math.max(120, expiresIn) }
  );

  return new Response(
    htmlPage(
      'Microsoft OneDrive 연결이 완료되었습니다',
      '이제 경남회관 NAS 저장소 설정으로 돌아가 [연결 테스트] 또는 [OneDrive 연결 활성화]를 진행하세요. 이 창은 곧 닫힙니다.',
      true
    ),
    { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
  );
}

async function getOneDriveDriveInfo(env) {
  const res = await graphFetch(env, '/me/drive?select=id,driveType,quota,owner');
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw onedriveError(`OneDrive 드라이브 조회 실패 (HTTP ${res.status}) ${text.slice(0, 160)}`, 'onedrive_graph_error', 502);
  }
  const drive = await res.json();
  const quota = drive.quota || {};
  return {
    driveId: drive.id || '',
    driveType: drive.driveType || '',
    ownerName: drive.owner?.user?.displayName || '',
    ownerEmail: drive.owner?.user?.email || '',
    quota: {
      total: Number(quota.total) || 0,
      used: Number(quota.used) || 0,
      remaining: Number(quota.remaining) || 0,
      deleted: Number(quota.deleted) || 0,
    },
  };
}

/**
 * Graph 항목이 OneDrive 루트 폴더(기본 TeamVault-NAS) 하위에 있는지 검증합니다.
 * parentReference.path 예: /drive/root:/TeamVault-NAS/ws/<workspaceId>/2026-12
 * 루트 폴더 자체나 그 밖 항목은 거부합니다. 항목이 없으면 status 404 오류를 던집니다.
 */
async function fetchItemMeta(env, itemId, select) {
  const res = await graphFetch(env, `/me/drive/items/${itemId}?select=${select}`);
  const text = await res.text().catch(() => '');
  let item = null;
  if (text) {
    try { item = JSON.parse(text); } catch { item = null; }
  }
  return { res, item, text };
}

function assertItemUnderRoot(env, item) {
  const rootFolder = oneDriveRootFolder(env);
  const parentPath = String(item?.parentReference?.path || '');
  // '/drive/root:' 접두사를 떼고 경로 세그먼트로 나눕니다.
  const afterRoot = parentPath.replace(/^\/drive\/root:?/i, '');
  const segments = afterRoot
    .split('/')
    .filter(Boolean)
    .map((seg) => {
      try { return decodeURIComponent(seg); } catch { return seg; }
    });
  if (segments.length === 0 || segments[0].toLowerCase() !== rootFolder.toLowerCase()) {
    throw onedriveError('NAS 저장 폴더 밖의 항목에는 접근할 수 없습니다.', 'item_outside_root', 403);
  }
}

async function handleOneDriveApi(request, env, url, path, caller, cors) {
  const method = request.method;

  if (path === '/onedrive/status' && method === 'GET') {
    const configured = oneDriveConfigured(env);
    const rootFolder = oneDriveRootFolder(env);
    if (!configured) {
      return json(
        { ok: true, configured: false, connected: false, rootFolder, error: 'Worker에 MS_CLIENT_ID / MS_CLIENT_SECRET이 설정되지 않았습니다.' },
        200,
        cors
      );
    }
    const hasToken = await hasOneDriveRefreshToken(env);
    if (!hasToken) {
      return json(
        { ok: true, configured: true, connected: false, needsAuth: true, rootFolder, error: 'Microsoft 계정 권한 승인이 필요합니다.' },
        200,
        cors
      );
    }
    try {
      const info = await getOneDriveDriveInfo(env);
      return json(
        { ok: true, configured: true, connected: true, rootFolder, ...info, uid: caller.uid },
        200,
        cors
      );
    } catch (err) {
      const code = err && err.code ? err.code : 'onedrive_error';
      return json(
        {
          ok: true,
          configured: true,
          connected: false,
          needsAuth: code === 'onedrive_not_connected' || code === 'onedrive_reauth_required',
          rootFolder,
          error: err instanceof Error ? err.message : 'OneDrive 상태 확인 실패',
          code,
        },
        200,
        cors
      );
    }
  }

  if (path === '/onedrive/auth-url' && method === 'POST') {
    if (!oneDriveConfigured(env)) {
      return json({ ok: false, error: 'Worker에 MS_CLIENT_ID / MS_CLIENT_SECRET이 설정되지 않았습니다.' }, 500, cors);
    }
    if (!onedriveKv(env)) {
      return json({ ok: false, error: 'Worker에 ONEDRIVE_KV 바인딩이 없어 OAuth state를 저장할 수 없습니다.' }, 500, cors);
    }
    const state = randomState();
    await kvPut(env, ONEDRIVE_KV_STATE, state, { expirationTtl: 900 });
    const redirectUri = `${url.origin}/onedrive/callback`;
    const params = new URLSearchParams();
    params.set('client_id', env.MS_CLIENT_ID);
    params.set('response_type', 'code');
    params.set('redirect_uri', redirectUri);
    params.set('response_mode', 'query');
    params.set('scope', MS_SCOPE);
    params.set('state', state);
    params.set('prompt', 'consent');
    const authUrl = `${msAuthorizeEndpoint(env)}?${params.toString()}`;
    return json({ ok: true, authUrl, redirectUri }, 200, cors);
  }

  if (path === '/onedrive/quota' && method === 'GET') {
    try {
      const info = await getOneDriveDriveInfo(env);
      return json({ ok: true, ...info }, 200, cors);
    } catch (err) {
      const status = err && err.status ? err.status : 502;
      return json(
        { ok: false, error: err instanceof Error ? err.message : 'OneDrive 용량 조회 실패', code: err?.code || 'onedrive_error' },
        status,
        cors
      );
    }
  }

  if (path === '/onedrive/upload-session' && method === 'POST') {
    let body;
    try {
      body = await request.json();
    } catch {
      return json({ ok: false, error: 'JSON 본문이 필요합니다.' }, 400, cors);
    }

    try {
      const fileName = sanitizeOneDriveSegment(body.fileName || 'file');
      const folderPath = normalizeOneDriveFolderPath(body.path || '');
      const fileSize = Number(body.fileSize);
      if (!Number.isFinite(fileSize) || fileSize < 0) {
        return json({ ok: false, error: '올바른 fileSize가 필요합니다.' }, 400, cors);
      }
      if (fileSize > 100 * 1024 * 1024 * 1024) {
        return json({ ok: false, error: '파일 크기가 NAS 저장 상한 100GB를 넘습니다.' }, 413, cors);
      }
      const rootFolder = oneDriveRootFolder(env);
      const fullPath = [rootFolder, folderPath, fileName].filter(Boolean).join('/');
      const encodedPath = encodeGraphDrivePath(fullPath);
      const itemPath = `/me/drive/root:/${encodedPath}:`;

      // 0바이트 파일은 업로드 세션 대신 단순 PUT으로 바로 올립니다.
      if (fileSize === 0) {
        const putRes = await graphFetch(env, `${itemPath}/content`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: new Uint8Array(0),
        });
        const itemText = await putRes.text().catch(() => '');
        if (!putRes.ok) {
          return json(
            { ok: false, error: `OneDrive 빈 파일 업로드 실패 (HTTP ${putRes.status}) ${itemText.slice(0, 160)}` },
            502,
            cors
          );
        }
        let item = {};
        try {
          item = JSON.parse(itemText);
        } catch {
          // ignore
        }
        return json(
          {
            ok: true,
            done: true,
            item: {
              id: item.id || '',
              name: item.name || fileName,
              size: Number(item.size) || 0,
              eTag: item.eTag || '',
              cTag: item.cTag || '',
            },
            path: fullPath,
          },
          200,
          cors
        );
      }

      const sessionRes = await graphFetch(env, `${itemPath}/createUploadSession`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': 'rename' } }),
      });
      const sessionText = await sessionRes.text().catch(() => '');
      if (!sessionRes.ok) {
        return json(
          { ok: false, error: `OneDrive 업로드 세션 생성 실패 (HTTP ${sessionRes.status}) ${sessionText.slice(0, 200)}` },
          502,
          cors
        );
      }
      let session = {};
      try {
        session = JSON.parse(sessionText);
      } catch {
        // ignore
      }
      if (!session.uploadUrl) {
        return json({ ok: false, error: 'OneDrive가 업로드 세션 URL을 반환하지 않았습니다.' }, 502, cors);
      }
      return json(
        {
          ok: true,
          done: false,
          uploadUrl: session.uploadUrl,
          expirationDateTime: session.expirationDateTime || '',
          path: fullPath,
          maxChunkSize: MAX_CHUNK_SIZE,
        },
        200,
        cors
      );
    } catch (err) {
      const status = err && err.status ? err.status : 502;
      return json(
        { ok: false, error: err instanceof Error ? err.message : 'OneDrive 업로드 세션 생성 실패', code: err?.code || 'onedrive_error' },
        status,
        cors
      );
    }
  }


  if (path === '/onedrive/upload-proxy' && method === 'POST') {
    // 브라우저가 Microsoft 업로드 세션 호스트(my.microsoftpersonalcontent.com 등)
    // 연결을 막아 직접 청크 업로드가 최종 실패했을 때의 폴백입니다.
    // 클라이언트가 보낸 본문을 Worker가 받아 Graph 업로드 세션으로 대신 올립니다.
    try {
      // 파일명을 URL에 넣으면 브라우저 차단 기능이 막을 수 있어 헤더로 받습니다.
      // 구버전 클라이언트 호환을 위해 쿼리도 폴백으로 허용합니다.
      const decodeHeader = (value) => {
        if (!value) return '';
        try { return decodeURIComponent(value); } catch { return value; }
      };
      const fileName = sanitizeOneDriveSegment(
        decodeHeader(request.headers.get('X-Upload-File-Name')) ||
          url.searchParams.get('fileName') ||
          'file'
      );
      const folderPath = normalizeOneDriveFolderPath(
        decodeHeader(request.headers.get('X-Upload-Path')) || url.searchParams.get('path') || ''
      );
      const declaredLength = Number(request.headers.get('Content-Length'));
      if (Number.isFinite(declaredLength) && declaredLength > MAX_PROXY_UPLOAD_BYTES) {
        return json(
          { ok: false, error: '중계 업로드는 50MB 이하 파일만 가능합니다.', code: 'proxy_too_large' },
          413,
          cors
        );
      }
      const buffer = await request.arrayBuffer();
      if (buffer.byteLength > MAX_PROXY_UPLOAD_BYTES) {
        return json(
          { ok: false, error: '중계 업로드는 50MB 이하 파일만 가능합니다.', code: 'proxy_too_large' },
          413,
          cors
        );
      }
      const rootFolder = oneDriveRootFolder(env);
      const fullPath = [rootFolder, folderPath, fileName].filter(Boolean).join('/');
      const encodedPath = encodeGraphDrivePath(fullPath);
      const itemPath = `/me/drive/root:/${encodedPath}:`;
      const bytes = new Uint8Array(buffer);

      const itemResponse = (item) =>
        json(
          {
            ok: true,
            done: true,
            via: 'proxy',
            item: {
              id: item.id || '',
              name: item.name || fileName,
              size: Number(item.size) || buffer.byteLength,
              eTag: item.eTag || '',
              cTag: item.cTag || '',
            },
            path: fullPath,
          },
          200,
          cors
        );

      // 0바이트는 세션 없이 단순 PUT (기존 upload-session 경로와 동일).
      if (buffer.byteLength === 0) {
        const putRes = await graphFetch(env, `${itemPath}/content`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: bytes,
        });
        const itemText = await putRes.text().catch(() => '');
        if (!putRes.ok) {
          return json(
            { ok: false, error: `OneDrive 중계 업로드 실패 (HTTP ${putRes.status}) ${itemText.slice(0, 160)}` },
            502,
            cors
          );
        }
        let item = {};
        try { item = JSON.parse(itemText); } catch { /* ignore */ }
        return itemResponse(item);
      }

      // 같은 물리 파일명(nodeId 기반)이 이미 있으면 덮어써서 멱등하게 만듭니다.
      // 직접 업로드가 실제로는 완료됐는데 클라이언트만 실패로 본 경우에도 중복이 생기지 않습니다.
      const sessionRes = await graphFetch(env, `${itemPath}/createUploadSession`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': 'replace' } }),
      });
      const sessionText = await sessionRes.text().catch(() => '');
      if (!sessionRes.ok) {
        return json(
          { ok: false, error: `OneDrive 중계 업로드 세션 생성 실패 (HTTP ${sessionRes.status}) ${sessionText.slice(0, 200)}` },
          502,
          cors
        );
      }
      let session = {};
      try { session = JSON.parse(sessionText); } catch { /* ignore */ }
      if (!session.uploadUrl) {
        return json({ ok: false, error: 'OneDrive가 업로드 세션 URL을 반환하지 않았습니다.' }, 502, cors);
      }

      const size = buffer.byteLength;
      let offset = 0;
      while (offset < size) {
        const end = Math.min(offset + PROXY_CHUNK_BYTES, size) - 1;
        let lastDetail = '';
        let advanced = false;
        for (let attempt = 1; attempt <= 3 && !advanced; attempt++) {
          let chunkRes = null;
          try {
            chunkRes = await fetch(session.uploadUrl, {
              method: 'PUT',
              headers: { 'Content-Range': `bytes ${offset}-${end}/${size}` },
              body: bytes.subarray(offset, end + 1),
            });
          } catch (err) {
            lastDetail = err instanceof Error ? `${err.name}: ${err.message}` : 'network error';
          }
          if (chunkRes) {
            const chunkText = await chunkRes.text().catch(() => '');
            let parsed = {};
            if (chunkText) {
              try { parsed = JSON.parse(chunkText); } catch { parsed = {}; }
            }
            if (chunkRes.status === 200 || chunkRes.status === 201) {
              if (parsed && typeof parsed.id === 'string' && parsed.id) {
                return itemResponse(parsed);
              }
              offset = end + 1;
              advanced = true;
              break;
            }
            if (chunkRes.status === 202) {
              offset = end + 1;
              advanced = true;
              break;
            }
            lastDetail =
              (parsed && parsed.error && parsed.error.message) ||
              chunkText.slice(0, 180) ||
              `HTTP ${chunkRes.status}`;
            const retryable =
              chunkRes.status === 408 || chunkRes.status === 429 || chunkRes.status >= 500;
            if (!retryable) {
              return json(
                { ok: false, error: `OneDrive 중계 업로드 실패 (HTTP ${chunkRes.status}, ${offset}바이트 지점) ${lastDetail}` },
                502,
                cors
              );
            }
          }
          if (attempt < 3) {
            await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** (attempt - 1)));
          }
        }
        if (!advanced) {
          return json(
            { ok: false, error: `OneDrive 중계 업로드 실패 (${offset}바이트 지점, 3회 재시도 후): ${lastDetail}` },
            502,
            cors
          );
        }
      }
      return json({ ok: false, error: 'OneDrive 중계 업로드가 완료되지 않았습니다. (항목 ID 없음)' }, 502, cors);
    } catch (err) {
      const status = err && err.status ? err.status : 502;
      return json(
        { ok: false, error: err instanceof Error ? err.message : 'OneDrive 중계 업로드 실패', code: err?.code || 'onedrive_error' },
        status,
        cors
      );
    }
  }

  if (path === '/onedrive/download-url' && method === 'POST') {
    let body;
    try {
      body = await request.json();
    } catch {
      return json({ ok: false, error: 'JSON 본문이 필요합니다.' }, 400, cors);
    }
    try {
      const itemId = normalizeItemId(body.itemId);
      const res = await graphFetch(
        env,
        `/me/drive/items/${itemId}?select=id,name,size,eTag,cTag,lastModifiedDateTime,file,webUrl,parentReference,@microsoft.graph.downloadUrl`
      );
      const text = await res.text().catch(() => '');
      if (!res.ok) {
        return json(
          { ok: false, error: `OneDrive 다운로드 URL 발급 실패 (HTTP ${res.status}) ${text.slice(0, 160)}` },
          res.status === 404 ? 404 : 502,
          cors
        );
      }
      const item = JSON.parse(text);
      assertItemUnderRoot(env, item);
      const downloadUrl = item['@microsoft.graph.downloadUrl'] || '';
      if (!downloadUrl) {
        return json({ ok: false, error: 'OneDrive가 다운로드 URL을 반환하지 않았습니다.' }, 502, cors);
      }
      return json(
        {
          ok: true,
          downloadUrl,
          item: {
            id: item.id || '',
            name: item.name || '',
            size: Number(item.size) || 0,
            eTag: item.eTag || '',
            cTag: item.cTag || '',
            mimeType: item.file?.mimeType || '',
          },
        },
        200,
        cors
      );
    } catch (err) {
      const status = err && err.status ? err.status : 502;
      return json(
        { ok: false, error: err instanceof Error ? err.message : 'OneDrive 다운로드 URL 발급 실패', code: err?.code || 'onedrive_error' },
        status,
        cors
      );
    }
  }

  if (path === '/onedrive/content' && method === 'GET') {
    const itemIdRaw = url.searchParams.get('itemId') || '';
    try {
      const itemId = normalizeItemId(itemIdRaw);
      const meta = await fetchItemMeta(env, itemId, 'id,parentReference');
      if (!meta.res.ok) {
        return json({ ok: false, error: `OneDrive 파일 본문 조회 실패 (HTTP ${meta.res.status})` }, meta.res.status === 404 ? 404 : 502, cors);
      }
      assertItemUnderRoot(env, meta.item);
      const res = await graphFetch(env, `/me/drive/items/${itemId}/content`, { redirect: 'follow' });
      if (!res.ok) {
        return json({ ok: false, error: `OneDrive 파일 본문 조회 실패 (HTTP ${res.status})` }, res.status === 404 ? 404 : 502, cors);
      }
      const headers = new Headers(cors);
      headers.set('Content-Type', res.headers.get('Content-Type') || 'application/octet-stream');
      const len = res.headers.get('Content-Length');
      if (len) headers.set('Content-Length', len);
      return new Response(res.body, { status: 200, headers });
    } catch (err) {
      const status = err && err.status ? err.status : 502;
      return json(
        { ok: false, error: err instanceof Error ? err.message : 'OneDrive 파일 본문 조회 실패', code: err?.code || 'onedrive_error' },
        status,
        cors
      );
    }
  }

  if (path === '/onedrive/delete' && method === 'POST') {
    let body;
    try {
      body = await request.json();
    } catch {
      return json({ ok: false, error: 'JSON 본문이 필요합니다.' }, 400, cors);
    }
    try {
      const itemId = normalizeItemId(body.itemId);
      const meta = await fetchItemMeta(env, itemId, 'id,parentReference');
      if (meta.res.status === 404) {
        return json({ ok: true, deleted: true }, 200, cors);
      }
      if (!meta.res.ok) {
        // Graph 429(요청 제한)·503은 클라이언트가 재시도할 수 있게 상태를 그대로 전달합니다.
        const status = meta.res.status === 429 || meta.res.status === 503 ? meta.res.status : 502;
        const retryAfter = Number(meta.res.headers.get('Retry-After')) || undefined;
        return json(
          {
            ok: false,
            error: `OneDrive 삭제 전 항목 조회 실패 (HTTP ${meta.res.status}) ${meta.text.slice(0, 160)}`,
            graphStatus: meta.res.status,
            retryAfter,
          },
          status,
          cors
        );
      }
      assertItemUnderRoot(env, meta.item);
      const res = await graphFetch(env, `/me/drive/items/${itemId}`, { method: 'DELETE' });
      if (!res.ok && res.status !== 404) {
        const text = await res.text().catch(() => '');
        const status = res.status === 429 || res.status === 503 ? res.status : 502;
        const retryAfter = Number(res.headers.get('Retry-After')) || undefined;
        return json(
          {
            ok: false,
            error: `OneDrive 삭제 실패 (HTTP ${res.status}) ${text.slice(0, 160)}`,
            graphStatus: res.status,
            retryAfter,
          },
          status,
          cors
        );
      }
      return json({ ok: true, deleted: true }, 200, cors);
    } catch (err) {
      const status = err && err.status ? err.status : 502;
      return json(
        { ok: false, error: err instanceof Error ? err.message : 'OneDrive 삭제 실패', code: err?.code || 'onedrive_error' },
        status,
        cors
      );
    }
  }

  return json({ ok: false, error: 'not_found' }, 404, cors);
}

/* ---------------------- 업로드 푸시 알림 (Web Push) ---------------------- */
/*
 * RFC 8291(aes128gcm) 암호화와 RFC 8292(VAPID) JWT를 WebCrypto로 직접 구현합니다.
 * 구독 정보는 Firestore workspaces/{wsId}/pushSubscriptions 문서에 있고,
 * 업로드한 사람의 토큰으로 조회합니다(규칙상 멤버 읽기 허용).
 * 만료된 구독(푸시 서비스 404/410)은 같은 토큰으로 문서를 삭제합니다
 * (규칙상 editor 이상 삭제 허용).
 */

// src/lib/pushNotifications.ts의 VAPID_PUBLIC_KEY와 같은 값이어야 합니다.
const VAPID_PUBLIC_KEY =
  'BA9PFePzpml2GlDBo7lQFlC_l4N4rP90-Int8ov7Ct75QgQ6anww1b6ecu48tIspbCEAKX16ubaWyLcImtHxy1U';
const VAPID_DEFAULT_SUBJECT = 'https://akaks1299-ship-it.github.io/nas/';

function bytesToB64url(bytes) {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function concatBytes(...parts) {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

async function hkdfExpand(prk, info, length) {
  const blocks = [];
  let previous = new Uint8Array(0);
  let produced = 0;
  for (let counter = 1; produced < length; counter += 1) {
    previous = await hmac(prk, concatBytes(previous, info, new Uint8Array([counter])));
    blocks.push(previous);
    produced += previous.length;
  }
  return concatBytes(...blocks).slice(0, length);
}

/**
 * RFC 8291 aes128gcm으로 payload를 암호화합니다.
 * 반환값이 그대로 푸시 서비스로 보낼 본문입니다.
 *   salt(16) || rs(4, big-endian) || idlen(1) || 발신 공개키(65) || 암호문
 */
async function encryptWebPushPayload({ p256dh, auth, payload }) {
  const uaPublic = b64urlToBytes(String(p256dh || ''));
  const authSecret = b64urlToBytes(String(auth || ''));
  if (uaPublic.length !== 65 || uaPublic[0] !== 0x04) {
    throw new Error('구독 공개키(p256dh)가 올바르지 않습니다.');
  }
  if (authSecret.length < 16) {
    throw new Error('구독 인증 비밀(auth)이 올바르지 않습니다.');
  }
  const payloadBytes = typeof payload === 'string' ? enc.encode(payload) : payload;
  const recordSize = 4096;
  // 마지막 레코드 구분자(0x02) + GCM 태그(16)까지 한 레코드에 들어가야 합니다.
  if (payloadBytes.length + 1 + 16 > recordSize) {
    throw new Error('알림 내용이 너무 큽니다.');
  }

  // 1) 임시 ECDH 키 쌍으로 수신 기기와 공유 비밀을 만듭니다.
  const ephemeral = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  );
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', ephemeral.publicKey));
  const uaKey = await crypto.subtle.importKey(
    'raw',
    uaPublic,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, ephemeral.privateKey, 256)
  );

  // 2) RFC 8291 §3.3: auth 비밀과 두 공개키로 IKM을 유도합니다.
  const prkKey = await hmac(authSecret, ecdhSecret);
  const keyInfo = concatBytes(enc.encode('WebPush: info\0'), uaPublic, asPublic);
  const ikm = await hkdfExpand(prkKey, keyInfo, 32);

  // 3) RFC 8188 aes128gcm: salt로 CEK와 nonce를 유도해 AES-128-GCM 암호화.
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(salt, ikm);
  const cek = await hkdfExpand(prk, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdfExpand(prk, enc.encode('Content-Encoding: nonce\0'), 12);
  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, [
    'encrypt',
  ]);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: nonce },
      aesKey,
      concatBytes(payloadBytes, new Uint8Array([0x02]))
    )
  );

  const header = new Uint8Array(16 + 4 + 1);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, recordSize, false);
  header[20] = asPublic.length;
  return concatBytes(header, asPublic, ciphertext);
}

/** VAPID_PRIVATE_KEY(base64url raw d 값 또는 JWK JSON)를 서명 키로 불러옵니다. */
async function importVapidPrivateKey(rawValue) {
  const raw = String(rawValue || '').trim();
  if (!raw) throw new Error('Worker에 VAPID_PRIVATE_KEY가 설정되지 않았습니다.');
  let jwk;
  if (raw.startsWith('{')) {
    jwk = JSON.parse(raw);
  } else {
    const publicBytes = b64urlToBytes(VAPID_PUBLIC_KEY);
    jwk = {
      kty: 'EC',
      crv: 'P-256',
      x: bytesToB64url(publicBytes.slice(1, 33)),
      y: bytesToB64url(publicBytes.slice(33, 65)),
      d: raw,
    };
  }
  return crypto.subtle.importKey(
    'jwk',
    { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, d: jwk.d, ext: true },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );
}

/** RFC 8292 VAPID JWT(ES256)를 만들어 Authorization 헤더 값을 반환합니다. */
async function buildVapidAuthorization(endpoint, privateKeyRaw, subject) {
  const audience = new URL(endpoint).origin;
  const header = bytesToB64url(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = bytesToB64url(
    enc.encode(
      JSON.stringify({
        aud: audience,
        exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60,
        sub: subject || VAPID_DEFAULT_SUBJECT,
      })
    )
  );
  const signingInput = `${header}.${claims}`;
  const key = await importVapidPrivateKey(privateKeyRaw);
  // WebCrypto ECDSA 서명은 raw r||s 형식이라 JWS에 그대로 쓸 수 있습니다.
  const signature = new Uint8Array(
    await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      enc.encode(signingInput)
    )
  );
  return `vapid t=${signingInput}.${bytesToB64url(signature)}, k=${VAPID_PUBLIC_KEY}`;
}

function firestoreDocumentsBase(workerEnv) {
  const projectId = workerEnv.FIREBASE_PROJECT_ID || '';
  const databaseId =
    workerEnv.FIRESTORE_DATABASE_ID || 'ai-studio-dc1b655c-e98f-4166-ab79-b16c40ed8095';
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents`;
}

/** 워크스페이스의 푸시 구독 문서를 전부 읽습니다(호출자 토큰 사용). */
async function listPushSubscriptions(workerEnv, caller, workspaceId) {
  const base = firestoreDocumentsBase(workerEnv);
  // listDocuments(GET)는 보안 규칙에서 PERMISSION_DENIED가 반환돼
  // workspaceId 조건을 명시한 runQuery로 조회합니다.
  const queryUrl =
    `${base}/workspaces/${encodeURIComponent(workspaceId)}:runQuery`;
  const res = await fetch(queryUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${caller.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: 'pushSubscriptions' }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'workspaceId' },
            op: 'EQUAL',
            value: { stringValue: workspaceId },
          },
        },
        limit: 300,
      },
    }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`알림 구독 목록 조회 실패 (HTTP ${res.status}) ${detail.slice(0, 300)}`);
  }
  const data = await res.json().catch(() => []);
  const subscriptions = [];
  for (const row of Array.isArray(data) ? data : []) {
    const doc = row.document;
    if (!doc) continue;
    const fields = doc.fields || {};
    const prefFields = fields.preferences?.mapValue?.fields || null;
    subscriptions.push({
      name: String(doc.name || ''),
      uid: String(fields.uid?.stringValue || ''),
      endpoint: String(fields.endpoint?.stringValue || ''),
      p256dh: String(fields.p256dh?.stringValue || ''),
      auth: String(fields.auth?.stringValue || ''),
      // preferences가 없는 옛 구독은 작업 사진만 받는 것으로 처리합니다.
      preferences: prefFields
        ? {
            workPhoto: prefFields.workPhoto?.booleanValue === true,
            file: prefFields.file?.booleanValue === true,
            folder: prefFields.folder?.booleanValue === true,
          }
        : { workPhoto: true, file: false, folder: false },
    });
  }
  return subscriptions;
}

/** 만료된 구독 문서를 삭제합니다(호출자 토큰, 규칙상 editor 이상 허용). */
async function deletePushSubscriptionDoc(caller, documentName) {
  try {
    await fetch(`https://firestore.googleapis.com/v1/${documentName}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${caller.token}` },
    });
  } catch {
    // 정리 실패는 다음 발송 때 다시 시도됩니다.
  }
}

function sanitizeNotifyText(value, maxLength) {
  return String(value || '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, maxLength);
}

async function handlePushNotify(request, workerEnv, cors, caller, workspaceId) {
  if (!workerEnv.VAPID_PRIVATE_KEY) {
    return json(
      { ok: false, error: 'Worker에 VAPID_PRIVATE_KEY가 설정되지 않았습니다.', code: 'push_not_configured' },
      500,
      cors
    );
  }
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: 'JSON 본문이 필요합니다.' }, 400, cors);
  }
  const count = Math.floor(Number(body?.count));
  if (!Number.isFinite(count) || count < 1 || count > 10000) {
    return json({ ok: false, error: '올바른 파일 개수가 필요합니다.' }, 400, cors);
  }
  const uploaderName = sanitizeNotifyText(body?.uploaderName, 40) || '팀원';
  const fileName = sanitizeNotifyText(body?.fileName, 120);
  // 옛 클라이언트의 'work-photo'도 작업 사진으로 받아 줍니다.
  const kind =
    body?.kind === 'work-photo' || body?.kind === 'workPhoto'
      ? 'workPhoto'
      : body?.kind === 'folder'
        ? 'folder'
        : 'file';
  const payload = JSON.stringify({
    title: '경남회관 NAS',
    body:
      kind === 'workPhoto'
        ? `${uploaderName}님이 작업 사진 ${count}장을 올렸습니다.`
        : kind === 'folder'
          ? `${uploaderName}님이 폴더를 올렸습니다. (파일 ${count}개)`
          : count === 1 && fileName
            ? `${uploaderName}님이 '${fileName}' 파일을 올렸습니다.`
            : `${uploaderName}님이 파일 ${count}개를 올렸습니다.`,
    url: '/nas/',
  });

  let subscriptions;
  try {
    subscriptions = await listPushSubscriptions(workerEnv, caller, workspaceId);
  } catch (err) {
    return json(
      { ok: false, error: err instanceof Error ? err.message : '알림 구독 조회 실패' },
      502,
      cors
    );
  }

  let sent = 0;
  let failed = 0;
  let removed = 0;
  let skipped = 0;
  const seenEndpoints = new Set();
  const targets = [];
  for (const sub of subscriptions) {
    // 본인 기기와 중복 엔드포인트, 깨진 구독은 건너뜁니다.
    if (!sub.endpoint || !sub.p256dh || !sub.auth || sub.uid === caller.uid) {
      skipped += 1;
      continue;
    }
    // 이 기기에서 해당 종류 알림을 꺼 뒀으면 보내지 않습니다.
    const prefs = sub.preferences || { workPhoto: true, file: false, folder: false };
    if (!prefs[kind]) {
      skipped += 1;
      continue;
    }
    if (seenEndpoints.has(sub.endpoint)) {
      skipped += 1;
      continue;
    }
    seenEndpoints.add(sub.endpoint);
    targets.push(sub);
  }

  await Promise.all(
    targets.map(async (sub) => {
      try {
        const status = await sendWebPush(workerEnv, sub, payload, { topic: 'nas-upload' });
        if (status === 404 || status === 410) {
          // 구독이 만료/해지된 기기 — 문서를 정리합니다.
          removed += 1;
          if (sub.name) await deletePushSubscriptionDoc(caller, sub.name);
        } else if (status >= 200 && status < 300) {
          sent += 1;
        } else {
          failed += 1;
        }
      } catch {
        failed += 1;
      }
    })
  );

  return json({ ok: true, sent, failed, removed, skipped }, 200, cors);
}

/**
 * 테스트 푸시: 호출자 본인의 구독 기기로만 보냅니다(알림 진단용).
 * 종류 선택(preferences)은 보지 않으므로, 이게 오면 구독·발송 경로는 정상이고
 * 업로드 알림이 안 오는 건 종류 설정이나 올린 사람 쪽 문제로 좁혀집니다.
 */
async function handlePushTest(workerEnv, cors, caller, workspaceId) {
  if (!workerEnv.VAPID_PRIVATE_KEY) {
    return json(
      { ok: false, error: 'Worker에 VAPID_PRIVATE_KEY가 설정되지 않았습니다.', code: 'push_not_configured' },
      500,
      cors
    );
  }
  let subscriptions;
  try {
    subscriptions = await listPushSubscriptions(workerEnv, caller, workspaceId);
  } catch (err) {
    return json(
      { ok: false, error: err instanceof Error ? err.message : '알림 구독 조회 실패' },
      502,
      cors
    );
  }

  // 본인 구독만, 중복 엔드포인트와 깨진 구독은 제외합니다.
  const seenEndpoints = new Set();
  const targets = [];
  for (const sub of subscriptions) {
    if (sub.uid !== caller.uid || !sub.endpoint || !sub.p256dh || !sub.auth) continue;
    if (seenEndpoints.has(sub.endpoint)) continue;
    seenEndpoints.add(sub.endpoint);
    targets.push(sub);
  }

  const payload = JSON.stringify({
    title: '경남회관 NAS',
    body: '테스트 알림입니다. 알림이 잘 오고 있어요.',
    url: '/nas/',
  });

  let sent = 0;
  let failed = 0;
  let removed = 0;
  await Promise.all(
    targets.map(async (sub) => {
      try {
        const status = await sendWebPush(workerEnv, sub, payload, {
          topic: 'nas-test',
          urgency: 'high',
          ttl: '300',
        });
        if (status === 404 || status === 410) {
          // 구독이 만료/해지된 기기 — 문서를 정리합니다.
          removed += 1;
          if (sub.name) await deletePushSubscriptionDoc(caller, sub.name);
        } else if (status >= 200 && status < 300) {
          sent += 1;
        } else {
          failed += 1;
        }
      } catch {
        failed += 1;
      }
    })
  );

  return json(
    { ok: true, sent, failed, removed, subscriptions: targets.length },
    200,
    cors
  );
}

/* ------------------- 검침 앱 계획 알람 푸시 (GUNCHIM) ------------------- */
/*
 * 검침 앱에서 알람을 설정하면 발송 시각(5분 전·10초 전)을 이 Worker에 등록하고,
 * 크론 트리거(매분)가 발송 시각이 된 항목을 Web Push로 보냅니다.
 * 등록 정보는 ONEDRIVE_KV에 'gunchim-alarm:<해시>' 키로 저장합니다.
 * 키 해시는 syncCode+구독 엔드포인트로 만들어, 같은 구독+syncCode 조합만
 * 자기 등록을 덮어쓰거나 지울 수 있습니다.
 * 크론이 매분 KV list를 호출하면 무료 한도(하루 1000회)를 넘으므로,
 * 등록 키 목록은 인덱스 키 하나('gunchim-alarm-index', {키: 다음 발송 시각})에
 * 유지하고 크론은 인덱스만 읽습니다. 인덱스가 없을 때만(배포 직후 1회)
 * 기존 등록 키를 list로 읽어 인덱스를 만들어, 이미 등록된 알람도 그대로 동작합니다.
 * 크론 설정: 대시보드 Workers > teamvault-nas-r2 > Settings > Triggers >
 * Cron Triggers에 '* * * * *' (매분) 추가 필요.
 */

const GUNCHIM_ALARM_PREFIX = 'gunchim-alarm:';
const GUNCHIM_ALARM_INDEX_KEY = 'gunchim-alarm-index';
const GUNCHIM_SYNC_CODE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/;

/** 구독 1건에 Web Push 발송. 푸시 서비스 HTTP 상태를 반환합니다. */
async function sendWebPush(workerEnv, sub, payload, { topic = 'nas-upload', urgency = 'normal', ttl = '86400' } = {}) {
  const encrypted = await encryptWebPushPayload({
    p256dh: sub.p256dh,
    auth: sub.auth,
    payload,
  });
  const authorization = await buildVapidAuthorization(
    sub.endpoint,
    workerEnv.VAPID_PRIVATE_KEY,
    workerEnv.VAPID_SUBJECT
  );
  const res = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: authorization,
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: ttl,
      Urgency: urgency,
      Topic: topic,
    },
    body: encrypted,
  });
  return res.status;
}

function parseGunchimSubscription(value) {
  const endpoint = String(value?.endpoint || '');
  const p256dh = String(value?.keys?.p256dh || value?.p256dh || '');
  const auth = String(value?.keys?.auth || value?.auth || '');
  let url;
  try {
    url = new URL(endpoint);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || endpoint.length > 2048) return null;
  if (!/^[A-Za-z0-9_-]{80,120}$/.test(p256dh)) return null;
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(auth)) return null;
  return { endpoint, p256dh, auth };
}

async function gunchimAlarmKey(syncCode, endpoint) {
  return GUNCHIM_ALARM_PREFIX + (await sha256Hex(`${syncCode}\n${endpoint}`));
}

/** 인덱스 원본(JSON)을 {등록 키: 다음 발송 시각} 객체로 검증해 반환. 깨졌으면 null. */
function parseGunchimAlarmIndex(raw) {
  if (!raw) return null;
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const index = {};
  for (const [key, nextAt] of Object.entries(parsed)) {
    if (key.startsWith(GUNCHIM_ALARM_PREFIX) && Number.isFinite(Number(nextAt))) {
      index[key] = Number(nextAt);
    }
  }
  return index;
}

async function saveGunchimAlarmIndex(workerEnv, index) {
  // 인덱스는 "마이그레이션 완료" 표시이기도 해서 만료 없이 유지합니다 (빈 객체여도).
  return kvPut(workerEnv, GUNCHIM_ALARM_INDEX_KEY, JSON.stringify(index));
}

/**
 * 알람 인덱스를 읽습니다. 인덱스가 없거나 깨졌으면 기존 등록 키를 list로
 * 한 번만 읽어 인덱스를 만들어 저장합니다(배포 직후 마이그레이션).
 * 마이그레이션에 실패하면 null을 반환해, 호출자가 인덱스를 덮어써
 * 기존 등록을 고아로 만들지 않게 합니다.
 */
async function loadGunchimAlarmIndex(workerEnv) {
  const existing = parseGunchimAlarmIndex(await kvGet(workerEnv, GUNCHIM_ALARM_INDEX_KEY));
  if (existing) return existing;

  const kv = onedriveKv(workerEnv);
  if (!kv) return null;
  const index = {};
  try {
    let cursor;
    for (let page = 0; page < 10; page += 1) {
      const listed = await kv.list({ prefix: GUNCHIM_ALARM_PREFIX, cursor });
      for (const entry of listed.keys || []) {
        let record = null;
        try {
          record = JSON.parse((await kv.get(entry.name)) || 'null');
        } catch {
          record = null;
        }
        const times = Array.isArray(record?.fireTimes)
          ? record.fireTimes.map((item) => Number(item?.at)).filter(Number.isFinite)
          : [];
        if (record?.subscription && times.length > 0) {
          index[entry.name] = Math.min(...times);
        }
      }
      if (listed.list_complete || !listed.cursor) break;
      cursor = listed.cursor;
    }
  } catch {
    return null;
  }
  if (!(await saveGunchimAlarmIndex(workerEnv, index))) return null;
  return index;
}

async function handleGunchimAlarm(request, workerEnv, cors) {
  if (!onedriveKv(workerEnv)) {
    return json({ ok: false, error: 'Worker에 ONEDRIVE_KV 바인딩이 없습니다.', code: 'kv_not_configured' }, 500, cors);
  }
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: 'JSON 본문이 필요합니다.' }, 400, cors);
  }
  const syncCode = String(body?.syncCode || '').trim();
  if (!GUNCHIM_SYNC_CODE_PATTERN.test(syncCode)) {
    return json({ ok: false, error: '동기화 코드 형식이 올바르지 않습니다.', code: 'invalid_sync_code' }, 400, cors);
  }
  const sub = parseGunchimSubscription(body?.subscription);
  if (!sub) {
    return json({ ok: false, error: '푸시 구독 정보가 올바르지 않습니다.', code: 'invalid_subscription' }, 400, cors);
  }
  const key = await gunchimAlarmKey(syncCode, sub.endpoint);

  if (request.method === 'DELETE') {
    const index = await loadGunchimAlarmIndex(workerEnv);
    await kvDelete(workerEnv, key);
    if (index && key in index) {
      delete index[key];
      await saveGunchimAlarmIndex(workerEnv, index);
    }
    return json({ ok: true, removed: true }, 200, cors);
  }

  // POST: 발송 목록 등록 (같은 구독+syncCode의 기존 등록을 덮어씀)
  const now = Date.now();
  const rawTimes = Array.isArray(body?.fireTimes) ? body.fireTimes : [];
  if (rawTimes.length < 1 || rawTimes.length > 4) {
    return json({ ok: false, error: '발송 시각은 1~4개여야 합니다.', code: 'invalid_fire_times' }, 400, cors);
  }
  const fireTimes = [];
  for (const item of rawTimes) {
    const at = Math.floor(Number(item?.at));
    // 너무 과거(1분 초과)거나 너무 먼 미래(7일 초과)인 시각은 거부
    if (!Number.isFinite(at) || at < now - 60000 || at > now + 7 * 24 * 3600000) {
      return json({ ok: false, error: '발송 시각이 올바르지 않습니다.', code: 'invalid_fire_times' }, 400, cors);
    }
    fireTimes.push({
      at,
      title: sanitizeNotifyText(item?.title, 60) || '⏰ 검침 알림',
      body: sanitizeNotifyText(item?.body, 160),
      tag: sanitizeNotifyText(item?.tag, 40) || 'plan-alarm',
    });
  }
  fireTimes.sort((a, b) => a.at - b.at);
  // 인덱스를 먼저 확보(필요하면 기존 등록 마이그레이션)한 뒤 기록을 씁니다.
  const index = await loadGunchimAlarmIndex(workerEnv);
  if (!index) {
    return json({ ok: false, error: '알람 등록 저장에 실패했습니다.', code: 'kv_write_failed' }, 502, cors);
  }
  const record = { subscription: sub, fireTimes, updatedAt: now };
  // 마지막 발송 뒤 1시간이면 KV에서도 자동 삭제
  const ttlSeconds = Math.max(3600, Math.ceil((fireTimes[fireTimes.length - 1].at - now) / 1000) + 3600);
  const saved = await kvPut(workerEnv, key, JSON.stringify(record), { expirationTtl: ttlSeconds });
  if (!saved) {
    return json({ ok: false, error: '알람 등록 저장에 실패했습니다.', code: 'kv_write_failed' }, 502, cors);
  }
  index[key] = fireTimes[0].at;
  if (!(await saveGunchimAlarmIndex(workerEnv, index))) {
    // 기록은 있지만 인덱스에 없으면 크론이 찾지 못하므로 실패로 알립니다(재시도 가능).
    return json({ ok: false, error: '알람 등록 저장에 실패했습니다.', code: 'kv_write_failed' }, 502, cors);
  }
  return json({ ok: true, registered: fireTimes.length }, 200, cors);
}

/**
 * 크론(매분): 발송 시각이 됐거나 65초 안에 닥친 항목을 보냅니다.
 * 10초 전 알람 정확도를 위해, 이번 분 안에 닥친 항목은 그 시각까지 기다렸다 보냅니다.
 * 2분 넘게 지난 항목은 이미 의미가 없어 조용히 버립니다.
 */
async function runGunchimAlarmCron(workerEnv) {
  const kv = onedriveKv(workerEnv);
  if (!kv || !workerEnv.VAPID_PRIVATE_KEY) return;
  const now = Date.now();
  const horizon = now + 65000;

  // list 대신 인덱스 키 하나만 읽습니다 (인덱스가 없을 때만 1회 마이그레이션).
  const index = await loadGunchimAlarmIndex(workerEnv);
  if (!index) return;
  const dueEntries = Object.entries(index).filter(([, nextAt]) => nextAt <= horizon);
  if (dueEntries.length === 0) return;

  // 처리 결과로 인덱스에 반영할 변경: 키 -> 새 다음 발송 시각, 또는 null(제거)
  const indexChanges = new Map();

  await Promise.all(
    dueEntries.map(async ([key]) => {
      let record;
      try {
        record = JSON.parse((await kv.get(key)) || 'null');
      } catch {
        record = null;
      }
      if (!record || !record.subscription || !Array.isArray(record.fireTimes)) {
        await kvDelete(workerEnv, key);
        indexChanges.set(key, null);
        return;
      }
      const due = record.fireTimes.filter((item) => item.at <= horizon);
      const remaining = record.fireTimes.filter((item) => item.at > horizon);
      if (due.length === 0) {
        // 인덱스의 다음 시각이 실제 기록과 어긋난 경우 실제 값으로 맞춥니다.
        if (remaining.length > 0) indexChanges.set(key, Math.min(...remaining.map((item) => item.at)));
        else indexChanges.set(key, null);
        return;
      }

      let subscriptionGone = false;
      for (const item of due) {
        if (item.at < now - 120000) continue; // 너무 늦은 알람은 버림
        const waitMs = item.at - Date.now();
        if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
        try {
          const status = await sendWebPush(
            workerEnv,
            record.subscription,
            JSON.stringify({ title: item.title, body: item.body, tag: item.tag, url: '/GUNCHIM/' }),
            { topic: 'gunchim-alarm', urgency: 'high', ttl: '300' }
          );
          if (status === 404 || status === 410) subscriptionGone = true;
        } catch {
          // 발송 실패는 다음 크론에서 재시도하지 않음 (시각이 지나면 의미 없음)
        }
      }

      if (subscriptionGone || remaining.length === 0) {
        await kvDelete(workerEnv, key);
        indexChanges.set(key, null);
      } else {
        record.fireTimes = remaining;
        record.updatedAt = Date.now();
        const ttlSeconds = Math.max(3600, Math.ceil((remaining[remaining.length - 1].at - Date.now()) / 1000) + 3600);
        await kvPut(workerEnv, key, JSON.stringify(record), { expirationTtl: ttlSeconds });
        indexChanges.set(key, Math.min(...remaining.map((item) => item.at)));
      }
    })
  );

  if (indexChanges.size === 0) return;
  // 발송 대기(최대 65초) 중 새로 등록/취소된 항목을 덮어쓰지 않도록
  // 인덱스를 다시 읽어, 처리한 키가 그사이 바뀌지 않았을 때만 반영합니다.
  const fresh = parseGunchimAlarmIndex(await kvGet(workerEnv, GUNCHIM_ALARM_INDEX_KEY)) || index;
  let changed = false;
  for (const [key, nextAt] of indexChanges) {
    if (fresh[key] !== index[key]) continue; // 그사이 재등록/취소됨
    if (nextAt === null) {
      if (key in fresh) { delete fresh[key]; changed = true; }
    } else if (fresh[key] !== nextAt) {
      fresh[key] = nextAt;
      changed = true;
    }
  }
  if (changed) await saveGunchimAlarmIndex(workerEnv, fresh);
}

/* ------------------------------ router ----------------------------- */

async function authenticate(request, workerEnv, cors) {
  const authHeader = request.headers.get('Authorization') || '';
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!bearer) {
    return { response: json({ ok: false, error: '로그인이 필요합니다. (Authorization: Bearer <ID Token>)' }, 401, cors) };
  }
  const projectId = workerEnv.FIREBASE_PROJECT_ID || '';
  if (!projectId) {
    return { response: json({ ok: false, error: 'Worker에 FIREBASE_PROJECT_ID가 설정되지 않았습니다.' }, 500, cors) };
  }
  try {
    const caller = await verifyFirebaseIdToken(bearer, projectId);
    return { caller: { ...caller, token: bearer } };
  } catch (err) {
    return { response: json({ ok: false, error: err instanceof Error ? err.message : '토큰 검증 실패' }, 401, cors) };
  }
}

/* ------------------------- 워크스페이스 인가 ------------------------ */

const ROLE_RANK = { viewer: 1, editor: 2, admin: 3, owner: 4 };

function requiredRoleForOneDrivePath(path) {
  if (path === '/onedrive/auth-url') return 'admin';
  if (path === '/onedrive/upload-session' || path === '/onedrive/upload-proxy' || path === '/onedrive/delete') return 'editor';
  // status, quota, download-url, content, 그 외 OneDrive 경로는 멤버(viewer) 이상
  return 'viewer';
}

/**
 * X-Workspace-Id 헤더의 워크스페이스에서 호출자가 멤버인지, 역할이 최소 역할
 * 이상인지 Firestore REST로 확인합니다. 호출자 본인 토큰으로 본인 멤버 문서를
 * 읽으므로 Firestore 규칙(멤버만 get 허용)이 그대로 적용됩니다.
 */
async function authorizeWorkspace(request, workerEnv, cors, caller, minRole) {
  const workspaceId = String(request.headers.get('X-Workspace-Id') || '').trim();
  if (!workspaceId || !/^[A-Za-z0-9_-]{1,128}$/.test(workspaceId)) {
    return { response: json({ ok: false, error: '워크스페이스 정보가 없습니다. 다시 로그인한 뒤 시도해 주세요.', code: 'workspace_required' }, 403, cors) };
  }
  const projectId = workerEnv.FIREBASE_PROJECT_ID || '';
  // 앱은 named database를 사용한다 (firebase-applet-config.json의 firestoreDatabaseId).
  const databaseId = workerEnv.FIRESTORE_DATABASE_ID || 'ai-studio-dc1b655c-e98f-4166-ab79-b16c40ed8095';
  const docPath = `workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(caller.uid)}`;
  let res;
  try {
    res = await fetch(
      `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents/${docPath}`,
      { headers: { Authorization: `Bearer ${caller.token}` } }
    );
  } catch {
    return { response: json({ ok: false, error: '권한 확인 중 오류가 발생했습니다. 잠시 뒤 다시 시도해 주세요.', code: 'authz_unavailable' }, 502, cors) };
  }
  if (res.status === 404 || res.status === 403) {
    return { response: json({ ok: false, error: '이 워크스페이스의 멤버가 아닙니다.', code: 'not_a_member' }, 403, cors) };
  }
  if (!res.ok) {
    return { response: json({ ok: false, error: '권한 확인 중 오류가 발생했습니다. 잠시 뒤 다시 시도해 주세요.', code: 'authz_unavailable' }, 502, cors) };
  }
  const doc = await res.json().catch(() => null);
  const role = String(doc?.fields?.role?.stringValue || '');
  if (!ROLE_RANK[role] || ROLE_RANK[role] < ROLE_RANK[minRole]) {
    return { response: json({ ok: false, error: '이 작업을 수행할 권한이 없습니다.', code: 'insufficient_role' }, 403, cors) };
  }
  return { workspaceId, role };
}

export default {
  // 크론 트리거(매분 '* * * * *'): 검침 알람 발송 시각 확인
  async scheduled(event, workerEnv, ctx) {
    ctx.waitUntil(runGunchimAlarmCron(workerEnv));
  },

  async fetch(request, workerEnv) {
    const url = new URL(request.url);
    const origin = resolveOrigin(request, workerEnv);
    const cors = {
      'Access-Control-Allow-Origin': origin || 'null',
      Vary: 'Origin',
      'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization,Content-Type,X-Workspace-Id,X-Upload-Path,X-Upload-File-Name',
      'Access-Control-Expose-Headers': 'Content-Length, Content-Type',
      'Access-Control-Max-Age': '3600',
    };

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (path === '/' || path === '/health') {
      // 인증 없는 엔드포인트라 내부 구성 정보는 노출하지 않습니다.
      return json({ ok: true, configured: oneDriveConfigured(workerEnv) }, 200, cors);
    }

    // Microsoft OAuth 콜백: 브라우저 리다이렉트(인증 헤더 없음), state로 보호됩니다.
    if (path === '/onedrive/callback') {
      if (request.method !== 'GET') {
        return json({ ok: false, error: 'GET 요청만 지원합니다.' }, 405, cors);
      }
      return handleOneDriveCallback(request, workerEnv, url);
    }

    // OneDrive API (Firebase ID Token 필요)
    if (path === '/onedrive' || path.startsWith('/onedrive/')) {
      const auth = await authenticate(request, workerEnv, cors);
      if (auth.response) return auth.response;
      const authz = await authorizeWorkspace(
        request,
        workerEnv,
        cors,
        auth.caller,
        requiredRoleForOneDrivePath(path)
      );
      if (authz.response) return authz.response;
      try {
        return await handleOneDriveApi(request, workerEnv, url, path, auth.caller, cors);
      } catch (err) {
        const status = err && err.status ? err.status : 500;
        return json(
          { ok: false, error: err instanceof Error ? err.message : 'OneDrive 요청 처리 실패' },
          status,
          cors
        );
      }
    }

    // 검침 앱 계획 알람 푸시 등록/취소 (syncCode 형식 검증 + 구독 해시 키)
    if (path === '/gunchim/alarm') {
      if (request.method !== 'POST' && request.method !== 'DELETE') {
        return json({ ok: false, error: 'POST 또는 DELETE 요청만 지원합니다.' }, 405, cors);
      }
      try {
        return await handleGunchimAlarm(request, workerEnv, cors);
      } catch (err) {
        return json(
          { ok: false, error: err instanceof Error ? err.message : '알람 등록 처리 실패' },
          500,
          cors
        );
      }
    }

    // 업로드 푸시 알림 (Firebase ID Token + 워크스페이스 editor 이상)
    if (path === '/push/notify') {
      if (request.method !== 'POST') {
        return json({ ok: false, error: 'POST 요청만 지원합니다.' }, 405, cors);
      }
      const auth = await authenticate(request, workerEnv, cors);
      if (auth.response) return auth.response;
      const authz = await authorizeWorkspace(request, workerEnv, cors, auth.caller, 'editor');
      if (authz.response) return authz.response;
      try {
        return await handlePushNotify(request, workerEnv, cors, auth.caller, authz.workspaceId);
      } catch (err) {
        const status = err && err.status ? err.status : 500;
        return json(
          { ok: false, error: err instanceof Error ? err.message : '알림 발송 실패' },
          status,
          cors
        );
      }
    }

    // 테스트 푸시 (Firebase ID Token + 워크스페이스 멤버, 본인 기기로만 발송)
    if (path === '/push/test') {
      if (request.method !== 'POST') {
        return json({ ok: false, error: 'POST 요청만 지원합니다.' }, 405, cors);
      }
      const auth = await authenticate(request, workerEnv, cors);
      if (auth.response) return auth.response;
      const authz = await authorizeWorkspace(request, workerEnv, cors, auth.caller, 'viewer');
      if (authz.response) return authz.response;
      try {
        return await handlePushTest(workerEnv, cors, auth.caller, authz.workspaceId);
      } catch (err) {
        const status = err && err.status ? err.status : 500;
        return json(
          { ok: false, error: err instanceof Error ? err.message : '테스트 알림 발송 실패' },
          status,
          cors
        );
      }
    }

    // R2 저장소는 더 이상 사용하지 않으므로 presign은 원칙적으로 비활성화합니다.
    // 단, 옛 r2:// 파일의 영구 삭제(휴지통 비우기 등)를 위해 DELETE 목적만
    // Firebase 토큰 + 워크스페이스 멤버십(editor 이상) 확인 후 허용합니다.
    // GET/PUT/HEAD presign은 계속 410입니다.
    if (path === '/presign' || path === '/api/presign') {
      if (request.method !== 'POST') {
        return json({ ok: false, error: 'POST 요청만 지원합니다.' }, 405, cors);
      }
      const body = await request.json().catch(() => null);
      const method = String(body?.method || '').toUpperCase();
      if (method !== 'DELETE') {
        return json({ ok: false, error: 'R2 저장소는 더 이상 사용하지 않습니다.', code: 'r2_disabled' }, 410, cors);
      }
      const auth = await authenticate(request, workerEnv, cors);
      if (auth.response) return auth.response;
      const authz = await authorizeWorkspace(request, workerEnv, cors, auth.caller, 'editor');
      if (authz.response) return authz.response;
      const key = String(body?.key || '');
      if (!key || key.length > 1024 || key.includes('..') || key.startsWith('/')) {
        return json({ ok: false, error: '삭제할 파일 경로가 올바르지 않습니다.', code: 'invalid_key' }, 400, cors);
      }
      // 다른 워크스페이스의 옛 파일을 지우지 못하게 키 안의 워크스페이스 구간을 확인합니다.
      if (!key.split('/').includes(authz.workspaceId)) {
        return json({ ok: false, error: '이 워크스페이스의 파일이 아닙니다.', code: 'not_own_workspace' }, 403, cors);
      }
      if (!workerEnv.R2_ACCOUNT_ID || !workerEnv.R2_BUCKET_NAME || !workerEnv.R2_ACCESS_KEY_ID || !workerEnv.R2_SECRET_ACCESS_KEY) {
        return json({ ok: false, error: 'Worker에 R2 설정이 없습니다.', code: 'r2_not_configured' }, 500, cors);
      }
      const expiresIn = Math.min(900, Math.max(60, Number(body?.expiresIn) || 300));
      const url = await presignS3Url(workerEnv, { method: 'DELETE', key, expiresIn });
      return json({ ok: true, url }, 200, cors);
    }

    return json({ ok: false, error: 'not_found' }, 404, cors);
  },
};

export {
  presignS3Url,
  verifyFirebaseIdToken,
  encryptWebPushPayload,
  buildVapidAuthorization,
  VAPID_PUBLIC_KEY,
};
