import React, { useEffect, useRef, useState } from 'react';
import { FileText, Loader2, TriangleAlert } from 'lucide-react';

/** 한글(.hwp/.hwpx) 미리보기로 열 수 있는 파일인지 확인합니다. */
export function isHwpPreviewable(mimeType: string, name: string): boolean {
  const lowerName = (name || '').toLowerCase();
  const lowerMime = (mimeType || '').toLowerCase();
  return (
    /\.(hwp|hwpx)$/.test(lowerName) ||
    lowerMime.includes('hwp') ||
    lowerMime.includes('haansoft') ||
    lowerMime.includes('hancom')
  );
}

// 한글 미리보기 엔진(@auto-hwp/engine, Apache-2.0)은 wasm이 커서 앱에 넣지 않고
// 한글 파일을 열 때만 CDN에서 받아옵니다. 파일 내용은 외부로 나가지 않고
// 이 기기(브라우저) 안에서만 열립니다.
const ENGINE_URL = 'https://cdn.jsdelivr.net/npm/@auto-hwp/engine@0.0.37/index.js';
const PAGE_BATCH = 20;

interface HwpDocHandle {
  pageCount: () => number;
  renderPageSvgSanitized: (page: number) => string;
  free?: () => void;
}

interface HwpEngineModule {
  initEngine: (
    input?: undefined,
    options?: { onProgress?: (p: { ratio: number | null }) => void }
  ) => Promise<unknown>;
  HwpDoc: { open: (bytes: Uint8Array, name?: string) => HwpDocHandle };
}

let enginePromise: Promise<HwpEngineModule> | null = null;

function loadEngine(onProgress: (ratio: number | null) => void): Promise<HwpEngineModule> {
  if (!enginePromise) {
    enginePromise = (async () => {
      const mod = (await import(/* @vite-ignore */ ENGINE_URL)) as HwpEngineModule;
      await mod.initEngine(undefined, { onProgress: (p) => onProgress(p.ratio) });
      return mod;
    })().catch((err) => {
      enginePromise = null;
      throw err;
    });
  }
  return enginePromise;
}

interface HwpPreviewProps {
  blob: Blob;
  fileName: string;
}

/**
 * 마우스로 내용을 끌었을 때 함께 스크롤할 가장 가까운 스크롤 부모를 찾습니다.
 * (상세 패널 본문의 단일 스크롤 컨테이너, 전체화면의 overflow-auto 컨테이너)
 */
function findScrollableAncestor(start: HTMLElement | null): HTMLElement | null {
  let el = start?.parentElement ?? null;
  while (el && el !== document.body) {
    const cs = getComputedStyle(el);
    const scrollY =
      (cs.overflowY === 'auto' || cs.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 1;
    const scrollX =
      (cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1;
    if (scrollY || scrollX) return el;
    el = el.parentElement;
  }
  return null;
}

/**
 * 한글(.hwp/.hwpx) 미리보기.
 * 페이지를 SVG로 그려 흰 배경 카드로 보여줍니다. 처음 20페이지까지만 그리고
 * 나머지는 "더보기"로 이어서 그립니다(페이지 많은 문서에서 멈춤 방지).
 */
export function HwpPreview({ blob, fileName }: HwpPreviewProps) {
  const [pages, setPages] = useState<string[]>([]);
  const [totalPages, setTotalPages] = useState(0);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [renderingMore, setRenderingMore] = useState(false);
  const docRef = useRef<HwpDocHandle | null>(null);
  // 데스크톱 마우스 드래그(끌어서 스크롤). 터치 스크롤은 브라우저 기본 동작을 그대로 둡니다.
  const panRef = useRef<{
    el: HTMLElement;
    captureEl: HTMLElement;
    startX: number;
    startY: number;
    scrollLeft: number;
    scrollTop: number;
    pointerId: number;
    moved: boolean;
    captured: boolean;
  } | null>(null);
  const [panning, setPanning] = useState(false);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    // 전체화면 뷰어 안에서는 FullscreenViewer가 마우스 드래그 스크롤을 처리합니다.
    if ((e.target as Element | null)?.closest('[data-fullscreen-viewer]')) return;
    const scroller = findScrollableAncestor(e.currentTarget);
    if (!scroller) return;
    panRef.current = {
      el: scroller,
      captureEl: e.currentTarget,
      startX: e.clientX,
      startY: e.clientY,
      scrollLeft: scroller.scrollLeft,
      scrollTop: scroller.scrollTop,
      pointerId: e.pointerId,
      moved: false,
      captured: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const pan = panRef.current;
    if (!pan || pan.pointerId !== e.pointerId) return;
    const dx = e.clientX - pan.startX;
    const dy = e.clientY - pan.startY;
    // 실제로 4px 넘게 끌었을 때만 드래그 스크롤·포인터 캡처를 시작합니다.
    // (클릭·마우스 휠·텍스트 선택을 전혀 방해하지 않습니다.)
    if (!pan.moved) {
      if (Math.hypot(dx, dy) <= 4) return;
      pan.moved = true;
      // 끌기 전 첫 몇 px 사이에 생긴 텍스트 선택을 정리합니다(드래그 스크롤 중 선택 방해 방지).
      window.getSelection()?.removeAllRanges();
      setPanning(true);
      try {
        pan.captureEl.setPointerCapture(pan.pointerId);
        pan.captured = true;
      } catch {
        // 포인터 캡처를 지원하지 않는 환경은 그냥 진행합니다.
      }
    }
    pan.el.scrollTop = pan.scrollTop - dy;
    pan.el.scrollLeft = pan.scrollLeft - dx;
    e.preventDefault();
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const pan = panRef.current;
    if (!pan || pan.pointerId !== e.pointerId) return;
    panRef.current = null;
    if (pan.moved) setPanning(false);
    if (pan.captured) {
      try {
        pan.captureEl.releasePointerCapture(pan.pointerId);
      } catch {
        // 이미 해제됐거나 미지원이면 무시합니다.
      }
    }
  };

  useEffect(() => {
    let active = true;
    setPages([]);
    setTotalPages(0);
    setError(null);
    setProgress(null);

    (async () => {
      try {
        const engine = await loadEngine((ratio) => {
          if (active) setProgress(ratio);
        });
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const doc = engine.HwpDoc.open(bytes, fileName);
        if (!active) {
          doc.free?.();
          return;
        }
        docRef.current = doc;
        const total = doc.pageCount();
        setTotalPages(total);
        const first: string[] = [];
        for (let p = 0; p < Math.min(total, PAGE_BATCH); p++) {
          first.push(doc.renderPageSvgSanitized(p));
          // 페이지가 많으면 중간중간 화면에 양보해 멈춘 것처럼 보이지 않게 합니다.
          if (p % 5 === 4) await new Promise((r) => requestAnimationFrame(r));
          if (!active) return;
        }
        if (active) setPages(first);
      } catch (err) {
        if (active) {
          setError(
            err instanceof Error ? err.message : '한글 파일을 미리보기로 열 수 없습니다.'
          );
        }
      }
    })();

    return () => {
      active = false;
      docRef.current?.free?.();
      docRef.current = null;
    };
  }, [blob, fileName]);

  const showMore = async () => {
    const doc = docRef.current;
    if (!doc || renderingMore) return;
    setRenderingMore(true);
    try {
      const start = pages.length;
      const next: string[] = [];
      for (let p = start; p < Math.min(totalPages, start + PAGE_BATCH); p++) {
        next.push(doc.renderPageSvgSanitized(p));
        if (p % 5 === 4) await new Promise((r) => requestAnimationFrame(r));
      }
      setPages((prev) => [...prev, ...next]);
    } catch (err) {
      setError(err instanceof Error ? err.message : '다음 페이지를 그릴 수 없습니다.');
    } finally {
      setRenderingMore(false);
    }
  };

  if (error) {
    return (
      <div className="p-6 rounded-lg border border-slate-200 bg-slate-50 text-center">
        <TriangleAlert className="w-7 h-7 text-amber-500 mx-auto mb-2" />
        <p className="text-xs text-slate-600">
          이 한글 파일은 미리보기로 열리지 않았어요. 다운로드해서 확인해 주세요.
        </p>
        <p className="text-[11px] text-slate-400 mt-1 break-all">{error}</p>
      </div>
    );
  }

  if (pages.length === 0) {
    return (
      <div className="h-64 rounded-lg border border-slate-200 bg-slate-50 flex flex-col items-center justify-center gap-2 text-xs text-slate-500 px-4 text-center">
        <Loader2 className="w-4 h-4 animate-spin" />
        <span>
          한글 파일 여는 중...
          {progress !== null && progress < 1
            ? ` (미리보기 도구 받는 중 ${Math.round(progress * 100)}%)`
            : ''}
        </span>
        <span className="text-[11px] text-slate-400">
          처음 열 때만 미리보기 도구를 받아오고, 파일 내용은 밖으로 나가지 않아요.
        </span>
      </div>
    );
  }

  return (
    <div
      data-hwp-preview=""
      className={`space-y-3 rounded-lg ${panning ? 'cursor-grabbing select-none' : 'cursor-grab'}`}
      style={{ touchAction: 'pan-x pan-y' }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
    >
      {pages.map((svg, i) => (
        <div key={i} className="rounded-lg border border-slate-200 bg-white shadow-sm overflow-hidden">
          <div
            className="[&>svg]:block [&>svg]:w-full [&>svg]:h-auto"
            dangerouslySetInnerHTML={{ __html: svg }}
          />
          <p className="text-center text-[11px] text-slate-400 py-1 border-t border-slate-100">
            {i + 1} / {totalPages}페이지
          </p>
        </div>
      ))}
      {pages.length < totalPages && (
        <button
          type="button"
          onClick={showMore}
          disabled={renderingMore}
          className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-60 rounded-lg"
        >
          {renderingMore ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileText className="w-3.5 h-3.5" />}
          다음 페이지 더보기 ({pages.length} / {totalPages}페이지 표시 중)
        </button>
      )}
    </div>
  );
}
