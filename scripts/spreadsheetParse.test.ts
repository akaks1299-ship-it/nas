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
