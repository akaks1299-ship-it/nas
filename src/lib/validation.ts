import type { Timestamp } from 'firebase/firestore';
import type { FileCategory, WorkspaceRole } from '../types/nas';

// Verbatim schema boundaries synchronized with firebase-blueprint.json & firestore.rules
export const SCHEMA_LIMITS = {
  ID_PATTERN: /^[a-zA-Z0-9_\-]+$/,
  ID_MAX: 128,
  DISPLAY_NAME_MAX: 80,
  EMAIL_MAX: 254,
  PHOTO_URL_MAX: 500,
  WORKSPACE_NAME_MAX: 80,
  WORKSPACE_DESC_MAX: 300,
  DEPARTMENT_MAX: 60,
  // 팀원 호칭(회원 문서의 department 필드에 저장) 입력 상한. 저장 규칙 상한(60자) 이내.
  NICKNAME_MAX: 30,
  NODE_NAME_MAX: 200,
  MIME_TYPE_MAX: 120,
  GITHUB_PATH_MAX: 500,
  GITHUB_SHA_MAX: 100,
  GITHUB_REPO_MAX: 160,
  EXTERNAL_URL_MAX: 1000,
  NODE_DESC_MAX: 500,
  TAGS_MAX_COUNT: 8,
  TAG_MAX_LEN: 32,
  COMMENT_BODY_MAX: 1000,
  ACTIVITY_TARGET_MAX: 200,
  ACTIVITY_DETAILS_MAX: 300,
  INVITE_CODE_MIN: 6,
  INVITE_CODE_MAX: 32,
  GITHUB_OWNER_MAX: 100,
  GITHUB_TOKEN_MAX: 300,
  INLINE_MAX_RAW_BYTES: 500 * 1024, // 500 KB raw -> ~680 KB base64 (< 750KB rule cap)
  GITHUB_MAX_RAW_BYTES: 24 * 1024 * 1024, // 24 MB safe ceiling for GitHub Contents API
} as const;

export function truncate(value: string, maxLength: number): string {
  const clean = (value || '').trim();
  return clean.length > maxLength ? clean.slice(0, maxLength) : clean;
}

// 예전 초대 흐름에서 기본값으로 저장되던 호칭 — 이 값이거나 비어 있으면 앱이 호칭 설정을 강제합니다.
export const DEFAULT_NICKNAME_PLACEHOLDER = '구성원';

export function isNicknameMissing(value?: string | null): boolean {
  const clean = (value || '').trim();
  return clean.length === 0 || clean === DEFAULT_NICKNAME_PLACEHOLDER;
}

/**
 * 만든 사람 표시 이름: 멤버 호칭(회원 문서 department)이 있으면 호칭을,
 * 비어 있거나 기본값('구성원')이면 저장된 이름(구글 displayName 등)을 씁니다.
 */
export function displayNameWithNickname(
  nicknameByUid: Record<string, string> | undefined,
  uid: string,
  fallbackName: string
): string {
  const nickname = nicknameByUid?.[uid];
  return isNicknameMissing(nickname) ? fallbackName : (nickname as string).trim();
}

export function sanitizeTags(tags: string[]): string[] {
  return tags
    .map((t) => truncate(t, SCHEMA_LIMITS.TAG_MAX_LEN))
    .filter((t) => t.length > 0)
    .slice(0, SCHEMA_LIMITS.TAGS_MAX_COUNT);
}

export function isValidSafeId(id: string): boolean {
  return id.length >= 1 && id.length <= SCHEMA_LIMITS.ID_MAX && SCHEMA_LIMITS.ID_PATTERN.test(id);
}

export function generateSafeId(prefix: string): string {
  const randomPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : Math.random().toString(36).slice(2, 14) + Date.now().toString(36);
  return `${prefix}_${randomPart}`;
}

export function generateInviteCode(): string {
  // 암호학적 난수로 12자를 뽑습니다. (Math.random은 예측 가능해 초대 코드에 쓰지 않습니다)
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  let result = 'TV-';
  for (const byte of bytes) {
    result += chars.charAt(byte % chars.length);
  }
  return result;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 100 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export function formatTimestamp(ts?: Timestamp | null): string {
  if (!ts || typeof ts.toDate !== 'function') return '방금 전';
  const date = ts.toDate();
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${y}.${m}.${d} ${hh}:${mm}`;
}

/** 모바일 목록 보조 줄용 짧은 날짜 (예: 2026.12.16) */
export function formatShortDate(ts?: Timestamp | null): string {
  if (!ts || typeof ts.toDate !== 'function') return '';
  const date = ts.toDate();
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}.${m}.${d}`;
}

export function getFileCategory(type: 'folder' | 'file', mimeType: string, name: string): FileCategory {
  if (type === 'folder') return 'folder';
  const lowerMime = (mimeType || '').toLowerCase();
  const ext = (name.split('.').pop() || '').toLowerCase();

  if (lowerMime.startsWith('image/') || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico'].includes(ext)) {
    return 'image';
  }
  // 동영상 탭: video/* MIME 및 재생 가능·미지원 동영상 확장자 전체 (videoPreview.ts 목록과 맞춤)
  if (
    lowerMime.startsWith('video/') ||
    [
      'mp4',
      'webm',
      'mov',
      'm4v',
      'mkv',
      'avi',
      'wmv',
      'flv',
      'mpg',
      'mpeg',
      'mts',
      'm2ts',
      '3gp',
      'ogv',
    ].includes(ext)
  ) {
    return 'video';
  }
  if (
    lowerMime.includes('pdf') ||
    lowerMime.includes('word') ||
    lowerMime.includes('document') ||
    lowerMime.includes('spreadsheet') ||
    lowerMime.includes('presentation') ||
    ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'hwp', 'hwpx', 'txt', 'md', 'csv', 'rtf'].includes(ext)
  ) {
    return 'document';
  }
  if (
    lowerMime.includes('javascript') ||
    lowerMime.includes('json') ||
    lowerMime.includes('xml') ||
    lowerMime.includes('html') ||
    ['ts', 'tsx', 'js', 'jsx', 'json', 'py', 'java', 'go', 'rs', 'sql', 'yml', 'yaml', 'sh', 'css', 'html', 'xml', 'env'].includes(ext)
  ) {
    return 'code';
  }
  if (
    lowerMime.includes('zip') ||
    lowerMime.includes('tar') ||
    lowerMime.includes('gzip') ||
    lowerMime.includes('compressed') ||
    ['zip', 'tar', 'gz', '7z', 'rar', 'dmg', 'pkg'].includes(ext)
  ) {
    return 'archive';
  }
  return 'other';
}

export function isTextPreviewable(mimeType: string, name: string): boolean {
  const lowerMime = (mimeType || '').toLowerCase();
  const ext = (name.split('.').pop() || '').toLowerCase();
  return (
    lowerMime.startsWith('text/') ||
    lowerMime.includes('json') ||
    lowerMime.includes('xml') ||
    lowerMime.includes('javascript') ||
    ['txt', 'md', 'json', 'csv', 'ts', 'tsx', 'js', 'jsx', 'css', 'html', 'yml', 'yaml', 'xml', 'sql', 'py', 'sh', 'log', 'ini'].includes(ext)
  );
}

export function isImagePreviewable(mimeType: string, name: string): boolean {
  return getFileCategory('file', mimeType, name) === 'image';
}

export function isPdfPreviewable(mimeType: string, name: string): boolean {
  return (mimeType || '').toLowerCase().includes('pdf') || name.toLowerCase().endsWith('.pdf');
}

/** 오디오 미리보기 최대 파일 크기 (50MB) */
export const AUDIO_PREVIEW_MAX_BYTES = 50 * 1024 * 1024;

/**
 * 브라우저 <audio>로 바로 재생할 수 있는 오디오 파일인지 확인합니다.
 * .webm은 MIME이 audio/webm일 때만 오디오로 보고, video/webm은 동영상 미리보기로 둡니다.
 */
export function isAudioPreviewable(mimeType: string, name: string): boolean {
  const lowerMime = (mimeType || '').toLowerCase();
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (lowerMime.startsWith('audio/')) return true;
  return ['mp3', 'wav', 'm4a', 'ogg', 'aac', 'flac'].includes(ext);
}

export function getRoleLabel(role: WorkspaceRole): string {
  switch (role) {
    case 'owner':
      return '소유자';
    case 'admin':
      return '관리자';
    case 'editor':
      return '편집자';
    case 'viewer':
      return '열람자';
  }
}

export function canEditWorkspace(role?: WorkspaceRole | null): boolean {
  return role === 'owner' || role === 'admin' || role === 'editor';
}

export function canAdminWorkspace(role?: WorkspaceRole | null): boolean {
  return role === 'owner' || role === 'admin';
}
