import React, { useEffect, useState } from 'react';
import { Loader2, TriangleAlert } from 'lucide-react';

/** Word(.docx) 미리보기 최대 파일 크기 (20MB) */
export const DOCX_PREVIEW_MAX_BYTES = 20 * 1024 * 1024;

/** Word(.docx) 미리보기로 열 수 있는 파일인지 확인합니다. 구형 .doc은 제외합니다. */
export function isDocxPreviewable(mimeType: string, name: string): boolean {
  const lowerName = (name || '').toLowerCase();
  const lowerMime = (mimeType || '').toLowerCase();
  return (
    lowerName.endsWith('.docx') ||
    lowerMime.includes('wordprocessingml.document')
  );
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * mammoth가 만든 HTML을 sandbox iframe 내부 문서로 감쌉니다.
 * - sandbox="" (allow-scripts 없음) → 스크립트 실행 차단
 * - CSP default-src 'none' → 외부 요청·폰트·프레임 차단, data/blob 이미지만 허용
 */
function buildDocxSrcDoc(bodyHtml: string, title: string): string {
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; style-src 'unsafe-inline';">
<title>${escapeHtml(title)}</title>
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #ffffff; color: #1e293b; }
  body {
    padding: 26px 30px 44px;
    font-family: "Noto Sans KR", "Malgun Gothic", "Apple SD Gothic Neo", Arial, sans-serif;
    font-size: 14px;
    line-height: 1.75;
    word-break: break-word;
  }
  p { margin: 0 0 0.75em; }
  h1, h2, h3, h4, h5, h6 { color: #0f172a; line-height: 1.35; margin: 1.2em 0 0.55em; }
  h1 { font-size: 1.55em; border-bottom: 1px solid #e2e8f0; padding-bottom: 0.3em; }
  h2 { font-size: 1.3em; }
  h3 { font-size: 1.12em; }
  a { color: #2563eb; text-decoration: underline; }
  ul, ol { margin: 0 0 0.9em; padding-left: 1.6em; }
  li { margin: 0.2em 0; }
  table { border-collapse: collapse; width: 100%; margin: 0.9em 0 1.2em; font-size: 13px; }
  th, td { border: 1px solid #cbd5e1; padding: 7px 9px; vertical-align: top; text-align: left; }
  th { background: #f1f5f9; font-weight: 600; }
  img { max-width: 100%; height: auto; display: block; margin: 0.7em auto; }
  blockquote { margin: 0.8em 0; padding: 0.4em 0.9em; border-left: 3px solid #cbd5e1; color: #475569; }
  code, pre { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; background: #f8fafc; }
  pre { padding: 10px; overflow-x: auto; border-radius: 6px; }
  hr { border: 0; border-top: 1px solid #e2e8f0; margin: 1.2em 0; }
</style>
</head>
<body>${bodyHtml}</body>
</html>`;
}

interface MammothModule {
  convertToHtml: (input: { arrayBuffer: ArrayBuffer }) => Promise<{ value: string }>;
}

interface DocxPreviewProps {
  blob: Blob;
  fileName: string;
  /** FullscreenViewer 안에서 높이를 화면에 맞춥니다. */
  fullscreen?: boolean;
}

/**
 * Word(.docx) 미리보기.
 * mammoth는 동적 import로 필요할 때만 불러오고, 변환된 HTML은 sandbox iframe에 격리해 렌더링합니다.
 */
export function DocxPreview({ blob, fileName, fullscreen = false }: DocxPreviewProps) {
  const [srcDoc, setSrcDoc] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setSrcDoc(null);
    setError(null);

    (async () => {
      try {
        const mammothModule = (await import('mammoth')) as unknown as
          | (MammothModule & { default?: MammothModule })
          | MammothModule;
        const mammoth = 'default' in mammothModule && mammothModule.default
          ? mammothModule.default
          : (mammothModule as MammothModule);
        const arrayBuffer = await blob.arrayBuffer();
        if (!active) return;
        const result = await mammoth.convertToHtml({ arrayBuffer });
        if (!active) return;
        if (!result.value || !result.value.trim()) {
          setSrcDoc(buildDocxSrcDoc('<p style="color:#64748b">문서에 표시할 텍스트가 없습니다.</p>', fileName));
          return;
        }
        setSrcDoc(buildDocxSrcDoc(result.value, fileName));
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Word 문서를 읽을 수 없습니다.');
      }
    })();

    return () => {
      active = false;
    };
  }, [blob, fileName]);

  if (error) {
    return (
      <div className="p-6 rounded-lg border border-slate-200 bg-slate-50 text-center">
        <TriangleAlert className="w-7 h-7 text-amber-500 mx-auto mb-2" />
        <p className="text-xs font-medium text-slate-700">Word 문서를 미리보기로 열지 못했습니다.</p>
        <p className="text-[11px] text-slate-500 mt-1 break-all">{error}</p>
        <p className="text-[11px] text-slate-400 mt-1">다운로드해서 확인해 주세요.</p>
      </div>
    );
  }

  if (srcDoc === null) {
    return (
      <div className="h-64 rounded-lg border border-slate-200 bg-slate-50 flex flex-col items-center justify-center gap-2 text-xs text-slate-500">
        <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
        <span>Word 문서 불러오는 중...</span>
        <span className="text-[11px] text-slate-400">파일 내용은 이 기기 안에서만 변환됩니다.</span>
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-slate-200 bg-white overflow-hidden" data-docx-preview="">
      <iframe
        title={`${fileName} 미리보기`}
        sandbox=""
        srcDoc={srcDoc}
        referrerPolicy="no-referrer"
        className={`block w-full bg-white ${fullscreen ? 'h-[calc(100vh-136px)]' : 'h-[65vh] min-h-[320px]'}`}
      />
    </div>
  );
}
