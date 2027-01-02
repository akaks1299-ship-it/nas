import test from 'node:test'; import assert from 'node:assert';
import { sniffSpreadsheetKind, parseHtmlTables } from '../src/lib/spreadsheetParse.ts';
test('html xls',()=>{const h='<html><table><tr><td>날짜</td><td>금액</td></tr><tr><td>12/28</td><td>59,400</td></tr></table></html>';
 assert.equal(sniffSpreadsheetKind(new TextEncoder().encode(h).buffer),'html');
 assert.deepEqual(parseHtmlTables(h),[[['날짜','금액'],['12/28','59,400']]]);});
test('zip sniff',()=>assert.equal(sniffSpreadsheetKind(new Uint8Array([0x50,0x4b,3,4]).buffer),'zip'));
import { extractSheetRows } from '../src/lib/spreadsheetParse.ts';
test('null sheet/cells do not throw',()=>{
 assert.deepEqual(extractSheetRows(null),[]);
 assert.deepEqual(extractSheetRows(undefined),[]);
 assert.deepEqual(extractSheetRows({A1:{w:'날짜'},B1:null,A2:{v:59400},'!ref':'A1'}),[['날짜'],['59400']]);
});
import { extractSheetRowsAny, parseSharedStrings, parseWorksheetXml, parseDrawingTexts, extractBinaryStrings } from '../src/lib/spreadsheetParse.ts';
test('dense/formula/$addr rows',()=>{
 assert.deepEqual(extractSheetRowsAny([[{v:'날짜'}],[{f:'SUM(B1:B2)'}]]),[['날짜'],['=SUM(B1:B2)']]);
 assert.deepEqual(extractSheetRowsAny({'$A$1':{v:'x'},B2:{v:1}}),[['x',''],['','1']]);
});
test('worksheet xml direct (hidden sheet content, shared/inline/formula)',()=>{
 const shared=parseSharedStrings('<sst><si><t>사용청</t></si><si><r><t>동화</t></r><r><t>유통</t></r></si></sst>');
 assert.deepEqual(shared,['사용청','동화유통']);
 const xml='<worksheet><dimension ref="A1"/><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="inlineStr"><is><t>금액</t></is></c></row><row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2"><f>SUM(B3:B4)</f></c></row></sheetData><mergeCells><mergeCell ref="A1:B1"/></mergeCells></worksheet>';
 assert.deepEqual(parseWorksheetXml(xml,shared),[['사용청','금액'],['동화유통','=SUM(B3:B4)']]);
});
test('drawing textbox text',()=>{
 const xml='<xdr:wsDr><a:p><a:r><a:t>지출결의</a:t></a:r></a:p><a:p><a:r><a:t>운영비</a:t></a:r><a:r><a:t>사용내역</a:t></a:r></a:p></xdr:wsDr>';
 assert.deepEqual(parseDrawingTexts(xml),['지출결의','운영비사용내역']);
});
test('binary utf16 strings',()=>{
 const s='동화유통'; const buf=new ArrayBuffer(s.length*2); const v=new Uint16Array(buf);
 [...s].forEach((ch,i)=>v[i]=ch.charCodeAt(0));
 assert.deepEqual(extractBinaryStrings(buf),['동화유통']);
});

import { parseWorksheetStyled, parseStylesXml, parseThemeColors, applyTint } from '../src/lib/spreadsheetParse.ts';
test('styled sheet: col widths, row heights, merges, alignment',()=>{
 const styles=parseStylesXml('<styleSheet><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="1"><fill><patternFill patternType="none"/></fill></fills><borders count="1"><border/></borders><cellXfs count="2"><xf fontId="0" fillId="0" borderId="0"/><xf fontId="0" fillId="0" borderId="0" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf></cellXfs></styleSheet>');
 const xml='<worksheet><cols><col min="1" max="1" width="20" customWidth="1"/><col min="2" max="3" width="10" customWidth="1"/></cols><sheetData><row r="1" ht="30" customHeight="1"><c r="A1" t="inlineStr" s="1"><is><t>제목</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>날짜</t></is></c><c r="B2"><v>59400</v></c></row></sheetData><mergeCells><mergeCell ref="A1:C1"/></mergeCells></worksheet>';
 const sh=parseWorksheetStyled(xml,[],styles,(r,c)=> r===1&&c===1 ? '59,400' : undefined);
 assert.deepEqual(sh.colWidthsPx,[145,75,75]);
 assert.equal(sh.rowHeightsPx[0],40);
 assert.equal(sh.cells[0][0].colSpan,3);
 assert.equal(sh.cells[0][1].covered,true);
 assert.equal(sh.cells[0][0].style?.alignH,'center');
 assert.equal(sh.cells[0][0].style?.wrap,true);
 assert.equal(sh.cells[1][1].text,'59,400');
});
test('theme colors and tint',()=>{
 const theme=parseThemeColors('<a:clrScheme><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk1><a:srgbClr val="000000"/></a:dk1><a:accent1><a:srgbClr val="4472C4"/></a:accent1></a:clrScheme>');
 assert.equal(theme[0],'FFFFFF'); assert.equal(theme[4],'4472C4');
 assert.equal(applyTint('000000',0.5),'#808080');
});

import { parseSharedRichStrings } from '../src/lib/spreadsheetParse.ts';
test('full styles: font, pattern fill, diagonal, indent, rotation, rich runs',()=>{
 const styles=parseStylesXml('<styleSheet><fonts count="1"><font><b/><sz val="14"/><color rgb="FFFF0000"/><name val="맑은 고딕"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"><fgColor rgb="FF000000"/><bgColor rgb="FFFFFF00"/></patternFill></fill></fills><borders count="2"><border/><border diagonalUp="1"><left style="medium"><color rgb="FF0000FF"/></left><diagonal style="thin"/></border></borders><cellXfs count="2"><xf fontId="0" fillId="0" borderId="0"/><xf fontId="0" fillId="1" borderId="1"><alignment horizontal="right" indent="2" textRotation="45" shrinkToFit="1"/></xf></cellXfs></styleSheet>');
 const st=styles[1];
 assert.equal(st.fontName,'맑은 고딕'); assert.equal(st.fontSizePt,14); assert.equal(st.bold,true);
 assert.equal(st.fontColor,'#ff0000'); assert.equal(st.fillPattern,'gray125'); assert.equal(st.fillColor,'#ffff00');
 assert.equal(st.border?.left?.style,'medium'); assert.equal(st.border?.diagonalUp,true);
 assert.equal(st.indent,2); assert.equal(st.rotation,45); assert.equal(st.shrink,true);
 const rich=parseSharedRichStrings('<sst><si><r><rPr><b/><color rgb="FF0000FF"/></rPr><t>동화</t></r><r><t>유통</t></r></si></sst>');
 assert.equal(rich[0][0].style?.bold,true); assert.equal(rich[0][0].style?.fontColor,'#0000ff');
 const sh=parseWorksheetStyled('<worksheet><sheetFormatPr defaultColWidth="12" defaultRowHeight="20"/><sheetData><row r="1"><c r="A1" t="s" s="1"><v>0</v></c></row></sheetData></worksheet>',['동화유통'],styles,undefined,500,50,rich);
 assert.equal(sh.cells[0][0].runs?.length,2);
 assert.ok((sh.colWidthsPx[0]??0)>80); assert.equal(sh.rowHeightsPx[0],27);
});

import { formatExcelNumber } from '../src/lib/spreadsheetParse.ts';
test('number formats: date serial, currency, percent, accounting',()=>{
 assert.equal(formatExcelNumber(46023,'yyyy-mm-dd'),'2026-01-01');
 assert.equal(formatExcelNumber(46023,'yyyy"년" m"월" d"일"'),'2026년 1월 1일');
 assert.equal(formatExcelNumber(59400,'#,##0'),'59,400');
 assert.equal(formatExcelNumber(59400,'₩#,##0'),'₩59,400');
 assert.equal(formatExcelNumber(59400,'[$$-409]#,##0'),'$59,400');
 assert.equal(formatExcelNumber(0.125,'0.0%'),'12.5%');
 assert.equal(formatExcelNumber(-1234,'#,##0;(#,##0)'),'(1,234)');
 assert.equal(formatExcelNumber(0,'#,##0;-#,##0;"-"'),'-');
 assert.equal(formatExcelNumber(46023.5,'m/d h:mm'),'1/1 12:00');
 assert.equal(formatExcelNumber(44927,'yyyy-mm-dd',true),'2027-01-02');
});
test('styled sheet applies numFmt and font-size based col width',()=>{
 const styles=parseStylesXml('<styleSheet><numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/></numFmts><fonts count="1"><font><sz val="10"/><name val="맑은 고딕"/></font></fonts><fills count="1"><fill><patternFill patternType="none"/></fill></fills><borders count="1"><border/></borders><cellXfs count="2"><xf fontId="0" fillId="0" borderId="0"/><xf fontId="0" fillId="0" borderId="0" numFmtId="164" applyNumberFormat="1"/></cellXfs></styleSheet>');
 const xml='<worksheet><cols><col min="1" max="1" width="20" customWidth="1"/><col min="2" max="2" width="30" customWidth="0"/></cols><sheetData><row r="1"><c r="A1" s="1"><v>46023</v></c><c r="B1"><v>59400</v></c></row></sheetData></worksheet>';
 const sh=parseWorksheetStyled(xml,[],styles,()=> '46023');
 assert.equal(sh.cells[0][0].text,'2026-01-01');
 assert.equal(sh.colWidthsPx[0],125); // 10pt 기본 글꼴 MDW 6: 20*6+5
 assert.ok((sh.colWidthsPx[1]??0)<70); // customWidth=0이면 기본 너비
});

test('한컴(x: 접두사) 미리보기 파싱: 공유문자열·셀·서식·병합 (v107M2)',()=>{
 const shared=parseSharedStrings('<x:sst count="2"><x:si><x:t>운영비 사용내역서</x:t></x:si><x:si><x:r><x:t>세현</x:t></x:r><x:r><x:t>유통</x:t></x:r></x:si></x:sst>');
 assert.deepEqual(shared,['운영비 사용내역서','세현유통']);
 const styles=parseStylesXml('<x:styleSheet><x:fonts count="1"><x:font><x:sz val="11"/><x:name val="맑은 고딕"/></x:font></x:fonts><x:fills count="1"><x:fill><x:patternFill patternType="none"/></x:fill></x:fills><x:borders count="1"><x:border/></x:borders><x:cellXfs count="1"><x:xf fontId="0" fillId="0" borderId="0"/></x:cellXfs></x:styleSheet>');
 assert.equal(styles[0].fontName,'맑은 고딕');
 const xml='<x:worksheet><x:sheetFormatPr defaultColWidth="9"/><x:cols><x:col min="1" max="1" width="20" customWidth="1"/></x:cols><x:sheetData><x:row r="1" ht="20"><x:c r="A1" s="0" t="s"><x:v>0</x:v></x:c></x:row><x:row r="2"><x:c r="A2" s="0" t="s"><x:v>1</x:v></x:c><x:c r="B2" s="0"><x:v>39250</x:v></x:c></x:row></x:sheetData><x:mergeCells count="1"><x:mergeCell ref="A1:B1"/></x:mergeCells></x:worksheet>';
 assert.deepEqual(parseWorksheetXml(xml,shared),[['운영비 사용내역서',''],['세현유통','39250']]);
 const sh=parseWorksheetStyled(xml,shared,styles);
 assert.equal(sh.cells[0][0].text,'운영비 사용내역서');
 assert.equal(sh.cells[0][0].colSpan,2);
 assert.equal(sh.cells[1][0].text,'세현유통');
 assert.ok((sh.colWidthsPx[0]??0)>0);
});
