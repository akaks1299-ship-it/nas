import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpDown,
  CheckSquare,
  ChevronRight,
  Download,
  ExternalLink,
  FileArchive,
  FileCode,
  FileImage,
  FileText,
  FileVideo,
  Folder,
  FolderInput,
  FolderUp,
  FolderPlus,
  GripVertical,
  LayoutGrid,
  List,
  MoreVertical,
  Pencil,
  RefreshCw,
  RotateCcw,
  Search,
  Star,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  FileCategory,
  GitHubStorageConfig,
  NasNode,
  NavSection,
  SortDirection,
  SortField,
  StorageEngine,
  UploadNotifyKind,
  UploadOptions,
  WorkspaceRole,
} from '../types/nas';
import { isImageThumbnailNode } from '../lib/thumbnailLoader';
import { isVideoFile } from '../lib/videoPreview';
import { buildFolderStats, folderSizeShort, folderSizeText, folderSizeTitle } from '../lib/folderSize';
import { trashDaysLeftBadge, trashDaysLeftText } from '../lib/trashRetention';
import { APP_VERSION } from '../lib/version';
import { refreshLatestVersion } from '../lib/appRefresh';
import {
  PULL_REFRESH_THRESHOLD,
  classifyPullGesture,
  dampedPullDistance,
  shouldTriggerPullRefresh,
} from '../lib/pullToRefresh';
import {
  DAILY_WORK_FOLDER_DEFAULT,
  buildWorkFolderTitle,
  findDailyWorkFolder,
  findMonthFolder,
  formatWorkPhotoPathLabel,
  hasWorkDatePrefix,
  monthFolderDefaultName,
  resolveWorkPhotoPathPreview,
} from '../lib/workPhotoPath';
import { NodeThumbnail } from './NodeThumbnail';
import { MoveNodesModal } from './MoveNodesModal';
import {
  canAdminWorkspace,
  canEditWorkspace,
  displayNameWithNickname,
  formatBytes,
  formatShortDate,
  formatTimestamp,
  getFileCategory,
  SCHEMA_LIMITS,
} from '../lib/validation';

interface FileExplorerProps {
  mode: Extract<NavSection, 'drive' | 'recent' | 'starred' | 'trash'>;
  nodes: NasNode[];
  loading: boolean;
  currentFolderId: string;
  onChangeFolder: (folderId: string) => void;
  selectedNodeId: string | null;
  onSelectNode: (node: NasNode) => void;
  workspaceId: string;
  githubConfig: GitHubStorageConfig | null;
  currentRole: WorkspaceRole | null;
  currentUserId: string;
  /** uid -> 멤버 호칭 (호칭 열·검색에서 구글 이름 대신 표시) */
  nicknameByUid?: Record<string, string>;
  /** 버전 배지 클릭 (세 번 누르면 퀵메모 이스터에그) */
  onVersionClick?: () => void;
  githubConnected: boolean;
  storageEngine?: StorageEngine;
  storageUsage?: {
    usedBytes: number;
    limitBytes: number;
    percent: number;
  };
  onUploadFiles: (files: FileList | File[], options?: UploadOptions) => void | Promise<void>;
  /** 휴지통의 모든 항목을 즉시 영구 삭제합니다. */
  onEmptyTrash: () => Promise<void>;  /** 새 폴더를 만들고 생성된 폴더 ID를 반환합니다. parentId를 주면 그 폴더 아래에 만듭니다. */
  onCreateFolder: (
    name: string,
    options?: { parentId?: string; silent?: boolean; getOrCreate?: boolean }
  ) => Promise<string | void>;
  onAddExternalLink: (name: string, url: string, description: string) => Promise<void>;
  onToggleStar: (node: NasNode) => void;
  onTrashOrRestore: (node: NasNode, toTrash: boolean) => void;
  onPermanentDelete: (node: NasNode) => void;
  onRenameOrMove: (node: NasNode, newName: string, newParentId: string) => Promise<void>;
  onDownloadNode: (node: NasNode) => void;
  /** 선택한 여러 항목 내려받기 (파일 1개는 바로, 2개 이상·폴더 포함은 ZIP 하나로) */
  onDownloadSelection: (nodes: NasNode[]) => void;
  /** 선택한 여러 항목을 한 번에 휴지통으로 보내거나 복원 */
  onBulkTrashOrRestore: (nodes: NasNode[], toTrash: boolean) => Promise<{ ok: number; failed: number }>;
  /** 선택한 여러 항목을 한 번에 영구 삭제 */
  onBulkPermanentDelete: (
    nodes: NasNode[]
  ) => Promise<{ ok: number; failed: number; skipped: number }>;
  /** 선택한 파일·폴더를 다른 폴더(또는 최상위)로 옮깁니다. */
  onMoveNodes: (targets: NasNode[], targetParentId: string) => Promise<void>;
  onOpenStorageSetup: () => void;
}

// 필터 탭은 「전체 · 문서 · 이미지 · 동영상」 4개만 둡니다.
// (폴더·코드·압축 탭은 2026-12-17 요청으로 제거 — 코드·압축 파일은 「전체」에서 보입니다.)
const CATEGORY_TABS: { id: FileCategory; label: string }[] = [
  { id: 'all', label: '전체' },
  { id: 'document', label: '문서' },
  { id: 'image', label: '이미지' },
  { id: 'video', label: '동영상' },
];

// 내부 파일·폴더 이동 드래그에만 쓰는 커스텀 MIME (외부 파일 업로드 드롭과 구분)
const NAS_NODE_DRAG_MIME = 'application/x-nas-node-ids';

// 폴더 통째로 업로드: 파일 1개와 그 파일이 들어갈 상대 폴더 경로('' = 현재 폴더 바로 아래)
type FolderUploadEntry = { file: File; dirPath: string };
// 한 번에 올릴 수 있는 파일 수 상한을 넘으면 진행 전에 확인을 받습니다.
const FOLDER_UPLOAD_CONFIRM_THRESHOLD = 500;

/** 드롭된 FileSystemEntry(파일·폴더)를 재귀 탐색해 파일 목록과 빈 폴더 경로를 모읍니다. */
async function collectDroppedEntries(
  roots: FileSystemEntry[]
): Promise<{ entries: FolderUploadEntry[]; emptyDirs: string[] }> {
  const entries: FolderUploadEntry[] = [];
  const emptyDirs: string[] = [];

  const readAllChildren = (dir: FileSystemDirectoryEntry) =>
    new Promise<FileSystemEntry[]>((resolve, reject) => {
      const reader = dir.createReader();
      const all: FileSystemEntry[] = [];
      const readBatch = () =>
        reader.readEntries((batch) => {
          if (batch.length === 0) {
            resolve(all);
            return;
          }
          all.push(...batch);
          readBatch(); // readEntries는 한 번에 일부만 줄 수 있어 빈 배치가 올 때까지 반복
        }, reject);
      readBatch();
    });

  const walk = async (entry: FileSystemEntry, parentPath: string): Promise<void> => {
    if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) =>
        (entry as FileSystemFileEntry).file(resolve, reject)
      );
      entries.push({ file, dirPath: parentPath });
      return;
    }
    if (entry.isDirectory) {
      const dirPath = parentPath ? `${parentPath}/${entry.name}` : entry.name;
      const children = await readAllChildren(entry as FileSystemDirectoryEntry);
      if (children.length === 0) emptyDirs.push(dirPath);
      for (const child of children) {
        await walk(child, dirPath);
      }
    }
  };

  for (const root of roots) {
    await walk(root, '');
  }
  return { entries, emptyDirs };
}
// 텍스트 파일 이름: 확장자로 볼 수 있는 꼬리(.txt·.md·.json 등)만 확장자로 인정합니다.
const TEXT_FILE_EXTENSION_RE = /\.[A-Za-z0-9]{1,10}$/;
// OneDrive·Windows에서 파일 이름에 쓸 수 없는 문자(제어문자 포함)
const INVALID_FILENAME_CHARS_RE = /[\\/:*?"<>|\u0000-\u001f]/;
// 마우스 롱프레스(길게 눌러 선택) 시간과 허용 흔들림
const LONG_PRESS_MS = 480;
const LONG_PRESS_MOVE_TOLERANCE = 8;
// 모바일 터치: 항목 본문을 길게 누르면(320ms) 선택 모드로 진입하고,
// 드래그 이동은 ⋮⋮ 핸들을 누른 뒤 10px 이상 끌 때만 시작합니다.
const TOUCH_LONG_PRESS_MS = 320;
const TOUCH_DRAG_START_DISTANCE = 10;

// 안드로이드 Chrome 터치 드래그 제스처 상태 (pointercancel과 무관하게 touch 이벤트로 끝까지 추적)
type TouchDragGesture = {
  touchId: number;
  node: NasNode;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  armed: boolean;
  dragging: boolean;
  fromHandle: boolean;
  ids: string[];
  hoverKey: string | null;
  hoverTargetParentId: string | null;
  timer: number | null;
  moveHandler: ((ev: TouchEvent) => void) | null;
  endHandler: ((ev: TouchEvent) => void) | null;
  cancelHandler: ((ev: TouchEvent) => void) | null;
};

/** 이름에 박힌 날짜를 정렬용 숫자로 바꿉니다. (일일작업 최신 날짜순 정렬용)
 *  「2026년 12월 22일」·「2026년 12월」·「12월」·「22일 제목」·「2026-12-22」 형태를 인식하고,
 *  날짜가 없으면 null을 반환합니다. */
const parseNameDateKey = (name: string): number | null => {
  const trimmed = name.trim();
  let m = trimmed.match(/^(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일/);
  if (m) return Number(m[1]) * 10000 + Number(m[2]) * 100 + Number(m[3]);
  m = trimmed.match(/^(\d{4})년\s*(\d{1,2})월/);
  if (m) return Number(m[1]) * 10000 + Number(m[2]) * 100;
  m = trimmed.match(/^(\d{4})[-._](\d{1,2})(?:[-._](\d{1,2}))?/);
  if (m) return Number(m[1]) * 10000 + Number(m[2]) * 100 + Number(m[3] ?? 0);
  m = trimmed.match(/^(\d{1,2})월/);
  if (m) return Number(m[1]) * 100;
  m = trimmed.match(/^(\d{1,2})일(?=$|[\s_\-])/);
  if (m) return Number(m[1]);
  return null;
};

export function NodeIcon({ node, className = 'w-4 h-4' }: { node: NasNode; className?: string }) {
  if (node.type === 'folder') return <Folder className={`${className} text-blue-600`} />;
  if (node.storageProvider === 'external_link')
    return <ExternalLink className={`${className} text-slate-600`} />;
  if (isVideoFile(node.mimeType, node.name))
    return <FileVideo className={`${className} text-rose-500`} />;
  const cat = getFileCategory(node.type, node.mimeType, node.name);
  switch (cat) {
    case 'image':
      return <FileImage className={`${className} text-emerald-600`} />;
    case 'code':
      return <FileCode className={`${className} text-amber-600`} />;
    case 'archive':
      return <FileArchive className={`${className} text-slate-600`} />;
    default:
      return <FileText className={`${className} text-slate-600`} />;
  }
}

export function FileExplorer({
  mode,
  nodes,
  loading,
  currentFolderId,
  onChangeFolder,
  selectedNodeId,
  onSelectNode,
  workspaceId,
  githubConfig,
  currentRole,
  currentUserId,
  nicknameByUid,
  onVersionClick,
  githubConnected,
  storageEngine = githubConnected ? 'github' : 'firebase_inline',
  storageUsage,
  onUploadFiles,
  onEmptyTrash,
  onCreateFolder,
  onAddExternalLink,
  onToggleStar,
  onTrashOrRestore,
  onPermanentDelete,
  onRenameOrMove,
  onDownloadNode,
  onDownloadSelection,
  onBulkTrashOrRestore,
  onBulkPermanentDelete,
  onMoveNodes,
  onOpenStorageSetup,
}: FileExplorerProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  // 메인 목록 스크롤 컨테이너 — 당겨서 새로고침(v51)은 이 컨테이너가 맨 위일 때만 동작합니다.
  const scrollRef = useRef<HTMLDivElement | null>(null);
  // 버전 배지 옆 새로고침 아이콘의 회전 상태
  const [manualRefreshing, setManualRefreshing] = useState(false);
  // 당겨서 새로고침 인디케이터 상태
  const [pullDistance, setPullDistance] = useState(0);
  const [pullRefreshing, setPullRefreshing] = useState(false);
  const pullStartRef = useRef<{ startX: number; startY: number } | null>(null);
  const pullDistanceRef = useRef(0);
  // webkitdirectory 폴더 선택을 지원하지 않는 환경(일부 모바일 브라우저)에서는 버튼을 숨깁니다.
  const [folderUploadSupported] = useState(
    () => typeof document !== 'undefined' && 'webkitdirectory' in document.createElement('input')
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [category, setCategory] = useState<FileCategory>('all');
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');
  // 휴지통은 수정 날짜 내림차순(최근 항목이 맨 위)을 기본 정렬로 씁니다. 일반 화면은 기존처럼 이름 오름차순입니다.
  const [sortField, setSortField] = useState<SortField>(mode === 'trash' ? 'updatedAt' : 'name');
  const [sortDir, setSortDir] = useState<SortDirection>(mode === 'trash' ? 'desc' : 'asc');
  // 사용자가 현재 폴더에서 정렬을 직접 바꿨는지 — 바꿨으면 그 선택을 존중하고,
  // 안 바꿨으면 일일작업 하위에서는 최신 날짜순을 기본값으로 씁니다. 폴더를 옮기면 초기화합니다.
  const [sortTouched, setSortTouched] = useState(false);
  useEffect(() => {
    setSortTouched(false);
  }, [currentFolderId, mode]);
  const prevModeRef = useRef(mode);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  // 기본값 OFF = 사진 자동 압축 업로드, 사용자가 직접 체크해야만 원본 화질로 업로드합니다.
  const [preserveOriginal, setPreserveOriginal] = useState(false);

  // 작업 사진(작업 사진 올리기 버튼은 1장 이상, 파일 업로드·드래그는 2장 이상)을 올리면 작업 제목을 필수로 받는 모달 스테이트
  const [pendingPhotoFiles, setPendingPhotoFiles] = useState<File[] | null>(null);
  // 모달을 연 진입점 기준 푸시 알림 종류 — "작업 사진 올리기" 버튼이면 작업 사진,
  // 파일 업로드·드래그로 이미지 2장 이상을 올려 모달이 뜬 경우면 일반 파일로 분류합니다.
  const [pendingPhotoNotifyKind, setPendingPhotoNotifyKind] =
    useState<UploadNotifyKind>('file');
  const [photoFolderName, setPhotoFolderName] = useState('');
  const [photoPreserveOriginal, setPhotoPreserveOriginal] = useState(false);
  // 모달을 연 날짜(오늘 날짜 접두사·월 폴더 미리보기 기준)
  const [photoToday, setPhotoToday] = useState<Date>(() => new Date());

  // 텍스트 파일 만들기 모달 (이름 + 내용을 입력해 현재 폴더에 업로드)
  const [textModalOpen, setTextModalOpen] = useState(false);
  const [textFileName, setTextFileName] = useState('');
  const [textContent, setTextContent] = useState('');
  const [textError, setTextError] = useState<string | null>(null);

  // Modals
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [linkName, setLinkName] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [linkDesc, setLinkDesc] = useState('');
  const [editNode, setEditNode] = useState<NasNode | null>(null);
  const [editName, setEditName] = useState('');
  const [editParentId, setEditParentId] = useState('root');
  const [modalBusy, setModalBusy] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  // 휴지통 비우기 확인 모달
  const [emptyTrashOpen, setEmptyTrashOpen] = useState(false);
  const [emptyTrashBusy, setEmptyTrashBusy] = useState(false);
  const [emptyTrashError, setEmptyTrashError] = useState<string | null>(null);

  // 다중 선택 모드 (선택 버튼으로 켜고, 상단 선택 바에서 다운로드·삭제·취소)
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  // 선택 항목 영구 삭제 확인 모달
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);

  // 이동할 폴더를 고르는 모달 (선택 바 · 격자 카드에서 열립니다)
  const [moveTargets, setMoveTargets] = useState<NasNode[] | null>(null);

  // 드래그로 이동: 드래그 중인 노드 ID 목록과 드롭 하이라이트 대상 키
  const [draggingIds, setDraggingIds] = useState<string[]>([]);
  const [dragOverKey, setDragOverKey] = useState<string | null>(null);
  const dragNodeIdsRef = useRef<string[] | null>(null);

  // 길게 눌러 선택(롱프레스)
  const longPressTimerRef = useRef<number | null>(null);
  const longPressStartRef = useRef<{ x: number; y: number; pointerId: number } | null>(null);
  const longPressTriggeredRef = useRef(false);
  const longPressClickResetRef = useRef<number | null>(null);
  // 터치 드래그 이동 상태
  const [touchDrag, setTouchDrag] = useState<{ x: number; y: number; label: string } | null>(null);
  const touchGestureRef = useRef<TouchDragGesture | null>(null);
  // 덱스 등에서 마우스 입력과 함께 따라오는 터치 이벤트를 무시하기 위한 마지막 마우스 입력 시각
  const lastMouseAtRef = useRef(0);
  // 마우스 커스텀 드래그 추적 해제 함수 (언마운트 정리용)
  const mouseDragCleanupRef = useRef<(() => void) | null>(null);
  // Shift+클릭 범위 선택 기준이 되는 마지막으로 클릭·체크한 항목
  const lastAnchorIdRef = useRef<string | null>(null);

  // 우클릭 컨텍스트 메뉴
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    node: NasNode;
  } | null>(null);
  const [contextMenuPos, setContextMenuPos] = useState<{ left: number; top: number } | null>(null);
  const contextMenuRef = useRef<HTMLDivElement | null>(null);

  // 키보드 ↑/↓ 포커스 커서
  const [keyboardFocusId, setKeyboardFocusId] = useState<string | null>(null);

  const canEdit = canEditWorkspace(currentRole);
  const isAdmin = canAdminWorkspace(currentRole);

  // 당겨서 새로고침은 파일 미리보기(상세 패널)·모달·선택 모드·드래그 중에는 발동하지 않습니다.
  const pullRefreshBlocked =
    Boolean(selectedNodeId) ||
    selectionMode ||
    loading ||
    pullRefreshing ||
    Boolean(pendingPhotoFiles) ||
    textModalOpen ||
    newFolderOpen ||
    linkModalOpen ||
    Boolean(editNode) ||
    emptyTrashOpen ||
    bulkDeleteOpen ||
    Boolean(moveTargets) ||
    Boolean(contextMenu) ||
    draggingIds.length > 0 ||
    Boolean(touchDrag);
  const pullBlockedRef = useRef(pullRefreshBlocked);
  pullBlockedRef.current = pullRefreshBlocked;

  const handleRefreshApp = () => {
    if (manualRefreshing) return;
    setManualRefreshing(true);
    void refreshLatestVersion();
  };

  // 메인 목록에서만 동작하는 당겨서 새로고침 (파일 보기·미리보기·모달·드래그·가로 스와이프에는 발동하지 않음)
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;

    const resetPull = () => {
      pullStartRef.current = null;
      pullDistanceRef.current = 0;
      setPullDistance(0);
    };

    // 길게 눌러 선택·핸들 드래그처럼 실제로 드래그 중인 제스처가 있으면 양보합니다.
    const hasActiveDragGesture = () => {
      const g = touchGestureRef.current;
      return Boolean(g && (g.armed || g.dragging || g.fromHandle));
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        resetPull();
        return;
      }
      if (pullBlockedRef.current || hasActiveDragGesture() || scroller.scrollTop > 0) return;
      const target = e.target as Element | null;
      if (
        target &&
        typeof target.closest === 'function' &&
        target.closest(
          'button, a, input, textarea, select, [contenteditable="true"], .nas-drag-handle, [data-drag-handle], [data-no-pull-refresh]'
        )
      ) {
        return;
      }
      const touch = e.touches[0];
      pullStartRef.current = { startX: touch.clientX, startY: touch.clientY };
      pullDistanceRef.current = 0;
      setPullDistance(0);
    };

    const onTouchMove = (e: TouchEvent) => {
      const start = pullStartRef.current;
      if (!start) return;
      if (e.touches.length !== 1 || pullBlockedRef.current || hasActiveDragGesture() || scroller.scrollTop > 0) {
        resetPull();
        return;
      }
      const touch = e.touches[0];
      const dx = touch.clientX - start.startX;
      const dy = touch.clientY - start.startY;
      const kind = classifyPullGesture(dx, dy);
      if (kind === 'cancel') {
        resetPull();
        return;
      }
      if (kind === 'pull') {
        const next = dampedPullDistance(dy);
        pullDistanceRef.current = next;
        setPullDistance(next);
      }
    };

    const onTouchEnd = () => {
      if (!pullStartRef.current) return;
      const distance = pullDistanceRef.current;
      pullStartRef.current = null;
      pullDistanceRef.current = 0;
      if (shouldTriggerPullRefresh(distance) && !pullBlockedRef.current) {
        setPullDistance(0);
        setPullRefreshing(true);
        void refreshLatestVersion();
        return;
      }
      setPullDistance(0);
    };

    scroller.addEventListener('touchstart', onTouchStart, { passive: true });
    scroller.addEventListener('touchmove', onTouchMove, { passive: true });
    scroller.addEventListener('touchend', onTouchEnd, { passive: true });
    scroller.addEventListener('touchcancel', onTouchEnd, { passive: true });
    return () => {
      scroller.removeEventListener('touchstart', onTouchStart);
      scroller.removeEventListener('touchmove', onTouchMove);
      scroller.removeEventListener('touchend', onTouchEnd);
      scroller.removeEventListener('touchcancel', onTouchEnd);
    };
  }, []);

  // 텍스트 파일 최종 이름: 확장자를 쓰지 않았으면 .txt를 붙이고, 끝의 점·공백은 정리합니다.
  const textFileBaseName = textFileName.trim().replace(/[. ]+$/g, '');
  const textFinalName = textFileBaseName
    ? TEXT_FILE_EXTENSION_RE.test(textFileBaseName)
      ? textFileBaseName
      : `${textFileBaseName}.txt`
    : '';
  // UTF-8 바이트 수 (한글 1자 = 3바이트)
  const textByteLength = useMemo(() => new TextEncoder().encode(textContent).length, [textContent]);
  // 저장소 안내 배너는 평소 숨기고, 저장 상한의 80% 이상 사용 중일 때만 표시합니다.
  const showStorageBanner = Boolean(
    storageUsage &&
      storageUsage.limitBytes > 0 &&
      storageUsage.usedBytes / storageUsage.limitBytes >= 0.8
  );

  // Build folder breadcrumb chain
  const breadcrumbs = useMemo(() => {
    const chain: { id: string; name: string }[] = [];
    if (mode !== 'drive') return chain;
    const map = new Map(nodes.map((n) => [n.id, n]));
    let cursor = currentFolderId;
    const seen = new Set<string>();
    while (cursor && cursor !== 'root' && !seen.has(cursor)) {
      seen.add(cursor);
      const item = map.get(cursor);
      if (!item) break;
      chain.unshift({ id: item.id, name: item.name });
      cursor = item.parentId;
    }
    return chain;
  }, [mode, nodes, currentFolderId]);

  const allFolders = useMemo(
    () => nodes.filter((n) => n.type === 'folder' && !n.isTrashed),
    [nodes]
  );

  const textTargetFolderLabel =
    mode === 'drive' && breadcrumbs.length > 0 ? breadcrumbs[breadcrumbs.length - 1].name : '전체 파일';

  // 작업 사진 올리기 미리보기: 오늘 날짜 기준 「일일작업 / 연도월 / DD일 제목」
  const workPhotoPreview = useMemo(() => {
    const path = resolveWorkPhotoPathPreview(nodes, photoToday);
    const finalFolderTitle = buildWorkFolderTitle(photoFolderName, photoToday);
    const alreadyPrefixed = hasWorkDatePrefix(photoFolderName, photoToday);
    const previewFolderTitle = finalFolderTitle || `${path.datePrefix} (제목 입력)`;
    return {
      ...path,
      finalFolderTitle,
      previewFolderTitle,
      alreadyPrefixed,
      pathLabel: formatWorkPhotoPathLabel({
        dailyFolderName: path.dailyFolderName,
        monthFolderName: path.monthFolderName,
        workFolderTitle: previewFolderTitle,
      }),
    };
  }, [nodes, photoToday, photoFolderName]);

  /** 작업 사진 올리기 모달을 열고 오늘 날짜를 새로 잡습니다. */
  const openWorkPhotoModal = (files: File[], notifyKind: UploadNotifyKind = 'file') => {
    setPhotoToday(new Date());
    setPendingPhotoFiles(files);
    setPendingPhotoNotifyKind(notifyKind);
    setPhotoFolderName('');
    setPhotoPreserveOriginal(preserveOriginal);
    setModalError(null);
  };

  /** 모달을 닫고 입력 상태를 비웁니다. */
  const closeWorkPhotoModal = () => {
    setPendingPhotoFiles(null);
    setPendingPhotoNotifyKind('file');
    setPhotoFolderName('');
    setModalError(null);
  };

  // 폴더 크기: 하위 폴더까지 포함한 파일 용량 합계 (목록·격자·상세 공통)
  //   · 일반 화면: 휴지통에 들어간 파일은 뺍니다.
  //   · 휴지통 화면: 휴지통 기준으로 폴더 안에 남아 있는 파일을 모두 더합니다.
  const folderStats = useMemo(
    () => buildFolderStats(nodes, mode === 'trash'),
    [nodes, mode]
  );

  // 휴지통 비우기 요약 (최상위 항목 수 / 예상 용량)
  const trashInfo = useMemo(() => {
    const trashed = nodes.filter((n) => n.isTrashed);
    const ids = new Set(trashed.map((n) => n.id));
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const roots = trashed.filter((node) => {
      let parentId = node.parentId;
      const seen = new Set<string>();
      while (parentId && parentId !== 'root' && !seen.has(parentId)) {
        seen.add(parentId);
        if (ids.has(parentId)) return false;
        parentId = byId.get(parentId)?.parentId ?? '';
      }
      return true;
    });
    const bytes = roots.reduce((sum, node) => {
      if (node.type === 'file') return sum + Math.max(0, node.size || 0);
      return sum + (folderStats.get(node.id)?.bytes ?? 0);
    }, 0);
    return { count: roots.length, bytes };
  }, [nodes, folderStats]);

  const nowMs = Date.now();

  // 모아 보기(타입 필터·검색) 결과가 여러 폴더에서 오면, 카드 아래에 어느 폴더 파일인지 표시합니다.
  const folderNameById = useMemo(
    () => new Map(nodes.filter((n) => n.type === 'folder').map((n) => [n.id, n.name])),
    [nodes]
  );
  const sourceFolderLabel = (node: NasNode): string | null => {
    if (mode !== 'drive') return null;
    if (node.parentId === currentFolderId) return null;
    if (!node.parentId || node.parentId === 'root') return '전체 파일';
    return folderNameById.get(node.parentId) ?? null;
  };

  // 일일작업 폴더이거나 그 하위(연도·월 폴더, 날짜 폴더)인지 — 기본 정렬을 최신 날짜순으로 바꿉니다.
  const isDailyWorkSubtree =
    mode === 'drive' &&
    breadcrumbs.length > 0 &&
    ['일일작업', '1일작업'].includes(breadcrumbs[0].name.replace(/\s+/g, ''));

  // 하위 폴더 안일 때 파일 목록의 맨 첫 칸(카드/행)에 큼직한 「← 뒤로 가기」를 표시합니다.
  const isInSubfolder = mode === 'drive' && currentFolderId !== 'root';
  const parentFolderId =
    breadcrumbs.length >= 2 ? breadcrumbs[breadcrumbs.length - 2].id : 'root';
  const parentFolderName =
    breadcrumbs.length >= 2 ? breadcrumbs[breadcrumbs.length - 2].name : '전체 파일';
  /** 폴더로 이동합니다. 검색 중에 검색 결과에서 폴더를 열면 검색어를 비워
   *  새로 들어간 폴더의 내용이 이전 검색어 필터에 가려 보이지 않는 일을 막습니다. */
  const enterFolder = (folderId: string) => {
    if (searchQuery) setSearchQuery('');
    setKeyboardFocusId(null);
    onChangeFolder(folderId);
  };

  const goToParentFolder = () => enterFolder(parentFolderId);

  // Filter & sort visible items
  const visibleNodes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    // 이미지·문서·코드·압축은 "모아 보기" 필터입니다. 최상위(전체 파일)처럼 폴더만 있는 곳에서도
    // 하위 폴더 안의 파일까지 모두 모아서 보여줘야 합니다(예전에는 현재 폴더 직계 자식만 뒤져
    // "파일이 없습니다"가 떴습니다).
    const isFileTypeFilter = category !== 'all';

    // 하위 폴더 안에서 타입 필터를 쓸 때는 그 폴더의 하위 트리 전체를 범위로 삼습니다.
    const descendantIds = (() => {
      if (!isFileTypeFilter || mode !== 'drive' || currentFolderId === 'root') return null;
      const childrenOf = new Map<string, string[]>();
      nodes.forEach((n) => {
        const arr = childrenOf.get(n.parentId) ?? [];
        arr.push(n.id);
        childrenOf.set(n.parentId, arr);
      });
      const ids = new Set<string>();
      const stack: string[] = [currentFolderId];
      while (stack.length > 0) {
        const cur = stack.pop() as string;
        (childrenOf.get(cur) ?? []).forEach((id) => {
          if (!ids.has(id)) {
            ids.add(id);
            stack.push(id);
          }
        });
      }
      return ids;
    })();

    let list = nodes.filter((n) => {
      if (mode === 'trash') return n.isTrashed;
      if (n.isTrashed) return false;
      if (mode === 'starred') return n.isStarred;
      if (mode === 'recent') return n.type === 'file';
      // drive mode: 검색어가 있으면 워크스페이스 전체에서 찾습니다.
      if (q) return true;
      // 타입 필터(이미지·문서·코드·압축)는 현재 폴더 밖의 파일까지 모아 보여줍니다.
      if (isFileTypeFilter) return descendantIds ? descendantIds.has(n.id) : true;
      return n.parentId === currentFolderId;
    });

    if (q) {
      list = list.filter(
        (n) =>
          n.name.toLowerCase().includes(q) ||
          n.createdByName.toLowerCase().includes(q) ||
          (nicknameByUid?.[n.createdBy] ?? '').toLowerCase().includes(q) ||
          n.description.toLowerCase().includes(q) ||
          n.tags.some((t) => t.toLowerCase().includes(q))
      );
    }

    if (category !== 'all') {
      list = list.filter((n) => getFileCategory(n.type, n.mimeType, n.name) === category);
    }

    // 일일작업 하위에서는 사용자가 정렬을 직접 바꾸지 않는 한 최신 날짜가 위로 오게 합니다.
    const dailyLatestFirst = isDailyWorkSubtree && !sortTouched && !q && category === 'all';
    return [...list].sort((a, b) => {
      // Keep folders first in drive view unless sorting by size
      // (이름 정렬에서는 모든 보기에서 폴더를 먼저, 그 다음 파일을 자연순(1, 2, 10 · 한글/영문)으로 정렬합니다)
      if (a.type !== b.type && (mode === 'drive' || sortField === 'name')) {
        return a.type === 'folder' ? -1 : 1;
      }
      if (dailyLatestFirst) {
        const ka = parseNameDateKey(a.name);
        const kb = parseNameDateKey(b.name);
        if (ka !== null && kb !== null && ka !== kb) return kb - ka;
        if (ka !== null && kb === null) return -1;
        if (ka === null && kb !== null) return 1;
        // 날짜가 같거나 없는 항목(날짜 폴더 안의 파일 등)은 최근 수정순으로 보여줍니다.
        const ta = a.updatedAt?.toMillis?.() ?? 0;
        const tb = b.updatedAt?.toMillis?.() ?? 0;
        if (ta !== tb) return tb - ta;
        return b.name.localeCompare(a.name, 'ko', { numeric: true, sensitivity: 'base' });
      }
      let cmp = 0;
      if (sortField === 'name') {
        cmp = a.name.localeCompare(b.name, 'ko', { numeric: true, sensitivity: 'base' });
      } else if (sortField === 'size') {
        const sizeOf = (node: NasNode) =>
          node.type === 'folder' ? folderStats.get(node.id)?.bytes ?? 0 : node.size;
        cmp = sizeOf(a) - sizeOf(b);
      } else {
        const ta = a.updatedAt?.toMillis?.() ?? 0;
        const tb = b.updatedAt?.toMillis?.() ?? 0;
        cmp = ta - tb;
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [nodes, mode, currentFolderId, searchQuery, category, sortField, sortDir, folderStats, isDailyWorkSubtree, sortTouched, nicknameByUid]);

  /** 필터 탭 전환: 「이미지·동영상」 탭은 그리드 보기로, 「전체·문서」 탭은 기본 목록 보기로 바꿉니다.
   *  같은 탭 안에서 수동으로 고른 보기 전환(목록↔그리드)은 탭을 바꿀 때까지 그대로 둡니다. */
  const selectCategoryTab = (nextCategory: FileCategory) => {
    if (nextCategory === category) return;
    setCategory(nextCategory);
    setViewMode(nextCategory === 'image' || nextCategory === 'video' ? 'grid' : 'list');
  };

  // 화면(드라이브·최근·중요·휴지통)을 옮길 때 기본 정렬을 맞춥니다.
  //  · 휴지통에 들어가면 수정 날짜 내림차순(최근 항목이 맨 위)
  //  · 휴지통에서 나오면 일반 화면 기본 정렬(이름 오름차순)
  useEffect(() => {
    const prevMode = prevModeRef.current;
    if (prevMode === mode) return;
    prevModeRef.current = mode;
    if (mode === 'trash') {
      setSortField('updatedAt');
      setSortDir('desc');
    } else if (prevMode === 'trash') {
      setSortField('name');
      setSortDir('asc');
    }
  }, [mode]);

  const toggleSort = (field: SortField) => {
    setSortTouched(true);
    if (sortField === field) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDir(field === 'name' ? 'asc' : 'desc');
    }
  };

  /* ── 다중 선택 ──────────────────────────────────────────────── */
  const exitSelectionMode = () => {
    setSelectionMode(false);
    setSelectedIds(new Set());
  };

  const toggleSelectMode = () => {
    if (selectionMode) {
      exitSelectionMode();
      return;
    }
    setSelectedIds(new Set());
    setSelectionMode(true);
  };

  const toggleSelected = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // 지금 화면에 보이는 항목만 선택 대상으로 삼습니다. (필터·검색 결과 기준)
  const selectedNodes = useMemo(
    () => visibleNodes.filter((node) => selectedIds.has(node.id)),
    [visibleNodes, selectedIds]
  );
  const allVisibleSelected =
    visibleNodes.length > 0 && visibleNodes.every((node) => selectedIds.has(node.id));

  const toggleSelectAll = () => {
    setSelectedIds(allVisibleSelected ? new Set() : new Set(visibleNodes.map((node) => node.id)));
  };

  /** 항목 클릭 한 번 공통 처리
   *  · 일반 클릭 = 바로 열기(폴더 진입 / 파일 상세)
   *  · Ctrl(Cmd)+클릭 = 개별 선택(선택 모드가 아니면 선택 모드로 진입)
   *  · Shift+클릭 = 마지막으로 클릭한 기준 항목부터 현재 항목까지 범위 선택 */
  const handleItemClick = (e: React.MouseEvent, node: NasNode) => {
    if (consumeLongPressClick()) return;
    const index = visibleNodes.findIndex((n) => n.id === node.id);
    if (e.shiftKey) {
      e.preventDefault();
      const anchorId = lastAnchorIdRef.current ?? selectedNodeId;
      const anchorIndex = anchorId ? visibleNodes.findIndex((n) => n.id === anchorId) : -1;
      if (anchorIndex >= 0 && index >= 0) {
        const [from, to] = anchorIndex <= index ? [anchorIndex, index] : [index, anchorIndex];
        setSelectedIds(new Set(visibleNodes.slice(from, to + 1).map((n) => n.id)));
        setSelectionMode(true);
        setKeyboardFocusId(node.id);
        return;
      }
      setSelectedIds(new Set([node.id]));
      setSelectionMode(true);
      lastAnchorIdRef.current = node.id;
      return;
    }
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      if (selectionMode) {
        toggleSelected(node.id);
      } else {
        setSelectedIds(new Set([node.id]));
        setSelectionMode(true);
      }
      lastAnchorIdRef.current = node.id;
      setKeyboardFocusId(node.id);
      return;
    }
    if (selectionMode) {
      toggleSelected(node.id);
      lastAnchorIdRef.current = node.id;
      setKeyboardFocusId(node.id);
      return;
    }
    lastAnchorIdRef.current = node.id;
    setKeyboardFocusId(node.id);
    if (node.type === 'folder' && mode === 'drive') {
      enterFolder(node.id);
    } else {
      onSelectNode(node);
    }
  };

  const handleSelectionDownload = () => {
    if (selectedNodes.length === 0) return;
    onDownloadSelection(selectedNodes);
  };

  const handleBulkTrash = async (toTrash: boolean) => {
    if (selectedNodes.length === 0) return;
    setBulkBusy(true);
    setBulkError(null);
    try {
      await onBulkTrashOrRestore(selectedNodes, toTrash);
      exitSelectionMode();
    } catch (err) {
      setBulkError(err instanceof Error ? err.message : '선택 항목을 처리하지 못했습니다.');
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkDeleteConfirm = async () => {
    if (selectedNodes.length === 0) return;
    setBulkBusy(true);
    setBulkError(null);
    try {
      await onBulkPermanentDelete(selectedNodes);
      setBulkDeleteOpen(false);
      exitSelectionMode();
    } catch (err) {
      setBulkError(err instanceof Error ? err.message : '선택 항목을 영구 삭제하지 못했습니다.');
    } finally {
      setBulkBusy(false);
    }
  };

  /** 선택한 항목을 고른 폴더로 이동합니다. */
  const handleMoveConfirm = async (targetParentId: string) => {
    if (!moveTargets || moveTargets.length === 0) return;
    await onMoveNodes(moveTargets, targetParentId);
    setMoveTargets(null);
    exitSelectionMode();
  };

  /* ── 드래그로 이동 ─────────────────────────────────────────── */

  /** 화면 안에서 파일·폴더를 끌고 있는 중인지 (외부 파일 업로드 드롭과 구분) */
  const isInternalNodeDrag = (e: React.DragEvent) => {
    if (dragNodeIdsRef.current && dragNodeIdsRef.current.length > 0) return true;
    const types = e.dataTransfer?.types;
    if (!types) return false;
    return Array.from(types).includes(NAS_NODE_DRAG_MIME);
  };

  /** ids 항목들을 targetParentId(또는 'root') 폴더로 옮길 수 있는지 검사합니다.
   *  같은 위치·자기 자신·자기 하위 폴더로의 순환 이동은 막습니다. */
  const canDropNodesTo = (targetParentId: string, ids: string[]): boolean => {
    if (mode !== 'drive' || !canEdit) return false;
    if (ids.length === 0) return false;
    const byId = new Map(nodes.map((n) => [n.id, n]));
    if (targetParentId !== 'root') {
      const target = byId.get(targetParentId);
      if (!target || target.type !== 'folder' || target.isTrashed) return false;
    }
    const movable = ids
      .map((id) => byId.get(id))
      .filter(
        (n): n is NasNode =>
          n !== undefined && !n.isTrashed && (n.parentId || 'root') !== targetParentId
      );
    if (movable.length === 0) return false;
    if (targetParentId === 'root') return true;
    const draggedSet = new Set(movable.map((n) => n.id));
    let cursor = targetParentId;
    const seen = new Set<string>();
    while (cursor && cursor !== 'root' && !seen.has(cursor)) {
      if (draggedSet.has(cursor)) return false; // 자기 자신 또는 자기 하위 폴더
      seen.add(cursor);
      cursor = byId.get(cursor)?.parentId || 'root';
    }
    return true;
  };

  const resetDragState = () => {
    dragNodeIdsRef.current = null;
    setDraggingIds([]);
    setDragOverKey(null);
  };

  const handleDragOverTarget = (e: React.DragEvent, key: string, targetParentId: string) => {
    if (!isInternalNodeDrag(e)) return; // 외부 파일 드래그는 업로드 드롭존이 처리
    const ids = dragNodeIdsRef.current ?? [];
    if (!canDropNodesTo(targetParentId, ids)) {
      if (dragOverKey === key) setDragOverKey(null);
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    if (dragOverKey !== key) setDragOverKey(key);
  };

  const handleDragLeaveTarget = (e: React.DragEvent, key: string) => {
    const next = e.relatedTarget as Node | null;
    if (next && e.currentTarget.contains(next)) return;
    if (dragOverKey === key) setDragOverKey(null);
  };

  const handleDropOnTarget = async (e: React.DragEvent, targetParentId: string) => {
    if (!isInternalNodeDrag(e)) return;
    e.preventDefault();
    e.stopPropagation();
    let ids: string[] = [];
    const raw = e.dataTransfer.getData(NAS_NODE_DRAG_MIME) || '';
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) ids = parsed.filter((v): v is string => typeof v === 'string');
      } catch {
        ids = [];
      }
    }
    if (ids.length === 0 && dragNodeIdsRef.current) ids = [...dragNodeIdsRef.current];
    resetDragState();
    if (!canDropNodesTo(targetParentId, ids)) return;
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const targets = ids
      .map((id) => byId.get(id))
      .filter(
        (n): n is NasNode =>
          n !== undefined && !n.isTrashed && (n.parentId || 'root') !== targetParentId
      );
    if (targets.length === 0) return;
    try {
      await onMoveNodes(targets, targetParentId);
      if (selectionMode) exitSelectionMode();
    } catch (err) {
      console.warn('Drag move failed:', err);
    }
  };

  /* ── 길게 눌러 선택(롱프레스) · 터치 드래그 이동 ─────────── */

  const vibrate = (ms: number) => {
    try {
      navigator.vibrate?.(ms);
    } catch {
      /* ignore */
    }
  };

  const findTouchById = (list: TouchList, id: number): Touch | null => {
    for (let i = 0; i < list.length; i += 1) {
      if (list[i].identifier === id) return list[i];
    }
    return null;
  };

  const releaseTouchGesture = (g: TouchDragGesture) => {
    if (g.timer !== null) {
      window.clearTimeout(g.timer);
      g.timer = null;
    }
    if (g.moveHandler) {
      document.removeEventListener('touchmove', g.moveHandler);
      g.moveHandler = null;
    }
    if (g.endHandler) {
      document.removeEventListener('touchend', g.endHandler);
      g.endHandler = null;
    }
    if (g.cancelHandler) {
      document.removeEventListener('touchcancel', g.cancelHandler);
      g.cancelHandler = null;
    }
    if (touchGestureRef.current === g) touchGestureRef.current = null;
  };

  const resetTouchVisualState = () => {
    setTouchDrag(null);
    setDraggingIds([]);
    setDragOverKey(null);
    dragNodeIdsRef.current = null;
  };

  const cancelTouchGesture = (g: TouchDragGesture) => {
    releaseTouchGesture(g);
    resetTouchVisualState();
  };

  /** 길게 누르기 직후 브라우저가 보내는 click 한 번을 잠시 무시합니다. */
  const swallowNextClickBriefly = () => {
    longPressTriggeredRef.current = true;
    if (longPressClickResetRef.current !== null) {
      window.clearTimeout(longPressClickResetRef.current);
    }
    longPressClickResetRef.current = window.setTimeout(() => {
      longPressTriggeredRef.current = false;
      longPressClickResetRef.current = null;
    }, 500);
  };

  const clearMouseLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressStartRef.current = null;
  };

  const clearLongPress = () => {
    clearMouseLongPress();
    const g = touchGestureRef.current;
    if (g) cancelTouchGesture(g);
  };

  /** 손가락 아래의 드롭 대상(하위 폴더 행/카드 · 뒤로 가기 · 브레드크럼)을 찾습니다. */
  const findDropTargetAt = (clientX: number, clientY: number) => {
    const el = document.elementFromPoint(clientX, clientY);
    const targetEl =
      el && typeof el.closest === 'function'
        ? (el.closest('[data-drop-folder-id]') as HTMLElement | null)
        : null;
    if (!targetEl) return null;
    const parentId = targetEl.getAttribute('data-drop-folder-id');
    const key = targetEl.getAttribute('data-drop-target-key') || parentId;
    if (!parentId || !key) return null;
    return { key, parentId };
  };

  const updateTouchDragHover = (
    g: TouchDragGesture,
    clientX: number,
    clientY: number
  ) => {
    const label =
      g.ids.length > 1 ? `📦 ${g.ids.length}개 이동 중` : `📦 ${g.node.name}`;
    // 배지가 화면 밖(왼쪽·위)으로 잘리지 않도록 위치를 뷰포트 안으로 보정합니다.
    const vw = window.innerWidth || document.documentElement.clientWidth;
    const vh = window.innerHeight || document.documentElement.clientHeight;
    let estWidth = 0;
    for (const ch of label) {
      estWidth += (ch.codePointAt(0) ?? 0) > 0x2e80 ? 13 : 7.5;
    }
    const half = Math.min(240, 26 + estWidth) / 2 + 6;
    const bx = Math.min(Math.max(clientX, half), Math.max(half, vw - half));
    const by = Math.min(Math.max(clientY, 52), Math.max(52, vh - 8));
    setTouchDrag({ x: Math.round(bx), y: Math.round(by), label });
    const hit = findDropTargetAt(clientX, clientY);
    let key: string | null = null;
    let targetParentId: string | null = null;
    if (hit && canDropNodesTo(hit.parentId, g.ids)) {
      key = hit.key;
      targetParentId = hit.parentId;
    }
    g.hoverKey = key;
    g.hoverTargetParentId = targetParentId;
    setDragOverKey((prev) => (prev === key ? prev : key));
  };

  const startTouchDrag = (
    g: TouchDragGesture,
    clientX: number,
    clientY: number
  ) => {
    // 드래그 이동은 ⋮⋮ 핸들에서 시작한 터치 제스처에서만 허용합니다.
    if (!g.fromHandle) return;
    if (!(mode === 'drive' && canEdit)) return;
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const node = byId.get(g.node.id) ?? g.node;
    const ids =
      selectionMode && selectedIds.has(node.id) && selectedNodes.length > 0
        ? selectedNodes.map((n) => n.id)
        : [node.id];
    if (ids.length === 0) return;
    g.dragging = true;
    g.ids = ids;
    g.node = node;
    dragNodeIdsRef.current = ids;
    setDraggingIds(ids);
    setDragOverKey(null);
    try {
      navigator.vibrate?.(10);
    } catch {
      /* ignore */
    }
    try {
      window.getSelection()?.removeAllRanges();
    } catch {
      /* ignore */
    }
    updateTouchDragHover(g, clientX, clientY);
  };

  const finishTouchDrag = async (
    g: TouchDragGesture,
    clientX: number,
    clientY: number,
    cancelled: boolean
  ) => {
    const ids = [...g.ids];
    let targetParentId: string | null = null;
    if (!cancelled) {
      const hit = findDropTargetAt(clientX, clientY);
      if (hit && canDropNodesTo(hit.parentId, ids)) targetParentId = hit.parentId;
      else if (!hit && g.hoverTargetParentId && canDropNodesTo(g.hoverTargetParentId, ids)) {
        targetParentId = g.hoverTargetParentId;
      }
    }
    releaseTouchGesture(g);
    resetTouchVisualState();
    swallowNextClickBriefly();
    if (cancelled || !targetParentId) return;
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const targets = ids
      .map((id) => byId.get(id))
      .filter(
        (n): n is NasNode =>
          n !== undefined && !n.isTrashed && (n.parentId || 'root') !== targetParentId
      );
    if (targets.length === 0) return;
    try {
      await onMoveNodes(targets, targetParentId);
      if (selectionMode) exitSelectionMode();
    } catch (err) {
      console.warn('Touch drag move failed:', err);
    }
  };

  /** 마우스·펜 커스텀 드래그 추적: HTML5 draggable에 의존하지 않고 pointer 이벤트로
   *  터치 드래그와 같은 고스트·하이라이트·드롭 로직을 재사용합니다.
   *  (덱스 브라우저의 포인터 감지 차이로 draggable이 꺼지는 문제 회피)
   *  pointerdown 후 6px 이상 움직이면 드래그 시작, pointerup에서 드롭, Esc 취소. */
  const MOUSE_DRAG_START_DISTANCE = 6;
  const beginMouseDragTracking = (e: React.PointerEvent, node: NasNode) => {
    if (!(mode === 'drive' && canEdit)) return;
    if (mouseDragCleanupRef.current) mouseDragCleanupRef.current();
    const pointerId = e.pointerId;
    const g: TouchDragGesture = {
      touchId: pointerId,
      node,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      armed: true,
      dragging: false,
      // startTouchDrag의 핸들 전용 검사를 통과시키기 위한 표시 (마우스는 본문·핸들 모두 허용)
      fromHandle: true,
      ids: [],
      hoverKey: null,
      hoverTargetParentId: null,
      timer: null,
      moveHandler: null,
      endHandler: null,
      cancelHandler: null,
    };
    let prevUserSelect = '';
    let prevCursor = '';
    const cleanup = () => {
      document.removeEventListener('pointermove', onMove, true);
      document.removeEventListener('pointerup', onUp, true);
      document.removeEventListener('pointercancel', onCancel, true);
      document.removeEventListener('keydown', onKeyDown, true);
      if (g.dragging) {
        document.body.style.userSelect = prevUserSelect;
        document.body.style.cursor = prevCursor;
      }
      if (mouseDragCleanupRef.current === cleanup) mouseDragCleanupRef.current = null;
    };
    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      lastMouseAtRef.current = Date.now();
      g.lastX = ev.clientX;
      g.lastY = ev.clientY;
      if (!g.dragging) {
        if (Math.hypot(ev.clientX - g.startX, ev.clientY - g.startY) < MOUSE_DRAG_START_DISTANCE) {
          return;
        }
        // 드래그 시작: 롱프레스 선택 타이머와 터치 제스처를 취소하고 텍스트 선택을 막습니다.
        clearMouseLongPress();
        const tg = touchGestureRef.current;
        if (tg) cancelTouchGesture(tg);
        prevUserSelect = document.body.style.userSelect;
        prevCursor = document.body.style.cursor;
        document.body.style.userSelect = 'none';
        document.body.style.cursor = 'grabbing';
        startTouchDrag(g, ev.clientX, ev.clientY);
        if (!g.dragging) {
          cleanup();
          return;
        }
      }
      ev.preventDefault();
      updateTouchDragHover(g, ev.clientX, ev.clientY);
    };
    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      lastMouseAtRef.current = Date.now();
      clearMouseLongPress();
      const wasDragging = g.dragging;
      cleanup();
      if (wasDragging) {
        ev.preventDefault();
        // finishTouchDrag가 뒤따르는 click을 한 번 무시하게 합니다.
        void finishTouchDrag(g, ev.clientX, ev.clientY, false);
      }
    };
    const onCancel = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      clearMouseLongPress();
      const wasDragging = g.dragging;
      cleanup();
      if (wasDragging) void finishTouchDrag(g, g.lastX, g.lastY, true);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      ev.preventDefault();
      ev.stopPropagation();
      clearMouseLongPress();
      const wasDragging = g.dragging;
      cleanup();
      if (wasDragging) void finishTouchDrag(g, g.lastX, g.lastY, true);
    };
    mouseDragCleanupRef.current = cleanup;
    document.addEventListener('pointermove', onMove, { capture: true, passive: false });
    document.addEventListener('pointerup', onUp, true);
    document.addEventListener('pointercancel', onCancel, true);
    document.addEventListener('keydown', onKeyDown, true);
  };

  /** ⋮⋮ 핸들 마우스 누르기: 본문과 같은 커스텀 드래그 추적을 시작합니다. */
  const handleDragHandlePointerDown = (e: React.PointerEvent, node: NasNode) => {
    if (e.pointerType === 'touch') return;
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    lastMouseAtRef.current = Date.now();
    longPressTriggeredRef.current = false;
    beginMouseDragTracking(e, node);
  };

  /** 네이티브 touch 이벤트(touchmove/touchend/touchcancel)로 제스처를 끝까지 추적합니다.
   *  · 롱프레스(본문 선택) 전에 움직이면 제스처를 취소하고 브라우저 스크롤에 맡깁니다.
   *  · armed/dragging 중에는 touchmove를 passive:false로 막아 스크롤·롱프레스 메뉴를 차단합니다.
   *  · ⋮⋮ 핸들 제스처(fromHandle)만 10px 이상 끌면 드래그 이동으로 전환합니다. 본문 롱프레스는 드래그로 바뀌지 않습니다.
   *  · pointercancel이 와도 이 touch 추적은 계속되어 touchend에서 드롭이 완료됩니다. */
  const attachTouchTracking = (g: TouchDragGesture) => {
    const onMove = (ev: TouchEvent) => {
      if (touchGestureRef.current !== g) return;
      const t = findTouchById(ev.touches, g.touchId);
      if (!t) return;
      const x = t.clientX;
      const y = t.clientY;
      g.lastX = x;
      g.lastY = y;
      const dist = Math.hypot(x - g.startX, y - g.startY);
      if (!g.armed && !g.dragging) {
        // 길게 누르기 전에 손가락이 움직이면 롱프레스·드래그를 취소하고 스크롤에 맡깁니다.
        if (dist >= LONG_PRESS_MOVE_TOLERANCE) cancelTouchGesture(g);
        return;
      }
      if (ev.cancelable) ev.preventDefault();
      if (g.dragging) {
        updateTouchDragHover(g, x, y);
        return;
      }
      // 핸들에서 시작한 제스처만 끌면 드래그 이동으로 전환합니다. (본문 롱프레스 = 선택 전용)
      if (g.fromHandle && dist >= TOUCH_DRAG_START_DISTANCE) startTouchDrag(g, x, y);
    };

    const onEnd = (ev: TouchEvent) => {
      if (touchGestureRef.current !== g) return;
      const t = findTouchById(ev.changedTouches, g.touchId) || findTouchById(ev.touches, g.touchId);
      const x = t ? t.clientX : g.lastX;
      const y = t ? t.clientY : g.lastY;
      if (g.dragging) {
        void finishTouchDrag(g, x, y, false);
        return;
      }
      // 본문 롱프레스 선택 뒤에 손을 떼면 발생하는 click이 선택을 풀지 않도록 한 번 무시합니다.
      if (g.armed && !g.fromHandle) swallowNextClickBriefly();
      // 본문 롱프레스 선택은 타이머가 발동한 순간 이미 처리됐고, 핸들 탭은 아무 동작도 하지 않습니다.
      cancelTouchGesture(g);
    };

    const onCancel = (ev: TouchEvent) => {
      if (touchGestureRef.current !== g) return;
      const t = findTouchById(ev.changedTouches, g.touchId);
      if (g.dragging) {
        void finishTouchDrag(g, t ? t.clientX : g.lastX, t ? t.clientY : g.lastY, true);
        return;
      }
      cancelTouchGesture(g);
    };

    g.moveHandler = onMove;
    g.endHandler = onEnd;
    g.cancelHandler = onCancel;
    document.addEventListener('touchmove', onMove, { passive: false });
    document.addEventListener('touchend', onEnd, { passive: false });
    document.addEventListener('touchcancel', onCancel, { passive: false });
  };

  /** 항목 본문 터치: 320ms 길게 누르면 선택 모드로 진입하고 해당 항목을 체크합니다.
   *  본문에서 드래그 이동은 시작하지 않습니다. (드래그는 ⋮⋮ 핸들 전용) */
  const handleNodeTouchStart = (e: React.TouchEvent, node: NasNode) => {
    if (e.touches.length !== 1) return;
    const el = e.target as HTMLElement | null;
    if (
      el &&
      typeof el.closest === 'function' &&
      el.closest('button, a, input, textarea, select, [role="button"], [data-drag-handle]')
    ) {
      return;
    }
    // 덱스에서 마우스 입력과 함께 따라오는 터치 이벤트는 무시합니다. (마우스 추적이 처리)
    if (Date.now() - lastMouseAtRef.current < 1000) return;
    clearLongPress();
    longPressTriggeredRef.current = false;
    const t = e.touches[0];
    const g: TouchDragGesture = {
      touchId: t.identifier,
      node,
      startX: t.clientX,
      startY: t.clientY,
      lastX: t.clientX,
      lastY: t.clientY,
      armed: false,
      dragging: false,
      fromHandle: false,
      ids: [],
      hoverKey: null,
      hoverTargetParentId: null,
      timer: null,
      moveHandler: null,
      endHandler: null,
      cancelHandler: null,
    };
    touchGestureRef.current = g;
    attachTouchTracking(g);
    g.timer = window.setTimeout(() => {
      g.timer = null;
      if (touchGestureRef.current !== g) return;
      // 본문 롱프레스: 바로 선택 모드로 진입하고 이 항목을 체크합니다. (드래그 대기 상태 없음)
      g.armed = true;
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.add(node.id);
        return next;
      });
      setSelectionMode(true);
      setKeyboardFocusId(node.id);
      lastAnchorIdRef.current = node.id;
      swallowNextClickBriefly();
      vibrate(15);
      try {
        window.getSelection()?.removeAllRanges();
      } catch {
        /* ignore */
      }
    }, TOUCH_LONG_PRESS_MS);
  };

  /** ⋮⋮ 드래그 핸들 터치: 누른 채 10px 이상 끌면 드래그 이동을 시작합니다.
   *  핸들을 그냥 탭하면 아무 일도 일어나지 않습니다. */
  const handleDragHandleTouchStart = (e: React.TouchEvent, node: NasNode) => {
    e.stopPropagation();
    if (e.touches.length !== 1) return;
    if (!(mode === 'drive' && canEdit)) return;
    // 덱스에서 마우스 입력과 함께 따라오는 터치 이벤트는 무시합니다. (마우스 추적이 처리)
    if (Date.now() - lastMouseAtRef.current < 1000) return;
    clearLongPress();
    longPressTriggeredRef.current = false;
    const t = e.touches[0];
    const g: TouchDragGesture = {
      touchId: t.identifier,
      node,
      startX: t.clientX,
      startY: t.clientY,
      lastX: t.clientX,
      lastY: t.clientY,
      armed: true,
      dragging: false,
      fromHandle: true,
      ids: [],
      hoverKey: null,
      hoverTargetParentId: null,
      timer: null,
      moveHandler: null,
      endHandler: null,
      cancelHandler: null,
    };
    touchGestureRef.current = g;
    attachTouchTracking(g);
  };

  const handleDragHandleClick = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };

  /** 마우스·펜 포인터: 6px 이상 끌면 커스텀 드래그 이동, 길게 누르면 선택 모드 진입.
   *  터치는 네이티브 touch 이벤트로 처리합니다. */
  const handleNodePointerDown = (e: React.PointerEvent, node: NasNode) => {
    if (e.pointerType === 'touch') return;
    if (e.button !== 0) return;
    lastMouseAtRef.current = Date.now();
    const el = e.target as HTMLElement | null;
    if (
      el &&
      typeof el.closest === 'function' &&
      el.closest('button, a, input, textarea, select, [role="button"], [data-drag-handle]')
    ) {
      return;
    }
    // 선택 모드에서도 드래그 이동은 허용합니다. (선택된 항목을 끌면 다중 이동)
    beginMouseDragTracking(e, node);
    if (selectionMode) return;
    clearMouseLongPress();
    longPressTriggeredRef.current = false;
    const start = { x: e.clientX, y: e.clientY, pointerId: e.pointerId };
    longPressStartRef.current = start;
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTimerRef.current = null;
      if (longPressStartRef.current !== start) return;
      longPressStartRef.current = null;
      longPressTriggeredRef.current = true;
      if (!selectionMode) {
        setSelectedIds(new Set([node.id]));
        setSelectionMode(true);
      }
      swallowNextClickBriefly();
      vibrate(15);
      try {
        window.getSelection()?.removeAllRanges();
      } catch {
        /* ignore */
      }
    }, LONG_PRESS_MS);
  };

  const handleNodePointerMove = (e: React.PointerEvent) => {
    if (e.pointerType === 'touch') return;
    const start = longPressStartRef.current;
    if (!start || e.pointerId !== start.pointerId) return;
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) >= LONG_PRESS_MOVE_TOLERANCE) {
      clearMouseLongPress();
    }
  };

  const handleNodePointerEnd = (e: React.PointerEvent) => {
    if (e.pointerType === 'touch') return;
    const start = longPressStartRef.current;
    if (!start || e.pointerId !== start.pointerId) return;
    clearMouseLongPress();
  };

  /** 롱프레스 직후 발생하는 click 한 번을 무시합니다. */
  const consumeLongPressClick = () => {
    if (longPressTriggeredRef.current) {
      longPressTriggeredRef.current = false;
      if (longPressClickResetRef.current !== null) {
        window.clearTimeout(longPressClickResetRef.current);
        longPressClickResetRef.current = null;
      }
      return true;
    }
    return false;
  };

  useEffect(() => {
    return () => {
      if (longPressTimerRef.current !== null) window.clearTimeout(longPressTimerRef.current);
      if (longPressClickResetRef.current !== null) {
        window.clearTimeout(longPressClickResetRef.current);
      }
      const g = touchGestureRef.current;
      if (g) releaseTouchGesture(g);
      if (mouseDragCleanupRef.current) mouseDragCleanupRef.current();
    };
  }, []);

  /* ── 키보드: Delete · F2 · Esc · ↑/↓ · Enter · Ctrl/Cmd+A ─── */

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      const target = e.target as HTMLElement | null;
      let editableFocused = false;
      if (target) {
        const tag = target.tagName;
        if (tag === 'INPUT') {
          // 글자를 치는 입력칸에서는 무시하되, 선택 모드 체크박스에 포커스가 남은 때는 계속 동작합니다.
          const type = (target as HTMLInputElement).type;
          editableFocused = type !== 'checkbox' && type !== 'radio';
        } else if (tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) {
          editableFocused = true;
        }
        if (typeof target.closest === 'function' && target.closest('[contenteditable="true"]')) {
          editableFocused = true;
        }
      }
      // 모달·진행 오버레이가 열려 있으면 무시
      const modalOpen =
        Boolean(document.querySelector('[role="dialog"]')) ||
        newFolderOpen ||
        linkModalOpen ||
        Boolean(editNode) ||
        Boolean(pendingPhotoFiles) ||
        textModalOpen ||
        emptyTrashOpen ||
        bulkDeleteOpen ||
        Boolean(moveTargets) ||
        modalBusy ||
        bulkBusy;

      // Esc: 우클릭 메뉴 → 선택 모드 → 키보드 포커스 순으로 닫기
      if (e.key === 'Escape') {
        if (editableFocused || modalOpen) return;
        if (contextMenu) {
          e.preventDefault();
          setContextMenu(null);
          return;
        }
        if (selectionMode) {
          e.preventDefault();
          exitSelectionMode();
          return;
        }
        if (keyboardFocusId) {
          e.preventDefault();
          setKeyboardFocusId(null);
        }
        return;
      }
      if (editableFocused || modalOpen || contextMenu) return;

      // Ctrl/Cmd+A: 지금 화면에 보이는 항목 전체 선택
      if ((e.ctrlKey || e.metaKey) && (e.key === 'a' || e.key === 'A')) {
        if (visibleNodes.length === 0) return;
        e.preventDefault();
        setSelectedIds(new Set(visibleNodes.map((n) => n.id)));
        setSelectionMode(true);
        lastAnchorIdRef.current = visibleNodes[0].id;
        return;
      }

      if (e.repeat && e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;

      // ↑/↓: 포커스·선택 이동 (스크롤 따라가기)
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (visibleNodes.length === 0) return;
        e.preventDefault();
        const currentId =
          keyboardFocusId ??
          (selectionMode && selectedNodes.length === 1 ? selectedNodes[0].id : null) ??
          selectedNodeId;
        const curIdx = currentId ? visibleNodes.findIndex((n) => n.id === currentId) : -1;
        const nextIdx =
          curIdx < 0
            ? e.key === 'ArrowDown'
              ? 0
              : visibleNodes.length - 1
            : Math.min(
                visibleNodes.length - 1,
                Math.max(0, curIdx + (e.key === 'ArrowDown' ? 1 : -1))
              );
        const nextNode = visibleNodes[nextIdx];
        setKeyboardFocusId(nextNode.id);
        lastAnchorIdRef.current = nextNode.id;
        if (selectionMode) setSelectedIds(new Set([nextNode.id]));
        window.requestAnimationFrame(() => {
          try {
            const el = document.querySelector(`[data-node-id="${CSS.escape(nextNode.id)}"]`);
            el?.scrollIntoView({ block: 'nearest' });
          } catch {
            /* ignore */
          }
        });
        return;
      }

      // Enter: 폴더면 진입, 파일이면 상세 열기
      if (e.key === 'Enter') {
        if (selectionMode) return;
        const targetNode = keyboardFocusId
          ? visibleNodes.find((n) => n.id === keyboardFocusId)
          : selectedNodeId
            ? visibleNodes.find((n) => n.id === selectedNodeId)
            : null;
        if (!targetNode) return;
        e.preventDefault();
        if (targetNode.type === 'folder' && mode === 'drive') enterFolder(targetNode.id);
        else onSelectNode(targetNode);
        return;
      }

      if (!canEdit) return;

      // F2: 이름 바꾸기
      if (e.key === 'F2') {
        if (mode === 'trash') return;
        const renameTarget = selectionMode
          ? selectedNodes.length === 1
            ? selectedNodes[0]
            : null
          : selectedNodeId
            ? visibleNodes.find((n) => n.id === selectedNodeId) ?? null
            : null;
        if (!renameTarget) return;
        e.preventDefault();
        setEditNode(renameTarget);
        setEditName(renameTarget.name);
        setEditParentId(renameTarget.parentId);
        setModalError(null);
        return;
      }

      if (e.key !== 'Delete') return;

      if (selectionMode && selectedNodes.length > 0) {
        e.preventDefault();
        if (mode === 'trash') {
          // 영구 삭제는 되돌릴 수 없으므로 기존 확인 모달을 띄웁니다.
          setBulkError(null);
          setBulkDeleteOpen(true);
        } else {
          void handleBulkTrash(true);
        }
        return;
      }
      if (selectionMode || !selectedNodeId) return;
      const targetNode = visibleNodes.find((n) => n.id === selectedNodeId);
      if (!targetNode) return;
      if (mode === 'trash') {
        const allowed = isAdmin || (canEdit && targetNode.createdBy === currentUserId);
        if (!allowed) return;
        e.preventDefault();
        const ok = window.confirm(
          `'${targetNode.name}'을(를) 영구 삭제할까요?\nOneDrive·R2·GitHub 원본까지 지워지며 되돌릴 수 없습니다.`
        );
        if (ok) void onPermanentDelete(targetNode);
        return;
      }
      e.preventDefault();
      void onTrashOrRestore(targetNode, true);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    canEdit,
    isAdmin,
    currentUserId,
    mode,
    selectionMode,
    selectedNodes,
    selectedNodeId,
    visibleNodes,
    contextMenu,
    keyboardFocusId,
    newFolderOpen,
    linkModalOpen,
    editNode,
    pendingPhotoFiles,
    textModalOpen,
    emptyTrashOpen,
    bulkDeleteOpen,
    moveTargets,
    modalBusy,
    bulkBusy,
    handleBulkTrash,
    onTrashOrRestore,
    onPermanentDelete,
    onSelectNode,
    onChangeFolder,
  ]);

  /* ── 텍스트 파일 만들기 모달: Esc 닫기(업로드 중이 아닐 때) ─── */

  useEffect(() => {
    if (!textModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || modalBusy) return;
      e.preventDefault();
      setTextModalOpen(false);
      setTextError(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [textModalOpen, modalBusy]);

  /* ── 우클릭 컨텍스트 메뉴 ───────────────────────────────────── */

  // 메뉴가 향하는 항목: 선택 모드에서 체크된 항목 위에서 우클릭했으면 체크된 전체, 아니면 그 항목만
  const contextMenuTargets = useMemo(() => {
    if (!contextMenu) return [] as NasNode[];
    if (selectionMode && selectedIds.has(contextMenu.node.id) && selectedNodes.length > 0) {
      return selectedNodes;
    }
    return [contextMenu.node];
  }, [contextMenu, selectionMode, selectedIds, selectedNodes]);

  const openContextMenu = (e: React.MouseEvent, node: NasNode) => {
    const g = touchGestureRef.current;
    if (
      longPressStartRef.current ||
      longPressTriggeredRef.current ||
      g
    ) {
      // 터치 롱프레스(선택) 중에는 안드로이드 기본 컨텍스트 메뉴가 끼어들지 않게 막습니다.
      e.preventDefault();
      return;
    }
    e.preventDefault();
    setContextMenu({ x: e.clientX, y: e.clientY, node });
    setKeyboardFocusId(node.id);
  };

  /** 모바일의 ⋮ 버튼에서 작업 메뉴를 엽니다. (버튼 오른쪽 아래 기준, 화면 경계는 아래 effect가 보정) */
  const openContextMenuFromButton = (e: React.MouseEvent, node: NasNode) => {
    e.preventDefault();
    e.stopPropagation();
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const menuWidth = 192; // w-48
    const x = Math.max(8, rect.right - menuWidth);
    const y = Math.min(window.innerHeight - 8, rect.bottom + 4);
    setContextMenu({ x, y, node });
    setKeyboardFocusId(node.id);
  };

  useEffect(() => {
    if (!contextMenu) {
      setContextMenuPos(null);
      return;
    }
    const el = contextMenuRef.current;
    if (el) {
      const rect = el.getBoundingClientRect();
      const vw = window.innerWidth || document.documentElement.clientWidth;
      const vh = window.innerHeight || document.documentElement.clientHeight;
      const left = Math.max(8, Math.min(contextMenu.x, vw - rect.width - 8));
      const top = Math.max(8, Math.min(contextMenu.y, vh - rect.height - 8));
      setContextMenuPos({ left, top });
    }
    const onPointerDown = (ev: PointerEvent) => {
      if (
        contextMenuRef.current &&
        ev.target instanceof Node &&
        contextMenuRef.current.contains(ev.target)
      ) {
        return;
      }
      setContextMenu(null);
    };
    const onScroll = () => setContextMenu(null);
    const onResize = () => setContextMenu(null);
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [contextMenu]);

  const isImageFile = (file: File) =>
    (file.type || '').toLowerCase().startsWith('image/') ||
    /\.(png|jpe?g|gif|webp|svg|bmp|ico|heic|heif|avif)$/i.test(file.name);

  /** 업로드 진입점(파일 업로드 · 드래그앤드롭):
   *  이미지가 2장 이상이면 바로 올리지 않고 작업 사진 올리기 모달을 띄웁니다.
   *  1장이면 기존처럼 현재 폴더에 바로 업로드합니다. */
  const beginUpload = (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    const imageCount = files.filter(isImageFile).length;
    if (imageCount >= 2) {
      openWorkPhotoModal(files, 'file');
      return;
    }
    onUploadFiles(files, { preserveOriginal, notifyKind: 'file' });
  };

  /** 업로드 진입점(작업 사진 올리기 버튼 전용):
   *  이미지를 1장만 골라도 작업 사진 올리기 모달을 띄워
   *  「일일작업 / 연도월 / DD일 제목」 자동 경로로 저장합니다. */
  const beginWorkPhotoUpload = (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    const imageCount = files.filter(isImageFile).length;
    if (imageCount >= 1) {
      openWorkPhotoModal(files, 'workPhoto');
      return;
    }
    onUploadFiles(files, { preserveOriginal, notifyKind: 'file' });
  };

  /** 폴더 통째로 업로드: 하위 폴더 구조를 현재 폴더 아래에 그대로 만들고,
   *  같은 이름 폴더가 이미 있으면 그 안에 합쳐서 올립니다. 빈 폴더도 만듭니다.
   *  파일 업로드는 기존 onUploadFiles 경로(진행 바·자동 압축)를 폴더별로 재사용합니다. */
  const beginFolderUpload = async (entries: FolderUploadEntry[], emptyDirs: string[] = []) => {
    if (entries.length === 0 && emptyDirs.length === 0) return;
    if (
      entries.length > FOLDER_UPLOAD_CONFIRM_THRESHOLD &&
      !window.confirm(
        `파일이 ${entries.length}개로 많습니다. 업로드에 시간이 오래 걸릴 수 있습니다.\n그래도 계속할까요?`
      )
    ) {
      return;
    }

    const baseParentId = mode === 'drive' ? currentFolderId : 'root';
    // 상대 경로('폴더/하위') -> 만들어진(또는 기존) 폴더 ID 캐시
    const folderIdByPath = new Map<string, string>();

    const ensureFolderPath = async (dirPath: string): Promise<string> => {
      const cached = folderIdByPath.get(dirPath);
      if (cached) return cached;
      let parentId = baseParentId;
      let cumulative = '';
      for (const segment of dirPath.split('/').filter(Boolean)) {
        cumulative = cumulative ? `${cumulative}/${segment}` : segment;
        const hit = folderIdByPath.get(cumulative);
        if (hit) {
          parentId = hit;
          continue;
        }
        // 같은 이름 폴더가 이미 있으면 새로 만들지 않고 그 안에 합칩니다.
        const existing = nodes.find(
          (node) =>
            node.type === 'folder' &&
            !node.isTrashed &&
            node.parentId === parentId &&
            node.name === segment
        );
        let folderId = existing?.id;
        if (!folderId) {
          folderId =
            (await onCreateFolder(segment, {
              parentId,
              silent: true,
              getOrCreate: true,
            })) || undefined;
        }
        if (!folderId) {
          throw new Error(`'${segment}' 폴더를 만들지 못했습니다.`);
        }
        folderIdByPath.set(cumulative, folderId);
        parentId = folderId;
      }
      return parentId;
    };

    try {
      // 1) 필요한 폴더(빈 폴더 포함)를 얕은 쪽부터 모두 만듭니다.
      const dirPaths = Array.from(
        new Set([...entries.map((entry) => entry.dirPath).filter(Boolean), ...emptyDirs])
      ).sort((a, b) => a.split('/').length - b.split('/').length);
      for (const dirPath of dirPaths) {
        await ensureFolderPath(dirPath);
      }

      // 2) 폴더별로 묶어 기존 업로드 경로로 순차 업로드합니다.
      const filesByDir = new Map<string, File[]>();
      for (const entry of entries) {
        const group = filesByDir.get(entry.dirPath);
        if (group) group.push(entry.file);
        else filesByDir.set(entry.dirPath, [entry.file]);
      }
      for (const [dirPath, files] of filesByDir) {
        const targetFolderId = dirPath ? folderIdByPath.get(dirPath) : baseParentId;
        await onUploadFiles(files, {
          preserveOriginal,
          targetFolderId,
          openTargetFolder: false,
          notifyKind: 'folder',
        });
      }
    } catch (err) {
      window.alert(err instanceof Error ? err.message : '폴더 업로드 중 오류가 발생했습니다.');
    }
  };

  /** 폴더 선택(input webkitdirectory) 결과: webkitRelativePath로 구조를 복원합니다.
   *  빈 폴더는 파일 목록에 포함되지 않아 이 경로로는 만들어지지 않습니다(드래그 앤 드롭은 가능). */
  const beginFolderInputUpload = (fileList: FileList) => {
    const entries: FolderUploadEntry[] = Array.from(fileList).map((file) => {
      const relativePath = file.webkitRelativePath || '';
      const slash = relativePath.lastIndexOf('/');
      return { file, dirPath: slash > 0 ? relativePath.slice(0, slash) : '' };
    });
    void beginFolderUpload(entries);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingOver(false);
    if (isInternalNodeDrag(e)) {
      // 화면 안 파일 이동 드래그가 드롭 대상 밖에 떨어진 경우 — 업로드로 오인하지 않습니다.
      resetDragState();
      return;
    }
    if (!canEdit || mode === 'trash') return;
    // 폴더가 섞여 있으면 구조 그대로 올립니다. entry는 드롭 이벤트 안에서 동기적으로 확보해야 합니다.
    const droppedEntries = Array.from(e.dataTransfer.items || [])
      .map((item) => (item.kind === 'file' ? item.webkitGetAsEntry?.() : null))
      .filter((entry): entry is FileSystemEntry => Boolean(entry));
    if (droppedEntries.some((entry) => entry.isDirectory)) {
      try {
        const { entries, emptyDirs } = await collectDroppedEntries(droppedEntries);
        await beginFolderUpload(entries, emptyDirs);
      } catch (err) {
        window.alert(
          err instanceof Error ? err.message : '폴더를 읽지 못했습니다. 다시 시도해 주세요.'
        );
      }
      return;
    }
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      beginUpload(e.dataTransfer.files);
    }
  };

  const openTextModal = () => {
    setTextFileName('');
    setTextContent('');
    setTextError(null);
    setTextModalOpen(true);
  };

  const closeTextModal = () => {
    if (modalBusy) return;
    setTextModalOpen(false);
    setTextError(null);
  };

  /** 텍스트 파일 만들기: 입력한 내용을 UTF-8 텍스트 파일로 만들어 일반 파일 업로드 흐름에 태웁니다. */
  const submitTextFile = (e: React.FormEvent) => {
    e.preventDefault();
    const finalName = textFinalName;
    if (!finalName) {
      setTextError('파일 이름을 입력해 주세요.');
      return;
    }
    if (INVALID_FILENAME_CHARS_RE.test(textFileName) || INVALID_FILENAME_CHARS_RE.test(finalName)) {
      setTextError('파일 이름에 쓸 수 없는 문자가 있습니다. ( \\ / : * ? " < > | )');
      return;
    }
    if (finalName === '.' || finalName === '..') {
      setTextError('사용할 수 없는 파일 이름입니다.');
      return;
    }
    if (finalName.length > SCHEMA_LIMITS.NODE_NAME_MAX) {
      setTextError(`파일 이름은 ${SCHEMA_LIMITS.NODE_NAME_MAX}자 이하로 입력해 주세요.`);
      return;
    }
    if (textContent.trim().length === 0) {
      setTextError('내용을 입력해야 업로드할 수 있습니다.');
      return;
    }
    const file = new File([textContent], finalName, { type: 'text/plain;charset=utf-8' });
    setTextModalOpen(false);
    setTextError(null);
    onUploadFiles([file], { preserveOriginal, notifyKind: 'file' });
  };

  const submitPhotoFolderUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingPhotoFiles) return;
    const folderTitle = photoFolderName.trim();
    if (!folderTitle) {
      setModalError('작업 제목을 입력해야 업로드할 수 있습니다.');
      return;
    }
    const now = new Date();
    const workFolderTitle = buildWorkFolderTitle(folderTitle, now);
    setModalBusy(true);
    setModalError(null);
    try {
      // 1) 최상위(root)의 「일일작업」(또는 기존 「1일작업」) 폴더 — 현재 보고 있는 폴더와 무관
      let dailyFolder = findDailyWorkFolder(nodes);
      let dailyFolderId = dailyFolder?.id ?? null;
      let dailyFolderName = dailyFolder?.name ?? DAILY_WORK_FOLDER_DEFAULT;
      if (!dailyFolderId) {
        const createdDailyId = await onCreateFolder(DAILY_WORK_FOLDER_DEFAULT, {
          parentId: 'root',
          silent: true,
          getOrCreate: true,
        });
        if (!createdDailyId) {
          throw new Error('일일작업 폴더를 만든 뒤 폴더 ID를 확인하지 못했습니다.');
        }
        dailyFolderId = createdDailyId;
        dailyFolderName = DAILY_WORK_FOLDER_DEFAULT;
      }

      // 2) 일일작업 아래 해당 월 폴더 (2026년 12월 · 2026-12 · 12월 등을 재사용)
      const monthFolder = findMonthFolder(nodes, dailyFolderId, now);
      let monthFolderId = monthFolder?.id ?? null;
      let monthFolderName = monthFolder?.name ?? monthFolderDefaultName(now);
      if (!monthFolderId) {
        const createdMonthId = await onCreateFolder(monthFolderName, {
          parentId: dailyFolderId,
          silent: true,
          getOrCreate: true,
        });
        if (!createdMonthId) {
          throw new Error('월 폴더를 만든 뒤 폴더 ID를 확인하지 못했습니다.');
        }
        monthFolderId = createdMonthId;
      }

      // 3) 월 폴더 아래 「DD일 작업 제목」 폴더
      const createdFolderId = await onCreateFolder(workFolderTitle, {
        parentId: monthFolderId,
        silent: true,
        getOrCreate: true,
      });
      if (!createdFolderId) {
        throw new Error('작업 폴더를 만든 뒤 폴더 ID를 확인하지 못했습니다.');
      }

      const files = pendingPhotoFiles;
      const options: UploadOptions = {
        preserveOriginal: photoPreserveOriginal,
        targetFolderId: createdFolderId,
        openTargetFolder: true,
        workPhotoPathLabel: formatWorkPhotoPathLabel({
          dailyFolderName,
          monthFolderName,
          workFolderTitle,
        }),
        notifyKind: pendingPhotoNotifyKind,
      };
      setPreserveOriginal(photoPreserveOriginal);
      setPendingPhotoFiles(null);
      setPendingPhotoNotifyKind('file');
      setPhotoFolderName('');
      onUploadFiles(files, options);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : '폴더 생성 중 오류가 발생했습니다.');
    } finally {
      setModalBusy(false);
    }
  };

  const submitNewFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    setModalBusy(true);
    setModalError(null);
    try {
      await onCreateFolder(newFolderName.trim());
      setNewFolderName('');
      setNewFolderOpen(false);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : '폴더 생성 실패');
    } finally {
      setModalBusy(false);
    }
  };

  const submitExternalLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalBusy(true);
    setModalError(null);
    try {
      await onAddExternalLink(linkName.trim(), linkUrl.trim(), linkDesc.trim());
      setLinkName('');
      setLinkUrl('');
      setLinkDesc('');
      setLinkModalOpen(false);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : '외부 링크 등록 실패');
    } finally {
      setModalBusy(false);
    }
  };

  const submitEditNode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editNode || !editName.trim()) return;
    setModalBusy(true);
    setModalError(null);
    try {
      await onRenameOrMove(editNode, editName.trim(), editParentId);
      setEditNode(null);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : '항목 수정 실패');
    } finally {
      setModalBusy(false);
    }
  };

  const handleEmptyTrashConfirm = async () => {
    setEmptyTrashBusy(true);
    setEmptyTrashError(null);
    try {
      await onEmptyTrash();
      setEmptyTrashOpen(false);
    } catch (err) {
      setEmptyTrashError(err instanceof Error ? err.message : '휴지통을 비우지 못했습니다.');
    } finally {
      setEmptyTrashBusy(false);
    }
  };

  const viewTitle =
    mode === 'drive'
      ? '전체 파일'
      : mode === 'recent'
        ? '최근 파일'
        : mode === 'starred'
          ? '중요 파일'
          : '휴지통';

  const menuItemClass = 'w-full flex items-center gap-2 px-3 py-1.5 text-left hover:bg-slate-50 transition-colors whitespace-nowrap';

  const providerLabel = (node: NasNode) => {
    if (node.type === 'folder') return '폴더';
    if (node.storageProvider === 'github' && (node.githubPath || '').startsWith('onedrive://')) return 'OneDrive';
    if (node.storageProvider === 'github' && (node.githubPath || '').startsWith('r2://')) return 'R2';
    if (node.storageProvider === 'github') return 'GitHub';
    if (node.storageProvider === 'firebase_inline') return 'Firebase';
    return '외부 링크';
  };

  return (
    <div
      className="flex-1 flex flex-col min-w-0 relative overflow-x-hidden"
      onDragOver={(e) => {
        if (!canEdit || mode === 'trash') return;
        if (isInternalNodeDrag(e)) return; // 내부 이동 드래그는 폴더·뒤로 가기·경로에서만 받습니다
        e.preventDefault();
        setIsDraggingOver(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDraggingOver(false);
      }}
      onDrop={handleDrop}
    >
      {/* Hidden File Input */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            beginUpload(e.target.files);
            e.target.value = '';
          }
        }}
      />

      {/* Hidden Folder Input: 폴더를 고르면 하위 구조 그대로 업로드합니다 (webkitdirectory) */}
      <input
        ref={(el) => {
          folderInputRef.current = el;
          el?.setAttribute('webkitdirectory', '');
        }}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            beginFolderInputUpload(e.target.files);
            e.target.value = '';
          }
        }}
      />

      {/* Hidden Photo Input: 안드로이드에서 갤러리 포토 피커(체크박스 다중 선택)를 바로 엽니다
          작업 사진 올리기 버튼 전용이라 이미지 1장만 골라도 작업 사진 올리기 모달을 엽니다 */}
      <input
        ref={photoInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            beginWorkPhotoUpload(e.target.files);
            e.target.value = '';
          }
        }}
      />

      {/* Drag & Drop Overlay */}
      {isDraggingOver && (
        <div
          onDragLeave={() => setIsDraggingOver(false)}
          className="absolute inset-3 z-30 rounded-xl border-2 border-dashed border-blue-500 bg-blue-50/90 flex flex-col items-center justify-center pointer-events-none"
        >
          <Upload className="w-8 h-8 text-blue-600 mb-2" />
          <p className="text-sm font-semibold text-blue-900">
            여기에 파일이나 폴더를 놓아 현재 폴더에 업로드하세요
          </p>
          <p className="text-xs text-blue-700 mt-1">
            {preserveOriginal ? '원본 화질 모드 · ' : '사진 자동 압축 모드 · '}
            {storageEngine === 'onedrive'
              ? 'Microsoft OneDrive로 업로드됩니다'
              : storageEngine === 'r2'
                ? 'Cloudflare R2로 업로드됩니다'
                : githubConnected
                  ? '연결된 GitHub 저장소에 파일당 최대 24MB까지 업로드됩니다'
                  : 'Firebase 빠른 저장소 모드 (파일당 최대 500KB)'}
          </p>
        </div>
      )}

      {/* Action & Breadcrumb Header */}
      <div className="px-4 sm:px-6 py-3 sm:py-4 bg-white border-b border-slate-200 flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2 sm:gap-4 min-w-0">
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 min-w-0 text-sm">
          <button
            type="button"
            onClick={() => mode === 'drive' && enterFolder('root')}
            data-drop-target-key="crumb:root"
            data-drop-folder-id="root"
            onDragOver={(e) => handleDragOverTarget(e, 'crumb:root', 'root')}
            onDragLeave={(e) => handleDragLeaveTarget(e, 'crumb:root')}
            onDrop={(e) => void handleDropOnTarget(e, 'root')}
            className={`font-semibold whitespace-nowrap rounded px-1 -mx-1 ${
              dragOverKey === 'crumb:root'
                ? 'ring-2 ring-blue-500 bg-blue-50 text-blue-900'
                : mode === 'drive' && currentFolderId !== 'root'
                  ? 'text-slate-500 hover:text-slate-900'
                  : 'text-slate-900'
            }`}
          >
            {viewTitle}
          </button>
          {breadcrumbs.map((crumb, idx) => (
            <React.Fragment key={crumb.id}>
              <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
              <button
                type="button"
                onClick={() => enterFolder(crumb.id)}
                data-drop-target-key={`crumb:${crumb.id}`}
                data-drop-folder-id={crumb.id}
                onDragOver={(e) => handleDragOverTarget(e, `crumb:${crumb.id}`, crumb.id)}
                onDragLeave={(e) => handleDragLeaveTarget(e, `crumb:${crumb.id}`)}
                onDrop={(e) => void handleDropOnTarget(e, crumb.id)}
                className={`truncate max-w-[180px] rounded px-1 -mx-1 ${
                  dragOverKey === `crumb:${crumb.id}`
                    ? 'ring-2 ring-blue-500 bg-blue-50 text-blue-900'
                    : idx === breadcrumbs.length - 1
                      ? 'font-semibold text-slate-900'
                      : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                {crumb.name}
              </button>
            </React.Fragment>
          ))}
          {/* 앱 버전: 화면 맨 위 제목(전체 파일·최근 파일 등) 옆에 바로 보이도록 둡니다. */}
          <button
            type="button"
            data-app-version=""
            onClick={onVersionClick}
            aria-label={`앱 버전 ${APP_VERSION}`}
            title={`앱 버전 ${APP_VERSION}`}
            className="ml-0.5 shrink-0 inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-1.5 py-px font-mono text-[10px] font-semibold leading-none text-slate-500 select-none cursor-pointer"
          >
            {APP_VERSION}
          </button>
          {/* 버전 배지 바로 옆: 최신 버전 새로고침 아이콘 버튼 */}
          <button
            type="button"
            data-refresh-app=""
            onClick={handleRefreshApp}
            disabled={manualRefreshing}
            aria-label="새로고침"
            title="최신 버전 새로고침"
            className="ml-0.5 shrink-0 inline-flex items-center justify-center h-7 w-7 rounded-full border border-slate-200 bg-white text-slate-500 hover:text-slate-900 hover:bg-slate-50 active:bg-slate-100 disabled:opacity-60 transition-colors select-none cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${manualRefreshing ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {mode !== 'trash' && canEdit && (
          <div className="grid w-full gap-1.5 grid-cols-2 sm:flex sm:w-auto sm:flex-wrap sm:items-center sm:justify-end sm:gap-2 sm:min-w-0 sm:max-w-full">
            {mode === 'drive' && (
              <button
                type="button"
                onClick={() => {
                  setModalError(null);
                  setNewFolderOpen(true);
                }}
                className="inline-flex items-center justify-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1.5 sm:py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap min-w-0"
              >
                <FolderPlus className="w-3.5 h-3.5 shrink-0" />
                새 폴더
              </button>
            )}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center justify-center gap-1 sm:gap-1.5 px-2 sm:px-3.5 py-1.5 sm:py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap min-w-0"
            >
              <Upload className="w-3.5 h-3.5 shrink-0" />
              파일 업로드
            </button>
            {folderUploadSupported && (
              <button
                type="button"
                onClick={() => folderInputRef.current?.click()}
                className="inline-flex items-center justify-center gap-1 sm:gap-1.5 px-2 sm:px-3.5 py-1.5 sm:py-2 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-lg transition-colors whitespace-nowrap min-w-0"
              >
                <FolderUp className="w-3.5 h-3.5 shrink-0" />
                폴더 업로드
              </button>
            )}
            <button
              type="button"
              onClick={() => photoInputRef.current?.click()}
              className="inline-flex items-center justify-center gap-1 sm:gap-1.5 px-2 sm:px-3.5 py-1.5 sm:py-2 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-lg transition-colors whitespace-nowrap min-w-0"
            >
              <FileImage className="w-3.5 h-3.5 shrink-0" />
              작업 사진 올리기
            </button>
            <button
              type="button"
              onClick={openTextModal}
              aria-label="텍스트 파일 작성"
              className="inline-flex items-center justify-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1.5 sm:py-2 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg transition-colors whitespace-nowrap min-w-0"
            >
              <FileText className="w-3.5 h-3.5 shrink-0" />
              텍스트 작성
            </button>
          </div>
        )}
      </div>

      {/* 휴지통 안내 + 바로 지우기(휴지통 비우기) */}
      {mode === 'trash' && (
        <div className="px-4 sm:px-6 py-2.5 bg-amber-50 border-b border-amber-200 flex items-center justify-between gap-2 text-[11px] sm:text-xs">
          <p className="min-w-0 flex-1 text-amber-900 leading-snug">
            휴지통 항목은 마지막으로 휴지통에 들어간 날부터{' '}
            <span className="font-semibold">30일</span> 뒤 자동 영구 삭제됩니다.
          </p>
          {isAdmin && (
            <button
              type="button"
              onClick={() => {
                setEmptyTrashError(null);
                setEmptyTrashOpen(true);
              }}
              disabled={trashInfo.count === 0}
              title={trashInfo.count === 0 ? '휴지통이 비어 있습니다' : '휴지통의 모든 항목을 바로 영구 삭제'}
              className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] sm:text-xs font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-40 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              휴지통 비우기
            </button>
          )}
        </div>
      )}

      {/* Upload Quality Option: 기본은 사진 자동 압축, 체크 시에만 원본 화질 업로드 */}
      {mode !== 'trash' && canEdit && (
        <div className="px-4 sm:px-6 py-2 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px] sm:text-xs min-w-0">
          <label
            className="inline-flex items-center gap-1.5 cursor-pointer select-none text-slate-800 min-w-0"
            title="체크하면 사진 자동 압축 없이 원본 그대로 업로드합니다"
          >
            <input
              type="checkbox"
              checked={preserveOriginal}
              onChange={(e) => setPreserveOriginal(e.target.checked)}
              aria-label="원본 화질로 올리기"
              className="h-3.5 w-3.5 sm:h-4 sm:w-4 rounded border-slate-300 accent-blue-600 cursor-pointer shrink-0"
            />
            <span className="font-medium">원본 화질로 올리기</span>
          </label>
          <span className={`font-medium shrink-0 ${preserveOriginal ? 'text-amber-700' : 'text-emerald-700'}`}>
            {preserveOriginal ? '원본 그대로 업로드' : '기본 자동 압축'}
          </span>
        </div>
      )}

      {/* Storage Engine Banner (OneDrive / R2 usage) — 저장 상한의 80% 이상일 때만 표시 */}
      {mode === 'drive' && storageEngine === 'onedrive' && showStorageBanner && (
        <div className="px-6 py-2.5 bg-indigo-50 border-b border-indigo-200 flex flex-wrap items-center justify-between gap-2 text-xs">
          <p className="text-indigo-900">
            <span className="font-semibold">Microsoft OneDrive</span>에 저장됩니다. 총 용량{' '}
            <span className="font-semibold">100GB</span>
          </p>
          <button
            type="button"
            onClick={onOpenStorageSetup}
            className="font-medium text-indigo-700 hover:text-indigo-800 whitespace-nowrap shrink-0"
          >
            OneDrive 사용량 보기 →
          </button>
        </div>
      )}
      {mode === 'drive' && storageEngine === 'r2' && showStorageBanner && (
        <div className="px-6 py-2.5 bg-sky-50 border-b border-sky-200 flex flex-wrap items-center justify-between gap-2 text-xs">
          <p className="text-sky-900">
            <span className="font-semibold">Cloudflare R2</span>에 저장됩니다. 총 용량{' '}
            <span className="font-semibold">9GB</span>
          </p>
          <button
            type="button"
            onClick={onOpenStorageSetup}
            className="font-medium text-sky-700 hover:text-sky-800 whitespace-nowrap shrink-0"
          >
            R2 사용량 보기 →
          </button>
        </div>
      )}

      {mode === 'drive' && !githubConnected && (
        <div className="px-6 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
          <p className="text-slate-600">
            현재 <span className="font-medium text-slate-900">Firebase 빠른 저장 모드</span>로 동작 중입니다. GitHub, Cloudflare R2, Microsoft OneDrive를 연동하면 큰 파일도 저장할 수 있습니다.
          </p>
          <button
            type="button"
            onClick={onOpenStorageSetup}
            className="font-medium text-blue-600 hover:text-blue-700 whitespace-nowrap shrink-0"
          >
            무료 저장소 연동하기 →
          </button>
        </div>
      )}

      {/* Filter & Search Toolbar
          모바일(sm 미만): 1줄 = 검색창 + [목록|격자], 2줄 = 필터 탭 전체 너비
          데스크톱(sm 이상): 검색창 + 필터 탭 + [목록|격자] 한 줄 정렬 (min-w-0으로 겹침 방지) */}
      <div className="px-4 sm:px-6 py-3 bg-white border-b border-slate-200 flex flex-wrap items-center gap-2 sm:gap-3">
        <div className="relative flex-1 min-w-0 sm:max-w-xs sm:min-w-[110px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="파일명, 작성자, 태그 검색..."
            className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-blue-500 transition-colors"
          />
        </div>

        <div className="order-3 sm:order-none w-full sm:w-auto min-w-0 flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {CATEGORY_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => selectCategoryTab(tab.id)}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                category === tab.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="order-2 sm:order-none flex items-center gap-2 shrink-0 sm:ml-auto">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              aria-label="목록 보기"
              className={`p-1.5 rounded-md transition-colors ${
                viewMode === 'list' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              <List className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              aria-label="그리드 보기"
              className={`p-1.5 rounded-md transition-colors ${
                viewMode === 'grid' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
            </button>
          </div>
          <button
            type="button"
            onClick={toggleSelectMode}
            aria-pressed={selectionMode}
            title={selectionMode ? '선택 모드 종료' : '여러 개 선택해서 한 번에 다운로드·삭제'}
            className={`inline-flex items-center gap-1 px-2 py-1.5 text-[11px] sm:text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              selectionMode
                ? 'text-white bg-blue-600 border-blue-600 hover:bg-blue-700'
                : 'text-slate-700 bg-white border-slate-200 hover:bg-slate-50'
            }`}
          >
            <CheckSquare className="w-3.5 h-3.5" />
            {selectionMode ? '선택 중' : '선택'}
          </button>
        </div>
      </div>

      {/* 선택 액션 바: 1개 이상 선택하면 상단에 고정 표시 */}
      {selectionMode && (
        <div className="sticky top-0 z-20 px-3 sm:px-6 py-2 bg-blue-50 border-b border-blue-200 flex flex-wrap items-center gap-1.5 sm:gap-2 text-[11px] sm:text-xs">
          <span className="font-bold text-blue-900 tabular-nums shrink-0 whitespace-nowrap">
            {selectedNodes.length}개 선택
          </span>
          <button
            type="button"
            onClick={toggleSelectAll}
            disabled={visibleNodes.length === 0}
            className="shrink-0 px-2 py-1 rounded-md bg-white border border-blue-200 text-blue-800 font-medium hover:bg-blue-100 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
          >
            {allVisibleSelected ? '전체 해제' : '전체 선택'}
          </button>
          <span className="flex-1" />
          <button
            type="button"
            onClick={handleSelectionDownload}
            disabled={selectedNodes.length === 0}
            title="선택한 항목 다운로드 (2개 이상·폴더는 ZIP 하나로 묶음)"
            aria-label="선택한 항목 다운로드"
            className="shrink-0 inline-flex items-center gap-1 px-2 sm:px-2.5 py-1.5 rounded-md text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed font-semibold whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">다운로드</span>
          </button>
          {mode === 'trash' ? (
            <>
              <button
                type="button"
                onClick={() => void handleBulkTrash(false)}
                disabled={selectedNodes.length === 0 || bulkBusy}
                className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed font-semibold whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                복원
              </button>
              <button
                type="button"
                onClick={() => {
                  setBulkError(null);
                  setBulkDeleteOpen(true);
                }}
                disabled={selectedNodes.length === 0 || bulkBusy}
                className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-white bg-red-600 hover:bg-red-700 disabled:opacity-40 disabled:cursor-not-allowed font-semibold whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                영구 삭제
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setMoveTargets(selectedNodes)}
                disabled={selectedNodes.length === 0 || bulkBusy}
                title="선택한 항목을 다른 폴더로 이동"
                aria-label="선택한 항목을 다른 폴더로 이동"
                className="shrink-0 inline-flex items-center gap-1 px-2 sm:px-2.5 py-1.5 rounded-md text-slate-800 bg-white border border-blue-200 hover:bg-blue-100 disabled:opacity-40 disabled:cursor-not-allowed font-semibold whitespace-nowrap"
              >
                <FolderInput className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">이동</span>
              </button>
              <button
                type="button"
                onClick={() => void handleBulkTrash(true)}
                disabled={selectedNodes.length === 0 || bulkBusy}
                className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-white bg-red-600 hover:bg-red-700 disabled:opacity-40 disabled:cursor-not-allowed font-semibold whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                삭제
              </button>
            </>
          )}
          <button
            type="button"
            onClick={exitSelectionMode}
            disabled={bulkBusy}
            className="shrink-0 px-2 py-1.5 rounded-md text-slate-600 hover:bg-white hover:text-slate-900 disabled:opacity-40 whitespace-nowrap"
          >
            취소
          </button>
          {bulkError && (
            <p className="w-full text-[11px] text-red-600 leading-snug">{bulkError}</p>
          )}
        </div>
      )}

      {/* Main Content Area */}
      {/* 모바일은 좌우 여백을 px-4(상단 툴바와 같은 선)로 줄여 이름 칸 폭을 더 확보합니다. */}
      <div
        ref={scrollRef}
        data-main-scroll=""
        className="relative flex-1 overflow-y-auto overscroll-y-none p-4 sm:p-6"
      >
        {/* 메인 목록 맨 위에서만 보이는 당겨서 새로고침 인디케이터 */}
        {(pullDistance > 0 || pullRefreshing) && (
          <div
            data-pull-indicator=""
            role="status"
            aria-live="polite"
            className="pointer-events-none absolute left-1/2 z-20 -translate-x-1/2 inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-600 shadow-md select-none"
            style={{ top: pullRefreshing ? 10 : Math.max(10, pullDistance - 26) }}
          >
            <RefreshCw
              className={`w-3.5 h-3.5 text-blue-600 ${pullRefreshing ? 'animate-spin' : ''}`}
              style={
                pullRefreshing
                  ? undefined
                  : {
                      transform: `rotate(${Math.round(
                        Math.min(1, pullDistance / PULL_REFRESH_THRESHOLD) * 180
                      )}deg)`,
                    }
              }
            />
            <span>
              {pullRefreshing
                ? '새로고침 중...'
                : shouldTriggerPullRefresh(pullDistance)
                  ? '놓으면 새로고침'
                  : '당겨서 새로고침'}
            </span>
          </div>
        )}
        {loading ? (
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-100">
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-12 px-4 flex items-center justify-between animate-pulse">
                <div className="flex items-center gap-3 w-1/2">
                  <div className="w-4 h-4 bg-slate-200 rounded" />
                  <div className="h-3.5 bg-slate-200 rounded w-48" />
                </div>
                <div className="h-3 bg-slate-100 rounded w-24" />
              </div>
            ))}
          </div>
        ) : visibleNodes.length === 0 ? (
          <div className="space-y-4">
            {/* 빈 폴더에서도 뒤로 가기는 목록 맨 첫 칸에 같은 모양으로 표시합니다. */}
            {isInSubfolder &&
              (viewMode === 'list' ? (
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <button
                    type="button"
                    onClick={goToParentFolder}
                    data-drop-target-key="back"
                    data-drop-folder-id={parentFolderId}
                    onDragOver={(e) => handleDragOverTarget(e, 'back', parentFolderId)}
                    onDragLeave={(e) => handleDragLeaveTarget(e, 'back')}
                    onDrop={(e) => void handleDropOnTarget(e, parentFolderId)}
                    className={`w-full flex items-center gap-2.5 px-4 py-3 bg-slate-50/70 hover:bg-blue-50/60 text-left transition-colors ${
                      dragOverKey === 'back' ? 'ring-2 ring-inset ring-blue-500 bg-blue-50' : ''
                    }`}
                  >
                    <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-blue-100 text-blue-700 shrink-0">
                      <ArrowLeft className="w-5 h-5" />
                    </span>
                    <span className="text-sm font-semibold text-slate-800">뒤로 가기</span>
                    <span className="text-xs font-medium text-slate-500 truncate">
                      {parentFolderName}(으)로
                    </span>
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                  <button
                    type="button"
                    onClick={goToParentFolder}
                    data-drop-target-key="back"
                    data-drop-folder-id={parentFolderId}
                    onDragOver={(e) => handleDragOverTarget(e, 'back', parentFolderId)}
                    onDragLeave={(e) => handleDragLeaveTarget(e, 'back')}
                    onDrop={(e) => void handleDropOnTarget(e, parentFolderId)}
                    aria-label={`상위 폴더(${parentFolderName})로 이동`}
                    className={`p-4 bg-white rounded-xl border-2 border-slate-300 hover:border-blue-400 hover:bg-blue-50/40 transition-colors cursor-pointer flex flex-col items-center justify-center gap-3 min-h-[196px] text-center ${
                      dragOverKey === 'back' ? 'ring-2 ring-blue-500 bg-blue-50 border-blue-500' : ''
                    }`}
                  >
                    <span className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-blue-100 text-blue-700">
                      <ArrowLeft className="w-8 h-8" />
                    </span>
                    <span className="text-base font-bold text-slate-900">뒤로 가기</span>
                    <span className="text-xs font-medium text-slate-500">
                      {parentFolderName}(으)로
                    </span>
                  </button>
                </div>
              ))}
          <div className="bg-white border border-slate-200 rounded-xl py-16 px-6 text-center">
            <Folder className="w-10 h-10 text-slate-300 mx-auto mb-3" />
            <h3 className="text-sm font-semibold text-slate-900">
              {searchQuery
                ? '검색 조건과 일치하는 파일이 없습니다'
                : category !== 'all' && mode === 'drive'
                  ? '선택한 유형의 파일이 없습니다'
                  : mode === 'trash'
                  ? '휴지통이 비어 있습니다'
                  : mode === 'starred'
                    ? '즐겨찾기한 파일이 없습니다'
                    : '이 폴더에 아직 파일이 없습니다'}
            </h3>
            <p className="text-xs text-slate-500 mt-1.5 max-w-md mx-auto">
              {mode === 'drive' && canEdit
                ? '파일을 이 화면으로 드래그하거나 상단 업로드 버튼을 눌러 팀원들과 문서를 공유하세요.'
                : '다른 폴더나 필터를 선택해 보세요.'}
            </p>
            {mode === 'drive' && canEdit && !searchQuery && (
              <div className="mt-5 flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" />
                  첫 파일 업로드
                </button>
                <button
                  type="button"
                  onClick={() => setNewFolderOpen(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                  폴더 만들기
                </button>
              </div>
            )}
          </div>
          </div>
        ) : viewMode === 'list' ? (
          <div className="@container bg-white border border-slate-200 rounded-xl overflow-hidden">
            {/* 뒤로 가기 줄은 표 밖에 둡니다. (tbody 첫 행이 colSpan=6 이면 table-fixed가
                숨긴 열까지 6칸으로 나눠 모바일에서 이름 칸이 50px대로 찌그러들었습니다.) */}
            {isInSubfolder && (
              <button
                type="button"
                onClick={goToParentFolder}
                data-drop-target-key="back"
                data-drop-folder-id={parentFolderId}
                onDragOver={(e) => handleDragOverTarget(e, 'back', parentFolderId)}
                onDragLeave={(e) => handleDragLeaveTarget(e, 'back')}
                onDrop={(e) => void handleDropOnTarget(e, parentFolderId)}
                className={`w-full flex items-center gap-2.5 px-4 py-3 bg-slate-50/70 hover:bg-blue-50/60 border-b border-slate-200 text-left transition-colors ${
                  dragOverKey === 'back' ? 'ring-2 ring-inset ring-blue-500 bg-blue-50' : ''
                }`}
              >
                <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-blue-100 text-blue-700 shrink-0">
                  <ArrowLeft className="w-5 h-5" />
                </span>
                <span className="text-sm font-semibold text-slate-800">뒤로 가기</span>
                <span className="text-xs font-medium text-slate-500 truncate">
                  {parentFolderName}(으)로
                </span>
              </button>
            )}
            <table className="w-full table-fixed text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-2.5 pl-4 pr-2 min-w-0 overflow-hidden whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort('name')}
                      className="inline-flex items-center gap-1 hover:text-slate-900"
                    >
                      이름
                      <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-2.5 px-3 hidden @min-[980px]:table-cell w-20 whitespace-nowrap">저장 위치</th>
                  <th className="py-2.5 px-3 hidden @min-[760px]:table-cell w-24 whitespace-nowrap">호칭</th>
                  <th className="py-2.5 px-3 text-right w-20 hidden @min-[520px]:table-cell whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort('size')}
                      className="inline-flex items-center gap-1 hover:text-slate-900"
                    >
                      크기
                      <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-2.5 px-3 text-right hidden @min-[980px]:table-cell w-28 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort('updatedAt')}
                      className="inline-flex items-center gap-1 hover:text-slate-900"
                    >
                      수정일
                      <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th
                    className={`py-2.5 pl-1 pr-2 sm:pr-3 text-right ${
                      mode === 'trash' ? 'w-[5.25rem] sm:w-36' : 'w-[9.75rem] sm:w-36'
                    } sm:@max-[340px]:w-10 sm:@max-[340px]:pr-1`}
                  >
                    작업
                  </th>
                </tr>
              </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {visibleNodes.map((node) => {
                    const isSelected = selectedNodeId === node.id;
                    const isChecked = selectionMode && selectedIds.has(node.id);
                    const canDeleteThis = isAdmin || (canEdit && node.createdBy === currentUserId);
                    const sourceFolder = sourceFolderLabel(node);
                    const stats = node.type === 'folder' ? folderStats.get(node.id) : undefined;
                    // 모바일에서는 크기 열·수정일 열을 숨기고 이름 아래 보조 줄로 같은 정보를 보여 줍니다.
                    const sizeLabel =
                      node.type === 'folder'
                        ? stats && stats.files > 0
                          ? folderSizeShort(stats)
                          : '빈 폴더 (0 B)'
                        : node.storageProvider === 'external_link'
                          ? '외부 링크 URL'
                          : formatBytes(node.size);
                    // 이름 아래 보조 줄: 「크기 · 수정일」 (모바일에서는 수정일 열이 숨겨져 있습니다)
                    const shortDate = formatShortDate(node.updatedAt);
                    const mobileMetaLabel = shortDate ? `${sizeLabel} · ${shortDate}` : sizeLabel;
                    return (
                      <tr
                        key={node.id}
                        data-node-id={node.id}
                        draggable={false}
                        {...(mode === 'drive' && node.type === 'folder'
                          ? { 'data-drop-target-key': node.id, 'data-drop-folder-id': node.id }
                          : {})}
                        onDragOver={
                          node.type === 'folder'
                            ? (e) => handleDragOverTarget(e, node.id, node.id)
                            : undefined
                        }
                        onDragLeave={
                          node.type === 'folder'
                            ? (e) => handleDragLeaveTarget(e, node.id)
                            : undefined
                        }
                        onDrop={
                          node.type === 'folder'
                            ? (e) => void handleDropOnTarget(e, node.id)
                            : undefined
                        }
                        onTouchStart={(e) => handleNodeTouchStart(e, node)}
                        onPointerDown={(e) => handleNodePointerDown(e, node)}
                        onPointerMove={handleNodePointerMove}
                        onPointerUp={handleNodePointerEnd}
                        onPointerCancel={handleNodePointerEnd}
                        onContextMenu={(e) => openContextMenu(e, node)}
                        onClick={(e) => handleItemClick(e, node)}
                        style={
                          draggingIds.includes(node.id) ? { touchAction: 'none' } : undefined
                        }
                        className={`transition-colors cursor-pointer ${
                          mode === 'drive' && canEdit ? 'nas-drag-item' : ''
                        } ${
                          dragOverKey === node.id
                            ? 'bg-blue-50 ring-2 ring-inset ring-blue-500'
                            : isChecked
                              ? 'bg-blue-50/70'
                              : isSelected
                                ? 'bg-blue-50/60'
                                : keyboardFocusId === node.id
                                  ? 'bg-slate-100'
                                  : 'hover:bg-slate-50'
                        } ${keyboardFocusId === node.id && dragOverKey !== node.id ? 'outline outline-2 outline-offset-[-2px] outline-slate-300' : ''} ${
                          draggingIds.includes(node.id) ? 'opacity-60' : ''
                        }`}
                      >
                        <td className="py-2.5 pl-2 sm:pl-3 pr-1.5 sm:pr-2 min-w-0 overflow-hidden">
                          <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0">
                            {mode === 'drive' && canEdit && (
                              // 끌기 핸들(⋮⋮)은 모든 행의 맨 앞(왼쪽)에 둡니다. 드래그 이동은 이 핸들에서만 시작합니다.
                              <button
                                type="button"
                                data-drag-handle={node.id}
                                draggable={false}
                                onPointerDown={(e) => handleDragHandlePointerDown(e, node)}
                                aria-label={`${node.name} 끌어서 이동`}
                                title="잡아서 폴더로 끌어 이동"
                                onTouchStart={(e) => handleDragHandleTouchStart(e, node)}
                                onClick={handleDragHandleClick}
                                onContextMenu={(e) => e.preventDefault()}
                                style={{ touchAction: 'none' }}
                                className="nas-drag-handle -ml-1 inline-flex shrink-0 items-center justify-center p-1 sm:p-1.5 text-slate-400 hover:text-slate-900 rounded-md cursor-grab active:cursor-grabbing"
                              >
                                <GripVertical className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {selectionMode ? (
                              // 선택 모드에서는 아이콘 자리에 체크박스를 두어 이름 칸 폭을 Dani지 않습니다.
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onClick={(e) => e.stopPropagation()}
                                onChange={() => {
                                  toggleSelected(node.id);
                                  lastAnchorIdRef.current = node.id;
                                }}
                                aria-label={`${node.name} 선택`}
                                className="h-4 w-4 shrink-0 rounded border-slate-300 accent-blue-600 cursor-pointer"
                              />
                            ) : (
                              <span className="shrink-0 inline-flex">
                                {isImageThumbnailNode(node) ? (
                                  <NodeThumbnail
                                    workspaceId={workspaceId}
                                    node={node}
                                    githubConfig={githubConfig}
                                    variant="list"
                                  />
                                ) : (
                                  <NodeIcon node={node} className="w-4 h-4 shrink-0" />
                                )}
                              </span>
                            )}
                            <div className="min-w-0 flex-1">
                              <p
                                className="text-sm font-medium text-slate-900 truncate"
                                title={node.name}
                              >
                                {node.name}
                              </p>
                              <p
                                className="@min-[520px]:hidden text-[11px] font-mono tabular-nums text-slate-500 truncate"
                                title={`${node.type === 'folder' ? folderSizeTitle(stats) : sizeLabel}${
                                  shortDate ? ` · ${shortDate}` : ''
                                }`}
                              >
                                {mobileMetaLabel}
                              </p>
                              {mode === 'trash' && (
                                <p className="text-[11px] text-amber-700 truncate">
                                  <span className="inline-flex items-center rounded bg-amber-100 px-1 py-px font-semibold tabular-nums">
                                    {trashDaysLeftBadge(node, nowMs)}
                                  </span>{' '}
                                  {trashDaysLeftText(node, nowMs)}
                                </p>
                              )}
                              {node.description && (
                                <p className="text-xs text-slate-500 truncate">{node.description}</p>
                              )}
                              {sourceFolder && (
                                <p className="text-[11px] text-slate-400 truncate">{sourceFolder} 폴더</p>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-xs text-slate-500 hidden @min-[980px]:table-cell whitespace-nowrap overflow-hidden text-ellipsis">
                          {providerLabel(node)}
                        </td>
                        <td className="py-2.5 px-3 text-xs text-slate-600 hidden @min-[760px]:table-cell whitespace-nowrap overflow-hidden text-ellipsis">
                          {displayNameWithNickname(nicknameByUid, node.createdBy, node.createdByName)}
                        </td>
                        <td className="py-2.5 px-3 text-xs font-mono tabular-nums text-slate-600 text-right whitespace-nowrap hidden @min-[520px]:table-cell">
                          {node.type === 'folder' ? (
                            <span
                              title={folderSizeTitle(folderStats.get(node.id))}
                              className={folderStats.get(node.id)?.files ? '' : 'text-slate-400'}
                            >
                              {folderSizeShort(folderStats.get(node.id))}
                            </span>
                          ) : node.storageProvider === 'external_link' ? (
                            'URL'
                          ) : (
                            formatBytes(node.size)
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-xs font-mono tabular-nums text-slate-500 text-right hidden @min-[980px]:table-cell whitespace-nowrap overflow-hidden">
                          {formatTimestamp(node.updatedAt)}
                        </td>
                        <td
                          className="py-2 sm:py-2.5 pl-0.5 pr-1 sm:pl-1 sm:pr-3 text-right whitespace-nowrap shrink-0"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {selectionMode ? null : (
                          <div className="inline-flex items-center gap-0.5 sm:gap-1 justify-end align-middle">
                            {mode !== 'trash' ? (
                              <>
                                {canEdit && (
                                  <button
                                    type="button"
                                    data-action="star"
                                    onClick={() => onToggleStar(node)}
                                    title={node.isStarred ? '즐겨찾기 해제' : '즐겨찾기'}
                                    aria-label={node.isStarred ? `${node.name} 즐겨찾기 해제` : `${node.name} 즐겨찾기`}
                                    aria-pressed={node.isStarred}
                                    className="@max-[340px]:hidden inline-flex p-1 sm:p-1.5 text-slate-400 hover:text-amber-500 rounded-md transition-colors"
                                  >
                                    <Star
                                      className={`w-3.5 h-3.5 ${
                                        node.isStarred ? 'fill-amber-400 text-amber-500' : ''
                                      }`}
                                    />
                                  </button>
                                )}
                                {node.storageProvider !== 'external_link' && (
                                  <button
                                    type="button"
                                    data-action="download"
                                    onClick={() => onDownloadNode(node)}
                                    title={node.type === 'folder' ? '폴더 통째로 ZIP 다운로드' : '다운로드'}
                                    aria-label={node.type === 'folder' ? `${node.name} 폴더 통째로 ZIP 다운로드` : `${node.name} 다운로드`}
                                    className="@max-[340px]:hidden inline-flex p-1 sm:p-1.5 text-slate-400 hover:text-slate-900 rounded-md transition-colors"
                                  >
                                    <Download className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                {canEdit && (
                                  <button
                                    type="button"
                                    data-action="edit"
                                    onClick={() => {
                                      setEditNode(node);
                                      setEditName(node.name);
                                      setEditParentId(node.parentId);
                                      setModalError(null);
                                    }}
                                    title="이름 변경 / 이동"
                                    aria-label={`${node.name} 이름 변경 / 이동`}
                                    className="@max-[340px]:hidden inline-flex p-1 sm:p-1.5 text-slate-400 hover:text-slate-900 rounded-md transition-colors"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                {canEdit && (
                                  <button
                                    type="button"
                                    data-action="trash"
                                    onClick={() => onTrashOrRestore(node, true)}
                                    title="휴지통으로 이동"
                                    aria-label={`${node.name} 휴지통으로 이동`}
                                    className="@max-[340px]:hidden inline-flex p-1 sm:p-1.5 text-slate-400 hover:text-red-600 rounded-md transition-colors"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </>
                            ) : (
                              <>
                                {canEdit && (
                                  <button
                                    type="button"
                                    data-action="restore"
                                    onClick={() => onTrashOrRestore(node, false)}
                                    title="복원"
                                    aria-label={`${node.name} 복원`}
                                    className="@max-[340px]:hidden inline-flex items-center gap-1 p-1 sm:p-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md"
                                  >
                                    <RotateCcw className="w-3.5 h-3.5" />
                                    <span className="hidden sm:inline">복원</span>
                                  </button>
                                )}
                                {canDeleteThis && (
                                  <button
                                    type="button"
                                    data-action="delete"
                                    onClick={() => onPermanentDelete(node)}
                                    title="영구 삭제"
                                    aria-label={`${node.name} 영구 삭제`}
                                    className="@max-[340px]:hidden inline-flex items-center gap-1 p-1 sm:p-1.5 text-xs font-medium text-red-600 hover:bg-red-50 rounded-md"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    <span className="hidden sm:inline">영구 삭제</span>
                                  </button>
                                )}
                              </>
                            )}
                            <button
                              type="button"
                              onClick={(e) => openContextMenuFromButton(e, node)}
                              title="작업 메뉴"
                              aria-label={`${node.name} 작업 메뉴 열기`}
                              aria-haspopup="menu"
                              data-node-menu-button={node.id}
                              className="inline-flex items-center justify-center p-1 min-w-[24px] min-h-[24px] sm:p-1.5 sm:min-w-[32px] sm:min-h-[32px] text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors"
                            >
                              <MoreVertical className="w-4 h-4" />
                            </button>
                          </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {isInSubfolder && (
              <button
                type="button"
                onClick={goToParentFolder}
                data-drop-target-key="back"
                data-drop-folder-id={parentFolderId}
                onDragOver={(e) => handleDragOverTarget(e, 'back', parentFolderId)}
                onDragLeave={(e) => handleDragLeaveTarget(e, 'back')}
                onDrop={(e) => void handleDropOnTarget(e, parentFolderId)}
                aria-label={`상위 폴더(${parentFolderName})로 이동`}
                className={`p-4 bg-white rounded-xl border-2 border-slate-300 hover:border-blue-400 hover:bg-blue-50/40 transition-colors cursor-pointer flex flex-col items-center justify-center gap-3 min-h-[196px] text-center ${
                  dragOverKey === 'back' ? 'ring-2 ring-blue-500 bg-blue-50 border-blue-500' : ''
                }`}
              >
                <span className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-blue-100 text-blue-700">
                  <ArrowLeft className="w-8 h-8" />
                </span>
                <span className="text-base font-bold text-slate-900">뒤로 가기</span>
                <span className="text-xs font-medium text-slate-500">
                  {parentFolderName}(으)로
                </span>
              </button>
            )}
            {visibleNodes.map((node) => {
              const isSelected = selectedNodeId === node.id;
              const isChecked = selectionMode && selectedIds.has(node.id);
              const sourceFolder = sourceFolderLabel(node);
              const canDeleteThis = isAdmin || (canEdit && node.createdBy === currentUserId);
              const isImageCard = isImageThumbnailNode(node);
              return (
                <div
                  key={node.id}
                  data-node-id={node.id}
                  draggable={false}
                  {...(mode === 'drive' && node.type === 'folder'
                    ? { 'data-drop-target-key': node.id, 'data-drop-folder-id': node.id }
                    : {})}
                  onDragOver={
                    node.type === 'folder'
                      ? (e) => handleDragOverTarget(e, node.id, node.id)
                      : undefined
                  }
                  onDragLeave={
                    node.type === 'folder'
                      ? (e) => handleDragLeaveTarget(e, node.id)
                      : undefined
                  }
                  onDrop={
                    node.type === 'folder'
                      ? (e) => void handleDropOnTarget(e, node.id)
                      : undefined
                  }
                  onTouchStart={(e) => handleNodeTouchStart(e, node)}
                  onPointerDown={(e) => handleNodePointerDown(e, node)}
                  onPointerMove={handleNodePointerMove}
                  onPointerUp={handleNodePointerEnd}
                  onPointerCancel={handleNodePointerEnd}
                  onContextMenu={(e) => openContextMenu(e, node)}
                  onClick={(e) => handleItemClick(e, node)}
                  style={
                    draggingIds.includes(node.id) ? { touchAction: 'none' } : undefined
                  }
                  className={`bg-white rounded-xl border transition-colors cursor-pointer flex flex-col overflow-hidden ${
                    isImageCard ? '' : 'p-4 justify-between gap-3'
                  } ${
                    mode === 'drive' && canEdit ? 'nas-drag-item' : ''
                  } ${
                    dragOverKey === node.id
                      ? 'border-blue-500 ring-2 ring-blue-500 bg-blue-50'
                      : isChecked
                        ? 'border-blue-500 ring-1 ring-blue-500/20 bg-blue-50/40'
                        : isSelected
                          ? 'border-blue-500 ring-1 ring-blue-500/20'
                          : keyboardFocusId === node.id
                            ? 'border-slate-300 ring-2 ring-slate-200 bg-slate-50'
                            : 'border-slate-200 hover:border-slate-300'
                  } ${draggingIds.includes(node.id) ? 'opacity-60' : ''}`}
                >
                  {isImageCard ? (
                    /* 이미지 카드: 썸네일을 카드 상단·좌우 끝까지 꽉 채우고, 핸들·체크박스·별표만 사진 위에 띄웁니다. */
                    <div className="relative w-full">
                      <NodeThumbnail
                        workspaceId={workspaceId}
                        node={node}
                        githubConfig={githubConfig}
                        variant="grid"
                      />
                      <div className="absolute top-1.5 left-1.5 flex items-center gap-1">
                        {mode === 'drive' && canEdit && (
                          <button
                            type="button"
                            data-drag-handle={node.id}
                            draggable={false}
                            onPointerDown={(e) => handleDragHandlePointerDown(e, node)}
                            aria-label={`${node.name} 끌어서 이동`}
                            title="잡아서 폴더로 끌어 이동"
                            onTouchStart={(e) => handleDragHandleTouchStart(e, node)}
                            onClick={handleDragHandleClick}
                            onContextMenu={(e) => e.preventDefault()}
                            style={{ touchAction: 'none' }}
                            className="nas-drag-handle inline-flex shrink-0 items-center justify-center p-1.5 bg-white/90 border border-slate-200 text-slate-500 hover:text-slate-900 rounded-md shadow-xs cursor-grab active:cursor-grabbing"
                          >
                            <GripVertical className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {selectionMode && (
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onClick={(e) => e.stopPropagation()}
                            onChange={() => {
                              toggleSelected(node.id);
                              lastAnchorIdRef.current = node.id;
                            }}
                            aria-label={`${node.name} 선택`}
                            className="h-4 w-4 shrink-0 rounded border-slate-300 accent-blue-600 cursor-pointer shadow-xs"
                          />
                        )}
                      </div>
                      {mode !== 'trash' && canEdit && !selectionMode && (
                        <button
                          type="button"
                          data-action="star"
                          aria-label={node.isStarred ? `${node.name} 즐겨찾기 해제` : `${node.name} 즐겨찾기`}
                          aria-pressed={node.isStarred}
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleStar(node);
                          }}
                          className="absolute top-1.5 right-1.5 p-1 bg-white/90 border border-slate-200 text-slate-500 hover:text-amber-500 rounded-md shadow-xs"
                        >
                          <Star
                            className={`w-3.5 h-3.5 ${
                              node.isStarred ? 'fill-amber-400 text-amber-500' : ''
                            }`}
                          />
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="flex items-start gap-1.5">
                      {mode === 'drive' && canEdit && (
                        // 끌기 핸들(⋮⋮)은 카드 맨 앞(왼쪽 위)에 둡니다. 드래그 이동은 이 핸들에서만 시작합니다.
                        <button
                          type="button"
                          data-drag-handle={node.id}
                          draggable={false}
                          onPointerDown={(e) => handleDragHandlePointerDown(e, node)}
                          aria-label={`${node.name} 끌어서 이동`}
                          title="잡아서 폴더로 끌어 이동"
                          onTouchStart={(e) => handleDragHandleTouchStart(e, node)}
                          onClick={handleDragHandleClick}
                          onContextMenu={(e) => e.preventDefault()}
                          style={{ touchAction: 'none' }}
                          className="nas-drag-handle -ml-1 inline-flex shrink-0 items-center justify-center p-1 sm:p-1.5 text-slate-400 hover:text-slate-900 rounded-md cursor-grab active:cursor-grabbing"
                        >
                          <GripVertical className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <div className="flex items-start justify-between gap-2 min-w-0 flex-1">
                        {selectionMode && (
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onClick={(e) => e.stopPropagation()}
                            onChange={() => {
                              toggleSelected(node.id);
                              lastAnchorIdRef.current = node.id;
                            }}
                            aria-label={`${node.name} 선택`}
                            className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 accent-blue-600 cursor-pointer"
                          />
                        )}
                        <NodeIcon node={node} className="w-5 h-5 shrink-0 mt-0.5" />
                        {mode !== 'trash' && canEdit && !selectionMode && (
                          <button
                            type="button"
                            data-action="star"
                            aria-label={node.isStarred ? `${node.name} 즐겨찾기 해제` : `${node.name} 즐겨찾기`}
                            aria-pressed={node.isStarred}
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleStar(node);
                            }}
                            className="p-1 text-slate-400 hover:text-amber-500 rounded"
                          >
                            <Star
                              className={`w-3.5 h-3.5 ${
                                node.isStarred ? 'fill-amber-400 text-amber-500' : ''
                              }`}
                            />
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                  <div className={`min-w-0 ${isImageCard ? 'px-2.5 py-2' : ''}`}>
                    <p className="text-sm font-medium text-slate-900 truncate" title={node.name}>
                      {node.name}
                    </p>
                    <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums truncate">
                      {providerLabel(node)} ·{' '}
                      {node.type === 'folder'
                        ? folderSizeText(folderStats.get(node.id))
                        : node.storageProvider === 'external_link'
                          ? 'URL'
                          : formatBytes(node.size)}
                    </p>
                    {mode === 'trash' && (
                      <p className="text-[11px] text-amber-700 mt-0.5 truncate">
                        <span className="inline-flex items-center rounded bg-amber-100 px-1 py-px font-semibold tabular-nums">
                          {trashDaysLeftBadge(node, nowMs)}
                        </span>{' '}
                        {trashDaysLeftText(node, nowMs)}
                      </p>
                    )}
                    {sourceFolder && (
                      <p className="text-[11px] text-slate-400 truncate mt-0.5">{sourceFolder} 폴더</p>
                    )}
                  </div>
                  {!selectionMode && (
                    <div className={`flex items-center justify-end gap-0.5 sm:gap-1 ${isImageCard ? 'px-2.5 pb-2.5 pt-1' : '-mx-0.5 sm:mx-0'}`}>
                      {mode !== 'trash' ? (
                        <>
                          {canEdit && (
                            <button
                              type="button"
                              data-action="move"
                              onClick={(e) => {
                                e.stopPropagation();
                                setMoveTargets([node]);
                              }}
                              title="다른 폴더로 이동"
                              aria-label={`${node.name} 다른 폴더로 이동`}
                              className="inline-flex items-center justify-center p-1 sm:p-1.5 rounded-md text-slate-600 bg-slate-50 border border-slate-200 hover:bg-slate-100 hover:text-slate-900"
                            >
                              <FolderInput className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {node.storageProvider !== 'external_link' && (
                            <button
                              type="button"
                              data-action="download"
                              onClick={(e) => {
                                e.stopPropagation();
                                onDownloadNode(node);
                              }}
                              title={node.type === 'folder' ? '폴더 통째로 ZIP 다운로드' : '다운로드'}
                              aria-label={node.type === 'folder' ? `${node.name} 폴더 통째로 ZIP 다운로드` : `${node.name} 다운로드`}
                              className="inline-flex items-center justify-center gap-1 p-1 sm:px-1.5 sm:py-1 rounded-md text-[11px] font-medium text-slate-600 bg-slate-50 border border-slate-200 hover:bg-slate-100 hover:text-slate-900"
                            >
                              <Download className="w-3.5 h-3.5" />
                              {node.type === 'folder' && <span className="hidden sm:inline">ZIP</span>}
                            </button>
                          )}
                          {canEdit && (
                            <button
                              type="button"
                              data-action="edit"
                              onClick={(e) => {
                                e.stopPropagation();
                                setEditNode(node);
                                setEditName(node.name);
                                setEditParentId(node.parentId);
                                setModalError(null);
                              }}
                              title="이름 변경 / 이동"
                              aria-label={`${node.name} 이름 변경 / 이동`}
                              className="inline-flex items-center justify-center p-1 sm:p-1.5 rounded-md text-slate-600 bg-slate-50 border border-slate-200 hover:bg-slate-100 hover:text-slate-900"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canEdit && (
                            <button
                              type="button"
                              data-action="trash"
                              onClick={(e) => {
                                e.stopPropagation();
                                onTrashOrRestore(node, true);
                              }}
                              title="휴지통으로 이동"
                              aria-label={`${node.name} 휴지통으로 이동`}
                              className="inline-flex items-center justify-center p-1 sm:p-1.5 rounded-md text-slate-600 bg-slate-50 border border-slate-200 hover:bg-slate-100 hover:text-red-600"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </>
                      ) : (
                        <>
                          {canEdit && (
                            <button
                              type="button"
                              data-action="restore"
                              onClick={(e) => {
                                e.stopPropagation();
                                onTrashOrRestore(node, false);
                              }}
                              title="복원"
                              aria-label={`${node.name} 복원`}
                              className="inline-flex items-center gap-1 p-1 sm:px-1.5 sm:py-1 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 hover:bg-slate-100 rounded-md"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span className="hidden sm:inline">복원</span>
                            </button>
                          )}
                          {canDeleteThis && (
                            <button
                              type="button"
                              data-action="delete"
                              onClick={(e) => {
                                e.stopPropagation();
                                onPermanentDelete(node);
                              }}
                              title="영구 삭제"
                              aria-label={`${node.name} 영구 삭제`}
                              className="inline-flex items-center gap-1 p-1 sm:px-1.5 sm:py-1 text-xs font-medium text-red-600 bg-red-50 border border-red-200 hover:bg-red-100 rounded-md"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span className="hidden sm:inline">영구 삭제</span>
                            </button>
                          )}
                        </>
                      )}
                      <button
                        type="button"
                        onClick={(e) => openContextMenuFromButton(e, node)}
                        title="작업 메뉴"
                        aria-label={`${node.name} 작업 메뉴 열기`}
                        aria-haspopup="menu"
                        data-node-menu-button={node.id}
                        className="inline-flex items-center justify-center p-1 min-w-[24px] min-h-[24px] sm:p-1.5 sm:min-w-[32px] sm:min-h-[32px] rounded-md text-slate-600 bg-slate-50 border border-slate-200 hover:bg-slate-100 hover:text-slate-900"
                      >
                        <MoreVertical className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 모바일 터치 드래그 중 손가락을 따라다니는 배지 */}
      {touchDrag && (
        <div
          data-touch-drag-badge=""
          aria-hidden="true"
          style={{
            position: 'fixed',
            left: touchDrag.x,
            top: touchDrag.y,
            transform: 'translate(-50%, calc(-100% - 16px))',
          }}
          className="z-[80] pointer-events-none select-none max-w-[240px] px-2.5 py-1.5 rounded-full bg-slate-900/90 text-white text-xs font-medium shadow-lg whitespace-nowrap truncate"
        >
          {touchDrag.label}
        </div>
      )}

      {/* 우클릭 컨텍스트 메뉴 */}
      {contextMenu && (() => {
        const node = contextMenu.node;
        const targets = contextMenuTargets;
        const multi = targets.length > 1;
        const canDeleteMenu = isAdmin || (canEdit && node.createdBy === currentUserId);
        const close = () => setContextMenu(null);
        return (
          <div
            ref={contextMenuRef}
            role="menu"
            aria-label={`${node.name} 작업 메뉴`}
            style={{
              position: 'fixed',
              left: contextMenuPos?.left ?? contextMenu.x,
              top: contextMenuPos?.top ?? contextMenu.y,
            }}
            className="z-[70] w-48 py-1.5 bg-white border border-slate-200 rounded-xl shadow-xl text-xs text-slate-700 select-none"
            onContextMenu={(e) => e.preventDefault()}
          >
            <p className="px-3 pb-1.5 pt-1 text-[11px] font-semibold text-slate-400 truncate">
              {multi ? `${targets.length}개 항목` : node.name}
            </p>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                close();
                if (node.type === 'folder' && mode === 'drive') enterFolder(node.id);
                else onSelectNode(node);
              }}
              className={menuItemClass}
            >
              <Folder className="w-3.5 h-3.5 text-blue-600 shrink-0" />
              열기
            </button>
            {mode !== 'trash' && !(targets.length === 1 && node.storageProvider === 'external_link') && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  close();
                  if (multi) onDownloadSelection(targets);
                  else onDownloadNode(node);
                }}
                className={menuItemClass}
              >
                <Download className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                다운로드
              </button>
            )}
            {mode === 'trash' ? (
              <>
                <div className="my-1 border-t border-slate-100" />
                {canEdit && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      close();
                      if (multi) void handleBulkTrash(false);
                      else void onTrashOrRestore(node, false);
                    }}
                    className={menuItemClass}
                  >
                    <RotateCcw className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    복원
                  </button>
                )}
                {multi
                  ? canEdit && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          close();
                          setBulkError(null);
                          setBulkDeleteOpen(true);
                        }}
                        className={`${menuItemClass} text-red-600`}
                      >
                        <Trash2 className="w-3.5 h-3.5 shrink-0" />
                        영구 삭제
                      </button>
                    )
                  : canDeleteMenu && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          close();
                          void onPermanentDelete(node);
                        }}
                        className={`${menuItemClass} text-red-600`}
                      >
                        <Trash2 className="w-3.5 h-3.5 shrink-0" />
                        영구 삭제
                      </button>
                    )}
              </>
            ) : (
              canEdit && (
                <>
                  <div className="my-1 border-t border-slate-100" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      close();
                      setEditNode(node);
                      setEditName(node.name);
                      setEditParentId(node.parentId);
                      setModalError(null);
                    }}
                    className={menuItemClass}
                  >
                    <Pencil className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    이름 바꾸기
                  </button>
                  {mode === 'drive' && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        close();
                        setMoveTargets(targets);
                      }}
                      className={menuItemClass}
                    >
                      <FolderInput className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      이동하기
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      close();
                      onToggleStar(node);
                    }}
                    className={menuItemClass}
                  >
                    <Star
                      className={`w-3.5 h-3.5 shrink-0 ${
                        node.isStarred ? 'fill-amber-400 text-amber-500' : 'text-slate-500'
                      }`}
                    />
                    {node.isStarred ? '중요 표시 해제' : '중요 파일 표시'}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      close();
                      if (multi) void handleBulkTrash(true);
                      else void onTrashOrRestore(node, true);
                    }}
                    className={`${menuItemClass} text-red-600`}
                  >
                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                    삭제 (휴지통으로)
                  </button>
                </>
              )
            )}
          </div>
        );
      })()}

      {/* Modal: 휴지통 비우기 확인 */}
      {emptyTrashOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="휴지통 비우기 확인"
        >
          <div className="w-full max-w-sm bg-white border border-slate-200 rounded-xl shadow-lg p-6">
            <h3 className="text-base font-semibold text-slate-900 mb-1">휴지통 비우기</h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              휴지통의 항목 <span className="font-semibold text-slate-900">{trashInfo.count}개</span>
              {trashInfo.bytes > 0 ? ` (약 ${formatBytes(trashInfo.bytes)})` : ''}를 지금 바로 영구
              삭제합니다. OneDrive·R2·GitHub의 원본까지 함께 지워지며 되돌릴 수 없습니다.
            </p>
            {emptyTrashError && <p className="text-xs text-red-600 mt-3">{emptyTrashError}</p>}
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEmptyTrashOpen(false)}
                disabled={emptyTrashBusy}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-lg disabled:opacity-60"
              >
                취소
              </button>
              <button
                type="button"
                onClick={handleEmptyTrashConfirm}
                disabled={emptyTrashBusy || trashInfo.count === 0}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 rounded-lg"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {emptyTrashBusy ? '지우는 중...' : '바로 지우기'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: 선택 항목 영구 삭제 확인 */}
      {bulkDeleteOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="선택 항목 영구 삭제 확인"
        >
          <div className="w-full max-w-sm bg-white border border-slate-200 rounded-xl shadow-lg p-6">
            <h3 className="text-base font-semibold text-slate-900 mb-1">선택한 항목 영구 삭제</h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              선택한 <span className="font-semibold text-slate-900">{selectedNodes.length}개</span>{' '}
              항목을 지금 바로 영구 삭제합니다. OneDrive·R2·GitHub의 원본까지 함께 지워지며 되돌릴
              수 없습니다.
            </p>
            {bulkError && <p className="text-xs text-red-600 mt-3">{bulkError}</p>}
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setBulkDeleteOpen(false)}
                disabled={bulkBusy}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-lg disabled:opacity-60"
              >
                취소
              </button>
              <button
                type="button"
                onClick={handleBulkDeleteConfirm}
                disabled={bulkBusy || selectedNodes.length === 0}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 rounded-lg"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {bulkBusy ? '지우는 중...' : `${selectedNodes.length}개 영구 삭제`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: 작업 사진 올리기 → 「일일작업 / 연도월 / DD일 제목」 폴더에 자동 저장 */}
      {pendingPhotoFiles && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="작업 사진 올리기"
        >
          <div className="w-full max-w-md max-h-[90vh] overflow-y-auto bg-white border border-slate-200 rounded-xl shadow-lg p-5 sm:p-6">
            <h3 className="text-base font-semibold text-slate-900 mb-1">작업 사진 올리기</h3>
            <p className="text-xs text-slate-500 mb-4 leading-relaxed">
              {pendingPhotoFiles.length === 1 && pendingPhotoFiles.filter(isImageFile).length === 1
                ? '사진 1장을 오늘 날짜의 작업 폴더에 자동으로 올립니다.'
                : `사진 ${pendingPhotoFiles.filter(isImageFile).length}장(총 ${pendingPhotoFiles.length}개 파일)을 오늘 날짜의 작업 폴더에 자동으로 모아 올립니다.`}
            </p>
            <form onSubmit={submitPhotoFolderUpload} className="space-y-3.5">
              <div>
                <label
                  htmlFor="photo-folder-title"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  작업 제목 <span className="text-red-500">*</span>
                </label>
                <div
                  className={`flex items-stretch rounded-lg border border-slate-300 overflow-hidden bg-white focus-within:border-blue-600 ${
                    modalBusy ? 'opacity-60' : ''
                  }`}
                >
                  {!workPhotoPreview.alreadyPrefixed && (
                    <span
                      className="inline-flex items-center px-3 bg-slate-100 border-r border-slate-300 text-sm font-semibold text-slate-700 whitespace-nowrap select-none"
                      aria-label={`오늘 날짜 접두사 ${workPhotoPreview.datePrefix}`}
                    >
                      {workPhotoPreview.datePrefix}
                    </span>
                  )}
                  <input
                    id="photo-folder-title"
                    type="text"
                    autoFocus
                    required
                    maxLength={SCHEMA_LIMITS.NODE_NAME_MAX}
                    value={photoFolderName}
                    onChange={(e) => {
                      setPhotoFolderName(e.target.value);
                      if (modalError) setModalError(null);
                    }}
                    placeholder="예: 변압기 점검"
                    disabled={modalBusy}
                    className="flex-1 min-w-0 px-3 py-2 text-sm focus:outline-none bg-transparent"
                  />
                </div>
                {workPhotoPreview.alreadyPrefixed ? (
                  <p className="text-[11px] text-slate-500 mt-1">
                    입력한 제목에 이미 오늘 날짜가 있어 그대로 사용합니다.
                  </p>
                ) : !photoFolderName.trim() ? (
                  <p className="text-[11px] text-amber-700 mt-1">
                    작업 제목을 입력해야 올리기 버튼이 활성화됩니다.
                  </p>
                ) : null}
                <div className="mt-2 rounded-lg bg-blue-50 border border-blue-200 px-3 py-2 text-[11px] text-blue-900 space-y-1">
                  <p className="break-all">
                    <span className="font-semibold">최종 폴더명:</span>{' '}
                    {workPhotoPreview.previewFolderTitle}
                  </p>
                  <p className="break-all text-blue-800">
                    <span className="font-semibold">저장 위치:</span> {workPhotoPreview.pathLabel}
                  </p>
                </div>
              </div>
              <label className="inline-flex items-center gap-2 cursor-pointer select-none text-xs text-slate-800">
                <input
                  type="checkbox"
                  checked={photoPreserveOriginal}
                  onChange={(e) => setPhotoPreserveOriginal(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 accent-blue-600 cursor-pointer"
                />
                <span className="font-medium">원본 화질로 올리기</span>
                <span className="text-slate-400">(기본 자동 압축)</span>
              </label>
              <div className="max-h-24 overflow-y-auto rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-[11px] text-slate-600 space-y-0.5">
                {pendingPhotoFiles.slice(0, 8).map((file, idx) => (
                  <p key={`${file.name}-${idx}`} className="truncate">
                    {file.name}
                  </p>
                ))}
                {pendingPhotoFiles.length > 8 && (
                  <p className="text-slate-400">외 {pendingPhotoFiles.length - 8}개…</p>
                )}
              </div>
              {modalError && <p className="text-xs text-red-600">{modalError}</p>}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={closeWorkPhotoModal}
                  disabled={modalBusy}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-lg disabled:opacity-60"
                >
                  취소
                </button>
                <button
                  type="submit"
                  disabled={modalBusy || !photoFolderName.trim()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {modalBusy ? '폴더 준비 중...' : '올리기'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: 텍스트 파일 만들기 (이름 + 내용 → 현재 폴더에 업로드) */}
      {textModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="텍스트 파일 만들기"
        >
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto bg-white border border-slate-200 rounded-xl shadow-lg p-5 sm:p-6">
            <h3 className="text-base font-semibold text-slate-900 mb-1">📝 텍스트 파일 만들기</h3>
            <p className="text-xs text-slate-500 mb-4 leading-relaxed">
              입력한 내용을{' '}
              <span className="font-medium text-slate-700">{textFinalName || '텍스트 파일'}</span>(으)로 만들어{' '}
              <span className="font-medium text-slate-700">「{textTargetFolderLabel}」</span>에 업로드합니다.
            </p>
            <form onSubmit={submitTextFile} className="space-y-3.5">
              <div>
                <label
                  htmlFor="text-file-name"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  파일 이름 <span className="text-red-500">*</span>
                </label>
                <input
                  id="text-file-name"
                  type="text"
                  autoFocus
                  maxLength={SCHEMA_LIMITS.NODE_NAME_MAX}
                  value={textFileName}
                  onChange={(e) => {
                    setTextFileName(e.target.value);
                    if (textError) setTextError(null);
                  }}
                  placeholder="예: 메모.txt"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                />
                <p className="text-[11px] text-slate-500 mt-1 truncate">
                  {textFileName.trim() ? (
                    <>
                      저장 파일 이름:{' '}
                      <span className="font-medium text-slate-700">{textFinalName || '—'}</span>
                    </>
                  ) : (
                    '확장자를 쓰지 않으면 자동으로 .txt가 붙습니다. (.md · .log · .csv · .json 등은 그대로 저장)'
                  )}
                </p>
              </div>
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label
                    htmlFor="text-file-content"
                    className="block text-xs font-medium text-slate-700"
                  >
                    내용 <span className="text-red-500">*</span>
                  </label>
                  <span className="text-[11px] text-slate-500 tabular-nums whitespace-nowrap">
                    {textContent.length.toLocaleString()}자 · {formatBytes(textByteLength)} (UTF-8)
                  </span>
                </div>
                <textarea
                  id="text-file-content"
                  rows={10}
                  value={textContent}
                  onChange={(e) => {
                    setTextContent(e.target.value);
                    if (textError) setTextError(null);
                  }}
                  placeholder="여기에 내용을 입력하거나 붙여넣으세요."
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600 resize-y leading-relaxed"
                />
              </div>
              {textError && <p className="text-xs text-red-600">{textError}</p>}
              {!textError && (!textFinalName || textContent.trim().length === 0) && (
                <p className="text-[11px] text-amber-700">
                  파일 이름과 내용을 모두 입력하면 올리기 버튼이 활성화됩니다.
                </p>
              )}
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={closeTextModal}
                  disabled={modalBusy}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-lg disabled:opacity-60"
                >
                  취소
                </button>
                <button
                  type="submit"
                  disabled={!textFinalName || textContent.trim().length === 0 || modalBusy}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg"
                >
                  <Upload className="w-3.5 h-3.5" />
                  올리기
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: New Folder */}
      {newFolderOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white border border-slate-200 rounded-xl shadow-lg p-6">
            <h3 className="text-base font-semibold text-slate-900 mb-4">새 폴더 만들기</h3>
            <form onSubmit={submitNewFolder} className="space-y-4">
              <input
                type="text"
                autoFocus
                required
                maxLength={SCHEMA_LIMITS.NODE_NAME_MAX}
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                placeholder="폴더 이름 입력"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
              />
              {modalError && <p className="text-xs text-red-600">{modalError}</p>}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setNewFolderOpen(false)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-lg"
                >
                  취소
                </button>
                <button
                  type="submit"
                  disabled={modalBusy}
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg"
                >
                  {modalBusy ? '생성 중...' : '생성'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: External Link */}
      {linkModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-lg p-6">
            <h3 className="text-base font-semibold text-slate-900 mb-1">대용량 외부 파일 링크 등록</h3>
            <p className="text-xs text-slate-500 mb-4">
              24MB를 초과하는 영상·빌드 파일은 GitHub Releases나 외부 드라이브 URL로 NAS 폴더에 함께
              정리할 수 있습니다.
            </p>
            <form onSubmit={submitExternalLink} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">표시 이름</label>
                <input
                  type="text"
                  required
                  maxLength={SCHEMA_LIMITS.NODE_NAME_MAX}
                  value={linkName}
                  onChange={(e) => setLinkName(e.target.value)}
                  placeholder="예: 2026_제품소개영상_4K.mp4"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">파일 URL</label>
                <input
                  type="url"
                  required
                  maxLength={SCHEMA_LIMITS.EXTERNAL_URL_MAX}
                  value={linkUrl}
                  onChange={(e) => setLinkUrl(e.target.value)}
                  placeholder="https://github.com/org/repo/releases/download/..."
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">메모 (선택)</label>
                <input
                  type="text"
                  maxLength={SCHEMA_LIMITS.NODE_DESC_MAX}
                  value={linkDesc}
                  onChange={(e) => setLinkDesc(e.target.value)}
                  placeholder="버전 또는 파일 설명"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                />
              </div>
              {modalError && <p className="text-xs text-red-600">{modalError}</p>}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setLinkModalOpen(false)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-lg"
                >
                  취소
                </button>
                <button
                  type="submit"
                  disabled={modalBusy}
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg"
                >
                  {modalBusy ? '등록 중...' : '링크 등록'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Rename / Move */}
      {editNode && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white border border-slate-200 rounded-xl shadow-lg p-6">
            <h3 className="text-base font-semibold text-slate-900 mb-4">이름 변경 및 폴더 이동</h3>
            <form onSubmit={submitEditNode} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">이름</label>
                <input
                  type="text"
                  required
                  maxLength={SCHEMA_LIMITS.NODE_NAME_MAX}
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">상위 폴더</label>
                <select
                  value={editParentId}
                  onChange={(e) => setEditParentId(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                >
                  <option value="root">전체 파일 (최상위)</option>
                  {allFolders
                    .filter((f) => {
                      if (f.id === editNode.id) return false;
                      // 폴더를 자기 하위 폴더 아래로 옮기는 순환 이동을 선택지에서 제외합니다.
                      let cursor: NasNode | undefined = f;
                      const seen = new Set<string>();
                      while (cursor && cursor.parentId && cursor.parentId !== 'root' && !seen.has(cursor.id)) {
                        if (cursor.parentId === editNode.id) return false;
                        seen.add(cursor.id);
                        cursor = nodes.find((n) => n.id === cursor?.parentId);
                      }
                      return true;
                    })
                    .map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                </select>
              </div>
              {modalError && <p className="text-xs text-red-600">{modalError}</p>}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditNode(null)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-lg"
                >
                  취소
                </button>
                <button
                  type="submit"
                  disabled={modalBusy}
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg"
                >
                  {modalBusy ? '저장 중...' : '저장'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: 폴더 이동 */}
      {moveTargets && moveTargets.length > 0 && (
        <MoveNodesModal
          nodes={nodes}
          targets={moveTargets}
          onClose={() => setMoveTargets(null)}
          onMove={handleMoveConfirm}
        />
      )}
    </div>
  );
}
