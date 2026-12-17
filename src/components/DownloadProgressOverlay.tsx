import { useEffect } from 'react';
import { AlertTriangle, CheckCircle2, Download, FileArchive, Loader2 } from 'lucide-react';
import type { ZipPhase } from '../lib/zipDownload';

export interface DownloadJobState {
  /** 내려받는 ZIP 파일 이름 */
  title: string;
  phase: ZipPhase;
  totalFiles: number;
  fetchedFiles: number;
  currentName: string;
  percent: number;
  failures: string[];
  /** ZIP에 담긴 파일 수 (완료 후) */
  fileCount?: number;
  /** ZIP 파일 크기 (완료 후) */
  zipBytes?: number;
  /** 실패했을 때 안내 */
  error?: string;
}

interface DownloadProgressOverlayProps {
  job: DownloadJobState;
  onClose: () => void;
}

const PHASE_LABEL: Record<ZipPhase, string> = {
  preparing: '다운로드 준비 중',
  fetching: '파일 모으는 중',
  zipping: 'ZIP 만드는 중',
  done: '다운로드 완료',
};

function formatBytesShort(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 100 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

/**
 * 폴더 통째로 / 여러 항목 ZIP 다운로드 진행 화면(전체 오버레이).
 * 업로드 진행 화면과 같은 모양으로 맞춰, 진행 중에는 닫기 버튼을 노출하지 않습니다.
 */
export function DownloadProgressOverlay({ job, onClose }: DownloadProgressOverlayProps) {
  const running = job.phase !== 'done' && !job.error;
  const failed = Boolean(job.error);
  const hasIssues = job.failures.length > 0;

  // 진행 중에는 Esc 키로도 닫히지 않습니다.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !running) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [running, onClose]);

  const percent = Math.max(0, Math.min(100, Math.round(job.percent)));

  return (
    <div
      className="fixed inset-0 z-[60] bg-slate-900/60 flex items-stretch sm:items-center justify-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="ZIP 다운로드 진행 상황"
    >
      <div className="w-full sm:max-w-xl h-full sm:h-auto sm:max-h-[88vh] bg-white sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* 상태 배너 */}
        <div
          className={`px-5 py-4 flex items-center gap-3 shrink-0 text-white ${
            failed ? 'bg-red-700' : running ? 'bg-blue-600' : hasIssues ? 'bg-slate-800' : 'bg-emerald-600'
          }`}
        >
          <span className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-white/15 shrink-0">
            {running ? (
              <Loader2 className="w-5 h-5 animate-spin" />
            ) : failed ? (
              <AlertTriangle className="w-5 h-5" />
            ) : hasIssues ? (
              <AlertTriangle className="w-5 h-5" />
            ) : (
              <CheckCircle2 className="w-5 h-5" />
            )}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm sm:text-base font-bold truncate">
              {failed
                ? '다운로드하지 못했습니다'
                : running
                  ? `${PHASE_LABEL[job.phase]}...`
                  : hasIssues
                    ? 'ZIP 저장 완료 (일부 파일 제외)'
                    : 'ZIP 저장 완료'}
            </p>
            <p className="text-[11px] sm:text-xs text-white/80 truncate" title={job.title}>
              {job.title}
            </p>
          </div>
        </div>

        {/* 진행률 요약 */}
        <div className="px-5 py-4 border-b border-slate-200 shrink-0">
          <div className="flex items-end justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] sm:text-xs font-medium text-slate-500">전체 진행률</p>
              <p className="text-2xl sm:text-3xl font-extrabold tabular-nums text-slate-900 leading-tight">
                {percent}%
              </p>
            </div>
            <div className="text-right shrink-0">
              <p className="text-[11px] sm:text-xs font-medium text-slate-500 tabular-nums">
                {job.fetchedFiles} / {job.totalFiles}개
              </p>
              <p className="text-[11px] sm:text-xs text-slate-500 mt-1">
                {running ? PHASE_LABEL[job.phase] : failed ? '중단됨' : '브라우저 다운로드 목록 확인'}
              </p>
            </div>
          </div>
          <div className="mt-3 h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                failed ? 'bg-red-600' : running ? 'bg-blue-600' : hasIssues ? 'bg-slate-800' : 'bg-emerald-600'
              }`}
              style={{ width: `${percent}%` }}
              role="progressbar"
              aria-valuenow={percent}
              aria-valuemin={0}
              aria-valuemax={100}
            />
          </div>
          {running && job.currentName && (
            <p className="mt-2 text-[11px] sm:text-xs text-slate-500 truncate" title={job.currentName}>
              지금 담는 중 · {job.currentName}
            </p>
          )}
        </div>

        {/* 결과 요약 / 실패 파일 목록 */}
        <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 text-xs text-slate-700 space-y-3">
          {job.error && (
            <p className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 leading-relaxed break-words">
              {job.error}
            </p>
          )}

          {!running && !failed && (
            <div className="flex items-center gap-2.5 p-3 rounded-lg bg-slate-50 border border-slate-200">
              <FileArchive className="w-4 h-4 text-slate-500 shrink-0" />
              <p className="min-w-0 flex-1">
                파일 <span className="font-semibold text-slate-900">{job.fileCount ?? 0}개</span>
                {typeof job.zipBytes === 'number' && job.zipBytes > 0 ? (
                  <>
                    {' '}
                    · ZIP <span className="font-semibold text-slate-900">{formatBytesShort(job.zipBytes)}</span>
                  </>
                ) : null}
                <span className="block text-[11px] text-slate-500 mt-0.5">
                  저장된 ZIP 파일을 열어 폴더 구조를 확인해 보세요.
                </span>
              </p>
            </div>
          )}

          {hasIssues && (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200">
              <p className="font-semibold text-amber-900 mb-1">
                담지 못한 파일 {job.failures.length}개
              </p>
              <div className="max-h-32 overflow-y-auto space-y-0.5">
                {job.failures.map((failure, idx) => (
                  <p key={`${failure}-${idx}`} className="text-[11px] text-amber-800 break-all">
                    {failure}
                  </p>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* 하단: 진행 중에는 닫기 불가, 완료 후 확인 */}
        <div className="px-5 py-3 sm:py-4 border-t border-slate-200 bg-slate-50 shrink-0">
          {running ? (
            <p className="text-[11px] sm:text-xs text-slate-500 flex items-center gap-1.5">
              <Download className="w-3.5 h-3.5 shrink-0" />
              ZIP을 다 만든 뒤 자동으로 내려받기가 시작됩니다. 창을 닫으면 진행이 끊깁니다.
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
