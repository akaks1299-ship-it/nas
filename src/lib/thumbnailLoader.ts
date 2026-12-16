import type { GitHubStorageConfig, NasNode } from '../types/nas';
import { fetchFileContent } from './nasService';
import { isR2Node, parseR2Path, presignR2, readR2Config } from './r2Storage';
import { fetchOneDriveDirectDownloadUrl, isOneDriveNode } from './onedriveStorage';
import { getFileCategory } from './validation';

/**
 * 파일 목록/그리드용 작은 사진 썸네일 로더
 * ------------------------------------------------------------------
 * · R2      : presigned GET URL을 <img src>에 바로 사용 (만료 1시간 → 50분 뒤 재발급)
 * · OneDrive: Worker /onedrive/download-url의 @microsoft.graph.downloadUrl을 <img src>에 사용
 * · GitHub / Firebase inline: 기존 fetchFileContent()로 Blob을 받아 object URL 사용
 * · 직접 URL이 이미지 로드에 실패하면 컴포넌트가 loadNodeThumbnailBlobFallback()으로 재시도합니다.
 * · 목록이 길어도 버벅이지 않도록 결과 URL을 메모리 캐시하고, 동시 요청 수를 제한합니다.
 */

export interface ThumbnailResult {
  /** <img src>에 넣을 수 있는 URL (직접 URL 또는 Blob object URL) */
  url: string;
  /** direct: 만료되는 직접 URL, blob: 브라우저 메모리 object URL */
  kind: 'direct' | 'blob';
}

interface CacheEntry {
  result: ThumbnailResult;
  /** direct URL 만료 시각(ms). blob은 0(만료 없음) */
  expiresAt: number;
}

const MAX_CACHE_ENTRIES = 240;
const DIRECT_URL_TTL_MS = 50 * 60 * 1000;
const MAX_CONCURRENT_LOADS = 4;

const cache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<ThumbnailResult>>();

let activeLoads = 0;
const waiters: (() => void)[] = [];

async function withLoadSlot<T>(task: () => Promise<T>): Promise<T> {
  if (activeLoads >= MAX_CONCURRENT_LOADS) {
    await new Promise<void>((resolve) => waiters.push(resolve));
  }
  activeLoads += 1;
  try {
    return await task();
  } finally {
    activeLoads -= 1;
    const next = waiters.shift();
    if (next) next();
  }
}

function storeEntry(key: string, entry: CacheEntry): void {
  const existing = cache.get(key);
  if (existing && existing.result.kind === 'blob' && existing.result.url !== entry.result.url) {
    URL.revokeObjectURL(existing.result.url);
  }
  cache.delete(key);
  cache.set(key, entry);
  while (cache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldest = cache.get(oldestKey);
    cache.delete(oldestKey);
    if (oldest?.result.kind === 'blob') URL.revokeObjectURL(oldest.result.url);
  }
}

/** 목록/그리드에서 작은 미리보기를 보여줄 이미지 파일인지 판별 */
export function isImageThumbnailNode(node: NasNode): boolean {
  if (!node || node.type !== 'file') return false;
  if (node.storageProvider !== 'github' && node.storageProvider !== 'firebase_inline') return false;
  return getFileCategory('file', node.mimeType, node.name) === 'image';
}

function cacheKey(workspaceId: string, node: NasNode): string {
  return [
    workspaceId,
    node.id,
    node.storageProvider,
    node.githubPath || '',
    node.githubSha || '',
    node.size || 0,
  ].join('|');
}

async function fetchDirectThumbnail(
  node: NasNode,
  githubConfig: GitHubStorageConfig | null
): Promise<ThumbnailResult | null> {
  if (isR2Node(node)) {
    const parsed = parseR2Path(node.githubPath);
    if (!parsed) return null;
    const view = readR2Config(githubConfig);
    const url = await presignR2(view.workerUrl, 'GET', parsed.key, 3600);
    return { url, kind: 'direct' };
  }
  if (isOneDriveNode(node)) {
    const url = await fetchOneDriveDirectDownloadUrl(githubConfig, node.githubPath);
    return url ? { url, kind: 'direct' } : null;
  }
  return null;
}

async function fetchBlobThumbnail(
  workspaceId: string,
  node: NasNode,
  githubConfig: GitHubStorageConfig | null
): Promise<ThumbnailResult> {
  const { objectUrl } = await fetchFileContent(workspaceId, node, githubConfig);
  return { url: objectUrl, kind: 'blob' };
}

export async function loadNodeThumbnail(
  workspaceId: string,
  node: NasNode,
  githubConfig: GitHubStorageConfig | null
): Promise<ThumbnailResult> {
  const key = cacheKey(workspaceId, node);
  const cached = cache.get(key);
  if (cached && (cached.expiresAt === 0 || cached.expiresAt > Date.now())) {
    // LRU 갱신: 최근 사용한 항목을 뒤로 보냅니다.
    cache.delete(key);
    cache.set(key, cached);
    return cached.result;
  }

  const pending = inFlight.get(key);
  if (pending) return pending;

  const promise = withLoadSlot(async () => {
    if (isR2Node(node) || isOneDriveNode(node)) {
      try {
        const direct = await fetchDirectThumbnail(node, githubConfig);
        if (direct) {
          storeEntry(key, { result: direct, expiresAt: Date.now() + DIRECT_URL_TTL_MS });
          return direct;
        }
      } catch (err) {
        console.warn('Thumbnail direct URL failed, falling back to blob:', node.name, err);
      }
    }
    const blob = await fetchBlobThumbnail(workspaceId, node, githubConfig);
    storeEntry(key, { result: blob, expiresAt: 0 });
    return blob;
  }).finally(() => {
    inFlight.delete(key);
  });

  inFlight.set(key, promise);
  return promise;
}

/**
 * 직접 URL(<img src>) 로드가 실패했을 때 Blob object URL로 강제 재시도합니다.
 * (CORS·인증·만료 등으로 직접 URL이 막힌 경우의 폴백)
 */
export async function loadNodeThumbnailBlobFallback(
  workspaceId: string,
  node: NasNode,
  githubConfig: GitHubStorageConfig | null
): Promise<ThumbnailResult> {
  const key = cacheKey(workspaceId, node);
  const pending = inFlight.get(key);
  if (pending) {
    try {
      await pending;
    } catch {
      // 기존 시도가 실패했으면 아래에서 Blob으로 다시 시도합니다.
    }
  }
  const blob = await withLoadSlot(() => fetchBlobThumbnail(workspaceId, node, githubConfig));
  storeEntry(key, { result: blob, expiresAt: 0 });
  return blob;
}
