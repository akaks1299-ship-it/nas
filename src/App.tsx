import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
} from 'firebase/firestore';
import { Loader2, Menu, Zap } from 'lucide-react';
import type {
  ActivityLog,
  GitHubStorageConfig,
  NasNode,
  NavSection,
  ShareLink,
  StorageEngine,
  UploadOptions,
  UploadTask,
  UserMembershipRef,
  Workspace,
  WorkspaceMember,
  WorkspaceRole,
} from './types/nas';
import {
  auth,
  completeRedirectSignIn,
  db,
  firestoreErrorMessage,
  signOutUser,
} from './lib/firebase';
import {
  addExternalLinkNode,
  createFolder,
  emptyTrash,
  ensureUserProfile,
  fetchFileContent,
  fetchSharedLinkDetail,
  isShareLinkUsable,
  moveNasNodes,
  oneDriveUsageBytesIncludingTrash,
  permanentlyDeleteNode,
  purgeExpiredTrash,
  toggleStarNode,
  trashOrRestoreNode,
  updateDefaultWorkspace,
  updateMyNickname,
  updateNasNodeMeta,
  uploadNasFile,
} from './lib/nasService';
import {
  formatBytes,
  generateSafeId,
  canAdminWorkspace,
  canEditWorkspace,
  isNicknameMissing,
} from './lib/validation';
import { compressImageForUpload, isCompressibleImage } from './lib/imageCompression';
import {
  assertR2Quota,
  isR2StorageConfig,
  r2QuotaState,
  r2UsageBytes,
} from './lib/r2Storage';
import {
  fetchOneDriveStatus,
  isOneDriveStorageConfig,
  oneDriveQuotaState,
  readOneDriveConfig,
  setOneDriveWorkspaceId,
  type OneDriveQuota,
} from './lib/onedriveStorage';
import { ErrorBoundary } from './components/ErrorBoundary';
import { InstallAppButton } from './components/InstallAppButton';
import { DownloadProgressOverlay, type DownloadJobState } from './components/DownloadProgressOverlay';
import { MultiDownloadChoiceModal } from './components/MultiDownloadChoiceModal';
import { FileExplorer } from './components/FileExplorer';
import { FileInspectorDrawer } from './components/FileInspectorDrawer';
import { LoginView } from './components/LoginView';
import { MoveNodesModal } from './components/MoveNodesModal';
import { NicknameModal } from './components/NicknameModal';
import { OnboardingModal } from './components/OnboardingModal';
import { QuickMemo } from './components/QuickMemo';
import { SharedLinkModal, ShareLinksView } from './components/ShareLinksView';
import { Sidebar } from './components/Sidebar';
import { StorageSettingsView } from './components/StorageSettingsView';
import { TeamManagementView } from './components/TeamManagementView';
import { UploadProgressOverlay } from './components/UploadProgressOverlay';
import { ToastNotification, useToast } from './components/ToastNotification';
import { buildFolderStats } from './lib/folderSize';
import { isTrashExpired } from './lib/trashRetention';
import { downloadNodesAsZip, pickOutermost, safeZipSegment, todayStamp } from './lib/zipDownload';
import { createAbortError, isAbortError } from './lib/downloadTransfer';
import { restoreTrashedNodes, undoResultToast } from './lib/trashUndo';
import { notifyUploadPush } from './lib/pushNotifications';

/** 취소 가능한 짧은 대기 (여러 파일을 순서대로 저장할 때 파일 사이 간격용) */
function waitWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError());
      return;
    }
    let timer = 0;
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(createAbortError());
    };
    timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

// 검침앱(GUNCHIM)으로 이동하는 링크 (같은 탭 이동)
const GUNCHIM_URL = 'https://akaks1299-ship-it.github.io/GUNCHIM/';

// 앱 아이콘(public/icon-192.png) — 안드로이드 앱 아이콘·브라우저 탭 파비콘과 같은 이미지
const NAS_LOGO_URL = `${import.meta.env.BASE_URL}icon-192.png`;

/** 브라우저 히스토리에 쌓는 앱 화면 상태 (안드로이드 뒤로가기 연동) */
interface NasHistoryState {
  nas: true;
  workspaceId: string;
  nav: NavSection;
  folderId: string;
  nodeId: string | null;
}

function NasWorkspaceApp() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);

  const [memberships, setMemberships] = useState<UserMembershipRef[]>([]);
  const [membershipsLoaded, setMembershipsLoaded] = useState(false);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(null);

  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [githubConfig, setGithubConfig] = useState<GitHubStorageConfig | null>(null);
  const [nodes, setNodes] = useState<NasNode[]>([]);
  const [nodesLoading, setNodesLoading] = useState(false);
  const [shares, setShares] = useState<ShareLink[]>([]);
  const [activities, setActivities] = useState<ActivityLog[]>([]);

  const [activeNav, setActiveNav] = useState<NavSection>('drive');
  const [currentFolderId, setCurrentFolderId] = useState<string>('root');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [uploadTasks, setUploadTasks] = useState<UploadTask[]>([]);
  // 폴더 통째로 / 선택 항목 ZIP 다운로드 · 파일 하나/여러 파일 다운로드 진행 상황
  const [downloadJob, setDownloadJob] = useState<DownloadJobState | null>(null);
  // 파일만 2개 이상 선택했을 때 「하나씩 바로 받기 / ZIP으로 묶어 받기」 선택을 기다리는 대상
  const [multiDownloadChoice, setMultiDownloadChoice] = useState<NasNode[] | null>(null);
  // 진행 중인 다운로드 요청을 취소하기 위한 AbortController (단일 · 여러 파일 · ZIP 공통)
  const downloadAbortRef = useRef<AbortController | null>(null);
  // 토스트(+선택적 액션 버튼: 예 '취소하기') — 표시·자동 닫힘·중복 클릭 가드는 훅 안에서 처리합니다.
  const { toast, showToast, handleToastAction, dismissToast } = useToast();
  // 내 호칭 수정 모달 (사이드바 프로필 영역 · 팀원 관리에서 열기)
  const [nicknameEditOpen, setNicknameEditOpen] = useState(false);
  // 퀵메모 (이스터에그 — 버전 표시를 세 번 누르면 열기)
  const [quickMemoOpen, setQuickMemoOpen] = useState(false);
  const versionClickRef = useRef<{ count: number; firstAt: number }>({ count: 0, firstAt: 0 });
  const handleVersionClick = () => {
    const now = Date.now();
    const clicks = versionClickRef.current;
    // 첫 클릭 후 1초 안에 세 번 눌러야 열린다.
    if (now - clicks.firstAt > 1000) {
      clicks.count = 1;
      clicks.firstAt = now;
      return;
    }
    clicks.count += 1;
    if (clicks.count >= 3) {
      clicks.count = 0;
      clicks.firstAt = 0;
      setQuickMemoOpen(true);
    }
  };
  // OneDrive 실제 드라이브 잔여 용량(참고 표시) — NAS 저장 상한(100GB)과 별개
  const [oneDriveQuota, setOneDriveQuota] = useState<OneDriveQuota | null>(null);
  // 오프라인 여부와 실시간 구독 오류 (배너 표시용)
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator === 'undefined' ? true : navigator.onLine
  );
  const [syncError, setSyncError] = useState<string | null>(null);

  // Incoming URL share link (?ws=...&share=...)
  const [incomingShare, setIncomingShare] = useState<ShareLink | null>(null);

  // 상세보기 패널에서 「폴더 이동」을 눌렀을 때 여는 이동 창의 대상
  const [drawerMoveTargets, setDrawerMoveTargets] = useState<NasNode[] | null>(null);

  // ── 안드로이드(브라우저) 뒤로가기 연동 ───────────────────────────────
  // 폴더 진입 · 메뉴 이동 · 상세보기를 window.history에 쌓아 두고,
  // 폰의 뒤로가기에서 사이트를 벗어나지 않고 앱의 이전 화면으로 돌아오게 합니다.
  // (popstate로 되돌린 뒤에는 history.state가 이미 그 화면이므로 다시 push하지 않습니다.)

  // 1. Auth readiness gate
  useEffect(() => {
    void completeRedirectSignIn();
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        try {
          await ensureUserProfile(nextUser);
        } catch (err) {
          console.error('Failed ensuring user profile:', err);
        }
      } else {
        setMemberships([]);
        setMembershipsLoaded(false);
        setActiveWorkspaceId(null);
        setWorkspace(null);
        setNodes([]);
        setMembers([]);
        setGithubConfig(null);
      }
    });
    return unsub;
  }, []);

  // 온라인/오프라인 상태 추적 (오프라인 배너)
  useEffect(() => {
    const goOnline = () => setIsOnline(true);
    const goOffline = () => setIsOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  // OneDrive Worker 요청에 현재 워크스페이스를 알려 권한 확인에 쓰게 합니다.
  useEffect(() => {
    setOneDriveWorkspaceId(activeWorkspaceId ?? '');
  }, [activeWorkspaceId]);

  // 2. Subscribe to user's private workspace memberships
  const uid = user?.uid;
  useEffect(() => {
    if (!authReady || !uid) return;
    const path = `users/${uid}/memberships`;
    const q = query(collection(db, 'users', uid, 'memberships'), limit(30));
    const unsub = onSnapshot(
      q,
      async (snap) => {
        const list = snap.docs
          .map((d) => d.data() as UserMembershipRef)
          .sort((a, b) => (b.joinedAt?.toMillis?.() ?? 0) - (a.joinedAt?.toMillis?.() ?? 0));
        setMemberships(list);
        setMembershipsLoaded(true);

        if (list.length > 0) {
          setActiveWorkspaceId((prev) => {
            if (prev && list.some((m) => m.workspaceId === prev)) return prev;
            return list[0].workspaceId;
          });
        } else {
          setActiveWorkspaceId(null);
        }
      },
      (err) => {
        console.warn('Memberships subscription error:', path, err);
        setSyncError(firestoreErrorMessage(err));
      }
    );
    return unsub;
  }, [authReady, uid]);

  // Check URL share params once signed in
  useEffect(() => {
    if (!authReady || !uid) return;
    const params = new URLSearchParams(window.location.search);
    const ws = params.get('ws');
    const shareId = params.get('share');
    if (!ws || !shareId) return;

    fetchSharedLinkDetail(ws, shareId)
      .then((detail) => {
        if (detail) setIncomingShare(detail);
      })
      .catch(() => {});
  }, [authReady, uid]);

  // 3. Subscribe to active workspace data (Workspace doc, Members, GitHub Config, Nodes, Shares, Activities)
  useEffect(() => {
    if (!authReady || !uid || !activeWorkspaceId) {
      setWorkspace(null);
      setMembers([]);
      setGithubConfig(null);
      setNodes([]);
      setShares([]);
      setActivities([]);
      return;
    }

    setNodesLoading(true);
    setCurrentFolderId('root');
    setSelectedNodeId(null);

    const wsRef = doc(db, 'workspaces', activeWorkspaceId);
    const unsubWs = onSnapshot(
      wsRef,
      (snap) => {
        setWorkspace(snap.exists() ? (snap.data() as Workspace) : null);
      },
      (err) => {
        console.warn('Workspace subscription error:', err);
        setSyncError(firestoreErrorMessage(err));
      }
    );

    const membersPath = `workspaces/${activeWorkspaceId}/members`;
    const unsubMembers = onSnapshot(
      query(
        collection(db, 'workspaces', activeWorkspaceId, 'members'),
        where('workspaceId', '==', activeWorkspaceId)
      ),
      (snap) => {
        setMembers(snap.docs.map((d) => d.data() as WorkspaceMember));
      },
      (err) => {
        console.warn('Members subscription error:', membersPath, err);
        setSyncError(firestoreErrorMessage(err));
      }
    );

    const ghPath = `workspaces/${activeWorkspaceId}/storageConfig/github`;
    const unsubGh = onSnapshot(
      doc(db, 'workspaces', activeWorkspaceId, 'storageConfig', 'github'),
      (snap) => {
        setGithubConfig(snap.exists() ? (snap.data() as GitHubStorageConfig) : null);
      },
      (err) => {
        console.warn('Storage config subscription error:', ghPath, err);
        setSyncError(firestoreErrorMessage(err));
      }
    );

    const nodesPath = `workspaces/${activeWorkspaceId}/nodes`;
    const unsubNodes = onSnapshot(
      query(
        collection(db, 'workspaces', activeWorkspaceId, 'nodes'),
        where('workspaceId', '==', activeWorkspaceId)
      ),
      (snap) => {
        setNodes(snap.docs.map((d) => d.data() as NasNode));
        setNodesLoading(false);
        setSyncError(null);
      },
      (err) => {
        console.warn('Nodes subscription error:', nodesPath, err);
        setNodesLoading(false);
        setSyncError(firestoreErrorMessage(err));
      }
    );

    const sharesPath = `workspaces/${activeWorkspaceId}/shares`;
    const unsubShares = onSnapshot(
      query(
        collection(db, 'workspaces', activeWorkspaceId, 'shares'),
        where('workspaceId', '==', activeWorkspaceId)
      ),
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as ShareLink)
          .sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
        setShares(list);
      },
      (err) => {
        console.warn('Shares subscription error:', sharesPath, err);
        setSyncError(firestoreErrorMessage(err));
      }
    );

    // 활동 로그는 workspaces/{id}/activities 하위 컬렉션이라 이미 워크스페이스로 범위가 한정됩니다.
    // 규칙(list)도 컬렉션 단위로 멤버에게 허용하므로 where('workspaceId') 없이 createdAt 내림차순
    // 단일 필드 인덱스만으로 최신 200건을 가져옵니다(복합 인덱스 불필요).
    const actPath = `workspaces/${activeWorkspaceId}/activities`;
    const unsubAct = onSnapshot(
      query(
        collection(db, 'workspaces', activeWorkspaceId, 'activities'),
        orderBy('createdAt', 'desc'),
        limit(200)
      ),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<ActivityLog, 'id'>) }))
          .sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
        setActivities(list);
      },
      (err) => {
        console.warn('Activities subscription error:', actPath, err);
        setSyncError(firestoreErrorMessage(err));
      }
    );

    return () => {
      unsubWs();
      unsubMembers();
      unsubGh();
      unsubNodes();
      unsubShares();
      unsubAct();
    };
  }, [authReady, uid, activeWorkspaceId]);

  const currentRole: WorkspaceRole | null = useMemo(() => {
    if (!uid) return null;
    const found = members.find((m) => m.uid === uid);
    return found?.role ?? null;
  }, [members, uid]);

  // '저장소 연동'은 관리자(owner/admin) 전용 메뉴입니다. 권한이 확인된 비관리자가
  // 이전 화면 상태 등으로 남아 있으면 전체 파일 화면으로 돌려보냅니다.
  useEffect(() => {
    if (activeNav === 'storage' && currentRole !== null && !canAdminWorkspace(currentRole)) {
      setActiveNav('drive');
    }
  }, [activeNav, currentRole]);

  // 상세 패널(파일/폴더 상세) 닫기: Esc 키
  // 캡처 단계에서 먼저 처리해, 목록의 키보드 포커스만 지우고 끝나는 일(두 번 눌러야 닫힘)을 막습니다.
  // 전체화면 미리보기·모달·우클릭 메뉴·입력칸이 열려 있으면 그쪽이 먼저 Esc를 처리합니다.
  useEffect(() => {
    if (!selectedNodeId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return;
      if (document.querySelector('[data-fullscreen-viewer], [role="dialog"], [role="menu"]')) return;
      if (nicknameEditOpen || quickMemoOpen || drawerMoveTargets || multiDownloadChoice || downloadJob) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        typeof target.closest === 'function' &&
        target.closest('input, textarea, select, [contenteditable="true"]')
      ) {
        return;
      }
      e.preventDefault();
      setSelectedNodeId(null);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [selectedNodeId, nicknameEditOpen, quickMemoOpen, drawerMoveTargets, multiDownloadChoice, downloadJob]);

  // 상세 패널 바깥(목록 배경 등)을 누르면 상세 패널을 닫습니다.
  // 파일·폴더 행/카드(data-node-id)나 버튼·입력·메뉴 같은 조작 요소는 그대로 동작시킵니다.
  const handleWorkspaceBackgroundClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (!selectedNodeId) return;
    const target = e.target as HTMLElement | null;
    if (!target) return;
    if (
      target.closest(
        '[data-file-inspector], [data-node-id], button, a, input, textarea, select, label, [role="dialog"], [role="menu"], [data-context-menu]'
      )
    ) {
      return;
    }
    setSelectedNodeId(null);
  };

  // 현재 워크스페이스에서 내가 정한 호칭 (회원 문서의 department 필드)
  const myMember = useMemo(
    () => (uid ? members.find((m) => m.uid === uid) ?? null : null),
    [members, uid]
  );
  const myNickname = (myMember?.department ?? '').trim();
  // uid -> 호칭 맵: 파일 목록 등에서 구글 이름 대신 호칭을 표시할 때 씁니다.
  const nicknameByUid = useMemo<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    for (const member of members) {
      if (!isNicknameMissing(member.department)) {
        map[member.uid] = member.department.trim();
      }
    }
    return map;
  }, [members]);
  // 기존에 호칭이 비었거나 예전 기본값('구성원')으로 저장된 팀원만 호칭 설정을 강제합니다.
  // 호칭을 이미 정한 팀원(그리고 모든 워크스페이스 소유자 포함)은 방해받지 않습니다.
  const mustSetNickname = Boolean(workspace && myMember) && isNicknameMissing(myNickname);

  // 워크스페이스를 바꾸면 열려 있던 호칭 수정 모달을 닫습니다.
  useEffect(() => {
    setNicknameEditOpen(false);
  }, [activeWorkspaceId]);

  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedNodeId) ?? null,
    [nodes, selectedNodeId]
  );

  // 현재 화면을 나타내는 히스토리 상태
  const viewSnapshot: NasHistoryState | null = workspace
    ? {
        nas: true,
        workspaceId: workspace.id,
        nav: activeNav,
        folderId: currentFolderId,
        nodeId: selectedNodeId,
      }
    : null;

  // 화면이 바뀌면 히스토리에 쌓습니다. (첫 화면은 replaceState로 기준점을 만듭니다)
  useEffect(() => {
    if (!viewSnapshot) return;
    const current = window.history.state as NasHistoryState | null;
    const sameView =
      current?.nas === true &&
      current.workspaceId === viewSnapshot.workspaceId &&
      current.nav === viewSnapshot.nav &&
      current.folderId === viewSnapshot.folderId &&
      current.nodeId === viewSnapshot.nodeId;
    if (sameView) return;

    // 상세보기를 닫는 것뿐이면 새 기록을 쌓지 않고 현재 기록만 갱신합니다.
    const isClosingInspector =
      current?.nas === true &&
      current.workspaceId === viewSnapshot.workspaceId &&
      current.nav === viewSnapshot.nav &&
      current.folderId === viewSnapshot.folderId &&
      Boolean(current.nodeId) &&
      viewSnapshot.nodeId === null;

    // 첫 진입 · 워크스페이스 교체 · 공유 링크 정리에서는 기준 상태를 replace로 맞춥니다.
    if (!current?.nas || current.workspaceId !== viewSnapshot.workspaceId || isClosingInspector) {
      window.history.replaceState(viewSnapshot, '');
      return;
    }
    window.history.pushState(viewSnapshot, '');
  }, [viewSnapshot]);

  // 폰의 뒤로가기: 앱 안에서 만들어진 기록이면 화면을 되돌리고, 아니면 사이트를 벗어납니다.
  useEffect(() => {
    const handlePopState = (event: PopStateEvent) => {
      const state = event.state as NasHistoryState | null;
      if (!state || state.nas !== true) return;
      setActiveNav(state.nav);
      setCurrentFolderId(state.folderId);
      setSelectedNodeId(state.nodeId);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const counts = useMemo(() => {
    let allFiles = 0;
    let starred = 0;
    let trash = 0;
    for (const n of nodes) {
      if (n.isTrashed) {
        trash++;
      } else {
        if (n.type === 'file') allFiles++;
        if (n.isStarred) starred++;
      }
    }
    return {
      allFiles,
      starred,
      trash,
      shares: shares.filter((s) => s.active).length,
      members: members.length,
    };
  }, [nodes, shares, members]);

  const storageEngine = useMemo<StorageEngine>(
    () =>
      isOneDriveStorageConfig(githubConfig)
        ? 'onedrive'
        : isR2StorageConfig(githubConfig)
          ? 'r2'
          : githubConfig
            ? 'github'
            : 'firebase_inline',
    [githubConfig]
  );

  // OneDrive 모드일 때 실제 드라이브 용량(전체/사용/남음)을 Worker에서 가져옵니다(참고 표시용).
  useEffect(() => {
    if (storageEngine !== 'onedrive' || !githubConfig) {
      setOneDriveQuota(null);
      return;
    }
    let cancelled = false;
    const view = readOneDriveConfig(githubConfig);
    fetchOneDriveStatus(view.workerUrl)
      .then((status) => {
        if (!cancelled && status.connected && status.quota) setOneDriveQuota(status.quota);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [storageEngine, githubConfig]);

  // 저장소 사용량 상태 (상단·사이드바·설정 화면 공통)
  //   · R2      : 워크스페이스 R2 파일 합계 / 9GB 안전 상한
  //   · OneDrive: 워크스페이스 OneDrive 파일 합계 / 100GB 저장 상한 (실제 드라이브 잔여는 참고 표시)
  const storageUsage = useMemo(() => {
    if (storageEngine === 'onedrive') {
      const state = oneDriveQuotaState(oneDriveUsageBytesIncludingTrash(nodes), 0);
      return { ...state, oneDriveDriveQuota: oneDriveQuota };
    }
    const usedBytes = r2UsageBytes(nodes);
    return r2QuotaState(usedBytes, 0);
  }, [nodes, storageEngine, oneDriveQuota]);

  // 폴더 크기(하위 전체 합계) — 목록·격자와 상세 패널이 같은 값을 씁니다.
  const folderStats = useMemo(
    () => buildFolderStats(nodes, activeNav === 'trash'),
    [nodes, activeNav]
  );

  // 휴지통 30일 자동 삭제: 워크스페이스를 열 때 / 휴지통에 들어갈 때 한 번 검사합니다.
  const nodesRef = useRef<NasNode[]>([]);
  nodesRef.current = nodes;
  const purgeCheckedRef = useRef<{ workspaceId: string; at: number } | null>(null);

  useEffect(() => {
    // 자동 영구 삭제는 관리자/소유자 기기에서만 실행합니다.
    if (!authReady || !uid || !user || !workspace || nodesLoading) return;
    if (!canAdminWorkspace(currentRole)) return;
    const last = purgeCheckedRef.current;
    const now = Date.now();
    if (last && last.workspaceId === workspace.id && now - last.at < 30_000) return;
    purgeCheckedRef.current = { workspaceId: workspace.id, at: now };

    const snapshot = nodesRef.current;
    const expired = snapshot.filter((node) => node.isTrashed && isTrashExpired(node, now));
    if (expired.length === 0) return;

    void (async () => {
      try {
        const result = await purgeExpiredTrash(workspace.id, snapshot, githubConfig, user, now);
        if (result.deleted > 0) {
          showToast(`휴지통에서 30일이 지난 항목 ${result.deleted}개를 자동 삭제했습니다.`);
        } else if (result.failed > 0) {
          showToast(
            `휴지통 자동 삭제 ${result.failed}건이 실패했습니다.` +
              (result.failureSummary ? ` (${result.failureSummary})` : ''),
            'error'
          );
        }
      } catch (err) {
        console.warn('Trash auto purge failed:', err);
      }
    })();
  }, [authReady, uid, user, workspace, nodesLoading, activeNav, githubConfig, currentRole]);

  // Handlers
  // 제목 클릭: 최상위(전체 파일 루트)로 이동
  const handleGoHome = () => {
    setActiveNav('drive');
    setCurrentFolderId('root');
    setSelectedNodeId(null);
    setMobileMenuOpen(false);
  };

  const handleSelectWorkspace = (wsId: string) => {
    setActiveWorkspaceId(wsId);
    setActiveNav('drive');
    if (uid) void updateDefaultWorkspace(uid, wsId);
  };

  const handleUploadFiles = async (fileList: FileList | File[], options?: UploadOptions) => {
    if (!user || !activeWorkspaceId) return;
    const files = Array.from(fileList);
    if (files.length === 0) return;
    const preserveOriginal = Boolean(options?.preserveOriginal);

    const targetFolder =
      options?.targetFolderId || (activeNav === 'drive' ? currentFolderId : 'root');
    const engine: StorageEngine = isOneDriveStorageConfig(githubConfig)
      ? 'onedrive'
      : isR2StorageConfig(githubConfig)
        ? 'r2'
        : githubConfig
          ? 'github'
          : 'firebase_inline';

    const newTasks: UploadTask[] = files.map((file) => ({
      id: generateSafeId('up'),
      fileName: file.name,
      size: file.size,
      status: 'pending',
      progress: 0,
      provider: engine,
    }));

    // 이미 진행 중인 업로드가 있으면 그 항목은 유지하고, 끝난 이전 목록은 정리합니다.
    setUploadTasks((prev) => {
      const stillActive = prev.filter(
        (task) => task.status === 'pending' || task.status === 'compressing' || task.status === 'uploading'
      );
      return [...stillActive, ...newTasks].slice(0, 1000);
    });

    const updateTask = (taskId: string, patch: Partial<UploadTask>) =>
      setUploadTasks((prev) =>
        prev.map((task) => (task.id === taskId ? { ...task, ...patch } : task))
      );

    // 1) 원본 화질 옵션이 꺼져 있으면 사진을 먼저 자동 압축합니다.
    //    9GB/100GB 상한 검사와 업로드는 압축된 실제 크기를 기준으로 합니다.
    const preparedFiles: File[] = [];
    for (let i = 0; i < files.length; i++) {
      const originalFile = files[i];
      const taskId = newTasks[i].id;
      let readyFile = originalFile;

      if (!preserveOriginal && isCompressibleImage(originalFile)) {
        updateTask(taskId, { status: 'compressing', progress: 3 });
        try {
          const result = await compressImageForUpload(originalFile);
          readyFile = result.file;
          if (result.compressed) {
            updateTask(taskId, {
              fileName: result.file.name,
              originalName: originalFile.name,
              originalSize: result.originalSize,
              size: result.file.size,
              compressed: true,
              originalDimensions: `${result.originalWidth}×${result.originalHeight}`,
              finalDimensions: `${result.width}×${result.height}`,
              progress: 0,
            });
          }
        } catch (compressErr) {
          console.warn('Image compression skipped:', originalFile.name, compressErr);
        }
        updateTask(taskId, { status: 'pending', progress: 0 });
      }
      preparedFiles.push(readyFile);
    }

    // 2) 저장 상한 검사 (압축된 실제 크기 기준으로 초과분을 막습니다)
    if (engine === 'r2' || engine === 'onedrive') {
      const incomingBytes = preparedFiles.reduce((sum, file) => sum + file.size, 0);
      try {
        if (engine === 'r2') assertR2Quota(nodes, incomingBytes);
        else {
          // 휴지통 파일도 본문이 남아 있으므로 용량에 포함해 검사합니다.
          const usedBytes = oneDriveUsageBytesIncludingTrash(nodes);
          const state = oneDriveQuotaState(usedBytes, incomingBytes);
          if (state.exceeded) {
            const usedGb = (usedBytes / (1024 * 1024 * 1024)).toFixed(2);
            const incomingMb = (incomingBytes / (1024 * 1024)).toFixed(1);
            throw new Error(
              `저장 용량이 부족합니다. 총 용량 100GB, 현재 ${usedGb}GB 사용 중입니다. 휴지통을 비우면 용량이 확보됩니다.`
            );
          }
        }
      } catch (quotaErr) {
        const msg = quotaErr instanceof Error ? quotaErr.message : '저장 용량 부족';
        showToast(msg, 'error');
        setUploadTasks((prev) =>
          prev.map((task) =>
            newTasks.some((created) => created.id === task.id) && task.status !== 'done'
              ? { ...task, status: 'error', progress: 100, errorMessage: msg }
              : task
          )
        );
        return;
      }
    }

    // 3) 순차 업로드 + 진행률 갱신 (전용 업로드 화면이 uploadTasks를 실시간으로 그립니다)
    let uploadedCount = 0;
    let failedCount = 0;
    let firstUploadedName = '';
    for (let i = 0; i < preparedFiles.length; i++) {
      const file = preparedFiles[i];
      const taskId = newTasks[i].id;
      updateTask(taskId, { status: 'uploading', progress: 2 });
      try {
        await uploadNasFile(activeWorkspaceId, targetFolder, file, user, githubConfig, (percent, statusText) => {
          updateTask(taskId, {
            progress: Math.max(2, Math.min(99, Math.round(percent))),
            statusText,
          });
        });
        updateTask(taskId, { status: 'done', progress: 100, statusText: undefined });
        uploadedCount += 1;
        if (!firstUploadedName) firstUploadedName = file.name;
      } catch (err) {
        const msg = err instanceof Error ? err.message : '업로드 실패';
        updateTask(taskId, { status: 'error', progress: 100, errorMessage: msg, statusText: undefined });
        failedCount += 1;
      }
    }

    // 4) 다른 멤버 기기로 업로드 푸시 알림 — 종류(작업 사진/일반 파일/폴더)를 함께 보내고,
    //    받는 쪽 기기 설정에서 그 종류를 켜 둔 사람에게만 갑니다. (실패해도 업로드 결과에는 영향 없음)
    if (uploadedCount > 0) {
      notifyUploadPush({
        workspaceId: activeWorkspaceId,
        user,
        uploaderName: myNickname || user.displayName || '팀원',
        uploadedCount,
        firstFileName: firstUploadedName,
        kind: options?.notifyKind ?? 'file',
        storageConfig: githubConfig,
      });
    }

    // 5) 작업 사진 올리기: 최종 저장 경로를 토스트로 알리고, 올린 폴더로 이동해 바로 보여 줍니다.
    if (options?.workPhotoPathLabel) {
      const pathLabel = options.workPhotoPathLabel;
      if (failedCount === 0) {
        showToast(`'${pathLabel}'에 사진 ${uploadedCount}장을 올렸습니다.`);
      } else if (uploadedCount > 0) {
        showToast(`'${pathLabel}'에 ${uploadedCount}장 올림 · ${failedCount}장 실패`, 'error');
      } else {
        showToast(`'${pathLabel}'에 사진을 올리지 못했습니다. (${failedCount}장 실패)`, 'error');
      }
      if (activeNav === 'drive' && options.openTargetFolder !== false) {
        setCurrentFolderId(targetFolder);
        setSelectedNodeId(null);
      }
    }
  };

  /** 휴지통 비우기: 모든 항목을 즉시 영구 삭제합니다. */
  const handleEmptyTrash = async () => {
    if (!user || !workspace) return;
    const result = await emptyTrash(workspace.id, nodes, githubConfig, user);
    if (selectedNodeId) setSelectedNodeId(null);
    if (result.deleted > 0) {
      showToast(`휴지통을 비웠습니다 (${result.deleted}개 항목 영구 삭제).`);
    }
    if (result.failed > 0) {
      showToast(
        `휴지통 항목 ${result.failed}개를 지우지 못했습니다.` +
          (result.failureSummary ? ` (${result.failureSummary})` : '') +
          ' 잠시 후 다시 시도해 주세요.',
        'error'
      );
    }
  };

  /** 진행 중인 다운로드(단일 파일 · 여러 파일 · ZIP)를 취소합니다. */
  const handleCancelDownload = () => {
    downloadAbortRef.current?.abort();
  };

  /** 폴더 통째로 / 선택 항목을 ZIP 하나로 묶어 내려받습니다. */
  const runZipDownload = async (roots: NasNode[], zipFileName: string) => {
    if (!activeWorkspaceId || roots.length === 0) return;
    const safeName = zipFileName.endsWith('.zip') ? zipFileName : `${zipFileName}.zip`;
    // 이전 다운로드가 남아 있으면 먼저 취소하고 새 요청을 시작합니다.
    downloadAbortRef.current?.abort();
    const controller = new AbortController();
    downloadAbortRef.current = controller;
    setDownloadJob({
      title: safeName,
      phase: 'preparing',
      totalFiles: 0,
      fetchedFiles: 0,
      currentName: '',
      percent: 0,
      failures: [],
      mode: 'zip',
    });

    let lastPaint = 0;
    try {
      const result = await downloadNodesAsZip({
        workspaceId: activeWorkspaceId,
        githubConfig,
        roots,
        allNodes: nodes,
        zipFileName: safeName,
        signal: controller.signal,
        onProgress: (state) => {
          const now = Date.now();
          if (state.phase !== 'done' && now - lastPaint < 120) return;
          lastPaint = now;
          setDownloadJob((prev) => (prev ? { ...prev, ...state } : prev));
        },
      });
      setDownloadJob((prev) =>
        prev
          ? {
              ...prev,
              phase: 'done',
              percent: 100,
              currentName: '',
              failures: result.failures,
              fileCount: result.fileCount,
              zipBytes: result.zipBytes,
            }
          : prev
      );
      if (result.failures.length > 0) {
        showToast(`ZIP에 담지 못한 파일이 ${result.failures.length}개 있습니다.`, 'error');
      }
    } catch (err) {
      if (controller.signal.aborted || isAbortError(err)) {
        setDownloadJob(null);
        showToast('다운로드를 취소했습니다.');
        return;
      }
      const message = err instanceof Error ? err.message : 'ZIP 다운로드 실패';
      setDownloadJob((prev) => (prev ? { ...prev, error: message } : prev));
      showToast(message, 'error');
    } finally {
      if (downloadAbortRef.current === controller) downloadAbortRef.current = null;
    }
  };

  /** 여러 파일을 압축 없이 파일별로 순서대로 바로 저장합니다. (「하나씩 바로 받기」) */
  const runMultiFileDownload = async (targets: NasNode[]) => {
    if (!activeWorkspaceId || targets.length === 0) return;
    const files = targets.filter((node) => node.type === 'file');
    if (files.length === 0) return;
    const totalFiles = files.length;

    downloadAbortRef.current?.abort();
    const controller = new AbortController();
    downloadAbortRef.current = controller;
    const { signal } = controller;

    setDownloadJob({
      title: `선택한 파일 ${totalFiles}개 · 하나씩 바로 받기`,
      phase: 'preparing',
      totalFiles,
      fetchedFiles: 0,
      currentName: files[0]?.name ?? '',
      percent: 0,
      failures: [],
      mode: 'multi',
      fileCount: 0,
      loadedBytes: 0,
      totalBytes: Math.max(0, Number(files[0]?.size) || 0),
    });

    const failures: string[] = [];
    let savedCount = 0;
    let lastPaint = 0;

    const triggerSave = (blob: Blob, name: string) => {
      const objectUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 15000);
    };

    try {
      for (let i = 0; i < files.length; i += 1) {
        if (signal.aborted) throw createAbortError();
        const node = files[i];
        setDownloadJob((prev) =>
          prev
            ? {
                ...prev,
                phase: 'fetching',
                fetchedFiles: i,
                currentName: node.name,
                loadedBytes: 0,
                totalBytes: Math.max(0, Number(node.size) || 0),
                percent: Math.round((i / totalFiles) * 100),
                failures: [...failures],
              }
            : prev
        );
        lastPaint = 0;

        try {
          if (node.storageProvider === 'external_link') {
            throw new Error('외부 링크 항목은 하나씩 바로 받기를 지원하지 않습니다. ZIP으로 묶어 받으면 .url 파일로 저장됩니다.');
          }
          const { blob, objectUrl } = await fetchFileContent(activeWorkspaceId, node, githubConfig, {
            signal,
            onProgress: (loaded, total) => {
              const now = Date.now();
              if (now - lastPaint < 100) return;
              lastPaint = now;
              setDownloadJob((prev) => {
                if (!prev) return prev;
                const currentTotal = total > 0 ? total : Math.max(0, Number(node.size) || 0);
                return {
                  ...prev,
                  phase: 'fetching',
                  loadedBytes: loaded,
                  totalBytes: currentTotal,
                  percent: Math.min(
                    99,
                    Math.round(((i + (currentTotal > 0 ? Math.min(1, loaded / currentTotal) : 0)) / totalFiles) * 100)
                  ),
                };
              });
            },
          });
          if (signal.aborted) {
            URL.revokeObjectURL(objectUrl);
            throw createAbortError();
          }

          // 받은 Blob을 브라우저 다운로드로 즉시 저장합니다. (fetchFileContent의 objectUrl은 미리보기용이므로 따로 정리)
          URL.revokeObjectURL(objectUrl);
          triggerSave(blob, node.name);
          savedCount += 1;
        } catch (err) {
          if (signal.aborted || isAbortError(err)) throw createAbortError();
          const message = err instanceof Error ? err.message : String(err);
          failures.push(`${node.name} — ${message}`);
        }

        if (signal.aborted) throw createAbortError();
        setDownloadJob((prev) =>
          prev
            ? {
                ...prev,
                fetchedFiles: i + 1,
                fileCount: savedCount,
                percent: Math.min(99, Math.round(((i + 1) / totalFiles) * 100)),
                failures: [...failures],
              }
            : prev
        );

        // 브라우저가 연속 저장을 누락하지 않도록 파일 사이에 짧은 간격을 둡니다.
        if (i < files.length - 1) {
          await waitWithSignal(250, signal);
        }
      }

      if (signal.aborted) throw createAbortError();
      setDownloadJob((prev) =>
        prev
          ? {
              ...prev,
              phase: 'done',
              percent: 100,
              fetchedFiles: totalFiles,
              currentName: '',
              fileCount: savedCount,
              failures: [...failures],
            }
          : prev
      );
      if (failures.length > 0) {
        showToast(`저장하지 못한 파일이 ${failures.length}개 있습니다.`, 'error');
      }
    } catch (err) {
      if (signal.aborted || isAbortError(err)) {
        setDownloadJob(null);
        showToast('다운로드를 취소했습니다.');
        return;
      }
      const message = err instanceof Error ? err.message : '다운로드 실패';
      setDownloadJob((prev) => (prev ? { ...prev, error: message } : prev));
      showToast(message, 'error');
    } finally {
      if (downloadAbortRef.current === controller) downloadAbortRef.current = null;
    }
  };

  /** 여러 개 선택 후 다운로드: 파일 1개면 바로, 파일 2개 이상은 받는 방식을 물어보고, 폴더가 섞이면 바로 ZIP으로 묶습니다. */
  const handleDownloadSelection = (targets: NasNode[]) => {
    if (targets.length === 0) return;
    if (targets.length === 1 && targets[0].type === 'file') {
      void handleDownloadNode(targets[0]);
      return;
    }
    if (targets.length === 1) {
      void runZipDownload(targets, `${safeZipSegment(targets[0].name)}.zip`);
      return;
    }
    // 파일만 2개 이상이면 「하나씩 바로 받기 / ZIP으로 묶어 받기」를 고르게 합니다.
    if (targets.every((node) => node.type === 'file')) {
      setMultiDownloadChoice(targets);
      return;
    }
    // 폴더가 1개라도 섞여 있으면 폴더째 개별 저장이 안 되므로 바로 ZIP으로 묶습니다.
    void runZipDownload(targets, `경남회관-NAS-선택파일-${todayStamp()}.zip`);
  };

  /** 선택 항목을 한 번에 휴지통으로 보내거나 복원합니다. (상위 폴더를 고르면 하위 항목은 함께 처리) */
  const handleBulkTrashOrRestore = async (targets: NasNode[], toTrash: boolean) => {
    if (!user || !workspace || targets.length === 0) return { ok: 0, failed: 0 };
    const tops = pickOutermost(
      targets.filter((node) => (toTrash ? !node.isTrashed : node.isTrashed)),
      nodes
    );
    let ok = 0;
    let failed = 0;
    // 실제로 휴지통으로 옮긴 항목만 모읍니다 — 토스트의 「취소하기」로 이 항목들만 복원합니다.
    const trashedNodes: NasNode[] = [];
    for (const node of tops) {
      try {
        await trashOrRestoreNode(workspace.id, node, toTrash, user);
        ok += 1;
        if (toTrash) trashedNodes.push(node);
        if (selectedNodeId === node.id) setSelectedNodeId(null);
      } catch (err) {
        failed += 1;
        console.warn('Bulk trash/restore failed:', node.id, node.name, err);
      }
    }
    if (ok > 0) {
      const failedSuffix = failed > 0 ? ` ${failed}개 항목은 처리하지 못했습니다.` : '';
      if (toTrash) {
        const workspaceId = workspace.id;
        showToast(`${ok}개 항목을 휴지통으로 이동했습니다.${failedSuffix}`, failed > 0 ? 'error' : 'default', {
          action: {
            label: '취소하기',
            onClick: async () => {
              const outcome = await restoreTrashedNodes(
                workspaceId,
                trashedNodes,
                user,
                trashOrRestoreNode,
                (node) => {
                  if (selectedNodeId === node.id) setSelectedNodeId(null);
                }
              );
              const result = undoResultToast(outcome);
              showToast(result.message, result.tone);
            },
          },
        });
      } else {
        showToast(`${ok}개 항목을 복원했습니다.${failedSuffix}`, failed > 0 ? 'error' : 'default');
      }
    } else if (failed > 0) {
      showToast(`${failed}개 항목을 처리하지 못했습니다.`, 'error');
    }
    return { ok, failed };
  };

  /** 선택 항목을 한 번에 영구 삭제합니다. (권한이 없는 항목은 건너뜁니다) */
  const handleBulkPermanentDelete = async (targets: NasNode[]) => {
    if (!user || !workspace || targets.length === 0) {
      return { ok: 0, failed: 0, skipped: 0 };
    }
    const isAdmin = canAdminWorkspace(currentRole);
    const canEdit = canEditWorkspace(currentRole);
    const allowed = targets.filter(
      (node) => isAdmin || (canEdit && node.createdBy === user.uid)
    );
    const skipped = targets.length - allowed.length;
    const tops = pickOutermost(allowed, nodes);
    let ok = 0;
    let failed = 0;
    let firstFailureReason = '';
    for (const node of tops) {
      try {
        await permanentlyDeleteNode(workspace.id, node, githubConfig, user, { allNodes: nodes });
        ok += 1;
        if (selectedNodeId === node.id) setSelectedNodeId(null);
      } catch (err) {
        failed += 1;
        if (!firstFailureReason) {
          firstFailureReason = `'${node.name}': ${err instanceof Error ? err.message : String(err)}`.slice(0, 180);
        }
        console.warn('Bulk permanent delete failed:', node.id, node.name, err);
      }
    }
    if (ok > 0) showToast(`${ok}개 항목을 영구 삭제했습니다.`);
    if (failed > 0) {
      showToast(
        `${failed}개 항목을 지우지 못했습니다.` +
          (firstFailureReason ? ` (${firstFailureReason})` : ''),
        'error'
      );
    }
    if (skipped > 0 && failed === 0) {
      showToast(`${skipped}개 항목은 권한이 없어 건너뛰었습니다.`, 'error');
    }
    return { ok, failed, skipped };
  };

  /** 선택한 파일·폴더를 다른 폴더(또는 최상위)로 옮깁니다. */
  const handleMoveNodes = async (targets: NasNode[], targetParentId: string) => {
    if (!user || !workspace || targets.length === 0) return;
    const result = await moveNasNodes(
      workspace.id,
      targets.map((node) => node.id),
      targetParentId,
      user,
      nodes
    );
    const targetName =
      targetParentId === 'root'
        ? '전체 파일'
        : nodes.find((node) => node.id === targetParentId)?.name ?? '폴더';

    if (result.moved > 0) {
      showToast(`${result.moved}개 항목을 '${targetName}'(으)로 이동했습니다.`);
    } else if (result.skipped > 0) {
      showToast('이미 그 폴더에 있거나 옮길 수 없는 항목입니다.', 'error');
    }
    if (result.failed > 0) {
      showToast(`${result.failed}개 항목을 이동하지 못했습니다.`, 'error');
    }
    if (result.moved > 0 && selectedNodeId && targets.some((node) => node.id === selectedNodeId)) {
      setSelectedNodeId(null);
    }
  };

  const handleDownloadNode = async (node: NasNode) => {
    if (!activeWorkspaceId) return;
    if (node.type === 'folder') {
      // 폴더는 통째로 ZIP으로 묶어서 내려받습니다.
      await runZipDownload([node], `${safeZipSegment(node.name)}.zip`);
      return;
    }
    if (node.storageProvider === 'external_link') {
      const a = document.createElement('a');
      a.href = node.externalUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.click();
      return;
    }

    // 단일 파일도 진행 창(DownloadProgressOverlay)을 띄우고 진행률·취소를 지원합니다.
    downloadAbortRef.current?.abort();
    const controller = new AbortController();
    downloadAbortRef.current = controller;
    const { signal } = controller;
    const expectedTotal = Math.max(0, Number(node.size) || 0);
    setDownloadJob({
      title: node.name,
      phase: 'preparing',
      totalFiles: 1,
      fetchedFiles: 0,
      currentName: node.name,
      percent: 0,
      failures: [],
      mode: 'single',
      loadedBytes: 0,
      totalBytes: expectedTotal,
    });

    let lastPaint = 0;
    try {
      const { blob, objectUrl } = await fetchFileContent(activeWorkspaceId, node, githubConfig, {
        signal,
        onProgress: (loaded, total) => {
          const now = Date.now();
          const effectiveTotal = total > 0 ? total : expectedTotal;
          const isFinal = effectiveTotal > 0 && loaded >= effectiveTotal;
          if (!isFinal && now - lastPaint < 100) return;
          lastPaint = now;
          setDownloadJob((prev) =>
            prev
              ? {
                  ...prev,
                  phase: 'fetching',
                  loadedBytes: loaded,
                  totalBytes: effectiveTotal,
                  percent:
                    effectiveTotal > 0
                      ? Math.min(99, Math.round((loaded / effectiveTotal) * 100))
                      : prev.percent,
                }
              : prev
          );
        },
      });
      if (signal.aborted) {
        URL.revokeObjectURL(objectUrl);
        throw createAbortError();
      }

      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = node.name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 15000);

      setDownloadJob((prev) =>
        prev
          ? {
              ...prev,
              phase: 'done',
              percent: 100,
              fetchedFiles: 1,
              currentName: '',
              loadedBytes: blob.size,
              totalBytes: prev.totalBytes && prev.totalBytes > 0 ? prev.totalBytes : blob.size,
            }
          : prev
      );
    } catch (err) {
      if (signal.aborted || isAbortError(err)) {
        setDownloadJob(null);
        showToast('다운로드를 취소했습니다.');
        return;
      }
      const message = err instanceof Error ? err.message : '다운로드 실패';
      setDownloadJob((prev) => (prev ? { ...prev, error: message } : prev));
      showToast(message, 'error');
    } finally {
      if (downloadAbortRef.current === controller) downloadAbortRef.current = null;
    }
  };

  const handleDownloadIncomingShare = async () => {
    if (!incomingShare) return;
    try {
      // 다운로드 직전에 공유 링크 상태(활성·만료)와 원본 휴지통 여부를 다시 확인합니다.
      const freshShare = await fetchSharedLinkDetail(incomingShare.workspaceId, incomingShare.id);
      if (!freshShare || !isShareLinkUsable(freshShare)) {
        showToast('만료되었거나 중지된 공유 링크입니다.', 'error');
        return;
      }
      const nodeSnap = await getDoc(
        doc(db, 'workspaces', incomingShare.workspaceId, 'nodes', incomingShare.nodeId)
      );
      if (!nodeSnap.exists()) {
        showToast('원본 파일을 찾을 수 없습니다.', 'error');
        return;
      }
      const nodeData = nodeSnap.data() as NasNode;
      if (nodeData.isTrashed) {
        showToast('휴지통에 있는 파일은 공유 링크로 받을 수 없습니다.', 'error');
        return;
      }
      let gh: GitHubStorageConfig | null = null;
      if (nodeData.storageProvider === 'github') {
        const ghSnap = await getDoc(
          doc(db, 'workspaces', incomingShare.workspaceId, 'storageConfig', 'github')
        );
        gh = ghSnap.exists() ? (ghSnap.data() as GitHubStorageConfig) : null;
      }
      const { objectUrl } = await fetchFileContent(incomingShare.workspaceId, nodeData, gh);
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = nodeData.name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 10000);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '공유 파일 다운로드 실패', 'error');
    }
  };

  // Boot loading
  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center gap-2.5 text-sm text-slate-600">
        <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
        경남회관 NAS 연결 중...
      </div>
    );
  }

  // Unauthenticated
  if (!user) {
    return <LoginView />;
  }

  // Waiting for memberships list
  if (!membershipsLoaded) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center gap-2.5 text-sm text-slate-600">
        <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
        사내 워크스페이스 불러오는 중...
      </div>
    );
  }

  const mustOnboard = memberships.length === 0;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      <Sidebar
        user={user}
        memberships={memberships}
        activeWorkspace={workspace}
        currentRole={currentRole}
        activeNav={activeNav}
        onSelectNav={(nav) => {
          setActiveNav(nav);
          if (nav !== 'drive') setSelectedNodeId(null);
        }}
        onSelectWorkspace={handleSelectWorkspace}
        onSignOut={() => void signOutUser()}
        counts={counts}
        storageEngine={storageEngine}
        storageUsage={storageUsage}
        myNickname={myNickname}
        onEditNickname={workspace && myMember ? () => setNicknameEditOpen(true) : undefined}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        onTitleClick={handleGoHome}
      />

      <div className="flex-1 flex flex-col min-w-0 h-screen overflow-hidden">
        {/* Mobile Top Header */}
        <header className="lg:hidden h-14 px-4 bg-white border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="메뉴 열기"
            className="p-2 -ml-2 text-slate-600 hover:text-slate-900 rounded-md shrink-0"
          >
            <Menu className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={handleGoHome}
            className="min-w-0 flex-1 flex items-center justify-center gap-1.5 text-sm font-bold text-slate-900 cursor-pointer"
          >
            <img
              src={NAS_LOGO_URL}
              alt=""
              aria-hidden="true"
              className="w-6 h-6 rounded-md shrink-0"
            />
            <span className="min-w-0 truncate">경남회관 NAS</span>
          </button>
          <a
            href={GUNCHIM_URL}
            title="검침앱(GUNCHIM)으로 이동"
            className="shrink-0 flex items-center gap-1 h-8 px-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-extrabold transition-colors"
          >
            <Zap className="w-3.5 h-3.5" />
            검침앱
          </a>
          <InstallAppButton variant="mobile" />
        </header>

        {!isOnline && (
          <div role="alert" className="px-4 py-2 bg-amber-100 border-b border-amber-300 text-xs font-medium text-amber-900 shrink-0">
            오프라인 상태입니다. 저장된 목록은 볼 수 있지만 업로드·다운로드·수정은 연결이 돌아온 뒤에 반영됩니다.
          </div>
        )}
        {isOnline && syncError && (
          <div role="alert" className="px-4 py-2 bg-red-50 border-b border-red-200 text-xs font-medium text-red-800 shrink-0">
            실시간 동기화에 문제가 있습니다: {syncError}
          </div>
        )}

        {/* Main Workspace Split (Content + Inspector Drawer) */}
        <div className="flex-1 flex min-h-0 overflow-hidden" onClick={handleWorkspaceBackgroundClick}>
          {workspace ? (
            <>
              {(activeNav === 'drive' ||
                activeNav === 'recent' ||
                activeNav === 'starred' ||
                activeNav === 'trash') && (
                <FileExplorer
                  mode={activeNav}
                  nodes={nodes}
                  loading={nodesLoading}
                  currentFolderId={currentFolderId}
                  workspaceId={workspace.id}
                  githubConfig={githubConfig}
                  onChangeFolder={(folderId) => {
                    setCurrentFolderId(folderId);
                    setSelectedNodeId(null);
                  }}
                  selectedNodeId={selectedNodeId}
                  onSelectNode={(node) => setSelectedNodeId(node.id)}
                  currentRole={currentRole}
                  currentUserId={user.uid}
                  nicknameByUid={nicknameByUid}
                  onVersionClick={handleVersionClick}
                  githubConnected={workspace.githubConnected}
                  storageEngine={storageEngine}
                  storageUsage={storageUsage}
                  onUploadFiles={handleUploadFiles}
                  onEmptyTrash={handleEmptyTrash}
                  onCreateFolder={async (name, options) => {
                    const parentId =
                      options?.parentId ?? (activeNav === 'drive' ? currentFolderId : 'root');
                    const folderId = await createFolder(workspace.id, parentId, name, user, {
                      getOrCreate: Boolean(options?.getOrCreate),
                    });
                    if (!options?.silent) {
                      showToast(`'${name}' 폴더가 생성되었습니다.`);
                    }
                    return folderId;
                  }}
                  onAddExternalLink={async (name, url, desc) => {
                    await addExternalLinkNode(workspace.id, currentFolderId, name, url, desc, user);
                    showToast(`'${name}' 외부 링크가 등록되었습니다.`);
                  }}
                  onToggleStar={async (node) => {
                    await toggleStarNode(workspace.id, node.id, !node.isStarred, user);
                  }}
                  onTrashOrRestore={async (node, toTrash) => {
                    await trashOrRestoreNode(workspace.id, node, toTrash, user);
                    if (selectedNodeId === node.id) setSelectedNodeId(null);
                    if (!toTrash) {
                      showToast(`'${node.name}'을(를) 복원했습니다.`);
                      return;
                    }
                    const workspaceId = workspace.id;
                    showToast(`'${node.name}'을(를) 휴지통으로 이동했습니다.`, 'default', {
                      action: {
                        label: '취소하기',
                        onClick: async () => {
                          try {
                            await trashOrRestoreNode(workspaceId, node, false, user);
                            if (selectedNodeId === node.id) setSelectedNodeId(null);
                            showToast(`'${node.name}'을(를) 복원했습니다.`);
                          } catch (err) {
                            console.warn('Undo trash failed:', node.id, node.name, err);
                            throw new Error(`'${node.name}'을(를) 복원하지 못했습니다. 잠시 후 다시 시도해 주세요.`);
                          }
                        },
                      },
                    });
                  }}
                  onPermanentDelete={async (node) => {
                    try {
                      await permanentlyDeleteNode(workspace.id, node, githubConfig, user, {
                        allNodes: nodes,
                      });
                      if (selectedNodeId === node.id) setSelectedNodeId(null);
                      showToast(`'${node.name}'을(를) 영구 삭제했습니다.`);
                    } catch (err) {
                      showToast(err instanceof Error ? err.message : '영구 삭제 실패', 'error');
                    }
                  }}
                  onRenameOrMove={async (node, newName, newParentId) => {
                    await updateNasNodeMeta(
                      workspace.id,
                      node.id,
                      { name: newName, parentId: newParentId },
                      user
                    );
                    showToast('항목 정보가 수정되었습니다.');
                  }}
                  onDownloadNode={handleDownloadNode}
                  onDownloadSelection={handleDownloadSelection}
                  onBulkTrashOrRestore={handleBulkTrashOrRestore}
                  onBulkPermanentDelete={handleBulkPermanentDelete}
                  onMoveNodes={handleMoveNodes}
                  onOpenStorageSetup={() => {
                    if (canAdminWorkspace(currentRole)) setActiveNav('storage');
                  }}
                />
              )}

              {activeNav === 'shares' && (
                <ShareLinksView
                  workspaceId={workspace.id}
                  shares={shares}
                  currentRole={currentRole}
                  currentUserId={user.uid}
                  nicknameByUid={nicknameByUid}
                  onToast={showToast}
                />
              )}

              {activeNav === 'team' && (
                <TeamManagementView
                  workspace={workspace}
                  user={user}
                  currentRole={currentRole}
                  members={members}
                  onToast={showToast}
                  onEditMyNickname={myMember ? () => setNicknameEditOpen(true) : undefined}
                />
              )}

              {activeNav === 'storage' && canAdminWorkspace(currentRole) && (
                <StorageSettingsView
                  workspace={workspace}
                  user={user}
                  currentRole={currentRole}
                  githubConfig={githubConfig}
                  nodes={nodes}
                  activities={activities}
                  onToast={showToast}
                />
              )}

              {selectedNode &&
                (activeNav === 'drive' ||
                  activeNav === 'recent' ||
                  activeNav === 'starred' ||
                  activeNav === 'trash') && (
                  <FileInspectorDrawer
                    workspaceId={workspace.id}
                    node={selectedNode}
                    folderStats={folderStats.get(selectedNode.id)}
                    user={user}
                    currentRole={currentRole}
                    nicknameByUid={nicknameByUid}
                    githubConfig={githubConfig}
                    onClose={() => setSelectedNodeId(null)}
                    onToggleStar={(n) => void toggleStarNode(workspace.id, n.id, !n.isStarred, user)}
                    onDownload={handleDownloadNode}
                    onRequestMove={(n) => setDrawerMoveTargets([n])}
                    onToast={showToast}
                    siblings={nodes.filter((n) => n.parentId === selectedNode.parentId)}
                    onSelectNode={(n) => setSelectedNodeId(n.id)}
                  />
                )}
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center p-6 text-sm text-slate-500">
              워크스페이스를 준비하는 중입니다...
            </div>
          )}
        </div>
      </div>

      {/* 상세보기에서 연 「폴더 이동」 창 */}
      {drawerMoveTargets && drawerMoveTargets.length > 0 && (
        <MoveNodesModal
          nodes={nodes}
          targets={drawerMoveTargets}
          onClose={() => setDrawerMoveTargets(null)}
          onMove={async (targetParentId) => {
            await handleMoveNodes(drawerMoveTargets, targetParentId);
            setDrawerMoveTargets(null);
          }}
        />
      )}

      {/* 경남회관 NAS 입장 — 초대 코드 전용 (소속 워크스페이스가 없을 때만 표시) */}
      {mustOnboard && (
        <OnboardingModal
          user={user}
          allowClose={false}
          onCompleted={(wsId) => {
            setActiveWorkspaceId(wsId);
            setActiveNav('drive');
            showToast('경남회관 NAS에 연결되었습니다.');
          }}
        />
      )}

      {/* 호칭이 비었거나 '구성원'인 기존 팀원에게만 뜨는 강제 호칭 설정 모달 */}
      {!mustOnboard && workspace && myMember && mustSetNickname && (
        <NicknameModal
          key={`force-${workspace.id}-${user.uid}`}
          title="호칭 설정"
          description="경남회관 NAS에서 사용할 호칭을 먼저 정해 주세요. 팀원 목록과 내 프로필에 표시됩니다."
          initialValue=""
          allowClose={false}
          submitLabel="저장하고 시작하기"
          onSave={async (value) => {
            await updateMyNickname(workspace.id, user.uid, value);
            showToast(`호칭이 '${value}'(으)로 설정되었습니다.`);
          }}
        />
      )}

      {/* 내 호칭 수정 모달 (사이드바 · 팀원 관리에서 열기) */}
      {!mustOnboard && workspace && myMember && !mustSetNickname && nicknameEditOpen && (
        <NicknameModal
          key={`edit-${workspace.id}-${user.uid}`}
          title="내 호칭 수정"
          description="팀원 목록과 내 프로필에 표시되는 호칭입니다."
          initialValue={myNickname}
          allowClose
          onClose={() => setNicknameEditOpen(false)}
          submitLabel="저장"
          onSave={async (value) => {
            await updateMyNickname(workspace.id, user.uid, value);
            setNicknameEditOpen(false);
            showToast(`호칭이 '${value}'(으)로 수정되었습니다.`);
          }}
        />
      )}

      {/* 퀵메모 (이스터에그) */}
      {quickMemoOpen && workspace && (
        <QuickMemo
          workspaceId={workspace.id}
          nickname={myNickname || user?.displayName || '팀원'}
          canEdit={canEditWorkspace(currentRole)}
          onClose={() => setQuickMemoOpen(false)}
        />
      )}

      {/* Incoming Share Link Modal */}
      {incomingShare && (
        <SharedLinkModal
          share={incomingShare}
          nicknameByUid={
            incomingShare.workspaceId === activeWorkspaceId ? nicknameByUid : undefined
          }
          canDownloadDirectly={memberships.some((m) => m.workspaceId === incomingShare.workspaceId)}
          onDownload={handleDownloadIncomingShare}
          onClose={() => {
            setIncomingShare(null);
            window.history.replaceState({}, '', window.location.pathname);
          }}
        />
      )}

      {/* 업로드/다운로드 진행 바 (상단 고정, 비차단 — 진행 중에도 화면 조작 가능) */}
      <div className="fixed top-0 inset-x-0 z-[70] flex flex-col gap-2 pointer-events-none px-2 pt-2 sm:px-4 sm:pt-3">
      {uploadTasks.length > 0 && (
        <UploadProgressOverlay
          tasks={uploadTasks}
          storageLabel={
            storageEngine === 'onedrive'
              ? 'Microsoft OneDrive'
              : storageEngine === 'r2'
                ? 'Cloudflare R2'
                : storageEngine === 'github'
                  ? 'GitHub'
                  : 'Firebase'
          }
          onClose={() => setUploadTasks([])}
        />
      )}

      {downloadJob && (
        <DownloadProgressOverlay
          job={downloadJob}
          onClose={() => setDownloadJob(null)}
          onCancel={handleCancelDownload}
        />
      )}
      </div>

      {/* 파일 2개 이상 선택 시 다운로드 방식 선택 창 (하나씩 바로 받기 / ZIP으로 묶어 받기) */}
      {multiDownloadChoice && (
        <MultiDownloadChoiceModal
          targets={multiDownloadChoice}
          onDownloadIndividually={() => {
            const targets = multiDownloadChoice;
            setMultiDownloadChoice(null);
            void runMultiFileDownload(targets);
          }}
          onDownloadZip={() => {
            const targets = multiDownloadChoice;
            setMultiDownloadChoice(null);
            void runZipDownload(targets, `경남회관-NAS-선택파일-${todayStamp()}.zip`);
          }}
          onClose={() => setMultiDownloadChoice(null)}
        />
      )}

      {/* Toast Notification (선택적 액션 버튼: 휴지통 이동 취소하기) */}
      <ToastNotification
        toast={toast}
        onAction={() => void handleToastAction()}
        onDismiss={dismissToast}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <NasWorkspaceApp />
    </ErrorBoundary>
  );
}
