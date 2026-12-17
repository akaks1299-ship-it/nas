import type { NasNode } from '../types/nas';
import { formatBytes } from './validation';

export interface FolderStats {
  /** 폴더 하위(모든 하위 폴더 포함) 파일 크기 합계 */
  bytes: number;
  /** 폴더 하위 파일 개수 */
  files: number;
  /** 폴더 하위 폴더 개수 */
  folders: number;
}

const EMPTY_STATS: FolderStats = { bytes: 0, files: 0, folders: 0 };

/**
 * 워크스페이스 노드 목록에서 폴더별 하위 용량을 계산합니다.
 * · 재귀적으로 모든 하위 폴더를 포함합니다.
 * · 휴지통 여부와 무관하게 트리 구조(parentId)만 보고 계산하므로,
 *   휴지통에 있는 폴더는 휴지통 기준(폴더 안에 남아 있는 파일)으로 표시됩니다.
 *
 * @param includeTrashedFiles 휴지통에 들어간 파일·폴더도 합계에 포함할지.
 *   기본(false)은 일반 폴더용으로 휴지통 항목을 뺍니다. 휴지통 화면에서는 true를 씁니다.
 */
export function buildFolderStats(nodes: NasNode[], includeTrashedFiles = false): Map<string, FolderStats> {
  const childrenByParent = new Map<string, NasNode[]>();
  for (const node of nodes) {
    const key = node.parentId || 'root';
    const arr = childrenByParent.get(key);
    if (arr) arr.push(node);
    else childrenByParent.set(key, [node]);
  }

  const memo = new Map<string, FolderStats>();
  const visiting = new Set<string>();

  const compute = (folderId: string): FolderStats => {
    const cached = memo.get(folderId);
    if (cached) return cached;
    // 혹시 모를 순환 참조 방어
    if (visiting.has(folderId)) return EMPTY_STATS;
    visiting.add(folderId);

    let bytes = 0;
    let files = 0;
    let folders = 0;
    for (const child of childrenByParent.get(folderId) ?? []) {
      if (!includeTrashedFiles && child.isTrashed) continue;
      if (child.type === 'file') {
        files += 1;
        bytes += Math.max(0, child.size || 0);
      } else {
        folders += 1;
        const sub = compute(child.id);
        bytes += sub.bytes;
        files += sub.files;
        folders += sub.folders;
      }
    }

    visiting.delete(folderId);
    const stats: FolderStats = { bytes, files, folders };
    memo.set(folderId, stats);
    return stats;
  };

  for (const node of nodes) {
    if (node.type === 'folder') compute(node.id);
  }
  return memo;
}

/** 목록 크기 칸용 짧은 표기: "0 B" / "12.3 MB" */
export function folderSizeShort(stats?: FolderStats | null): string {
  return formatBytes(stats ? stats.bytes : 0);
}

/** 격자·상세용 표기: "비어 있음 (0 B)" / "12.3 MB · 파일 4개" */
export function folderSizeText(stats?: FolderStats | null): string {
  if (!stats || stats.files === 0) return '비어 있음 (0 B)';
  return `${formatBytes(stats.bytes)} · 파일 ${stats.files}개`;
}

/** 마우스를 올렸을 때 보여줄 설명 */
export function folderSizeTitle(stats?: FolderStats | null): string {
  if (!stats || stats.files === 0) return '빈 폴더 (0 B)';
  return `하위 파일 ${stats.files}개 · 하위 폴더 ${stats.folders}개 · 총 ${formatBytes(stats.bytes)}`;
}
