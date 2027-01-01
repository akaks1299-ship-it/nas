import type { Timestamp } from 'firebase/firestore';

export type WorkspaceRole = 'owner' | 'admin' | 'editor' | 'viewer';
export type StorageMode = 'firebase_inline' | 'github';
/** 실제 파일 저장 엔진 (R2는 배포된 Firestore 규칙 호환을 위해 저장소 설정 문서의 마커로 구분합니다) */
export type StorageEngine = 'firebase_inline' | 'github' | 'r2' | 'onedrive';
export type NodeType = 'folder' | 'file';
export type NodeStorageProvider = 'none' | 'github' | 'firebase_inline' | 'external_link';
export type ActivityAction =
  | 'upload'
  | 'create_folder'
  | 'rename'
  | 'trash'
  | 'restore'
  | 'delete'
  | 'share'
  | 'connect_github'
  | 'join_team';

export type FacilityTab = 'cards' | 'calendar' | 'expense' | 'trash';

export type NavSection =
  | 'facility'
  | 'drive'
  | 'recent'
  | 'starred'
  | 'shares'
  | 'trash'
  | 'team'
  | 'storage';

export type FileCategory = 'all' | 'folder' | 'document' | 'image' | 'video' | 'code' | 'archive' | 'other';
export type SortField = 'name' | 'updatedAt' | 'size';
export type SortDirection = 'asc' | 'desc';

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  photoURL: string;
  defaultWorkspaceId: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface UserMembershipRef {
  workspaceId: string;
  workspaceName: string;
  role: WorkspaceRole;
  joinedAt: Timestamp;
}

export interface Workspace {
  id: string;
  name: string;
  description: string;
  ownerId: string;
  storageMode: StorageMode;
  githubConnected: boolean;
  githubRepoLabel: string;
  totalFiles: number;
  totalBytes: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface WorkspaceMember {
  uid: string;
  workspaceId: string;
  displayName: string;
  photoURL: string;
  department: string;
  role: WorkspaceRole;
  inviteCodeUsed: string;
  joinedAt: Timestamp;
  updatedAt: Timestamp;
}

export interface WorkspaceInvite {
  code: string;
  workspaceId: string;
  workspaceName: string;
  role: 'admin' | 'editor' | 'viewer';
  createdBy: string;
  active: boolean;
  /** 초대 코드 만료 시각 (발급 후 7일). 옛 코드에는 없을 수 있습니다. */
  expiresAt?: Timestamp | null;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface GitHubStorageConfig {
  provider: 'github';
  owner: string;
  repo: string;
  branch: string;
  basePath: string;
  accessToken: string;
  repoPrivate: boolean;
  repoSizeKb: number;
  updatedBy: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface NasNode {
  id: string;
  workspaceId: string;
  name: string;
  type: NodeType;
  parentId: string;
  mimeType: string;
  size: number;
  storageProvider: NodeStorageProvider;
  githubPath: string;
  githubSha: string;
  githubRepo: string;
  externalUrl: string;
  description: string;
  tags: string[];
  isStarred: boolean;
  isTrashed: boolean;
  /**
   * 휴지통 진입 시각 (선택).
   * 현재 배포된 Firestore 규칙이 이 필드를 허용하지 않아 실제 저장은 하지 않고,
   * 휴지통 이동 시 갱신되는 `updatedAt`을 진입 시각으로 사용합니다.
   * (lib/trashRetention.ts 참고)
   */
  trashedAt?: Timestamp | null;
  createdBy: string;
  createdByName: string;
  updatedBy: string;
  updatedByName: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface FileComment {
  id: string;
  nodeId: string;
  workspaceId: string;
  authorId: string;
  authorName: string;
  authorPhoto: string;
  body: string;
  createdAt: Timestamp;
}

export interface ActivityLog {
  id: string;
  workspaceId: string;
  actorId: string;
  actorName: string;
  action: ActivityAction;
  targetName: string;
  details: string;
  createdAt: Timestamp;
}

export interface ShareLink {
  id: string;
  workspaceId: string;
  nodeId: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  storageProvider: 'github' | 'firebase_inline' | 'external_link';
  externalUrl: string;
  createdBy: string;
  createdByName: string;
  active: boolean;
  /** 공유 링크 만료 시각 (생성 후 30일). 옛 링크에는 없을 수 있습니다. */
  expiresAt?: Timestamp | null;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

/** 푸시 알림 종류: 작업 사진 / 일반 파일 / 폴더 업로드 */
export type UploadNotifyKind = 'workPhoto' | 'file' | 'folder';

export interface UploadOptions {
  /** true면 사진 자동 압축 없이 원본 화질 그대로 업로드합니다. (기본값 false = 자동 압축) */
  preserveOriginal?: boolean;
  /** 작업 사진을 새 폴더에 모아 올릴 때 업로드 대상 폴더 ID (없으면 현재 폴더/최상위) */
  targetFolderId?: string;
  /** 작업 사진 올리기: 업로드가 끝나면 이 폴더로 이동해 올린 사진을 바로 보여 줍니다. */
  openTargetFolder?: boolean;
  /** 작업 사진 올리기: 완료 토스트에 표시할 최종 저장 경로 (예: "일일작업 / 2026년 12월 / 21일 변압기 점검") */
  workPhotoPathLabel?: string;
  /** 업로드 완료 후 보낼 푸시 알림 종류. 받는 쪽 기기 설정에서 켜 둔 종류만 발송됩니다. */
  notifyKind?: UploadNotifyKind;
}

export interface UploadTask {
  id: string;
  fileName: string;
  /** 실제 업로드된(압축 후) 크기 */
  size: number;
  /** 자동 압축 전 원본 크기 */
  originalSize?: number;
  /** 변환 후 확장자가 바뀐 경우 원본 파일명 */
  originalName?: string;
  /** 자동 압축 적용 여부 */
  compressed?: boolean;
  /** 예: "3000×2000" */
  originalDimensions?: string;
  /** 예: "1920×1280" */
  finalDimensions?: string;
  status: 'pending' | 'compressing' | 'uploading' | 'done' | 'error';
  /** 재시도 중 같은 보조 상태 문구 */
  statusText?: string;
  progress: number;
  provider: StorageEngine;
  errorMessage?: string;
}
