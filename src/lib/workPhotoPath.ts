import type { NasNode } from '../types/nas';

/**
 * 「작업 사진 올리기」 자동 저장 경로 규칙
 * ------------------------------------------------------------------
 *   일일작업 / {연도}년 {월}월 / {일}일 {작업 제목}
 *
 * · 현재 보고 있는 폴더와 상관없이 항상 최상위(root) 기준으로 찾고 만듭니다.
 * · 기존 폴더가 있으면 중복 생성하지 않고 재사용합니다.
 *     - 최상위: 「일일작업」 또는 「1일작업」(공백 제거 후 비교)
 *     - 월 폴더: 「2026년 12월」·「2026-12」·「2026.12」·「12월」 등
 * · 작업 폴더 이름 앞에는 오늘 날짜 「21일 」를 자동으로 붙입니다.
 *   이미 「21일」·「21일_」·「2026-12-21」처럼 날짜로 시작하면 다시 붙이지 않습니다.
 */

export const DAILY_WORK_FOLDER_DEFAULT = '일일작업';
const DAILY_WORK_FOLDER_KEYS = new Set(['일일작업', '1일작업']);

/** 폴더 이름 비교용 정규화: 모든 공백을 지우고 소문자로 맞춥니다. */
export function normalizeFolderKey(name: string | null | undefined): string {
  return String(name ?? '')
    .replace(/\s+/g, '')
    .toLowerCase();
}

/** 최상위 폴더 여부 (이 앱은 루트를 'root'로 저장하며, 예전 데이터의 null/빈 값도 루트로 봅니다). */
export function isRootParentId(parentId: string | null | undefined): boolean {
  const value = String(parentId ?? '').trim();
  return value === '' || value === 'root';
}

function isUsableFolder(node: NasNode): boolean {
  return node.type === 'folder' && node.isTrashed !== true;
}

/** 최상위(root)에서 「일일작업」 또는 「1일작업」 기존 폴더를 찾습니다. (휴지통 제외) */
export function findDailyWorkFolder(nodes: NasNode[]): NasNode | null {
  return (
    nodes.find(
      (node) =>
        isUsableFolder(node) &&
        isRootParentId(node.parentId) &&
        DAILY_WORK_FOLDER_KEYS.has(normalizeFolderKey(node.name))
    ) ?? null
  );
}

/** 새로 만들 때 쓰는 기본 월 폴더 이름: 예) 2026년 12월 */
export function monthFolderDefaultName(date: Date): string {
  return `${date.getFullYear()}년 ${date.getMonth() + 1}월`;
}

/** 해당 날짜의 월 폴더로 인정하는 이름 목록(공백 제거·소문자 정규화 후 비교). */
export function monthFolderNameKeys(date: Date): Set<string> {
  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  const mm = String(month).padStart(2, '0');
  return new Set(
    [
      `${year}년 ${month}월`,
      `${year}년 ${mm}월`,
      `${year}-${month}`,
      `${year}-${mm}`,
      `${year}.${month}`,
      `${year}.${mm}`,
      `${year}_${month}`,
      `${year}_${mm}`,
      `${month}월`,
      `${mm}월`,
    ].map(normalizeFolderKey)
  );
}

/** 일일작업 폴더 바로 아래에서 해당 날짜의 월 폴더를 찾습니다. (휴지통 제외) */
export function findMonthFolder(
  nodes: NasNode[],
  dailyFolderId: string,
  date: Date
): NasNode | null {
  const keys = monthFolderNameKeys(date);
  return (
    nodes.find(
      (node) =>
        isUsableFolder(node) &&
        node.parentId === dailyFolderId &&
        keys.has(normalizeFolderKey(node.name))
    ) ?? null
  );
}

/** 작업 폴더 이름 앞에 붙일 오늘 날짜 접두사: 예) 21일 */
export function workDatePrefix(date: Date): string {
  return `${date.getDate()}일`;
}

/**
 * 이미 오늘 날짜가 제목 앞에 붙어 있는지 확인합니다.
 *  - 21일 / 21일_점검 / 21일 변압기 / 05일 ...
 *  - 2026-12-21 / 2026.12.21 / 2026_12_21 / 2026년 12월 21일 ...
 */
export function hasWorkDatePrefix(title: string, date: Date): boolean {
  const trimmed = String(title ?? '').trim();
  if (!trimmed) return false;

  const dayMatch = trimmed.match(/^(\d{1,2})일(?=$|[^0-9])/);
  if (dayMatch && Number(dayMatch[1]) === date.getDate()) return true;

  const isoMatch = trimmed.match(/^(\d{4})[-./_](\d{1,2})[-./_](\d{1,2})(?=$|[\s_\-])/);
  if (
    isoMatch &&
    Number(isoMatch[1]) === date.getFullYear() &&
    Number(isoMatch[2]) === date.getMonth() + 1 &&
    Number(isoMatch[3]) === date.getDate()
  ) {
    return true;
  }

  const koMatch = trimmed.match(/^(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일(?=$|[\s_\-])/);
  if (
    koMatch &&
    Number(koMatch[1]) === date.getFullYear() &&
    Number(koMatch[2]) === date.getMonth() + 1 &&
    Number(koMatch[3]) === date.getDate()
  ) {
    return true;
  }

  return false;
}

/** 최종 작업 폴더 이름: 앞에 오늘 날짜 접두사를 붙이되 이미 붙어 있으면 그대로 둡니다. */
export function buildWorkFolderTitle(title: string, date: Date): string {
  const trimmed = String(title ?? '').trim();
  if (!trimmed) return '';
  if (hasWorkDatePrefix(trimmed, date)) return trimmed;
  return `${workDatePrefix(date)} ${trimmed}`;
}

/** 「일일작업 / 2026년 12월 / 21일 작업 제목」 형태의 저장 경로 문자열 */
export function formatWorkPhotoPathLabel(parts: {
  dailyFolderName: string;
  monthFolderName: string;
  workFolderTitle: string;
}): string {
  return [parts.dailyFolderName, parts.monthFolderName, parts.workFolderTitle]
    .filter(Boolean)
    .join(' / ');
}

export interface WorkPhotoPathPreview {
  dailyFolderId: string | null;
  dailyFolderName: string;
  monthFolderId: string | null;
  monthFolderName: string;
  datePrefix: string;
}

/** 모달 미리보기용: 기존에 매칭되는 폴더가 있으면 그 이름을, 없으면 새로 만들 기본 이름을 돌려줍니다. */
export function resolveWorkPhotoPathPreview(nodes: NasNode[], date: Date): WorkPhotoPathPreview {
  const daily = findDailyWorkFolder(nodes);
  const dailyFolderName = daily?.name ?? DAILY_WORK_FOLDER_DEFAULT;
  const month = daily ? findMonthFolder(nodes, daily.id, date) : null;
  const monthFolderName = month?.name ?? monthFolderDefaultName(date);
  return {
    dailyFolderId: daily?.id ?? null,
    dailyFolderName,
    monthFolderId: month?.id ?? null,
    monthFolderName,
    datePrefix: workDatePrefix(date),
  };
}


/** 카드 제목을 폴더 이름으로 쓸 수 있게 정리합니다. 카드 제목 자체는 바꾸지 않습니다. */
export function sanitizeWorkFolderTitle(title: string): string {
  const cleaned = String(title ?? '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '');
  return cleaned || '작업';
}

/** 날짜 키(YYYY-MM-DD) 기준 작업 폴더 이름. 제목 변경 시 폴더 이름 연동에도 씁니다. */
export function buildWorkFolderTitleForDateKey(title: string, dateKey: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!m) return buildWorkFolderTitle(sanitizeWorkFolderTitle(title), new Date());
  const date = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return buildWorkFolderTitle(sanitizeWorkFolderTitle(title), date);
}
