import React, { useRef, useState } from 'react';
import { RotateCw, X } from 'lucide-react';

interface Props {
  name: string;
  imageUrl?: string | null;
  children?: React.ReactNode;
  onClose: () => void;
  onPrev?: () => void;
  onNext?: () => void;
}

export function FullscreenViewer({ name, imageUrl, children, onClose, onPrev, onNext }: Props) {
  const [showUi, setShowUi] = useState(true);
  const [scale, setScale] = useState(1);
  const [tx, setTx] = useState(0);
  const [ty, setTy] = useState(0);
  const [rot, setRot] = useState(0);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const start = useRef<{ dist: number; scale: number; x: number; y: number; tx: number; ty: number; t: number } | null>(null);
  const lastTap = useRef(0);
  // 문서(HWP·PDF 등) 전체화면: 마우스로 끌어 스크롤할 내용 상자
  const contentRef = useRef<HTMLDivElement | null>(null);
  const panRef = useRef<{ x: number; y: number; sl: number; st: number; moved: boolean; pointerId: number } | null>(null);

  const dist = () => {
    const p = [...pointers.current.values()];
    return p.length === 2 ? Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) : 0;
  };

  return (
    <div
      data-fullscreen-viewer=""
      data-overscroll-lock=""
      className={`fixed inset-0 z-[70] bg-black overflow-hidden overscroll-none select-none ${imageUrl ? 'touch-none' : 'touch-pan-x touch-pan-y'}`}
      onPointerDown={(e) => {
        pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        start.current = { dist: dist(), scale, x: e.clientX, y: e.clientY, tx, ty, t: Date.now() };
        if (!imageUrl && e.pointerType === 'mouse' && scale <= 1 && contentRef.current) {
          panRef.current = {
            x: e.clientX,
            y: e.clientY,
            sl: contentRef.current.scrollLeft,
            st: contentRef.current.scrollTop,
            moved: false,
            pointerId: e.pointerId,
          };
        }
      }}
      onPointerMove={(e) => {
        if (!pointers.current.has(e.pointerId) || !start.current) return;
        pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pointers.current.size === 2 && start.current.dist > 0) {
          setScale(Math.min(5, Math.max(1, start.current.scale * (dist() / start.current.dist))));
        } else if (pointers.current.size === 1) {
          const pan = panRef.current;
          if (!imageUrl && pan && pan.pointerId === e.pointerId && scale <= 1 && contentRef.current) {
            const dx = e.clientX - pan.x;
            const dy = e.clientY - pan.y;
            if (!pan.moved && Math.hypot(dx, dy) > 3) pan.moved = true;
            contentRef.current.scrollTop = pan.st - dy;
            contentRef.current.scrollLeft = pan.sl - dx;
          } else if (scale > 1) {
            setTx(start.current.tx + e.clientX - start.current.x);
            setTy(start.current.ty + e.clientY - start.current.y);
          }
        }
      }}
      onPointerUp={(e) => {
        const s = start.current;
        pointers.current.delete(e.pointerId);
        const pan = panRef.current && panRef.current.pointerId === e.pointerId ? panRef.current : null;
        if (pan) panRef.current = null;
        if (!s) return;
        // 마우스로 문서 내용을 끌어 스크롤한 경우에는 파일 넘김·UI 토글을 하지 않습니다.
        if (!imageUrl && pan?.moved) {
          if (pointers.current.size === 0) start.current = null;
          return;
        }
        const dx = e.clientX - s.x;
        const dy = e.clientY - s.y;
        const moved = Math.hypot(dx, dy);
        if (scale <= 1 && Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.5) {
          if (dx < 0) onNext?.(); else onPrev?.();
          setScale(1); setTx(0); setTy(0); setRot(0);
          return;
        }
        if (moved < 10 && Date.now() - s.t < 300) {
          const now = Date.now();
          if (now - lastTap.current < 300) {
            setScale(scale > 1 ? 1 : 2.5);
            setTx(0); setTy(0);
            lastTap.current = 0;
          } else {
            lastTap.current = now;
            setTimeout(() => { if (lastTap.current === now) setShowUi((v) => !v); }, 300);
          }
        }
        if (pointers.current.size === 0) start.current = null;
      }}
      onPointerCancel={(e) => {
        pointers.current.delete(e.pointerId);
        if (panRef.current?.pointerId === e.pointerId) panRef.current = null;
      }}
    >
      <div
        className="w-full h-full flex items-center justify-center"
        style={{ transform: `translate(${tx}px,${ty}px) scale(${scale}) rotate(${rot}deg)` }}
      >
        {imageUrl ? (
          <img src={imageUrl} alt={name} draggable={false} className="max-w-full max-h-full object-contain" />
        ) : (
          <div
            ref={contentRef}
            className={`w-full h-full bg-white overflow-auto overscroll-none ${imageUrl ? '' : 'cursor-grab active:cursor-grabbing'}`}
          >
            {children}
          </div>
        )}
      </div>
      {showUi && (
        <div className="absolute top-0 left-0 right-0 flex items-center gap-2 px-4 py-3 bg-black/60 text-white">
          <span className="flex-1 truncate text-sm font-semibold">{name}</span>
          <button type="button" aria-label="회전" className="p-2" onClick={(e) => { e.stopPropagation(); setRot((r) => r + 90); }} onPointerDown={(e) => e.stopPropagation()}>
            <RotateCw className="w-5 h-5" />
          </button>
          <button type="button" aria-label="닫기" className="p-2" onClick={(e) => { e.stopPropagation(); onClose(); }} onPointerDown={(e) => e.stopPropagation()}>
            <X className="w-6 h-6" />
          </button>
        </div>
      )}
    </div>
  );
}
