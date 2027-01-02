import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import {
  buildCompanyExpenseWorkbook,
  companyExpenseFileName,
  excelDateSerial,
  findLatestCompanyExpenseNode,
  splitExpenseRowsForExcel,
} from '../src/lib/expenseExcel.ts';
import type { FacilityExpense } from '../src/lib/facility.ts';

const row = (p: Partial<FacilityExpense>): FacilityExpense => ({
  id: Math.random().toString(36), date: '2026-12-02', vendor: '가게', item: '품목',
  purpose: '목적', amount: 1000, category: '팀운영비', note: '', source: 'manual', notionId: '',
  ...p,
});

test('엑셀 행 분리: 팀운영비 / 기타+명절, 자동 행·휴지통·다른 달 제외 (v107M2)', () => {
  const rows = [
    row({ date: '2026-12-01', vendor: '매월 1일 팀운영비', amount: -175000, source: 'auto' }),
    row({ date: '2026-12-03', vendor: '운영비 가게', amount: 39250 }),
    row({ date: '2026-12-02', vendor: '기타 가게', amount: 59400, category: '기타' }),
    row({ date: '2026-12-04', vendor: '명절 가게', amount: 50000, category: '명절 식비' }),
    row({ date: '2026-12-05', vendor: '지운 가게', amount: 1, trashedAt: '2026-12-06' }),
    row({ date: '2026-11-30', vendor: '지난달 가게', amount: 1 }),
  ];
  const split = splitExpenseRowsForExcel(rows, '2026-12');
  assert.deepEqual(split.team.map((r) => r.vendor), ['운영비 가게']);
  assert.deepEqual(split.other.map((r) => r.vendor), ['기타 가게', '명절 가게']);
});

test('엑셀 날짜 일련번호와 파일 이름 (v107M2)', () => {
  assert.equal(excelDateSerial('2026-12-02'), 46358);
  assert.equal(excelDateSerial('2026-12-30'), 46386);
  assert.equal(companyExpenseFileName('2027-01'), '경남회관 법인카드 사용내역서(2027.01).xlsx');
});

function sheetXml(team: boolean): string {
  const rows: string[] = [];
  const cell = (ref: string, inner = '', attrs = '') => `<c r="${ref}" s="1"${attrs}>${inner}</c>`;
  rows.push(`<row r="2">${cell('A2', '<v>0</v>', ' t="s"')}</row>`);
  rows.push(`<row r="3">${cell('A3', '<v>0</v>', ' t="s"')}</row>`);
  rows.push(`<row r="8">${cell('A8', '<f>A3</f><v>경남무역회관</v>', ' t="str"')}${team
    ? `${cell('D8', '<v>5</v>')}${cell('E8', '<v>35000</v>')}${cell('F8', '<f>D8*E8</f><v>175000</v>')}${cell('H8', '<v>111</v>')}` : ''}</row>`);
  for (let r = 12; r <= 26; r += 1) {
    // 이전 달 잔재: 첫 행에 옛 값, 병합 옆 칸(E)에도 옛 값
    const old = r === 12 ? '<v>46000</v>' : '';
    const oldS = r === 12 ? ' t="s"' : '';
    rows.push(`<row r="${r}">${cell(`A${r}`, `<v>${r - 11}</v>`)}${cell(`B${r}`, old)}${cell(`C${r}`, r === 12 ? '<v>0</v>' : '', oldS)}${cell(`D${r}`)}${cell(`E${r}`, r === 12 ? '<v>0</v>' : '', oldS)}${cell(`F${r}`)}${cell(`G${r}`)}${cell(`H${r}`)}${cell(`I${r}`, r === 12 ? '<v>999</v>' : '')}${cell(`J${r}`)}</row>`);
  }
  rows.push(`<row r="27">${cell('H27', '<f>SUM(I12:J26)</f><v>0</v>')}</row>`);
  if (team) {
    rows.push(`<row r="28">${cell('H28', '<f>F8+H8</f><v>0</v>')}</row>`);
    rows.push(`<row r="29">${cell('H29', '<f>H28-H27</f><v>0</v>')}</row>`);
  }
  const merges = Array.from({ length: 15 }, (_, i) => 12 + i)
    .map((r) => `<mergeCell ref="D${r}:E${r}"/><mergeCell ref="F${r}:H${r}"/><mergeCell ref="I${r}:J${r}"/>`).join('');
  return `<?xml version="1.0"?><worksheet><dimension ref="A1:J${team ? 37 : 36}"/><sheetData>${rows.join('')}</sheetData>`
    + `<mergeCells count="45">${merges}</mergeCells></worksheet>`;
}

async function templateBytes(): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types>'
    + '<Override PartName="/xl/workbook.xml" ContentType="x"/>'
    + '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="x"/>'
    + '<Override PartName="/xl/worksheets/sheet2.xml" ContentType="x"/>'
    + '<Override PartName="/xl/worksheets/sheet3.xml" ContentType="x"/>'
    + '<Override PartName="/xl/calcChain.xml" ContentType="x"/></Types>');
  zip.file('xl/workbook.xml', '<?xml version="1.0"?><workbook xmlns:r="urn:r"><sheets>'
    + '<sheet name="업무추진비(지방)" sheetId="1" r:id="rId1"/>'
    + '<sheet name="팀운영비(지방)" sheetId="2" r:id="rId2"/>'
    + '<sheet name="기타(지방)" sheetId="3" r:id="rId3"/></sheets>'
    + '<definedNames><definedName name="_xlnm.Print_Area" localSheetId="1">\'팀운영비(지방)\'!$A$1:$J$37</definedName>'
    + '<definedName name="_xlnm.Print_Area" localSheetId="2">\'기타(지방)\'!$A$1:$J$36</definedName></definedNames>'
    + '<calcPr calcId="1"/></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<?xml version="1.0"?><Relationships>'
    + '<Relationship Id="rId1" Target="worksheets/sheet1.xml"/>'
    + '<Relationship Id="rId2" Target="worksheets/sheet2.xml"/>'
    + '<Relationship Id="rId3" Target="worksheets/sheet3.xml"/>'
    + '<Relationship Id="rId4" Target="calcChain.xml"/></Relationships>');
  zip.file('xl/sharedStrings.xml', '<?xml version="1.0"?><sst count="1" uniqueCount="1"><si><t>옛제목</t></si></sst>');
  zip.file('xl/drawings/drawing1.xml', '<xdr:wsDr><xdr:twoCellAnchor><xdr:from><xdr:col>7</xdr:col><xdr:row>1</xdr:row></xdr:from><xdr:to><xdr:col>7</xdr:col><xdr:row>3</xdr:row></xdr:to></xdr:twoCellAnchor></xdr:wsDr>');
  zip.file('xl/media/image1.jpeg', new Uint8Array([0xff, 0xd8, 1, 2, 3]));
  zip.file('xl/worksheets/sheet1.xml', sheetXml(false));
  zip.file('xl/worksheets/sheet2.xml', sheetXml(true));
  zip.file('xl/worksheets/sheet3.xml', sheetXml(false));
  zip.file('xl/calcChain.xml', '<calcChain/>');
  return zip.generateAsync({ type: 'uint8array' });
}

test('실제 파일 복사 생성: 시트·사인·수식 보존, 값·합계·이월만 교체 (v107M2)', async () => {
  const rows = [
    row({ date: '2026-12-02', vendor: '세현유통', item: '간식, 음료', purpose: '직원 간식', amount: 39250 }),
    row({ date: '2026-12-28', vendor: '동화유통', item: '생수', purpose: '음료', amount: 59400, category: '기타' }),
    row({ date: '2026-12-29', vendor: '명절상회', item: '선물', purpose: '명절', amount: 50000, category: '명절 식비' }),
  ];
  const out = await buildCompanyExpenseWorkbook(await templateBytes(), {
    ym: '2026-12', rows, carryover: 9500,
  });
  const zip = await JSZip.loadAsync(out);
  // 원본 구성 그대로: 다른 시트·calcChain·사인 drawing/media가 지워지지 않는다
  assert.ok(zip.file('xl/worksheets/sheet1.xml'));
  assert.ok(zip.file('xl/calcChain.xml'));
  assert.ok(zip.file('xl/drawings/drawing1.xml'));
  assert.deepEqual([...await zip.file('xl/media/image1.jpeg')!.async('uint8array')], [0xff, 0xd8, 1, 2, 3]);
  const workbook = await zip.file('xl/workbook.xml')!.async('string');
  assert.ok(workbook.includes('업무추진비'));
  assert.ok(!workbook.includes('fullCalcOnLoad'));
  assert.ok(workbook.includes("팀운영비(지방)'!$A$1:$J$37")); // 인쇄영역 그대로
  const team = await zip.file('xl/worksheets/sheet2.xml')!.async('string');
  // 기준 구역은 원본 그대로, 전월 이월만 교체
  assert.ok(team.includes('<c r="D8" s="1"><v>5</v></c>'));
  assert.ok(team.includes('<c r="E8" s="1"><v>35000</v></c>'));
  assert.ok(team.includes('<c r="F8" s="1"><f>D8*E8</f><v>175000</v></c>'));
  assert.ok(team.includes('<c r="H8" s="1"><v>9500</v></c>'));
  assert.ok(team.includes('<c r="B12" s="1"><v>46358</v></c>'));
  assert.ok(team.includes('<c r="I12" s="1"><v>39250</v></c>'));
  // 이전 달 잔재(병합 옆 칸 E12, 안 쓰는 행)가 비워진다
  assert.ok(team.includes('<c r="E12" s="1"/>'));
  assert.ok(team.includes('<c r="B13" s="1"/>'));
  assert.ok(!team.includes('<v>46000</v>'));
  assert.ok(!team.includes('<v>999</v>'));
  // 합계 수식 글자는 그대로, 캐시값만 교체
  assert.ok(team.includes('<f>SUM(I12:J26)</f><v>39250</v>'));
  assert.ok(team.includes('<f>F8+H8</f><v>184500</v>'));
  assert.ok(team.includes('<f>H28-H27</f><v>145250</v>'));
  const other = await zip.file('xl/worksheets/sheet3.xml')!.async('string');
  assert.ok(other.includes('<v>59400</v>'));
  assert.ok(other.includes('<v>50000</v>'));
  assert.ok(other.includes('<f>SUM(I12:J26)</f><v>109400</v>'));
  const shared = await zip.file('xl/sharedStrings.xml')!.async('string');
  for (const text of ['2026년  12월', '세현유통', '동화유통', '명절상회']) {
    assert.ok(shared.includes(text), text);
  }
});

test('기준 파일 찾기: 가장 최근 월별 파일, 경남지출결의서 아래 우선 (v107M2)', () => {
  const node = (id: string, name: string, type: string, parentId: string, isTrashed = false) =>
    ({ id, name, type, parentId, isTrashed });
  const nodes = [
    node('root', '전체 파일', 'folder', ''),
    node('exp', '경남지출결의서', 'folder', 'root'),
    node('op', '운영비 사용내역', 'folder', 'exp'),
    node('y26', '경남회관 법인카드 사용내역서(2026)', 'folder', 'op'),
    node('nov', '경남회관 법인카드 사용내역서(2026.11).xlsx', 'file', 'y26'),
    node('dec', '경남회관 법인카드 사용내역서(2026.12).xlsx', 'file', 'y26'),
    node('decCopy', '경남회관 법인카드 사용내역서(2026.12).xlsx', 'file', 'root'),
    node('janTrash', '경남회관 법인카드 사용내역서(2027.01).xlsx', 'file', 'y26', true),
    node('form', '법인카드 사용내역서 양식.xlsx', 'file', 'exp'),
  ];
  assert.equal(findLatestCompanyExpenseNode(nodes)?.id, 'dec');
  assert.equal(findLatestCompanyExpenseNode([node('form', '법인카드 사용내역서 양식.xlsx', 'file', 'exp')]), null);
});

test('15행 초과: 행을 늘리고 합계 범위·번호를 맞춘다 (v107M2)', async () => {
  const rows = Array.from({ length: 18 }, (_, i) => row({
    date: `2026-12-${String(i + 1).padStart(2, '0')}`, vendor: `가게${i + 1}`, amount: 1000,
  }));
  const out = await buildCompanyExpenseWorkbook(await templateBytes(), {
    ym: '2026-12', rows, carryover: 0,
  });
  const zip = await JSZip.loadAsync(out);
  const team = await zip.file('xl/worksheets/sheet2.xml')!.async('string');
  assert.ok(team.includes('<row r="29">'));
  assert.ok(team.includes('<c r="A29" s="1"><v>18</v></c>'));
  assert.ok(team.includes('<f>SUM(I12:J29)</f><v>18000</v>'));
  assert.ok(team.includes('<f>H31-H30</f>'));
  assert.ok(team.includes('ref="D26:E26"'));
  assert.ok(team.includes('ref="D28:E28"'));
  const workbook = await zip.file('xl/workbook.xml')!.async('string');
  assert.ok(workbook.includes("팀운영비(지방)'!$A$1:$J$40"));
});

test('한컴(x: 접두사) 실제 파일: 접두사 유지하며 값만 교체, 사인 보존 (v107M2)', async () => {
  const base = await JSZip.loadAsync(await templateBytes());
  const prefixTags = (xml: string, tags: string[]) => tags.reduce((out, tag) =>
    out.replace(new RegExp(`<(/?)${tag}(?=[\\s/>])`, 'g'), `<$1x:${tag}`), xml);
  for (const path of ['xl/workbook.xml', 'xl/sharedStrings.xml',
    'xl/worksheets/sheet2.xml', 'xl/worksheets/sheet3.xml']) {
    const xml = await base.file(path)!.async('string');
    base.file(path, prefixTags(xml,
      ['workbook', 'sheets', 'sheet', 'definedNames', 'definedName', 'calcPr',
        'sst', 'si', 't', 'worksheet', 'dimension', 'sheetData', 'row', 'c', 'v', 'f',
        'mergeCells', 'mergeCell']));
  }
  const rows = [
    row({ date: '2027-01-05', vendor: '새가게', item: '품목', purpose: '목적', amount: 12345 }),
    row({ date: '2027-01-06', vendor: '기타가게', item: '생수', purpose: '음료', amount: 59400, category: '기타' }),
  ];
  const out = await buildCompanyExpenseWorkbook(
    await base.generateAsync({ type: 'uint8array' }),
    { ym: '2027-01', rows, carryover: 670 },
  );
  const zip = await JSZip.loadAsync(out);
  const team = await zip.file('xl/worksheets/sheet2.xml')!.async('string');
  assert.ok(team.includes('<x:c r="H8" s="1"><x:v>670</x:v></x:c>'));
  assert.ok(team.includes('<x:c r="I12" s="1"><x:v>12345</x:v></x:c>'));
  assert.ok(team.includes('<x:c r="E12" s="1"/>')); // 잔재 비움
  assert.ok(team.includes('<x:f>SUM(I12:J26)</x:f><x:v>12345</x:v>'));
  assert.ok(team.includes('<x:f>F8+H8</x:f><x:v>175670</x:v>'));
  const shared = await zip.file('xl/sharedStrings.xml')!.async('string');
  assert.ok(shared.includes('<x:si><x:t xml:space="preserve">2027년  01월</x:t></x:si>'));
  assert.ok(shared.includes('새가게'));
  assert.ok(/^<\?xml version="1\.0"\?><x:sst count="8" uniqueCount="8">/.test(shared), shared.slice(0, 80));
  assert.deepEqual([...await zip.file('xl/media/image1.jpeg')!.async('uint8array')], [0xff, 0xd8, 1, 2, 3]);
  assert.ok(zip.file('xl/drawings/drawing1.xml'));
});
