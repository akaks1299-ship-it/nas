import React, { useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { collection, limit, onSnapshot, query, where } from 'firebase/firestore';
import {
  ArrowUpRight,
  Check,
  ChevronLeft,
  ChevronRight,
  CloudUpload,
  Download,
  FileText,
  FolderInput,
  Link2,
  Loader2,
  Maximize2,
  Minimize2,
  MessageSquare,
  Send,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import type { FileComment, GitHubStorageConfig, NasNode, WorkspaceRole } from '../types/nas';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  addFileComment,
  createShareLink,
  deleteFileComment,
  fetchFileContent,
  migrateInlineNodeToGitHub,
  updateNasNodeMeta,
} from '../lib/nasService';
import {
  AUDIO_PREVIEW_MAX_BYTES,
  canAdminWorkspace,
  canEditWorkspace,
  displayNameWithNickname,
  formatBytes,
  formatTimestamp,
  isAudioPreviewable,
  isImagePreviewable,
  isPdfPreviewable,
  SCHEMA_LIMITS,
} from '../lib/validation';
import { NodeIcon } from './FileExplorer';
import { VideoPreview } from './VideoPreview';
import { SpreadsheetPreview, isSpreadsheetPreviewable } from './SpreadsheetPreview';
import { HwpPreview, isHwpPreviewable } from './HwpPreview';
import { PdfPreview, PDF_PREVIEW_MAX_BYTES } from './PdfPreview';
import { DocxPreview, DOCX_PREVIEW_MAX_BYTES, isDocxPreviewable } from './DocxPreview';
import { PptxPreview, PPTX_PREVIEW_MAX_BYTES, isPptxPreviewable } from './PptxPreview';
import { ZipPreview, ZIP_PREVIEW_MAX_BYTES, isZipPreviewable } from './ZipPreview';
import { FullscreenViewer } from './FullscreenViewer';
import { resolveSwipeNavCandidate, resolveSwipeNavDirection } from '../lib/swipeNav';
import { isVideoFile } from '../lib/videoPreview';
import { folderSizeText, type FolderStats } from '../lib/folderSize';
import { trashDaysLeftBadge, trashDaysLeftText } from '../lib/trashRetention';

const OFFICE_PREVIEW_MAX_BYTES = 20 * 1024 * 1024;

/** 구형 .doc/.ppt처럼 브라우저 단독 렌더링이 어려운 형식 */
function isLegacyOfficeFile(mimeType: string, name: string): boolean {
  const lowerName = (name || '').toLowerCase();
  const lowerMime = (mimeType || '').toLowerCase();
  return (
    /\.(doc|ppt)$/.test(lowerName) ||
    lowerMime.includes('application/msword') ||
    lowerMime.includes('application/vnd.ms-powerpoint')
  );
}

/** 미리보기 가능한 형식이지만 파일 크기 한도를 넘었을 때의 안내 문구 */
function previewLimitNotice(node: NasNode): string | null {
  if (node.type !== 'file') return null;
  const notice = (label: string, limit: number) =>
    `${label} 파일이 ${formatBytes(limit)}를 넘어 미리보기를 생략했습니다. 다운로드해서 확인해 주세요.`;
  if (isPdfPreviewable(node.mimeType, node.name) && node.size > PDF_PREVIEW_MAX_BYTES) {
    return notice('PDF', PDF_PREVIEW_MAX_BYTES);
  }
  if (isDocxPreviewable(node.mimeType, node.name) && node.size > DOCX_PREVIEW_MAX_BYTES) {
    return notice('Word', DOCX_PREVIEW_MAX_BYTES);
  }
  if (isPptxPreviewable(node.mimeType, node.name) && node.size > PPTX_PREVIEW_MAX_BYTES) {
    return notice('PowerPoint', PPTX_PREVIEW_MAX_BYTES);
  }
  if (isSpreadsheetPreviewable(node.mimeType, node.name) && node.size > OFFICE_PREVIEW_MAX_BYTES) {
    return notice('엑셀/CSV', OFFICE_PREVIEW_MAX_BYTES);
  }
  if (isHwpPreviewable(node.mimeType, node.name) && node.size > OFFICE_PREVIEW_MAX_BYTES) {
    return notice('한글', OFFICE_PREVIEW_MAX_BYTES);
  }
  if (isAudioPreviewable(node.mimeType, node.name) && node.size > AUDIO_PREVIEW_MAX_BYTES) {
    return notice('오디오', AUDIO_PREVIEW_MAX_BYTES);
  }
  if (isZipPreviewable(node.mimeType, node.name) && node.size > ZIP_PREVIEW_MAX_BYTES) {
    return notice('ZIP', ZIP_PREVIEW_MAX_BYTES);
  }
  return null;
}

function FullscreenPreviewButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="mb-2 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg"
    >
      <Maximize2 className="w-3.5 h-3.5" />
      전체화면으로 보기
    </button>
  );
}

interface FileInspectorDrawerProps {
  workspaceId: string;
  node: NasNode;
  /** 폴더일 때 하위 전체 크기·개수 (폴더 크기 표시용) */
  folderStats?: FolderStats;
  user: User;
  currentRole: WorkspaceRole | null;
  /** uid -> 멤버 호칭 (호칭 값에서 구글 이름 대신 표시) */
  nicknameByUid?: Record<string, string>;
  githubConfig: GitHubStorageConfig | null;
  onClose: () => void;
  onToggleStar: (node: NasNode) => void;
  onDownload: (node: NasNode) => void;
  /** 다른 폴더로 옴기는 창을 엽니다. (휴지통 항목은 제외) */
  onRequestMove?: (node: NasNode) => void;
  onToast: (msg: string, tone?: 'default' | 'error') => void;
  siblings?: NasNode[];
  onSelectNode?: (node: NasNode) => void;
}

export function FileInspectorDrawer({
  workspaceId,
  node,
  folderStats,
  user,
  currentRole,
  nicknameByUid,
  githubConfig,
  onClose,
  onToggleStar,
  onDownload,
  onRequestMove,
  onToast,
  siblings,
  onSelectNode,
}: FileInspectorDrawerProps) {
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewBlob, setPreviewBlob] = useState<Blob | null>(null);
  const [textPreview, setTextPreview] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);

  // 좌우 스와이프·화살표로 같은 폴더의 이전/다음 파일 이동 (폴더 제외)
  const drawerRef = useRef<HTMLElement | null>(null);
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);
  const fileNav = resolveSwipeNavCandidate(siblings, node.id);
  const showFileNav = fileNav.index >= 0 && fileNav.files.length > 1;
  const navTargetRef = useRef<{ prev: NasNode | null; next: NasNode | null; active: boolean }>({
    prev: null,
    next: null,
    active: false,
  });
  navTargetRef.current = {
    prev: fileNav.prev,
    next: fileNav.next,
    active: showFileNav && Boolean(onSelectNode) && !fullscreen,
  };
  const onSelectNodeRef = useRef(onSelectNode);
  onSelectNodeRef.current = onSelectNode;

  const [description, setDescription] = useState(node.description);
  const [tagsText, setTagsText] = useState(node.tags.join(', '));
  const [savingMeta, setSavingMeta] = useState(false);
  const [migrating, setMigrating] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);

  const [comments, setComments] = useState<FileComment[]>([]);
  const [commentInput, setCommentInput] = useState('');
  const [sendingComment, setSendingComment] = useState(false);

  const canEdit = canEditWorkspace(currentRole);
  const isAdmin = canAdminWorkspace(currentRole);
  const limitNotice = previewLimitNotice(node);

  useEffect(() => {
    setDescription(node.description);
    setTagsText(node.tags.join(', '));
    setCopiedShare(false);
    setExpanded(false);
  }, [node.id, node.description, node.tags]);

  // Load preview for previewable files
  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    setPreviewUrl(null);
    setPreviewBlob(null);
    setTextPreview(null);
    setPreviewError(null);

    if (
      node.type !== 'file' ||
      node.storageProvider === 'external_link' ||
      node.storageProvider === 'none'
    ) {
      return;
    }

    // 오디오는 아래에서 Blob을 받아 <audio>로 재생합니다. 동영상은 VideoPreview가 직접 처리합니다.
    const isAudio = isAudioPreviewable(node.mimeType, node.name);
    if (!isAudio && isVideoFile(node.mimeType, node.name)) return;

    const canPreview =
      isImagePreviewable(node.mimeType, node.name) ||
      (isPdfPreviewable(node.mimeType, node.name) && node.size <= PDF_PREVIEW_MAX_BYTES) ||
      (isSpreadsheetPreviewable(node.mimeType, node.name) && node.size <= OFFICE_PREVIEW_MAX_BYTES) ||
      (isHwpPreviewable(node.mimeType, node.name) && node.size <= OFFICE_PREVIEW_MAX_BYTES) ||
      (isDocxPreviewable(node.mimeType, node.name) && node.size <= DOCX_PREVIEW_MAX_BYTES) ||
      (isPptxPreviewable(node.mimeType, node.name) && node.size <= PPTX_PREVIEW_MAX_BYTES) ||
      (isAudio && node.size <= AUDIO_PREVIEW_MAX_BYTES) ||
      (isZipPreviewable(node.mimeType, node.name) && node.size <= ZIP_PREVIEW_MAX_BYTES) ||
      node.size <= 350 * 1024;

    if (!canPreview) return;

    setPreviewLoading(true);
    fetchFileContent(workspaceId, node, githubConfig)
      .then((res) => {
        if (!active) {
          URL.revokeObjectURL(res.objectUrl);
          return;
        }
        createdUrl = res.objectUrl;
        setPreviewUrl(res.objectUrl);
        setPreviewBlob(res.blob);
        setTextPreview(res.textPreview);
      })
      .catch((err) => {
        if (!active) return;
        setPreviewError(err instanceof Error ? err.message : '미리보기를 불러올 수 없습니다.');
      })
      .finally(() => {
        if (active) setPreviewLoading(false);
      });

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [workspaceId, node.id, node.name, node.mimeType, node.size, node.storageProvider, node.githubSha, githubConfig]);

  // Subscribe to file comments
  useEffect(() => {
    const path = `workspaces/${workspaceId}/nodes/${node.id}/comments`;
    const q = query(
      collection(db, 'workspaces', workspaceId, 'nodes', node.id, 'comments'),
      where('workspaceId', '==', workspaceId),
      limit(50)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<FileComment, 'id'>) }))
          .sort((a, b) => (a.createdAt?.toMillis?.() ?? 0) - (b.createdAt?.toMillis?.() ?? 0));
        setComments(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, path)
    );
    return unsub;
  }, [workspaceId, node.id]);

  const handleSaveMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    setSavingMeta(true);
    try {
      const parsedTags = tagsText
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      await updateNasNodeMeta(workspaceId, node.id, { description, tags: parsedTags }, user);
      onToast('파일 메모와 태그가 저장되었습니다.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '저장 실패', 'error');
    } finally {
      setSavingMeta(false);
    }
  };

  const handleCreateShare = async () => {
    if (!canEdit) return;
    setSharing(true);
    try {
      const shareId = await createShareLink(workspaceId, node, user);
      const url = `${window.location.origin}${window.location.pathname}?ws=${encodeURIComponent(
        workspaceId
      )}&share=${encodeURIComponent(shareId)}`;
      await navigator.clipboard?.writeText(url).catch(() => {});
      setCopiedShare(true);
      onToast('공유 링크가 생성되어 클립보드에 복사되었습니다.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '공유 링크 생성 실패', 'error');
    } finally {
      setSharing(false);
    }
  };

  const handleMigrateToGitHub = async () => {
    if (!githubConfig || !canEdit) return;
    setMigrating(true);
    try {
      await migrateInlineNodeToGitHub(workspaceId, node, githubConfig, user);
      onToast('파일을 GitHub 저장소로 안전하게 이전했습니다.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'GitHub 이전 실패', 'error');
    } finally {
      setMigrating(false);
    }
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentInput.trim()) return;
    setSendingComment(true);
    try {
      await addFileComment(workspaceId, node.id, commentInput.trim(), user);
      setCommentInput('');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '댓글 등록 실패', 'error');
    } finally {
      setSendingComment(false);
    }
  };

  // 전체화면 미리보기가 열려 있으면 Esc는 먼저 전체화면만 닫습니다. (그 밖에는 App이 상세 패널을 닫습니다)
  useEffect(() => {
    if (!fullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return;
      e.preventDefault();
      e.stopPropagation();
      setFullscreen(false);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [fullscreen]);

  // 상세 페이지 좌우 스와이프: 입력칸·미디어·가로 스크롤 표/PDF/코드 영역 위에서는 가로채지 않습니다.
  useEffect(() => {
    const drawer = drawerRef.current;
    if (!drawer) return;
    const EXCLUDE_SELECTOR =
      'input, textarea, select, [contenteditable="true"], audio, video, pre, iframe, button, a, [data-fullscreen-viewer], [data-no-swipe-nav]';

    // 조상 요소 중 실제로 가로 스크롤이 가능한 곳(표·PDF 확대·코드 등)인지 확인합니다.
    const isInsideHorizontalScroller = (target: Element | null) => {
      let el: Element | null = target;
      while (el && el !== drawer) {
        const style = getComputedStyle(el);
        if (
          (style.overflowX === 'auto' || style.overflowX === 'scroll') &&
          el.scrollWidth > el.clientWidth + 1
        ) {
          return true;
        }
        el = el.parentElement;
      }
      return false;
    };

    const onTouchStart = (e: TouchEvent) => {
      swipeStartRef.current = null;
      if (!navTargetRef.current.active || e.touches.length !== 1) return;
      const target = e.target as Element | null;
      if (
        target &&
        typeof target.closest === 'function' &&
        target.closest(EXCLUDE_SELECTOR)
      ) {
        return;
      }
      if (isInsideHorizontalScroller(target)) return;
      const touch = e.touches[0];
      swipeStartRef.current = { x: touch.clientX, y: touch.clientY };
    };

    const onTouchMove = (e: TouchEvent) => {
      const start = swipeStartRef.current;
      if (!start) return;
      if (!navTargetRef.current.active || e.touches.length !== 1) {
        swipeStartRef.current = null;
        return;
      }
      const touch = e.touches[0];
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;
      // 세로로 스크롤하는 손짓이면 가로 넘김 추적을 접습니다.
      if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 12) {
        swipeStartRef.current = null;
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      const start = swipeStartRef.current;
      if (!start) return;
      swipeStartRef.current = null;
      if (!navTargetRef.current.active) return;
      const touch = e.changedTouches[0];
      if (!touch) return;
      const direction = resolveSwipeNavDirection(touch.clientX - start.x, touch.clientY - start.y);
      if (!direction) return;
      const targetNode = direction === 'prev' ? navTargetRef.current.prev : navTargetRef.current.next;
      if (targetNode) onSelectNodeRef.current?.(targetNode);
    };

    const onTouchCancel = () => {
      swipeStartRef.current = null;
    };

    drawer.addEventListener('touchstart', onTouchStart, { passive: true });
    drawer.addEventListener('touchmove', onTouchMove, { passive: true });
    drawer.addEventListener('touchend', onTouchEnd, { passive: true });
    drawer.addEventListener('touchcancel', onTouchCancel, { passive: true });
    return () => {
      drawer.removeEventListener('touchstart', onTouchStart);
      drawer.removeEventListener('touchmove', onTouchMove);
      drawer.removeEventListener('touchend', onTouchEnd);
      drawer.removeEventListener('touchcancel', onTouchCancel);
    };
  }, []);

  return (
    <aside
      ref={drawerRef}
      data-file-inspector=""
      data-overscroll-lock=""
      className={
        expanded
          ? 'fixed inset-0 z-50 w-full bg-white flex flex-col h-full overflow-hidden overscroll-none'
          : 'fixed inset-0 z-40 w-full bg-white flex flex-col h-full overflow-hidden overscroll-none md:static md:z-auto md:w-[min(640px,52vw)] lg:w-[min(760px,55vw)] md:shrink-0 md:border-l md:border-slate-200'
      }
    >
      {/* Header — 닫기 버튼은 항상 오른쪽에 고정(shrink-0)되고, 파일명은 min-w-0 truncate로 자리를 양보합니다. */}
      <div className="px-5 py-3.5 border-b border-slate-200 bg-white flex items-center justify-between gap-3 shrink-0 sticky top-0 z-10">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <NodeIcon node={node} className="w-5 h-5 shrink-0" />
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-semibold text-slate-900 truncate leading-snug" title={node.name}>
              {node.name}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
              {node.storageProvider === 'github' && (node.githubPath || '').startsWith('onedrive://')
                ? 'OneDrive'
                : node.storageProvider === 'github' && (node.githubPath || '').startsWith('r2://')
                  ? 'R2'
                  : node.storageProvider === 'github'
                    ? 'GitHub'
                  : node.storageProvider === 'firebase_inline'
                    ? 'Firebase'
                    : node.storageProvider === 'external_link'
                      ? '외부 링크'
                      : '폴더'}{' '}
              · {node.type === 'folder' ? folderSizeText(folderStats) : formatBytes(node.size)}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {showFileNav && (
            <div className="flex items-center gap-0.5 mr-0.5" data-file-nav="">
              <button
                type="button"
                onClick={() => {
                  if (fileNav.prev) onSelectNode?.(fileNav.prev);
                }}
                disabled={!fileNav.prev || !onSelectNode}
                aria-label="이전 파일"
                title="이전 파일 (좌우로 밀어 이동)"
                className="inline-flex items-center justify-center h-6 w-6 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span
                className="min-w-[30px] text-center text-[10px] font-mono tabular-nums text-slate-400 select-none"
                aria-label={`파일 ${fileNav.index + 1} / ${fileNav.files.length}`}
              >
                {fileNav.index + 1}/{fileNav.files.length}
              </span>
              <button
                type="button"
                onClick={() => {
                  if (fileNav.next) onSelectNode?.(fileNav.next);
                }}
                disabled={!fileNav.next || !onSelectNode}
                aria-label="다음 파일"
                title="다음 파일 (좌우로 밀어 이동)"
                className="inline-flex items-center justify-center h-6 w-6 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-label={expanded ? '미리보기 축소' : '미리보기 전체화면으로 확대'}
            title={expanded ? '축소' : '전체화면'}
            className="hidden md:block p-1.5 text-slate-400 hover:text-slate-700 rounded-md"
          >
            {expanded ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="상세 패널 닫기"
            title="닫기 (Esc)"
            className="inline-flex items-center justify-center shrink-0 h-8 w-8 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Action Bar */}
      {node.type === 'folder' && (
        <div className="px-5 py-3 border-b border-slate-200 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onDownload(node)}
            title="이 폴더와 하위 폴더의 파일을 ZIP 하나로 내려받습니다"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            폴더 통째로 ZIP 다운로드
          </button>
          {canEdit && !node.isTrashed && onRequestMove && (
            <button
              type="button"
              onClick={() => onRequestMove(node)}
              title="이 폴더를 다른 폴더로 이동"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
            >
              <FolderInput className="w-3.5 h-3.5" />
              폴더 이동
            </button>
          )}
        </div>
      )}

      {node.type === 'file' && (
        <div className="px-5 py-3 border-b border-slate-200 flex flex-wrap items-center gap-2">
          {node.storageProvider === 'external_link' ? (
            <a
              href={node.externalUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap"
            >
              외부 링크 열기
              <ArrowUpRight className="w-3.5 h-3.5" />
            </a>
          ) : (
            <button
              type="button"
              onClick={() => onDownload(node)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              다운로드
            </button>
          )}

          {canEdit && !node.isTrashed && (
            <button
              type="button"
              onClick={handleCreateShare}
              disabled={sharing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
            >
              {copiedShare ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <Link2 className="w-3.5 h-3.5" />
              )}
              {copiedShare ? '링크 복사됨' : sharing ? '생성 중...' : '공유 링크'}
            </button>
          )}

          {canEdit && (
            <button
              type="button"
              onClick={() => onToggleStar(node)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
            >
              <Star
                className={`w-3.5 h-3.5 ${
                  node.isStarred ? 'fill-amber-400 text-amber-500' : 'text-slate-400'
                }`}
              />
              {node.isStarred ? '중요 해제' : '중요'}
            </button>
          )}

          {canEdit && !node.isTrashed && onRequestMove && (
            <button
              type="button"
              onClick={() => onRequestMove(node)}
              title="이 파일을 다른 폴더로 이동"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
            >
              <FolderInput className="w-3.5 h-3.5" />
              폴더 이동
            </button>
          )}
        </div>
      )}

      {/* Scrollable Inspector Body */}
      <div className="flex-1 overflow-y-auto overscroll-y-none p-5 space-y-6">
        {/* Preview Frame */}
        {node.type === 'file' && node.storageProvider !== 'external_link' && (
          <div>
            <h3 className="text-xs font-semibold text-slate-700 mb-2">파일 미리보기</h3>
            {isAudioPreviewable(node.mimeType, node.name) ? (
              previewUrl ? (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-4" data-audio-preview="">
                  <audio src={previewUrl} controls preload="metadata" className="w-full" />
                  <p className="mt-2 text-[11px] text-slate-500">
                    오디오 파일 · 브라우저에서 바로 재생합니다. 닫으면 임시 복사본은 지워집니다.
                  </p>
                </div>
              ) : previewLoading ? (
                <div className="h-64 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-center gap-2 text-xs text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  오디오 불러오는 중...
                </div>
              ) : previewError ? (
                <div className="p-4 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-600">
                  {previewError}
                </div>
              ) : (
                <div className="p-6 rounded-lg border border-slate-200 bg-slate-50 text-center">
                  <FileText className="w-7 h-7 text-slate-400 mx-auto mb-2" />
                  <p className="text-xs text-slate-600">
                    {limitNotice || '이 오디오 파일은 미리보기로 열 수 없습니다. 다운로드해서 확인해 주세요.'}
                  </p>
                </div>
              )
            ) : isVideoFile(node.mimeType, node.name) ? (
              <VideoPreview
                workspaceId={workspaceId}
                node={node}
                githubConfig={githubConfig}
                onDownload={onDownload}
              />
            ) : previewLoading ? (
              <div className="h-64 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-center gap-2 text-xs text-slate-500">
                <Loader2 className="w-4 h-4 animate-spin" />
                불러오는 중...
              </div>
            ) : previewError ? (
              <div className="p-4 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-600">
                {previewError}
              </div>
            ) : previewUrl && isImagePreviewable(node.mimeType, node.name) ? (
              <div className="rounded-lg border border-slate-200 bg-slate-50 overflow-hidden cursor-zoom-in" onClick={() => setFullscreen(true)}>
                <img
                  src={previewUrl}
                  alt={node.name}
                  referrerPolicy="no-referrer"
                  className="w-full max-h-[65vh] object-contain bg-slate-100"
                />
              </div>
            ) : previewBlob && isPdfPreviewable(node.mimeType, node.name) ? (
              <div>
                <FullscreenPreviewButton onClick={() => setFullscreen(true)} />
                <PdfPreview blob={previewBlob} fileName={node.name} />
              </div>
            ) : previewBlob && isDocxPreviewable(node.mimeType, node.name) ? (
              <div>
                <FullscreenPreviewButton onClick={() => setFullscreen(true)} />
                <DocxPreview blob={previewBlob} fileName={node.name} />
              </div>
            ) : previewBlob && isPptxPreviewable(node.mimeType, node.name) ? (
              <div>
                <FullscreenPreviewButton onClick={() => setFullscreen(true)} />
                <PptxPreview blob={previewBlob} fileName={node.name} />
              </div>
            ) : previewBlob && isSpreadsheetPreviewable(node.mimeType, node.name) ? (
              <div className="cursor-zoom-in" onClick={() => setFullscreen(true)}>
                <SpreadsheetPreview blob={previewBlob} fileName={node.name} />
              </div>
            ) : previewBlob && isHwpPreviewable(node.mimeType, node.name) ? (
              <div>
                <FullscreenPreviewButton onClick={() => setFullscreen(true)} />
                {/* 한글 미리보기: overflow-auto로 자유 스크롤, overscroll-y:auto로 상자가 끝에 닿으면 바깥 상세 패널로 자연스럽게 이어 스크롤합니다.
                    (바깥 패널의 overscroll-y-none이 페이지 새로고침은 막습니다.) */}
                <div
                  className="max-h-[65vh] overflow-auto overscroll-y-auto rounded-lg bg-slate-100 p-2"
                  style={{ overscrollBehaviorY: 'auto', touchAction: 'pan-x pan-y' }}
                >
                  <HwpPreview blob={previewBlob} fileName={node.name} />
                </div>
              </div>
            ) : previewBlob && isZipPreviewable(node.mimeType, node.name) ? (
              <div>
                <FullscreenPreviewButton onClick={() => setFullscreen(true)} />
                <ZipPreview blob={previewBlob} fileName={node.name} />
              </div>
            ) : limitNotice ? (
              <div className="p-6 rounded-lg border border-slate-200 bg-slate-50 text-center">
                <FileText className="w-7 h-7 text-slate-400 mx-auto mb-2" />
                <p className="text-xs text-slate-600">{limitNotice}</p>
              </div>
            ) : textPreview !== null ? (
              <pre className="p-3 rounded-lg border border-slate-200 bg-slate-50 text-[11px] font-mono text-slate-800 max-h-[65vh] overflow-auto overscroll-none whitespace-pre-wrap break-words">
                {textPreview.slice(0, 8000)}
              </pre>
            ) : (
              <div className="p-6 rounded-lg border border-slate-200 bg-slate-50 text-center">
                <FileText className="w-7 h-7 text-slate-400 mx-auto mb-2" />
                <p className="text-xs text-slate-600">
                  {isLegacyOfficeFile(node.mimeType, node.name)
                    ? '구형 형식(.doc/.ppt)은 다운로드 후 확인해 주세요. (.docx/.pptx는 미리보기 지원)'
                    : '이 파일 형식은 다운로드 후 확인할 수 있습니다.'}
                </p>
              </div>
            )}
          </div>
        )}

        {/* Migrate inline file to GitHub if available */}
        {node.type === 'file' && node.storageProvider === 'firebase_inline' && githubConfig && canEdit && (
          <div className="p-3.5 rounded-lg border border-blue-200 bg-blue-50/70">
            <p className="text-xs font-medium text-blue-900 mb-1">
              GitHub 저장소로 이전 가능
            </p>
            <p className="text-[11px] text-blue-800/80 mb-2.5">
              Firebase 임시 저장소에 보관된 파일입니다. 연결된 GitHub({githubConfig.owner}/{githubConfig.repo})로 옮기면 Firestore 용량을 절약할 수 있습니다.
            </p>
            <button
              type="button"
              onClick={handleMigrateToGitHub}
              disabled={migrating}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-md"
            >
              <CloudUpload className="w-3.5 h-3.5" />
              {migrating ? '이전 중...' : 'GitHub로 이전하기'}
            </button>
          </div>
        )}

        {/* Structured Metadata Table */}
        <div className="space-y-2 border-t border-slate-200 pt-4 text-xs">
          <h3 className="font-semibold text-slate-700 mb-2.5">상세 정보</h3>
          <dl className="space-y-2">
            <div className="flex justify-between gap-4">
              <dt className="text-slate-500">호칭</dt>
              <dd className="text-slate-900 font-medium text-right">
                {displayNameWithNickname(nicknameByUid, node.createdBy, node.createdByName)}
              </dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-slate-500">생성 일시</dt>
              <dd className="text-slate-700 font-mono tabular-nums text-right">
                {formatTimestamp(node.createdAt)}
              </dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-slate-500">최종 수정</dt>
              <dd className="text-slate-700 font-mono tabular-nums text-right">
                {formatTimestamp(node.updatedAt)}
              </dd>
            </div>
            {node.type === 'folder' && (
              <>
                <div className="flex justify-between gap-4">
                  <dt className="text-slate-500">하위 항목</dt>
                  <dd className="text-slate-700 tabular-nums text-right">
                    파일 {folderStats?.files ?? 0}개 · 폴더 {folderStats?.folders ?? 0}개
                  </dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-slate-500">폴더 전체 크기</dt>
                  <dd className="text-slate-900 font-semibold font-mono tabular-nums text-right">
                    {formatBytes(folderStats?.bytes ?? 0)}
                  </dd>
                </div>
              </>
            )}
            {node.isTrashed && (
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500">휴지통 자동 삭제</dt>
                <dd className="text-amber-700 font-medium text-right">
                  {trashDaysLeftBadge(node)} · {trashDaysLeftText(node)}
                </dd>
              </div>
            )}
            <div className="flex justify-between gap-4">
              <dt className="text-slate-500">MIME 유형</dt>
              <dd className="text-slate-700 font-mono text-right truncate max-w-[200px]">
                {node.mimeType || '—'}
              </dd>
            </div>
            {node.storageProvider === 'github' && (
              <>
                <div className="flex justify-between gap-4">
                  <dt className="text-slate-500">
                    {(node.githubPath || '').startsWith('onedrive://')
                      ? 'OneDrive 폴더'
                      : (node.githubPath || '').startsWith('r2://')
                        ? 'R2 버킷'
                        : 'GitHub 저장소'}
                  </dt>
                  <dd className="text-slate-700 font-mono text-right truncate max-w-[210px]">
                    {node.githubRepo}
                  </dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-slate-500">경로</dt>
                  <dd className="text-slate-700 font-mono text-right truncate max-w-[210px]" title={node.githubPath}>
                    {node.githubPath}
                  </dd>
                </div>
              </>
            )}
          </dl>
        </div>

        {/* Editable Description & Tags */}
        <form onSubmit={handleSaveMeta} className="space-y-3 border-t border-slate-200 pt-4">
          <h3 className="text-xs font-semibold text-slate-700">메모 및 태그</h3>
          <textarea
            rows={2}
            disabled={!canEdit}
            maxLength={SCHEMA_LIMITS.NODE_DESC_MAX}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="파일 버전이나 참고 사항을 적어두세요..."
            className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-blue-500 disabled:opacity-70"
          />
          <input
            type="text"
            disabled={!canEdit}
            value={tagsText}
            onChange={(e) => setTagsText(e.target.value)}
            placeholder="태그 (쉼표로 구분, 예: 계약서, 최종본)"
            className="w-full px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-blue-500 disabled:opacity-70"
          />
          {canEdit && (
            <button
              type="submit"
              disabled={savingMeta}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors"
            >
              {savingMeta ? '저장 중...' : '정보 저장'}
            </button>
          )}
        </form>

        {/* Team Comments */}
        <div className="border-t border-slate-200 pt-4 space-y-3">
          <h3 className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
            <MessageSquare className="w-3.5 h-3.5 text-slate-500" />
            팀원 코멘트 ({comments.length})
          </h3>

          <div className="space-y-2.5">
            {comments.length === 0 ? (
              <p className="text-xs text-slate-400">아직 등록된 코멘트가 없습니다.</p>
            ) : (
              comments.map((c) => (
                <div key={c.id} className="p-3 rounded-lg bg-slate-50 border border-slate-200/80 text-xs">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="font-semibold text-slate-900">{c.authorName}</span>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-mono tabular-nums text-slate-400">
                        {formatTimestamp(c.createdAt)}
                      </span>
                      {(isAdmin || c.authorId === user.uid) && (
                        <button
                          type="button"
                          onClick={() => deleteFileComment(workspaceId, node.id, c.id)}
                          aria-label="코멘트 삭제"
                          className="text-slate-400 hover:text-red-600"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                  <p className="text-slate-700 whitespace-pre-wrap leading-relaxed">{c.body}</p>
                </div>
              ))
            )}
          </div>

          <form onSubmit={handleAddComment} className="flex items-center gap-2 pt-1">
            <input
              type="text"
              maxLength={SCHEMA_LIMITS.COMMENT_BODY_MAX}
              value={commentInput}
              onChange={(e) => setCommentInput(e.target.value)}
              placeholder="코멘트 남기기..."
              className="flex-1 px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
            />
            <button
              type="submit"
              disabled={sendingComment || !commentInput.trim()}
              aria-label="코멘트 등록"
              className="p-2 text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg transition-colors shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          </form>
        </div>
      </div>
      {fullscreen && (previewUrl && isImagePreviewable(node.mimeType, node.name) ? (
        <FullscreenViewer
          name={node.name}
          imageUrl={previewUrl}
          onClose={() => setFullscreen(false)}
          onPrev={() => { const list=(siblings||[]).filter(n=>n.type==='file'&&isImagePreviewable(n.mimeType,n.name)).sort((a,b)=>a.name.localeCompare(b.name,'ko',{numeric:true,sensitivity:'base'})); const i=list.findIndex(n=>n.id===node.id); if(i>0) onSelectNode?.(list[i-1]); }}
          onNext={() => { const list=(siblings||[]).filter(n=>n.type==='file'&&isImagePreviewable(n.mimeType,n.name)).sort((a,b)=>a.name.localeCompare(b.name,'ko',{numeric:true,sensitivity:'base'})); const i=list.findIndex(n=>n.id===node.id); if(i>=0&&i<list.length-1) onSelectNode?.(list[i+1]); }}
        />
      ) : previewBlob && isPdfPreviewable(node.mimeType, node.name) ? (
        <FullscreenViewer name={node.name} onClose={() => setFullscreen(false)}>
          <div className="bg-slate-100 p-2 pt-16 sm:p-4 sm:pt-16 min-h-full">
            <PdfPreview blob={previewBlob} fileName={node.name} fullscreen />
          </div>
        </FullscreenViewer>
      ) : previewBlob && isDocxPreviewable(node.mimeType, node.name) ? (
        <FullscreenViewer name={node.name} onClose={() => setFullscreen(false)}>
          <div className="bg-slate-100 p-2 pt-16 sm:p-4 sm:pt-16 min-h-full">
            <DocxPreview blob={previewBlob} fileName={node.name} fullscreen />
          </div>
        </FullscreenViewer>
      ) : previewBlob && isPptxPreviewable(node.mimeType, node.name) ? (
        <FullscreenViewer name={node.name} onClose={() => setFullscreen(false)}>
          <div className="bg-slate-100 p-2 pt-16 sm:p-4 sm:pt-16 min-h-full">
            <PptxPreview blob={previewBlob} fileName={node.name} fullscreen />
          </div>
        </FullscreenViewer>
      ) : previewBlob && isSpreadsheetPreviewable(node.mimeType, node.name) ? (
        <FullscreenViewer name={node.name} onClose={() => setFullscreen(false)}>
          <SpreadsheetPreview blob={previewBlob} fileName={node.name} />
        </FullscreenViewer>
      ) : previewBlob && isHwpPreviewable(node.mimeType, node.name) ? (
        <FullscreenViewer name={node.name} onClose={() => setFullscreen(false)}>
          <div className="bg-slate-100 p-2 sm:p-4 min-h-full">
            <HwpPreview blob={previewBlob} fileName={node.name} />
          </div>
        </FullscreenViewer>
      ) : previewBlob && isZipPreviewable(node.mimeType, node.name) ? (
        <FullscreenViewer name={node.name} onClose={() => setFullscreen(false)}>
          <div className="bg-slate-100 p-2 pt-16 sm:p-4 sm:pt-16 min-h-full">
            <ZipPreview blob={previewBlob} fileName={node.name} fullscreen />
          </div>
        </FullscreenViewer>
      ) : null)}
    </aside>
  );
}
