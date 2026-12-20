import type { GitHubStorageConfig, NasNode } from '../types/nas';
import { fetchOneDriveDirectDownloadUrl, isOneDriveNode } from './onedriveStorage';
import { isR2Node, isR2StorageConfig, parseR2Path, presignR2, readR2Config } from './r2Storage';

/**
 * 동영상 미리보기 도우미
 * ------------------------------------------------------------------
 * · mp4 / webm / mov / m4v: 브라우저 <video>로 바로 재생합니다.
 *     - OneDrive: Worker(/onedrive/download-url)가 발급하는 단기 @microsoft.graph.downloadUrl을
 *       그대로 <video src>에 연결합니다. Microsoft CDN이 Range(206) 요청을 처리하므로
 *       파일이 커도 통째로 받지 않고 즉시 재생·빨리감기가 됩니다.
 *     - R2: Worker(/presign)의 presigned GET URL을 연결합니다. (R2도 Range 지원)
 *     - GitHub / Firebase 인라인: <video>에 인증 헤더를 붙일 수 없어 Blob 폴백으로 받습니다.
 * · 스트리밍 URL이 막히거나 없는 경우에는 파일 크기 안전 한도(200MB) 안에서만 Blob으로
 *   통째로 받아 재생하고, 한도를 넘으면 다운로드 후 확인하도록 안내합니다.
 * · mkv / avi 등 브라우저가 컨테이너·코덱을 지원하지 않는 형식은 재생하지 않고
 *   안내와 다운로드 버튼만 보여줍니다.
 */

/** 스트리밍 URL 없이 Blob으로 통째로 받아 재생할 때 허용하는 최대 크기 (200MB) */
export const VIDEO_BLOB_FALLBACK_MAX_BYTES = 200 * 1024 * 1024;

/** R2 presigned GET URL 유효 시간(초) — Worker 최대치 3600초 */
const VIDEO_STREAM_URL_EXPIRES_SEC = 3600;

/** 브라우저 <video>로 바로 재생할 수 있는 동영상 확장자 */
const PLAYABLE_VIDEO_EXTENSIONS = ['mp4', 'webm', 'mov', 'm4v'];

/** 브라우저가 바로 재생하지 못하는 동영상 컨테이너 (안내 + 다운로드) */
const UNSUPPORTED_VIDEO_EXTENSIONS = ['mkv', 'avi', 'wmv', 'flv', 'mpg', 'mpeg', 'mts', 'm2ts', '3gp', 'ogv'];

/** 확장자가 없거나 이상해도 MIME으로 재생 가능 여부를 판단하는 힌트 */
const PLAYABLE_VIDEO_MIME_HINTS = [
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-m4v',
  'video/m4v',
];

function fileExtension(name: string): string {
  const base = (name || '').split('/').pop() || '';
  const dot = base.lastIndexOf('.');
  if (dot < 0) return '';
  return base.slice(dot + 1).toLowerCase();
}

/** .mp4 / .webm / .mov / .m4v — <video>로 바로 재생할 대상인지 */
export function isPlayableVideo(mimeType: string, name: string): boolean {
  const lowerMime = (mimeType || '').toLowerCase();
  const ext = fileExtension(name);
  if (PLAYABLE_VIDEO_EXTENSIONS.includes(ext)) return true;
  return PLAYABLE_VIDEO_MIME_HINTS.some((hint) => lowerMime === hint || lowerMime.startsWith(`${hint};`));
}

/** .mkv 등 브라우저가 컨테이너·코덱을 지원하지 않아 재생 대신 안내할 동영상인지 */
export function isUnsupportedVideo(mimeType: string, name: string): boolean {
  const lowerMime = (mimeType || '').toLowerCase();
  const ext = fileExtension(name);
  if (UNSUPPORTED_VIDEO_EXTENSIONS.includes(ext)) return true;
  // MIME 판정은 video/* 일 때만 — audio/mpeg(mp3) 같은 오디오 파일을 동영상으로 오인하지 않습니다.
  if (!lowerMime.startsWith('video/')) return false;
  return (
    lowerMime.includes('matroska') ||
    lowerMime.includes('x-msvideo') ||
    lowerMime.includes('x-ms-wmv') ||
    lowerMime.includes('x-flv') ||
    lowerMime.includes('mpeg') ||
    lowerMime.includes('3gpp') ||
    lowerMime.includes('ogg')
  );
}

/** 동영상 파일 전체(재생 가능 + 미지원 안내 대상)인지 — 미리보기 분기용 */
export function isVideoFile(mimeType: string, name: string): boolean {
  const lowerMime = (mimeType || '').toLowerCase();
  return isPlayableVideo(mimeType, name) || isUnsupportedVideo(mimeType, name) || lowerMime.startsWith('video/');
}

export interface VideoStreamSource {
  url: string;
  via: 'onedrive' | 'r2';
}

/**
 * <video src>에 바로 넣을 수 있는 스트리밍 URL을 발급합니다.
 * 스트리밍이 불가능한 저장소(GitHub·Firebase 인라인)이거나 발급에 실패하면 null을 돌려주고,
 * 호출부(VideoPreview)가 Blob 폴백으로 이어갑니다.
 */
export async function resolveVideoStreamUrl(
  node: NasNode,
  githubConfig: GitHubStorageConfig | null
): Promise<VideoStreamSource | null> {
  if (node.type !== 'file') return null;

  if (isOneDriveNode(node)) {
    try {
      const url = await fetchOneDriveDirectDownloadUrl(githubConfig, node.githubPath || '');
      if (url) return { url, via: 'onedrive' };
    } catch {
      // 단기 URL 발급 실패 → Blob 폴백
    }
    return null;
  }

  if (isR2Node(node)) {
    const parsed = parseR2Path(node.githubPath || '');
    if (!parsed) return null;
    try {
      const view = readR2Config(isR2StorageConfig(githubConfig) ? githubConfig : null);
      const url = await presignR2(view.workerUrl, 'GET', parsed.key, VIDEO_STREAM_URL_EXPIRES_SEC);
      if (url) return { url, via: 'r2' };
    } catch {
      // presign 실패 → Blob 폴백
    }
    return null;
  }

  // GitHub Contents/Blobs API와 Firebase 인라인은 인증 헤더가 필요해 <video>가 직접 못 읽습니다.
  return null;
}
