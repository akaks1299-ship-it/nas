import React, { useEffect, useMemo, useState } from 'react';
import { Loader2, TriangleAlert } from 'lucide-react';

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
        const workbook = XLSX.read(buffer, {
          type: 'array',
          ...(isCsv ? { codepage: 949 } : {}),
        });
        const parsed: SheetData[] = workbook.SheetNames.map((sheetName) => {
          const sheet = workbook.Sheets[sheetName];
          // raw: false → 숫자·날짜를 엑셀 표시 형식(formatted text) 그대로 가져옵니다.
          const allRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
            header: 1,
            raw: false,
            defval: '',
          });
          const totalRows = allRows.length;
          const totalCols = allRows.reduce((max, row) => Math.max(max, row.length), 0);
          const rows = allRows
            .slice(0, MAX_ROWS)
            .map((row) => row.slice(0, MAX_COLS).map((cell) => String(cell ?? '')));
          return { name: sheetName, rows, totalRows, totalCols };
        });
        if (!active) return;
        if (parsed.length === 0) {
          setError('시트를 찾을 수 없습니다.');
          return;
        }
        setSheets(parsed);
      } catch {
        if (active) setError('엑셀 파일을 읽을 수 없습니다. 다운로드해서 확인해 주세요.');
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
      {/* 넓은 표는 2D 스크롤이 필요해 상자를 유지하되, 끝에 닿으면 상세 패널로 휠이 이어지게 합니다. */}
      <div className="max-h-[65vh] overflow-auto" style={{ overscrollBehaviorY: 'auto' }}>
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
