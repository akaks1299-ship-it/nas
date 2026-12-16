import { useEffect, useRef, useState } from 'react';
import { FileImage } from 'lucide-react';
import type { GitHubStorageConfig, NasNode } from '../types/nas';
import {
  isImageThumbnailNode,
  loadNodeThumbnail,
  loadNodeThumbnailBlobFallback,
} from '../lib/thumbnailLoader';

interface NodeThumbnailProps {
  workspaceId: string;
  node: NasNode;
  githubConfig: GitHubStorageConfig | null;
  variant: 'list' | 'grid';
}

/**
 * 파일 목록(작은 10×10)과 격자 카드(상단 h-28)에 원본 사진의 작은 미리보기를 표시합니다.
 * · 화면에 가까워질 때(IntersectionObserver) 지연 로드
 * · 로딩 중이거나 실패하면 기존 이미지 아이콘으로 폴백
 */
export function NodeThumbnail({ workspaceId, node, githubConfig, variant }: NodeThumbnailProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const nodeRef = useRef(node);
  const configRef = useRef(githubConfig);
  nodeRef.current = node;
  configRef.current = githubConfig;

  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [shouldLoad, setShouldLoad] = useState(false);
  const triedBlobFallbackRef = useRef(false);

  const candidate = isImageThumbnailNode(node);
  const nodeKey = `${node.id}|${node.storageProvider}|${node.githubPath}|${node.githubSha}|${node.size}`;

  // 다른 파일로 바뀌면 상태 초기화
  useEffect(() => {
    setUrl(null);
    setFailed(false);
    setShouldLoad(false);
    triedBlobFallbackRef.current = false;
  }, [nodeKey]);

  // 목록이 길어도 한 번에 다 불러오지 않도록 화면에 가까워졌을 때만 로드 시작
  useEffect(() => {
    if (!candidate) return;
    const el = containerRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      setShouldLoad(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setShouldLoad(true);
          observer.disconnect();
        }
      },
      { rootMargin: '240px 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [candidate, nodeKey]);

  useEffect(() => {
    if (!candidate || !shouldLoad) return;
    let cancelled = false;
    loadNodeThumbnail(workspaceId, nodeRef.current, configRef.current)
      .then((result) => {
        if (cancelled) return;
        setUrl(result.url);
        setFailed(false);
      })
      .catch((err) => {
        console.warn('Thumbnail load failed:', nodeRef.current.name, err);
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [candidate, shouldLoad, workspaceId, nodeKey]);

  const handleImgError = () => {
    if (triedBlobFallbackRef.current) {
      setUrl(null);
      setFailed(true);
      return;
    }
    triedBlobFallbackRef.current = true;
    loadNodeThumbnailBlobFallback(workspaceId, nodeRef.current, configRef.current)
      .then((result) => {
        setUrl(result.url);
        setFailed(false);
      })
      .catch((err) => {
        console.warn('Thumbnail blob fallback failed:', nodeRef.current.name, err);
        setUrl(null);
        setFailed(true);
      });
  };

  const boxClass =
    variant === 'list'
      ? 'w-10 h-10 rounded-md overflow-hidden bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0'
      : 'w-full h-28 rounded-lg overflow-hidden bg-slate-100 border border-slate-200 flex items-center justify-center';
  const imgClass = variant === 'list' ? 'w-10 h-10 object-cover' : 'w-full h-28 object-cover';

  return (
    <div
      ref={containerRef}
      className={boxClass}
      data-node-thumbnail={node.id}
      data-thumbnail-variant={variant}
    >
      {url && !failed ? (
        <img
          src={url}
          alt={`${node.name} 미리보기`}
          loading="lazy"
          decoding="async"
          draggable={false}
          className={imgClass}
          onError={handleImgError}
        />
      ) : (
        <FileImage
          className={`${variant === 'list' ? 'w-4 h-4' : 'w-6 h-6'} text-emerald-600`}
        />
      )}
    </div>
  );
}
