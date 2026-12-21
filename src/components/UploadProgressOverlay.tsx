import { useEffect } from 'react';
import { AlertTriangle, CheckCircle2, CloudUpload, Loader2 } from 'lucide-react';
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
  pending: 'bg-slate-100 text-slate-600',
  compressing: 'bg-amber-100 text-amber-800',
  uploading: 'bg-blue-100 text-blue-800',
  done: 'bg-emerald-100 text-emerald-700',
  error: 'bg-red-100 text-red-700',
};

/**
 * 업로드 진행 전용 화면(전체 오버레이).
 * 파일 업로드·작업 사진 올리기 업로드가 시작되면 작은 토스트 대신 이 화면으로 전환됩니다.
 * 진행 중에는 닫기 버튼을 노출하지 않아 실수로 닫히지 않습니다.
 */
export function UploadProgressOverlay({ tasks, storageLabel, onClose }: UploadProgressOverlayProps) {
  const total = tasks.length;
  const doneCount = tasks.filter((task) => task.status === 'done').length;
  const failedCount = tasks.filter((task) => task.status === 'error').length;
  const finishedCount = doneCount + failedCount;
  const isRunning = tasks.some(
    (task) => task.status === 'pending' || task.status === 'compressing' || task.status === 'uploading'
  );
  const currentIndex = Math.min(total, finishedCount + (isRunning ? 1 : 0));
  const overall = total === 0
    ? 0
    : Math.round(
        tasks.reduce((sum, task) => {
          if (task.status === 'done' || task.status === 'error') return sum + 100;
          return sum + Math.max(0, Math.min(100, task.progress || 0));
        }, 0) / total
      );

  // 진행 중에는 Esc 키로도 닫히지 않습니다.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isRunning) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isRunning, onClose]);

  if (tasks.length === 0) return null;

  return (
    <div
      className="fixed inset-0 z-[60] bg-slate-900/60 flex items-stretch sm:items-center justify-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="파일 업로드 진행 상황"
    >
      <div className="w-full sm:max-w-xl h-full sm:h-auto sm:max-h-[88vh] bg-white sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* 상태 배너 */}
        <div
          className={`px-5 py-4 flex items-center gap-3 shrink-0 text-white ${
            isRunning ? 'bg-blue-600' : failedCount > 0 ? 'bg-slate-800' : 'bg-emerald-600'
          }`}
        >
          <span className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-white/15 shrink-0">
            {isRunning ? (
              <Loader2 className="w-5 h-5 animate-spin" />
            ) : failedCount > 0 ? (
              <AlertTriangle className="w-5 h-5" />
            ) : (
              <CheckCircle2 className="w-5 h-5" />
            )}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm sm:text-base font-bold truncate">
              {isRunning ? '업로드 중...' : failedCount > 0 ? '업로드 완료 (일부 실패)' : '업로드 완료'}
            </p>
            <p className="text-[11px] sm:text-xs text-white/80 truncate">
              {storageLabel} · {isRunning ? '창을 닫으면 업로드가 중단될 수 있어 잠시 잠급니다.' : '아래 확인 버튼을 눌러 닫아 주세요.'}
            </p>
          </div>
        </div>

        {/* 진행률 요약 */}
        <div className="px-5 py-4 border-b border-slate-200 shrink-0">
          <div className="flex items-end justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] sm:text-xs font-medium text-slate-500">전체 진행률</p>
              <p className="text-2xl sm:text-3xl font-extrabold tabular-nums text-slate-900 leading-tight">
                {overall}%
              </p>
            </div>
            <div className="text-right shrink-0">
              <p className="text-[11px] sm:text-xs font-medium text-slate-500">
                현재 <span className="font-bold text-slate-900 tabular-nums">{currentIndex}</span> / 전체{' '}
                <span className="font-bold text-slate-900 tabular-nums">{total}</span>개
              </p>
              <p className="text-[11px] sm:text-xs mt-1">
                <span className="font-semibold text-emerald-600">완료 {doneCount}건</span>
                <span className="text-slate-300"> · </span>
                <span className={`font-semibold ${failedCount > 0 ? 'text-red-600' : 'text-slate-400'}`}>
                  실패 {failedCount}건
                </span>
              </p>
            </div>
          </div>
          <div className="mt-3 h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                failedCount > 0 && !isRunning ? 'bg-slate-800' : 'bg-blue-600'
              }`}
              style={{ width: `${overall}%` }}
              role="progressbar"
              aria-valuenow={overall}
              aria-valuemin={0}
              aria-valuemax={100}
            />
          </div>
        </div>

        {/* 파일 목록 */}
        <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-100">
          {tasks.map((task, index) => (
            <div key={task.id} className="px-5 py-3">
              <div className="flex items-start gap-2.5">
                <span className="shrink-0 mt-0.5 inline-flex items-center justify-center w-5 h-5 rounded-full bg-slate-100 text-[10px] font-bold text-slate-500 tabular-nums">
                  {index + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <p className="min-w-0 text-xs sm:text-sm font-medium text-slate-900 truncate" title={task.fileName}>
                      {task.fileName}
                    </p>
                    <span
                      className={`shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] sm:text-[11px] font-semibold ${STATUS_STYLE[task.status]}`}
                    >
                      {(task.status === 'uploading' || task.status === 'compressing') && (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      )}
                      {STATUS_LABEL[task.status]}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5 truncate">
                    {formatBytes(task.size)}
                    {task.compressed && task.originalSize ? (
                      <>
                        {' '}
                        <span className="text-emerald-700">
                          (자동 압축 {formatBytes(task.originalSize)} → {formatBytes(task.size)})
                        </span>
                        {task.originalDimensions && task.finalDimensions
                          ? ` · ${task.originalDimensions} → ${task.finalDimensions}`
                          : ''}
                      </>
                    ) : null}
                    {(task.status === 'uploading' || task.status === 'compressing') && task.progress > 0
                      ? ` · ${Math.round(task.progress)}%`
                      : ''}
                  </p>
                  {task.originalName && task.originalName !== task.fileName && (
                    <p className="text-[11px] text-slate-400 truncate mt-0.5">원본 파일명: {task.originalName}</p>
                  )}
                  {task.status === 'uploading' && (
                    <div className="mt-1.5 h-1 w-full rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className="h-full bg-blue-500 rounded-full transition-all duration-300"
                        style={{ width: `${Math.max(3, Math.min(100, task.progress || 0))}%` }}
                      />
                    </div>
                  )}
                  {task.errorMessage && (
                    <p className="text-[11px] text-red-600 mt-1 leading-snug break-words">{task.errorMessage}</p>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* 하단: 진행 중에는 닫기 불가, 완료 후 확인 */}
        <div className="px-5 py-3 sm:py-4 border-t border-slate-200 bg-slate-50 shrink-0">
          {isRunning ? (
            <p className="text-[11px] sm:text-xs text-slate-500 flex items-center gap-1.5">
              <CloudUpload className="w-3.5 h-3.5 shrink-0" />
              업로드가 끝날 때까지 이 화면은 자동으로 닫히지 않습니다.
            </p>
          ) : (
            <button
              type="button"
              onClick={onClose}
              autoFocus
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors"
            >
              확인 (닫기)
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
