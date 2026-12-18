import { useMemo, useState } from 'react';
import { Folder, FolderInput, Home, Loader2, X } from 'lucide-react';
import type { NasNode } from '../types/nas';

interface MoveNodesModalProps {
  /** 워크스페이스 전체 항목 (폴더 트리를 만들 때 사용) */
  nodes: NasNode[];
  /** 옮길 파일·폴더 */
  targets: NasNode[];
  onClose: () => void;
  /** 선택한 폴더 ID('root' = 전체 파일)로 실제 이동을 실행합니다. */
  onMove: (targetParentId: string) => void | Promise<void>;
}

interface FolderRow {
  id: string;
  name: string;
  depth: number;
  disabled: boolean;
  /** 비활성 이유 (현재 위치 / 이동 대상 안) */
  reason?: string;
}

/**
 * 파일·폴더를 옮길 대상 폴더를 고르는 모달.
 *  · 「전체 파일(최상위)」 + 현재 워크스페이스의 폴더 트리를 들여쓰기로 보여 줍니다.
 *  · 옮길 폴더 자신과 그 하위 폴더, 이미 그 폴더에 들어 있는 항목의 현재 위치는 고를 수 없습니다.
 */
export function MoveNodesModal({ nodes, targets, onClose, onMove }: MoveNodesModalProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const targetIds = useMemo(() => new Set(targets.map((node) => node.id)), [targets]);

  // 옮길 항목이 모두 같은 폴더에 있으면 그 폴더는 「현재 위치」로 표시하고 고를 수 없게 합니다.
  const currentParentId = useMemo(() => {
    if (targets.length === 0) return null;
    const first = targets[0].parentId || 'root';
    return targets.every((node) => (node.parentId || 'root') === first) ? first : null;
  }, [targets]);

  const rows = useMemo<FolderRow[]>(() => {
    const childrenOf = new Map<string, NasNode[]>();
    for (const node of nodes) {
      if (node.type !== 'folder' || node.isTrashed) continue;
      const key = node.parentId || 'root';
      const arr = childrenOf.get(key);
      if (arr) arr.push(node);
      else childrenOf.set(key, [node]);
    }
    for (const arr of childrenOf.values()) {
      arr.sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true, sensitivity: 'base' }));
    }

    // 옮길 항목 자신 + 그 하위 폴더는 이동 대상에서 뺍니다(순환 이동 방지).
    const blocked = new Set<string>(targetIds);
    const stack = [...targetIds];
    while (stack.length > 0) {
      const parent = stack.pop() as string;
      for (const child of childrenOf.get(parent) ?? []) {
        if (blocked.has(child.id)) continue;
        blocked.add(child.id);
        stack.push(child.id);
      }
    }

    const out: FolderRow[] = [];
    const walk = (parentId: string, depth: number) => {
      for (const child of childrenOf.get(parentId) ?? []) {
        const isBlocked = blocked.has(child.id);
        const isCurrent = currentParentId === child.id;
        out.push({
          id: child.id,
          name: child.name,
          depth,
          disabled: isBlocked || isCurrent,
          reason: isCurrent ? '현재 위치' : isBlocked ? '이동 대상 안' : undefined,
        });
        // 옮길 대상 폴더 안쪽은 함께 옮겨지므로 더 펼치지 않습니다.
        if (!isBlocked) walk(child.id, depth + 1);
      }
    };
    walk('root', 0);
    return out;
  }, [nodes, targetIds, currentParentId]);

  const rootDisabled = currentParentId === 'root';
  const selectedRow = selectedId ? rows.find((row) => row.id === selectedId) ?? null : null;
  const selectedName =
    selectedId === 'root'
      ? '전체 파일'
      : selectedRow && !selectedRow.disabled
        ? selectedRow.name
        : null;

  const handleConfirm = async () => {
    if (!selectedId || !selectedName) return;
    setBusy(true);
    setError(null);
    try {
      await onMove(selectedId);
    } catch (err) {
      setError(err instanceof Error ? err.message : '이동하지 못했습니다.');
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="폴더 이동"
    >
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-lg flex flex-col max-h-[85vh]">
        <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <FolderInput className="w-4 h-4 text-blue-600 shrink-0" />
              폴더 이동
            </h3>
            <p className="text-xs text-slate-500 mt-1 truncate" title={targets.map((t) => t.name).join(', ')}>
              {targets.length === 1
                ? `'${targets[0].name}'`
                : `선택한 ${targets.length}개 항목`}{' '}
              을(를) 옮길 폴더를 고르세요.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="이동 창 닫기"
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-md shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-2 py-2 min-h-0">
          <button
            type="button"
            onClick={() => !rootDisabled && setSelectedId('root')}
            disabled={rootDisabled}
            className={`w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left text-sm transition-colors ${
              selectedId === 'root'
                ? 'bg-blue-50 text-blue-900 ring-1 ring-blue-300'
                : rootDisabled
                  ? 'text-slate-400 cursor-not-allowed'
                  : 'text-slate-800 hover:bg-slate-50'
            }`}
          >
            <Home className={`w-4 h-4 shrink-0 ${selectedId === 'root' ? 'text-blue-600' : 'text-slate-500'}`} />
            <span className="truncate font-medium">전체 파일 (최상위)</span>
            {rootDisabled && <span className="ml-auto text-[11px] shrink-0">현재 위치</span>}
          </button>

          {rows.length === 0 && (
            <p className="px-3 py-4 text-xs text-slate-400">옮길 수 있는 다른 폴더가 없습니다.</p>
          )}

          {rows.map((row) => {
            const isSelected = selectedId === row.id && !row.disabled;
            return (
              <button
                key={row.id}
                type="button"
                onClick={() => !row.disabled && setSelectedId(row.id)}
                disabled={row.disabled}
                title={row.disabled ? `${row.name} · ${row.reason}` : row.name}
                style={{ paddingLeft: `${10 + row.depth * 16}px` }}
                className={`w-full flex items-center gap-2 pr-2.5 py-2 rounded-lg text-left text-sm transition-colors ${
                  isSelected
                    ? 'bg-blue-50 text-blue-900 ring-1 ring-blue-300'
                    : row.disabled
                      ? 'text-slate-400 cursor-not-allowed'
                      : 'text-slate-800 hover:bg-slate-50'
                }`}
              >
                <Folder
                  className={`w-4 h-4 shrink-0 ${
                    isSelected ? 'text-blue-600' : row.disabled ? 'text-slate-300' : 'text-blue-600'
                  }`}
                />
                <span className="truncate">{row.name}</span>
                {row.reason && (
                  <span className="ml-auto text-[11px] shrink-0 whitespace-nowrap">{row.reason}</span>
                )}
              </button>
            );
          })}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 space-y-2">
          {error && <p className="text-xs text-red-600 leading-snug">{error}</p>}
          <p className="text-[11px] text-slate-500 truncate">
            {selectedName ? (
              <>
                이동할 위치: <span className="font-semibold text-slate-900">{selectedName}</span>
              </>
            ) : (
              '이동할 폴더를 선택해 주세요.'
            )}
          </p>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              className="px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-lg disabled:opacity-60"
            >
              취소
            </button>
            <button
              type="button"
              onClick={() => void handleConfirm()}
              disabled={busy || !selectedId || !selectedName}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg"
            >
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FolderInput className="w-3.5 h-3.5" />}
              {busy ? '이동 중...' : '여기로 이동'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
