import React, { useEffect, useState } from 'react';
import { FileText, Folder, Loader2, TriangleAlert } from 'lucide-react';
import { formatBytes } from '../lib/validation';

interface JSZipEntry {
  name: string;
  dir: boolean;
}

interface JSZipArchive {
  files: Record<string, JSZipEntry>;
}

interface JSZipConstructor {
  loadAsync(data: ArrayBuffer): Promise<JSZipArchive>;
}

/** ZIP 미리보기 최대 파일 크기 (30MB) */
export const ZIP_PREVIEW_MAX_BYTES = 30 * 1024 * 1024;

/** ZIP 압축 파일 미리보기로 열 수 있는 파일인지 확인합니다. */
export function isZipPreviewable(mimeType: string, name: string): boolean {
  const lowerName = (name || '').toLowerCase();
  const lowerMime = (mimeType || '').toLowerCase();
  if (/\.(docx|pptx|xlsx|hwpx)$/.test(lowerName)) return false;
  return (
    lowerName.endsWith('.zip') ||
    lowerMime === 'application/zip' ||
    lowerMime === 'application/x-zip-compressed'
  );
}

interface ZipEntry {
  name: string;
  dir: boolean;
  size: number;
}

interface ZipSummary {
  entries: ZipEntry[];
  totalEntries: number;
  fileCount: number;
  folderCount: number;
  totalUncompressedBytes: number;
  compressedBytes: number;
}

const MAX_VISIBLE_ENTRIES = 1000;

interface ZipPreviewProps {
  blob: Blob;
  fileName: string;
  /** FullscreenViewer 안에서 높이를 화면에 맞춥니다. */
  fullscreen?: boolean;
}

/**
 * ZIP 압축 파일 목록 미리보기.
 * 압축을 풀지 않고 JSZip으로 중앙 디렉터리만 읽어 파일·폴더 목록, 개별 크기,
 * 총 개수와 압축 전 용량을 정렬해 보여줍니다.
 */
export function ZipPreview({ blob, fileName, fullscreen = false }: ZipPreviewProps) {
  const [summary, setSummary] = useState<ZipSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setSummary(null);
    setError(null);

    (async () => {
      try {
        const JSZipModule = (await import('jszip')) as unknown as
          | (JSZipConstructor & { default?: JSZipConstructor })
          | JSZipConstructor;
        const JSZipCtor =
          'default' in JSZipModule && JSZipModule.default
            ? JSZipModule.default
            : (JSZipModule as JSZipConstructor);
        const zip = await JSZipCtor.loadAsync(await blob.arrayBuffer());
        if (!active) return;

        const entries: ZipEntry[] = Object.values(zip.files).map((entry) => {
          const internal = entry as unknown as { _data?: { uncompressedSize?: number } };
          return {
            name: entry.name,
            dir: entry.dir,
            size: entry.dir ? 0 : Number(internal._data?.uncompressedSize || 0),
          };
        });

        entries.sort((a, b) =>
          a.name.localeCompare(b.name, 'ko', { numeric: true, sensitivity: 'base' })
        );

        const fileEntries = entries.filter((e) => !e.dir);
        setSummary({
          entries,
          totalEntries: entries.length,
          fileCount: fileEntries.length,
          folderCount: entries.filter((e) => e.dir).length,
          totalUncompressedBytes: fileEntries.reduce((sum, e) => sum + e.size, 0),
          compressedBytes: blob.size,
        });
      } catch (err) {
        if (!active) return;
        setError(
          err instanceof Error
            ? err.message
            : 'ZIP 파일을 읽을 수 없습니다. 암호가 걸려 있거나 손상된 파일일 수 있습니다.'
        );
      }
    })();

    return () => {
      active = false;
    };
  }, [blob]);

  if (error) {
    return (
      <div className="p-6 rounded-lg border border-slate-200 bg-slate-50 text-center">
        <TriangleAlert className="w-7 h-7 text-amber-500 mx-auto mb-2" />
        <p className="text-xs font-medium text-slate-700">ZIP 압축 파일을 열지 못했습니다.</p>
        <p className="text-[11px] text-slate-500 mt-1 break-all">{error}</p>
        <p className="text-[11px] text-slate-400 mt-1">암호가 걸린 ZIP은 다운로드 후 압축을 풀어 확인해 주세요.</p>
      </div>
    );
  }

  if (!summary) {
    return (
      <div className="h-64 rounded-lg border border-slate-200 bg-slate-50 flex flex-col items-center justify-center gap-2 text-xs text-slate-500">
        <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
        <span>ZIP 목록 불러오는 중...</span>
      </div>
    );
  }

  const visibleEntries = summary.entries.slice(0, MAX_VISIBLE_ENTRIES);

  return (
    <div
      className="rounded-lg border border-slate-200 bg-white overflow-hidden"
      data-zip-preview=""
      data-zip-files={summary.fileCount}
      data-zip-folders={summary.folderCount}
      data-zip-bytes={summary.totalUncompressedBytes}
    >
      <div className="border-b border-slate-200 bg-slate-50 px-3 py-2.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-600">
          <span className="font-semibold text-slate-800">{fileName}</span>
          <span className="text-slate-300">·</span>
          <span className="font-mono tabular-nums">파일 {summary.fileCount.toLocaleString()}개</span>
          {summary.folderCount > 0 && (
            <span className="font-mono tabular-nums">폴더 {summary.folderCount.toLocaleString()}개</span>
          )}
          <span className="font-mono tabular-nums">
            압축 전 {formatBytes(summary.totalUncompressedBytes)}
          </span>
          <span className="font-mono tabular-nums text-slate-400">
            (ZIP {formatBytes(summary.compressedBytes)})
          </span>
        </div>
      </div>

      <div
        className={`overflow-y-auto divide-y divide-slate-100 ${
          fullscreen ? 'max-h-[calc(100vh-190px)]' : 'max-h-[65vh]'
        }`}
      >
        {visibleEntries.length === 0 ? (
          <p className="p-6 text-center text-xs text-slate-500">비어 있는 ZIP 파일입니다.</p>
        ) : (
          visibleEntries.map((entry) => (
            <div
              key={entry.name}
              className="flex items-center gap-2 px-3 py-2 text-xs hover:bg-slate-50"
            >
              {entry.dir ? (
                <Folder className="w-3.5 h-3.5 shrink-0 text-amber-500" />
              ) : (
                <FileText className="w-3.5 h-3.5 shrink-0 text-slate-400" />
              )}
              <span
                className={`flex-1 min-w-0 truncate ${
                  entry.dir ? 'font-medium text-slate-700' : 'text-slate-700'
                }`}
                title={entry.name}
              >
                {entry.name}
              </span>
              {!entry.dir && (
                <span className="shrink-0 font-mono tabular-nums text-[11px] text-slate-400">
                  {formatBytes(entry.size)}
                </span>
              )}
            </div>
          ))
        )}
      </div>

      {summary.entries.length > MAX_VISIBLE_ENTRIES && (
        <p className="border-t border-slate-100 px-3 py-2 text-[11px] text-slate-400">
          항목이 많아 처음 {MAX_VISIBLE_ENTRIES.toLocaleString()}개만 표시합니다. 전체 목록은 다운로드 후 확인해 주세요.
        </p>
      )}
    </div>
  );
}
