import { FileArchive, Files, X } from 'lucide-react';
import type { NasNode } from '../types/nas';

interface MultiDownloadChoiceModalProps {
  /** 선택된 파일들 (파일만 2개 이상) */
  targets: NasNode[];
  /** 압축 없이 파일별로 순서대로 저장 */
  onDownloadIndividually: () => void;
  /** 하나의 ZIP 파일로 묶어서 저장 */
  onDownloadZip: () => void;
  onClose: () => void;
}

function formatSize(bytes: number): string {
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
 * 여러 파일을 선택했을 때 다운로드 방식을 고르는 간단한 모달.
 *  · 하나씩 바로 받기 — 압축 없이 파일별로 순서대로 브라우저 저장
 *  · ZIP으로 묶어 받기 — 하나의 .zip 파일로 저장
 * (폴더가 섞여 있으면 이 모달 없이 바로 ZIP 다운로드로 진행합니다)
 */
export function MultiDownloadChoiceModal({
  targets,
  onDownloadIndividually,
  onDownloadZip,
  onClose,
}: MultiDownloadChoiceModalProps) {
  const count = targets.length;
  const totalBytes = targets.reduce((sum, node) => sum + Math.max(0, Number(node.size) || 0), 0);
  const previewNames = targets.slice(0, 4).map((node) => node.name);
  const restCount = count - previewNames.length;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="다운로드 방식 선택"
    >
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-lg flex flex-col max-h-[85vh]">
        <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <Files className="w-4 h-4 text-blue-600 shrink-0" />
              선택한 파일 {count}개 다운로드
            </h3>
            <p className="text-[11px] sm:text-xs text-slate-500 mt-1">
              받는 방식을 골라 주세요. · 합계 {formatSize(totalBytes)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="닫기"
            className="p-1 -mr-1 text-slate-400 hover:text-slate-700 rounded-md shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-4 space-y-3 overflow-y-auto">
          <div className="px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-[11px] sm:text-xs text-slate-600 space-y-0.5">
            {previewNames.map((name, idx) => (
              <p key={`${name}-${idx}`} className="truncate" title={name}>
                · {name}
              </p>
            ))}
            {restCount > 0 && <p className="text-slate-400">외 {restCount}개</p>}
          </div>

          <button
            type="button"
            onClick={onDownloadIndividually}
            className="w-full text-left px-4 py-3.5 rounded-xl border-2 border-blue-600 bg-blue-50 hover:bg-blue-100 active:bg-blue-200 transition-colors"
          >
            <p className="text-sm sm:text-base font-bold text-blue-800 flex items-center gap-1.5">
              <Files className="w-4 h-4 shrink-0" />
              하나씩 바로 받기
            </p>
            <p className="text-[11px] sm:text-xs text-blue-700/80 mt-1 leading-relaxed">
              압축 없이 파일별로 순서대로 바로 저장합니다. (브라우저가 여러 파일 저장을 묻는 경우 허용해 주세요)
            </p>
          </button>

          <button
            type="button"
            onClick={onDownloadZip}
            className="w-full text-left px-4 py-3.5 rounded-xl border-2 border-slate-300 bg-white hover:bg-slate-50 active:bg-slate-100 transition-colors"
          >
            <p className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-1.5">
              <FileArchive className="w-4 h-4 shrink-0 text-slate-600" />
              ZIP으로 묶어 받기
            </p>
            <p className="text-[11px] sm:text-xs text-slate-500 mt-1 leading-relaxed">
              선택한 파일을 하나의 .zip 파일로 묶어 저장합니다.
            </p>
          </button>
        </div>

        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="w-full sm:w-auto px-4 py-2.5 text-sm font-medium text-slate-600 hover:text-slate-900 rounded-lg hover:bg-slate-100 transition-colors"
          >
            취소
          </button>
        </div>
      </div>
    </div>
  );
}
