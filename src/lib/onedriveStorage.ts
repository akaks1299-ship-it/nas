import type { GitHubStorageConfig, NasNode } from '../types/nas';
import { auth } from './firebase';
import {
  createAbortError,
  isAbortError,
  readResponseBlobWithProgress,
  throwIfAborted,
  type DownloadTransferOptions,
} from './downloadTransfer';

/**
 * Microsoft OneDrive (1TB) 무료 저장소 클라이언트
 * ------------------------------------------------------------------
 * 파일 본문은 Worker가 아닌 Microsoft Graph와 브라우저가 직접 주고받습니다.
 *   · 업로드: Worker(/onedrive/upload-session)가 Firebase 로그인 토큰을 검증한 뒤
 *            Graph createUploadSession URL을 발급 → 브라우저가 청크(10MiB)로 직접 PUT.
 *            브라우저가 업로드 세션 호스트 연결을 막아 직접 업로드가 최종 실패하면
 *            50MB 이하 파일은 Worker(/onedrive/upload-proxy) 경유로 자동 폴백합니다.
 *   · 다운로드/미리보기: Worker(/onedrive/download-url)가 받은 @microsoft.graph.downloadUrl로
 *            브라우저가 직접 받고, CORS 등으로 막히면 Worker(/onedrive/content) 프록시로 대체.
 *   · 삭제: Worker(/onedrive/delete)가 Graph DELETE 호출.
 *
 * [중요 · Firestore 규칙 호환]
 * 배포된 Firestore 규칙은 storageConfig 문서를 `github` 한 종류만, 노드 storageProvider를
 * `none | github | firebase_inline | external_link` 네 가지만 허용합니다. 규칙을 다시
 * 배포하지 않고 OneDrive를 쓰기 위해 R2와 같은 방식으로 기존 문서에 마커를 넣습니다.
 *   · 저장소 설정(workspaces/{wsId}/storageConfig/github):
 *       owner = '__onedrive__', repo = OneDrive 루트 폴더명('TeamVault-NAS'),
 *       branch = 'auto', accessToken = Worker URL, basePath = 'ws'
 *   · 파일 노드: storageProvider = 'github', githubPath = 'onedrive://<itemId>'
 *     githubRepo = OneDrive 루트 폴더명, githubSha = eTag/cTag
 */

export const ONEDRIVE_CONFIG_MARKER = '__onedrive__';
export const DEFAULT_ONEDRIVE_WORKER_URL = 'https://teamvault-nas-r2.akaks1299.workers.dev';
export const DEFAULT_ONEDRIVE_ROOT_FOLDER = 'TeamVault-NAS';
export const ONEDRIVE_REGION = 'auto';

/** Microsoft 365 개인 OneDrive 기본 용량 (참고 표시용) */
export const ONEDRIVE_BASE_QUOTA_BYTES = 1024 * 1024 * 1024 * 1024; // 1TB
/**
 * NAS 저장 상한 — 도범님 요청으로 OneDrive 1TB 전체를 열지 않고 이 앱이 저장하는
 * 워크스페이스 파일 합계가 100GB를 넘으면 업로드를 차단합니다. (R2의 9GB 안전 상한과 같은 방식)
 */
export const ONEDRIVE_SAFE_LIMIT_BYTES = 100 * 1024 * 1024 * 1024; // 100GB

/** Graph 업로드 세션 청크 크기: 320KiB의 배수(10MiB = 320KiB × 32) */
export const ONEDRIVE_CHUNK_BYTES = 10 * 1024 * 1024;

/** Worker 경유(프록시) 폴백 업로드 상한 — Worker 요청/메모리 제한을 고려한 값 */
export const ONEDRIVE_PROXY_MAX_BYTES = 50 * 1024 * 1024;

export interface OneDriveConfigView {
  workerUrl: string;
  rootFolder: string;
  basePath: string;
}

export interface OneDriveQuota {
  total: number;
  used: number;
  remaining: number;
  deleted?: number;
}

export interface OneDriveStatus {
  ok: boolean;
  configured: boolean;
  connected: boolean;
  needsAuth?: boolean;
  rootFolder?: string;
  ownerName?: string;
  ownerEmail?: string;
  quota?: OneDriveQuota | null;
  error?: string;
  code?: string;
}

export interface OneDriveUploadResult {
  itemId: string;
  path: string;
  rootFolder: string;
  etag: string;
}

export function isOneDriveStorageConfig(config: GitHubStorageConfig | null | undefined): boolean {
  return Boolean(config && config.owner === ONEDRIVE_CONFIG_MARKER);
}

export function isOneDriveNode(
  node: Pick<NasNode, 'storageProvider' | 'githubPath'> | null | undefined
): boolean {
  return Boolean(
    node && node.storageProvider === 'github' && (node.githubPath || '').startsWith('onedrive://')
  );
}

export function parseOneDrivePath(path: string): string | null {
  if (!path || !path.startsWith('onedrive://')) return null;
  const itemId = path.slice('onedrive://'.length).trim();
  return itemId || null;
}

export function oneDrivePathForNode(itemId: string): string {
  return `onedrive://${itemId}`;
}

export function readOneDriveConfig(
  config: GitHubStorageConfig | null | undefined
): OneDriveConfigView {
  if (!isOneDriveStorageConfig(config) || !config) {
    return {
      workerUrl: DEFAULT_ONEDRIVE_WORKER_URL,
      rootFolder: DEFAULT_ONEDRIVE_ROOT_FOLDER,
      basePath: 'ws',
    };
  }
  return {
    workerUrl: (config.accessToken || DEFAULT_ONEDRIVE_WORKER_URL).trim().replace(/\/+$/, ''),
    rootFolder: (config.repo || DEFAULT_ONEDRIVE_ROOT_FOLDER).trim() || DEFAULT_ONEDRIVE_ROOT_FOLDER,
    basePath: (config.basePath || 'ws').replace(/^\/+|\/+$/g, '') || 'ws',
  };
}

/**
 * OneDrive 노드에 쓸 Worker URL — 현재 저장소 엔진이 OneDrive가 아니게 바뀌어도
 * 기존 onedrive:// 파일을 계속 다운로드·미리보기·삭제할 수 있도록 기본 Worker를 사용합니다.
 */
export function resolveOneDriveWorkerUrl(
  config: GitHubStorageConfig | null | undefined
): string {
  if (isOneDriveStorageConfig(config) && config?.accessToken) {
    return config.accessToken.trim().replace(/\/+$/, '');
  }
  return DEFAULT_ONEDRIVE_WORKER_URL;
}

function sanitizeOneDriveFileName(fileName: string): string {
  return (fileName || 'file')
    .replace(/[\\/:*?"<>|#%{}^~[\]`]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100) || 'file';
}

function monthSegment(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

export function buildOneDriveFolderPath(
  keyPrefix: string,
  workspaceId: string
): string {
  const prefix = (keyPrefix || 'ws').replace(/^\/+|\/+$/g, '');
  return [prefix, workspaceId, monthSegment()].filter(Boolean).join('/');
}

/** 워크스페이스에서 OneDrive에 저장된(휴지통 제외) 파일 용량 합계 */
export function oneDriveUsageBytes(nodes: NasNode[]): number {
  return nodes.reduce((sum, node) => {
    if (node.type !== 'file' || node.isTrashed) return sum;
    return isOneDriveNode(node) ? sum + Math.max(0, node.size || 0) : sum;
  }, 0);
}

export function oneDriveQuotaState(usedBytes: number, incomingBytes: number) {
  const after = usedBytes + Math.max(0, incomingBytes);
  return {
    usedBytes,
    after,
    limitBytes: ONEDRIVE_SAFE_LIMIT_BYTES,
    freeLimitBytes: ONEDRIVE_BASE_QUOTA_BYTES,
    exceeded: after > ONEDRIVE_SAFE_LIMIT_BYTES,
    remainingBytes: Math.max(0, ONEDRIVE_SAFE_LIMIT_BYTES - usedBytes),
    percent: Math.min(100, (after / ONEDRIVE_SAFE_LIMIT_BYTES) * 100),
  };
}

/** OneDrive 저장 상한 100GB 초과 시 업로드를 막고 사용자에게 보여줄 메시지를 만듭니다. */
export function assertOneDriveQuota(nodes: NasNode[], incomingBytes: number): void {
  const state = oneDriveQuotaState(oneDriveUsageBytes(nodes), incomingBytes);
  if (!state.exceeded) return;
  const usedGb = (state.usedBytes / (1024 * 1024 * 1024)).toFixed(2);
  const incomingMb = (Math.max(0, incomingBytes) / (1024 * 1024)).toFixed(1);
  throw new Error(
    `저장 용량이 부족합니다. 총 용량 100GB, 현재 ${usedGb}GB 사용 중입니다. 휴지통을 비우면 용량이 확보됩니다.`
  );
}

/**
 * 현재 워크스페이스 ID — Worker 인가(X-Workspace-Id 헤더)에 사용됩니다.
 * 워크스페이스가 정해지거나 바뀔 때 App에서 호출해 주세요. 설정되지 않으면
 * Worker가 403으로 거부합니다.
 */
let currentOneDriveWorkspaceId = '';

export function setOneDriveWorkspaceId(workspaceId: string | null | undefined): void {
  currentOneDriveWorkspaceId = String(workspaceId || '').trim();
}

/** 옛 R2 파일 삭제 presign 등 다른 Worker 인가에도 같은 워크스페이스 ID를 씁니다. */
export function getCurrentWorkspaceId(): string {
  return currentOneDriveWorkspaceId;
}

function workspaceHeaders(): Record<string, string> {
  return currentOneDriveWorkspaceId
    ? { 'X-Workspace-Id': currentOneDriveWorkspaceId }
    : {};
}

async function requireIdToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('로그인이 필요합니다. 다시 로그인한 뒤 시도해 주세요.');
  return user.getIdToken();
}

async function workerJson(
  workerUrl: string,
  path: string,
  init: { method?: string; body?: unknown; signal?: AbortSignal } = {}
): Promise<{ res: Response; data: Record<string, unknown> | null }> {
  const token = await requireIdToken();
  const base = (workerUrl || DEFAULT_ONEDRIVE_WORKER_URL).trim().replace(/\/+$/, '');
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    ...workspaceHeaders(),
  };
  const requestInit: RequestInit = { method: init.method || 'GET', headers };
  if (init.signal) requestInit.signal = init.signal;
  if (init.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    requestInit.body = JSON.stringify(init.body);
  }
  const res = await fetch(`${base}${path}`, requestInit);
  const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  return { res, data };
}

export async function testOneDriveWorker(rawWorkerUrl: string): Promise<{
  ok: boolean;
  message: string;
  workerUrl: string;
  configured: boolean;
  kvBound: boolean;
  rootFolder: string;
}> {
  const workerUrl = (rawWorkerUrl || DEFAULT_ONEDRIVE_WORKER_URL).trim().replace(/\/+$/, '');
  if (!/^https:\/\//i.test(workerUrl)) {
    return {
      ok: false,
      message: 'Worker URL은 https:// 로 시작해야 합니다.',
      workerUrl,
      configured: false,
      kvBound: false,
      rootFolder: DEFAULT_ONEDRIVE_ROOT_FOLDER,
    };
  }
  try {
    const res = await fetch(`${workerUrl}/health`, { method: 'GET' });
    if (!res.ok) {
      return {
        ok: false,
        message: `Worker 응답 오류 (HTTP ${res.status})`,
        workerUrl,
        configured: false,
        kvBound: false,
        rootFolder: DEFAULT_ONEDRIVE_ROOT_FOLDER,
      };
    }
    const data = await res.json().catch(() => null);
    if (!data || data.ok !== true) {
      return {
        ok: false,
        message: 'Worker가 TeamVault 저장소 Worker 형식의 응답을 주지 않았습니다.',
        workerUrl,
        configured: false,
        kvBound: false,
        rootFolder: DEFAULT_ONEDRIVE_ROOT_FOLDER,
      };
    }
    // /health는 인증 없는 엔드포인트라 { ok, configured }만 반환합니다.
    // KV 바인딩·루트 폴더는 더 이상 health로 알 수 없어 기본값으로 둡니다
    // (실제 연결 상태는 fetchOneDriveStatus로 확인).
    const od = data.onedrive && typeof data.onedrive === 'object' ? data.onedrive : {};
    const configured = Boolean(data.configured ?? od.configured);
    const kvBound = od.kvBound === undefined ? true : Boolean(od.kvBound);
    const rootFolder = String(od.rootFolder || DEFAULT_ONEDRIVE_ROOT_FOLDER);
    const message = configured
      ? 'Worker 연결 확인 · OneDrive 사용 가능'
      : 'Worker 연결 확인 · OneDrive 설정(MS_CLIENT_ID/MS_CLIENT_SECRET)이 아직 등록되지 않았습니다.';
    return { ok: true, message, workerUrl, configured, kvBound, rootFolder };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? `Worker에 연결할 수 없습니다. (${err.message})` : 'Worker 연결 실패',
      workerUrl,
      configured: false,
      kvBound: false,
      rootFolder: DEFAULT_ONEDRIVE_ROOT_FOLDER,
    };
  }
}

export async function fetchOneDriveStatus(rawWorkerUrl: string): Promise<OneDriveStatus> {
  const workerUrl = (rawWorkerUrl || DEFAULT_ONEDRIVE_WORKER_URL).trim().replace(/\/+$/, '');
  try {
    const { res, data } = await workerJson(workerUrl, '/onedrive/status', { method: 'GET' });
    if (!data) {
      return {
        ok: false,
        configured: false,
        connected: false,
        error: `Worker 응답을 해석할 수 없습니다. (HTTP ${res.status})`,
      };
    }
    if (!res.ok || data.ok !== true) {
      return {
        ok: false,
        configured: Boolean(data.configured),
        connected: false,
        error: typeof data.error === 'string' ? data.error : `HTTP ${res.status}`,
      };
    }
    return data as unknown as OneDriveStatus;
  } catch (err) {
    return {
      ok: false,
      configured: false,
      connected: false,
      error: err instanceof Error ? `Worker에 연결할 수 없습니다. (${err.message})` : 'OneDrive 상태 확인 실패',
    };
  }
}

export async function fetchOneDriveAuthUrl(
  rawWorkerUrl: string
): Promise<{ ok: boolean; authUrl?: string; error?: string }> {
  const workerUrl = (rawWorkerUrl || DEFAULT_ONEDRIVE_WORKER_URL).trim().replace(/\/+$/, '');
  try {
    const { res, data } = await workerJson(workerUrl, '/onedrive/auth-url', { method: 'POST' });
    if (!res.ok || !data || data.ok !== true || typeof data.authUrl !== 'string') {
      return {
        ok: false,
        error: data && typeof data.error === 'string' ? data.error : `HTTP ${res.status}`,
      };
    }
    return { ok: true, authUrl: String(data.authUrl) };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'OneDrive 권한 승인 URL 생성 실패',
    };
  }
}

/** 업로드 진행 콜백: percent와 선택적 상태 문구(예: "재시도 중 2/5") */
export type OneDriveUploadProgress = (percent: number, statusText?: string) => void;

/** 직접 청크 업로드가 최종 실패해 Worker 경유 폴백을 시도할 수 있는 오류 */
class DirectUploadFailedError extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = 'DirectUploadFailedError';
  }
}

/** 업로드 세션이 만료/무효(404·410)라 새 세션을 발급받아야 할 때 던지는 오류 */
class UploadSessionExpiredError extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = 'UploadSessionExpiredError';
  }
}

const CHUNK_MAX_ATTEMPTS = 5;
const SESSION_MAX_ATTEMPTS = 3;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

/** 지수 백오프 + 지터 (1s, 2s, 4s, 8s …) */
function backoffMs(attempt: number): number {
  return Math.min(15000, 1000 * 2 ** (attempt - 1)) + Math.random() * 500;
}

function uploadHost(uploadUrl: string): string {
  try {
    return new URL(uploadUrl).host;
  } catch {
    return '업로드 호스트';
  }
}

/**
 * 실패한 청크를 다시 보내기 전에 세션 상태를 조회해 서버가 받은 위치를 확인합니다.
 * Graph 업로드 세션은 GET으로 nextExpectedRanges를 돌려줍니다. 조회가 안 되면
 * null을 반환하고, 호출 쪽은 같은 청크를 그대로 다시 보냅니다(같은 범위 재전송은 안전).
 */
async function queryNextOffset(uploadUrl: string, size: number): Promise<number | 'done' | null> {
  try {
    const res = await fetch(uploadUrl, { method: 'GET' });
    if (res.status === 404 || res.status === 410) return null;
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!data) return null;
    if (typeof data.id === 'string' && data.id) return 'done';
    const ranges = Array.isArray(data.nextExpectedRanges) ? data.nextExpectedRanges : null;
    if (ranges && typeof ranges[0] === 'string') {
      const next = parseInt(ranges[0].split('-')[0], 10);
      if (Number.isFinite(next) && next >= 0 && next <= size) return next;
    }
    return null;
  } catch {
    return null;
  }
}

async function uploadOneDriveChunks(
  uploadUrl: string,
  file: File,
  onProgress?: OneDriveUploadProgress
): Promise<Record<string, unknown>> {
  const size = file.size;
  const chunkSize = ONEDRIVE_CHUNK_BYTES;
  let offset = 0;
  let lastJson: Record<string, unknown> = {};
  let attempt = 0; // 현재 청크의 연속 실패 횟수 (성공하면 0으로 초기화)
  let lastFailure = '';

  while (offset < size) {
    const end = Math.min(offset + chunkSize, size) - 1;
    const chunk = file.slice(offset, end + 1);
    let res: Response | null = null;
    let networkError: unknown = null;
    try {
      res = await fetch(uploadUrl, {
        method: 'PUT',
        headers: {
          'Content-Range': `bytes ${offset}-${end}/${size}`,
        },
        body: chunk,
        // 응답 없이 매달린 연결을 끊어 재시도로 넘깁니다. 10MiB 청크 기준 넉넉한 값.
        signal: AbortSignal.timeout(180000),
      });
    } catch (err) {
      networkError = err;
    }

    if (res) {
      const text = await res.text().catch(() => '');
      let parsed: Record<string, unknown> = {};
      if (text) {
        try {
          parsed = JSON.parse(text) as Record<string, unknown>;
        } catch {
          parsed = {};
        }
      }
      lastJson = parsed;

      if (res.status === 200 || res.status === 201) {
        if (parsed && typeof parsed.id === 'string') {
          return parsed;
        }
        const ranges = Array.isArray(parsed.nextExpectedRanges) ? parsed.nextExpectedRanges : null;
        if (ranges && ranges.length > 0 && typeof ranges[0] === 'string') {
          const nextOffset = parseInt(String(ranges[0]).split('-')[0], 10);
          if (Number.isFinite(nextOffset) && nextOffset > offset) {
            offset = nextOffset;
            attempt = 0;
            onProgress?.(Math.min(99, Math.round((offset / size) * 100)));
            continue;
          }
        }
        offset = end + 1;
        attempt = 0;
        onProgress?.(Math.min(99, Math.round((offset / size) * 100)));
        continue;
      }

      if (res.status === 202) {
        offset = end + 1;
        attempt = 0;
        onProgress?.(Math.min(99, Math.round((offset / size) * 100)));
        continue;
      }

      const detail =
        (parsed && (parsed.error as { message?: string } | undefined)?.message) ||
        text.slice(0, 180) ||
        `HTTP ${res.status}`;

      if (res.status === 404 || res.status === 410) {
        throw new UploadSessionExpiredError(
          `업로드 세션 만료 (HTTP ${res.status}, ${uploadHost(uploadUrl)}): ${detail}`
        );
      }

      const retryable = res.status === 408 || res.status === 429 || res.status >= 500;
      if (!retryable) {
        try {
          await fetch(uploadUrl, { method: 'DELETE' });
        } catch {
          // ignore
        }
        throw new DirectUploadFailedError(
          `OneDrive 업로드 실패 (HTTP ${res.status}, ${uploadHost(uploadUrl)}, ${offset}바이트 지점) ${detail}`
        );
      }
      lastFailure = `HTTP ${res.status} ${detail}`;
    } else {
      // Failed to fetch 등 네트워크 오류: 연결 끊김, 브라우저 차단, DNS 등.
      // 특정 파일만 반복 실패해도 새 세션(다른 호스트일 수 있음)으로 다시 시도하면
      // 풀리는 경우가 있어 청크 재시도 후 세션 재발급까지 이어갑니다.
      lastFailure =
        networkError instanceof Error
          ? `${networkError.name}: ${networkError.message}`
          : 'network error';
    }

    attempt += 1;
    if (attempt >= CHUNK_MAX_ATTEMPTS) {
      // 청크 재시도를 다 썼으면 세션 자체가 문제일 수 있어 새 세션으로 넘깁니다.
      throw new UploadSessionExpiredError(
        `청크 전송 ${CHUNK_MAX_ATTEMPTS}회 실패 (${uploadHost(uploadUrl)}, ${offset}바이트 지점, 마지막 오류: ${lastFailure})`
      );
    }
    onProgress?.(
      Math.min(99, Math.round((offset / size) * 100)),
      `재시도 중 ${attempt}/${CHUNK_MAX_ATTEMPTS - 1}`
    );
    await sleep(backoffMs(attempt));
    // 서버가 일부를 받았을 수 있으니 받은 위치부터 이어서 보냅니다.
    const next = await queryNextOffset(uploadUrl, size);
    if (next === 'done') {
      // 이미 완료된 경우 세션 조회로는 항목 ID를 못 얻을 수 있어 새 세션으로 확인합니다.
      throw new UploadSessionExpiredError('업로드 완료 여부 확인 필요');
    }
    if (typeof next === 'number' && next !== offset) {
      offset = next;
      onProgress?.(
        Math.min(99, Math.round((offset / size) * 100)),
        `재시도 중 ${attempt}/${CHUNK_MAX_ATTEMPTS - 1}`
      );
    }
  }

  return lastJson;
}

async function uploadFileToOneDriveDirect(
  view: OneDriveConfigView,
  file: File,
  fileName: string,
  folderPath: string,
  onProgress?: OneDriveUploadProgress
): Promise<OneDriveUploadResult> {

  let lastError: Error | null = null;
  for (let sessionAttempt = 1; sessionAttempt <= SESSION_MAX_ATTEMPTS; sessionAttempt++) {
    const { res, data } = await workerJson(view.workerUrl, '/onedrive/upload-session', {
      method: 'POST',
      body: { path: folderPath, fileName, fileSize: file.size },
    });
    if (!res.ok || !data || data.ok !== true) {
      const detail = data && typeof data.error === 'string' ? data.error : `HTTP ${res.status}`;
      throw new Error(`OneDrive 업로드 세션 발급 실패: ${detail}`);
    }

    if (data.done === true) {
      const item = (data.item || {}) as Record<string, unknown>;
      const itemId = String(item.id || '');
      if (!itemId) throw new Error('OneDrive 빈 파일 업로드 응답에 항목 ID가 없습니다.');
      return {
        itemId,
        path: oneDrivePathForNode(itemId),
        rootFolder: view.rootFolder,
        etag: String(item.eTag || item.cTag || ''),
      };
    }

    const uploadUrl = String(data.uploadUrl || '');
    if (!uploadUrl) throw new Error('OneDrive 업로드 세션 URL이 비어 있습니다.');

    try {
      const item = await uploadOneDriveChunks(uploadUrl, file, onProgress);
      const itemId = typeof item.id === 'string' ? item.id : '';
      if (!itemId) {
        throw new Error('OneDrive 업로드가 완료되지 않았습니다. (항목 ID 없음)');
      }
      return {
        itemId,
        path: oneDrivePathForNode(itemId),
        rootFolder: view.rootFolder,
        etag: String(item.eTag || item.cTag || ''),
      };
    } catch (err) {
      if (!(err instanceof UploadSessionExpiredError)) throw err;
      lastError = err;
      if (sessionAttempt < SESSION_MAX_ATTEMPTS) {
        onProgress?.(5, `새 세션으로 재시도 중 ${sessionAttempt}/${SESSION_MAX_ATTEMPTS - 1}`);
        await sleep(backoffMs(sessionAttempt));
      }
    }
  }
  throw new DirectUploadFailedError(
    `OneDrive 업로드 실패: ${SESSION_MAX_ATTEMPTS}번 시도했지만 완료하지 못했습니다. ` +
      `(${lastError ? lastError.message : '원인 미상'}) 네트워크를 확인하고 다시 올려 주세요.`
  );
}

export async function fetchOneDriveDirectDownloadUrl(
  config: GitHubStorageConfig | null | undefined,
  path: string
): Promise<string | null> {
  const itemId = parseOneDrivePath(path);
  if (!itemId) return null;
  const workerUrl = resolveOneDriveWorkerUrl(config);
  const { res, data } = await workerJson(workerUrl, '/onedrive/download-url', {
    method: 'POST',
    body: { itemId },
  });
  if (res.ok && data && data.ok === true && typeof data.downloadUrl === 'string') {
    return String(data.downloadUrl);
  }
  return null;
}

export async function downloadFileFromOneDrive(
  config: GitHubStorageConfig | null | undefined,
  path: string,
  mimeType: string,
  options?: DownloadTransferOptions
): Promise<Blob> {
  const signal = options?.signal;
  throwIfAborted(signal);
  const itemId = parseOneDrivePath(path);
  if (!itemId) throw new Error('OneDrive 항목 경로를 해석할 수 없습니다.');
  const workerUrl = resolveOneDriveWorkerUrl(config);

  const { res, data } = await workerJson(workerUrl, '/onedrive/download-url', {
    method: 'POST',
    body: { itemId },
    signal,
  });
  throwIfAborted(signal);
  let blob: Blob | null = null;

  if (res.ok && data && data.ok === true && typeof data.downloadUrl === 'string') {
    try {
      const direct = await fetch(String(data.downloadUrl), { method: 'GET', signal });
      if (direct.ok) {
        blob = await readResponseBlobWithProgress(direct, mimeType, options);
      }
    } catch (err) {
      if (isAbortError(err) || signal?.aborted) throw createAbortError();
      // CORS·네트워크로 직접 다운로드가 막히면 Worker 프록시로 대체합니다.
    }
  }

  if (!blob) {
    throwIfAborted(signal);
    const token = await requireIdToken();
    throwIfAborted(signal);
    const proxy = await fetch(
      `${workerUrl}/onedrive/content?itemId=${encodeURIComponent(itemId)}`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}`, ...workspaceHeaders() },
        signal,
      }
    );
    if (!proxy.ok) {
      const detail = data && typeof data.error === 'string' ? data.error : `HTTP ${proxy.status}`;
      throw new Error(`OneDrive 다운로드 실패 (HTTP ${proxy.status}) ${detail}`.slice(0, 240));
    }
    return readResponseBlobWithProgress(proxy, mimeType, options);
  }

  return blob;
}

/**
 * OneDrive 항목 삭제.
 * 휴지통 비우기처럼 연속으로 지울 때 Graph가 429(요청 제한)·일시 5xx를
 * 돌려주는 경우가 있어, 일시 오류는 짧게 쉬었다가 최대 3회까지 재시도합니다.
 * 이미 없는 항목(404)은 지워진 것으로 보고 성공 처리합니다.
 * (Worker도 404를 성공으로 돌려주지만, 구버전 Worker 대비 클라이언트에서도 처리)
 */
export async function deleteFileFromOneDrive(
  config: GitHubStorageConfig | null | undefined,
  path: string
): Promise<void> {
  const itemId = parseOneDrivePath(path);
  if (!itemId) return;
  const workerUrl = resolveOneDriveWorkerUrl(config);

  const MAX_ATTEMPTS = 3;
  let lastError: Error | null = null;
  let nextDelayMs = 700;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    if (attempt > 1) {
      // 0.7초 → 1.8초 백오프 (연속 삭제 시 Graph 요청 제한을 피하기 위함).
      // Worker가 Retry-After를 알려주면 그만큼(최대 10초) 기다립니다.
      await new Promise((resolve) => setTimeout(resolve, nextDelayMs));
      nextDelayMs = 1800;
    }
    try {
      const { res, data } = await workerJson(workerUrl, '/onedrive/delete', {
        method: 'POST',
        body: { itemId },
      });
      if (res.status === 404) return; // 이미 없음 = 삭제 완료
      if (res.ok && data && data.ok === true) return;

      const detail =
        data && typeof data.error === 'string' ? data.error : `HTTP ${res.status}`;
      lastError = new Error(`OneDrive 삭제 실패 (HTTP ${res.status}): ${detail}`);
      // Worker는 Graph 오류를 502로 감싸므로 5xx·429·408만 일시 오류로 보고 재시도합니다.
      // 400·401·403 같은 오류는 다시 해도 같으니 바로 실패시킵니다.
      const retryable = res.status === 408 || res.status === 429 || res.status >= 500;
      if (!retryable) throw lastError;
      const retryAfterSec = Number(data?.retryAfter);
      if (Number.isFinite(retryAfterSec) && retryAfterSec > 0) {
        nextDelayMs = Math.min(10_000, Math.max(nextDelayMs, retryAfterSec * 1000));
      }
    } catch (err) {
      if (err === lastError) throw err; // 재시도 불가 오류
      // fetch 자체 실패(네트워크 끊김, Failed to fetch 등)는 일시 오류로 보고 재시도합니다.
      lastError = new Error(
        `OneDrive 삭제 실패 (연결 오류): ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  throw new Error(`${lastError?.message || 'OneDrive 삭제 실패'} (${MAX_ATTEMPTS}회 시도)`);
}

/**
 * Worker 경유 폴백 업로드. 브라우저가 Microsoft 업로드 세션 호스트 연결을
 * 막아 직접 청크 업로드가 최종 실패했을 때만 호출합니다.
 * 업로드 진행률을 보여주기 위해 fetch 대신 XMLHttpRequest를 사용합니다.
 */
async function uploadFileViaWorkerProxy(
  view: OneDriveConfigView,
  file: File,
  fileName: string,
  folderPath: string,
  onProgress?: OneDriveUploadProgress
): Promise<OneDriveUploadResult> {
  const base = (view.workerUrl || DEFAULT_ONEDRIVE_WORKER_URL).trim().replace(/\/+$/, '');
  // 파일명을 URL 쿼리에 넣으면 브라우저 차단 기능이 URL 패턴으로 막을 수 있어
  // 경로·파일명은 헤더로 전달합니다(한글·특수문자 대비 encodeURIComponent).
  onProgress?.(5, '중계 업로드 중');

  const attemptOnce = async (): Promise<Record<string, unknown>> => {
    const token = await requireIdToken();
    return new Promise<Record<string, unknown>>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${base}/onedrive/upload-proxy`);
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    for (const [key, value] of Object.entries(workspaceHeaders())) {
      xhr.setRequestHeader(key, value);
    }
    xhr.setRequestHeader('X-Upload-Path', encodeURIComponent(folderPath));
    xhr.setRequestHeader('X-Upload-File-Name', encodeURIComponent(fileName));
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
    xhr.timeout = 300000;
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        // 본문 전송이 끝나도 Worker가 OneDrive에 올리는 시간이 남아 95%까지만 표시합니다.
        const percent = Math.min(95, Math.max(5, Math.round((event.loaded / event.total) * 95)));
        onProgress?.(percent, '중계 업로드 중');
      }
    };
    xhr.onload = () => {
      let parsed: Record<string, unknown> | null = null;
      try {
        parsed = JSON.parse(xhr.responseText) as Record<string, unknown>;
      } catch {
        parsed = null;
      }
      if (xhr.status >= 200 && xhr.status < 300 && parsed && parsed.ok === true) {
        resolve(parsed);
        return;
      }
      const detail =
        parsed && typeof parsed.error === 'string' ? parsed.error : `HTTP ${xhr.status}`;
      const err = new Error(detail) as Error & { retryable?: boolean };
      // 5xx·429는 일시적일 수 있어 재시도합니다.
      err.retryable = xhr.status === 429 || xhr.status >= 500;
      reject(err);
    };
    xhr.onerror = () => {
      const err = new Error('Worker에 연결하지 못했습니다. (네트워크 오류)') as Error & {
        retryable?: boolean;
      };
      err.retryable = true;
      reject(err);
    };
    xhr.ontimeout = () => {
      const err = new Error('중계 업로드 시간이 초과됐습니다.') as Error & {
        retryable?: boolean;
      };
      err.retryable = true;
      reject(err);
    };
    xhr.send(file);
    });
  };

  let data: Record<string, unknown> | null = null;
  let lastError: unknown = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      data = await attemptOnce();
      break;
    } catch (err) {
      lastError = err;
      const retryable = Boolean((err as { retryable?: boolean })?.retryable);
      if (!retryable || attempt === 3) throw err;
      onProgress?.(5, `중계 업로드 재시도 중 ${attempt}/2`);
      await new Promise((r) => setTimeout(r, attempt * 1500));
    }
  }
  if (!data) throw lastError instanceof Error ? lastError : new Error('중계 업로드 실패');

  const item = (data.item || {}) as Record<string, unknown>;
  const itemId = String(item.id || '');
  if (!itemId) throw new Error('중계 업로드 응답에 항목 ID가 없습니다.');
  onProgress?.(100);
  return {
    itemId,
    path: oneDrivePathForNode(itemId),
    rootFolder: view.rootFolder,
    etag: String(item.eTag || item.cTag || ''),
  };
}

export async function uploadFileToOneDrive(
  config: GitHubStorageConfig,
  workspaceId: string,
  file: File,
  nodeId: string,
  onProgress?: OneDriveUploadProgress
): Promise<OneDriveUploadResult> {
  setOneDriveWorkspaceId(workspaceId);
  const view = readOneDriveConfig(config);
  const fileName = `${nodeId}_${sanitizeOneDriveFileName(file.name)}`.slice(0, 180);
  const folderPath = buildOneDriveFolderPath(view.basePath, workspaceId);

  try {
    return await uploadFileToOneDriveDirect(view, file, fileName, folderPath, onProgress);
  } catch (directError) {
    // 세션 발급 실패(권한·Worker 문제 등)는 중계로도 풀리지 않으므로 그대로 던집니다.
    // 큰 파일도 Worker 경유가 불가능해 기존 오류를 유지합니다.
    if (!(directError instanceof DirectUploadFailedError)) throw directError;
    if (file.size > ONEDRIVE_PROXY_MAX_BYTES) throw directError;
    const directMessage =
      directError instanceof Error ? directError.message : '직접 업로드 실패';
    try {
      return await uploadFileViaWorkerProxy(view, file, fileName, folderPath, onProgress);
    } catch (proxyError) {
      const proxyMessage =
        proxyError instanceof Error ? proxyError.message : '중계 업로드 실패';
      throw new Error(
        `OneDrive 업로드 실패: 직접 업로드와 중계 업로드가 모두 실패했습니다. ` +
          `(직접: ${directMessage} / 중계: ${proxyMessage}) 네트워크를 확인하고 다시 올려 주세요.`
      );
    }
  }
}
