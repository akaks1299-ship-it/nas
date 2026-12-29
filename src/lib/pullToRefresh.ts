/**
 * 메인 파일 목록 화면에서만 쓰는 당겨서 새로고침(Pull-to-Refresh) 계산 규칙.
 * - 브라우저 기본 당겨서 새로고침은 전역 CSS(`overscroll-behavior-y: none`)와
 *   미리보기/전체화면 컨테이너의 `overscroll-none`으로 막고, 목록 맨 위에서만 이 규칙으로 직접 처리합니다.
 */
export const PULL_REFRESH_THRESHOLD = 72;
export const PULL_REFRESH_MAX_DISTANCE = 112;
export const PULL_REFRESH_RESISTANCE = 0.62;
/** 이만큼 손가락이 움직였을 때부터 당김/가로 스와이프 방향을 판정합니다. */
export const PULL_REFRESH_DIRECTION_SLOP = 8;

/** 손가락을 내린 거리(rawDy)를 저항을 준 화면 이동 거리로 바꿉니다. */
export function dampedPullDistance(rawDy: number): number {
  if (!Number.isFinite(rawDy) || rawDy <= 0) return 0;
  return Math.min(PULL_REFRESH_MAX_DISTANCE, rawDy * PULL_REFRESH_RESISTANCE);
}

/** 놓았을 때 새로고침을 실행할 만큼 당겼는지 판정합니다. */
export function shouldTriggerPullRefresh(distance: number): boolean {
  return distance >= PULL_REFRESH_THRESHOLD;
}

export type PullGestureKind = 'pending' | 'pull' | 'cancel';

/**
 * 터치 이동량으로 당겨서 새로고침 제스처인지 판정합니다.
 * - 좌우 이동이 더 큰 가로 스와이프는 취소(파일 드래그·가로 스크롤과 충돌 방지)
 * - 위로 미는 스크롤은 취소
 * - 아래로 충분히(세로 우세) 내리면 pull
 */
export function classifyPullGesture(dx: number, dy: number): PullGestureKind {
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  if (absX > PULL_REFRESH_DIRECTION_SLOP && absX > absY) return 'cancel';
  if (dy < -PULL_REFRESH_DIRECTION_SLOP) return 'cancel';
  if (dy > PULL_REFRESH_DIRECTION_SLOP && absY > absX * 1.2) return 'pull';
  return 'pending';
}
