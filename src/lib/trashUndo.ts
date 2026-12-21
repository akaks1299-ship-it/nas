import type { User } from 'firebase/auth';
import type { NasNode } from '../types/nas';

export interface TrashRestoreOutcome {
  restored: number;
  failed: number;
}

/** 휴지통 이동·복원 함수의 시그니처 (nasService.trashOrRestoreNode) */
export type TrashOrRestoreFn = (
  workspaceId: string,
  node: NasNode,
  isTrashed: boolean,
  user: User
) => Promise<void>;

/**
 * 휴지통 이동 토스트의 「취소하기」가 실행하는 복원 동작.
 * 실제로 휴지통으로 이동한 항목만 넘겨받아 하나씩 복원하고,
 * 성공·실패 개수를 돌려줍니다. 일부가 실패해도 나머지는 계속 복원합니다.
 */
export async function restoreTrashedNodes(
  workspaceId: string,
  nodes: NasNode[],
  user: User,
  trashOrRestore: TrashOrRestoreFn,
  onRestored?: (node: NasNode) => void
): Promise<TrashRestoreOutcome> {
  let restored = 0;
  let failed = 0;
  for (const node of nodes) {
    try {
      await trashOrRestore(workspaceId, node, false, user);
      restored += 1;
      onRestored?.(node);
    } catch (err) {
      failed += 1;
      console.warn('Undo trash failed:', node.id, node.name, err);
    }
  }
  return { restored, failed };
}

/** 다건 복원 결과를 사용자에게 보여 줄 토스트 문구와 톤으로 바꿉니다. */
export function undoResultToast(outcome: TrashRestoreOutcome): {
  message: string;
  tone: 'default' | 'error';
} {
  const { restored, failed } = outcome;
  if (restored > 0 && failed === 0) {
    return { message: `${restored}개 항목을 복원했습니다.`, tone: 'default' };
  }
  if (restored > 0) {
    return {
      message: `${restored}개 항목을 복원했습니다. ${failed}개 항목은 복원하지 못했습니다.`,
      tone: 'error',
    };
  }
  return {
    message: `${failed}개 항목을 복원하지 못했습니다. 잠시 후 다시 시도해 주세요.`,
    tone: 'error',
  };
}
