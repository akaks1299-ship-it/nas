import React, { useEffect, useState } from 'react';
import { FileText, Loader2, TriangleAlert } from 'lucide-react';

interface JSZipEntry {
  name: string;
  dir: boolean;
  async(type: 'string'): Promise<string>;
  async(type: 'uint8array'): Promise<Uint8Array>;
}

interface JSZipArchive {
  files: Record<string, JSZipEntry>;
  file(path: string): JSZipEntry | null;
}

interface JSZipConstructor {
  loadAsync(data: ArrayBuffer): Promise<JSZipArchive>;
}

/** PowerPoint(.pptx) 미리보기 최대 파일 크기 (25MB) */
export const PPTX_PREVIEW_MAX_BYTES = 25 * 1024 * 1024;

/** PowerPoint(.pptx) 미리보기로 열 수 있는 파일인지 확인합니다. 구형 .ppt은 제외합니다. */
export function isPptxPreviewable(mimeType: string, name: string): boolean {
  const lowerName = (name || '').toLowerCase();
  const lowerMime = (mimeType || '').toLowerCase();
  return (
    lowerName.endsWith('.pptx') ||
    lowerMime.includes('presentationml.presentation')
  );
}

interface PptxSlide {
  number: number;
  paragraphs: string[];
  tables: string[][][];
  images: string[];
}

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
};

function parseXml(text: string): Document {
  return new DOMParser().parseFromString(text, 'application/xml');
}

function elementsByLocalName(root: Document | Element, localName: string): Element[] {
  return Array.from(root.getElementsByTagName('*')).filter(
    (el) => el.localName === localName
  );
}

function getRelationshipAttr(el: Element, localName: string): string {
  for (const attr of Array.from(el.attributes)) {
    if (attr.name === `r:${localName}`) return attr.value;
    if (
      attr.localName === localName &&
      (attr.namespaceURI || '').includes('/relationships')
    ) {
      return attr.value;
    }
  }
  return '';
}

function resolveZipPath(baseDir: string, target: string): string {
  const parts = baseDir.split('/').filter(Boolean);
  for (const seg of target.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return parts.join('/');
}

function parseRelationships(xml: string, baseDir: string): Map<string, string> {
  const result = new Map<string, string>();
  const doc = parseXml(xml);
  for (const rel of elementsByLocalName(doc, 'Relationship')) {
    if ((rel.getAttribute('TargetMode') || '').toLowerCase() === 'external') continue;
    const id = rel.getAttribute('Id') || '';
    const target = rel.getAttribute('Target') || '';
    if (!id || !target) continue;
    result.set(id, target.startsWith('/') ? target.slice(1) : resolveZipPath(baseDir, target));
  }
  return result;
}

async function getSlidePaths(zip: JSZipArchive): Promise<string[]> {
  // 1) presentation.xml의 슬라이드 순서(r:id → rels)를 우선 사용합니다.
  try {
    const presFile = zip.file('ppt/presentation.xml');
    const presRelsFile = zip.file('ppt/_rels/presentation.xml.rels');
    if (presFile && presRelsFile) {
      const [presXml, relsXml] = await Promise.all([
        presFile.async('string'),
        presRelsFile.async('string'),
      ]);
      const rels = parseRelationships(relsXml, 'ppt');
      const presDoc = parseXml(presXml);
      const ordered: string[] = [];
      const seen = new Set<string>();
      for (const sldId of elementsByLocalName(presDoc, 'sldId')) {
        const rid = getRelationshipAttr(sldId, 'id');
        const path = rels.get(rid);
        if (path && zip.file(path) && !seen.has(path)) {
          seen.add(path);
          ordered.push(path);
        }
      }
      if (ordered.length > 0) return ordered;
    }
  } catch {
    // presentation.xml을 못 읽으면 파일명 숫자순으로 폴백합니다.
  }

  // 2) 폴백: ppt/slides/slide*.xml 숫자 정렬
  return Object.keys(zip.files)
    .filter((path) => /^ppt\/slides\/slide\d+\.xml$/.test(path))
    .sort((a, b) => {
      const na = Number(a.match(/slide(\d+)\.xml$/)?.[1] || 0);
      const nb = Number(b.match(/slide(\d+)\.xml$/)?.[1] || 0);
      return na - nb;
    });
}

interface PptxPreviewProps {
  blob: Blob;
  fileName: string;
  /** FullscreenViewer 안에서 높이를 화면에 맞춥니다. */
  fullscreen?: boolean;
}

/**
 * PowerPoint(.pptx) 미리보기.
 * JSZip으로 슬라이드 XML·관계(rels)·이미지를 읽어 슬라이드 번호별 카드로 보여줍니다.
 * 도형·애니메이션·정밀한 레이아웃은 원본과 다를 수 있는 "내용 중심" 미리보기입니다.
 */
export function PptxPreview({ blob, fileName, fullscreen = false }: PptxPreviewProps) {
  const [slides, setSlides] = useState<PptxSlide[] | null>(null);
  const [totalSlides, setTotalSlides] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const createdUrls: string[] = [];
    setSlides(null);
    setTotalSlides(0);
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
        const slidePaths = await getSlidePaths(zip);
        if (!active) return;
        if (slidePaths.length === 0) {
          setError('슬라이드를 찾을 수 없습니다.');
          return;
        }

        const mediaUrlCache = new Map<string, string | null>();
        const getMediaUrl = async (mediaPath: string): Promise<string | null> => {
          if (mediaUrlCache.has(mediaPath)) return mediaUrlCache.get(mediaPath) ?? null;
          const file = zip.file(mediaPath);
          if (!file) {
            mediaUrlCache.set(mediaPath, null);
            return null;
          }
          const ext = (mediaPath.split('.').pop() || '').toLowerCase();
          const mime = IMAGE_MIME_BY_EXT[ext];
          if (!mime) {
            mediaUrlCache.set(mediaPath, null);
            return null;
          }
          try {
            const bytes = await file.async('uint8array');
            const buffer = bytes.buffer.slice(
              bytes.byteOffset,
              bytes.byteOffset + bytes.byteLength
            ) as ArrayBuffer;
            const url = URL.createObjectURL(new Blob([buffer], { type: mime }));
            createdUrls.push(url);
            mediaUrlCache.set(mediaPath, url);
            return url;
          } catch {
            mediaUrlCache.set(mediaPath, null);
            return null;
          }
        };

        const parsedSlides: PptxSlide[] = [];
        const MAX_SLIDES = 150;
        const pathsToParse = slidePaths.slice(0, MAX_SLIDES);

        for (let i = 0; i < pathsToParse.length; i++) {
          const slidePath = pathsToParse[i];
          const slideFile = zip.file(slidePath);
          if (!slideFile) continue;
          const slideXml = await slideFile.async('string');
          if (!active) return;
          const slideDoc = parseXml(slideXml);

          const relsPath = slidePath.replace(/([^/]+)$/, '_rels/$1.rels');
          const relsFile = zip.file(relsPath);
          const slideDir = slidePath.slice(0, slidePath.lastIndexOf('/'));
          const rels = relsFile
            ? parseRelationships(await relsFile.async('string'), slideDir)
            : new Map<string, string>();

          // 텍스트 상자(도형) 문단
          const paragraphs: string[] = [];
          for (const sp of elementsByLocalName(slideDoc, 'sp')) {
            for (const p of elementsByLocalName(sp, 'p')) {
              const text = elementsByLocalName(p, 't')
                .map((t) => t.textContent || '')
                .join('');
              if (text.trim()) paragraphs.push(text.trim());
            }
          }

          // 표
          const tables: string[][][] = [];
          for (const tbl of elementsByLocalName(slideDoc, 'tbl')) {
            const rows: string[][] = [];
            for (const tr of elementsByLocalName(tbl, 'tr')) {
              const cells: string[] = [];
              for (const tc of elementsByLocalName(tr, 'tc')) {
                const cellText = elementsByLocalName(tc, 'p')
                  .map((p) =>
                    elementsByLocalName(p, 't')
                      .map((t) => t.textContent || '')
                      .join('')
                  )
                  .join('\n');
                cells.push(cellText.trim());
              }
              if (cells.length > 0) rows.push(cells);
            }
            if (rows.length > 0) tables.push(rows);
          }

          // 이미지 (a:blip r:embed → slide rels → ppt/media/*)
          const images: string[] = [];
          for (const blip of elementsByLocalName(slideDoc, 'blip')) {
            const rid = getRelationshipAttr(blip, 'embed') || getRelationshipAttr(blip, 'link');
            if (!rid) continue;
            const mediaPath = rels.get(rid);
            if (!mediaPath) continue;
            const url = await getMediaUrl(mediaPath);
            if (url && !images.includes(url)) images.push(url);
          }

          parsedSlides.push({
            number: i + 1,
            paragraphs,
            tables,
            images,
          });
        }

        if (!active) return;
        setTotalSlides(slidePaths.length);
        setSlides(parsedSlides);
      } catch (err) {
        if (!active) return;
        setError(
          err instanceof Error
            ? err.message
            : 'PowerPoint 파일을 읽을 수 없습니다.'
        );
      }
    })();

    return () => {
      active = false;
      for (const url of createdUrls) URL.revokeObjectURL(url);
    };
  }, [blob]);

  if (error) {
    return (
      <div className="p-6 rounded-lg border border-slate-200 bg-slate-50 text-center">
        <TriangleAlert className="w-7 h-7 text-amber-500 mx-auto mb-2" />
        <p className="text-xs font-medium text-slate-700">PowerPoint 미리보기를 열지 못했습니다.</p>
        <p className="text-[11px] text-slate-500 mt-1 break-all">{error}</p>
        <p className="text-[11px] text-slate-400 mt-1">다운로드해서 확인해 주세요.</p>
      </div>
    );
  }

  if (!slides) {
    return (
      <div className="h-64 rounded-lg border border-slate-200 bg-slate-50 flex flex-col items-center justify-center gap-2 text-xs text-slate-500 px-4 text-center">
        <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
        <span>PowerPoint 불러오는 중...</span>
        <span className="text-[11px] text-slate-400">
          슬라이드의 텍스트·표·이미지를 카드로 정리해 보여줍니다.
        </span>
      </div>
    );
  }

  return (
    <div className="space-y-2" data-pptx-preview="" data-pptx-slides={totalSlides}>
      <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-slate-500 px-0.5">
        <span>
          슬라이드 <strong className="text-slate-700">{totalSlides}</strong>장
          {totalSlides > slides.length && ` · 처음 ${slides.length}장 표시`}
        </span>
        <span className="text-slate-400">텍스트·표·이미지 중심 미리보기 · 원본 서식과 다를 수 있음</span>
      </div>

      <div
        className={`overflow-y-auto rounded-lg bg-slate-100 p-2 space-y-3 ${
          fullscreen ? 'max-h-[calc(100vh-170px)]' : 'max-h-[65vh]'
        }`}
      >
        {slides.map((slide) => {
          const isEmpty =
            slide.paragraphs.length === 0 &&
            slide.tables.length === 0 &&
            slide.images.length === 0;
          return (
            <article
              key={slide.number}
              className="rounded-lg border border-slate-200 bg-white shadow-sm overflow-hidden"
            >
              <header className="flex items-center justify-between gap-2 border-b border-slate-100 bg-slate-50 px-3 py-2">
                <h4 className="text-xs font-semibold text-slate-800">
                  슬라이드 {slide.number}
                </h4>
                <span className="text-[11px] font-mono tabular-nums text-slate-400">
                  {slide.number} / {totalSlides}
                </span>
              </header>
              <div className="p-3 sm:p-4 space-y-3">
                {slide.images.length > 0 && (
                  <div className="grid grid-cols-1 gap-2">
                    {slide.images.map((url, idx) => (
                      <img
                        key={`${url}-${idx}`}
                        src={url}
                        alt={`슬라이드 ${slide.number} 이미지 ${idx + 1}`}
                        className="max-h-[42vh] w-auto max-w-full mx-auto rounded border border-slate-100 bg-slate-50 object-contain"
                      />
                    ))}
                  </div>
                )}

                {slide.paragraphs.length > 0 && (
                  <div className="space-y-1">
                    {slide.paragraphs.map((text, idx) => (
                      <p
                        key={idx}
                        className="text-sm leading-relaxed text-slate-800 whitespace-pre-wrap break-words"
                      >
                        {text}
                      </p>
                    ))}
                  </div>
                )}

                {slide.tables.map((table, tableIdx) => (
                  <div key={tableIdx} className="overflow-x-auto rounded border border-slate-200">
                    <table className="min-w-full border-collapse text-xs">
                      <tbody>
                        {table.map((row, rowIdx) => (
                          <tr key={rowIdx}>
                            {row.map((cell, colIdx) => {
                              const CellTag = rowIdx === 0 ? 'th' : 'td';
                              return (
                                <CellTag
                                  key={colIdx}
                                  className={`border-b border-r border-slate-200 px-2 py-1.5 align-top text-left whitespace-pre-wrap break-words ${
                                    rowIdx === 0
                                      ? 'bg-slate-100 font-semibold text-slate-800'
                                      : 'text-slate-700'
                                  }`}
                                >
                                  {cell}
                                </CellTag>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))}

                {isEmpty && (
                  <div className="flex items-center gap-1.5 text-xs text-slate-400">
                    <FileText className="w-4 h-4" />
                    표시할 텍스트·표·이미지가 없는 슬라이드입니다.
                  </div>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
