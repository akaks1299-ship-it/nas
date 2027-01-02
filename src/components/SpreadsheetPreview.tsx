import React, { useEffect, useMemo, useState } from 'react';
import { Loader2, TriangleAlert } from 'lucide-react';
import { sniffSpreadsheetKind, parseHtmlTables, decodeTextBuffer, extractSheetRowsAny, parseSharedStrings, parseWorksheetXml, parseDrawingTexts, extractBinaryStrings, parseWorksheetStyled, parseStylesXml, parseThemeColors, parseSharedRichStrings, type StyledSheet, type CellStyleInfo } from '../lib/spreadsheetParse';

/** 엑셀/CSV 미리보기로 열 수 있는 확장자인지 확인합니다. */
export function isSpreadsheetPreviewable(mimeType: string, name: string): boolean {
  const lowerName = (name || '').toLowerCase();
  const lowerMime = (mimeType || '').toLowerCase();
  return (
    /\.(xlsx|xls|csv)$/.test(lowerName) ||
    lowerMime.includes('spreadsheetml') ||
    lowerMime === 'application/vnd.ms-excel' ||
    lowerMime === 'text/csv'
  );
}

function borderCss(side: { style: string; color?: string }): string {
  const width = side.style.startsWith('medium') ? 2 : side.style === 'thick' ? 3 : 1;
  const kind = side.style === 'double' ? 'double' : side.style.includes('dash') ? 'dashed' : side.style.includes('dot') ? 'dotted' : 'solid';
  return `${width}px ${kind} ${side.color ?? '#334155'}`;
}
const FONT_FALLBACK: Record<string,string> = {
  '맑은 고딕': "'Malgun Gothic','Apple SD Gothic Neo',sans-serif",
  '굴림': "Gulim,'Apple SD Gothic Neo',sans-serif",
  '돋움': "Dotum,'Apple SD Gothic Neo',sans-serif",
  '바탕': "Batang,serif", '궁서': "Gungsuh,serif",
  'Calibri': "Calibri,'Malgun Gothic',sans-serif",
  'Arial': "Arial,'Malgun Gothic',sans-serif",
};
function fontFamilyCss(name?: string): string | undefined {
  if (!name) return undefined;
  return FONT_FALLBACK[name] ?? `'${name.replace(/'/g,'')}','Malgun Gothic','Apple SD Gothic Neo',sans-serif`;
}
function fillCss(st?: CellStyleInfo): string | undefined {
  if (!st?.fillColor) return undefined;
  if (st.fillPattern === 'gradient' && st.fillBgColor) return `linear-gradient(135deg, ${st.fillColor}, ${st.fillBgColor})`;
  if (st.fillPattern && st.fillPattern !== 'solid' && st.fillBgColor)
    return `repeating-linear-gradient(45deg, ${st.fillBgColor} 0 2px, ${st.fillColor} 2px 5px)`;
  return st.fillColor;
}
function alignCss(h?: string): React.CSSProperties['textAlign'] {
  if (h === 'center' || h === 'centerContinuous') return 'center';
  if (h === 'right') return 'right';
  if (h === 'justify' || h === 'distributed') return 'justify';
  return undefined;
}

const MAX_ROWS = 500;
const MAX_COLS = 50;

interface SheetData {
  name: string;
  hidden?: boolean;
  styled?: StyledSheet;
  rows: string[][];
  totalRows: number;
  totalCols: number;
}

interface SpreadsheetPreviewProps {
  blob: Blob;
  fileName: string;
}

/**
 * 엑셀(.xlsx/.xls)·CSV 미리보기.
 * SheetJS(xlsx)는 동적 import로 지연 로딩해 초기 번들에서 분리합니다.
 */
export function SpreadsheetPreview({ blob, fileName }: SpreadsheetPreviewProps) {
  const [sheets, setSheets] = useState<SheetData[] | null>(null);
  const [activeSheet, setActiveSheet] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setSheets(null);
    setActiveSheet(0);
    setError(null);

    (async () => {
      try {
        const XLSX = await import('xlsx');
        const buffer = await blob.arrayBuffer();
        const isCsv = fileName.toLowerCase().endsWith('.csv');
        // 한글 CSV는 EUC-KR(CP949)로 저장된 경우가 많아 코드페이지를 지정합니다.
        const kind = sniffSpreadsheetKind(buffer);
        // HTML/XML 위장 .xls 양식은 SheetJS가 실패할 수 있어 표를 직접 읽습니다.
        if (kind === 'html' || kind === 'xml') {
          const tables = parseHtmlTables(decodeTextBuffer(buffer));
          if (tables.length) {
            if (!active) return;
            setSheets(tables.map((rows,i)=>({name:`시트${i+1}`,rows:rows.slice(0,MAX_ROWS).map(r=>r.slice(0,MAX_COLS)),totalRows:rows.length,totalCols:rows.reduce((m,r)=>Math.max(m,r.length),0)})));
            return;
          }
        }
        // 양식 파일마다 깨지는 지점이 달라 읽기 옵션을 모두 시도해 내용이 가장 많은 결과를 씁니다.
        // (첫 성공 결과가 빈 시트인 경우가 있어, 성공만으로 멈추지 않습니다.)
        const readVariants: Array<Record<string, unknown>> = [
          { type: 'array', ...(isCsv ? { codepage: 949 } : {}) },
          { type: 'array', codepage: 949, cellDates: true, cellStyles: true },
          { type: 'array', codepage: 949, cellFormula: false, cellHTML: false, cellStyles: false },
          { type: 'array', dense: true, codepage: 949 },
          { type: 'array', sheetStubs: true, codepage: 949 },
        ];
        const rowsHaveText = (rows: unknown[][]) =>
          rows.some((row) => (row ?? []).some((cell) => String(cell ?? '').trim() !== ''));
        const countText = (rows: unknown[][]) =>
          rows.reduce((n, row) => n + (row ?? []).filter((cell) => String(cell ?? '').trim() !== '').length, 0);
        const sheetRows = (wb: any, sheetName: string): unknown[][] => {
          const sheet = (wb.Sheets ?? {})[sheetName] ?? {};
          let allRows: unknown[][] = [];
          if (!Array.isArray(sheet)) {
            const cellAddrs = Object.keys(sheet).filter((k) => !k.startsWith('!'));
            let range: string | undefined;
            if (cellAddrs.length > 0) {
              let minR = Infinity, minC = Infinity, maxR = 0, maxC = 0;
              for (const addr of cellAddrs) {
                try {
                  const { r, c } = XLSX.utils.decode_cell(addr.replace(/\$/g, ''));
                  minR = Math.min(minR, r); minC = Math.min(minC, c);
                  maxR = Math.max(maxR, r); maxC = Math.max(maxC, c);
                } catch { /* 주소가 아닌 키는 무시 */ }
              }
              if (isFinite(minR)) range = XLSX.utils.encode_range({ s: { r: minR, c: minC }, e: { r: maxR, c: maxC } });
            }
            try {
              allRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
                header: 1, raw: false, defval: '', ...(range ? { range } : {}),
              }) ?? [];
              if (!rowsHaveText(allRows) && cellAddrs.length > 0) {
                allRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
                  header: 1, raw: true, defval: '', ...(range ? { range } : {}),
                }) ?? [];
              }
            } catch { allRows = []; }
          }
          if (!rowsHaveText(allRows)) {
            const manual = extractSheetRowsAny(sheet);
            if (countText(manual) > countText(allRows)) allRows = manual;
          }
          return allRows;
        };
        let best: { parsed: SheetData[]; score: number; wb: any } | null = null;
        let lastErr: unknown = null;
        for (const opts of readVariants) {
          try {
            const wb: any = XLSX.read(buffer, opts as never);
            if (!wb || !Array.isArray(wb.SheetNames)) continue;
            const hiddenByName = new Map<string, boolean>(
              ((wb.Workbook?.Sheets ?? []) as Array<{ name?: string; Hidden?: number }>)
                .map((sh) => [String(sh.name ?? ''), (sh.Hidden ?? 0) > 0])
            );
            const parsed: SheetData[] = (wb.SheetNames as string[]).map((sheetName) => {
              const allRows = sheetRows(wb, sheetName);
              return {
                name: sheetName,
                hidden: hiddenByName.get(sheetName) ?? false,
                totalRows: allRows.length,
                totalCols: allRows.reduce((max, row) => Math.max(max, (row ?? []).length), 0),
                rows: allRows.slice(0, MAX_ROWS).map((row) => (row ?? []).slice(0, MAX_COLS).map((cell) => String(cell ?? ''))),
              };
            });
            const score = parsed.reduce((n, sh) => n + countText(sh.rows), 0);
            if (!best || score > best.score) best = { parsed, score, wb };
            if (score > 0 && opts === readVariants[0]) break; // 기본 읽기가 정상이면 더 시도하지 않음
          } catch (err) { lastErr = err; }
        }
        let parsed: SheetData[] = best?.parsed ?? [];
        // 그래도 비어 있으면 파일 내부를 직접 읽습니다.
        if (!parsed.some((sh) => rowsHaveText(sh.rows))) {
          if (kind === 'zip') {
            try {
              const JSZip = (await import('jszip')).default;
              const zip = await JSZip.loadAsync(buffer);
              const sharedFile = zip.file('xl/sharedStrings.xml');
              const shared = sharedFile ? parseSharedStrings(await sharedFile.async('string')) : [];
              const wbXml = await zip.file('xl/workbook.xml')?.async('string');
              const relsXml = await zip.file('xl/_rels/workbook.xml.rels')?.async('string');
              const relTarget = new Map<string, string>();
              for (const m of (relsXml ?? '').matchAll(/<Relationship[^>]*Id="([^"]+)"[^>]*Target="([^"]+)"/g)) relTarget.set(m[1], m[2]);
              const direct: SheetData[] = [];
              for (const m of (wbXml ?? '').matchAll(/<(?:[A-Za-z0-9]+:)?sheet[^>]*name="([^"]*)"[^>]*?(?:state="([^"]*)")?[^>]*r:id="([^"]+)"/g)) {
                const target = (relTarget.get(m[3]) ?? '').replace(/^\//, '').replace(/^xl\//, '');
                const file = zip.file('xl/' + target) ?? zip.file(target);
                if (!file) continue;
                const rows = parseWorksheetXml(await file.async('string'), shared);
                direct.push({ name: m[1], hidden: !!m[2] && m[2] !== 'visible', totalRows: rows.length,
                  totalCols: rows.reduce((mx, r) => Math.max(mx, r.length), 0),
                  rows: rows.slice(0, MAX_ROWS).map((r) => r.slice(0, MAX_COLS)) });
              }
              if (!direct.some((sh) => rowsHaveText(sh.rows))) {
                // 워크시트 경로를 못 찾으면 worksheets 폴더의 모든 XML을 검사합니다.
                for (const path of Object.keys(zip.files).filter((f) => /^xl\/worksheets\/[^/]+\.xml$/.test(f))) {
                  const rows = parseWorksheetXml(await zip.file(path)!.async('string'), shared);
                  if (rowsHaveText(rows)) direct.push({ name: path.split('/').pop()!.replace('.xml', ''), totalRows: rows.length,
                    totalCols: rows.reduce((mx, r) => Math.max(mx, r.length), 0), rows: rows.slice(0, MAX_ROWS).map((r) => r.slice(0, MAX_COLS)) });
                }
              }
              // 내용이 도형/텍스트 상자에만 있는 양식 대비
              const drawingTexts: string[] = [];
              for (const path of Object.keys(zip.files).filter((f) => /^xl\/(drawings|comments)[^/]*\/[^/]+\.xml$/.test(f) || /^xl\/comments[^/]*\.xml$/.test(f))) {
                drawingTexts.push(...parseDrawingTexts(await zip.file(path)!.async('string')));
              }
              if (drawingTexts.length) direct.push({ name: '도형 글자', totalRows: drawingTexts.length, totalCols: 1, rows: drawingTexts.slice(0, MAX_ROWS).map((t) => [t]) });
              if (direct.some((sh) => rowsHaveText(sh.rows))) parsed = direct;
            } catch { /* 직접 파싱 실패 시 아래 폴백으로 */ }
          }
          if (!parsed.some((sh) => rowsHaveText(sh.rows)) && kind === 'ole') {
            const strs = extractBinaryStrings(buffer);
            if (strs.length) parsed = [{ name: '파일 내용', totalRows: strs.length, totalCols: 1, rows: strs.slice(0, MAX_ROWS).map((t) => [t]) }];
          }
        }
        // 셀 크기(열 너비/행 높이)와 병합 반영: xlsx는 워크시트 XML, 그 외는 SheetJS 메타데이터
        if (parsed.some((sh) => rowsHaveText(sh.rows))) {
          try {
            if (kind === 'zip') {
              const JSZip = (await import('jszip')).default;
              const zip = await JSZip.loadAsync(buffer);
              const sharedFile = zip.file('xl/sharedStrings.xml');
              const shared = sharedFile ? parseSharedStrings(await sharedFile.async('string')) : [];
              const wbXml = await zip.file('xl/workbook.xml')?.async('string');
              const relsXml = await zip.file('xl/_rels/workbook.xml.rels')?.async('string');
              const relTarget = new Map<string, string>();
              for (const m of (relsXml ?? '').matchAll(/<Relationship[^>]*Id="([^"]+)"[^>]*Target="([^"]+)"/g)) relTarget.set(m[1], m[2]);
              for (const m of (wbXml ?? '').matchAll(/<(?:[A-Za-z0-9]+:)?sheet[^>]*name="([^"]*)"[^>]*?(?:state="([^"]*)")?[^>]*r:id="([^"]+)"/g)) {
                const target = (relTarget.get(m[3]) ?? '').replace(/^\//, '').replace(/^xl\//, '');
                const file = zip.file('xl/' + target) ?? zip.file(target);
                const sheetData = parsed.find((sh) => sh.name === m[1]);
                if (!file || !sheetData) continue;
                const wsObj = best?.wb?.Sheets?.[m[1]];
                const stylesXml = await zip.file('xl/styles.xml')?.async('string');
                const themeXml = await zip.file('xl/theme/theme1.xml')?.async('string');
                const theme = themeXml ? parseThemeColors(themeXml) : [];
                const styles = stylesXml ? parseStylesXml(stylesXml, theme) : [];
                const sharedRich = sharedFile ? parseSharedRichStrings(await sharedFile.async('string'), theme) : undefined;
                const date1904 = /<(?:[A-Za-z0-9]+:)?workbookPr[^>]*date1904="(?:1|true)"/.test(wbXml ?? '');
                const styled = parseWorksheetStyled(await file.async('string'), shared, styles, (r, c) => {
                  const cell = wsObj?.[XLSX.utils.encode_cell({ r, c })];
                  if (!cell) return undefined;
                  try { return XLSX.utils.format_cell(cell); } catch { return String(cell.w ?? cell.v ?? ''); }
                }, MAX_ROWS, MAX_COLS, sharedRich, { date1904 });
                if (styled.cells.some((row) => row.some((cell) => cell.text.trim() !== ''))) sheetData.styled = styled;
              }
            } else if (best?.wb) {
              for (const sheetData of parsed) {
                const wsObj = best.wb.Sheets?.[sheetData.name];
                if (!wsObj || Array.isArray(wsObj)) continue;
                const cells = sheetData.rows.map((row, r) => row.map((text, c) => {
                  const st = wsObj[XLSX.utils.encode_cell({ r, c })]?.s;
                  if (!st || typeof st !== 'object') return { text };
                  const side = (b: any) => b?.style ? { style: b.style, color: b.color?.rgb ? '#' + String(b.color.rgb).slice(-6) : undefined } : undefined;
                  return { text, style: {
                    fontName: st.font?.name, fontSizePt: st.font?.sz, bold: st.font?.bold, italic: st.font?.italic,
                    underline: !!st.font?.underline, strike: st.font?.strike,
                    fontColor: st.font?.color?.rgb ? '#' + String(st.font.color.rgb).slice(-6) : undefined,
                    fillColor: st.fill?.fgColor?.rgb ? '#' + String(st.fill.fgColor.rgb).slice(-6) : undefined,
                    border: { left: side(st.border?.left), right: side(st.border?.right), top: side(st.border?.top), bottom: side(st.border?.bottom) },
                    alignH: st.alignment?.horizontal, alignV: st.alignment?.vertical, wrap: st.alignment?.wrapText,
                    indent: st.alignment?.indent, rotation: st.alignment?.textRotation,
                  } as CellStyleInfo };
                }));
                for (const merge of (wsObj['!merges'] ?? [])) {
                  const { s: ms, e: me } = merge;
                  if (!cells[ms.r]?.[ms.c]) continue;
                  (cells[ms.r][ms.c] as any).colSpan = me.c - ms.c + 1;
                  (cells[ms.r][ms.c] as any).rowSpan = me.r - ms.r + 1;
                  for (let r = ms.r; r <= me.r; r++) for (let c = ms.c; c <= me.c; c++)
                    if ((r !== ms.r || c !== ms.c) && cells[r]?.[c]) (cells[r][c] as any).covered = true;
                }
                sheetData.styled = {
                  cells,
                  colWidthsPx: (wsObj['!cols'] ?? []).map((col: any) => col?.wpx ?? (col?.width ? Math.round(col.width * 7 + 5) : null)),
                  rowHeightsPx: (wsObj['!rows'] ?? []).map((row: any) => row?.hpx ?? (row?.hpt ? Math.round(row.hpt * 4 / 3) : null)),
                  hiddenCols: (wsObj['!cols'] ?? []).map((col: any) => !!col?.hidden),
                  hiddenRows: (wsObj['!rows'] ?? []).map((row: any) => !!row?.hidden),
                  totalRows: sheetData.totalRows, totalCols: sheetData.totalCols,
                };
              }
            }
          } catch { /* 크기 반영 실패 시 기존 표로 표시 */ }
        }
        if (parsed.length === 0) throw lastErr instanceof Error ? lastErr : new Error('워크북을 읽지 못했습니다.');
        if (!active) return;
        if (parsed.length === 0) {
          setError('시트를 찾을 수 없습니다.');
          return;
        }
        setSheets(parsed);
        // 첫 시트가 비어 있으면 내용이 있는 첫 시트를 먼저 보여줍니다.
        const firstNonEmpty = parsed.findIndex((s) =>
          s.rows.some((row) => row.some((cell) => cell.trim() !== ''))
        );
        if (firstNonEmpty > 0) setActiveSheet(firstNonEmpty);
      } catch (e) {
        if (active) setError(`엑셀 파일을 읽을 수 없습니다. 다운로드해서 확인해 주세요. (${e instanceof Error ? e.message : '알 수 없는 오류'})`);
      }
    })();

    return () => {
      active = false;
    };
  }, [blob, fileName]);

  const sheet = useMemo(
    () => (sheets ? sheets[Math.min(activeSheet, sheets.length - 1)] : null),
    [sheets, activeSheet]
  );

  if (error) {
    return (
      <div className="p-4 rounded-lg border border-amber-200 bg-amber-50 flex items-start gap-2 text-xs text-amber-800">
        <TriangleAlert className="w-4 h-4 shrink-0 mt-0.5" />
        <span>{error}</span>
      </div>
    );
  }

  if (!sheets || !sheet) {
    return (
      <div className="h-64 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-center gap-2 text-xs text-slate-500">
        <Loader2 className="w-4 h-4 animate-spin" />
        엑셀 불러오는 중...
      </div>
    );
  }

  const truncated = sheet.totalRows > MAX_ROWS || sheet.totalCols > MAX_COLS;
  const colCount = sheet.rows.reduce((max, row) => Math.max(max, row.length), 0);

  return (
    <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
      {sheets.length > 1 && (
        <div className="flex gap-1 px-2 pt-2 overflow-x-auto border-b border-slate-200 bg-slate-50">
          {sheets.map((s, idx) => (
            <button
              key={s.name}
              type="button"
              onClick={() => setActiveSheet(idx)}
              className={`px-3 py-1.5 text-xs font-medium rounded-t-md whitespace-nowrap transition-colors ${
                idx === activeSheet
                  ? 'bg-white text-slate-900 border border-b-0 border-slate-200'
                  : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              {s.name}{s.hidden ? ' (숨김)' : ''}
            </button>
          ))}
        </div>
      )}
      <div className="max-h-[65vh] overflow-auto">
        {sheet.rows.length === 0 ? (
          <p className="p-6 text-center text-xs text-slate-500">빈 시트입니다.</p>
        ) : sheet.styled && sheet.styled.cells.length > 0 ? (
          (() => {
            const styled = sheet.styled;
            const cols = Math.max(colCount, styled.totalCols);
            const widths = Array.from({ length: cols }, (_, i) =>
              styled.hiddenCols[i] ? 0 : (styled.colWidthsPx[i] ?? 72));
            const totalWidth = widths.reduce((a, b) => a + b, 0);
            return (
              <table className="border-collapse text-xs" style={{ tableLayout: 'fixed', width: totalWidth }}>
                <colgroup>{widths.map((w, i) => <col key={i} style={{ width: w }} />)}</colgroup>
                <tbody>
                  {styled.cells.map((row, rowIdx) => (
                    <tr key={rowIdx} style={{ height: styled.rowHeightsPx[rowIdx] ?? undefined, display: styled.hiddenRows[rowIdx] ? 'none' : undefined }}>
                      {row.map((cell, colIdx) => cell.covered ? null : (
                        <td
                          key={colIdx}
                          colSpan={cell.colSpan}
                          rowSpan={cell.rowSpan}
                          className="border border-slate-200 px-1 py-0.5 text-slate-900 align-middle"
                          style={{
                            background: fillCss(cell.style),
                            color: cell.style?.fontColor,
                            fontFamily: fontFamilyCss(cell.style?.fontName),
                            paddingLeft: cell.style?.indent ? 4 + cell.style.indent * 10 : undefined,
                            fontWeight: cell.style?.bold ? 700 : undefined,
                            fontStyle: cell.style?.italic ? 'italic' : undefined,
                            fontSize: cell.style?.fontSizePt ? Math.round(cell.style.fontSizePt * 4 / 3) : undefined,
                            textDecoration: [cell.style?.underline ? 'underline' : '', cell.style?.strike ? 'line-through' : ''].filter(Boolean).join(' ') || undefined,
                            borderLeft: cell.style?.border?.left ? borderCss(cell.style.border.left) : undefined,
                            borderRight: cell.style?.border?.right ? borderCss(cell.style.border.right) : undefined,
                            borderTop: cell.style?.border?.top ? borderCss(cell.style.border.top) : undefined,
                            borderBottom: cell.style?.border?.bottom ? borderCss(cell.style.border.bottom) : undefined,
                            textAlign: alignCss(cell.style?.alignH),
                            verticalAlign: cell.style?.alignV === 'top' ? 'top' : cell.style?.alignV === 'bottom' ? 'bottom' : 'middle',
                            whiteSpace: cell.style?.wrap || cell.text.includes('\n') ? 'pre-wrap' : 'nowrap',
                            wordBreak: cell.style?.wrap ? 'break-word' : undefined,
                            overflow: 'visible',
                          }}
                        >
                          {cell.style?.rotation ? (
                            <span style={{ display: 'inline-block', transform: `rotate(${cell.style.rotation === 255 ? -90 : cell.style.rotation > 90 ? cell.style.rotation - 180 : -cell.style.rotation}deg)` }}>{cell.text}</span>
                          ) : cell.runs ? cell.runs.map((run, i) => (
                            <span key={i} style={{
                              fontFamily: fontFamilyCss(run.style?.fontName), color: run.style?.fontColor,
                              fontWeight: run.style?.bold ? 700 : undefined, fontStyle: run.style?.italic ? 'italic' : undefined,
                              fontSize: run.style?.fontSizePt ? Math.round(run.style.fontSizePt * 4 / 3) : undefined,
                              textDecoration: [run.style?.underline ? 'underline' : '', run.style?.strike ? 'line-through' : ''].filter(Boolean).join(' ') || undefined,
                            }}>{run.text}</span>
                          )) : cell.text}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            );
          })()
        ) : (
          <table className="min-w-full border-collapse text-xs">
            <tbody>
              {sheet.rows.map((row, rowIdx) => (
                <tr key={rowIdx} className={rowIdx === 0 ? '' : 'hover:bg-slate-50'}>
                  {Array.from({ length: colCount }, (_, colIdx) => {
                    const cell = row[colIdx] ?? '';
                    return rowIdx === 0 ? (
                      <th
                        key={colIdx}
                        className="sticky top-0 z-10 bg-slate-100 border-b border-r border-slate-200 px-2.5 py-1.5 text-left font-semibold text-slate-800 whitespace-nowrap"
                      >
                        {cell}
                      </th>
                    ) : (
                      <td
                        key={colIdx}
                        className="border-b border-r border-slate-100 px-2.5 py-1.5 text-slate-700 whitespace-nowrap"
                      >
                        {cell}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <p className="px-3 py-2 text-[11px] text-slate-400 border-t border-slate-100 tabular-nums">
        {sheet.name} · {sheet.totalRows.toLocaleString()}행 × {sheet.totalCols.toLocaleString()}열
        {truncated && ` — 처음 ${MAX_ROWS}행, ${MAX_COLS}열까지만 표시합니다. 전체는 다운로드해서 확인해 주세요.`}
      </p>
    </div>
  );
}
