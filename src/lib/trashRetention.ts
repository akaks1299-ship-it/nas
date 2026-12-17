import type { Timestamp } from 'firebase/firestore';
import type { NasNode } from '../types/nas';

/** 휴지통 항목 보관 기간(일). 이 기간이 지나면 자동으로 영구 삭제합니다. */
export const TRASH_RETENTION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * 휴지통 항목이 휴지통에 들어간 시각(ms).
 *
 * 배포된 Firestore 규칙은 노드 문서에 허용하는 필드를 명시적으로 제한하고 있어
 * (isTrashed/updatedBy/updatedByName/updatedAt 등) 새 필드 `trashedAt`을 추가하면
 * 휴지통 이동·복원 자체가 거부됩니다. 그래서 휴지통으로 보낼 때 항상 함께 갱신되는
 * `updatedAt`을 휴지통 진입 시각으로 사용합니다.
 * (나중에 `trashedAt` 필드가 규칙에 허용되면 그 값을 우선 사용합니다.)
 */
export function trashEntryMillis(node: NasNode, now: number = Date.now()): number {
  const explicit = (node as NasNode & { trashedAt?: Timestamp | null }).trashedAt;
  const explicitMs =
    explicit && typeof explicit.toMillis === 'function' ? explicit.toMillis() : null;
  if (explicitMs) return explicitMs;

  const updatedMs = node.updatedAt && typeof node.updatedAt.toMillis === 'function'
    ? node.updatedAt.toMillis()
    : null;
  return updatedMs ?? now;
}

/** 자동 영구 삭제 예정 시각(ms) */
export function trashExpiresAtMillis(node: NasNode, now: number = Date.now()): number {
  return trashEntryMillis(node, now) + TRASH_RETENTION_DAYS * DAY_MS;
}

/** 남은 보관 일수 (오늘 만료면 0) */
export function trashDaysLeft(node: NasNode, now: number = Date.now()): number {
  const left = trashExpiresAtMillis(node, now) - now;
  return Math.max(0, Math.ceil(left / DAY_MS));
}

/** 보관 기간이 지나 자동 삭제 대상인지 */
export function isTrashExpired(node: NasNode, now: number = Date.now()): boolean {
  return now >= trashExpiresAtMillis(node, now);
}

/** 예: "D-29" / "오늘 만료" */
export function trashDaysLeftBadge(node: NasNode, now: number = Date.now()): string {
  const days = trashDaysLeft(node, now);
  return days > 0 ? `D-${days}` : '오늘 만료';
}

/** 예: "29일 후 자동 삭제" / "곧 자동 삭제" */
export function trashDaysLeftText(node: NasNode, now: number = Date.now()): string {
  const days = trashDaysLeft(node, now);
  return days > 0 ? `${days}일 후 자동 삭제` : '곧 자동 삭제';
}
