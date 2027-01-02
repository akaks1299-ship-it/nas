import { isTeamFundingRow, type FacilityExpense } from './facility.ts';

/**
 * 회사 엑셀(법인카드 사용내역서) 생성 (v107M2)
 * - 기준 파일은 빈 양식이 아니라 NAS에 올려둔 가장 최근 실제 월별 파일
 *   '경남회관 법인카드 사용내역서(YYYY.MM).xlsx'다. 그 파일을 그대로 복사해
 *   제목 연월·구입내역 행·전월 이월금액만 바꾼다.
 * - 결재란 이름·소장 사인 이미지(drawing/media), 서식, 인쇄설정, 시트 구성,
 *   합계 수식은 원본 그대로 보존한다. 시트·메모·인쇄설정을 지우지 않는다.
 * - 팀운영비(지방) 시트: 그 달 팀운영비 지출만. 기타(지방) 시트: 기타+명절 식비.
 *   매월 1일 팀운영비 자동 행(음수 입금)은 넣지 않고, 이전 달 행 잔재는 비운다.
 * - 실제 파일은 한컴(HCell)에서 저장돼 태그에 x: 접두사가 붙어 있다
 *   (<x:c>, <x:row>, <x:si> 등). 접두사가 있든 없든 같은 방식으로 처리한다.
 * - 내역이 입력 행(15행)을 넘으면 같은 서식으로 행을 늘리고 아래 합계·사용요령·
 *   병합·인쇄영역을 함께 민다. 사인 이미지는 결재란(위쪽 행) anchor라 영향이 없다.
 */

const TEAM_SHEET = '팀운영비(지방)';
const OTHER_SHEET = '기타(지방)';
const FIRST_ROW = 12;
const TEMPLATE_ROWS = 15;
const LAST_TEMPLATE_ROW = FIRST_ROW + TEMPLATE_ROWS - 1; // 26

export interface ExpenseExcelRows {
  team: FacilityExpense[];
  other: FacilityExpense[];
}

/** 그 달 지출을 운영비 / 기타(+명절 식비)로 나눈다. 자동 행·휴지통·음수는 제외. */
export function splitExpenseRowsForExcel(rows: FacilityExpense[], ym: string): ExpenseExcelRows {
  const month = rows
    .filter((r) => !r.trashedAt && r.date.startsWith(ym) && r.amount > 0 && !isTeamFundingRow(r))
    .sort((a, b) => a.date.localeCompare(b.date) || a.vendor.localeCompare(b.vendor, 'ko'));
  return {
    team: month.filter((r) => r.category === '팀운영비'),
    other: month.filter((r) => r.category !== '팀운영비'),
  };
}

export function companyExpenseFileName(ym: string): string {
  const [y, m] = ym.split('-');
  return `경남회관 법인카드 사용내역서(${y}.${m}).xlsx`;
}

/** yyyy-mm-dd → 엑셀 날짜 일련번호 (1900 날짜 체계, 윤년 버그 포함) */
export function excelDateSerial(dateKey: string): number {
  const [y, m, d] = dateKey.split('-').map(Number);
  const utc = Date.UTC(y, m - 1, d);
  const epoch = Date.UTC(1899, 11, 31);
  const days = Math.round((utc - epoch) / 86400000);
  return days + (utc >= Date.UTC(1900, 2, 1) ? 1 : 0);
}

export interface CompanyExpenseNodeLike {
  id: string;
  name: string;
  type: string;
  parentId: string;
  isTrashed?: boolean;
}

const MONTHLY_FILE_RE = /^경남회관 법인카드 사용내역서\((\d{4})\.(\d{2})\)\.xlsx$/;

/**
 * NAS 파일 목록에서 가장 최근 실제 월별 파일을 찾는다.
 * 같은 달 파일이 여럿이면 경남지출결의서 폴더 아래에 있는 것을 우선한다.
 * 못 찾으면 null (호출 쪽에서 오류로 알리고 임의 양식을 만들지 않는다).
 */
export function findLatestCompanyExpenseNode<T extends CompanyExpenseNodeLike>(nodes: T[]): T | null {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const underExpenseFolder = (node: T): boolean => {
    let cur: T | undefined = node;
    for (let i = 0; cur && i < 20; i += 1) {
      if (cur.type === 'folder' && cur.name === '경남지출결의서') return true;
      cur = byId.get(cur.parentId) as T | undefined;
    }
    return false;
  };
  let best: { node: T; ym: string; preferred: boolean } | null = null;
  for (const node of nodes) {
    if (node.type !== 'file' || node.isTrashed) continue;
    const m = MONTHLY_FILE_RE.exec(node.name);
    if (!m) continue;
    const ym = `${m[1]}-${m[2]}`;
    const preferred = underExpenseFolder(node);
    if (!best || ym > best.ym || (ym === best.ym && preferred && !best.preferred)) {
      best = { node, ym, preferred };
    }
  }
  return best?.node ?? null;
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const unesc = (s: string) => s
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
// 태그 접두사(x: 등)를 허용하는 조각. 캡처 그룹이 접두사다.
const P = '([A-Za-z0-9]+:)?';

/** sharedStrings.xml을 읽고 새 문자열을 덧붙일 수 있게 한다. 접두사는 원본 그대로. */
class SharedStrings {
  private list: string[];
  private index = new Map<string, number>();
  private added = 0;
  private prefix: string;
  constructor(private xml: string) {
    this.prefix = new RegExp(`<${P}sst[\\s>]`).exec(xml)?.[1] ?? '';
    this.list = [...xml.matchAll(new RegExp(`<${P}si>([\\s\\S]*?)</${P}si>`, 'g'))].map((m) =>
      unesc([...m[2].matchAll(new RegExp(`<${P}t[^>]*>([\\s\\S]*?)</${P}t>`, 'g'))].map((t) => t[2]).join('')));
    this.list.forEach((s, i) => { if (!this.index.has(s)) this.index.set(s, i); });
  }
  id(text: string): number {
    const found = this.index.get(text);
    if (found !== undefined) return found;
    const id = this.list.length;
    this.list.push(text);
    this.index.set(text, id);
    this.added += 1;
    return id;
  }
  toXml(): string {
    if (this.added === 0) return this.xml;
    const p = this.prefix;
    const extra = this.list.slice(this.list.length - this.added)
      .map((s) => `<${p}si><${p}t xml:space="preserve">${esc(s)}</${p}t></${p}si>`).join('');
    let out = this.xml.replace(`</${p}sst>`, `${extra}</${p}sst>`);
    out = out.replace(new RegExp(`<${p}sst([^>]*)>`), (_m, attrs: string) => {
      const set = (name: string, value: number) => {
        attrs = new RegExp(`\\s${name}="\\d+"`).test(attrs)
          ? attrs.replace(new RegExp(`(\\s${name}=")\\d+(")`), `$1${value}$2`)
          : `${attrs} ${name}="${value}"`;
      };
      const count = Number(/count="(\d+)"/.exec(attrs)?.[1] ?? this.list.length - this.added);
      set('count', count + this.added);
      set('uniqueCount', this.list.length);
      return `<${p}sst${attrs}>`;
    });
    return out;
  }
}

/**
 * 셀 하나의 값만 바꾼다. 태그 접두사·서식(s 속성 등 기존 속성)은 그대로 두고
 * t 속성만 값 종류에 맞게 바꾼다. opts가 비면 빈 칸으로 비운다.
 */
function setCell(xml: string, ref: string, opts: { t?: string; v?: string; f?: string }): string {
  const re = new RegExp(`<${P}c r="${ref}"([^>]*?)(/>|>([\\s\\S]*?)</${P}c>)`);
  const m = re.exec(xml);
  if (!m) throw new Error(`기준 파일에서 ${ref} 칸을 찾지 못했습니다.`);
  const p = m[1] ?? '';
  const attrs = m[2].replace(/\st="[^"]*"/, '') + (opts.t ? ` t="${opts.t}"` : '');
  const inner = `${opts.f ? `<${p}f>${esc(opts.f)}</${p}f>` : ''}${opts.v !== undefined ? `<${p}v>${esc(opts.v)}</${p}v>` : ''}`;
  return xml.replace(re, inner ? `<${p}c r="${ref}"${attrs}>${inner}</${p}c>` : `<${p}c r="${ref}"${attrs}/>`);
}

/** 수식 셀의 캐시값만 바꾼다. 수식 글자는 원본 그대로 둔다. */
function setFormulaCache(xml: string, ref: string, value: number): string {
  const re = new RegExp(`(<${P}c r="${ref}"[^>]*><${P}f>[\\s\\S]*?</${P}f><${P}v>)[\\s\\S]*?(</${P}v>)`);
  if (!re.test(xml)) throw new Error(`기준 파일에서 ${ref} 합계 칸을 찾지 못했습니다.`);
  // 캡처 그룹: 1=여는 부분 전체, 6=닫는 </v> 전체 (사이에 접두사 그룹들)
  return xml.replace(re, (...args: string[]) => `${args[1]}${value}${args[6]}`);
}

function cellNumber(xml: string, ref: string): number {
  const m = new RegExp(`<${P}c r="${ref}"[^>]*>(?:<${P}f>[\\s\\S]*?</${P}f>)?<${P}v>([\\s\\S]*?)</${P}v>`).exec(xml);
  const n = Number(m?.[5]); // 캡처 그룹 1~4는 태그 접두사, 5가 값
  return isFinite(n) ? n : 0;
}

function shiftRef(ref: string, extra: number): string {
  return ref.replace(/(\$?)([A-Z]+)(\$?)(\d+)/g, (whole, d1, col, d2, row) =>
    Number(row) > LAST_TEMPLATE_ROW ? `${d1}${col}${d2}${Number(row) + extra}` : whole);
}

/**
 * 입력 행이 15행을 넘으면 행을 늘린다.
 * 마지막 입력 행(26행, 아래 테두리 굵음)은 맨 아래로 밀고,
 * 그 앞 행(25행) 서식을 복제해 새 행을 끼운다.
 * 사인 이미지는 결재란(1~5행) anchor라 이 이동과 무관하다.
 */
function expandRows(xml: string, extra: number): string {
  if (extra <= 0) return xml;
  const rowRe = (r: number) => new RegExp(`<${P}row r="${r}"[^>]*>[\\s\\S]*?</${P}row>`);
  const templateMatch = rowRe(LAST_TEMPLATE_ROW - 1).exec(xml);
  if (!templateMatch) throw new Error('기준 파일 입력 행을 찾지 못했습니다.');
  const templateRow = templateMatch[0];
  const p = templateMatch[1] ?? '';
  const newRows = Array.from({ length: extra }, (_, i) => {
    const r = LAST_TEMPLATE_ROW + i;
    return templateRow
      .replace(`<${p}row r="${LAST_TEMPLATE_ROW - 1}"`, `<${p}row r="${r}"`)
      .replace(new RegExp(`r="([A-Z]+)${LAST_TEMPLATE_ROW - 1}"`, 'g'), `r="$1${r}"`)
      .replace(new RegExp(`<${P}c r="A\\d+"([^>]*)>[\\s\\S]*?</${P}c>`),
        (_m, cp: string, attrs: string) => `<${cp ?? ''}c r="A${r}"${attrs.replace(/\st="[^"]*"/, '')}><${cp ?? ''}v>${TEMPLATE_ROWS + i}</${cp ?? ''}v></${cp ?? ''}c>`);
  }).join('');
  // 27행부터 아래 행들을 extra만큼 밀기 (큰 행부터 바꿔 겹치지 않게)
  const rowNums = [...xml.matchAll(new RegExp(`<${P}row r="(\\d+)"`, 'g'))].map((m) => Number(m[2]))
    .filter((r) => r > LAST_TEMPLATE_ROW).sort((a, b) => b - a);
  for (const r of rowNums) {
    xml = xml.replace(rowRe(r), (rowXml) => rowXml
      .replace(`<${p}row r="${r}"`, `<${p}row r="${r + extra}"`)
      .replace(new RegExp(`r="([A-Z]+)${r}"`, 'g'), `r="$1${r + extra}"`)
      .replace(new RegExp(`<${P}f>([^<]*)</${P}f>`, 'g'),
        (_m, fp: string, f: string) => `<${fp ?? ''}f>${shiftRef(f, extra)}</${fp ?? ''}f>`));
  }
  // 마지막 입력 행을 새 맨 아래로 이동하고 번호를 고친다
  const lastRow = rowRe(LAST_TEMPLATE_ROW).exec(xml)?.[0];
  if (!lastRow) throw new Error('기준 파일 입력 행을 찾지 못했습니다.');
  const movedLast = lastRow
    .replace(`<${p}row r="${LAST_TEMPLATE_ROW}"`, `<${p}row r="${LAST_TEMPLATE_ROW + extra}"`)
    .replace(new RegExp(`r="([A-Z]+)${LAST_TEMPLATE_ROW}"`, 'g'), `r="$1${LAST_TEMPLATE_ROW + extra}"`)
    .replace(new RegExp(`<${P}c r="A\\d+"([^>]*?)(?:/>|>[\\s\\S]*?</${P}c>)`),
      (_m, cp: string, attrs: string) => `<${cp ?? ''}c r="A${LAST_TEMPLATE_ROW + extra}"${attrs.replace(/\st="[^"]*"/, '')}><${cp ?? ''}v>${TEMPLATE_ROWS + extra}</${cp ?? ''}v></${cp ?? ''}c>`);
  xml = xml.replace(rowRe(LAST_TEMPLATE_ROW), `${newRows}${movedLast}`);
  // 병합: 27행 아래는 밀고, 새 입력 행 병합을 추가
  xml = xml.replace(new RegExp(`<${P}mergeCell ref="([^"]+)"/>`, 'g'),
    (_m, mp: string, ref: string) => `<${mp ?? ''}mergeCell ref="${shiftRef(ref, extra)}"/>`);
  const newMerges = Array.from({ length: extra }, (_, i) => {
    const r = LAST_TEMPLATE_ROW + i;
    return `<${p}mergeCell ref="D${r}:E${r}"/><${p}mergeCell ref="F${r}:H${r}"/><${p}mergeCell ref="I${r}:J${r}"/>`;
  }).join('');
  xml = xml.replace(new RegExp(`<${P}mergeCells count="(\\d+)">`),
    (_m, mp: string, n: string) => `<${mp ?? ''}mergeCells count="${Number(n) + extra * 3}">`);
  xml = xml.replace(`</${p}mergeCells>`, `${newMerges}</${p}mergeCells>`);
  // 합계 수식 범위와 dimension
  xml = xml.replace(`SUM(I${FIRST_ROW}:J${LAST_TEMPLATE_ROW})`, `SUM(I${FIRST_ROW}:J${LAST_TEMPLATE_ROW + extra})`);
  xml = xml.replace(new RegExp(`<${P}dimension ref="([A-Z]+\\d+):([A-Z]+)(\\d+)"/>`),
    (_m, dp: string, from: string, col: string, row: string) =>
      `<${dp ?? ''}dimension ref="${from}:${col}${Number(row) + extra}"/>`);
  return xml;
}

function fillSheet(
  xml: string,
  shared: SharedStrings,
  opts: { ym: string; rows: FacilityExpense[]; team: boolean; carryover: number },
): { xml: string; extra: number } {
  const [y, m] = opts.ym.split('-').map(Number);
  const extra = Math.max(0, opts.rows.length - TEMPLATE_ROWS);
  // 한도금액 계산용 월한도는 원본 F8 값을 그대로 쓴다 (기준 구역은 안 바꾼다).
  const monthlyLimit = opts.team ? cellNumber(xml, 'F8') : 0;
  xml = expandRows(xml, extra);
  // 바꾸는 건 제목 연월과 (팀운영비 시트) 전월 이월금액뿐이다.
  xml = setCell(xml, 'A2', { t: 's', v: String(shared.id(`${y}년  ${String(m).padStart(2, '0')}월`)) });
  if (opts.team) {
    xml = setCell(xml, 'H8', { v: String(Math.trunc(opts.carryover)) });
  }
  const totalRows = TEMPLATE_ROWS + extra;
  for (let i = 0; i < totalRows; i += 1) {
    const row = FIRST_ROW + i;
    const r = opts.rows[i];
    if (r) {
      xml = setCell(xml, `B${row}`, { v: String(excelDateSerial(r.date)) });
      xml = setCell(xml, `C${row}`, { t: 's', v: String(shared.id(r.vendor)) });
      xml = setCell(xml, `D${row}`, { t: 's', v: String(shared.id(r.item)) });
      xml = setCell(xml, `F${row}`, { t: 's', v: String(shared.id(r.purpose)) });
      xml = setCell(xml, `I${row}`, { v: String(Math.trunc(r.amount)) });
    } else {
      // 이전 달 행 잔재 비우기 (번호 칸 A는 양식 그대로 둔다)
      for (const col of ['B', 'C', 'D', 'F', 'I']) xml = setCell(xml, `${col}${row}`, {});
    }
    // 병합된 옆 칸(E·G·H·J)에 이전 달 값이 남아 있으면 비운다.
    for (const col of ['E', 'G', 'H', 'J']) xml = setCell(xml, `${col}${row}`, {});
  }
  // 합계 캐시값만 맞춘다. 수식 글자는 원본 그대로다.
  const total = opts.rows.reduce((s, r) => s + Math.trunc(r.amount), 0);
  const totalRow = LAST_TEMPLATE_ROW + 1 + extra;
  xml = setFormulaCache(xml, `H${totalRow}`, total);
  if (opts.team) {
    const limit = monthlyLimit + Math.trunc(opts.carryover);
    xml = setFormulaCache(xml, `H${totalRow + 1}`, limit);
    xml = setFormulaCache(xml, `H${totalRow + 2}`, limit - total);
  }
  return { xml, extra };
}

const normalizeTarget = (target: string) =>
  target.startsWith('/') ? target.slice(1) : target.startsWith('xl/') ? target : `xl/${target.replace(/^\.\//, '')}`;

/**
 * 기준 파일(가장 최근 실제 월별 파일)을 복사해 그 달 내역을 채운 엑셀을 만든다.
 * 팀운영비(지방)·기타(지방) 시트가 없으면 오류를 던진다 (멋대로 만들지 않음).
 * 시트·결재란·사인 이미지·인쇄설정은 원본 그대로 보존한다.
 */
export async function buildCompanyExpenseWorkbook(
  base: ArrayBuffer | Uint8Array,
  opts: { ym: string; rows: FacilityExpense[]; carryover: number },
): Promise<Uint8Array> {
  // JSZip은 버튼을 눌렀을 때만 불러와 초기 번들에서 분리한다.
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(base);
  const readText = async (path: string) => {
    const file = zip.file(path);
    if (!file) throw new Error(`기준 파일 안에 ${path}가 없습니다.`);
    return file.async('string');
  };
  const workbook = await readText('xl/workbook.xml');
  const workbookRels = await readText('xl/_rels/workbook.xml.rels');
  const shared = new SharedStrings(await readText('xl/sharedStrings.xml'));

  const relTargets = new Map(
    [...workbookRels.matchAll(/<Relationship Id="([^"]+)"[^>]*Target="([^"]+)"/g)]
      .map((m) => [m[1], normalizeTarget(m[2])]),
  );
  const sheets = [...workbook.matchAll(new RegExp(`<${P}sheet name="([^"]+)"[^>]*r:id="([^"]+)"/>`, 'g'))]
    .map((m) => ({ name: unesc(m[2]), rid: m[3], path: relTargets.get(m[3]) ?? '' }));
  const teamSheet = sheets.find((s) => s.name === TEAM_SHEET);
  const otherSheet = sheets.find((s) => s.name === OTHER_SHEET);
  if (!teamSheet || !otherSheet) {
    throw new Error(`기준 파일에 ${TEAM_SHEET}·${OTHER_SHEET} 시트가 없습니다. NAS 월별 파일을 확인해 주세요.`);
  }
  const split = splitExpenseRowsForExcel(opts.rows, opts.ym);
  const extras = new Map<string, number>();

  for (const [sheet, rows, team] of [
    [teamSheet, split.team, true],
    [otherSheet, split.other, false],
  ] as const) {
    const filled = fillSheet(await readText(sheet.path), shared, {
      ym: opts.ym, rows, team, carryover: opts.carryover,
    });
    extras.set(sheet.name, filled.extra);
    zip.file(sheet.path, filled.xml);
  }

  // 행을 늘린 경우에만 인쇄영역 끝 행을 민다. 그 외 workbook.xml은 원본 그대로.
  if ([...extras.values()].some((e) => e > 0)) {
    const updated = workbook.replace(
      new RegExp(`(<${P}definedName name="_xlnm\\.Print_Area" localSheetId="\\d+">'?([^'!<]+)'?!\\$A\\$1:\\$J\\$)(\\d+)(</${P}definedName>)`, 'g'),
      (whole, head: string, _p1: string, sheetName: string, endRow: string, tail: string) => {
        const extra = extras.get(unesc(sheetName)) ?? 0;
        return extra > 0 ? `${head}${Number(endRow) + extra}${tail}` : whole;
      },
    );
    zip.file('xl/workbook.xml', updated);
  }
  zip.file('xl/sharedStrings.xml', shared.toXml());
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
