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

/** 날짜 키에 개월 수를 더한다 (말일은 그 달 말일로 맞춤) */
export function addMonthsKey(key: string, months: number): string {
  const date = parseDateKey(key) ?? new Date();
  const day = date.getDate();
  date.setDate(1);
  date.setMonth(date.getMonth() + months);
  const last = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  date.setDate(Math.min(day, last));
  return toDateKey(date);
}

/** 검색 기간 버튼(1달/3달/6달/1년): 오늘부터 거꾸로 그 기간 */
export function searchRangeForMonths(months: number, today = todayKey()): { from: string; to: string } {
  return { from: addDaysKey(addMonthsKey(today, -months), 1), to: today };
}

/**
 * 달력 읽기 줄이기 (v98): 달력은 처음에 이번 달만 읽고, 스크롤·이전 달 이동으로
 * 다른 달이 필요해질 때 그 달만 추가로 읽는다. 이미 읽은 달은 다시 읽지 않는다.
 * 달 키는 yyyy-mm 형식이다.
 */
export function calendarMonthKeys(year: number, monthIndex: number, count: number): string[] {
  const keys: string[] = [];
  for (let i = 0; i < Math.max(1, count); i++) {
    const d = new Date(year, monthIndex + i, 1);
    keys.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }
  return keys;
}

/**
 * 한 달 카드 조회 범위. 연속 달력이라 앞뒤 이웃 달 날짜 칸도 보이므로
 * 그 달 1일 앞 7일 ~ 다음 달 1일 뒤 6일까지 함께 읽는다 (endExclusive는 제외 경계).
 */
export function facilityMonthQueryRange(monthKey: string): { start: string; endExclusive: string } {
  const first = `${monthKey}-01`;
  const nextFirst = addMonthsKey(first, 1);
  return { start: addDaysKey(first, -7), endExclusive: addDaysKey(nextFirst, 7) };
}

/** 달별로 나눠 읽은 카드를 하나로 합친다. 이웃 달과 겹치는 카드는 한 번만 남긴다. */
export function mergeCardsById<T extends { id: string }>(groups: T[][]): T[] {
  const byId = new Map<string, T>();
  for (const group of groups) {
    for (const card of group) byId.set(card.id, card);
  }
  return [...byId.values()];
}

/** '주간 보고' 카드인지 (공백 차이 허용) */
export function isWeeklyReportTitle(title: string): boolean {
  const t = title.replace(/\s+/g, '').replace(/\.[a-z0-9]+$/i, '');
  return /주간(보고|작업|업무보고)/.test(t);
}

/** NAS 폴더/파일 이름에서 주간 카드 제목만 뽑는다 (날짜 접두사·확장자 제거) */
export function weeklyTitleFromNodeName(name: string): string {
  return name.trim()
    .replace(/^\d{4}[-./_]\d{1,2}[-./_]\d{1,2}[\s_-]*/, '')
    .replace(/^\d{1,2}일[\s_-]*/, '')
    .replace(/\.[a-z0-9]+$/i, '')
    .trim();
}

/**
 * NAS 노드(폴더/파일)에서 주간 원본 날짜를 추정한다.
 * - 이름에 전체 날짜가 있으면 그 날짜
 * - 상위 월 폴더(2026년 12월 등) + 이름 앞 '31일'이면 그 날짜
 * - 그 외에는 만든 날짜(createdAtKey)
 */
export function weeklyDateFromNodePath(names: string[], createdAtKey: string): string {
  const joined = names.join(' ');
  const full = /(\d{4})[-./년]\s*(\d{1,2})[-./월]\s*(\d{1,2})일?/.exec(joined);
  if (full) {
    const key = `${full[1]}-${full[2].padStart(2,'0')}-${full[3].padStart(2,'0')}`;
    if (parseDateKey(key)) return key;
  }
  const month = /(\d{4})\s*년\s*(\d{1,2})\s*월|(\d{4})[-./_](\d{1,2})(?![-./_]\d)/.exec(joined);
  const day = /(?:^|[\s/_-])(\d{1,2})일(?=$|[^0-9])/.exec(names[names.length-1] ?? '');
  if (month && day) {
    const y = month[1] ?? month[3]; const m = month[2] ?? month[4];
    const key = `${y}-${m.padStart(2,'0')}-${day[1].padStart(2,'0')}`;
    if (parseDateKey(key)) return key;
  }
  return createdAtKey;
}

/** 주간 보고 다음 주 날짜 */
export function weeklyReportNextDate(dateKey: string): string {
  return addDaysKey(dateKey, 7);
}

/**
 * 주간보고 삭제 기록 문서 ID (v101M2).
 * 주간보고 카드를 지우면 이 기록을 휴지통 상태로 남겨서,
 * 원본 카드를 영구 삭제해도 다음 주 자동 생성·폴더 자동 카드·템플릿
 * 자동화가 같은 날짜에 다시 만들지 못하게 막는다.
 * 화면(카드 목록·달력·휴지통)에는 이 기록 자체를 보여주지 않는다.
 */
export function weeklyReportDeletedId(dateKey: string): string {
  return `weekly-deleted-${dateKey}`;
}

export function isWeeklyReportDeletedId(id: string): boolean {
  return /^weekly-deleted-\d{4}-\d{2}-\d{2}$/.test(id);
}

/**
 * 작업사진 폴더 자동 카드를 휴지통 카드 때문에 숨겨야 하는지 (v101M2).
 * 폴더와 같은 제목의 카드를 지웠는데 폴더가 남아 있으면 자동 카드가
 * 되살아나 "지워도 다시 생긴다"로 보인다. 제목이 같거나(공백 차이 허용)
 * 양쪽 다 주간보고 제목이면 숨긴다.
 */
export function autoFolderCardSuppressedByTrash(
  trashedCards: ReadonlyArray<{ title: string; trashedAt?: string }>,
  folderTitle: string
): boolean {
  return trashedCards.some((c) => !!c.trashedAt && (
    normalizeCardTitleKey(c.title) === normalizeCardTitleKey(folderTitle)
    || (isWeeklyReportTitle(c.title) && isWeeklyReportTitle(folderTitle))
  ));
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

/** 토·일 숨기기: 일(0)·토(6) 열을 빼고 월~금만 남긴다 */
export function visibleCalendarCells(cells: (string | null)[], showWeekend: boolean): (string | null)[] {
  if (showWeekend) return cells;
  return cells.filter((_, i) => i % 7 >= 1 && i % 7 <= 5);
}

/**
 * 연속 달력 날짜 키 목록 (v90): 월 경계에 빈칸을 두지 않는다.
 * 31일 다음 칸에 바로 다음 달 1일이 오도록, 시작 달 1일이 속한 주의
 * 첫날(주말 표시 시 일요일, 숨김 시 월요일)부터 마지막 달 말일이 속한
 * 주의 마지막 날(토요일/금요일)까지 날짜를 빠짐없이 이어 붙인다.
 * 앞뒤로 붙는 이웃 달 날짜도 실제 날짜 칸으로 표시된다(중복 없음).
 */
export function continuousCalendarCells(
  year: number,
  monthIndex: number,
  monthCount: number,
  showWeekend: boolean,
): string[] {
  const first = new Date(year, monthIndex, 1);
  const last = new Date(year, monthIndex + Math.max(1, monthCount), 0);
  const start = new Date(first);
  if (showWeekend) {
    start.setDate(first.getDate() - first.getDay()); // 그 주 일요일
  } else {
    start.setDate(first.getDate() - ((first.getDay() + 6) % 7)); // 그 주 월요일
  }
  const end = new Date(last);
  if (showWeekend) {
    end.setDate(last.getDate() + (6 - last.getDay())); // 그 주 토요일
  } else {
    end.setDate(last.getDate() + ((5 - last.getDay() + 7) % 7)); // 그 주 금요일
  }
  const cells: string[] = [];
  for (const d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
    if (!showWeekend && (d.getDay() === 0 || d.getDay() === 6)) continue;
    cells.push(toDateKey(d));
  }
  return cells;
}

/** 월요일인지 (물 입고 카드가 뜨는 날) */
export function isMondayKey(dateKey: string): boolean {
  const d = parseDateKey(dateKey);
  return !!d && d.getDay() === 1;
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
  /** 회사 올리기 흐름(v73): 자재 선행 → 대금 결제 → 회사에 올림 */
  companyStatus?: '' | 'waiting' | 'uploaded';
  materialDone?: boolean;
  paymentDone?: boolean;
  companyUploadedDate?: string;
  /** 폴더에서 자동 표시된 카드(아직 문서 없음) */
  auto?: boolean;
  /** 개인 카드: 만든 사람 본인만 볼 수 있다 (facilityPrivateCards에 따로 저장) */
  isPrivate?: boolean;
  ownerUid?: string;
  /** 휴지통(v84): 삭제하면 지우지 않고 이 값을 채운다. 비우면 복구. */
  trashedAt?: string;
  trashedBy?: string;
  /** 작성자 호칭. 개인 카드 전환 가능 여부 판단에 쓴다 (v104M2) */
  createdBy?: string;
}

/**
 * 작성 후 개인 카드로 바꿀 수 있는지 (v104M2).
 * 본인이 직접 작성한(manual) 카드만 가능하다. 템플릿·노션·폴더 자동 카드는
 * 작성자가 특정되지 않아 바꿀 수 없다. 옛 카드는 ownerUid가 없어
 * 작성자 호칭이 본인 호칭과 같을 때만 허용한다.
 */
export function canMakeCardPrivate(
  card: Pick<FacilityCard, 'source' | 'auto' | 'isPrivate' | 'ownerUid' | 'createdBy'>,
  uid: string,
  nickname: string,
): boolean {
  if (card.auto) return false;
  if (card.isPrivate) return !!uid && card.ownerUid === uid;
  if (card.source !== 'manual') return false;
  if (card.ownerUid) return !!uid && card.ownerUid === uid;
  return !!nickname && (card.createdBy ?? '') === nickname;
}

export function sortCards<T extends Pick<FacilityCard, 'done' | 'order' | 'title' | 'kind'>>(cards: T[]): T[] {
  const kindRank = (k?: string) => (k === '일일' ? 0 : k === '클린데이' ? 1 : 2);
  return [...cards].sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1; // 완료는 아래로
    if (kindRank(a.kind) !== kindRank(b.kind)) return kindRank(a.kind) - kindRank(b.kind); // 일일·클린데이 위로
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


/** 중복 카드 판정용 제목 정규화: 앞의 -, 공백 차이, 대소문자를 무시한다 */
export function normalizeCardTitleKey(title: string): string {
  return title.trim().replace(/^[-–—]\s*/, '').replace(/\s+/g, '').toLowerCase();
}

/**
 * 제목에서 확실한 분류만 바로잡는다 (v72).
 * 노션 원본 업무 중 설비·승강기·통신은 가져올 때 기타로 뭉개졌고,
 * 분류 중 정기점검·클린데이 등도 일부 기타로 들어갔다.
 * 이미 맞는 분류는 건드리지 않고, 기타인 경우와 제목이 명백한 경우만 바꾼다.
 */
export function inferFacilityClassification(
  title: string,
  category: FacilityCategory,
  kind: FacilityKind,
): { category: FacilityCategory; kind: FacilityKind } {
  const t = title.replace(/\s+/g, '');
  if (/휴가|반차|공가/.test(t)) return { category, kind };
  let nextCategory = category;
  const strong: Array<[RegExp, FacilityCategory]> = [
    [/승강기|엘레베이터|엘리베이터|엘베/, '영선'],
    [/소화기|방화셔터|방화문|화재|스프링쿨러|스프링클러|감지기|수신기|피난|소방/, '소방'],
    [/시수조|물탱크|펌프|배관|수전|소변기|세면대|위생설비|냉방|난방|공조|보일러|배수로|지하수|수질|급기팬|배기팬|팬실|냉각수/, '기계'],
    [/외등|간판등|등기구|다운라이트|조명|콘센트|전열|검전기|절연저항|변압기|케이블|부스바|전기실|전기작업|정전|발전기|무선랜|통신|전화가|전화혼선|전화번호/, '전기'],
    [/조경|방역|해충|화단|데코타일|타일|쇼파|소파|책상|도색|방범셔터|셔터/, '영선'],
  ];
  for (const [pattern, value] of strong) {
    if (!pattern.test(t)) continue;
    // 방화셔터는 소방, 그 외 셔터는 영선처럼 앞 규칙이 우선한다.
    if (category === '기타' || value === '영선' && /승강기|엘레베이터|엘리베이터|엘베/.test(t)
      || value === '전기' && /외등|간판등|등기구|다운라이트/.test(t)
      || value === '소방' && /소화기|방화/.test(t)
      || value === '기계' && /시수조|펌프/.test(t)) {
      nextCategory = value;
    }
    break;
  }
  let nextKind = kind;
  if (kind === '기타') {
    // 일일 작업이 아닌 일반 작업은 '추가'로 표시한다(v73). 특수 분류만 아래에서 따로 잡는다.
    nextKind = '추가';
    if (/클린데이/.test(t)) nextKind = '클린데이';
    else if (/정기점검|정기검사/.test(t)) nextKind = '정기';
    else if (/민원/.test(t)) nextKind = '민원';
    else if (/공사$|공사등록|교체공사|공사완료|공사작업/.test(t)) nextKind = '공사';
    else if (/작업계획서작성/.test(t)) nextKind = '일일';
    else if (/월말검침/.test(t)) nextKind = '정기';
  }
  return { category: nextCategory, kind: nextKind };
}

/** 회사 올리기 대기 카드인지 */
export function isCompanyWaiting(card: Pick<FacilityCard, 'companyStatus'>): boolean {
  return card.companyStatus === 'waiting';
}
/** 대기 경과일(오늘 - 카드 날짜, 음수면 0) */
export function companyWaitingDays(card: Pick<FacilityCard, 'date'>, today = todayKey()): number {
  return Math.max(0, diffDays(today, card.date));
}
/** 자재 등록·대금 결제까지 끝났는지 (회사에 올릴 준비 완료) */
export function companyReady(card: Pick<FacilityCard, 'materialDone' | 'paymentDone'>): boolean {
  return card.materialDone === true && card.paymentDone === true;
}

export interface DuplicateCardCleanupPlan {
  /** 남길 카드에 합칠 값 */
  updates: Array<{ id: string; patch: Partial<FacilityCard> }>;
  /** 지울 중복 카드 id */
  deleteIds: string[];
  /** 양쪽 모두 사진/파일 폴더가 있어 안전하게 합치지 못한 그룹 수 */
  skippedGroups: number;
}

/**
 * 같은 날짜·같은 제목 중복 카드 정리 계획 (v72).
 * 사진/파일이 연결된 카드를 우선 살리고, 글·완료·분류는 남길 카드에 합친다.
 * 서로 다른 폴더에 각각 파일이 있으면 링크를 잃지 않도록 그 그룹은 건드리지 않는다.
 */
export function planDuplicateCardCleanup(
  cards: FacilityCard[],
  folderFileCounts: Record<string, { files: number; photos: number }> = {},
): DuplicateCardCleanupPlan {
  const groups = new Map<string, FacilityCard[]>();
  for (const card of cards) {
    if (card.auto) continue;
    const key = `${card.date}|${normalizeCardTitleKey(card.title)}`;
    groups.set(key, [...(groups.get(key) ?? []), card]);
  }
  const updates: DuplicateCardCleanupPlan['updates'] = [];
  const deleteIds: string[] = [];
  let skippedGroups = 0;
  const score = (card: FacilityCard) => {
    const counts = card.folderId ? folderFileCounts[card.folderId] : undefined;
    return (counts?.photos ?? 0) * 1000 + (counts?.files ?? 0) * 100
      + (card.folderId ? 50 : 0)
      + Math.min(card.text.trim().length, 500) / 10
      + (card.source === 'manual' ? 20 : card.source === 'workPhoto' ? 15 : card.source === 'plan' ? 10 : 0)
      + (card.done ? 1 : 0);
  };
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const foldersWithFiles = new Set(group
      .filter((c) => c.folderId && (folderFileCounts[c.folderId]?.files ?? 0) > 0)
      .map((c) => c.folderId));
    if (foldersWithFiles.size > 1) { skippedGroups += 1; continue; }
    const sorted = [...group].sort((a, b) => score(b) - score(a) || a.order - b.order || a.id.localeCompare(b.id));
    const keep = sorted[0];
    const duplicates = sorted.slice(1);
    const texts = [...new Set(group.map((c) => c.text.trim()).filter(Boolean))];
    const folderId = keep.folderId || duplicates.find((c) => c.folderId)?.folderId || '';
    const category = keep.category && keep.category !== '기타'
      ? keep.category : duplicates.find((c) => c.category && c.category !== '기타')?.category ?? keep.category ?? '기타';
    const kind = keep.kind && keep.kind !== '기타'
      ? keep.kind : duplicates.find((c) => c.kind && c.kind !== '기타')?.kind ?? keep.kind ?? '기타';
    const inferred = inferFacilityClassification(keep.title, category, kind);
    const patch: Partial<FacilityCard> = {
      folderId,
      text: texts.join('\n\n'),
      done: group.some((c) => c.done),
      order: Math.min(...group.map((c) => c.order)),
      category: inferred.category,
      kind: inferred.kind,
      notionId: keep.notionId || duplicates.find((c) => c.notionId)?.notionId || '',
      templateId: keep.templateId || duplicates.find((c) => c.templateId)?.templateId || '',
      companyStatus: group.some((c) => c.companyStatus === 'waiting') ? 'waiting'
        : group.some((c) => c.companyStatus === 'uploaded') ? 'uploaded' : keep.companyStatus ?? '',
      materialDone: group.some((c) => c.materialDone),
      paymentDone: group.some((c) => c.paymentDone),
      companyUploadedDate: group.map((c) => c.companyUploadedDate ?? '').filter(Boolean).sort().at(-1) ?? '',
    };
    if (Object.entries(patch).some(([key, value]) => keep[key as keyof FacilityCard] !== value)) {
      updates.push({ id: keep.id, patch });
    }
    deleteIds.push(...duplicates.map((c) => c.id));
  }
  return { updates, deleteIds, skippedGroups };
}

export type FacilityCycle = 'none' | 'daily' | 'weekly' | 'biweekly' | 'every4days' | 'monthly' | 'monthStart' | 'monthEnd' | 'oddMonth' | 'evenMonth' | 'yearly';
export interface FacilityTemplate {
  id: string; title: string; text: string;
  category: FacilityCategory; kind: FacilityKind;
  cycle: FacilityCycle; cycleDay: number; // weekly/biweekly: 요일 0-6, monthly/oddMonth/evenMonth/yearly: 일
  cycleBaseDate?: string; // biweekly 기준일(그 주부터 격주)
  enabled: boolean; order: number; notionId?: string;
  trashedAt?: string; trashedBy?: string;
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
  if (t.cycle === 'every4days') {
    const base = t.cycleBaseDate && isValidDateKey(t.cycleBaseDate) ? t.cycleBaseDate : '2026-12-30';
    return ((diffDays(dateKey, base) % 4) + 4) % 4 === 0;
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

/** 템플릿 카드를 오늘부터 며칠 뒤까지 미리 만들지 (v101M2: 2주) */
export const TEMPLATE_PRECREATE_DAYS = 14;

/** 템플릿 카드 삭제 기록 문서 ID. 영구 삭제해도 같은 날짜에 다시 만들지 않게 막는다. */
export function templateDeletedId(templateId: string, dateKey: string): string {
  return `tpl-deleted-${templateId}-${dateKey}`;
}

/** 재생성 방지용 삭제 기록(주간보고·템플릿)인지. 화면에는 보여주지 않는다. */
export function isDeletedRecordId(id: string): boolean {
  return isWeeklyReportDeletedId(id) || /^tpl-deleted-.+-\d{4}-\d{2}-\d{2}$/.test(id);
}

export interface TemplatePrecreatePlanItem {
  template: FacilityTemplate;
  date: string;
  id: string;
}

/**
 * 켜진 템플릿 카드를 오늘부터 2주 뒤까지 미리 만들 계획 (v101M2).
 * - 꺼진 템플릿·휴지통 템플릿·주기 없음은 만들지 않는다.
 * - 같은 날짜에 같은 제목 카드가 있으면(휴지통 포함) 만들지 않는다.
 *   지운 카드는 휴지통에 있는 동안도, 영구 삭제 뒤 삭제 기록으로도 막힌다.
 * - extraDate(사용자가 연 미래 날짜)가 2주 밖이면 그 날짜도 함께 본다.
 */
export function planTemplatePrecreate(
  templates: ReadonlyArray<FacilityTemplate>,
  existing: ReadonlyArray<{ id: string; date: string; title: string; trashedAt?: string }>,
  today: string,
  extraDate?: string
): TemplatePrecreatePlanItem[] {
  const dates: string[] = [];
  for (let i = 0; i <= TEMPLATE_PRECREATE_DAYS; i += 1) dates.push(addDaysKey(today, i));
  if (extraDate && extraDate > addDaysKey(today, TEMPLATE_PRECREATE_DAYS)) dates.push(extraDate);
  const existingIds = new Set(existing.map((c) => c.id));
  const existingTitleKeys = new Set(existing.map((c) => `${c.date}|${normalizeCardTitleKey(c.title)}`));
  const trashedWeeklyDates = new Set(
    existing.filter((c) => c.trashedAt && isWeeklyReportTitle(c.title)).map((c) => c.date)
  );
  const plan: TemplatePrecreatePlanItem[] = [];
  const plannedTitleKeys = new Set<string>();
  for (const t of templates) {
    if (t.trashedAt || !t.enabled || t.cycle === 'none') continue;
    for (const date of dates) {
      if (!templateDueOn(t, date)) continue;
      const id = `tpl-${t.id}-${date}`;
      const titleKey = `${date}|${normalizeCardTitleKey(t.title)}`;
      if (existingIds.has(id) || existingIds.has(templateDeletedId(t.id, date))) continue;
      if (isWeeklyReportTitle(t.title)
        && (existingIds.has(weeklyReportDeletedId(date)) || trashedWeeklyDates.has(date))) continue;
      if (existingTitleKeys.has(titleKey) || plannedTitleKeys.has(titleKey)) continue;
      plannedTitleKeys.add(titleKey);
      plan.push({ template: t, date, id });
    }
  }
  return plan;
}

/**
 * 템플릿을 끄거나 주기를 바꿨을 때 휴지통으로 보낼 미리 만든 미래 카드 (v101M2).
 * 오늘·지난 카드, 완료한 카드, 사진 폴더가 붙은 카드, 내용을 고친 카드는 건드리지 않는다.
 */
export function futureTemplateCardsToTrash<T extends {
  id: string; date: string; text: string; done: boolean; folderId: string;
  templateId?: string; trashedAt?: string;
}>(
  cards: ReadonlyArray<T>,
  template: FacilityTemplate,
  today: string,
  renderedTextForDate?: (date: string) => string
): T[] {
  return cards.filter((c) => c.templateId === template.id
    && c.date > today
    && !c.trashedAt
    && !c.done
    && !c.folderId
    && (!renderedTextForDate || c.text === renderedTextForDate(c.date))
    && (!!template.trashedAt || !template.enabled || !templateDueOn(template, c.date)));
}

/**
 * 꺼진 템플릿이 미리 만들어 둔 오늘 이후 카드를 휴지통으로 보낼 목록 (v103M2).
 * 템플릿을 끄기 전에 2주치가 이미 만들어져 있으면, 끈 뒤에도 그 카드가
 * 남아 "꺼뒀는데 생겼다"로 보인다. 그래서 앱을 열 때와 끌 때 모두 정리한다.
 * 완료했거나 사진 폴더가 붙은 카드는 손댄 것으로 보고 건드리지 않는다.
 * 템플릿 자체가 영구 삭제돼 없는 카드(고아)도 함께 정리한다.
 */
export function disabledTemplateCardsToTrash<T extends {
  id: string; date: string; done: boolean; folderId: string;
  templateId?: string; trashedAt?: string;
}>(
  cards: ReadonlyArray<T>,
  templates: ReadonlyArray<FacilityTemplate>,
  today: string
): T[] {
  const byId = new Map(templates.map((t) => [t.id, t]));
  return cards.filter((c) => {
    if (!c.templateId || c.date < today || c.trashedAt || c.done || c.folderId) return false;
    if (isDeletedRecordId(c.id)) return false;
    const t = byId.get(c.templateId);
    return !t || !!t.trashedAt || !t.enabled || t.cycle === 'none';
  });
}

/**
 * 템플릿 목록을 1차 분류(기계·소방·전기·영선·기타)로 묶는다 (v101M2).
 * 휴지통 템플릿은 빼고, 켜짐/꺼짐과 1차 분류로 함께 골라 볼 수 있다 (v102M2).
 * 빈 분류는 보여주지 않는다.
 */
export function groupTemplatesByCategory(
  templates: ReadonlyArray<FacilityTemplate>,
  filter: 'all' | 'on' | 'off' = 'all',
  categoryFilter: FacilityCategory | 'all' = 'all'
): Array<{ category: FacilityCategory; templates: FacilityTemplate[] }> {
  const visible = templates.filter((t) => !t.trashedAt
    && (filter === 'all' || (filter === 'on' ? t.enabled : !t.enabled))
    && (categoryFilter === 'all' || t.category === categoryFilter));
  return FACILITY_CATEGORIES
    .map((category) => ({ category, templates: visible.filter((t) => t.category === category) }))
    .filter((group) => group.templates.length > 0);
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

/** 검침 앱(GUNCHIM) 당직·공휴일 읽기 연동 (v54): 순환·공휴일은 검침 앱과 동일 기준 */
export const GUNCHIM_DUTY_CYCLE = ['차주임', '진과장', '장과장', '장주임'];
export const DUTY_COLORS: Record<string,string> = {
  '차주임': 'bg-blue-100 text-blue-800',
  '진과장': 'bg-emerald-100 text-emerald-800',
  '장과장': 'bg-violet-100 text-violet-800',
  '장주임': 'bg-orange-100 text-orange-800',
};
export function dutyColorClass(name: string): string {
  return DUTY_COLORS[name] ?? 'bg-slate-100 text-slate-700';
}
export function gunchimDutyFor(dateKey: string): string {
  const diff = diffDays(dateKey, '2026-12-18'); // 검침 앱 기준일 = 차주임
  return GUNCHIM_DUTY_CYCLE[((diff % 4) + 4) % 4];
}

/**
 * 당직 교체 (v106M2).
 * 기본 순환은 검침 앱 기준(gunchimDutyFor)을 그대로 쓰고, 특정 날짜만
 * facilityCards에 templateId='__duty__' 기록으로 덮어쓴다
 * (연차 기록과 같은 방식이라 카드 목록·달력 카드·검색·휴지통에는 안 뜬다).
 * - 문서 ID는 duty-YYYY-MM-DD 하나로 고정해 같은 날짜 교체가 중복되지 않는다.
 * - title=교체된 당직자 이름, date=날짜.
 * - 기록을 지우면 기본 순환으로 돌아간다.
 */
export const DUTY_RECORD_TEMPLATE_ID = '__duty__';
export interface DutyRecord {
  id: string;
  date: string;
  who: string;
}
export function dutyRecordId(dateKey: string): string {
  return `duty-${dateKey}`;
}
/** 날짜별 교체 당직자. 같은 날짜 기록이 여럿이면 마지막 기록을 쓴다. */
export function dutyOverrideMap(records: ReadonlyArray<DutyRecord>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of records) {
    if (isValidDateKey(r.date) && r.who.trim()) out[r.date] = r.who.trim();
  }
  return out;
}
/** 교체 기록이 있으면 교체된 사람, 없으면 기본 순환 당직자. */
export function dutyNameFor(dateKey: string, overrides: Record<string, string>): string {
  return overrides[dateKey] ?? gunchimDutyFor(dateKey);
}
export interface DutyLeave { who: string; note: string }

/**
 * 연차(휴가) 수정 (v104M2).
 * 검침 앱 연차는 읽기 전용이라, NAS에서 추가·변경·삭제한 연차는
 * facilityCards에 templateId='__leave__' 기록으로 따로 저장한다
 * (삭제 기록과 같은 방식이라 카드 목록·달력 카드·검색에는 안 뜬다).
 * - title=사람, text=구분(연차/공가 등), date=날짜
 * - trashedAt이 채워진 기록은 검침 앱 연차를 가리는 삭제 기록이다.
 * 다른 사람 연차도 대신 수정할 수 있다. 검침 앱 쪽 원본은 바뀌지 않는다.
 */
export const LEAVE_RECORD_TEMPLATE_ID = '__leave__';
export interface FacilityLeave {
  /** NAS 기록 id. 검침 앱 연차는 '' */
  id: string;
  date: string;
  who: string;
  note: string;
  source: 'gunchim' | 'nas';
}
export interface LeaveRecord {
  id: string;
  date: string;
  who: string;
  note: string;
  trashedAt?: string;
}
export const LEAVE_PEOPLE = ['차주임', '진과장', '장과장', '장주임', '소장'];
export const LEAVE_NOTES = ['연차', '연차(오전)', '연차(오후)', '공가', '공가(오전)', '공가(오후)', '휴가'];

/** 검침 앱 연차 + NAS 연차 기록을 날짜별로 합친다. */
export function mergeFacilityLeaves(
  gunchim: Record<string, DutyLeave[]>,
  records: LeaveRecord[],
): Record<string, FacilityLeave[]> {
  const keyOf = (date: string, who: string, note: string) => `${date}|${who}|${note}`;
  const suppressed = new Map<string, number>();
  for (const r of records) {
    if (!r.trashedAt) continue;
    const k = keyOf(r.date, r.who, r.note);
    suppressed.set(k, (suppressed.get(k) ?? 0) + 1);
  }
  const out: Record<string, FacilityLeave[]> = {};
  const push = (leave: FacilityLeave) => { (out[leave.date] ??= []).push(leave); };
  const nasActive = records.filter((r) => !r.trashedAt);
  const nasKeys = new Set(nasActive.map((r) => keyOf(r.date, r.who, r.note)));
  for (const [date, items] of Object.entries(gunchim)) {
    for (const it of items) {
      const k = keyOf(date, it.who, it.note);
      const left = suppressed.get(k) ?? 0;
      if (left > 0) { suppressed.set(k, left - 1); continue; }
      // NAS 기록과 같은 연차는 NAS 쪽(수정 가능)만 보여준다
      if (nasKeys.has(k)) continue;
      push({ id: '', date, who: it.who, note: it.note, source: 'gunchim' });
    }
  }
  for (const r of nasActive) {
    push({ id: r.id, date: r.date, who: r.who, note: r.note, source: 'nas' });
  }
  for (const list of Object.values(out)) {
    list.sort((a, b) => a.who.localeCompare(b.who, 'ko') || a.note.localeCompare(b.note, 'ko'));
  }
  return out;
}
export const GUNCHIM_DUTY_LEAVES_URL =
  'https://gumnamgunchim-default-rtdb.firebaseio.com/gumchim_workspaces/gumchim-2026/dutyLeaves.json';
export const KOREA_HOLIDAYS: Record<string,string> = {
  '2025-01-01': '신정',
  '2025-01-27': '임시공휴일',
  '2025-01-28': '설 연휴',
  '2025-01-29': '설날',
  '2025-01-30': '설 연휴',
  '2025-03-01': '삼일절',
  '2025-03-03': '대체공휴일',
  '2025-05-05': '어린이날·부처님',
  '2025-05-06': '대체공휴일',
  '2025-06-03': '대통령선거',
  '2025-06-06': '현충일',
  '2025-08-15': '광복절',
  '2025-10-03': '개천절',
  '2025-10-05': '추석 연휴',
  '2025-10-06': '추석',
  '2025-10-07': '추석 연휴',
  '2025-10-08': '대체공휴일',
  '2025-10-09': '한글날',
  '2025-12-25': '성탄절',
  '2026-01-01': '신정',
  '2026-02-16': '설 연휴',
  '2026-02-17': '설날',
  '2026-02-18': '설 연휴',
  '2026-03-01': '삼일절',
  '2026-03-02': '대체공휴일',
  '2026-05-01': '노동절',
  '2026-05-05': '어린이날',
  '2026-05-24': '부처님오신날',
  '2026-05-25': '대체공휴일',
  '2026-06-03': '지방선거',
  '2026-06-06': '현충일',
  '2026-07-17': '제헌절',
  '2026-08-15': '광복절',
  '2026-08-17': '대체공휴일',
  '2026-09-24': '추석 연휴',
  '2026-09-25': '추석',
  '2026-09-26': '추석 연휴',
  '2026-10-03': '개천절',
  '2026-10-05': '대체공휴일',
  '2026-10-09': '한글날',
  '2026-12-25': '성탄절',
  '2027-01-01': '신정',
  '2027-02-06': '설 연휴',
  '2027-02-07': '설날',
  '2027-02-08': '설 연휴',
  '2027-02-09': '대체공휴일',
  '2027-03-01': '삼일절',
  '2027-05-01': '노동절',
  '2027-05-03': '대체공휴일',
  '2027-05-05': '어린이날',
  '2027-05-13': '부처님오신날',
  '2027-06-06': '현충일',
  '2027-07-17': '제헌절',
  '2027-07-19': '대체공휴일',
  '2027-08-15': '광복절',
  '2027-08-16': '대체공휴일',
  '2027-09-14': '추석 연휴',
  '2027-09-15': '추석',
  '2027-09-16': '추석 연휴',
  '2027-10-03': '개천절',
  '2027-10-04': '대체공휴일',
  '2027-10-09': '한글날',
  '2027-10-11': '대체공휴일',
  '2027-12-25': '성탄절',
  '2027-12-27': '대체공휴일',
  '2028-01-01': '신정',
  '2028-01-26': '설 연휴',
  '2028-01-27': '설날',
  '2028-01-28': '설 연휴',
  '2028-03-01': '삼일절',
  '2028-04-12': '국회의원선거',
  '2028-05-01': '노동절',
  '2028-05-02': '부처님오신날',
  '2028-05-05': '어린이날',
  '2028-06-06': '현충일',
  '2028-07-17': '제헌절',
  '2028-08-15': '광복절',
  '2028-10-02': '추석 연휴',
  '2028-10-03': '추석·개천절',
  '2028-10-04': '추석 연휴',
  '2028-10-05': '대체공휴일',
  '2028-10-09': '한글날',
  '2028-12-25': '성탄절',
};
export function holidayFor(dateKey: string): string { return KOREA_HOLIDAYS[dateKey] ?? ''; }

/**
 * 주간 목표 게이지 (v94)
 * - 1단계: 사진이 실제로 연결된 일일 작업 1개
 * - 2단계: 사진이 실제로 연결된 일일 작업 2개
 * - 3단계: 금요일(금요일이 법정공휴일이면 목요일) 안전점검·클린데이 사진
 * 사진이 없거나, 휴지통·개인·미등록(아직 반영 안 된) 카드는 세지 않는다.
 * 같은 날짜·같은 제목 중복 카드도 한 번만 센다.
 */
export interface WeeklyGoalCard {
  date: string;
  title: string;
  kind?: FacilityKind;
  hasPhoto: boolean;
  trashedAt?: string;
  isPrivate?: boolean;
  companyStatus?: '' | 'waiting' | 'uploaded';
}
export interface WeeklyGoalProgress {
  weekStart: string; // 월요일
  weekEnd: string; // 금요일
  cleanDate: string; // 금요일, 금요일 공휴일이면 목요일
  dailyPhotoCount: number; // 중복·미반영 제외 실제 개수
  dailySteps: number; // 0~2
  cleanDone: boolean;
  completedSteps: number; // 0~3
  totalSteps: 3;
  percent: number;
}
export function weeklyGoalProgress(cards: WeeklyGoalCard[], dateKey: string): WeeklyGoalProgress {
  const weekStart = mondayOf(dateKey);
  const weekEnd = addDaysKey(weekStart, 4); // 금요일
  const cleanDate = holidayFor(weekEnd) ? addDaysKey(weekEnd, -1) : weekEnd;
  const seen = new Set<string>();
  let dailyPhotoCount = 0;
  let cleanDone = false;
  for (const card of cards) {
    if (!card.hasPhoto || card.trashedAt || card.isPrivate || card.companyStatus === 'waiting') continue;
    if (card.date < weekStart || card.date > weekEnd) continue;
    const titleKey = normalizeCardTitleKey(card.title);
    const dedupeKey = `${card.date}|${titleKey}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    const compactTitle = card.title.replace(/\s+/g, '');
    const isCleanSafety = card.kind === '클린데이' || /클린데이|안전점검/.test(compactTitle);
    if (card.date === cleanDate && isCleanSafety) cleanDone = true;
    if (
      card.kind === '일일'
      && !isCleanSafety
      && !isWeeklyReportTitle(card.title)
      && !/작업계획서|휴가|반차|공가/.test(compactTitle)
    ) {
      dailyPhotoCount += 1;
    }
  }
  const dailySteps = Math.min(2, dailyPhotoCount);
  const completedSteps = dailySteps + (cleanDone ? 1 : 0);
  return {
    weekStart,
    weekEnd,
    cleanDate,
    dailyPhotoCount,
    dailySteps,
    cleanDone,
    completedSteps,
    totalSteps: 3,
    percent: Math.round((completedSteps / 3) * 100),
  };
}

/**
 * 시설관리 지출 (v58) — 경남 지출정리
 * ------------------------------------------------------------------
 * 데이터 구조: workspaces/{id}/facilityExpenses/{expenseId}
 *   { date:'yyyy-mm-dd', vendor(사용청), item(사용품목), purpose(사용목적),
 *     amount(사용금액, 원), category:'팀운영비'|'기타'|'명절 식비', note(기타),
 *     source:'manual'|'notion'|'auto', notionId,
 *     createdBy, updatedBy, createdAt, updatedAt }
 *
 * - 매월 1일 팀운영비 자동 행: id `expense-team-{yyyy-mm}`, date 그달 1일,
 *   vendor '매월 1일 팀운영비', amount -175000, category '팀운영비', source 'auto'.
 *   (노션 방식 그대로: 입금은 음수, 지출은 양수)
 * - 월 남은돈 = -(그달 팀운영비 합계) = 175,000 - 그달 팀운영비 지출.
 * - 월말 엑셀 변환(Muse): 해당 월 facilityExpenses 를 날짜순으로 읽어
 *   NAS 회사 양식 '지출결의안'의 '운영비사용내역' 시트 양식 칸에
 *   날짜·사용청·사용품목·사용목적·사용금액 순으로 채운다.
 *   자동 행(매월 1일 팀운영비, 음수)은 양식에서 제외하고 합계 검증에만 쓴다.
 */
export const EXPENSE_CATEGORIES = ['팀운영비', '기타', '명절 식비'] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];
export const TEAM_MONTHLY_AMOUNT = 175000;
export interface FacilityExpense {
  id: string; date: string; vendor: string; item: string; purpose: string;
  amount: number; category: ExpenseCategory; note: string;
  source: 'manual' | 'notion' | 'auto'; notionId?: string;
  trashedAt?: string; trashedBy?: string;
}
export function normalizeExpenseCategory(v: unknown): ExpenseCategory {
  return (EXPENSE_CATEGORIES as readonly string[]).includes(v as string) ? (v as ExpenseCategory) : '기타';
}
export function isTeamFundingRow(r: FacilityExpense): boolean {
  return r.category === '팀운영비' && r.amount < 0 && r.vendor.includes('팀운영비');
}
/** 같은 달 팀운영비 입금이 중복이면 자동 행을 빼고 하나만 남긴다 (시드+자동 중복 정리) */
export function dedupeTeamFunding(rows: FacilityExpense[]): FacilityExpense[] {
  const byMonth = new Map<string, FacilityExpense[]>();
  for (const r of rows) if (isTeamFundingRow(r)) {
    const ym = r.date.slice(0, 7);
    byMonth.set(ym, [...(byMonth.get(ym) ?? []), r]);
  }
  const drop = new Set<string>();
  for (const list of byMonth.values()) {
    if (list.length < 2) continue;
    const keep = list.find((r) => r.source !== 'auto') ?? list[0];
    for (const r of list) if (r.id !== keep.id && r.source === 'auto') drop.add(r.id);
  }
  return rows.filter((r) => !drop.has(r.id));
}
/** 중복이라 지워야 할 자동 팀운영비 행 id 목록 */
export function duplicateAutoFundingIds(rows: FacilityExpense[]): string[] {
  const kept = new Set(dedupeTeamFunding(rows).map((r) => r.id));
  return rows.filter((r) => !kept.has(r.id)).map((r) => r.id);
}
/**
 * 그달(yyyy-mm) 합계.
 * - 팀운영비: 매월 175,000원 + 같은 해 전월 이월 = 추가된 팀운영비, 남은돈 = 그 금액 - 팀운영비 지출.
 *   해가 바뀌면 이월 없음 (1월 이월 0).
 * - 기타(기타·명절 식비): 한도/차감 없이 합계만 따로.
 */
export function expenseMonthTotals(rowsIn: FacilityExpense[], ym: string) {
  const rows = dedupeTeamFunding(rowsIn);
  const month = rows.filter((r) => r.date.startsWith(ym));
  const byCategory = Object.fromEntries(
    EXPENSE_CATEGORIES.map((c) => [c, month.filter((r) => r.category === c).reduce((s, r) => s + r.amount, 0)])
  ) as Record<ExpenseCategory, number>;
  const spend = month.filter((r) => r.amount > 0).reduce((s, r) => s + r.amount, 0);
  const teamSpend = month.filter((r) => r.category === '팀운영비' && r.amount > 0).reduce((s, r) => s + r.amount, 0);
  const otherSpend = month.filter((r) => r.category !== '팀운영비' && r.amount > 0).reduce((s, r) => s + r.amount, 0);
  const year = ym.slice(0, 4);
  const curMonth = Number(ym.slice(5, 7));
  let carryover = 0;
  for (let m = 1; m < curMonth; m += 1) {
    const prevYm = `${year}-${String(m).padStart(2, '0')}`;
    const prev = rows.filter((r) => r.date.startsWith(prevYm));
    if (prev.length === 0) continue;
    const prevTeamSpend = prev.filter((r) => r.category === '팀운영비' && r.amount > 0).reduce((s, r) => s + r.amount, 0);
    carryover += TEAM_MONTHLY_AMOUNT - prevTeamSpend;
  }
  const teamBudget = TEAM_MONTHLY_AMOUNT + carryover;
  return {
    count: month.length, spend, byCategory,
    teamSpend, otherSpend, carryover, teamBudget,
    remaining: teamBudget - teamSpend,
  };
}
/** 가게이름이 정확히 같으면 가장 최근 기록 (품목·목적 그대로 가져오기용) */
export function latestExpenseForVendor(rows: FacilityExpense[], vendor: string): FacilityExpense | null {
  const v = vendor.trim();
  if (!v) return null;
  const matches = rows.filter((r) => r.vendor === v && r.amount > 0);
  if (matches.length === 0) return null;
  return [...matches].sort((a, b) => b.date.localeCompare(a.date))[0];
}

const CHOSUNG = ['ㄱ','ㄲ','ㄴ','ㄷ','ㄸ','ㄹ','ㅁ','ㅂ','ㅃ','ㅅ','ㅆ','ㅇ','ㅈ','ㅉ','ㅊ','ㅋ','ㅌ','ㅍ','ㅎ'];
/** 한글 문자열의 초성만 뽑는다 (한글 아닌 글자는 그대로) */
export function chosungOf(text: string): string {
  return [...text].map((ch) => {
    const code = ch.charCodeAt(0) - 0xac00;
    return code >= 0 && code < 11172 ? CHOSUNG[Math.floor(code / 588)] : ch;
  }).join('');
}
export interface ExpenseSuggestion extends Omit<FacilityExpense, 'id' | 'date' | 'amount' | 'note' | 'source'> { count: number; lastDate: string }
/**
 * 초성/부분 입력으로 과거 기록 후보 찾기.
 * field 칸이 입력과 맞으면(초성 일치 또는 부분 포함) 후보로, 자주 쓴 순 → 최근 순.
 * 같은 사용청·품목·목적·분류 조합은 하나로 묶는다.
 */
export function expenseSuggestions(
  rows: FacilityExpense[], field: 'vendor' | 'item' | 'purpose', query: string, limitCount = 8,
): ExpenseSuggestion[] {
  const q = query.trim();
  if (!q) return [];
  const qCho = chosungOf(q);
  const groups = new Map<string, ExpenseSuggestion>();
  for (const r of rows) {
    const value = r[field];
    if (!value) continue;
    if (!value.includes(q) && !chosungOf(value).includes(qCho)) continue;
    const key = [r.vendor, r.item, r.purpose, r.category].join('|');
    const g = groups.get(key);
    if (g) { g.count += 1; if (r.date > g.lastDate) g.lastDate = r.date; }
    else groups.set(key, { vendor: r.vendor, item: r.item, purpose: r.purpose, category: r.category, count: 1, lastDate: r.date });
  }
  return [...groups.values()]
    .sort((a, b) => b.count - a.count || b.lastDate.localeCompare(a.lastDate))
    .slice(0, limitCount);
}

/** 연도별 지출 통계: 월별·분류별 합계와 사용청별 횟수/금액 순위 (입금 행 제외, 지출만) */
export function expenseYearStats(rowsIn: FacilityExpense[], year: string) {
  const rows = dedupeTeamFunding(rowsIn).filter((r) => r.date.startsWith(`${year}-`) && r.amount > 0 && !isTeamFundingRow(r));
  const monthly = Array.from({ length: 12 }, (_, i) => {
    const ym = `${year}-${String(i + 1).padStart(2, '0')}`;
    const list = rows.filter((r) => r.date.startsWith(ym));
    return {
      ym, month: i + 1, count: list.length,
      total: list.reduce((sum, r) => sum + r.amount, 0),
      team: list.filter((r) => r.category === '팀운영비').reduce((sum, r) => sum + r.amount, 0),
      other: list.filter((r) => r.category !== '팀운영비').reduce((sum, r) => sum + r.amount, 0),
    };
  });
  const byCategory = EXPENSE_CATEGORIES.map((category) => {
    const list = rows.filter((r) => r.category === category);
    return { category, count: list.length, total: list.reduce((sum, r) => sum + r.amount, 0) };
  });
  const vendorMap = new Map<string, { vendor: string; count: number; total: number; lastDate: string }>();
  for (const r of rows) {
    const v = vendorMap.get(r.vendor) ?? { vendor: r.vendor, count: 0, total: 0, lastDate: r.date };
    v.count += 1; v.total += r.amount; if (r.date > v.lastDate) v.lastDate = r.date;
    vendorMap.set(r.vendor, v);
  }
  const vendors = [...vendorMap.values()];
  return {
    year, count: rows.length,
    total: rows.reduce((sum, r) => sum + r.amount, 0),
    monthly, byCategory,
    vendorsByCount: [...vendors].sort((a, b) => b.count - a.count || b.total - a.total),
    vendorsByAmount: [...vendors].sort((a, b) => b.total - a.total || b.count - a.count),
  };
}

/**
 * 노션 템플릿 자동화 주기 (v71)
 * 노션 연결(MCP)에서는 DB 스키마·템플릿 목록·템플릿 페이지 속성 어디에도
 * 반복 규칙이 노출되지 않아, 실제 생성된 2026년 카드 이력의 날짜 패턴으로 추정했다.
 * 확실한 것만 켠다. 당직은 4일마다, 작업계획서는 매주 월요일 등.
 * notionId -> 적용할 주기. 이미 주기를 설정한 템플릿은 건드리지 않는다.
 */
export const NOTION_TEMPLATE_CYCLES: Record<string, { cycle: FacilityCycle; cycleDay: number; cycleBaseDate: string }> = {
  // 진영우 과장님 당직: 4일마다 (2026-12-27 기준)
  '2fc76815fd1c8066be72e6b637a1bdf4': { cycle: 'every4days', cycleDay: 4, cycleBaseDate: '2026-12-27' },
  // 장주석 과장님 당직: 4일마다 (2026-12-28 기준)
  '2fc76815fd1c80dfab6fcd2eeb272a93': { cycle: 'every4days', cycleDay: 4, cycleBaseDate: '2026-12-28' },
  // 장덕산 당직: 4일마다 (2026-12-29 기준)
  '2fc76815fd1c802281ddd125800bd09a': { cycle: 'every4days', cycleDay: 4, cycleBaseDate: '2026-12-29' },
  // 월말 검침: 월말
  '2ba76815fd1c80fd9795c1879136dadf': { cycle: 'monthEnd', cycleDay: 31, cycleBaseDate: '' },
  // 비상 발전기 시운전: 격주 수요일 (최근 2026-12-30)
  '2bd76815fd1c80538d57cb0b0a90ee86': { cycle: 'biweekly', cycleDay: 3, cycleBaseDate: '2026-12-30' },
  // 비상발전기 육안점검: 격주 금요일 (최근 2026-12-25)
  '2c676815fd1c8018989df68fa66857d0': { cycle: 'biweekly', cycleDay: 5, cycleBaseDate: '2026-12-25' },
  // 산업안전교육: 매월 5일쯤
  '2c676815fd1c80eb955ee0ce4b74207c': { cycle: 'monthly', cycleDay: 5, cycleBaseDate: '' },
  // 월급 확인: 매월 5일쯤
  '2c976815fd1c80a784ccdeb41d0e9a68': { cycle: 'monthly', cycleDay: 5, cycleBaseDate: '' },
  // 다음 메일 전기 요금 확인: 매월 6일쯤
  '2d176815fd1c8031a77efcd7c9931dc1': { cycle: 'monthly', cycleDay: 6, cycleBaseDate: '' },
  // 영수증 정리 후 권대리에게 송부: 월초
  '2f876815fd1c806e841ee526dc0c326b': { cycle: 'monthStart', cycleDay: 1, cycleBaseDate: '' },
  // 승강기 정기점검: 월말쯤
  '31276815fd1c80a28621e1a29a561aa9': { cycle: 'monthEnd', cycleDay: 31, cycleBaseDate: '' },
  // 작업계획서 작성: 매주 월요일
  '33d76815fd1c80b7b102f1f1a7c13b01': { cycle: 'weekly', cycleDay: 1, cycleBaseDate: '' },
  // 조경 정기점검: 매월 14일쯤
  '34276815fd1c801ba765f40de943834a': { cycle: 'monthly', cycleDay: 14, cycleBaseDate: '' },
  // 전관 방역: 짝수월 9일쯤 (6·8·10월 패턴)
  '34276815fd1c80899805ec1f59c8b925': { cycle: 'evenMonth', cycleDay: 9, cycleBaseDate: '' },
};

/**
 * 카드 폴더 연결 검색 (v100M2)
 * 전체 폴더 목록을 한꺼번에 보여주지 않고, 검색어를 입력했을 때
 * 이름이 맞는 폴더만 돌려줍니다. 빈 검색어면 빈 목록입니다.
 * 공백을 지우고 비교해 "안전 점검"과 "안전점검"을 같게 봅니다.
 */
export function searchFacilityFolders<T extends { name: string }>(
  folders: T[],
  query: string,
  limit = 20
): T[] {
  const normalize = (value: string) => value.replace(/\s+/g, '').toLowerCase();
  const key = normalize(query);
  if (!key) return [];
  const max = Math.max(0, Math.floor(limit));
  return folders
    .filter((folder) => normalize(folder.name).includes(key))
    .sort((a, b) => {
      const aName = normalize(a.name);
      const bName = normalize(b.name);
      const aStarts = aName.startsWith(key) ? 0 : 1;
      const bStarts = bName.startsWith(key) ? 0 : 1;
      return aStarts - bStarts
        || aName.length - bName.length
        || a.name.localeCompare(b.name, 'ko');
    })
    .slice(0, max);
}
