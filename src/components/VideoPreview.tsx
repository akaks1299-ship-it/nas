import React, { useEffect, useRef, useState } from 'react';
import { Download, FileVideo, Loader2, TriangleAlert } from 'lucide-react';
import type { GitHubStorageConfig, NasNode } from '../types/nas';
import { fetchFileContent } from '../lib/nasService';
import { formatBytes } from '../lib/validation';
import {
  isPlayableVideo,
  isUnsupportedVideo,
  resolveVideoStreamUrl,
  VIDEO_BLOB_FALLBACK_MAX_BYTES,
} from '../lib/videoPreview';

type VideoPhase = 'resolving' | 'stream' | 'blob-loading' | 'blob' | 'unavailable';

interface VideoNotice {
  title: string;
  detail: string;
}

interface VideoPreviewProps {
  workspaceId: string;
  node: NasNode;
  githubConfig: GitHubStorageConfig | null;
  onDownload: (node: NasNode) => void;
}

/**
 * 상세 패널의 동영상 미리보기 (<video>)
 * ------------------------------------------------------------------
 * · OneDrive / R2: 단기 스트리밍 URL을 <video src>에 바로 연결 (Range 206으로 즉시 재생·탐색)
 * · GitHub / Firebase 인라인, 또는 스트리밍 URL 실패 시: 200MB 한도 안에서 Blob 폴백
 * · mkv 등 미지원 형식·코덱 오류·용량 초과: 안내 메시지 + 다운로드 버튼
 * · 닫기/다른 파일로 전환: pause → removeAttribute('src') → load() + Blob URL 해제
 */
export function VideoPreview({ workspaceId, node, githubConfig, onDownload }: VideoPreviewProps) {
  const [phase, setPhase] = useState<VideoPhase>('resolving');
  const [videoSrc, setVideoSrc] = useState<string | null>(null);
  const [streamVia, setStreamVia] = useState<'onedrive' | 'r2' | null>(null);
  const [progress, setProgress] = useState<{ loaded: number; total: number } | null>(null);
  const [notice, setNotice] = useState<VideoNotice | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const runIdRef = useRef(0);
  const retryBlobRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const runId = ++runIdRef.current;
    const abort = new AbortController();
    let objectUrl: string | null = null;

    const alive = () => runId === runIdRef.current && !abort.signal.aborted;

    setPhase('resolving');
    setVideoSrc(null);
    setStreamVia(null);
    setProgress(null);
    setNotice(null);
    retryBlobRef.current = null;

    const showUnavailable = (title: string, detail: string) => {
      if (!alive()) return;
      setVideoSrc(null);
      setPhase('unavailable');
      setNotice({ title, detail });
    };

    const loadBlobFallback = async (titleOnTooBig?: string) => {
      if (!alive()) return;
      const size = node.size || 0;
      if (size > VIDEO_BLOB_FALLBACK_MAX_BYTES) {
        showUnavailable(
          titleOnTooBig || '이 동영상은 바로 불러올 수 없습니다.',
          `파일 크기가 ${formatBytes(size)}로 바로 불러오기 한도(${formatBytes(
            VIDEO_BLOB_FALLBACK_MAX_BYTES
          )})를 넘습니다. 다운로드한 뒤 기기의 동영상 앱에서 확인해 주세요.`
        );
        return;
      }
      setVideoSrc(null);
      setPhase('blob-loading');
      setProgress({ loaded: 0, total: size });
      try {
        const res = await fetchFileContent(workspaceId, node, githubConfig, {
          signal: abort.signal,
          onProgress: (loaded, total) => {
            if (!alive()) return;
            setProgress({ loaded, total: total || size });
          },
        });
        if (!alive()) {
          URL.revokeObjectURL(res.objectUrl);
          return;
        }
        objectUrl = res.objectUrl;
        setVideoSrc(res.objectUrl);
        setPhase('blob');
      } catch (err) {
        if (!alive() || (err instanceof Error && err.name === 'AbortError')) return;
        showUnavailable(
          '동영상을 불러오지 못했습니다.',
          err instanceof Error ? err.message : '잠시 후 다시 시도하거나 다운로드해 주세요.'
        );
      }
    };

    (async () => {
      if (isUnsupportedVideo(node.mimeType, node.name)) {
        const ext = (node.name.split('.').filter(Boolean).pop() || '').toUpperCase();
        showUnavailable(
          `${ext || '이 형식'} 동영상은 브라우저에서 바로 재생할 수 없습니다.`,
          '다운로드한 뒤 기기의 동영상 앱에서 열어 주세요.'
        );
        return;
      }
      if (!isPlayableVideo(node.mimeType, node.name)) {
        showUnavailable('이 파일 형식은 다운로드 후 확인할 수 있습니다.', '');
        return;
      }

      let streamUrl: string | null = null;
      let via: 'onedrive' | 'r2' | null = null;
      try {
        const stream = await resolveVideoStreamUrl(node, githubConfig);
        if (!alive()) return;
        if (stream) {
          streamUrl = stream.url;
          via = stream.via;
        }
      } catch {
        // 스트리밍 URL 발급 실패 → Blob 폴백
      }

      if (!alive()) return;
      if (streamUrl) {
        // 스트리밍 URL이 <video>에서 실패(onError)하면 한 번만 Blob 폴백을 시도합니다.
        retryBlobRef.current = () => {
          retryBlobRef.current = null;
          void loadBlobFallback('동영상 스트리밍을 시작하지 못했습니다.');
        };
        setStreamVia(via);
        setVideoSrc(streamUrl);
        setPhase('stream');
        return;
      }
      await loadBlobFallback();
    })();

    return () => {
      // 닫기·다른 파일 전환 시 즉시 재생을 멈추고 네트워크 요청을 끊습니다.
      runIdRef.current++;
      abort.abort();
      retryBlobRef.current = null;
      const v = videoRef.current;
      if (v) {
        try {
          v.pause();
        } catch {
          // ignore
        }
        v.removeAttribute('src');
        try {
          v.load();
        } catch {
          // ignore
        }
      }
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
    // node.id 가 바뀌면(다른 파일 전환) 항상 새로 준비합니다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId, node.id, node.githubPath, node.size, node.storageProvider, githubConfig]);

  const handleVideoError = () => {
    const code = videoRef.current?.error?.code ?? 0;
    // MEDIA_ERR_DECODE(3): 코덱 문제 → 다시 받아도 같으므로 바로 안내
    if (phase === 'stream' && code !== 3 && retryBlobRef.current) {
      const retry = retryBlobRef.current;
      retryBlobRef.current = null;
      retry();
      return;
    }
    setVideoSrc(null);
    setPhase('unavailable');
    if (code === 3 || code === 4) {
      setNotice({
        title: '이 동영상은 브라우저에서 재생할 수 없는 코덱/형식입니다.',
        detail: '다운로드한 뒤 기기의 동영상 앱에서 열어 주세요.',
      });
    } else {
      setNotice({
        title: '동영상을 재생하지 못했습니다.',
        detail: '재생 주소가 만료됐거나 네트워크가 끊겼을 수 있습니다. 다시 열거나 다운로드해 주세요.',
      });
    }
  };

  if (phase === 'resolving') {
    return (
      <div className="h-44 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-center gap-2 text-xs text-slate-500">
        <Loader2 className="w-4 h-4 animate-spin" />
        동영상 준비 중...
      </div>
    );
  }

  if (phase === 'blob-loading') {
    const loaded = progress?.loaded ?? 0;
    const total = progress?.total ?? 0;
    const percent = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : null;
    return (
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-2">
        <div className="flex items-center gap-2 text-xs text-slate-600">
          <Loader2 className="w-4 h-4 animate-spin text-amber-500" />
          <span className="tabular-nums">
            동영상 불러오는 중{percent !== null ? `... ${percent}%` : '...'}
          </span>
        </div>
        <div className="h-1.5 rounded-full bg-slate-200 overflow-hidden">
          <div
            className="h-full bg-amber-500 transition-all"
            style={{ width: `${percent ?? 5}%` }}
          />
        </div>
        <p className="text-[11px] font-mono tabular-nums text-slate-500">
          {formatBytes(loaded)}
          {total > 0 ? ` / ${formatBytes(total)}` : ''}
        </p>
      </div>
    );
  }

  if (phase === 'unavailable' || !videoSrc) {
    const title = notice?.title || '이 파일 형식은 다운로드 후 확인할 수 있습니다.';
    const detail = notice?.detail || '';
    const isWarn = Boolean(notice && isPlayableVideo(node.mimeType, node.name));
    return (
      <div className="p-5 rounded-lg border border-slate-200 bg-slate-50 text-center space-y-3">
        {isWarn ? (
          <TriangleAlert className="w-7 h-7 text-amber-500 mx-auto" />
        ) : (
          <FileVideo className="w-7 h-7 text-slate-400 mx-auto" />
        )}
        <div className="space-y-1">
          <p className="text-xs font-medium text-slate-700 break-words">{title}</p>
          {detail && (
            <p className="text-[11px] leading-relaxed text-slate-500 break-words">{detail}</p>
          )}
        </div>
        <button
          type="button"
          onClick={() => onDownload(node)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
        >
          <Download className="w-3.5 h-3.5" />
          다운로드
        </button>
      </div>
    );
  }

  return (
    <div>
      <div className="rounded-lg border border-slate-200 bg-black overflow-hidden">
        <video
          key={videoSrc}
          ref={videoRef}
          src={videoSrc}
          controls
          playsInline
          preload="metadata"
          onError={handleVideoError}
          className="max-h-[70vh] w-full bg-black rounded-lg"
        />
      </div>
      <p className="mt-1.5 text-[11px] text-slate-400">
        {phase === 'stream'
          ? `${streamVia === 'r2' ? 'R2' : 'OneDrive'} 원본 스트리밍 · 재생 위치 이동(빨리감기) 지원`
          : '기기로 임시 복사한 동영상입니다. 닫으면 바로 지워집니다.'}
      </p>
    </div>
  );
}
