import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, Loader2, X } from 'lucide-react';
import type { UploadTask } from '../types/nas';
import { formatBytes } from '../lib/validation';

interface UploadProgressOverlayProps {
  tasks: UploadTask[];
  /** 예: "Microsoft OneDrive", "Cloudflare R2", "GitHub", "Firebase" */
  storageLabel: string;
  /** 업로드가 모두 끝났을 때만 호출되는 닫기 */
  onClose: () => void;
}

const STATUS_LABEL: Record<UploadTask['status'], string> = {
  pending: '대기',
  compressing: '압축 중',
  uploading: '업로드 중',
  done: '완료',
  error: '실패',
};

const STATUS_STYLE: Record<UploadTask['status'], string> = {
  pending: 'bg-white/10 text-slate-300',
  compressing: 'bg-amber-400/20 text-amber-200',
  uploading: 'bg-blue-400/20 text-blue-200',
  done: 'bg-emerald-400/20 text-emerald-200',
  error: 'bg-red-400/20 text-red-200',
};

/**
 * 업로드 진행 표시 — 상단 고정 바(비차단).
 * 진행 중에도 다른 파일을 눌러 확인하는 등 화면 조작이 가능합니다.
 * 완료하면 잠깐 보였다가 자동으로 사라지고, 실패가 있으면 조금 더 오래 보여 줍니다.
 */
export function UploadProgressOverlay({ tasks, storageLabel, onClose }: UploadProgressOverlayProps) {
  const [expanded, setExpanded] = useState(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const total = tasks.length;
  const doneCount = tasks.filter((task) => task.status === 'done').length;
  const failedCount = tasks.filter((task) => task.status === 'error').length;
  const finishedCount = doneCount + failedCount;
  const isRunning = tasks.some(
    (task) => task.status === 'pending' || task.status === 'compressing' || task.status === 'uploading'
  );
  const overall = total === 0
    ? 0
    : Math.round(
        tasks.reduce((sum, task) => {
          if (task.status === 'done' || task.status === 'error') return sum + 100;
          return sum + Math.max(0, Math.min(100, task.progress || 0));
        }, 0) / total
      );
  const currentTask = tasks.find(
    (task) => task.status === 'uploading' || task.status === 'compressing'
  );

  // 완료/실패 후 자동 닫힘 (실패 상세는 펼치기로 확인할 시간을 더 줍니다).
  useEffect(() => {
    if (isRunning || total === 0) return;
    const timer = window.setTimeout(() => onCloseRef.current(), failedCount > 0 ? 10000 : 3500);
    return () => window.clearTimeout(timer);
  }, [isRunning, total, failedCount]);

  if (tasks.length === 0) return null;

  return (
    <div className="w-full">
      <div
        className="pointer-events-auto mx-auto w-full max-w-3xl rounded-xl bg-slate-900/95 text-white shadow-2xl backdrop-blur overflow-hidden"
        role="status"
        aria-label="파일 업로드 진행 상황"
      >
        <div className="flex items-center gap-2.5 px-3.5 py-2.5">
          {isRunning ? (
            <Loader2 className="w-4 h-4 shrink-0 animate-spin text-blue-300" />
          ) : failedCount > 0 ? (
            <AlertTriangle className="w-4 h-4 shrink-0 text-amber-300" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-300" />
          )}
          <div className="min-w-0 flex-1">
            <p className="text-xs sm:text-sm font-semibold truncate">
              {isRunning
                ? `업로드 중 ${finishedCount + 1}/${total} · ${overall}%`
                : failedCount > 0
                  ? `업로드 완료 · 완료 ${doneCount}건, 실패 ${failedCount}건`
                  : `업로드 완료 ${doneCount}건`}
              <span className="ml-2 font-normal text-slate-400">{storageLabel}</span>
            </p>
            {isRunning && currentTask && (
              <p className="text-[11px] text-slate-400 truncate" title={currentTask.fileName}>
                {currentTask.fileName}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            aria-expanded={expanded}
            aria-label={expanded ? '업로드 목록 접기' : '업로드 목록 펼치기'}
            className="shrink-0 inline-flex p-1.5 rounded-md text-slate-300 hover:bg-white/10 hover:text-white transition-colors"
          >
            {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
          {!isRunning && (
            <button
              type="button"
              onClick={onClose}
              aria-label="업로드 표시 닫기"
              className="shrink-0 inline-flex p-1.5 rounded-md text-slate-300 hover:bg-white/10 hover:text-white transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        <div className="h-1 w-full bg-white/10">
          <div
            className={`h-full transition-all duration-300 ${
              !isRunning && failedCount > 0 ? 'bg-amber-400' : isRunning ? 'bg-blue-400' : 'bg-emerald-400'
            }`}
            style={{ width: `${overall}%` }}
            role="progressbar"
            aria-valuenow={overall}
            aria-valuemin={0}
            aria-valuemax={100}
          />
        </div>
        {expanded && (
          <div className="max-h-56 overflow-y-auto divide-y divide-white/5">
            {tasks.map((task) => (
              <div key={task.id} className="px-3.5 py-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="min-w-0 text-xs font-medium truncate" title={task.fileName}>
                    {task.fileName}
                  </p>
                  <span
                    className={`shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-semibold ${STATUS_STYLE[task.status]}`}
                  >
                    {(task.status === 'uploading' || task.status === 'compressing') && (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    )}
                    {task.status === 'uploading' && task.statusText ? task.statusText : STATUS_LABEL[task.status]}
                    {(task.status === 'uploading' || task.status === 'compressing') && task.progress > 0
                      ? ` ${Math.round(task.progress)}%`
                      : ''}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 font-mono tabular-nums truncate">
                  {formatBytes(task.size)}
                  {task.compressed && task.originalSize
                    ? ` (자동 압축 ${formatBytes(task.originalSize)} → ${formatBytes(task.size)})`
                    : ''}
                </p>
                {task.errorMessage && (
                  <p className="text-[11px] text-red-300 mt-0.5 leading-snug break-words">{task.errorMessage}</p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
