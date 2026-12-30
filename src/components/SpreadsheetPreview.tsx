import React, { useEffect, useMemo, useState } from 'react';
import { Loader2, TriangleAlert } from 'lucide-react';
import { sniffSpreadsheetKind, parseHtmlTables, decodeTextBuffer, extractSheetRows } from '../lib/spreadsheetParse';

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

const MAX_ROWS = 500;
const MAX_COLS = 50;

interface SheetData {
  name: string;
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
        // 양식 파일마다 깨지는 지점이 달라 읽기 옵션을 바꿔가며 재시도합니다.
        const readVariants: Array<Record<string, unknown>> = [
          { type: 'array', ...(isCsv ? { codepage: 949 } : {}) },
          { type: 'array', codepage: 949, cellDates: true },
          { type: 'array', codepage: 949, cellFormula: false, cellHTML: false, cellStyles: false },
          { type: 'array', dense: true, codepage: 949 },
        ];
        let workbook: any = null; let lastErr: unknown = null;
        for (const opts of readVariants) {
          try { const wb:any = XLSX.read(buffer, opts as never); if (wb && Array.isArray(wb.SheetNames)) { workbook = wb; break; } }
          catch (err) { lastErr = err; }
        }
        if (!workbook) throw lastErr instanceof Error ? lastErr : new Error('워크북을 읽지 못했습니다.');
        const parsed: SheetData[] = (workbook.SheetNames as string[]).map((sheetName) => {
          const sheet = (workbook.Sheets ?? {})[sheetName] ?? {};
          // 일부 양식 파일은 시트 범위(!ref)가 실제 데이터보다 작게(A1 등) 적혀 있어
          // 그대로 읽으면 빈 시트로 보입니다. 실제 셀 주소 기준으로 범위를 다시 잡습니다.
          const cellAddrs = Object.keys(sheet).filter((k) => !k.startsWith('!'));
          let range: string | undefined;
          if (cellAddrs.length > 0) {
            let minR = Infinity, minC = Infinity, maxR = 0, maxC = 0;
            for (const addr of cellAddrs) {
              const { r, c } = XLSX.utils.decode_cell(addr);
              minR = Math.min(minR, r); minC = Math.min(minC, c);
              maxR = Math.max(maxR, r); maxC = Math.max(maxC, c);
            }
            range = XLSX.utils.encode_range({ s: { r: minR, c: minC }, e: { r: maxR, c: maxC } });
          }
          let allRows: unknown[][] = [];
          try {
            // raw: false → 숫자·날짜를 엑셀 표시 형식(formatted text) 그대로 가져옵니다.
            allRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
              header: 1, raw: false, defval: '', ...(range ? { range } : {}),
            }) ?? [];
            const hasText = allRows.some((row) => (row ?? []).some((cell) => String(cell ?? '').trim() !== ''));
            if (!hasText && cellAddrs.length > 0) {
              allRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
                header: 1, raw: true, defval: '', ...(range ? { range } : {}),
              }) ?? [];
            }
          } catch {
            // 병합/범위 정보가 깨진 양식은 sheet_to_json이 null 객체 오류로 죽습니다. 셀을 직접 읽습니다.
            allRows = extractSheetRows(sheet);
          }
          if (!allRows.some((row) => (row ?? []).some((cell) => String(cell ?? '').trim() !== ''))) {
            const manual = extractSheetRows(sheet);
            if (manual.length) allRows = manual;
          }
          const totalRows = allRows.length;
          const totalCols = allRows.reduce((max, row) => Math.max(max, (row ?? []).length), 0);
          const rows = allRows
            .slice(0, MAX_ROWS)
            .map((row) => (row ?? []).slice(0, MAX_COLS).map((cell) => String(cell ?? '')));
          return { name: sheetName, rows, totalRows, totalCols };
        });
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
              {s.name}
            </button>
          ))}
        </div>
      )}
      <div className="max-h-[65vh] overflow-auto">
        {sheet.rows.length === 0 ? (
          <p className="p-6 text-center text-xs text-slate-500">빈 시트입니다.</p>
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
