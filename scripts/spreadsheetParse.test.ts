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
