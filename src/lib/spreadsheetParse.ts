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
