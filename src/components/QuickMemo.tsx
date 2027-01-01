import { useEffect, useRef, useState } from 'react';
import { doc, serverTimestamp, setDoc, Timestamp } from 'firebase/firestore';
import { onSnapshot } from '../lib/readQuota';
import { NotebookPen, Trash2, X } from 'lucide-react';
import { db } from '../lib/firebase';

/**
 * 퀵메모 (이스터에그)
 *
 * 버전 표시를 세 번 누르면 열리는 공유 메모.
 * - 워크스페이스 멤버 전원이 같은 메모를 보고 고칠 수 있다.
 *   (Firestore workspaces/{workspaceId}/quickMemo/main 문서 하나)
 * - 입력하면 잠시 뒤 자동 저장되고, 다른 멤버 화면에도 실시간 반영된다.
 * - 날짜가 지나도 지워지지 않는다. 지우려면 "모두 지우기"를 누른다.
 * - 예전 localStorage 메모가 남아 있고 공유 메모가 비어 있으면
 *   처음 열 때 공유 메모로 옮긴다.
 */

const LEGACY_STORAGE_KEY = 'nas-quick-memo-v1';
const MAX_TEXT_LENGTH = 10000;
const SAVE_DEBOUNCE_MS = 600;

interface QuickMemoProps {
  workspaceId: string;
  /** 마지막 수정자로 기록할 내 호칭 */
  nickname: string;
  /** editor 이상만 수정할 수 있다 (열람자는 읽기 전용) */
  canEdit: boolean;
  onClose: () => void;
}

/** 예전 기기 전용 메모를 읽는다 (날짜와 무관하게 내용만). */
function loadLegacyMemo(): string {
  try {
    const raw = window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) return '';
    const parsed = JSON.parse(raw) as { text?: unknown };
    return typeof parsed.text === 'string' ? parsed.text : '';
  } catch {
    return '';
  }
}

function clearLegacyMemo(): void {
  try {
    window.localStorage.removeItem(LEGACY_STORAGE_KEY);
  } catch {
    // 무시 — 다음에 열 때 다시 시도한다.
  }
}

export function QuickMemo({ workspaceId, nickname, canEdit, onClose }: QuickMemoProps) {
  const [text, setText] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [updatedBy, setUpdatedBy] = useState('');
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  // 내가 마지막으로 저장(또는 서버에서 받은) 내용. 입력 중 원격 변경과 구분한다.
  const syncedTextRef = useRef('');
  const saveTimerRef = useRef<number | null>(null);
  const latestTextRef = useRef('');
  const migratedRef = useRef(false);

  const memoRef = doc(db, 'workspaces', workspaceId, 'quickMemo', 'main');

  const saveToServer = (value: string) => {
    syncedTextRef.current = value;
    setDoc(memoRef, {
      text: value,
      updatedBy: nickname || '팀원',
      updatedAt: serverTimestamp(),
    })
      .then(() => setSaveError(false))
      .catch(() => setSaveError(true));
  };

  // 공유 메모 실시간 구독 + 예전 메모 이전
  useEffect(() => {
    const unsubscribe = onSnapshot(
      memoRef,
      (snapshot) => {
        const data = snapshot.exists() ? snapshot.data() : null;
        const remoteText = typeof data?.text === 'string' ? data.text : '';

        if (!migratedRef.current) {
          migratedRef.current = true;
          const legacyText = loadLegacyMemo();
          if (legacyText && !remoteText && canEdit) {
            // 공유 메모가 비어 있으면 예전 기기 메모를 옮긴다.
            setText(legacyText);
            saveToServer(legacyText);
            clearLegacyMemo();
            setLoaded(true);
            return;
          }
          if (legacyText && remoteText) {
            // 공유 메모가 이미 있으면 예전 메모는 버린다.
            clearLegacyMemo();
          }
        }

        setUpdatedBy(typeof data?.updatedBy === 'string' ? data.updatedBy : '');
        setUpdatedAt(data?.updatedAt instanceof Timestamp ? data.updatedAt.toDate() : null);

        // 내가 입력 중(저장 대기 중)이면 화면 내용을 덮지 않는다.
        if (saveTimerRef.current === null && remoteText !== syncedTextRef.current) {
          syncedTextRef.current = remoteText;
          setText(remoteText);
        }
        setLoaded(true);
        setLoadError(false);
      },
      () => {
        setLoaded(true);
        setLoadError(true);
      }
    );
    return unsubscribe;
    // memoRef는 workspaceId로 결정되므로 workspaceId만 의존성으로 둔다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId]);

  useEffect(() => {
    textareaRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (saveTimerRef.current !== null) {
        // 닫기 직전 입력분도 저장한다.
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
        saveToServer(latestTextRef.current);
      }
    };
  }, [onClose]);

  const handleChange = (value: string) => {
    setText(value);
    latestTextRef.current = value;
    if (!canEdit) return;
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      saveToServer(value);
    }, SAVE_DEBOUNCE_MS);
  };

  const handleClearAll = () => {
    if (!canEdit || !text) return;
    if (!window.confirm('공유 메모 내용을 모두 지울까요? 다른 멤버 화면에서도 지워집니다.')) {
      return;
    }
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    setText('');
    saveToServer('');
    textareaRef.current?.focus();
  };

  const statusText = loadError
    ? '메모를 불러오지 못했습니다. 잠시 뒤 다시 열어 보세요.'
    : !loaded
      ? '불러오는 중…'
      : saveError
        ? '저장에 실패했습니다. 연결을 확인해 주세요.'
        : canEdit
          ? '멤버 전원이 함께 보는 공유 메모입니다. 입력하면 자동 저장됩니다.'
          : '멤버 전원이 함께 보는 공유 메모입니다. 열람 권한이라 수정할 수 없습니다.';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="퀵메모"
    >
      <div
        className="w-full sm:max-w-md bg-white rounded-t-2xl sm:rounded-2xl shadow-xl flex flex-col max-h-[85vh]"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center gap-2 px-4 py-3 border-b border-slate-200">
          <NotebookPen className="w-4 h-4 text-slate-500 shrink-0" />
          <h2 className="flex-1 text-sm font-bold text-slate-900">퀵메모</h2>
          <button
            type="button"
            onClick={handleClearAll}
            disabled={!canEdit || !loaded || !text}
            className="flex items-center gap-1 h-8 px-2.5 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-100 hover:text-red-600 disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-slate-600 transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
            모두 지우기
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="닫기"
            className="p-1.5 -mr-1.5 text-slate-500 hover:text-slate-900 rounded-md"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <textarea
          ref={textareaRef}
          value={text}
          onChange={(event) => handleChange(event.target.value)}
          readOnly={!canEdit || !loaded}
          maxLength={MAX_TEXT_LENGTH}
          placeholder={
            loaded
              ? '멤버들과 함께 볼 내용을 입력하세요. 입력하면 자동 저장됩니다.'
              : '불러오는 중…'
          }
          className="flex-1 min-h-[180px] w-full resize-none px-4 py-3 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:outline-none read-only:bg-slate-50"
        />

        <p className="px-4 py-2.5 border-t border-slate-100 text-[11px] text-slate-500">
          {statusText}
          {updatedBy && (
            <>
              {' '}
              마지막 수정: {updatedBy}
              {updatedAt &&
                ` (${updatedAt.toLocaleString('ko-KR', {
                  month: 'numeric',
                  day: 'numeric',
                  hour: 'numeric',
                  minute: '2-digit',
                })})`}
            </>
          )}
        </p>
      </div>
    </div>
  );
}
