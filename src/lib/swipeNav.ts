/**
 * 상세 페이지(FileInspectorDrawer)에서 좌우 스와이프로 이전/다음 파일을 넘기는 규칙.
 * - 대상은 같은 폴더의 파일만(폴더 제외), 목록 순서대로 이동합니다.
 * - 가로 이동이 70px를 넘고 세로 이동의 1.5배를 넘을 때만 전환합니다.
 */
export const SWIPE_NAV_MIN_DISTANCE = 70;
export const SWIPE_NAV_DIRECTION_RATIO = 1.5;

export type SwipeNavDirection = 'prev' | 'next';

/** 좌우 스와이프 이동량을 이전/다음 방향으로 해석합니다. 조건에 못 미치면 null. */
export function resolveSwipeNavDirection(dx: number, dy: number): SwipeNavDirection | null {
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  if (absX <= SWIPE_NAV_MIN_DISTANCE) return null;
  if (absX <= absY * SWIPE_NAV_DIRECTION_RATIO) return null;
  return dx < 0 ? 'next' : 'prev';
}

export interface SwipeNavNode {
  id: string;
  type?: string;
  name?: string;
}

/** 같은 폴더 항목 중 파일만 추려 이름순(목록 기본 정렬과 동일)으로 현재 파일의 이전/다음 파일을 구합니다. */
export function resolveSwipeNavCandidate<T extends SwipeNavNode>(
  siblings: T[] | undefined,
  currentId: string
): { files: T[]; index: number; prev: T | null; next: T | null } {
  const files = (siblings || [])
    .filter((n) => n.type === 'file')
    .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ko', { numeric: true, sensitivity: 'base' }));
  const index = files.findIndex((n) => n.id === currentId);
  return {
    files,
    index,
    prev: index > 0 ? files[index - 1] : null,
    next: index >= 0 && index < files.length - 1 ? files[index + 1] : null,
  };
}
