import type { GitHubStorageConfig, NasNode } from '../types/nas';
import { auth } from './firebase';
import { getCurrentWorkspaceId } from './onedriveStorage';
import {
  readResponseBlobWithProgress,
  throwIfAborted,
  type DownloadTransferOptions,
} from './downloadTransfer';

/**
 * Cloudflare R2 무료 저장소(10GB) 클라이언트
 * ------------------------------------------------------------------
 * 파일 본문은 Worker를 거치지 않습니다. Worker(/presign)가 Firebase 로그인 토큰을
 * 검증한 뒤 R2 Presigned URL만 발급하고, 브라우저가 R2와 직접 PUT/GET/DELETE 합니다.
 *
 * [중요 · Firestore 규칙 호환]
 * 이 앱의 배포된 Firestore 보안 규칙은 storageConfig 문서를 `github` 한 종류만,
 * 노드의 storageProvider 값을 `none | github | firebase_inline | external_link`
 * 네 가지만 허용합니다(규칙 파일: firestore.rules). 규칙을 다시 배포하지 않고도
 * R2를 쓸 수 있도록 R2 설정은 기존 저장소 설정 문서에 마커(owner)로 구분해 넣고,
 * 파일 메타데이터는 githubPath 필드에 `r2://<bucket>/<key>` 형식으로 기록합니다.
 * 따라서 새 필드나 새 enum 값을 추가하지 않습니다.
 */

export const R2_CONFIG_MARKER = '__cloudflare_r2__';
export const DEFAULT_R2_WORKER_URL = 'https://teamvault-nas-r2.akaks1299.workers.dev';
export const DEFAULT_R2_BUCKET = 'teamvault-nas';
export const R2_REGION = 'auto';

/** Cloudflare R2 무료 한도 10GB */
export const R2_FREE_LIMIT_BYTES = 10 * 1024 * 1024 * 1024;
/** 과금 방지 안전 상한 9GB — 이 값을 넘는 업로드는 차단합니다. */
export const R2_SAFE_LIMIT_BYTES = 9 * 1024 * 1024 * 1024;
/** R2 무료 티어 단일 PUT 최대 5GB */
export const R2_MAX_SINGLE_PUT_BYTES = 5 * 1024 * 1024 * 1024;

export interface R2ConfigView {
  workerUrl: string;
  bucket: string;
  region: string;
  keyPrefix: string;
}

export interface R2UploadResult {
  key: string;
  path: string;
  bucket: string;
  etag: string;
}

export function isR2StorageConfig(config: GitHubStorageConfig | null | undefined): boolean {
  return Boolean(config && config.owner === R2_CONFIG_MARKER);
}

export function readR2Config(config: GitHubStorageConfig | null | undefined): R2ConfigView {
  if (!isR2StorageConfig(config) || !config) {
    return { workerUrl: DEFAULT_R2_WORKER_URL, bucket: DEFAULT_R2_BUCKET, region: R2_REGION, keyPrefix: 'ws' };
  }
  return {
    workerUrl: config.accessToken || DEFAULT_R2_WORKER_URL,
    bucket: config.repo || DEFAULT_R2_BUCKET,
    region: config.branch || R2_REGION,
    keyPrefix: config.basePath || 'ws',
  };
}

export function r2PathForNode(bucket: string, key: string): string {
  return `r2://${bucket}/${key}`;
}

export function isR2Node(node: Pick<NasNode, 'storageProvider' | 'githubPath'> | null | undefined): boolean {
  return Boolean(node && node.storageProvider === 'github' && (node.githubPath || '').startsWith('r2://'));
}

export function parseR2Path(path: string): { bucket: string; key: string } | null {
  if (!path || !path.startsWith('r2://')) return null;
  const rest = path.slice('r2://'.length);
  const slash = rest.indexOf('/');
  if (slash <= 0) return null;
  return { bucket: rest.slice(0, slash), key: rest.slice(slash + 1) };
}

function sanitizeR2FileName(fileName: string): string {
  return (fileName || 'file')
    .replace(/[\\/:*?"<>|#%{}^~[\]`]/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 120);
}

export function buildR2ObjectKey(keyPrefix: string, workspaceId: string, nodeId: string, fileName: string): string {
  const now = new Date();
  const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const prefix = (keyPrefix || 'ws').replace(/^\/+|\/+$/g, '');
  return [prefix, workspaceId, ym, `${nodeId}_${sanitizeR2FileName(fileName)}`].filter(Boolean).join('/');
}

/** 워크스페이스에서 R2에 저장된(휴지통 제외) 파일 용량 합계 */
export function r2UsageBytes(nodes: NasNode[]): number {
  return nodes.reduce((sum, node) => {
    if (node.type !== 'file' || node.isTrashed) return sum;
    return isR2Node(node) ? sum + Math.max(0, node.size || 0) : sum;
  }, 0);
}

export function r2QuotaState(usedBytes: number, incomingBytes: number) {
  const after = usedBytes + Math.max(0, incomingBytes);
  return {
    usedBytes,
    after,
    limitBytes: R2_SAFE_LIMIT_BYTES,
    freeLimitBytes: R2_FREE_LIMIT_BYTES,
    exceeded: after > R2_SAFE_LIMIT_BYTES,
    remainingBytes: Math.max(0, R2_SAFE_LIMIT_BYTES - usedBytes),
    percent: Math.min(100, (after / R2_SAFE_LIMIT_BYTES) * 100),
  };
}

/** 9GB 안전 상한 초과 시 업로드를 막고 사용자에게 보여줄 메시지를 만듭니다. */
export function assertR2Quota(nodes: NasNode[], incomingBytes: number): void {
  const state = r2QuotaState(r2UsageBytes(nodes), incomingBytes);
  if (!state.exceeded) return;
  const usedGb = (state.usedBytes / (1024 * 1024 * 1024)).toFixed(2);
  const incomingMb = (Math.max(0, incomingBytes) / (1024 * 1024)).toFixed(1);
  throw new Error(
    `저장 용량이 부족합니다. 총 용량 9GB, 현재 ${usedGb}GB 사용 중입니다. 휴지통을 비우면 용량이 확보됩니다.`
  );
}

async function requireIdToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('로그인이 필요합니다. 다시 로그인한 뒤 시도해 주세요.');
  return user.getIdToken();
}

export interface R2TestResult {
  ok: boolean;
  message: string;
  bucket: string;
  workerUrl: string;
}

export async function testR2Worker(rawWorkerUrl: string): Promise<R2TestResult> {
  const workerUrl = (rawWorkerUrl || DEFAULT_R2_WORKER_URL).trim().replace(/\/+$/, '');
  if (!/^https:\/\//i.test(workerUrl)) {
    return { ok: false, message: 'Worker URL은 https:// 로 시작해야 합니다.', bucket: '', workerUrl };
  }
  try {
    const res = await fetch(`${workerUrl}/health`, { method: 'GET' });
    if (!res.ok) {
      return { ok: false, message: `Worker 응답 오류 (HTTP ${res.status})`, bucket: '', workerUrl };
    }
    const data = await res.json().catch(() => null);
    if (!data || data.ok !== true) {
      return { ok: false, message: 'Worker가 teamvault-nas-r2 형식의 응답을 주지 않았습니다.', bucket: '', workerUrl };
    }
    return {
      ok: true,
      message: `Worker 연결 확인 · 버킷 ${data.bucket || DEFAULT_R2_BUCKET}`,
      bucket: String(data.bucket || DEFAULT_R2_BUCKET),
      workerUrl,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? `Worker에 연결할 수 없습니다. (${err.message})` : 'Worker 연결 실패',
      bucket: '',
      workerUrl,
    };
  }
}

export async function presignR2(
  workerUrl: string,
  method: 'PUT' | 'GET' | 'HEAD' | 'DELETE',
  key: string,
  expiresIn = 3600,
  signal?: AbortSignal
): Promise<string> {
  throwIfAborted(signal);
  const token = await requireIdToken();
  throwIfAborted(signal);
  const base = (workerUrl || DEFAULT_R2_WORKER_URL).trim().replace(/\/+$/, '');
  const res = await fetch(`${base}/presign`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      // 옛 R2 파일 삭제(DELETE) presign은 Worker가 워크스페이스 멤버십(editor 이상)을 확인합니다.
      ...(getCurrentWorkspaceId() ? { 'X-Workspace-Id': getCurrentWorkspaceId() } : {}),
    },
    body: JSON.stringify({ method, key, expiresIn }),
    signal,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || data.ok !== true || typeof data.url !== 'string') {
    const detail = data && typeof data.error === 'string' ? data.error : `HTTP ${res.status}`;
    throw new Error(`R2 접근 주소 발급 실패: ${detail}`);
  }
  return String(data.url);
}

export async function uploadFileToR2(
  config: GitHubStorageConfig,
  workspaceId: string,
  file: File,
  nodeId: string
): Promise<R2UploadResult> {
  const view = readR2Config(config);
  if (file.size > R2_MAX_SINGLE_PUT_BYTES) {
    throw new Error('R2 단일 업로드는 파일당 최대 5GB까지 지원합니다.');
  }
  const key = buildR2ObjectKey(view.keyPrefix, workspaceId, nodeId, file.name);
  const url = await presignR2(view.workerUrl, 'PUT', key, 3600);

  const res = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': file.type || 'application/octet-stream' },
    body: file,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`R2 업로드 실패 (HTTP ${res.status}) ${text.slice(0, 160)}`);
  }
  const etag = (res.headers.get('ETag') || '').replace(/"/g, '');
  return { key, path: r2PathForNode(view.bucket, key), bucket: view.bucket, etag };
}

export async function downloadFileFromR2(
  config: GitHubStorageConfig | null | undefined,
  path: string,
  mimeType: string,
  options?: DownloadTransferOptions
): Promise<Blob> {
  const signal = options?.signal;
  throwIfAborted(signal);
  const parsed = parseR2Path(path);
  if (!parsed) throw new Error('R2 객체 경로를 해석할 수 없습니다.');
  const view = readR2Config(config);
  const url = await presignR2(view.workerUrl, 'GET', parsed.key, 900, signal);
  throwIfAborted(signal);
  const res = await fetch(url, { method: 'GET', signal });
  if (!res.ok) {
    throw new Error(`R2 다운로드 실패 (HTTP ${res.status}). 잠시 후 다시 시도해 주세요.`);
  }
  return readResponseBlobWithProgress(res, mimeType, options);
}

export async function deleteFileFromR2(
  config: GitHubStorageConfig | null | undefined,
  path: string
): Promise<void> {
  const parsed = parseR2Path(path);
  if (!parsed) return;
  const view = readR2Config(config);
  const url = await presignR2(view.workerUrl, 'DELETE', parsed.key, 300);
  const res = await fetch(url, { method: 'DELETE' });
  // 이미 지워진 객체(404)는 성공으로 취급합니다.
  if (!res.ok && res.status !== 404) {
    throw new Error(`R2 삭제 실패 (HTTP ${res.status})`);
  }
}
