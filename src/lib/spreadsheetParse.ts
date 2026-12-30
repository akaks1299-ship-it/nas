/** 엑셀 미리보기 폴백: HTML/XML로 위장한 .xls 양식 파싱 */
export function sniffSpreadsheetKind(buf: ArrayBuffer): 'zip'|'ole'|'html'|'xml'|'text'|'unknown' {
  const b = new Uint8Array(buf.slice(0, 512));
  if (b[0]===0x50&&b[1]===0x4b) return 'zip';
  if (b[0]===0xd0&&b[1]===0xcf) return 'ole';
  const s = new TextDecoder('utf-8',{fatal:false}).decode(b).trimStart().toLowerCase();
  if (s.startsWith('<!doctype html')||s.startsWith('<html')||s.includes('<table')) return 'html';
  if (s.startsWith('<?xml')||s.includes('<workbook')) return 'xml';
  if (s.length>0 && !s.includes('\u0000')) return 'text';
  return 'unknown';
}
function decodeEntities(s:string){return s.replace(/&nbsp;/gi,' ').replace(/&lt;/gi,'<').replace(/&gt;/gi,'>').replace(/&quot;/gi,'"').replace(/&#39;|&apos;/gi,"'").replace(/&amp;/gi,'&');}
export function parseHtmlTables(html:string): string[][][] {
  const tables:string[][][]=[];
  const tableRe=/<table[\s\S]*?<\/table>/gi; let tm;
  const src = tableRe.test(html)? html.match(tableRe)! : [html];
  for(const t of src){
    const rows:string[][]=[];
    for(const rm of t.matchAll(/<tr[\s\S]*?<\/tr>/gi)){
      const cells:string[]=[];
      for(const cm of rm[0].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)){
        cells.push(decodeEntities(cm[1].replace(/<br\s*\/?>/gi,' ').replace(/<[^>]+>/g,'')).replace(/\s+/g,' ').trim());
      }
      if(cells.length) rows.push(cells);
    }
    if(rows.length) tables.push(rows);
  }
  return tables;
}
export function decodeTextBuffer(buf:ArrayBuffer):string{
  try{return new TextDecoder('utf-8',{fatal:true}).decode(buf);}catch{return new TextDecoder('euc-kr').decode(buf);}
}

/** SheetJS 시트 객체에서 직접 행 추출. 시트/셀이 null·undefined여도 죽지 않음. */
export function extractSheetRows(sheet: unknown): string[][] {
  if (!sheet || typeof sheet !== 'object') return [];
  const cells = sheet as Record<string, unknown>;
  let maxR = -1, maxC = -1;
  const parsed: Array<{r:number;c:number;text:string}> = [];
  for (const addr of Object.keys(cells)) {
    if (addr.startsWith('!')) continue;
    const m = /^([A-Z]+)([0-9]+)$/.exec(addr);
    if (!m) continue;
    let c = 0; for (const ch of m[1]) c = c * 26 + (ch.charCodeAt(0) - 64);
    c -= 1; const r = parseInt(m[2], 10) - 1;
    if (r < 0 || c < 0) continue;
    const cell = cells[addr] as { w?: unknown; v?: unknown } | null | undefined;
    const raw = cell && typeof cell === 'object' ? (cell.w ?? cell.v ?? '') : (cell ?? '');
    const text = raw instanceof Date ? raw.toLocaleDateString('ko-KR') : String(raw ?? '');
    parsed.push({ r, c, text });
    if (text !== '') { maxR = Math.max(maxR, r); maxC = Math.max(maxC, c); }
  }
  if (maxR < 0) return [];
  const rows: string[][] = Array.from({ length: maxR + 1 }, () => Array(maxC + 1).fill(''));
  for (const p of parsed) if (p.r <= maxR && p.c <= maxC) rows[p.r][p.c] = p.text;
  return rows;
}

/** 셀 값(수식만 있는 셀, 리치텍스트 객체 포함)을 표시 문자열로. */
function cellText(cell: unknown): string {
  if (cell == null) return '';
  if (typeof cell !== 'object') return String(cell);
  const c = cell as Record<string, unknown>;
  const raw = c.w ?? c.v;
  if (raw != null && raw !== '') {
    if (raw instanceof Date) return raw.toLocaleDateString('ko-KR');
    if (typeof raw === 'object') {
      const rt = (raw as { richText?: Array<{ text?: string }> }).richText;
      if (Array.isArray(rt)) return rt.map((p) => p.text ?? '').join('');
      return '';
    }
    return String(raw);
  }
  // 캐시된 결과값이 없는 수식 셀은 수식이라도 보여줘 빈 시트로 오인하지 않게 합니다.
  if (typeof c.f === 'string' && c.f) return '=' + c.f;
  return '';
}

/** dense 모드(배열 시트)와 $A$1 주소까지 처리하는 행 추출. */
export function extractSheetRowsAny(sheet: unknown): string[][] {
  if (Array.isArray(sheet)) {
    const rows = sheet.map((row) => (Array.isArray(row) ? row.map(cellText) : []));
    while (rows.length && rows[rows.length - 1].every((c) => c.trim() === '')) rows.pop();
    return rows.some((r) => r.some((c) => c.trim() !== '')) ? rows : [];
  }
  if (!sheet || typeof sheet !== 'object') return [];
  const cells = sheet as Record<string, unknown>;
  const parsed: Array<{ r: number; c: number; text: string }> = [];
  let maxR = -1, maxC = -1;
  for (const addr of Object.keys(cells)) {
    if (addr.startsWith('!')) continue;
    const m = /^\$?([A-Za-z]+)\$?([0-9]+)$/.exec(addr);
    if (!m) continue;
    let c = 0; for (const ch of m[1].toUpperCase()) c = c * 26 + (ch.charCodeAt(0) - 64);
    c -= 1; const r = parseInt(m[2], 10) - 1;
    if (r < 0 || c < 0 || r > 20000 || c > 500) continue;
    const text = cellText(cells[addr]);
    parsed.push({ r, c, text });
    if (text.trim() !== '') { maxR = Math.max(maxR, r); maxC = Math.max(maxC, c); }
  }
  if (maxR < 0) return [];
  const rows: string[][] = Array.from({ length: maxR + 1 }, () => Array(maxC + 1).fill(''));
  for (const p of parsed) if (p.r <= maxR && p.c <= maxC) rows[p.r][p.c] = p.text;
  return rows;
}

function xmlUnescape(s: string): string {
  return s.replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#([0-9]+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}
function allTextNodes(xml: string, tag: string): string {
  const re = new RegExp(`<(?:[A-Za-z0-9]+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[A-Za-z0-9]+:)?${tag}>`, 'g');
  let out = '';
  for (const m of xml.matchAll(re)) out += xmlUnescape(m[1].replace(/<[^>]+>/g, ''));
  return out;
}

/** xlsx xl/sharedStrings.xml → 문자열 배열. */
export function parseSharedStrings(xml: string): string[] {
  const out: string[] = [];
  for (const m of xml.matchAll(/<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g)) out.push(allTextNodes(m[1], 't'));
  return out;
}

/**
 * xlsx 워크시트 XML 직접 파싱. SheetJS가 범위/숨김/병합 문제로 빈 시트를 줄 때의 폴백.
 * 공유문자열(s), 인라인문자열(inlineStr), 수식 결과(str), 숫자, 수식만 있는 셀까지 읽습니다.
 */
export function parseWorksheetXml(xml: string, shared: string[]): string[][] {
  const parsed: Array<{ r: number; c: number; text: string }> = [];
  let maxR = -1, maxC = -1;
  for (const m of xml.matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const attrs = m[1], inner = m[2] ?? '';
    const ref = /\br="\$?([A-Za-z]+)\$?([0-9]+)"/.exec(attrs);
    if (!ref) continue;
    let c = 0; for (const ch of ref[1].toUpperCase()) c = c * 26 + (ch.charCodeAt(0) - 64);
    c -= 1; const r = parseInt(ref[2], 10) - 1;
    if (r < 0 || c < 0 || r > 20000 || c > 500) continue;
    const type = /\bt="([^"]+)"/.exec(attrs)?.[1] ?? '';
    const v = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(inner)?.[1];
    const f = /<f(?:\s[^>]*)?>([\s\S]*?)<\/f>/.exec(inner)?.[1];
    let text = '';
    if (type === 's' && v != null) text = shared[parseInt(v, 10)] ?? '';
    else if (type === 'inlineStr') text = allTextNodes(inner, 't');
    else if (v != null) text = xmlUnescape(v);
    else if (f) text = '=' + xmlUnescape(f);
    parsed.push({ r, c, text });
    if (text.trim() !== '') { maxR = Math.max(maxR, r); maxC = Math.max(maxC, c); }
  }
  if (maxR < 0) return [];
  const rows: string[][] = Array.from({ length: maxR + 1 }, () => Array(maxC + 1).fill(''));
  for (const p of parsed) if (p.r <= maxR && p.c <= maxC) rows[p.r][p.c] = p.text;
  return rows;
}

/** 도형/텍스트 상자(xl/drawings/*.xml) 안 글자 추출. 양식 내용이 도형에만 있는 경우 대비. */
export function parseDrawingTexts(xml: string): string[] {
  const out: string[] = [];
  // 문단(a:p) 단위로 묶어 한 줄씩
  const paras = xml.split(/<(?:[A-Za-z0-9]+:)?p(?:\s[^>]*)?>/).slice(1);
  for (const p of paras) {
    const t = allTextNodes(p, 't').trim();
    if (t) out.push(t);
  }
  if (!out.length) {
    const t = allTextNodes(xml, 't').trim();
    if (t) out.push(t);
  }
  return out;
}

/** 구형 .xls(OLE) 등 바이너리에서 UTF-16LE 한글 문자열을 건지는 최후 폴백. */
export function extractBinaryStrings(buf: ArrayBuffer): string[] {
  const bytes = new Uint8Array(buf);
  const out: string[] = []; const seen = new Set<string>();
  let cur = '';
  const flush = () => {
    const t = cur.trim();
    if (t.length >= 2 && /[가-힣A-Za-z0-9]/.test(t) && !seen.has(t)) { seen.add(t); out.push(t); }
    cur = '';
  };
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    const code = bytes[i] | (bytes[i + 1] << 8);
    if ((code >= 0xac00 && code <= 0xd7a3) || (code >= 0x20 && code < 0x7f) || code === 0x0a) cur += String.fromCharCode(code);
    else flush();
    if (out.length >= 2000) break;
  }
  flush();
  return out;
}
