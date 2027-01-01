/**
 * 경남회관 NAS 앱 버전 (파일 탐색기 맨 위 제목·브레드크럼 바로 옆 배지에 표시).
 * public/sw.js 의 CACHE_VERSION 과 같은 값을 유지합니다. 배포할 때 두 값을 함께 올립니다.
 * 끝에 붙은 M2는 Muse가 작업한 버전이라는 표시입니다.
 */
export const APP_VERSION = 'v103M2';

/** 이 기기에서 마지막으로 본 버전을 적어두는 localStorage 키 */
export const VERSION_SEEN_STORAGE_KEY = 'gyeongnam-nas-seen-version';

/**
 * 새 버전을 처음 보는 중인지 판단합니다.
 * 본 적 있는 버전과 지금 버전이 다르면 처음 보는 것이고,
 * 그때만 버전 배지 색을 바꿔 최근 업데이트됐음을 알립니다.
 * 다음에 열 때는 본 버전이 지금 버전과 같아 원래 색으로 돌아갑니다.
 */
export function isFirstViewOfVersion(
  seenVersion: string | null | undefined,
  currentVersion: string = APP_VERSION
): boolean {
  return seenVersion !== currentVersion;
}
