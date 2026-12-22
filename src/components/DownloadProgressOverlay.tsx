import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, Loader2, X, XCircle } from 'lucide-react';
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
 * 다운로드 진행 표시 — 상단 고정 바(비차단).
 * 진행 중에도 다른 파일을 눌러 확인하는 등 화면 조작이 가능합니다.
 * 완료하면 잠깐 보였다가 자동으로 사라지고, 실패가 있으면 조금 더 오래 보여 줍니다.
 */
export function DownloadProgressOverlay({ job, onClose, onCancel }: DownloadProgressOverlayProps) {
  const [expanded, setExpanded] = useState(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const running = job.phase !== 'done' && !job.error;
  const failed = Boolean(job.error);
  const hasIssues = job.failures.length > 0;
  const mode = job.mode ?? 'zip';
  const isSingle = mode === 'single';
  const isMulti = mode === 'multi';

  // 완료/실패 후 자동 닫힘 (실패 상세는 펼치기로 확인할 시간을 더 줍니다).
  useEffect(() => {
    if (running) return;
    const timer = window.setTimeout(
      () => onCloseRef.current(),
      failed || hasIssues ? 10000 : 3500
    );
    return () => window.clearTimeout(timer);
  }, [running, failed, hasIssues]);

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
      ? `${phaseLabel} ${percent}%`
      : isSingle
        ? '파일 저장 완료'
        : isMulti
          ? `${job.fileCount ?? job.totalFiles}개 파일 저장 완료${hasIssues ? ' (일부 파일 제외)' : ''}`
          : hasIssues
            ? 'ZIP 저장 완료 (일부 파일 제외)'
            : 'ZIP 저장 완료';

  const detailLine = running
    ? job.currentName
      ? `${isSingle ? '받는 파일' : isMulti ? '지금 받는 파일' : '지금 담는 중'} · ${job.currentName}`
      : job.title
    : failed
      ? job.error
      : `${job.title}${
          !isSingle && !isMulti && typeof job.zipBytes === 'number' && job.zipBytes > 0
            ? ` · ZIP ${formatBytesShort(job.zipBytes)}`
            : totalBytes > 0
              ? ` · ${formatBytesShort(totalBytes)}`
              : ''
        } · 브라우저 다운로드 목록 확인`;

  const hasDetails = failed || hasIssues;

  return (
    <div className="w-full">
      <div
        className="pointer-events-auto mx-auto w-full max-w-3xl rounded-xl bg-slate-900/95 text-white shadow-2xl backdrop-blur overflow-hidden"
        role="status"
        aria-label={isSingle ? '파일 다운로드 진행 상황' : isMulti ? '여러 파일 다운로드 진행 상황' : 'ZIP 다운로드 진행 상황'}
      >
        <div className="flex items-center gap-2.5 px-3.5 py-2.5">
          {running ? (
            <Loader2 className="w-4 h-4 shrink-0 animate-spin text-blue-300" />
          ) : failed || hasIssues ? (
            <AlertTriangle className="w-4 h-4 shrink-0 text-amber-300" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-300" />
          )}
          <div className="min-w-0 flex-1">
            <p className="text-xs sm:text-sm font-semibold truncate">
              {bannerTitle}
              {!isSingle && (
                <span className="ml-2 font-normal text-slate-400 tabular-nums">
                  {job.fetchedFiles}/{job.totalFiles}개
                </span>
              )}
              {isSingle && totalBytes > 0 && (
                <span className="ml-2 font-normal text-slate-400 tabular-nums">
                  {formatBytesShort(loadedBytes)} / {formatBytesShort(totalBytes)}
                </span>
              )}
            </p>
            {detailLine && (
              <p className="text-[11px] text-slate-400 truncate" title={detailLine}>
                {detailLine}
              </p>
            )}
          </div>
          {hasDetails && (
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              aria-expanded={expanded}
              aria-label={expanded ? '다운로드 상세 접기' : '다운로드 상세 펼치기'}
              className="shrink-0 inline-flex p-1.5 rounded-md text-slate-300 hover:bg-white/10 hover:text-white transition-colors"
            >
              {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>
          )}
          {running ? (
            <button
              type="button"
              onClick={onCancel}
              disabled={!onCancel}
              className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold text-white bg-red-600 hover:bg-red-500 rounded-lg transition-colors disabled:opacity-50"
            >
              <XCircle className="w-3.5 h-3.5" />
              취소
            </button>
          ) : (
            <button
              type="button"
              onClick={onClose}
              aria-label="다운로드 표시 닫기"
              className="shrink-0 inline-flex p-1.5 rounded-md text-slate-300 hover:bg-white/10 hover:text-white transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        <div className="h-1 w-full bg-white/10">
          <div
            className={`h-full transition-all duration-300 ${
              failed ? 'bg-red-400' : running ? 'bg-blue-400' : hasIssues ? 'bg-amber-400' : 'bg-emerald-400'
            }`}
            style={{ width: `${percent}%` }}
            role="progressbar"
            aria-valuenow={percent}
            aria-valuemin={0}
            aria-valuemax={100}
          />
        </div>
        {expanded && hasDetails && (
          <div className="max-h-48 overflow-y-auto px-3.5 py-2.5 space-y-1.5">
            {job.error && <p className="text-xs text-red-300 leading-relaxed break-words">{job.error}</p>}
            {hasIssues && (
              <>
                <p className="text-xs font-semibold text-amber-200">담지 못한 파일 {job.failures.length}개</p>
                {job.failures.map((failure, idx) => (
                  <p key={`${failure}-${idx}`} className="text-[11px] text-slate-300 break-all">
                    {failure}
                  </p>
                ))}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
