import type { GitHubStorageConfig, NasNode } from '../types/nas';
import { fetchNasNodeBlob } from './nasService';
import { createAbortError, isAbortError, throwIfAborted } from './downloadTransfer';

/**
 * 폴더 통째로 / 여러 항목 선택해서 ZIP 하나로 내려받기.
 *
 * · 하위 폴더 경로 구조를 그대로 살립니다. (예: `공용 문서함/2026/견적서.pdf`)
 * · 휴지통 항목은 담지 않습니다.
 * · 외부 링크(`external_link`)는 원본을 받아올 수 없으므로 URL을 담은 `.url` 파일로 넣습니다.
 * · 이미 압축된 형식(사진·영상·압축파일 등)은 다시 압축하지 않고(STORE) 그대로 담습니다.
 */

export type ZipPhase = 'preparing' | 'fetching' | 'zipping' | 'done';

export interface ZipProgressState {
  phase: ZipPhase;
  /** ZIP에 담을 전체 파일 수 */
  totalFiles: number;
  /** 저장소에서 받아온 파일 수 */
  fetchedFiles: number;
  /** 지금 받고 있는 파일 이름 */
  currentName: string;
  /** 0~100 */
  percent: number;
  /** 담지 못한 파일 안내 */
  failures: string[];
}

export interface ZipEntry {
  /** ZIP 안에서의 경로 (폴더 구분은 `/`) */
  path: string;
  node: NasNode;
}

export interface ZipDownloadOptions {
  workspaceId: string;
  githubConfig: GitHubStorageConfig | null;
  /** ZIP에 담을 최상위 항목(파일·폴더) */
  roots: NasNode[];
  /** 워크스페이스 전체 노드 (하위 폴더 탐색용) */
  allNodes: NasNode[];
  /** 내려받을 ZIP 파일 이름 (예: `공용 문서함.zip`) */
  zipFileName: string;
  /** 다운로드 취소용 AbortSignal — 파일 수집·ZIP 생성 단계에서 확인해 즉시 중단합니다. */
  signal?: AbortSignal;
  onProgress?: (state: ZipProgressState) => void;
}

/** 브라우저 메모리에 ZIP 전체를 올리는 구조라 한 번에 담을 수 있는 원본 용량 상한 */
export const ZIP_MAX_TOTAL_BYTES = 2 * 1024 * 1024 * 1024;

export interface ZipDownloadResult {
  fileName: string;
  /** ZIP에 실제로 담긴 파일 수 */
  fileCount: number;
  /** ZIP에 담긴 원본 용량 합계 */
  totalBytes: number;
  /** 담지 못한 파일 안내 (경로 · 사유) */
  failures: string[];
  /** ZIP 파일 크기 */
  zipBytes: number;
}

/** 파일 이름·폴더 이름에 쓸 수 없는 문자를 지웁니다. */
export function safeZipSegment(rawName: string): string {
  const cleaned = (rawName || '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || /^\.+$/.test(cleaned)) return '이름없음';
  return cleaned.slice(0, 180);
}

function splitExt(name: string): { base: string; ext: string } {
  const idx = name.lastIndexOf('.');
  if (idx <= 0 || idx === name.length - 1) return { base: name, ext: '' };
  return { base: name.slice(0, idx), ext: name.slice(idx) };
}

const EXTERNAL_LINK_EXT = /\.url$/i;

/** 외부 링크를 ZIP에 담을 때 쓰는 `.url` 파일 본문 */
function externalLinkFileBody(url: string): string {
  return `[InternetShortcut]\r\nURL=${url}\r\n`;
}

/** 이미 압축된 형식은 다시 압축하지 않습니다. */
function compressionFor(path: string): 'STORE' | 'DEFLATE' {
  const m = path.toLowerCase().match(/\.([a-z0-9]+)$/);
  const ext = m ? m[1] : '';
  const alreadyCompressed = new Set([
    'jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'heif', 'avif', 'bmp',
    'mp4', 'm4v', 'mov', 'avi', 'mkv', 'webm', 'mp3', 'm4a', 'aac', 'flac', 'ogg', 'opus',
    'zip', '7z', 'gz', 'tgz', 'rar', 'bz2', 'xz',
    'pdf', 'docx', 'xlsx', 'pptx', 'hwp', 'hwpx', 'odt', 'ods', 'odp',
  ]);
  return alreadyCompressed.has(ext) ? 'STORE' : 'DEFLATE';
}

/** 선택한 항목 중 다른 선택 폴더의 하위 항목을 걸러냅니다. (부모를 담으면 함께 담깁니다) */
export function pickOutermost(roots: NasNode[], allNodes: NasNode[]): NasNode[] {
  const byId = new Map(allNodes.map((n) => [n.id, n]));
  const rootIds = new Set(roots.map((n) => n.id));
  const isInsideAnotherRoot = (node: NasNode): boolean => {
    let parentId = node.parentId;
    const seen = new Set<string>();
    while (parentId && parentId !== 'root' && !seen.has(parentId)) {
      if (rootIds.has(parentId)) return true;
      seen.add(parentId);
      parentId = byId.get(parentId)?.parentId ?? '';
    }
    return false;
  };
  return roots.filter((node) => !isInsideAnotherRoot(node));
}

/**
 * 선택한 항목(파일·폴더) 아래에 있는 파일을 ZIP 경로와 함께 모읍니다.
 * 휴지통 항목과 중복 선택된 하위 항목은 빠집니다.
 */
export function collectZipEntries(roots: NasNode[], allNodes: NasNode[]): ZipEntry[] {
  const childrenOf = new Map<string, NasNode[]>();
  for (const node of allNodes) {
    if (node.isTrashed) continue;
    const key = node.parentId || 'root';
    const arr = childrenOf.get(key);
    if (arr) arr.push(node);
    else childrenOf.set(key, [node]);
  }

  const entries: ZipEntry[] = [];
  const usedPaths = new Set<string>();

  /** 같은 이름이 이미 있으면 `이름 (2).pdf`처럼 번호를 붙입니다. */
  const uniquePath = (path: string): string => {
    if (!usedPaths.has(path)) {
      usedPaths.add(path);
      return path;
    }
    const { base, ext } = splitExt(path);
    let i = 2;
    let candidate = `${base} (${i})${ext}`;
    while (usedPaths.has(candidate)) {
      i += 1;
      candidate = `${base} (${i})${ext}`;
    }
    usedPaths.add(candidate);
    return candidate;
  };

  const addFile = (node: NasNode, path: string) => {
    const finalPath =
      node.storageProvider === 'external_link'
        ? uniquePath(EXTERNAL_LINK_EXT.test(path) ? path : `${path}.url`)
        : uniquePath(path);
    entries.push({ path: finalPath, node });
  };

  for (const root of pickOutermost(roots.filter((n) => !n.isTrashed), allNodes)) {
    const rootSegment = safeZipSegment(root.name);
    if (root.type === 'file') {
      addFile(root, rootSegment);
      continue;
    }

    // 폴더: 하위 트리를 순서대로 훑으며 경로를 만듭니다.
    const visited = new Set<string>([root.id]);
    const queue: { node: NasNode; prefix: string }[] = [{ node: root, prefix: rootSegment }];
    while (queue.length > 0) {
      const current = queue.shift() as { node: NasNode; prefix: string };
      const children = (childrenOf.get(current.node.id) ?? [])
        .slice()
        .sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name, 'ko', { numeric: true, sensitivity: 'base' }) : a.type === 'folder' ? -1 : 1));
      for (const child of children) {
        const childPath = `${current.prefix}/${safeZipSegment(child.name)}`;
        if (child.type === 'folder') {
          if (visited.has(child.id)) continue;
          visited.add(child.id);
          queue.push({ node: child, prefix: childPath });
        } else {
          addFile(child, childPath);
        }
      }
    }
  }

  return entries;
}

/** 브라우저에 파일 저장을 요청합니다. */
export function triggerFileDownload(blob: Blob, fileName: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 15000);
}

/**
 * 선택한 항목을 하나의 ZIP으로 만들어 브라우저 다운로드를 시작합니다.
 * (진행률은 onProgress로 알려 줍니다)
 */
export async function downloadNodesAsZip(options: ZipDownloadOptions): Promise<ZipDownloadResult> {
  const { workspaceId, githubConfig, roots, allNodes, zipFileName, onProgress, signal } = options;
  throwIfAborted(signal);
  const entries = collectZipEntries(roots, allNodes);
  const failures: string[] = [];
  const totalFiles = entries.length;

  const report = (state: Partial<ZipProgressState>) => {
    onProgress?.({
      phase: 'preparing',
      totalFiles,
      fetchedFiles: 0,
      currentName: '',
      percent: 0,
      failures,
      ...state,
    });
  };

  report({ phase: 'preparing', percent: totalFiles === 0 ? 0 : 2 });

  // 파일을 받기 전에 노드 메타데이터의 크기 합계로 메모리 사용량을 먼저 검사합니다.
  // 외부 링크는 .url 바로가기만 담기므로 원본 크기를 세지 않습니다.
  const estimatedTotalBytes = entries.reduce((sum, entry) => {
    if (entry.node.storageProvider === 'external_link') return sum;
    const size = Number(entry.node.size);
    return sum + (Number.isFinite(size) && size > 0 ? size : 0);
  }, 0);
  if (estimatedTotalBytes > ZIP_MAX_TOTAL_BYTES) {
    const estimatedMb = Math.ceil(estimatedTotalBytes / (1024 * 1024));
    const limitGb = Math.floor(ZIP_MAX_TOTAL_BYTES / (1024 * 1024 * 1024));
    throw new Error(
      `ZIP으로 담을 파일이 너무 큽니다 (약 ${estimatedMb}MB, 한 번에 최대 ${limitGb}GB). ` +
        '폴더를 나눠서 받거나 파일을 하나씩 내려받아 주세요.'
    );
  }

  if (totalFiles === 0) {
    throw new Error('ZIP으로 담을 파일이 없습니다. (빈 폴더이거나 모든 항목이 휴지통에 있습니다)');
  }

  // JSZip은 ZIP 다운로드를 실제로 시작할 때만 불러와 초기 번들에서 분리합니다.
  const { default: JSZip } = await import('jszip');
  throwIfAborted(signal);
  const zip = new JSZip();
  let fileCount = 0;
  let totalBytes = 0;

  for (let i = 0; i < entries.length; i += 1) {
    throwIfAborted(signal);
    const entry = entries[i];
    report({
      phase: 'fetching',
      fetchedFiles: i,
      currentName: entry.node.name,
      percent: Math.min(88, Math.round((i / totalFiles) * 88)),
    });

    try {
      if (entry.node.storageProvider === 'external_link') {
        // 원본 파일이 아니라 외부 주소만 있으므로 바로가기(.url) 파일로 담습니다.
        zip.file(entry.path, externalLinkFileBody(entry.node.externalUrl), { compression: 'DEFLATE' });
      } else {
        const blob = await fetchNasNodeBlob(workspaceId, entry.node, githubConfig, { signal });
        throwIfAborted(signal);
        zip.file(entry.path, blob, { compression: compressionFor(entry.path) });
        totalBytes += blob.size;
      }
      fileCount += 1;
    } catch (err) {
      // 취소는 실패 목록에 삼키지 않고 전체 ZIP 다운로드를 즉시 중단합니다.
      if (isAbortError(err) || signal?.aborted) {
        throw isAbortError(err) ? err : createAbortError();
      }
      const message = err instanceof Error ? err.message : String(err);
      failures.push(`${entry.path} — ${message}`);
    }
  }

  throwIfAborted(signal);
  if (fileCount === 0) {
    const detail = failures.length > 0 ? ` 첫 실패: ${failures[0]}` : '';
    throw new Error(`ZIP에 담을 수 있는 파일이 없어 다운로드를 중단했습니다.${detail}`);
  }
  report({
    phase: 'zipping',
    fetchedFiles: totalFiles,
    currentName: '',
    percent: 90,
    failures,
  });

  throwIfAborted(signal);
  const blob = await zip.generateAsync(
    { type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } },
    (meta) => {
      report({
        phase: 'zipping',
        fetchedFiles: totalFiles,
        currentName: '',
        percent: Math.min(99, 90 + Math.round((meta.percent / 100) * 9)),
        failures,
      });
    }
  );
  throwIfAborted(signal);

  report({
    phase: 'done',
    fetchedFiles: totalFiles,
    currentName: '',
    percent: 100,
    failures,
  });

  triggerFileDownload(blob, zipFileName);

  return { fileName: zipFileName, fileCount, totalBytes, failures, zipBytes: blob.size };
}

/** 오늘 날짜(YYYYMMDD) — 선택 항목 ZIP 파일 이름에 씁니다. */
export function todayStamp(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}
