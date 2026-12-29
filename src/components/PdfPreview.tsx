import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Loader2, Minus, Plus, TriangleAlert } from 'lucide-react';

/** PDF 캔버스 미리보기 최대 파일 크기 (30MB) */
export const PDF_PREVIEW_MAX_BYTES = 30 * 1024 * 1024;

interface PdfViewport {
  width: number;
  height: number;
}

interface PdfRenderTask {
  promise: Promise<void>;
  cancel: () => void;
}

interface PdfPageProxy {
  getViewport: (params: { scale: number }) => PdfViewport;
  render: (params: {
    canvas: HTMLCanvasElement;
    viewport: unknown;
    transform?: number[];
  }) => PdfRenderTask;
}

interface PdfDocumentProxy {
  numPages: number;
  getPage: (pageNumber: number) => Promise<PdfPageProxy>;
  destroy: () => Promise<void>;
}

interface PdfDocumentLoadingTask {
  promise: Promise<PdfDocumentProxy>;
  destroy: () => Promise<void>;
}

interface PdfjsModule {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument: (src: { data: Uint8Array }) => PdfDocumentLoadingTask;
}

let pdfjsPromise: Promise<PdfjsModule> | null = null;

/**
 * pdf.js 본체와 워커를 PDF를 처음 열 때만 불러옵니다.
 * 워커는 Vite가 해시된 정적 자산으로 복사한 ?url 경로를 그대로 사용해
 * GitHub Pages 하위 경로(/nas/assets/...)에서도 404 없이 동작합니다.
 */
async function loadPdfjs(): Promise<PdfjsModule> {
  if (!pdfjsPromise) {
    pdfjsPromise = (async () => {
      const [pdfjsModule, workerModule] = await Promise.all([
        import('pdfjs-dist'),
        import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
      ]);
      const pdfjs = pdfjsModule as unknown as PdfjsModule;
      pdfjs.GlobalWorkerOptions.workerSrc = (workerModule as unknown as { default: string }).default;
      return pdfjs;
    })().catch((err) => {
      pdfjsPromise = null;
      throw err;
    });
  }
  return pdfjsPromise;
}

interface PdfPreviewProps {
  blob: Blob;
  fileName: string;
  /** FullscreenViewer 안에서 높이를 화면에 맞춥니다. */
  fullscreen?: boolean;
}

/**
 * 모바일 안드로이드 크롬/PWA에서도 빈 화면이 뜨지 않는 캔버스 기반 PDF 미리보기.
 * 페이지 이동·번호 점프, 확대/축소(-/+/맞춤), 전체 페이지 수 표시를 지원합니다.
 */
export function PdfPreview({ blob, fileName, fullscreen = false }: PdfPreviewProps) {
  const [doc, setDoc] = useState<PdfDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [pageNum, setPageNum] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [zoom, setZoom] = useState(1);
  const [containerWidth, setContainerWidth] = useState(0);
  const [loading, setLoading] = useState(true);
  const [rendering, setRendering] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // PDF 문서 불러오기
  useEffect(() => {
    let active = true;
    let loadingTask: PdfDocumentLoadingTask | null = null;
    let loadedDoc: PdfDocumentProxy | null = null;

    setDoc(null);
    setNumPages(0);
    setPageNum(1);
    setPageInput('1');
    setZoom(1);
    setLoading(true);
    setRendering(false);
    setError(null);

    (async () => {
      try {
        const pdfjs = await loadPdfjs();
        if (!active) return;
        const bytes = new Uint8Array(await blob.arrayBuffer());
        if (!active) return;
        loadingTask = pdfjs.getDocument({ data: bytes });
        loadedDoc = await loadingTask.promise;
        if (!active) {
          void loadedDoc.destroy().catch(() => {});
          return;
        }
        setDoc(loadedDoc);
        setNumPages(loadedDoc.numPages);
        setLoading(false);
      } catch (err) {
        if (!active) return;
        setError(
          err instanceof Error
            ? err.message
            : 'PDF 파일을 미리보기로 열 수 없습니다.'
        );
        setLoading(false);
      }
    })();

    return () => {
      active = false;
      try {
        void loadingTask?.destroy().catch(() => {});
      } catch {
        // ignore
      }
      try {
        if (loadedDoc) void loadedDoc.destroy().catch(() => {});
      } catch {
        // ignore
      }
    };
  }, [blob]);

  // 스크롤 영역 너비를 측정해 페이지를 "맞춤" 배율로 그립니다.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const update = () => setContainerWidth(el.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [doc, error]);

  // 페이지·배율·용기 너비가 바뀔 때 캔버스에 다시 그립니다.
  useEffect(() => {
    if (!doc) return;
    let cancelled = false;
    let renderTask: PdfRenderTask | null = null;

    (async () => {
      try {
        setRendering(true);
        const page = await doc.getPage(pageNum);
        if (cancelled) return;
        const baseViewport = page.getViewport({ scale: 1 });
        const availableWidth = Math.max(140, (containerWidth || 720) - 12);
        const fitScale = availableWidth / baseViewport.width;
        const scale = Math.max(0.2, Math.min(5, fitScale * zoom));
        const viewport = page.getViewport({ scale });

        const canvas = canvasRef.current;
        if (!canvas) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
        canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        const task = page.render({
          canvas,
          viewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
        });
        renderTask = task;
        await task.promise;
        if (!cancelled) setRendering(false);
      } catch (err) {
        if (cancelled) return;
        if (err instanceof Error && err.name === 'RenderingCancelledException') return;
        setError(
          err instanceof Error
            ? err.message
            : 'PDF 페이지를 그리는 중 문제가 생겼습니다.'
        );
        setRendering(false);
      }
    })();

    return () => {
      cancelled = true;
      try {
        renderTask?.cancel();
      } catch {
        // ignore
      }
    };
  }, [doc, pageNum, zoom, containerWidth]);

  useEffect(() => {
    setPageInput(String(pageNum));
  }, [pageNum]);

  const goToPage = (target: number) => {
    if (!numPages) return;
    const clamped = Math.min(numPages, Math.max(1, Number.isFinite(target) ? Math.round(target) : 1));
    setPageNum(clamped);
  };

  const changeZoom = (delta: number) => {
    setZoom((z) => Math.max(0.5, Math.min(3, Math.round((z + delta) * 100) / 100)));
  };

  if (error) {
    return (
      <div className="p-6 rounded-lg border border-slate-200 bg-slate-50 text-center" data-pdf-preview-error="">
        <TriangleAlert className="w-7 h-7 text-amber-500 mx-auto mb-2" />
        <p className="text-xs font-medium text-slate-700">PDF 미리보기를 열지 못했습니다.</p>
        <p className="text-[11px] text-slate-500 mt-1 break-all">{error}</p>
        <p className="text-[11px] text-slate-400 mt-1">다운로드해서 확인해 주세요.</p>
      </div>
    );
  }

  if (loading || !numPages) {
    return (
      <div className="h-64 rounded-lg border border-slate-200 bg-slate-50 flex flex-col items-center justify-center gap-2 text-xs text-slate-500">
        <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
        <span>PDF 불러오는 중...</span>
        <span className="text-[11px] text-slate-400">처음 열 때만 미리보기 도구를 받아옵니다.</span>
      </div>
    );
  }

  const heightClass = fullscreen ? 'h-[calc(100vh-118px)]' : 'h-[68vh] min-h-[320px]';

  return (
    <div
      className={`rounded-lg border border-slate-200 bg-white overflow-hidden flex flex-col ${heightClass}`}
      data-pdf-preview=""
      data-pdf-pages={numPages}
      data-pdf-page={pageNum}
      data-pdf-zoom={zoom}
    >
      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 bg-slate-50 px-2 py-2 shrink-0">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => goToPage(pageNum - 1)}
            disabled={pageNum <= 1}
            aria-label="이전 페이지"
            title="이전 페이지"
            className="p-1.5 rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 disabled:opacity-40"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const parsed = Number.parseInt(pageInput, 10);
              goToPage(Number.isNaN(parsed) ? pageNum : parsed);
            }}
            className="flex items-center gap-1"
          >
            <input
              type="number"
              min={1}
              max={numPages}
              value={pageInput}
              onChange={(e) => setPageInput(e.target.value)}
              onBlur={() => {
                const parsed = Number.parseInt(pageInput, 10);
                if (Number.isNaN(parsed)) setPageInput(String(pageNum));
                else goToPage(parsed);
              }}
              aria-label="페이지 번호"
              className="w-11 h-7 px-1 text-center text-[11px] font-mono tabular-nums rounded-md border border-slate-200 bg-white focus:outline-none focus:border-blue-500"
            />
            <span className="text-[11px] font-mono tabular-nums text-slate-500 whitespace-nowrap">
              / {numPages}페이지
            </span>
          </form>
          <button
            type="button"
            onClick={() => goToPage(pageNum + 1)}
            disabled={pageNum >= numPages}
            aria-label="다음 페이지"
            title="다음 페이지"
            className="p-1.5 rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 disabled:opacity-40"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={() => changeZoom(-0.25)}
            disabled={zoom <= 0.5}
            aria-label="축소"
            title="축소"
            className="p-1.5 rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 disabled:opacity-40"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <span className="min-w-[38px] text-center text-[11px] font-mono tabular-nums text-slate-600">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => changeZoom(0.25)}
            disabled={zoom >= 3}
            aria-label="확대"
            title="확대"
            className="p-1.5 rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 disabled:opacity-40"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setZoom(1)}
            className="px-2 h-7 text-[11px] font-medium rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
          >
            맞춤
          </button>
        </div>
      </div>

      <div
        ref={scrollRef}
        className="relative flex-1 overflow-auto bg-slate-100 p-1.5 sm:p-2"
        style={{ overscrollBehaviorY: 'auto' }}
        aria-label={`${fileName} PDF 미리보기`}
      >
        <div className="relative mx-auto w-fit min-w-full flex justify-center">
          <canvas ref={canvasRef} className="block bg-white shadow-sm" />
          {rendering && (
            <div className="absolute inset-0 flex items-center justify-center bg-white/50 pointer-events-none">
              <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
