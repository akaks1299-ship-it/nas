import { useEffect, useRef, useState } from 'react';
import { NotebookPen, Trash2, X } from 'lucide-react';

/**
 * 퀵메모 (이스터에그)
 *
 * 상단 "경남회관 NAS" 제목을 누르면 열리는 간단 메모.
 * - 서버에 올리지 않고 이 기기의 localStorage에만 저장한다.
 * - 입력하는 즉시 자동 저장되므로 저장 버튼 없이 닫아도 유지된다.
 * - 저장한 날짜가 바뀌면(다음날) 열 때 자동으로 지워진다.
 */

const STORAGE_KEY = 'nas-quick-memo-v1';

interface StoredMemo {
  /** 저장한 날짜 (로컬 기준 YYYY-MM-DD) */
  date: string;
  text: string;
}

function todayKey(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

/** 오늘 저장한 메모만 불러오고, 날짜가 지난 메모는 지운다. */
function loadMemo(): string {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return '';
    const parsed = JSON.parse(raw) as Partial<StoredMemo>;
    if (parsed.date !== todayKey() || typeof parsed.text !== 'string') {
      window.localStorage.removeItem(STORAGE_KEY);
      return '';
    }
    return parsed.text;
  } catch {
    return '';
  }
}

function saveMemo(text: string): void {
  try {
    if (!text) {
      window.localStorage.removeItem(STORAGE_KEY);
      return;
    }
    const memo: StoredMemo = { date: todayKey(), text };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(memo));
  } catch {
    // 저장 공간 부족 등 — 메모는 화면에만 남고 닫으면 사라진다.
  }
}

export function QuickMemo({ onClose }: { onClose: () => void }) {
  const [text, setText] = useState<string>(() => loadMemo());
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    textareaRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleChange = (value: string) => {
    setText(value);
    saveMemo(value);
  };

  const handleClear = () => {
    setText('');
    saveMemo('');
    textareaRef.current?.focus();
  };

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
            onClick={handleClear}
            disabled={!text}
            className="flex items-center gap-1 h-8 px-2.5 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-100 hover:text-red-600 disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-slate-600 transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
            전체 지우기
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
          placeholder="잠깐 적어둘 내용을 입력하세요. 입력하는 즉시 이 기기에 저장됩니다."
          className="flex-1 min-h-[180px] w-full resize-none px-4 py-3 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:outline-none"
        />

        <p className="px-4 py-2.5 border-t border-slate-100 text-[11px] text-slate-500">
          이 기기에만 저장되며, 다음날 자동으로 지워집니다.
        </p>
      </div>
    </div>
  );
}
