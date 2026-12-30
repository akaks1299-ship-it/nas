/**
 * 시설관리 일일업무 — 날짜·당직 순환·템플릿 순수 로직
 *
 * - 일일업무 문서는 날짜(yyyy-mm-dd)를 문서 ID로 써서 하루에 하나만 생긴다.
 * - 당직은 기준일(dutyBaseDate)에 기준 순번(dutyBaseIndex)인 사람이 서고,
 *   하루씩 순서대로 돌아간다. 기준일 이전 날짜도 같은 규칙으로 계산한다.
 * - 템플릿의 {날짜} {요일} {당직} 자리는 자동 생성 때 채워진다.
 */

export interface FacilitySettings {
  template: string;
  dutyNames: string[];
  dutyBaseDate: string; // yyyy-mm-dd
  dutyBaseIndex: number;
}

export const DEFAULT_FACILITY_SETTINGS: FacilitySettings = {
  template: [
    '■ 일일업무 ({날짜} {요일})',
    '당직: {당직}',
    '',
    '1. 점검',
    '- ',
    '',
    '2. 작업',
    '- ',
    '',
    '3. 특이사항',
    '- ',
  ].join('\n'),
  // 순환 순서: 장과장 → 장주임 → 차도범 → 진과장
  dutyNames: ['장과장', '장주임', '차도범', '진과장'],
  // 2026-12-30은 차도범(순번 2) 당직
  dutyBaseDate: '2026-12-30',
  dutyBaseIndex: 2,
};

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

/** Date → yyyy-mm-dd (로컬 시간 기준) */
export function toDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function todayKey(now = new Date()): string {
  return toDateKey(now);
}

/** yyyy-mm-dd → 로컬 자정 Date. 형식이 틀리면 null */
export function parseDateKey(key: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  // 2026-02-30 같은 넘침 날짜는 거부
  if (toDateKey(date) !== key) return null;
  return date;
}

export function isValidDateKey(key: string): boolean {
  return parseDateKey(key) !== null;
}

/** 날짜 키에 일수를 더한다 (음수 가능) */
export function addDaysKey(key: string, days: number): string {
  const date = parseDateKey(key) ?? new Date();
  date.setDate(date.getDate() + days);
  return toDateKey(date);
}

export function weekdayLabel(key: string): string {
  const date = parseDateKey(key);
  return date ? WEEKDAYS[date.getDay()] : '';
}

/** "12월 30일 (수)" */
export function formatDateLabel(key: string): string {
  const date = parseDateKey(key);
  if (!date) return key;
  return `${date.getMonth() + 1}월 ${date.getDate()}일 (${WEEKDAYS[date.getDay()]})`;
}

/** 두 날짜 키 사이 일수 차이 (a - b) */
export function diffDays(a: string, b: string): number {
  const da = parseDateKey(a);
  const db = parseDateKey(b);
  if (!da || !db) return 0;
  // DST 영향을 피하려고 UTC 자정으로 환산해 나눈다.
  const utcA = Date.UTC(da.getFullYear(), da.getMonth(), da.getDate());
  const utcB = Date.UTC(db.getFullYear(), db.getMonth(), db.getDate());
  return Math.round((utcA - utcB) / 86400000);
}

/** 해당 날짜의 당직자 이름. 이름 목록이 비면 빈 문자열 */
export function dutyForDate(key: string, settings: FacilitySettings): string {
  const names = settings.dutyNames.map((n) => n.trim()).filter(Boolean);
  if (names.length === 0) return '';
  const offset = diffDays(key, settings.dutyBaseDate);
  const index = ((settings.dutyBaseIndex + offset) % names.length + names.length) % names.length;
  return names[index];
}

/** 템플릿 자리표시자를 채운다 */
export function renderTemplate(template: string, key: string, duty: string): string {
  return template
    .replaceAll('{날짜}', formatDateLabel(key))
    .replaceAll('{요일}', weekdayLabel(key))
    .replaceAll('{당직}', duty);
}

/** Firestore에서 읽은 설정을 안전한 값으로 정규화한다 */
export function normalizeSettings(raw: unknown): FacilitySettings {
  const data = (raw ?? {}) as Partial<FacilitySettings>;
  const dutyNames = Array.isArray(data.dutyNames)
    ? data.dutyNames.filter((n): n is string => typeof n === 'string').slice(0, 12)
    : [];
  return {
    template:
      typeof data.template === 'string' && data.template.length <= 10000
        ? data.template
        : DEFAULT_FACILITY_SETTINGS.template,
    dutyNames: dutyNames.length > 0 ? dutyNames : [...DEFAULT_FACILITY_SETTINGS.dutyNames],
    dutyBaseDate:
      typeof data.dutyBaseDate === 'string' && isValidDateKey(data.dutyBaseDate)
        ? data.dutyBaseDate
        : DEFAULT_FACILITY_SETTINGS.dutyBaseDate,
    dutyBaseIndex:
      typeof data.dutyBaseIndex === 'number' && Number.isFinite(data.dutyBaseIndex)
        ? Math.trunc(data.dutyBaseIndex)
        : DEFAULT_FACILITY_SETTINGS.dutyBaseIndex,
  };
}

/** 달력 한 달치 날짜 키 목록 (앞뒤 빈칸은 null) */
export function calendarCells(year: number, monthIndex: number): (string | null)[] {
  const first = new Date(year, monthIndex, 1);
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const cells: (string | null)[] = [];
  for (let i = 0; i < first.getDay(); i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(toDateKey(new Date(year, monthIndex, d)));
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

/**
 * 시설관리 카드 (v51)
 * ------------------------------------------------------------------
 * 카드 하나 = NAS 폴더 하나. 데이터 구조:
 *   workspaces/{id}/facilityCards/{cardId}
 *   { date:'yyyy-mm-dd', title, folderId, text, done, order,
 *     source:'manual'|'workPhoto'|'plan', createdBy, updatedBy,
 *     createdAt, updatedAt }
 *
 * - 카드 만들 때 폴더는 만들지 않는다. folderId 는 기존 폴더를 골라 연결할 때만 채운다.
 * - 오늘 작업사진 폴더(일일작업/월/{일}일 …)는 카드 문서가 없어도
 *   카드로 자동 표시되고, 완료/순서/글을 건드리면 그때 문서가 생긴다.
 * - 정렬: 미완료 먼저(order 오름차순), 완료는 아래로.
 */
export type FacilityCardSource = 'manual' | 'workPhoto' | 'plan' | 'notion' | 'template';

export interface FacilityCard {
  id: string;
  date: string;
  title: string;
  folderId: string;
  text: string;
  done: boolean;
  order: number;
  source: FacilityCardSource;
  category?: FacilityCategory;
  kind?: FacilityKind;
  notionId?: string;
  templateId?: string;
  /** 폴더에서 자동 표시된 카드(아직 문서 없음) */
  auto?: boolean;
}

export function sortCards<T extends Pick<FacilityCard, 'done' | 'order' | 'title'>>(cards: T[]): T[] {
  return [...cards].sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1; // 완료는 아래로
    if (a.order !== b.order) return a.order - b.order;
    return a.title.localeCompare(b.title, 'ko');
  });
}

/** 폴더 이름이 해당 날짜의 작업 폴더인지: "30일 전기점검" / "30일_점검" 등 */
export function isWorkFolderForDate(name: string, dateKey: string): boolean {
  const date = parseDateKey(dateKey);
  if (!date) return false;
  const m = /^(\d{1,2})일(?=$|[^0-9])/.exec(name.trim());
  return !!m && Number(m[1]) === date.getDate();
}

/** 카드 제목에서 날짜 접두사를 뗀 표시 이름 */
export function cardTitleFromFolder(name: string, dateKey: string): string {
  const date = parseDateKey(dateKey);
  if (!date) return name;
  const stripped = name.trim().replace(new RegExp(`^${date.getDate()}일[\\s_\\-]*`), '').trim();
  return stripped || name;
}

/** 1차 분류(제목 앞 아이콘) / 2차 분류(색, 일일=빨간 테두리) */
export const FACILITY_CATEGORIES = ['기계', '소방', '전기', '영선', '기타'] as const;
export const FACILITY_KINDS = ['일일', '클린데이', '민원', '추가', '공사', '정기', '기타'] as const;
export type FacilityCategory = (typeof FACILITY_CATEGORIES)[number];
export type FacilityKind = (typeof FACILITY_KINDS)[number];
export const CATEGORY_ICONS: Record<FacilityCategory, string> = {
  기계: '⚙️', 소방: '🧯', 전기: '⚡', 영선: '🔧', 기타: '📌',
};
export function normalizeCategory(v: unknown): FacilityCategory {
  return (FACILITY_CATEGORIES as readonly string[]).includes(v as string) ? (v as FacilityCategory) : '기타';
}
export function normalizeKind(v: unknown): FacilityKind {
  return (FACILITY_KINDS as readonly string[]).includes(v as string) ? (v as FacilityKind) : '기타';
}

export type FacilityCycle = 'none' | 'daily' | 'weekly' | 'biweekly' | 'monthly' | 'monthStart' | 'monthEnd' | 'oddMonth' | 'evenMonth' | 'yearly';
export interface FacilityTemplate {
  id: string; title: string; text: string;
  category: FacilityCategory; kind: FacilityKind;
  cycle: FacilityCycle; cycleDay: number; // weekly/biweekly: 요일 0-6, monthly/oddMonth/evenMonth/yearly: 일
  cycleBaseDate?: string; // biweekly 기준일(그 주부터 격주)
  enabled: boolean; order: number; notionId?: string;
}
/** 템플릿 자동화 주기가 해당 날짜에 걸리는지 */
export function templateDueOn(t: Pick<FacilityTemplate, 'cycle' | 'cycleDay' | 'enabled' | 'cycleBaseDate'>, dateKey: string): boolean {
  if (!t.enabled || t.cycle === 'none') return false;
  const d = parseDateKey(dateKey);
  if (!d) return false;
  if (t.cycle === 'daily') return true;
  if (t.cycle === 'weekly') return d.getDay() === ((t.cycleDay % 7) + 7) % 7;
  if (t.cycle === 'biweekly') {
    if (d.getDay() !== ((t.cycleDay % 7) + 7) % 7) return false;
    const base = t.cycleBaseDate && isValidDateKey(t.cycleBaseDate) ? mondayOf(t.cycleBaseDate) : '2026-12-28';
    const weeks = Math.round(diffDays(mondayOf(dateKey), base) / 7);
    return ((weeks % 2) + 2) % 2 === 0;
  }
  if (t.cycle === 'monthStart') return d.getDate() === 1;
  if (t.cycle === 'monthEnd') return d.getDate() === new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  if (t.cycle === 'oddMonth' && (d.getMonth() + 1) % 2 === 0) return false;
  if (t.cycle === 'evenMonth' && (d.getMonth() + 1) % 2 === 1) return false;
  if (t.cycle === 'monthly' || t.cycle === 'oddMonth' || t.cycle === 'evenMonth' || t.cycle === 'yearly') {
    const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    return d.getDate() === Math.min(Math.max(1, t.cycleDay), last);
  }
  return false;
}

/** 물 입고 (v53): 매주 월요일, 수량만 적고 가격은 개당 고정. 계산은 2달마다(2026-12~2027-01 구간 기준) */
export const WATER_UNIT_PRICE = 6600;
export interface WaterRow { id: string; date: string; qty: number; note: string; notionId?: string }
export function clampWaterQty(q: number): number { return Math.min(2, Math.max(0, Math.trunc(q))); }
export function isWaterSettlement(r: Pick<WaterRow,'qty'|'note'>): boolean {
  return r.qty < 0 || /정산|계산/.test(r.note);
}
/** 2달 계산 구간: 2026-12-01 시작, [시작, 끝) */
export function waterPeriod(dateKey: string): { start: string; end: string; label: string } {
  const d = parseDateKey(dateKey) ?? new Date();
  const months = (d.getFullYear() - 2026) * 12 + (d.getMonth() - 11);
  const idx = Math.floor(months / 2);
  const start = new Date(2026, 11 + idx * 2, 1);
  const end = new Date(2026, 11 + idx * 2 + 2, 1);
  const last = new Date(end.getFullYear(), end.getMonth(), 0);
  return { start: toDateKey(start), end: toDateKey(end),
    label: `${start.getFullYear()}년 ${start.getMonth()+1}월~${last.getMonth()+1}월 (계산 ${last.getMonth()+1}월 말)` };
}
export function waterTotals(rows: WaterRow[], dateKey: string, price = WATER_UNIT_PRICE) {
  const p = waterPeriod(dateKey);
  const inPeriod = rows.filter((r) => r.date >= p.start && r.date < p.end && !isWaterSettlement(r));
  const qty = inPeriod.reduce((s, r) => s + r.qty, 0);
  return { ...p, qty, amount: qty * price, count: inPeriod.length };
}
/** 해당 날짜가 속한 주의 월요일 */
export function mondayOf(dateKey: string): string {
  const d = parseDateKey(dateKey) ?? new Date();
  const diff = (d.getDay() + 6) % 7;
  return addDaysKey(dateKey, -diff);
}
