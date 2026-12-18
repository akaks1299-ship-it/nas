import { useEffect } from 'react';
import { AlertTriangle, CheckCircle2, Download, FileArchive, Loader2, XCircle } from 'lucide-react';
import type { ZipPhase } from '../lib/zipDownload';

export interface DownloadJobState {
  /** 내려받는 파일 이름 (단일 파일명 · ZIP 파일명 · 여러 파일이면 안내 제목) */
  title: string;
  phase: ZipPhase;
  totalFiles: number;
  fetchedFiles: number;
  currentName: string;
  percent: number;
  failures: string[];
  /** ZIP에 담긴 파일 수 / 여러 파일 저장 시 실제 저장한 파일 수 (완료 후) */
  fileCount?: number;
  /** ZIP 파일 크기 (완료 후) */
  zipBytes?: number;
  /** 실패했을 때 안내 */
  error?: string;
  /** 'single' = 파일 하나 직접 다운로드, 'multi' = 여러 파일 하나씩 순차 다운로드, 기본 'zip' */
  mode?: 'single' | 'zip' | 'multi';
  /** 지금까지 내려받은 바이트 (single · multi 현재 파일) */
  loadedBytes?: number;
  /** 전체 바이트 (single · multi 현재 파일, 모르면 0) */
  totalBytes?: number;
}

interface DownloadProgressOverlayProps {
  job: DownloadJobState;
  onClose: () => void;
  /** 진행 중인 다운로드를 취소합니다. */
  onCancel?: () => void;
}

const ZIP_PHASE_LABEL: Record<ZipPhase, string> = {
  preparing: '다운로드 준비 중',
  fetching: '파일 모으는 중',
  zipping: 'ZIP 만드는 중',
  done: '다운로드 완료',
};

const SINGLE_PHASE_LABEL: Record<ZipPhase, string> = {
  preparing: '파일 다운로드 준비 중',
  fetching: '파일 다운로드 중',
  zipping: '파일 저장 준비 중',
  done: '파일 저장 완료',
};

const MULTI_PHASE_LABEL: Record<ZipPhase, string> = {
  preparing: '다운로드 준비 중',
  fetching: '파일 다운로드 중',
  zipping: '파일 저장 준비 중',
  done: '파일 저장 완료',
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
 * 단일 파일 · 여러 파일 순차 · 폴더/선택 항목 ZIP 다운로드 진행 화면(전체 오버레이).
 * 업로드 진행 화면과 같은 모양으로 맞춰, 진행 중에는 닫기 버튼 대신 「다운로드 취소」 버튼을 노출합니다.
 */
export function DownloadProgressOverlay({ job, onClose, onCancel }: DownloadProgressOverlayProps) {
  const running = job.phase !== 'done' && !job.error;
  const failed = Boolean(job.error);
  const hasIssues = job.failures.length > 0;
  const mode = job.mode ?? 'zip';
  const isSingle = mode === 'single';
  const isMulti = mode === 'multi';

  // 진행 중에는 Esc 키로도 닫히지 않습니다.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !running) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [running, onClose]);

  const loadedBytes = Math.max(0, job.loadedBytes || 0);
  const totalBytes = Math.max(0, job.totalBytes || 0);
  const bytePercent =
    (isSingle || isMulti) && totalBytes > 0
      ? Math.max(0, Math.min(100, (loadedBytes / totalBytes) * 100))
      : null;

  let percentRaw: number;
  if (job.phase === 'done') {
    percentRaw = 100;
  } else if (isSingle && bytePercent !== null) {
    percentRaw = bytePercent;
  } else {
    percentRaw = job.percent;
  }
  const percent = Math.max(0, Math.min(100, Math.round(percentRaw)));

  const phaseLabel = isSingle
    ? SINGLE_PHASE_LABEL[job.phase]
    : isMulti
      ? MULTI_PHASE_LABEL[job.phase]
      : ZIP_PHASE_LABEL[job.phase];

  const bannerTitle = failed
    ? '다운로드하지 못했습니다'
    : running
      ? `${phaseLabel}...`
      : isSingle
        ? '파일 저장 완료'
        : isMulti
          ? `${job.fileCount ?? job.totalFiles}개 파일 저장 완료${hasIssues ? ' (일부 파일 제외)' : ''}`
          : hasIssues
            ? 'ZIP 저장 완료 (일부 파일 제외)'
            : 'ZIP 저장 완료';

  const DoneIcon = isSingle || isMulti ? Download : FileArchive;

  return (
    <div
      className="fixed inset-0 z-[60] bg-slate-900/60 flex items-stretch sm:items-center justify-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={isSingle ? '파일 다운로드 진행 상황' : isMulti ? '여러 파일 다운로드 진행 상황' : 'ZIP 다운로드 진행 상황'}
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
            <p className="text-sm sm:text-base font-bold truncate">{bannerTitle}</p>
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
              {isSingle ? (
                <>
                  <p className="text-[11px] sm:text-xs font-medium text-slate-500 tabular-nums">
                    {totalBytes > 0
                      ? `${formatBytesShort(loadedBytes)} / ${formatBytesShort(totalBytes)}`
                      : loadedBytes > 0
                        ? `${formatBytesShort(loadedBytes)} 다운로드됨`
                        : '크기 확인 중'}
                  </p>
                  <p className="text-[11px] sm:text-xs text-slate-500 mt-1">
                    {running ? phaseLabel : failed ? '중단됨' : '브라우저 다운로드 목록 확인'}
                  </p>
                </>
              ) : (
                <>
                  <p className="text-[11px] sm:text-xs font-medium text-slate-500 tabular-nums">
                    {job.fetchedFiles} / {job.totalFiles}개
                  </p>
                  <p className="text-[11px] sm:text-xs text-slate-500 mt-1">
                    {running ? phaseLabel : failed ? '중단됨' : '브라우저 다운로드 목록 확인'}
                  </p>
                </>
              )}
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
            <div className="mt-2">
              <p className="text-[11px] sm:text-xs text-slate-500 truncate" title={job.currentName}>
                {isSingle ? '받는 파일' : isMulti ? '지금 받는 파일' : '지금 담는 중'} · {job.currentName}
              </p>
              {isMulti && totalBytes > 0 && (
                <p className="text-[11px] sm:text-xs text-slate-400 tabular-nums mt-0.5">
                  이 파일 {formatBytesShort(loadedBytes)} / {formatBytesShort(totalBytes)}
                </p>
              )}
            </div>
          )}
        </div>

        {/* 결과 요약 / 실패 파일 목록 */}
        <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 text-xs text-slate-700 space-y-3">
          {job.error && (
            <p className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 leading-relaxed break-words">
              {job.error}
            </p>
          )}

          {!running && !failed && isSingle && (
            <div className="flex items-center gap-2.5 p-3 rounded-lg bg-slate-50 border border-slate-200">
              <Download className="w-4 h-4 text-slate-500 shrink-0" />
              <p className="min-w-0 flex-1">
                <span className="font-semibold text-slate-900 break-all">{job.title}</span>
                {' · '}
                <span className="font-semibold text-slate-900">
                  {formatBytesShort(totalBytes > 0 ? totalBytes : loadedBytes)}
                </span>
                <span className="block text-[11px] text-slate-500 mt-0.5">
                  브라우저 다운로드 목록에서 저장된 파일을 확인해 보세요.
                </span>
              </p>
            </div>
          )}

          {!running && !failed && isMulti && (
            <div className="flex items-center gap-2.5 p-3 rounded-lg bg-slate-50 border border-slate-200">
              <DoneIcon className="w-4 h-4 text-slate-500 shrink-0" />
              <p className="min-w-0 flex-1">
                <span className="font-semibold text-slate-900">
                  {job.fileCount ?? job.totalFiles}개 파일 저장 완료
                </span>
                <span className="block text-[11px] text-slate-500 mt-0.5">
                  브라우저 다운로드 목록에서 저장된 파일을 확인해 보세요.
                </span>
              </p>
            </div>
          )}

          {!running && !failed && !isSingle && !isMulti && (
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

        {/* 하단: 진행 중에는 취소 버튼, 완료 후 확인 */}
        <div className="px-5 py-3 sm:py-4 border-t border-slate-200 bg-slate-50 shrink-0">
          {running ? (
            <div className="flex flex-col sm:flex-row sm:items-center gap-3">
              <p className="text-[11px] sm:text-xs text-slate-500 flex items-start gap-1.5 flex-1 leading-relaxed">
                <Download className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>
                  {isSingle
                    ? '다운로드 중에 취소를 누르면 받고 있던 파일 요청이 즉시 중단됩니다.'
                    : isMulti
                      ? '파일을 하나씩 순서대로 저장합니다. 취소를 누르면 지금 받는 파일과 남은 파일을 중단합니다.'
                      : 'ZIP을 다 만든 뒤 자동으로 내려받기가 시작됩니다. 취소를 누르면 ZIP 만들기를 중단합니다.'}
                </span>
              </p>
              <button
                type="button"
                onClick={onCancel}
                disabled={!onCancel}
                className="w-full sm:w-auto shrink-0 inline-flex items-center justify-center gap-1.5 px-4 py-3 text-sm font-bold text-white bg-red-600 hover:bg-red-700 active:bg-red-800 rounded-lg transition-colors disabled:opacity-50"
              >
                <XCircle className="w-4 h-4" />
                다운로드 취소
              </button>
            </div>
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
