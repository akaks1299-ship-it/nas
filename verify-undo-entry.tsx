// 임시 검증 하네스: 실제 Firebase·OneDrive에는 전혀 연결하지 않고,
// 앱이 쓰는 그대로의 ToastNotification 훅·컴포넌트와 restoreTrashedNodes 로직을
// 모의 목록 화면에서 확인합니다. 검증 후 삭제합니다.
import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ToastNotification, useToast } from './src/components/ToastNotification';
import { restoreTrashedNodes, undoResultToast } from './src/lib/trashUndo';
import type { NasNode } from './src/types/nas';
import type { User } from 'firebase/auth';

const USER = { uid: 'verify-user' } as User;

interface Row {
  id: string;
  name: string;
}

const INITIAL_ROWS: Row[] = [
  { id: 'f1', name: '2026년 12월 전기검침표.xlsx' },
  { id: 'f2', name: '회성동 계량기 사진.jpg' },
];

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function makeNode(row: Row): NasNode {
  return {
    id: row.id,
    workspaceId: 'ws_verify',
    parentId: 'root',
    name: row.name,
    type: 'file',
  } as NasNode;
}

function Harness() {
  const { toast, showToast, handleToastAction, dismissToast } = useToast();
  const [rows, setRows] = useState<Row[]>(INITIAL_ROWS);
  const [trashedIds, setTrashedIds] = useState<Record<string, boolean>>({});
  const [log, setLog] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const autoRan = useRef(false);

  const appendLog = (line: string) => {
    const time = new Date().toLocaleTimeString('ko-KR', { hour12: false });
    setLog((prev) => [`${time}  ${line}`, ...prev].slice(0, 8));
  };

  /** 단건 휴지통 이동 — App.tsx의 onTrashOrRestore와 같은 흐름(모의) */
  const trashSingle = (row: Row) => {
    const node = makeNode(row);
    setTrashedIds((prev) => ({ ...prev, [row.id]: true }));
    appendLog(`휴지통으로 이동(모의): ${row.name}`);
    showToast(`'${node.name}'을(를) 휴지통으로 이동했습니다.`, 'default', {
      action: {
        label: '취소하기',
        onClick: async () => {
          await delay(400);
          setTrashedIds((prev) => ({ ...prev, [row.id]: false }));
          appendLog(`복원 완료(모의): ${row.name}`);
          showToast(`'${node.name}'을(를) 복원했습니다.`);
        },
      },
    });
  };

  /** 다건 휴지통 이동 — App.tsx의 handleBulkTrashOrRestore와 같은 흐름(모의) */
  const trashBulk = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const trashedNodes: NasNode[] = [];
      for (const row of rows) {
        if (trashedIds[row.id]) continue;
        await delay(120);
        trashedNodes.push(makeNode(row));
      }
      if (trashedNodes.length > 0) {
        const ids = new Set(trashedNodes.map((n) => n.id));
        setTrashedIds((prev) => {
          const next = { ...prev };
          for (const id of ids) next[id] = true;
          return next;
        });
        appendLog(`${trashedNodes.length}개 항목 휴지통으로 이동(모의)`);
        showToast(`${trashedNodes.length}개 항목을 휴지통으로 이동했습니다.`, 'default', {
          action: {
            label: '취소하기',
            onClick: async () => {
              const outcome = await restoreTrashedNodes(
                'ws_verify',
                trashedNodes,
                USER,
                async (_ws, node, isTrashed) => {
                  await delay(350);
                  setTrashedIds((prev) => ({ ...prev, [node.id]: isTrashed }));
                }
              );
              appendLog(`다건 복원 결과: restored=${outcome.restored}, failed=${outcome.failed}`);
              const result = undoResultToast(outcome);
              showToast(result.message, result.tone);
            },
          },
        });
      }
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (autoRan.current) return;
    autoRan.current = true;
    const t = window.setTimeout(() => trashSingle(INITIAL_ROWS[0]), 250);
    return () => window.clearTimeout(t);
  }, []);

  return (
    <div style={{ minHeight: '100vh', background: '#f8fafc', color: '#0f172a', fontFamily: 'Noto Sans KR, system-ui, sans-serif' }}>
      <header style={{ background: '#fff', borderBottom: '1px solid #e2e8f0', padding: '14px 18px' }}>
        <div style={{ fontSize: 15, fontWeight: 800 }}>경남회관 NAS — 삭제 취소 토스트 검증 (임시 하네스)</div>
        <div style={{ fontSize: 11, color: '#64748b', marginTop: 4 }}>
          실제 Firebase·OneDrive에 연결하지 않는 모의 화면입니다. 앱과 같은 ToastNotification 컴포넌트·복원 로직을 사용합니다.
        </div>
      </header>
      <main style={{ maxWidth: 640, margin: '0 auto', padding: '18px 14px 120px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 10 }}>
          <strong style={{ fontSize: 13 }}>전체 파일</strong>
          <button
            type="button"
            onClick={() => void trashBulk()}
            disabled={busy}
            style={{ border: '1px solid #cbd5e1', background: '#fff', borderRadius: 8, padding: '6px 10px', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}
          >
            2개 항목 한꺼번에 휴지통으로 (다건)
          </button>
        </div>
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12 }}>
          {rows.map((row) => {
            const isTrashed = Boolean(trashedIds[row.id]);
            return (
              <li
                key={row.id}
                style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 14px', borderTop: '1px solid #f1f5f9' }}
              >
                <span style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {row.name}
                </span>
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 700,
                    padding: '3px 8px',
                    borderRadius: 999,
                    background: isTrashed ? '#fee2e2' : '#dcfce7',
                    color: isTrashed ? '#b91c1c' : '#166534',
                  }}
                >
                  {isTrashed ? '휴지통' : '정상'}
                </span>
                <button
                  type="button"
                  onClick={() => trashSingle(row)}
                  style={{ border: '1px solid #cbd5e1', background: '#fff', borderRadius: 8, padding: '6px 10px', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}
                >
                  휴지통으로
                </button>
              </li>
            );
          })}
        </ul>
        <div style={{ marginTop: 14, background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, padding: '10px 12px' }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: '#475569', marginBottom: 6 }}>동작 기록</div>
          {log.length === 0 ? (
            <div style={{ fontSize: 11, color: '#94a3b8' }}>아직 기록이 없습니다.</div>
          ) : (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {log.map((line, i) => (
                <li key={i} style={{ fontSize: 11, color: '#334155', fontFamily: 'JetBrains Mono, monospace', padding: '2px 0' }}>
                  {line}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div style={{ marginTop: 10, fontSize: 11, color: '#64748b' }}>
          지금 표시된 토스트: <code data-testid="current-toast">{toast ? `${toast.message}${toast.action ? ` [${toast.action.label}]` : ''}${toast.pending ? ' (pending)' : ''}` : '(없음)'}</code>
        </div>
      </main>
      <ToastNotification toast={toast} onAction={() => void handleToastAction()} onDismiss={dismissToast} />
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Harness />);
