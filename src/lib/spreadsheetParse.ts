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
  for (const m of xml.matchAll(/<(?:[A-Za-z0-9]+:)?si(?:\s[^>]*)?>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?si>/g)) out.push(allTextNodes(m[1], 't'));
  return out;
}

/** 공유문자열의 서식 있는 조각(rPr)까지 파싱 */
export function parseSharedRichStrings(xml: string, theme: string[] = []): RichRun[][] {
  const out: RichRun[][] = [];
  for (const m of xml.matchAll(/<(?:[A-Za-z0-9]+:)?si(?:\s[^>]*)?>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?si>/g)) {
    const runs: RichRun[] = [];
    const parts = [...m[1].matchAll(/<(?:[A-Za-z0-9]+:)?r>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?r>/g)];
    if (!parts.length) { const t = allTextNodes(m[1], 't'); if (t) runs.push({ text: t }); }
    for (const r of parts) {
      const t = allTextNodes(r[1], 't'); if (!t) continue;
      const rPr = /<(?:[A-Za-z0-9]+:)?rPr>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?rPr>/.exec(r[1])?.[1] ?? '';
      const colorAttrs = /<(?:[A-Za-z0-9]+:)?color(\s[^>]*?)\/>/.exec(rPr)?.[1] ?? '';
      runs.push({ text: t, style: {
        bold: /<(?:[A-Za-z0-9]+:)?b(?:\s[^>]*)?\/>/.test(rPr) && !/<(?:[A-Za-z0-9]+:)?b[^>]*val="(?:0|false)"/.test(rPr),
        italic: /<(?:[A-Za-z0-9]+:)?i(?:\s[^>]*)?\/>/.test(rPr) && !/<(?:[A-Za-z0-9]+:)?i[^>]*val="(?:0|false)"/.test(rPr),
        underline: /<(?:[A-Za-z0-9]+:)?u(?:\s[^>]*)?\/>/.test(rPr) && !/<(?:[A-Za-z0-9]+:)?u[^>]*val="none"/.test(rPr),
        strike: /<(?:[A-Za-z0-9]+:)?strike(?:\s[^>]*)?\/>/.test(rPr),
        fontSizePt: parseFloat(/<(?:[A-Za-z0-9]+:)?sz[^>]*val="([0-9.]+)"/.exec(rPr)?.[1] ?? '') || undefined,
        fontName: /<(?:[A-Za-z0-9]+:)?rFont[^>]*val="([^"]+)"/.exec(rPr)?.[1],
        fontColor: colorAttrs ? colorFromAttrs(colorAttrs, theme) : undefined,
      }});
    }
    out.push(runs);
  }
  return out;
}

/**
 * xlsx 워크시트 XML 직접 파싱. SheetJS가 범위/숨김/병합 문제로 빈 시트를 줄 때의 폴백.
 * 공유문자열(s), 인라인문자열(inlineStr), 수식 결과(str), 숫자, 수식만 있는 셀까지 읽습니다.
 */
export function parseWorksheetXml(xml: string, shared: string[]): string[][] {
  const parsed: Array<{ r: number; c: number; text: string }> = [];
  let maxR = -1, maxC = -1;
  for (const m of xml.matchAll(/<(?:[A-Za-z0-9]+:)?c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?c>)/g)) {
    const attrs = m[1], inner = m[2] ?? '';
    const ref = /\br="\$?([A-Za-z]+)\$?([0-9]+)"/.exec(attrs);
    if (!ref) continue;
    let c = 0; for (const ch of ref[1].toUpperCase()) c = c * 26 + (ch.charCodeAt(0) - 64);
    c -= 1; const r = parseInt(ref[2], 10) - 1;
    if (r < 0 || c < 0 || r > 20000 || c > 500) continue;
    const type = /\bt="([^"]+)"/.exec(attrs)?.[1] ?? '';
    const v = /<(?:[A-Za-z0-9]+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?v>/.exec(inner)?.[1];
    const f = /<(?:[A-Za-z0-9]+:)?f(?:\s[^>]*)?>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?f>/.exec(inner)?.[1];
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

/** 서식 있는 미리보기용 셀 스타일 (xlsx styles.xml 직접 파싱) */
export interface CellBorderSide { style: string; color?: string }
export interface CellStyleInfo {
  fontName?: string; fontSizePt?: number; bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean; fontColor?: string;
  fillColor?: string; fillPattern?: string; fillBgColor?: string;
  border?: { left?: CellBorderSide; right?: CellBorderSide; top?: CellBorderSide; bottom?: CellBorderSide; diagonal?: CellBorderSide; diagonalUp?: boolean; diagonalDown?: boolean };
  alignH?: string; alignV?: string; wrap?: boolean; indent?: number; rotation?: number; shrink?: boolean;
  numFmtId?: number; numFmt?: string;
}
export interface RichRun { text: string; style?: CellStyleInfo }
export interface StyledCell { text: string; style?: CellStyleInfo; runs?: RichRun[]; colSpan?: number; rowSpan?: number; covered?: boolean }
export interface StyledSheet {
  cells: StyledCell[][];
  colWidthsPx: Array<number | null>;
  rowHeightsPx: Array<number | null>;
  hiddenCols: boolean[];
  hiddenRows: boolean[];
  totalRows: number; totalCols: number;
}

const INDEXED_COLORS = ['000000','FFFFFF','FF0000','00FF00','0000FF','FFFF00','FF00FF','00FFFF','000000','FFFFFF','FF0000','00FF00','0000FF','FFFF00','FF00FF','00FFFF','800000','008000','000080','808000','800080','008080','C0C0C0','808080','9999FF','993366','FFFFCC','CCFFFF','660066','FF8080','0066CC','CCCCFF','000080','FF00FF','FFFF00','00FFFF','800080','800000','008080','0000FF','00CCFF','CCFFFF','CCFFCC','FFFF99','99CCFF','FF99CC','CC99FF','FFCC99','3366FF','33CCCC','99CC00','FFCC00','FF9900','FF6600','666699','969696','003366','339966','003300','333300','993300','993366','333399','333333'];
const THEME_ORDER = ['lt1','dk1','lt2','dk2','accent1','accent2','accent3','accent4','accent5','accent6','hlink','folHlink'];
// OOXML theme 색상 인덱스 순서: 0=lt1,1=dk1,2=lt2,3=dk2,4..9=accent1..6,10=hlink,11=folHlink

export function applyTint(hex: string, tint: number): string {
  const n = parseInt(hex, 16);
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const f = (v: number) => Math.round(tint < 0 ? v * (1 + tint) : v + (255 - v) * tint);
  r = f(r); g = f(g); b = f(b);
  return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
}

function colorFromAttrs(attrs: string, theme: string[]): string | undefined {
  const rgb = /\brgb="([0-9A-Fa-f]{6,8})"/.exec(attrs)?.[1];
  const tint = parseFloat(/\btint="(-?[0-9.]+)"/.exec(attrs)?.[1] ?? '0') || 0;
  if (rgb) { const hex = rgb.length === 8 ? rgb.slice(2) : rgb; return tint ? applyTint(hex, tint) : '#' + hex.toLowerCase(); }
  const themeIdx = /\btheme="([0-9]+)"/.exec(attrs)?.[1];
  if (themeIdx != null && theme[parseInt(themeIdx, 10)]) {
    const hex = theme[parseInt(themeIdx, 10)];
    return tint ? applyTint(hex, tint) : '#' + hex.toLowerCase();
  }
  const indexed = /\bindexed="([0-9]+)"/.exec(attrs)?.[1];
  if (indexed != null && INDEXED_COLORS[parseInt(indexed, 10)]) return '#' + INDEXED_COLORS[parseInt(indexed, 10)].toLowerCase();
  return undefined;
}

/** xl/theme/theme1.xml → theme 색상 배열 (인덱스 순서대로 hex) */
export function parseThemeColors(xml: string): string[] {
  const scheme = /<a:clrScheme[\s\S]*?<\/a:clrScheme>/.exec(xml)?.[0] ?? xml;
  return THEME_ORDER.map((name) => {
    const m = new RegExp(`<a:${name}>([\\s\\S]*?)</a:${name}>`).exec(scheme);
    if (!m) return '';
    return /srgbClr val="([0-9A-Fa-f]{6})"/.exec(m[1])?.[1] ?? /sysClr[^>]*lastClr="([0-9A-Fa-f]{6})"/.exec(m[1])?.[1] ?? '';
  });
}

function sectionItems(xml: string, section: string, item: string): string[] {
  const sec = new RegExp(`<(?:[A-Za-z0-9]+:)?${section}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[A-Za-z0-9]+:)?${section}>`).exec(xml)?.[1];
  if (sec == null) return [];
  const out: string[] = [];
  for (const m of sec.matchAll(new RegExp(`<(?:[A-Za-z0-9]+:)?${item}(\\s[^>]*?)?(?:/>|>([\\s\\S]*?)</(?:[A-Za-z0-9]+:)?${item}>)`, 'g'))) {
    out.push((m[1] ?? '') + '\u0001' + (m[2] ?? ''));
  }
  return out;
}

const BUILTIN_NUM_FMTS: Record<number, string> = {
  1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%',
  11: '0.00E+00', 12: '# ?/?', 13: '# ??/??', 14: 'mm-dd-yy', 15: 'd-mmm-yy',
  16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm',
  21: 'h:mm:ss', 22: 'm/d/yy h:mm', 37: '#,##0 ;(#,##0)', 38: '#,##0 ;[Red](#,##0)',
  39: '#,##0.00;(#,##0.00)', 40: '#,##0.00;[Red](#,##0.00)', 44: '_("$"* #,##0.00_);_("$"* \\(#,##0.00\\);_("$"* "-"??_);_(@_)',
  45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mmss.0', 48: '##0.0E+0', 49: '@',
  27: 'yyyy-mm-dd', 30: 'm/d/yy', 36: 'yyyy-mm-dd', 50: 'yyyy-mm-dd', 57: 'yyyy-mm-dd',
};

function splitFormatSections(fmt: string): string[] {
  const out: string[] = []; let cur = '', quoted = false;
  for (let i = 0; i < fmt.length; i++) {
    const ch = fmt[i];
    if (ch === '"') quoted = !quoted;
    if (ch === ';' && !quoted) { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out;
}

/** 엑셀 숫자 표시 형식(날짜·통화·백분율·회계 등)을 표시 문자열로 변환. */
export function formatExcelNumber(value: number, fmt?: string, date1904 = false): string {
  if (!isFinite(value)) return String(value);
  if (!fmt || /^(general|@)$/i.test(fmt.trim())) return String(value);
  const sections = splitFormatSections(fmt);
  let section = sections[0];
  if (sections.length > 1) {
    if (value < 0) section = sections[1];
    else if (value === 0 && sections.length > 2) section = sections[2];
  }
  const negative = value < 0 && sections.length === 1;
  const abs = Math.abs(value);
  // 색상·로케일·조건 태그 제거, 채움(* )·여백(_x) 정리
  let f = section.replace(/\[(?:red|blue|green|black|white|yellow|magenta|cyan|color\s*\d+)\]/gi, '')
    .replace(/\[\$[^\]]*\]/g, (m) => { const cur = /\[\$([^\]-]*)/.exec(m)?.[1] ?? ''; return cur ? `"${cur}"` : ''; })
    .replace(/\[[<>=][^\]]*\]/g, '')
    .replace(/_\([^)]*\)/g, '').replace(/_./g, ' ').replace(/\*./g, '');
  const unquoted = f.replace(/"[^"]*"/g, '').replace(/\\./g, '');
  const isDate = /[ymdhs]/i.test(unquoted.replace(/\[h\]|\[m\]|\[s\]/gi, 'h')) &&
    !/[#0?]{2,}/.test(unquoted.replace(/yyyy|yy|mm|dd|hh|ss/gi, '')) &&
    /(y|d|h|s|am\/pm|a\/p)/i.test(unquoted);
  if (isDate) {
    const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
    const dt = new Date(epoch + Math.round(value * 86400000));
    const Y = dt.getUTCFullYear(), Mo = dt.getUTCMonth() + 1, D = dt.getUTCDate();
    const H = dt.getUTCHours(), Mi = dt.getUTCMinutes(), S = dt.getUTCSeconds();
    const ampm = /am\/pm|a\/p/i.test(f);
    const h12 = H % 12 === 0 ? 12 : H % 12;
    const weekdays = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];
    const weekdaysShort = ['일', '월', '화', '수', '목', '금', '토'];
    const monthsEn = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    let out = '', i = 0;
    while (i < f.length) {
      if (f[i] === '"') { const j = f.indexOf('"', i + 1); out += j < 0 ? '' : f.slice(i + 1, j); i = j < 0 ? f.length : j + 1; continue; }
      if (f[i] === '\\') { out += f[i + 1] ?? ''; i += 2; continue; }
      const rest = f.slice(i);
      const token = /^(yyyy|yy|mmmm|mmm|mm|m|dddd|ddd|dd|d|aaaa|aaa|hh|h|ss|s|am\/pm|a\/p|\[h\]|\[m\]|\[s\])/i.exec(rest)?.[1];
      if (!token) { out += f[i]; i++; continue; }
      const t = token.toLowerCase();
      // m/mm은 앞뒤가 h·ss이면 분, 아니면 월
      const isMinute = (t === 'm' || t === 'mm') && /(h|\[h\])[^ymdhs]*$/i.test(f.slice(0, i).replace(/"[^"]*"/g, ''));
      if (t === 'yyyy') out += String(Y);
      else if (t === 'yy') out += String(Y % 100).padStart(2, '0');
      else if (t === 'mmmm') out += Mo + '월';
      else if (t === 'mmm') out += monthsEn[Mo - 1];
      else if (t === 'mm') out += String(isMinute ? Mi : Mo).padStart(2, '0');
      else if (t === 'm') out += String(isMinute ? Mi : Mo);
      else if (t === 'dddd' || t === 'aaaa') out += weekdays[dt.getUTCDay()];
      else if (t === 'ddd' || t === 'aaa') out += weekdaysShort[dt.getUTCDay()];
      else if (t === 'dd') out += String(D).padStart(2, '0');
      else if (t === 'd') out += String(D);
      else if (t === 'hh') out += String(ampm ? h12 : H).padStart(2, '0');
      else if (t === 'h') out += String(ampm ? h12 : H);
      else if (t === 'ss') out += String(S).padStart(2, '0');
      else if (t === 's') out += String(S);
      else if (t === 'am/pm' || t === 'a/p') out += H < 12 ? '오전' : '오후';
      else if (t === '[h]') out += String(Math.floor(value * 24));
      else if (t === '[m]') out += String(Math.floor(value * 1440));
      else if (t === '[s]') out += String(Math.floor(value * 86400));
      i += token.length;
    }
    return out.trim();
  }
  // 숫자 형식: 자리표시자 구간을 실제 숫자로 교체하고 앞뒤 리터럴(₩, 원 등) 유지
  const percent = unquoted.includes('%');
  const num = percent ? abs * 100 : abs;
  const placeholder = /[#0?][#0?,.]*[#0?]?/.exec(f);
  if (!placeholder) {
    const literal = f.replace(/"([^"]*)"/g, '$1').replace(/\\(.)/g, '$1').trim();
    return literal || String(value);
  }
  const ph = placeholder[0];
  const decimals = /\.([0#?]+)/.exec(ph)?.[1].length ?? 0;
  const thousands = ph.includes(',');
  // 천 단위 축소 (#,##0, = 천으로 나눠 표시)
  const scale = (ph.match(/,(?=[^0-9#?]*$)/g) ?? []).length && /,\s*$/.test(ph) ? 1000 : 1;
  let numText: string;
  if (/e\+/i.test(f.slice(placeholder.index))) {
    numText = num.toExponential(decimals).replace('e+', 'E+');
  } else {
    numText = (num / scale).toLocaleString('en-US', {
      minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: thousands,
    });
    if (!thousands) numText = numText.replace(/,/g, '');
  }
  const before = f.slice(0, placeholder.index).replace(/"([^"]*)"/g, '$1').replace(/\\(.)/g, '$1');
  const after = f.slice(placeholder.index + ph.length)
    .replace(/e\+0+/i, '').replace(/"([^"]*)"/g, '$1').replace(/\\(.)/g, '$1');
  const body = (before + numText + after).replace(/\s+/g, ' ').trim();
  return negative && !body.startsWith('-') && !body.startsWith('(') ? '-' + body : body;
}

/** xl/styles.xml → 셀 서식(xf)별 스타일 배열 */
export function parseStylesXml(xml: string, theme: string[] = []): CellStyleInfo[] {
  const fonts = sectionItems(xml, 'fonts', 'font').map((raw) => {
    const inner = raw.split('\u0001')[1] ?? '';
    const colorAttrs = /<(?:[A-Za-z0-9]+:)?color(\s[^>]*?)\/>/.exec(inner)?.[1] ?? '';
    return {
      bold: /<(?:[A-Za-z0-9]+:)?b(?:\s[^>]*)?\/>|<(?:[A-Za-z0-9]+:)?b(?:\s[^>]*)?>/.test(inner) && !/<(?:[A-Za-z0-9]+:)?b[^>]*val="(?:0|false)"/.test(inner),
      italic: /<(?:[A-Za-z0-9]+:)?i(?:\s[^>]*)?\/>/.test(inner) && !/<(?:[A-Za-z0-9]+:)?i[^>]*val="(?:0|false)"/.test(inner),
      underline: /<(?:[A-Za-z0-9]+:)?u(?:\s[^>]*)?\/>/.test(inner) && !/<(?:[A-Za-z0-9]+:)?u[^>]*val="none"/.test(inner),
      strike: /<(?:[A-Za-z0-9]+:)?strike(?:\s[^>]*)?\/>/.test(inner),
      fontSizePt: parseFloat(/<(?:[A-Za-z0-9]+:)?sz[^>]*val="([0-9.]+)"/.exec(inner)?.[1] ?? '') || undefined,
      fontName: /<(?:[A-Za-z0-9]+:)?name[^>]*val="([^"]+)"/.exec(inner)?.[1],
      fontColor: colorAttrs ? colorFromAttrs(colorAttrs, theme) : undefined,
    };
  });
  const fills = sectionItems(xml, 'fills', 'fill').map((raw) => {
    const inner = raw.split('\u0001')[1] ?? '';
    const gradColors = [...inner.matchAll(/<(?:[A-Za-z0-9]+:)?stop[^>]*>[\s\S]*?<(?:[A-Za-z0-9]+:)?color(\s[^>]*?)\/>/g)]
      .map((m) => colorFromAttrs(m[1], theme)).filter(Boolean) as string[];
    if (gradColors.length) return { fillColor: gradColors[0], fillBgColor: gradColors[gradColors.length - 1], fillPattern: 'gradient' };
    const pattern = /<(?:[A-Za-z0-9]+:)?patternFill[^>]*patternType="([^"]+)"/.exec(inner)?.[1] ?? '';
    if (!pattern || pattern === 'none') return undefined;
    const fg = /<(?:[A-Za-z0-9]+:)?fgColor(\s[^>]*?)\/>/.exec(inner)?.[1] ?? '';
    const bg = /<(?:[A-Za-z0-9]+:)?bgColor(\s[^>]*?)\/>/.exec(inner)?.[1] ?? '';
    const fgC = colorFromAttrs(fg, theme), bgC = colorFromAttrs(bg, theme);
    if (pattern === 'solid') return fgC ? { fillColor: fgC } : undefined;
    return { fillColor: bgC ?? fgC, fillBgColor: fgC, fillPattern: pattern };
  });
  const borders = sectionItems(xml, 'borders', 'border').map((raw) => {
    const inner = raw.split('\u0001')[1] ?? '';
    const side = (name: string): CellBorderSide | undefined => {
      const m = new RegExp(`<(?:[A-Za-z0-9]+:)?${name}(\\s[^>]*?)?(?:/>|>([\\s\\S]*?)</(?:[A-Za-z0-9]+:)?${name}>)`).exec(inner);
      if (!m) return undefined;
      const style = /\bstyle="([^"]+)"/.exec(m[1] ?? '')?.[1];
      if (!style || style === 'none') return undefined;
      const colorAttrs = /<(?:[A-Za-z0-9]+:)?color(\s[^>]*?)\/>/.exec(m[2] ?? '')?.[1] ?? '';
      return { style, color: colorAttrs ? colorFromAttrs(colorAttrs, theme) : undefined };
    };
    const borderAttrs = raw.split('\u0001')[0] ?? '';
    return { left: side('left'), right: side('right'), top: side('top'), bottom: side('bottom'), diagonal: side('diagonal'),
      diagonalUp: /\bdiagonalUp="(?:1|true)"/.test(borderAttrs), diagonalDown: /\bdiagonalDown="(?:1|true)"/.test(borderAttrs) };
  });
  const numFmts = new Map<number, string>();
  for (const raw of sectionItems(xml, 'numFmts', 'numFmt')) {
    const attrs = raw.split('\u0001')[0] ?? '';
    const id = parseInt(/\bnumFmtId="([0-9]+)"/.exec(attrs)?.[1] ?? '', 10);
    const code = /\bformatCode="([^"]*)"/.exec(attrs)?.[1];
    if (isFinite(id) && code) numFmts.set(id, xmlUnescape(code));
  }
  return sectionItems(xml, 'cellXfs', 'xf').map((raw) => {
    const [attrs, inner] = raw.split('\u0001');
    const numFmtId = parseInt(/\bnumFmtId="([0-9]+)"/.exec(attrs)?.[1] ?? '', 10);
    const font = fonts[parseInt(/\bfontId="([0-9]+)"/.exec(attrs)?.[1] ?? '0', 10)] ?? {};
    const fill = fills[parseInt(/\bfillId="([0-9]+)"/.exec(attrs)?.[1] ?? '0', 10)];
    const border = borders[parseInt(/\bborderId="([0-9]+)"/.exec(attrs)?.[1] ?? '0', 10)];
    const alignAttrs = /<(?:[A-Za-z0-9]+:)?alignment(\s[^>]*?)\/>/.exec(inner ?? '')?.[1] ?? '';
    return {
      ...font,
      ...(fill ?? {}),
      ...(border && (border.left || border.right || border.top || border.bottom || border.diagonal) ? { border } : {}),
      alignH: /\bhorizontal="([^"]+)"/.exec(alignAttrs)?.[1],
      alignV: /\bvertical="([^"]+)"/.exec(alignAttrs)?.[1],
      wrap: /\bwrapText="(?:1|true)"/.test(alignAttrs),
      indent: parseInt(/\bindent="([0-9]+)"/.exec(alignAttrs)?.[1] ?? '', 10) || undefined,
      rotation: parseInt(/\btextRotation="([0-9]+)"/.exec(alignAttrs)?.[1] ?? '', 10) || undefined,
      shrink: /\bshrinkToFit="(?:1|true)"/.test(alignAttrs),
      ...(isFinite(numFmtId) ? { numFmtId, numFmt: numFmts.get(numFmtId) ?? BUILTIN_NUM_FMTS[numFmtId] } : {}),
    } as CellStyleInfo;
  });
}

function colIndex(letters: string): number {
  let c = 0; for (const ch of letters.toUpperCase()) c = c * 26 + (ch.charCodeAt(0) - 64);
  return c - 1;
}

/** 워크시트 XML → 서식·병합·열너비·행높이 포함 시트. formattedText로 표시값(숫자 서식) 덮어쓰기 가능. */
export function parseWorksheetStyled(
  xml: string, shared: string[], styles: CellStyleInfo[],
  formattedText?: (r: number, c: number) => string | undefined,
  maxRows = 500, maxCols = 50, sharedRich?: RichRun[][],
  opts?: { date1904?: boolean },
): StyledSheet {
  const num = (s?: string) => parseFloat((s ?? '').replace(',', '.'));
  const fmtAttrs = /<(?:[A-Za-z0-9]+:)?sheetFormatPr(\s[^>]*?)\/>/.exec(xml)?.[1] ?? '';
  const defaultColW = num(/\bdefaultColWidth="([0-9.,]+)"/.exec(fmtAttrs)?.[1]);
  const baseColW = num(/\bbaseColWidth="([0-9.,]+)"/.exec(fmtAttrs)?.[1]);
  const defaultRowH = num(/\bdefaultRowHeight="([0-9.,]+)"/.exec(fmtAttrs)?.[1]);
  // 열 너비 단위는 기본 글꼴 숫자 너비(MDW) 기준이라 글꼴 크기에 맞춰 환산합니다.
  // (기본 글꼴이 10pt인 양식은 MDW가 6이라 고정 7로 계산하면 열이 넓어집니다.)
  const defaultFontPt = styles[0]?.fontSizePt ?? 11;
  const mdw = Math.max(4, Math.floor(defaultFontPt * 2 / 3));
  const widthToPx = (w: number) => Math.round(w * mdw + 5);
  const colWidthsPx: Array<number | null> = [];
  const hiddenCols: boolean[] = [];
  for (const m of xml.matchAll(/<(?:[A-Za-z0-9]+:)?col\s([^>]*?)(?:\/>|>)/g)) {
    const min = parseInt(/\bmin="([0-9]+)"/.exec(m[1])?.[1] ?? '0', 10) - 1;
    const max = parseInt(/\bmax="([0-9]+)"/.exec(m[1])?.[1] ?? '0', 10) - 1;
    const width = num(/\bwidth="([0-9.,]+)"/.exec(m[1])?.[1]);
    const hidden = /\bhidden="(?:1|true)"/.test(m[1]);
    // customWidth가 꺼져 있으면 width는 무시하고 기본 너비를 씁니다.
    const custom = !/\bcustomWidth="(?:0|false)"/.test(m[1]);
    for (let c = Math.max(0, min); c <= Math.min(max, maxCols - 1); c++) {
      if (custom && isFinite(width) && width > 0) colWidthsPx[c] = widthToPx(width);
      if (hidden) hiddenCols[c] = true;
    }
  }
  const rowHeightsPx: Array<number | null> = [];
  const hiddenRows: boolean[] = [];
  for (const m of xml.matchAll(/<(?:[A-Za-z0-9]+:)?row\s([^>]*?)(?:\/>|>)/g)) {
    const r = parseInt(/\br="([0-9]+)"/.exec(m[1])?.[1] ?? '0', 10) - 1;
    if (r < 0 || r >= maxRows) continue;
    const ht = parseFloat(/\bht="([0-9.]+)"/.exec(m[1])?.[1] ?? '');
    if (isFinite(ht)) rowHeightsPx[r] = Math.round(ht * 4 / 3);
    if (/\bhidden="(?:1|true)"/.test(m[1])) hiddenRows[r] = true;
  }
  const grid = new Map<string, StyledCell>();
  let maxR = -1, maxC = -1;
  for (const m of xml.matchAll(/<(?:[A-Za-z0-9]+:)?c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?c>)/g)) {
    const attrs = m[1], inner = m[2] ?? '';
    const ref = /\br="\$?([A-Za-z]+)\$?([0-9]+)"/.exec(attrs);
    if (!ref) continue;
    const c = colIndex(ref[1]), r = parseInt(ref[2], 10) - 1;
    if (r < 0 || c < 0 || r >= maxRows || c >= maxCols) continue;
    const type = /\bt="([^"]+)"/.exec(attrs)?.[1] ?? '';
    const v = /<(?:[A-Za-z0-9]+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?v>/.exec(inner)?.[1];
    const f = /<(?:[A-Za-z0-9]+:)?f(?:\s[^>]*)?>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?f>/.exec(inner)?.[1];
    let text = '';
    if (type === 's' && v != null) text = shared[parseInt(v, 10)] ?? '';
    else if (type === 'inlineStr') text = allTextNodes(inner, 't');
    else if (type === 'b' && v != null) text = v === '1' ? 'TRUE' : 'FALSE';
    else if (v != null) text = xmlUnescape(v);
    else if (f) text = '=' + xmlUnescape(f);
    const styleIdx = parseInt(/\bs="([0-9]+)"/.exec(attrs)?.[1] ?? '', 10);
    const style = isFinite(styleIdx) ? styles[styleIdx] : undefined;
    const formatted = formattedText?.(r, c);
    if (formatted != null && formatted !== '') text = formatted;
    // 숫자 셀은 표시 형식을 직접 적용합니다. (날짜 일련번호·통화·백분율이
    // 원본 숫자 그대로 보이거나 다르게 보이는 양식 대비)
    if (v != null && type !== 's' && type !== 'inlineStr' && type !== 'str' && type !== 'b' && type !== 'e'
      && style?.numFmt && !/^(general|@)$/i.test(style.numFmt.trim())) {
      const n = parseFloat(v);
      if (isFinite(n)) text = formatExcelNumber(n, style.numFmt, opts?.date1904);
    }
    const runs = type === 's' && v != null ? sharedRich?.[parseInt(v, 10)] : undefined;
    grid.set(r + ',' + c, { text, ...(style ? { style } : {}), ...(runs && runs.length > 1 ? { runs } : {}) });
    if (text.trim() !== '' || style?.fillColor || style?.border) { maxR = Math.max(maxR, r); maxC = Math.max(maxC, c); }
  }
  // 병합
  for (const m of xml.matchAll(/<(?:[A-Za-z0-9]+:)?mergeCell[^>]*ref="\$?([A-Za-z]+)\$?([0-9]+):\$?([A-Za-z]+)\$?([0-9]+)"/g)) {
    const c1 = colIndex(m[1]), r1 = parseInt(m[2], 10) - 1, c2 = colIndex(m[3]), r2 = parseInt(m[4], 10) - 1;
    if (r1 < 0 || c1 < 0 || r1 >= maxRows || c1 >= maxCols) continue;
    const top = grid.get(r1 + ',' + c1) ?? { text: '' };
    top.colSpan = Math.min(c2, maxCols - 1) - c1 + 1;
    top.rowSpan = Math.min(r2, maxRows - 1) - r1 + 1;
    grid.set(r1 + ',' + c1, top);
    for (let r = r1; r <= Math.min(r2, maxRows - 1); r++)
      for (let c = c1; c <= Math.min(c2, maxCols - 1); c++)
        if (r !== r1 || c !== c1) grid.set(r + ',' + c, { ...(grid.get(r + ',' + c) ?? { text: '' }), covered: true });
    maxR = Math.max(maxR, Math.min(r2, maxRows - 1)); maxC = Math.max(maxC, Math.min(c2, maxCols - 1));
  }
  if (maxR < 0) return { cells: [], colWidthsPx, rowHeightsPx, hiddenCols, hiddenRows, totalRows: 0, totalCols: 0 };
  const defColPx = isFinite(defaultColW) && defaultColW > 0 ? widthToPx(defaultColW)
    : isFinite(baseColW) && baseColW > 0 ? widthToPx(baseColW + 0.71) : widthToPx(8.43);
  if (defColPx) for (let c = 0; c <= maxC; c++) if (colWidthsPx[c] == null) colWidthsPx[c] = defColPx;
  if (isFinite(defaultRowH)) for (let r = 0; r <= maxR; r++) if (rowHeightsPx[r] == null) rowHeightsPx[r] = Math.round(defaultRowH * 4 / 3);
  const cells: StyledCell[][] = Array.from({ length: maxR + 1 }, (_, r) =>
    Array.from({ length: maxC + 1 }, (_, c) => grid.get(r + ',' + c) ?? { text: '' }));
  return { cells, colWidthsPx, rowHeightsPx, hiddenCols, hiddenRows, totalRows: maxR + 1, totalCols: maxC + 1 };
}
