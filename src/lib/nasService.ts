import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  increment,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  Timestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { getDoc, getDocs, recordEstimatedReads } from './readQuota';
import type {
  ActivityAction,
  GitHubStorageConfig,
  NasNode,
  ShareLink,
  Workspace,
  WorkspaceInvite,
  WorkspaceRole,
} from '../types/nas';
import { db, firestoreErrorMessage, handleFirestoreError, OperationType } from './firebase';
import {
  base64ToBlob,
  deleteFileFromGitHub,
  downloadFileFromGitHub,
  fileToBase64,
  uploadBase64ToGitHub,
  uploadFileToGitHub,
} from './githubStorage';
import {
  DEFAULT_R2_BUCKET,
  DEFAULT_R2_WORKER_URL,
  deleteFileFromR2,
  downloadFileFromR2,
  isR2StorageConfig,
  R2_CONFIG_MARKER,
  R2_REGION,
  uploadFileToR2,
} from './r2Storage';
import {
  DEFAULT_ONEDRIVE_ROOT_FOLDER,
  DEFAULT_ONEDRIVE_WORKER_URL,
  deleteFileFromOneDrive,
  downloadFileFromOneDrive,
  isOneDriveNode,
  isOneDriveStorageConfig,
  ONEDRIVE_CONFIG_MARKER,
  ONEDRIVE_REGION,
  uploadFileToOneDrive,
} from './onedriveStorage';
import {
  DEFAULT_NICKNAME_PLACEHOLDER,
  generateInviteCode,
  generateSafeId,
  isTextPreviewable,
  sanitizeTags,
  SCHEMA_LIMITS,
  truncate,
} from './validation';
import { isTrashExpired } from './trashRetention';
import {
  throwIfAborted,
  type DownloadTransferOptions,
} from './downloadTransfer';

function safeDisplayName(user: User): string {
  // firestore.rules의 displayName 검증(size >= 1)을 항상 통과하도록 공백만 있는 이름도 기본값으로 대체합니다.
  return truncate(user.displayName || user.email?.split('@')[0] || '팀원', SCHEMA_LIMITS.DISPLAY_NAME_MAX) || '팀원';
}

function safePhotoURL(user: User): string {
  return truncate(user.photoURL || '', SCHEMA_LIMITS.PHOTO_URL_MAX);
}

/** 워크스페이스의 모든 노드를 한 번에 읽습니다. (검증·용량 계산용) */
async function fetchAllNodes(workspaceId: string): Promise<NasNode[]> {
  const snap = await getDocs(
    query(collection(db, 'workspaces', workspaceId, 'nodes'), where('workspaceId', '==', workspaceId))
  );
  return snap.docs.map((d) => d.data() as NasNode);
}

/**
 * 같은 폴더 안에 같은 이름이 있으면 "이름 (2)", "이름 (3)"처럼 번호를 붙입니다.
 * 휴지통에 있는 항목은 이름 충돌로 보지 않습니다.
 */
export function uniqueSiblingName(
  nodes: NasNode[],
  parentId: string,
  desiredName: string,
  excludeNodeId?: string
): string {
  const taken = new Set(
    nodes
      .filter(
        (n) =>
          !n.isTrashed &&
          (n.parentId || 'root') === (parentId || 'root') &&
          n.id !== excludeNodeId
      )
      .map((n) => n.name.normalize('NFC').toLowerCase())
  );
  const clean = desiredName.normalize('NFC');
  if (!taken.has(clean.toLowerCase())) return clean;
  const dot = clean.lastIndexOf('.');
  const hasExt = dot > 0 && clean.length - dot <= 11;
  const stem = hasExt ? clean.slice(0, dot) : clean;
  const ext = hasExt ? clean.slice(dot) : '';
  for (let i = 2; i < 1000; i++) {
    const candidate = `${stem} (${i})${ext}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return `${stem} (${Date.now()})${ext}`;
}

/** OneDrive 파일 용량 합계 — 휴지통 파일도 본문이 남아 있으므로 포함합니다. */
export function oneDriveUsageBytesIncludingTrash(nodes: NasNode[]): number {
  return nodes.reduce((sum, node) => {
    if (node.type !== 'file') return sum;
    return isOneDriveNode(node) ? sum + Math.max(0, node.size || 0) : sum;
  }, 0);
}

const ONEDRIVE_LIMIT_BYTES = 100 * 1024 * 1024 * 1024;

/** 업로드 직전 용량 검사 (휴지통 포함). 초과하면 한국어 오류를 던집니다. */
function assertOneDriveQuotaIncludingTrash(nodes: NasNode[], incomingBytes: number): void {
  const used = oneDriveUsageBytesIncludingTrash(nodes);
  if (used + Math.max(0, incomingBytes) <= ONEDRIVE_LIMIT_BYTES) return;
  const usedGb = (used / (1024 * 1024 * 1024)).toFixed(2);
  const incomingMb = (Math.max(0, incomingBytes) / (1024 * 1024)).toFixed(1);
  throw new Error(
    `저장 용량이 부족합니다. 총 용량 100GB, 현재 ${usedGb}GB 사용 중입니다. 휴지통을 비우면 용량이 확보됩니다.`
  );
}

/** 노드(들)에 연결된 활성 공유 링크를 비활성화합니다. 실패해도 본 작업을 막지 않습니다. */
async function deactivateShareLinksForNodes(workspaceId: string, nodeIds: string[]): Promise<void> {
  if (nodeIds.length === 0) return;
  try {
    const idSet = new Set(nodeIds);
    const snap = await getDocs(
      query(collection(db, 'workspaces', workspaceId, 'shares'), where('workspaceId', '==', workspaceId))
    );
    const targets = snap.docs.filter((d) => {
      const data = d.data() as ShareLink;
      return data.active && idSet.has(data.nodeId);
    });
    for (let i = 0; i < targets.length; i += 400) {
      const batch = writeBatch(db);
      for (const d of targets.slice(i, i + 400)) {
        batch.update(d.ref, { active: false, updatedAt: serverTimestamp() });
      }
      await batch.commit();
    }
  } catch (err) {
    console.warn('공유 링크 비활성화 실패:', err);
  }
}

/** 공유 링크가 지금 사용 가능한지 (활성 + 만료 전) */
export function isShareLinkUsable(share: ShareLink, now: number = Date.now()): boolean {
  if (!share.active) return false;
  const expiresMs =
    share.expiresAt && typeof share.expiresAt.toMillis === 'function'
      ? share.expiresAt.toMillis()
      : null;
  return expiresMs === null || now < expiresMs;
}

export async function ensureUserProfile(user: User): Promise<void> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid: user.uid,
        displayName: safeDisplayName(user),
        email: truncate(user.email || '', SCHEMA_LIMITS.EMAIL_MAX),
        photoURL: safePhotoURL(user),
        defaultWorkspaceId: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existing = snap.data();
      const nextName = safeDisplayName(user);
      const nextPhoto = safePhotoURL(user);
      if (existing.displayName !== nextName || existing.photoURL !== nextPhoto) {
        await updateDoc(ref, {
          displayName: nextName,
          photoURL: nextPhoto,
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateDefaultWorkspace(uid: string, workspaceId: string): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      defaultWorkspaceId: truncate(workspaceId, SCHEMA_LIMITS.ID_MAX),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function logWorkspaceActivity(
  workspaceId: string,
  user: User,
  action: ActivityAction,
  targetName: string,
  details: string
): Promise<void> {
  const activityId = generateSafeId('act');
  const path = `workspaces/${workspaceId}/activities/${activityId}`;
  try {
    await setDoc(doc(db, 'workspaces', workspaceId, 'activities', activityId), {
      workspaceId,
      actorId: user.uid,
      actorName: safeDisplayName(user),
      action,
      targetName: truncate(targetName, SCHEMA_LIMITS.ACTIVITY_TARGET_MAX) || '항목',
      details: truncate(details, SCHEMA_LIMITS.ACTIVITY_DETAILS_MAX),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    // Non-fatal audit logging failure surfaces structured context cleanly
    console.warn('Activity log skipped:', path, error);
  }
}

export async function createWorkspace(
  user: User,
  name: string,
  description: string,
  department: string
): Promise<string> {
  const workspaceId = generateSafeId('ws');
  const cleanName = truncate(name, SCHEMA_LIMITS.WORKSPACE_NAME_MAX) || '사내 공용 NAS';
  const cleanDesc = truncate(description, SCHEMA_LIMITS.WORKSPACE_DESC_MAX);
  const cleanDept = truncate(department || '관리팀', SCHEMA_LIMITS.DEPARTMENT_MAX);

  try {
    // Atomic batch: Workspace + Owner Member + User Membership Index
    const batch = writeBatch(db);
    batch.set(doc(db, 'workspaces', workspaceId), {
      id: workspaceId,
      name: cleanName,
      description: cleanDesc,
      ownerId: user.uid,
      storageMode: 'firebase_inline',
      githubConnected: false,
      githubRepoLabel: '',
      totalFiles: 0,
      totalBytes: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'workspaces', workspaceId, 'members', user.uid), {
      uid: user.uid,
      workspaceId,
      displayName: safeDisplayName(user),
      photoURL: safePhotoURL(user),
      department: cleanDept,
      role: 'owner',
      inviteCodeUsed: '',
      joinedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'users', user.uid, 'memberships', workspaceId), {
      workspaceId,
      workspaceName: cleanName,
      role: 'owner',
      joinedAt: serverTimestamp(),
    });

    await batch.commit();

    // Seed 3 clean starter folders for an immediately usable company NAS structure
    const starterFolders = ['공용 문서함', '프로젝트 자료', '디자인 · 미디어'];
    const seedBatch = writeBatch(db);
    for (const folderName of starterFolders) {
      const nodeId = generateSafeId('fld');
      seedBatch.set(doc(db, 'workspaces', workspaceId, 'nodes', nodeId), {
        id: nodeId,
        workspaceId,
        name: folderName,
        type: 'folder',
        parentId: 'root',
        mimeType: 'inode/directory',
        size: 0,
        storageProvider: 'none',
        githubPath: '',
        githubSha: '',
        githubRepo: '',
        externalUrl: '',
        description: '',
        tags: [],
        isStarred: false,
        isTrashed: false,
        createdBy: user.uid,
        createdByName: safeDisplayName(user),
        updatedBy: user.uid,
        updatedByName: safeDisplayName(user),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await seedBatch.commit();

    await updateDefaultWorkspace(user.uid, workspaceId);
    await logWorkspaceActivity(workspaceId, user, 'create_folder', cleanName, '사내 NAS 워크스페이스 생성 및 기본 폴더 초기화');
    return workspaceId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `workspaces/${workspaceId}`);
  }
}

export async function joinWorkspaceByInvite(
  user: User,
  rawInviteCode: string,
  department: string
): Promise<{ workspaceId: string; workspaceName: string }> {
  const code = rawInviteCode.trim().toUpperCase();
  if (
    !code ||
    code.length < SCHEMA_LIMITS.INVITE_CODE_MIN ||
    code.length > SCHEMA_LIMITS.INVITE_CODE_MAX ||
    !SCHEMA_LIMITS.ID_PATTERN.test(code)
  ) {
    throw new Error('올바른 형식의 초대 코드를 입력해 주세요. (예: TV-AB12CD34)');
  }

  // 호칭(회원 문서의 department 필드)은 필수입니다. 빈 값·'구성원' 같은 기본값으로 대체하지 않습니다.
  const cleanDept = truncate(department, SCHEMA_LIMITS.NICKNAME_MAX);
  if (!cleanDept || cleanDept === DEFAULT_NICKNAME_PLACEHOLDER) {
    throw new Error('호칭을 입력해 주세요.');
  }

  // 뒤에서 users/{uid} 문서를 갱신(updateDefaultWorkspace)하므로 프로필 문서가 먼저 있도록 보장합니다.
  await ensureUserProfile(user);

  let inviteSnap;
  try {
    inviteSnap = await getDoc(doc(db, 'workspaceInvites', code));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `workspaceInvites/${code}`);
  }

  if (!inviteSnap.exists()) {
    throw new Error('존재하지 않는 초대 코드입니다. 관리자에게 코드를 다시 확인해 주세요.');
  }

  const invite = inviteSnap.data() as WorkspaceInvite;
  if (!invite.active) {
    throw new Error('비활성화되었거나 만료된 초대 코드입니다.');
  }
  const inviteExpiresMs =
    invite.expiresAt && typeof invite.expiresAt.toMillis === 'function'
      ? invite.expiresAt.toMillis()
      : null;
  if (inviteExpiresMs !== null && Date.now() >= inviteExpiresMs) {
    throw new Error('만료된 초대 코드입니다. 관리자에게 새 코드를 발급받아 주세요.');
  }

  const wsId = invite.workspaceId;

  try {
    // 이미 참여 중인지 확인합니다.
    // workspaces/{wsId}/members/{uid}는 아직 워크스페이스 멤버가 아닌 사용자가 읽을 수 없어
    // Permission Denied가 나므로, 본인만 읽을 수 있는 비공개 색인(users/{uid}/memberships/{wsId})으로 확인합니다.
    const membershipRef = doc(db, 'users', user.uid, 'memberships', wsId);
    const existingMembership = await getDoc(membershipRef);
    if (existingMembership.exists()) {
      return { workspaceId: wsId, workspaceName: invite.workspaceName };
    }

    const batch = writeBatch(db);
    batch.set(doc(db, 'workspaces', wsId, 'members', user.uid), {
      uid: user.uid,
      workspaceId: wsId,
      displayName: safeDisplayName(user),
      photoURL: safePhotoURL(user),
      department: cleanDept,
      role: invite.role,
      // 규칙이 초대 코드를 검증할 수 있도록 생성 시에만 코드를 넣고,
      // 가입 직후 아래에서 지워 멤버 문서에 원문이 남지 않게 합니다.
      inviteCodeUsed: code,
      joinedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'users', user.uid, 'memberships', wsId), {
      workspaceId: wsId,
      workspaceName: truncate(invite.workspaceName, SCHEMA_LIMITS.WORKSPACE_NAME_MAX),
      role: invite.role,
      joinedAt: serverTimestamp(),
    });

    await batch.commit();
    // 초대 코드 원문이 멤버 문서에 남지 않도록 즉시 지웁니다 (실패해도 가입은 유효).
    try {
      await updateDoc(doc(db, 'workspaces', wsId, 'members', user.uid), {
        inviteCodeUsed: '',
        updatedAt: serverTimestamp(),
      });
    } catch {
      // 무시: 코드는 7일 뒤 만료됩니다.
    }
    await updateDefaultWorkspace(user.uid, wsId);
    const roleLabel =
      invite.role === 'admin' ? '관리자' : invite.role === 'editor' ? '편집자' : '열람자';
    await logWorkspaceActivity(wsId, user, 'join_team', safeDisplayName(user), `초대 코드로 참여 (${roleLabel} · ${cleanDept})`);
    return { workspaceId: wsId, workspaceName: invite.workspaceName };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `workspaces/${wsId}/members/${user.uid}`);
  }
}

export async function createFolder(
  workspaceId: string,
  parentId: string,
  name: string,
  user: User,
  options?: { getOrCreate?: boolean }
): Promise<string> {
  const rawName = truncate(name, SCHEMA_LIMITS.NODE_NAME_MAX);
  if (!rawName) throw new Error('폴더 이름을 입력해 주세요.');
  const targetParentId = parentId || 'root';

  const folderDoc = (nodeId: string, folderName: string) => ({
    id: nodeId,
    workspaceId,
    name: folderName,
    type: 'folder',
    parentId: targetParentId,
    mimeType: 'inode/directory',
    size: 0,
    storageProvider: 'none',
    githubPath: '',
    githubSha: '',
    githubRepo: '',
    externalUrl: '',
    description: '',
    tags: [],
    isStarred: false,
    isTrashed: false,
    createdBy: user.uid,
    createdByName: safeDisplayName(user),
    updatedBy: user.uid,
    updatedByName: safeDisplayName(user),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // 작업 사진 자동 폴더처럼 "있으면 재사용"해야 하는 경우:
  // 워크스페이스+상위 폴더+이름으로 결정적 문서 ID를 만들어 트랜잭션으로 get-or-create 합니다.
  // 두 팀원이 동시에 올려도 같은 문서 하나만 생깁니다.
  if (options?.getOrCreate) {
    const seed = `${workspaceId}|${targetParentId}|${rawName.normalize('NFC')}`;
    let h1 = 0x811c9dc5;
    let h2 = 0x01000193;
    for (let i = 0; i < seed.length; i++) {
      h1 = Math.imul(h1 ^ seed.charCodeAt(i), 0x01000193);
      h2 = Math.imul(h2 ^ seed.charCodeAt(seed.length - 1 - i), 0x811c9dc5);
    }
    const nodeId = `fld_${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
    const ref = doc(db, 'workspaces', workspaceId, 'nodes', nodeId);
    try {
      const created = await runTransaction(db, async (tx) => {
        const snap = await tx.get(ref);
        recordEstimatedReads(1); // 트랜잭션 읽기도 한도에 셉니다
        if (snap.exists()) {
          const data = snap.data() as NasNode;
          if (data.isTrashed) {
            tx.update(ref, {
              isTrashed: false,
              updatedBy: user.uid,
              updatedByName: safeDisplayName(user),
              updatedAt: serverTimestamp(),
            });
          }
          return false;
        }
        tx.set(ref, folderDoc(nodeId, rawName));
        return true;
      });
      if (created) {
        await logWorkspaceActivity(workspaceId, user, 'create_folder', rawName, '새 폴더 생성');
      }
      return nodeId;
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `workspaces/${workspaceId}/nodes/${nodeId}`);
    }
  }

  // 일반 폴더 생성: 같은 폴더 안에 같은 이름이 있으면 (2), (3)을 붙입니다.
  let cleanName = rawName;
  try {
    const existing = await fetchAllNodes(workspaceId);
    cleanName = uniqueSiblingName(existing, targetParentId, rawName);
  } catch {
    // 이름 중복 확인에 실패해도 폴더 생성 자체는 진행합니다.
  }
  const nodeId = generateSafeId('fld');
  const path = `workspaces/${workspaceId}/nodes/${nodeId}`;
  try {
    await setDoc(doc(db, 'workspaces', workspaceId, 'nodes', nodeId), folderDoc(nodeId, cleanName));
    await logWorkspaceActivity(workspaceId, user, 'create_folder', cleanName, '새 폴더 생성');
    return nodeId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function uploadNasFile(
  workspaceId: string,
  parentId: string,
  file: File,
  user: User,
  githubConfig: GitHubStorageConfig | null,
  onProgress?: (percent: number, statusText?: string) => void
): Promise<string> {
  const nodeId = generateSafeId('fil');
  const rawName = truncate(file.name, SCHEMA_LIMITS.NODE_NAME_MAX) || 'untitled';
  const cleanMime = truncate(file.type || 'application/octet-stream', SCHEMA_LIMITS.MIME_TYPE_MAX);

  // 이름 중복 (2) 부여 + OneDrive 용량 검사(휴지통 포함)를 업로드 함수 안에서도 수행합니다.
  let cleanName = rawName;
  try {
    const existing = await fetchAllNodes(workspaceId);
    cleanName = uniqueSiblingName(existing, parentId || 'root', rawName);
    if (githubConfig && isOneDriveStorageConfig(githubConfig)) {
      assertOneDriveQuotaIncludingTrash(existing, file.size);
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('저장 용량')) throw err;
    if (githubConfig && isOneDriveStorageConfig(githubConfig)) {
      throw new Error('용량을 확인하지 못해 업로드를 중단했습니다. 연결을 확인한 뒤 다시 시도해 주세요.');
    }
    console.warn('이름 중복 확인 실패, 원래 이름으로 진행합니다:', err);
  }

  if (githubConfig && isOneDriveStorageConfig(githubConfig)) {
    // Microsoft OneDrive 모드: Worker에서 업로드 세션 URL을 받아 브라우저가 Graph로 직접 청크 PUT 합니다.
    onProgress?.(5);
    const odResult = await uploadFileToOneDrive(githubConfig, workspaceId, file, nodeId, onProgress);
    const path = `workspaces/${workspaceId}/nodes/${nodeId}`;
    try {
      await setDoc(doc(db, 'workspaces', workspaceId, 'nodes', nodeId), {
        id: nodeId,
        workspaceId,
        name: cleanName,
        type: 'file',
        parentId: parentId || 'root',
        mimeType: cleanMime,
        size: file.size,
        // 배포된 Firestore 규칙의 enum을 유지하기 위해 provider는 github로 두고
        // githubPath에 onedrive://<itemId> 형식으로 OneDrive 항목을 기록합니다.
        storageProvider: 'github',
        githubPath: truncate(odResult.path, SCHEMA_LIMITS.GITHUB_PATH_MAX),
        githubSha: truncate(odResult.etag, SCHEMA_LIMITS.GITHUB_SHA_MAX),
        githubRepo: truncate(odResult.rootFolder, SCHEMA_LIMITS.GITHUB_REPO_MAX),
        externalUrl: '',
        description: '',
        tags: [],
        isStarred: false,
        isTrashed: false,
        createdBy: user.uid,
        createdByName: safeDisplayName(user),
        updatedBy: user.uid,
        updatedByName: safeDisplayName(user),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

    } catch (error) {
      // 메타데이터 저장 실패 시 본문만 남는 고아를 막기 위해 OneDrive 본문을 보상 삭제합니다.
      await deleteFileFromOneDrive(githubConfig, odResult.path).catch((delErr) =>
        console.warn('업로드 보상 삭제 실패:', delErr)
      );
      handleFirestoreError(error, OperationType.CREATE, path);
    }
    // 카운터/로그 실패는 업로드 실패로 취급하지 않습니다. (재시도 시 중복 업로드 방지)
    try {
      await updateDoc(doc(db, 'workspaces', workspaceId), {
        totalFiles: increment(1),
        totalBytes: increment(file.size),
        updatedAt: serverTimestamp(),
      });
      await logWorkspaceActivity(workspaceId, user, 'upload', cleanName, `Microsoft OneDrive 업로드 (${odResult.rootFolder})`);
    } catch (err) {
      console.warn('업로드 후 카운터/로그 갱신 실패:', err);
    }
    return nodeId;
  }

  if (githubConfig && isR2StorageConfig(githubConfig)) {
    // Cloudflare R2 모드: Worker에서 Presigned URL만 받아 브라우저가 R2로 직접 PUT 합니다.
    onProgress?.(20);
    const r2Result = await uploadFileToR2(githubConfig, workspaceId, file, nodeId);
    const path = `workspaces/${workspaceId}/nodes/${nodeId}`;
    try {
      await setDoc(doc(db, 'workspaces', workspaceId, 'nodes', nodeId), {
        id: nodeId,
        workspaceId,
        name: cleanName,
        type: 'file',
        parentId: parentId || 'root',
        mimeType: cleanMime,
        size: file.size,
        // 배포된 Firestore 규칙의 enum을 유지하기 위해 provider는 github로 두고
        // githubPath에 r2://<bucket>/<key> 형식으로 R2 객체를 기록합니다.
        storageProvider: 'github',
        githubPath: truncate(r2Result.path, SCHEMA_LIMITS.GITHUB_PATH_MAX),
        githubSha: truncate(r2Result.etag, SCHEMA_LIMITS.GITHUB_SHA_MAX),
        githubRepo: truncate(r2Result.bucket, SCHEMA_LIMITS.GITHUB_REPO_MAX),
        externalUrl: '',
        description: '',
        tags: [],
        isStarred: false,
        isTrashed: false,
        createdBy: user.uid,
        createdByName: safeDisplayName(user),
        updatedBy: user.uid,
        updatedByName: safeDisplayName(user),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

    } catch (error) {
      await deleteFileFromR2(githubConfig, r2Result.path).catch((delErr) =>
        console.warn('업로드 보상 삭제 실패:', delErr)
      );
      handleFirestoreError(error, OperationType.CREATE, path);
    }
    try {
      await updateDoc(doc(db, 'workspaces', workspaceId), {
        totalFiles: increment(1),
        totalBytes: increment(file.size),
        updatedAt: serverTimestamp(),
      });
      await logWorkspaceActivity(workspaceId, user, 'upload', cleanName, `Cloudflare R2 업로드 (${r2Result.bucket})`);
    } catch (err) {
      console.warn('업로드 후 카운터/로그 갱신 실패:', err);
    }
    return nodeId;
  }

  if (githubConfig) {
    if (file.size > SCHEMA_LIMITS.GITHUB_MAX_RAW_BYTES) {
      throw new Error('GitHub 업로드는 파일당 최대 24MB까지 지원합니다.');
    }

    onProgress?.(30);
    const ghResult = await uploadFileToGitHub(githubConfig, file, nodeId);
    const path = `workspaces/${workspaceId}/nodes/${nodeId}`;
    try {
      await setDoc(doc(db, 'workspaces', workspaceId, 'nodes', nodeId), {
        id: nodeId,
        workspaceId,
        name: cleanName,
        type: 'file',
        parentId: parentId || 'root',
        mimeType: cleanMime,
        size: file.size,
        storageProvider: 'github',
        githubPath: truncate(ghResult.path, SCHEMA_LIMITS.GITHUB_PATH_MAX),
        githubSha: truncate(ghResult.sha, SCHEMA_LIMITS.GITHUB_SHA_MAX),
        githubRepo: truncate(ghResult.repo, SCHEMA_LIMITS.GITHUB_REPO_MAX),
        externalUrl: '',
        description: '',
        tags: [],
        isStarred: false,
        isTrashed: false,
        createdBy: user.uid,
        createdByName: safeDisplayName(user),
        updatedBy: user.uid,
        updatedByName: safeDisplayName(user),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

    } catch (error) {
      await deleteFileFromGitHub(githubConfig, ghResult.path, ghResult.sha).catch((delErr) =>
        console.warn('업로드 보상 삭제 실패:', delErr)
      );
      handleFirestoreError(error, OperationType.CREATE, path);
    }
    try {
      await updateDoc(doc(db, 'workspaces', workspaceId), {
        totalFiles: increment(1),
        totalBytes: increment(file.size),
        updatedAt: serverTimestamp(),
      });
      await logWorkspaceActivity(workspaceId, user, 'upload', cleanName, `GitHub 저장소 업로드 (${ghResult.repo})`);
    } catch (err) {
      console.warn('업로드 후 카운터/로그 갱신 실패:', err);
    }
    return nodeId;
  } else {
    // Firebase Quick-Drop inline blob mode (for immediate use before GitHub is connected)
    if (file.size > SCHEMA_LIMITS.INLINE_MAX_RAW_BYTES) {
      throw new Error(
        'GitHub 저장소 연동 전에는 500KB 이하의 문서·이미지만 즉시 업로드할 수 있습니다. 상단 또는 좌측 [저장소 연동]에서 무료 GitHub 리포지토리를 연결하면 최대 24MB까지 무료로 업로드할 수 있습니다.'
      );
    }

    const base64 = await fileToBase64(file);
    onProgress?.(60);
    const path = `workspaces/${workspaceId}/nodes/${nodeId}`;
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'workspaces', workspaceId, 'nodes', nodeId), {
        id: nodeId,
        workspaceId,
        name: cleanName,
        type: 'file',
        parentId: parentId || 'root',
        mimeType: cleanMime,
        size: file.size,
        storageProvider: 'firebase_inline',
        githubPath: '',
        githubSha: '',
        githubRepo: '',
        externalUrl: '',
        description: '',
        tags: [],
        isStarred: false,
        isTrashed: false,
        createdBy: user.uid,
        createdByName: safeDisplayName(user),
        updatedBy: user.uid,
        updatedByName: safeDisplayName(user),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.set(doc(db, 'workspaces', workspaceId, 'blobs', nodeId), {
        nodeId,
        workspaceId,
        mimeType: cleanMime,
        contentBase64: base64,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
      });

      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
    try {
      await updateDoc(doc(db, 'workspaces', workspaceId), {
        totalFiles: increment(1),
        totalBytes: increment(file.size),
        updatedAt: serverTimestamp(),
      });
      await logWorkspaceActivity(workspaceId, user, 'upload', cleanName, 'Firebase 빠른 저장소 업로드');
    } catch (err) {
      console.warn('업로드 후 카운터/로그 갱신 실패:', err);
    }
    return nodeId;
  }
}

export async function addExternalLinkNode(
  workspaceId: string,
  parentId: string,
  name: string,
  externalUrl: string,
  description: string,
  user: User
): Promise<string> {
  const rawLinkName = truncate(name, SCHEMA_LIMITS.NODE_NAME_MAX);
  let cleanName = rawLinkName;
  try {
    const existing = await fetchAllNodes(workspaceId);
    cleanName = uniqueSiblingName(existing, parentId || 'root', rawLinkName);
  } catch {
    // 이름 중복 확인에 실패해도 등록 자체는 진행합니다.
  }
  const cleanUrl = truncate(externalUrl, SCHEMA_LIMITS.EXTERNAL_URL_MAX);
  if (!cleanName || !cleanUrl) {
    throw new Error('파일 이름과 외부 URL을 모두 입력해 주세요.');
  }
  if (!/^https:\/\//i.test(cleanUrl)) {
    throw new Error('URL은 https://로 시작해야 합니다.');
  }

  const nodeId = generateSafeId('lnk');
  const path = `workspaces/${workspaceId}/nodes/${nodeId}`;
  try {
    await setDoc(doc(db, 'workspaces', workspaceId, 'nodes', nodeId), {
      id: nodeId,
      workspaceId,
      name: cleanName,
      type: 'file',
      parentId: parentId || 'root',
      mimeType: 'text/uri-list',
      size: 0,
      storageProvider: 'external_link',
      githubPath: '',
      githubSha: '',
      githubRepo: '',
      externalUrl: cleanUrl,
      description: truncate(description, SCHEMA_LIMITS.NODE_DESC_MAX),
      tags: ['외부링크'],
      isStarred: false,
      isTrashed: false,
      createdBy: user.uid,
      createdByName: safeDisplayName(user),
      updatedBy: user.uid,
      updatedByName: safeDisplayName(user),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await updateDoc(doc(db, 'workspaces', workspaceId), {
      totalFiles: increment(1),
      updatedAt: serverTimestamp(),
    });

    await logWorkspaceActivity(workspaceId, user, 'upload', cleanName, '대용량 외부 링크 파일 등록');
    return nodeId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateNasNodeMeta(
  workspaceId: string,
  nodeId: string,
  updates: { name?: string; parentId?: string; description?: string; tags?: string[] },
  user: User
): Promise<void> {
  const path = `workspaces/${workspaceId}/nodes/${nodeId}`;
  const payload: Record<string, unknown> = {
    updatedBy: user.uid,
    updatedByName: safeDisplayName(user),
    updatedAt: serverTimestamp(),
  };

  // 이름 변경·이동은 전체 노드를 기준으로 순환/대상/중복을 검증합니다.
  if (updates.name !== undefined || updates.parentId !== undefined) {
    let allNodes: NasNode[];
    try {
      allNodes = await fetchAllNodes(workspaceId);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, `workspaces/${workspaceId}/nodes`);
    }
    const current = allNodes.find((n) => n.id === nodeId);
    if (!current) throw new Error('항목을 찾을 수 없습니다. 이미 삭제되었을 수 있습니다.');

    const targetParentId =
      updates.parentId !== undefined ? updates.parentId || 'root' : current.parentId || 'root';
    if (updates.parentId !== undefined && targetParentId !== (current.parentId || 'root')) {
      if (targetParentId === nodeId) {
        throw new Error('자기 자신 아래로는 옮길 수 없습니다.');
      }
      if (targetParentId !== 'root') {
        const target = allNodes.find((n) => n.id === targetParentId);
        if (!target) throw new Error('옮길 폴더를 찾을 수 없습니다.');
        if (target.type !== 'folder') throw new Error('폴더 아래로만 옮길 수 있습니다.');
        if (target.isTrashed) throw new Error('휴지통에 있는 폴더 아래로는 옮길 수 없습니다.');
        if (current.type === 'folder') {
          const descendants = collectDescendants(nodeId, allNodes);
          if (descendants.some((child) => child.id === targetParentId)) {
            throw new Error('자기 하위 폴더 아래로는 옮길 수 없습니다.');
          }
        }
      }
      payload.parentId = targetParentId;
    }

    if (updates.name !== undefined) {
      const desired = truncate(updates.name, SCHEMA_LIMITS.NODE_NAME_MAX);
      if (!desired) throw new Error('이름을 입력해 주세요.');
      payload.name = uniqueSiblingName(allNodes, targetParentId, desired, nodeId);
    } else if (updates.parentId !== undefined) {
      // 이동만 하는 경우에도 대상 폴더에서 이름이 겹치면 (2)를 붙입니다.
      payload.name = uniqueSiblingName(allNodes, targetParentId, current.name, nodeId);
    }
  }
  if (updates.description !== undefined) payload.description = truncate(updates.description, SCHEMA_LIMITS.NODE_DESC_MAX);
  if (updates.tags !== undefined) payload.tags = sanitizeTags(updates.tags);

  try {
    await updateDoc(doc(db, 'workspaces', workspaceId, 'nodes', nodeId), payload);
    if (updates.name) {
      await logWorkspaceActivity(workspaceId, user, 'rename', String(payload.name || updates.name), '이름 또는 정보 수정');
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function toggleStarNode(
  workspaceId: string,
  nodeId: string,
  nextStarred: boolean,
  user: User
): Promise<void> {
  const path = `workspaces/${workspaceId}/nodes/${nodeId}`;
  try {
    await updateDoc(doc(db, 'workspaces', workspaceId, 'nodes', nodeId), {
      isStarred: nextStarred,
      updatedBy: user.uid,
      updatedByName: safeDisplayName(user),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function trashOrRestoreNode(
  workspaceId: string,
  node: NasNode,
  isTrashed: boolean,
  user: User
): Promise<void> {
  const path = `workspaces/${workspaceId}/nodes/${node.id}`;
  try {
    // 폴더를 버리면 자손도 함께 휴지통 상태로, 복원하면 자손도 함께 복원합니다.
    let allNodes: NasNode[] = [node];
    try {
      allNodes = await fetchAllNodes(workspaceId);
    } catch {
      // 전체 목록을 못 읽으면 해당 항목만 처리합니다.
    }
    const descendants = node.type === 'folder' ? collectDescendants(node.id, allNodes) : [];
    const targets = [node, ...descendants];

    // 복원 시 부모 폴더가 없거나 휴지통에 있으면 최상위로 복원합니다.
    let restoreParentId: string | null = null;
    if (!isTrashed && node.parentId && node.parentId !== 'root') {
      const parent = allNodes.find((n) => n.id === node.parentId);
      const parentAlsoRestored = targets.some((t) => t.id === node.parentId);
      if (!parentAlsoRestored && (!parent || parent.isTrashed)) {
        restoreParentId = 'root';
      }
    }

    for (let i = 0; i < targets.length; i += 400) {
      const batch = writeBatch(db);
      for (const target of targets.slice(i, i + 400)) {
        const payload: Record<string, unknown> = {
          isTrashed,
          // 휴지통 진입 시각을 따로 기록해 별표·이름 변경으로 보관 기간이 리셋되지 않게 합니다.
          trashedAt: isTrashed ? serverTimestamp() : null,
          updatedBy: user.uid,
          updatedByName: safeDisplayName(user),
          updatedAt: serverTimestamp(),
        };
        if (target.id === node.id && restoreParentId) payload.parentId = restoreParentId;
        batch.update(doc(db, 'workspaces', workspaceId, 'nodes', target.id), payload);
      }
      await batch.commit();
    }

    if (isTrashed) {
      await deactivateShareLinksForNodes(
        workspaceId,
        targets.map((t) => t.id)
      );
    }

    await logWorkspaceActivity(
      workspaceId,
      user,
      isTrashed ? 'trash' : 'restore',
      node.name,
      isTrashed ? '휴지통으로 이동' : '휴지통에서 복원'
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/** parentId 기준으로 어떤 항목의 모든 하위 항목(파일·폴더)을 모읍니다. */
function collectDescendants(rootId: string, nodes: NasNode[]): NasNode[] {
  const childrenByParent = new Map<string, NasNode[]>();
  for (const node of nodes) {
    const key = node.parentId || 'root';
    const arr = childrenByParent.get(key);
    if (arr) arr.push(node);
    else childrenByParent.set(key, [node]);
  }

  const result: NasNode[] = [];
  const seen = new Set<string>([rootId]);
  const stack: string[] = [rootId];
  while (stack.length > 0) {
    const current = stack.pop() as string;
    for (const child of childrenByParent.get(current) ?? []) {
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      result.push(child);
      if (child.type === 'folder') stack.push(child.id);
    }
  }
  return result;
}

export interface MoveNodesResult {
  /** 실제로 옮긴 항목 수 */
  moved: number;
  /** 같은 폴더에 이미 있거나 순환 이동이라 건너뛴 항목 수 */
  skipped: number;
  /** 저장 중 오류로 옮기지 못한 항목 수 */
  failed: number;
}

/**
 * 선택한 파일·폴더를 다른 폴더(또는 최상위 `root`)로 옮깁니다.
 *  · 파일·저장소 경로(githubPath 등)는 그대로 두고 `parentId`만 바꿉니다.
 *  · 이미 그 폴더에 있는 항목, 자기 자신·자기 하위 폴더로 옮기는 순환 이동은 건너뜁니다.
 *  · 배포된 Firestore 규칙이 허용하는 필드(parentId·updatedBy·updatedByName·updatedAt)만 갱신합니다.
 */
export async function moveNasNodes(
  workspaceId: string,
  nodeIds: string[],
  targetParentId: string,
  user: User,
  allNodes: NasNode[]
): Promise<MoveNodesResult> {
  const targetId = targetParentId && targetParentId.trim() ? targetParentId.trim() : 'root';
  const byId = new Map(allNodes.map((node) => [node.id, node]));
  // 대상 폴더가 실제로 존재하는 폴더인지, 휴지통이 아닌지 확인합니다.
  if (targetId !== 'root') {
    const target = byId.get(targetId);
    if (!target || target.type !== 'folder' || target.isTrashed) {
      return { moved: 0, skipped: 0, failed: new Set(nodeIds).size };
    }
  }
  // 이동 후 이름 중복 (2) 부여를 위해 대상 폴더의 기존 이름을 모아 둡니다.
  const siblingNames = new Set(
    allNodes
      .filter((n) => !n.isTrashed && (n.parentId || 'root') === targetId)
      .map((n) => n.name.normalize('NFC').toLowerCase())
  );
  const uniqueIds = Array.from(new Set(nodeIds));

  let moved = 0;
  let skipped = 0;
  let failed = 0;

  for (const nodeId of uniqueIds) {
    const node = byId.get(nodeId);
    if (!node) {
      failed += 1;
      continue;
    }

    const currentParentId = node.parentId || 'root';
    // 이미 같은 폴더에 있으면 그대로 둡니다.
    if (currentParentId === targetId) {
      skipped += 1;
      continue;
    }
    // 자기 자신으로는 옮길 수 없습니다.
    if (targetId === node.id) {
      skipped += 1;
      continue;
    }
    // 폴더를 자기 하위 폴더로 옮기면 트리에서 떨어져 나가므로 막습니다.
    if (node.type === 'folder' && targetId !== 'root') {
      const descendants = collectDescendants(node.id, allNodes);
      if (descendants.some((child) => child.id === targetId)) {
        skipped += 1;
        continue;
      }
    }
    // 휴지통 항목을 일반 폴더로 끌어오는 식의 이동은 다루지 않습니다.
    if (node.isTrashed) {
      skipped += 1;
      continue;
    }

    const path = `workspaces/${workspaceId}/nodes/${node.id}`;
    try {
      const nextName = uniqueSiblingName(
        allNodes.filter((n) => (n.parentId || 'root') === targetId && !n.isTrashed),
        targetId,
        node.name,
        node.id
      );
      // 같은 배치에서 먼저 옮긴 항목과도 겹치지 않게 합니다.
      let finalName = nextName;
      if (siblingNames.has(finalName.normalize('NFC').toLowerCase())) {
        finalName = uniqueSiblingName(
          [...siblingNames].map(
            (name) => ({ name, parentId: targetId, isTrashed: false }) as NasNode
          ),
          targetId,
          node.name,
          node.id
        );
      }
      await updateDoc(doc(db, 'workspaces', workspaceId, 'nodes', node.id), {
        parentId: targetId,
        name: finalName,
        updatedBy: user.uid,
        updatedByName: safeDisplayName(user),
        updatedAt: serverTimestamp(),
      });
      siblingNames.add(finalName.normalize('NFC').toLowerCase());
      moved += 1;
    } catch (error) {
      failed += 1;
      console.warn('Move node failed:', path, error);
    }
  }

  if (moved > 0) {
    const targetName = targetId === 'root' ? '전체 파일(최상위)' : byId.get(targetId)?.name ?? '폴더';
    await logWorkspaceActivity(
      workspaceId,
      user,
      'rename',
      targetName,
      `${moved}개 항목을 '${targetName}'(으)로 이동`
    );
  }

  return { moved, skipped, failed };
}

/**
 * 휴지통 목록에서 "최상위" 항목만 고릅니다.
 * (이미 휴지통에 들어간 상위 폴더의 하위 항목은 상위 항목을 지울 때 함께 지워집니다)
 */
function pickTopLevelTrashNodes(nodes: NasNode[], targetIds: Set<string>): NasNode[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const isUnderAnother = (node: NasNode): boolean => {
    let parentId = node.parentId;
    const seen = new Set<string>();
    while (parentId && parentId !== 'root' && !seen.has(parentId)) {
      seen.add(parentId);
      if (targetIds.has(parentId)) return true;
      parentId = byId.get(parentId)?.parentId ?? '';
    }
    return false;
  };
  return nodes.filter((node) => !isUnderAnother(node));
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 연속 삭제 중 생길 수 있는 일시 오류인지 판단합니다. (네트워크·429·5xx·Firestore 일시 코드) */
function isRetryableDeleteError(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code || '';
  if (
    ['unavailable', 'deadline-exceeded', 'resource-exhausted', 'aborted', 'cancelled', 'internal'].includes(
      code
    )
  ) {
    return true;
  }
  const message = error instanceof Error ? error.message : String(error);
  return (
    /HTTP (408|429|5\d\d)\b/.test(message) ||
    /failed to fetch|network|연결 오류/i.test(message)
  );
}

/**
 * 삭제 작업을 일시 오류에 한해 최대 3회까지 재시도합니다. (0.7초 → 1.8초 백오프)
 * 삭제는 멱등하게 다룹니다: 이미 없는 항목(404·not-found)은 성공으로 봅니다.
 */
async function deleteWithRetry(label: string, run: () => Promise<void>): Promise<void> {
  const MAX_ATTEMPTS = 3;
  let lastError: unknown = null;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    if (attempt > 1) await sleepMs(attempt === 2 ? 700 : 1800);
    try {
      await run();
      return;
    } catch (error) {
      const code = (error as { code?: string } | null)?.code || '';
      const message = error instanceof Error ? error.message : String(error);
      if (code === 'not-found' || /HTTP 404\b/.test(message)) return; // 이미 삭제됨
      lastError = error;
      if (!isRetryableDeleteError(error)) break;
    }
  }
  // Firestore 오류는 한국어 메시지로, 그 외(OneDrive 등)는 원래 사유를 그대로 올립니다.
  const code = (lastError as { code?: string } | null)?.code || '';
  if (code) {
    throw new Error(`${label} 실패: ${firestoreErrorMessage(lastError)} (${code})`);
  }
  throw lastError instanceof Error ? lastError : new Error(`${label} 실패: ${String(lastError)}`);
}

/** 노드 하나(본문+문서)를 영구 삭제합니다. 자손 처리는 호출 쪽에서 순서를 정합니다. */
async function deleteSingleNodePermanently(
  workspaceId: string,
  node: NasNode,
  githubConfig: GitHubStorageConfig | null,
  user: User,
  skipActivityLog: boolean
): Promise<void> {
  // 1) 파일 본문 삭제 (OneDrive 경로는 자체 재시도가 있고, R2/GitHub는 여기서 재시도)
  if (node.type === 'file' && isOneDriveNode(node)) {
    // 현재 저장 엔진이 바뀌었어도 기본 Worker가 OneDrive 항목을 삭제합니다.
    await deleteFileFromOneDrive(githubConfig, node.githubPath);
  } else if (node.type === 'file' && node.storageProvider === 'github' && (node.githubPath || '').startsWith('r2://')) {
    await deleteWithRetry('R2 파일 삭제', () =>
      deleteFileFromR2(isR2StorageConfig(githubConfig) ? githubConfig : null, node.githubPath)
    );
  } else if (node.type === 'file' && node.storageProvider === 'github' && githubConfig && node.githubPath && node.githubSha) {
    await deleteWithRetry('GitHub 파일 삭제', () =>
      deleteFileFromGitHub(githubConfig, node.githubPath, node.githubSha)
    );
  }

  if (node.type === 'file' && node.storageProvider === 'firebase_inline') {
    await deleteDoc(doc(db, 'workspaces', workspaceId, 'blobs', node.id)).catch(() => {});
  }

  // 2) 노드 문서 삭제 (일시 오류 재시도, 이미 없으면 성공)
  await deleteWithRetry('항목 삭제', () =>
    deleteDoc(doc(db, 'workspaces', workspaceId, 'nodes', node.id))
  );

  // 3) 카운터·활동 로그는 실패해도 삭제 자체를 실패로 만들지 않습니다.
  //    (예전에는 로그 실패가 삭제 실패로 보고돼, 실제로는 지워졌는데 오류가 떴습니다)
  if (node.type === 'file') {
    await updateDoc(doc(db, 'workspaces', workspaceId), {
      totalFiles: increment(-1),
      totalBytes: increment(-Math.max(0, node.size)),
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  }

  if (!skipActivityLog) {
    await logWorkspaceActivity(
      workspaceId,
      user,
      'delete',
      node.name,
      node.type === 'folder' ? '폴더 영구 삭제' : '파일 영구 삭제'
    ).catch((err) => console.warn('영구 삭제 활동 로그 실패:', node.id, err));
  }
}

export async function permanentlyDeleteNode(
  workspaceId: string,
  node: NasNode,
  githubConfig: GitHubStorageConfig | null,
  user: User,
  options?: { allNodes?: NasNode[]; skipActivityLog?: boolean }
): Promise<void> {
  // 폴더 영구 삭제: 삭제 시점의 전체 목록으로 자손을 다시 수집하고,
  // 파일 → 하위 폴더 → 폴더 순(깊은 곳부터)으로 지워 부분 실패 시 부모 없는 고아를 막습니다.
  if (node.type === 'folder') {
    let freshNodes: NasNode[] = options?.allNodes ?? [];
    try {
      freshNodes = await fetchAllNodes(workspaceId);
    } catch {
      // 최신 목록을 못 읽으면 전달받은 목록으로 진행합니다.
    }
    const descendants = collectDescendants(node.id, freshNodes);
    const byId = new Map(freshNodes.map((n) => [n.id, n]));
    const depthOf = (n: NasNode): number => {
      let depth = 0;
      let cursor: NasNode | undefined = n;
      const seen = new Set<string>();
      while (cursor && cursor.parentId && cursor.parentId !== 'root' && !seen.has(cursor.id)) {
        seen.add(cursor.id);
        depth += 1;
        cursor = byId.get(cursor.parentId);
      }
      return depth;
    };
    const ordered = [...descendants].sort((a, b) => {
      const byDepth = depthOf(b) - depthOf(a);
      if (byDepth !== 0) return byDepth;
      if (a.type !== b.type) return a.type === 'file' ? -1 : 1;
      return 0;
    });

    await deactivateShareLinksForNodes(workspaceId, [
      node.id,
      ...descendants.map((d) => d.id),
    ]);

    const failures: string[] = [];
    for (const [index, child] of ordered.entries()) {
      // 연속 삭제가 Graph 요청 제한(429)에 걸리지 않게 항목 사이에 짧게 쉽니다.
      if (index > 0) await sleepMs(120);
      try {
        await deleteSingleNodePermanently(workspaceId, child, githubConfig, user, true);
      } catch (err) {
        // 한 항목이 실패해도 나머지는 계속 지웁니다.
        failures.push(
          `'${child.name}': ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
    if (failures.length > 0) {
      throw new Error(
        `폴더 안 항목 ${failures.length}개를 지우지 못해 폴더를 그대로 두었습니다. (${failures[0]})`
      );
    }
  } else {
    await deactivateShareLinksForNodes(workspaceId, [node.id]);
  }

  await deleteSingleNodePermanently(
    workspaceId,
    node,
    githubConfig,
    user,
    Boolean(options?.skipActivityLog)
  );
}

export interface TrashCleanupResult {
  /** 영구 삭제한 최상위 항목 수 */
  deleted: number;
  /** 지우지 못한 최상위 항목 수 */
  failed: number;
  /** 실패한 항목별 사유 ('이름': 사유) */
  failureReasons: string[];
  /** 토스트에 보여줄 실패 사유 요약 (실패 없으면 빈 문자열) */
  failureSummary: string;
}

const EMPTY_TRASH_RESULT: TrashCleanupResult = {
  deleted: 0,
  failed: 0,
  failureReasons: [],
  failureSummary: '',
};

function summarizeTrashFailures(failureReasons: string[]): string {
  if (failureReasons.length === 0) return '';
  const first = failureReasons[0].slice(0, 180);
  return failureReasons.length > 1 ? `${first} 외 ${failureReasons.length - 1}건` : first;
}

async function deleteTrashRoots(
  workspaceId: string,
  roots: NasNode[],
  allNodes: NasNode[],
  githubConfig: GitHubStorageConfig | null,
  user: User
): Promise<TrashCleanupResult> {
  let deleted = 0;
  const failureReasons: string[] = [];
  for (const [index, node] of roots.entries()) {
    // 연속 삭제가 Graph 요청 제한(429)에 걸리지 않게 항목 사이에 짧게 쉽니다.
    if (index > 0) await sleepMs(120);
    try {
      await permanentlyDeleteNode(workspaceId, node, githubConfig, user, {
        allNodes,
        skipActivityLog: true,
      });
      deleted += 1;
    } catch (err) {
      // 한 항목이 실패해도 나머지 삭제는 계속합니다.
      const reason = err instanceof Error ? err.message : String(err);
      failureReasons.push(`'${node.name}': ${reason}`);
      console.warn('Trash permanent delete failed:', node.id, node.name, err);
    }
  }
  return {
    deleted,
    failed: failureReasons.length,
    failureReasons,
    failureSummary: summarizeTrashFailures(failureReasons),
  };
}

/**
 * 휴지통에서 30일이 지난 항목을 실제 저장소까지 영구 삭제합니다.
 * 워크스페이스를 열 때 / 휴지통에 들어갈 때 호출합니다.
 */
export async function purgeExpiredTrash(
  workspaceId: string,
  nodes: NasNode[],
  githubConfig: GitHubStorageConfig | null,
  user: User,
  now: number = Date.now()
): Promise<TrashCleanupResult> {
  const expired = nodes.filter((node) => node.isTrashed && isTrashExpired(node, now));
  if (expired.length === 0) return EMPTY_TRASH_RESULT;

  const expiredIds = new Set(expired.map((node) => node.id));
  const roots = pickTopLevelTrashNodes(expired, expiredIds);

  // 삭제 직전에 각 항목을 다시 읽어, 그 사이 복원됐거나 만료가 아니게 된 항목은 건너뜁니다.
  // (기기 시계가 앞선 경우의 오삭제와 동시 복원 경합을 줄입니다)
  const confirmedRoots: NasNode[] = [];
  for (const root of roots) {
    try {
      const snap = await getDoc(doc(db, 'workspaces', workspaceId, 'nodes', root.id));
      if (!snap.exists()) continue;
      const fresh = snap.data() as NasNode;
      if (fresh.isTrashed && isTrashExpired(fresh, now)) confirmedRoots.push(fresh);
    } catch (err) {
      console.warn('휴지통 자동 삭제 재확인 실패:', root.id, err);
    }
  }
  if (confirmedRoots.length === 0) return EMPTY_TRASH_RESULT;

  let freshNodes = nodes;
  try {
    freshNodes = await fetchAllNodes(workspaceId);
  } catch {
    // 최신 목록을 못 읽으면 전달받은 목록으로 진행합니다.
  }
  const result = await deleteTrashRoots(workspaceId, confirmedRoots, freshNodes, githubConfig, user);

  if (result.deleted > 0) {
    await logWorkspaceActivity(
      workspaceId,
      user,
      'delete',
      '휴지통 자동 정리',
      `30일이 지난 휴지통 항목 ${result.deleted}건을 자동 영구 삭제`
    );
  }
  return result;
}

/** 휴지통 비우기: 휴지통의 모든 항목을 즉시 영구 삭제합니다. */
export async function emptyTrash(
  workspaceId: string,
  nodes: NasNode[],
  githubConfig: GitHubStorageConfig | null,
  user: User
): Promise<TrashCleanupResult> {
  const trashed = nodes.filter((node) => node.isTrashed);
  if (trashed.length === 0) return EMPTY_TRASH_RESULT;

  const trashedIds = new Set(trashed.map((node) => node.id));
  const roots = pickTopLevelTrashNodes(trashed, trashedIds);
  const result = await deleteTrashRoots(workspaceId, roots, nodes, githubConfig, user);

  if (result.deleted > 0) {
    await logWorkspaceActivity(
      workspaceId,
      user,
      'delete',
      '휴지통 비우기',
      `휴지통 항목 ${result.deleted}건 즉시 영구 삭제`
    );
  }
  return result;
}

export async function fetchFileContent(
  workspaceId: string,
  node: NasNode,
  githubConfig: GitHubStorageConfig | null,
  options?: DownloadTransferOptions
): Promise<{ blob: Blob; objectUrl: string; textPreview: string | null }> {
  const blob = await fetchNasNodeBlob(workspaceId, node, githubConfig, options);

  const objectUrl = URL.createObjectURL(blob);
  let textPreview: string | null = null;
  if (isTextPreviewable(node.mimeType, node.name) && blob.size <= 350 * 1024) {
    textPreview = await blob.text();
  }
  return { blob, objectUrl, textPreview };
}

/**
 * 파일·폴더 노드의 본문을 Blob으로 가져옵니다. (미리보기 URL을 만들지 않습니다)
 * 폴더 통째로 ZIP 만들기처럼 여러 파일을 연속으로 읽을 때 사용합니다.
 */
export async function fetchNasNodeBlob(
  workspaceId: string,
  node: NasNode,
  githubConfig: GitHubStorageConfig | null,
  options?: DownloadTransferOptions
): Promise<Blob> {
  const signal = options?.signal;
  throwIfAborted(signal);
  let blob: Blob;

  if (node.storageProvider === 'github' && (node.githubPath || '').startsWith('onedrive://')) {
    // OneDrive·GitHub·R2 어느 엔진이 연결돼 있든 OneDrive 파일은 기본 Worker로 계속 열립니다.
    blob = await downloadFileFromOneDrive(githubConfig, node.githubPath, node.mimeType, options);
  } else if (node.storageProvider === 'github' && (node.githubPath || '').startsWith('r2://')) {
    // R2 호환: 저장 엔진을 OneDrive로 바꾼 뒤에도 DEFAULT_R2_WORKER_URL을 통해 기존 r2:// 파일을
    // 계속 다운로드·미리보기·삭제할 수 있도록 R2 설정이 없으면 기본 Worker를 사용합니다.
    blob = await downloadFileFromR2(
      isR2StorageConfig(githubConfig) ? githubConfig : null,
      node.githubPath,
      node.mimeType,
      options
    );
  } else if (node.storageProvider === 'github') {
    if (!githubConfig) {
      throw new Error('GitHub 저장소 연결 정보가 없습니다. 관리자에게 저장소 연동을 요청해 주세요.');
    }
    blob = await downloadFileFromGitHub(githubConfig, node.githubPath, node.githubSha, node.mimeType, options);
  } else if (node.storageProvider === 'firebase_inline') {
    const path = `workspaces/${workspaceId}/blobs/${node.id}`;
    let snap;
    try {
      snap = await getDoc(doc(db, 'workspaces', workspaceId, 'blobs', node.id));
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
    }
    throwIfAborted(signal);
    if (!snap.exists()) {
      throw new Error('저장된 파일 본문을 찾을 수 없습니다.');
    }
    const data = snap.data();
    blob = base64ToBlob(String(data.contentBase64 || ''), node.mimeType);
    throwIfAborted(signal);
    options?.onProgress?.(blob.size, blob.size);
  } else {
    throw new Error('외부 링크 항목은 새 탭에서 직접 열어주세요.');
  }

  throwIfAborted(signal);
  return blob;
}

export async function migrateInlineNodeToGitHub(
  workspaceId: string,
  node: NasNode,
  githubConfig: GitHubStorageConfig,
  user: User
): Promise<void> {
  if (node.storageProvider !== 'firebase_inline') return;
  const blobPath = `workspaces/${workspaceId}/blobs/${node.id}`;
  let snap;
  try {
    snap = await getDoc(doc(db, 'workspaces', workspaceId, 'blobs', node.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, blobPath);
  }
  if (!snap.exists()) throw new Error('마이그레이션할 원본 데이터가 없습니다.');
  const base64 = String(snap.data().contentBase64 || '');

  const ghResult = await uploadBase64ToGitHub(githubConfig, base64, node.name, node.id);

  const nodePath = `workspaces/${workspaceId}/nodes/${node.id}`;
  try {
    await updateDoc(doc(db, 'workspaces', workspaceId, 'nodes', node.id), {
      storageProvider: 'github',
      githubPath: truncate(ghResult.path, SCHEMA_LIMITS.GITHUB_PATH_MAX),
      githubSha: truncate(ghResult.sha, SCHEMA_LIMITS.GITHUB_SHA_MAX),
      githubRepo: truncate(ghResult.repo, SCHEMA_LIMITS.GITHUB_REPO_MAX),
      updatedBy: user.uid,
      updatedByName: safeDisplayName(user),
      updatedAt: serverTimestamp(),
    });
    await deleteDoc(doc(db, 'workspaces', workspaceId, 'blobs', node.id)).catch(() => {});
    await logWorkspaceActivity(workspaceId, user, 'connect_github', node.name, `GitHub(${ghResult.repo})로 저장소 이전 완료`);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, nodePath);
  }
}

export async function saveGitHubConfig(
  workspaceId: string,
  input: {
    owner: string;
    repo: string;
    branch: string;
    basePath: string;
    accessToken: string;
    repoPrivate: boolean;
    repoSizeKb: number;
  },
  user: User,
  hasExistingConfig: boolean
): Promise<void> {
  const path = `workspaces/${workspaceId}/storageConfig/github`;
  const owner = truncate(input.owner, SCHEMA_LIMITS.GITHUB_OWNER_MAX);
  const repo = truncate(input.repo, SCHEMA_LIMITS.GITHUB_OWNER_MAX);
  const branch = truncate(input.branch || 'main', SCHEMA_LIMITS.GITHUB_OWNER_MAX);
  const basePath = truncate(input.basePath.replace(/^\/+|\/+$/g, ''), 120);
  const accessToken = truncate(input.accessToken, SCHEMA_LIMITS.GITHUB_TOKEN_MAX);

  try {
    if (hasExistingConfig) {
      await updateDoc(doc(db, 'workspaces', workspaceId, 'storageConfig', 'github'), {
        owner,
        repo,
        branch,
        basePath,
        accessToken,
        repoPrivate: input.repoPrivate,
        repoSizeKb: input.repoSizeKb,
        updatedBy: user.uid,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'workspaces', workspaceId, 'storageConfig', 'github'), {
        provider: 'github',
        owner,
        repo,
        branch,
        basePath,
        accessToken,
        repoPrivate: input.repoPrivate,
        repoSizeKb: input.repoSizeKb,
        updatedBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await updateDoc(doc(db, 'workspaces', workspaceId), {
      storageMode: 'github',
      githubConnected: true,
      githubRepoLabel: truncate(`${owner}/${repo}`, SCHEMA_LIMITS.GITHUB_REPO_MAX),
      updatedAt: serverTimestamp(),
    });

    await logWorkspaceActivity(workspaceId, user, 'connect_github', `${owner}/${repo}`, `GitHub 저장소 연동 (${branch})`);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function disconnectGitHubConfig(workspaceId: string, user: User): Promise<void> {
  const path = `workspaces/${workspaceId}/storageConfig/github`;
  try {
    await deleteDoc(doc(db, 'workspaces', workspaceId, 'storageConfig', 'github'));
    await updateDoc(doc(db, 'workspaces', workspaceId), {
      storageMode: 'firebase_inline',
      githubConnected: false,
      githubRepoLabel: '',
      updatedAt: serverTimestamp(),
    });
    await logWorkspaceActivity(workspaceId, user, 'connect_github', 'GitHub 저장소', 'GitHub 저장소 연결 해제');
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveR2StorageConfig(
  workspaceId: string,
  input: { workerUrl: string; bucket: string },
  user: User,
  hasExistingConfig: boolean
): Promise<void> {
  const path = `workspaces/${workspaceId}/storageConfig/github`;
  const workerUrl = truncate(input.workerUrl || DEFAULT_R2_WORKER_URL, 300);
  const bucket = truncate(input.bucket || DEFAULT_R2_BUCKET, SCHEMA_LIMITS.GITHUB_OWNER_MAX) || DEFAULT_R2_BUCKET;

  try {
    if (hasExistingConfig) {
      await updateDoc(doc(db, 'workspaces', workspaceId, 'storageConfig', 'github'), {
        provider: 'github',
        owner: R2_CONFIG_MARKER,
        repo: bucket,
        branch: R2_REGION,
        basePath: 'ws',
        accessToken: workerUrl,
        repoPrivate: true,
        repoSizeKb: 0,
        updatedBy: user.uid,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'workspaces', workspaceId, 'storageConfig', 'github'), {
        provider: 'github',
        owner: R2_CONFIG_MARKER,
        repo: bucket,
        branch: R2_REGION,
        basePath: 'ws',
        accessToken: workerUrl,
        repoPrivate: true,
        repoSizeKb: 0,
        updatedBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await updateDoc(doc(db, 'workspaces', workspaceId), {
      storageMode: 'github',
      githubConnected: true,
      githubRepoLabel: truncate(`R2 · ${bucket}`, SCHEMA_LIMITS.GITHUB_REPO_MAX),
      updatedAt: serverTimestamp(),
    });

    await logWorkspaceActivity(workspaceId, user, 'connect_github', `Cloudflare R2 · ${bucket}`, 'R2 저장소 연동');
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function disconnectR2StorageConfig(workspaceId: string, user: User): Promise<void> {
  const path = `workspaces/${workspaceId}/storageConfig/github`;
  try {
    await deleteDoc(doc(db, 'workspaces', workspaceId, 'storageConfig', 'github'));
    await updateDoc(doc(db, 'workspaces', workspaceId), {
      storageMode: 'firebase_inline',
      githubConnected: false,
      githubRepoLabel: '',
      updatedAt: serverTimestamp(),
    });
    await logWorkspaceActivity(workspaceId, user, 'connect_github', 'Cloudflare R2', 'R2 저장소 연결 해제');
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveOneDriveStorageConfig(
  workspaceId: string,
  input: { workerUrl: string; rootFolder: string },
  user: User,
  hasExistingConfig: boolean
): Promise<void> {
  const path = `workspaces/${workspaceId}/storageConfig/github`;
  const workerUrl = truncate(input.workerUrl || DEFAULT_ONEDRIVE_WORKER_URL, 300);
  const rootFolder =
    truncate(input.rootFolder || DEFAULT_ONEDRIVE_ROOT_FOLDER, SCHEMA_LIMITS.GITHUB_OWNER_MAX) ||
    DEFAULT_ONEDRIVE_ROOT_FOLDER;

  try {
    if (hasExistingConfig) {
      await updateDoc(doc(db, 'workspaces', workspaceId, 'storageConfig', 'github'), {
        provider: 'github',
        owner: ONEDRIVE_CONFIG_MARKER,
        repo: rootFolder,
        branch: ONEDRIVE_REGION,
        basePath: 'ws',
        accessToken: workerUrl,
        repoPrivate: true,
        repoSizeKb: 0,
        updatedBy: user.uid,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'workspaces', workspaceId, 'storageConfig', 'github'), {
        provider: 'github',
        owner: ONEDRIVE_CONFIG_MARKER,
        repo: rootFolder,
        branch: ONEDRIVE_REGION,
        basePath: 'ws',
        accessToken: workerUrl,
        repoPrivate: true,
        repoSizeKb: 0,
        updatedBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await updateDoc(doc(db, 'workspaces', workspaceId), {
      storageMode: 'github',
      githubConnected: true,
      githubRepoLabel: truncate(`OneDrive · ${rootFolder}`, SCHEMA_LIMITS.GITHUB_REPO_MAX),
      updatedAt: serverTimestamp(),
    });

    await logWorkspaceActivity(
      workspaceId,
      user,
      'connect_github',
      `Microsoft OneDrive · ${rootFolder}`,
      'OneDrive 저장소 연동'
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function disconnectOneDriveStorageConfig(workspaceId: string, user: User): Promise<void> {
  const path = `workspaces/${workspaceId}/storageConfig/github`;
  try {
    await deleteDoc(doc(db, 'workspaces', workspaceId, 'storageConfig', 'github'));
    await updateDoc(doc(db, 'workspaces', workspaceId), {
      storageMode: 'firebase_inline',
      githubConnected: false,
      githubRepoLabel: '',
      updatedAt: serverTimestamp(),
    });
    await logWorkspaceActivity(workspaceId, user, 'connect_github', 'Microsoft OneDrive', 'OneDrive 저장소 연결 해제');
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createInviteCode(
  workspace: Workspace,
  role: 'admin' | 'editor' | 'viewer',
  user: User
): Promise<string> {
  const code = generateInviteCode();
  const path = `workspaceInvites/${code}`;
  const payload = {
    code,
    workspaceId: workspace.id,
    workspaceName: truncate(workspace.name, SCHEMA_LIMITS.WORKSPACE_NAME_MAX),
    role,
    createdBy: user.uid,
    active: true,
    expiresAt: Timestamp.fromMillis(Date.now() + 7 * 24 * 60 * 60 * 1000),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'workspaceInvites', code), payload);
    batch.set(doc(db, 'workspaces', workspace.id, 'invites', code), payload);
    await batch.commit();
    return code;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function toggleInviteCode(
  workspaceId: string,
  code: string,
  active: boolean
): Promise<void> {
  const path = `workspaceInvites/${code}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'workspaceInvites', code), {
      active,
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'workspaces', workspaceId, 'invites', code), {
      active,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteInviteCode(workspaceId: string, code: string): Promise<void> {
  const path = `workspaceInvites/${code}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'workspaceInvites', code));
    batch.delete(doc(db, 'workspaces', workspaceId, 'invites', code));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function updateMemberRole(
  workspaceId: string,
  memberUid: string,
  role: 'admin' | 'editor' | 'viewer',
  department: string
): Promise<void> {
  const path = `workspaces/${workspaceId}/members/${memberUid}`;
  try {
    await updateDoc(doc(db, 'workspaces', workspaceId, 'members', memberUid), {
      role,
      department: truncate(department, SCHEMA_LIMITS.DEPARTMENT_MAX),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/**
 * 로그인한 팀원이 자기 자신의 호칭을 바꿉니다.
 * (회원 문서의 department 필드 — Firestore 규칙상 본인은 role을 바꾸지 않는 선에서
 *  displayName·photoURL·department·updatedAt만 갱신할 수 있습니다.)
 */
export async function updateMyNickname(
  workspaceId: string,
  uid: string,
  nickname: string
): Promise<string> {
  const clean = truncate(nickname, SCHEMA_LIMITS.NICKNAME_MAX);
  if (!clean || clean === DEFAULT_NICKNAME_PLACEHOLDER) {
    throw new Error('호칭을 입력해 주세요.');
  }
  const path = `workspaces/${workspaceId}/members/${uid}`;
  try {
    await updateDoc(doc(db, 'workspaces', workspaceId, 'members', uid), {
      department: clean,
      updatedAt: serverTimestamp(),
    });
    return clean;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/**
 * 워크스페이스 관리자가 다른 팀원(소유자 제외)의 호칭을 바꿉니다.
 * (배포된 Firestore 규칙의 "Workspace Admin updates member role/department" 분기를 그대로 이용합니다.
 *  role은 기존 값 그대로 넘겨 권한이 바뀌지 않게 합니다.)
 */
export async function updateMemberNickname(
  workspaceId: string,
  memberUid: string,
  role: 'admin' | 'editor' | 'viewer',
  nickname: string
): Promise<string> {
  const clean = truncate(nickname, SCHEMA_LIMITS.NICKNAME_MAX);
  if (!clean || clean === DEFAULT_NICKNAME_PLACEHOLDER) {
    throw new Error('호칭을 입력해 주세요.');
  }
  const path = `workspaces/${workspaceId}/members/${memberUid}`;
  try {
    await updateDoc(doc(db, 'workspaces', workspaceId, 'members', memberUid), {
      role,
      department: clean,
      updatedAt: serverTimestamp(),
    });
    return clean;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function removeMember(workspaceId: string, memberUid: string): Promise<void> {
  const path = `workspaces/${workspaceId}/members/${memberUid}`;
  try {
    await deleteDoc(doc(db, 'workspaces', workspaceId, 'members', memberUid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createShareLink(
  workspaceId: string,
  node: NasNode,
  user: User
): Promise<string> {
  if (node.type !== 'file' || node.storageProvider === 'none') {
    throw new Error('파일만 공유 링크를 생성할 수 있습니다.');
  }
  const shareId = generateSafeId('shr');
  const path = `workspaces/${workspaceId}/shares/${shareId}`;
  try {
    await setDoc(doc(db, 'workspaces', workspaceId, 'shares', shareId), {
      id: shareId,
      workspaceId,
      nodeId: node.id,
      fileName: truncate(node.name, SCHEMA_LIMITS.NODE_NAME_MAX),
      fileSize: node.size,
      mimeType: truncate(node.mimeType, SCHEMA_LIMITS.MIME_TYPE_MAX),
      storageProvider: node.storageProvider,
      externalUrl: truncate(node.externalUrl, SCHEMA_LIMITS.EXTERNAL_URL_MAX),
      createdBy: user.uid,
      createdByName: safeDisplayName(user),
      active: true,
      expiresAt: Timestamp.fromMillis(Date.now() + 30 * 24 * 60 * 60 * 1000),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logWorkspaceActivity(workspaceId, user, 'share', node.name, '공유 링크 생성 (30일 후 만료)');
    return shareId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function toggleShareLink(
  workspaceId: string,
  shareId: string,
  active: boolean
): Promise<void> {
  const path = `workspaces/${workspaceId}/shares/${shareId}`;
  try {
    await updateDoc(doc(db, 'workspaces', workspaceId, 'shares', shareId), {
      active,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteShareLink(workspaceId: string, shareId: string): Promise<void> {
  const path = `workspaces/${workspaceId}/shares/${shareId}`;
  try {
    await deleteDoc(doc(db, 'workspaces', workspaceId, 'shares', shareId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function fetchSharedLinkDetail(
  workspaceId: string,
  shareId: string
): Promise<ShareLink | null> {
  const path = `workspaces/${workspaceId}/shares/${shareId}`;
  try {
    const snap = await getDoc(doc(db, 'workspaces', workspaceId, 'shares', shareId));
    if (!snap.exists()) return null;
    return snap.data() as ShareLink;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function addFileComment(
  workspaceId: string,
  nodeId: string,
  body: string,
  user: User
): Promise<void> {
  const cleanBody = truncate(body, SCHEMA_LIMITS.COMMENT_BODY_MAX);
  if (!cleanBody) return;
  const commentId = generateSafeId('cmt');
  const path = `workspaces/${workspaceId}/nodes/${nodeId}/comments/${commentId}`;
  try {
    await setDoc(doc(db, 'workspaces', workspaceId, 'nodes', nodeId, 'comments', commentId), {
      nodeId,
      workspaceId,
      authorId: user.uid,
      authorName: safeDisplayName(user),
      authorPhoto: safePhotoURL(user),
      body: cleanBody,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteFileComment(
  workspaceId: string,
  nodeId: string,
  commentId: string
): Promise<void> {
  const path = `workspaces/${workspaceId}/nodes/${nodeId}/comments/${commentId}`;
  try {
    await deleteDoc(doc(db, 'workspaces', workspaceId, 'nodes', nodeId, 'comments', commentId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function listWorkspaceInvites(workspaceId: string): Promise<WorkspaceInvite[]> {
  const path = `workspaces/${workspaceId}/invites`;
  try {
    const q = query(
      collection(db, 'workspaces', workspaceId, 'invites'),
      where('workspaceId', '==', workspaceId),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as WorkspaceInvite);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function updateWorkspaceMeta(
  workspaceId: string,
  name: string,
  description: string
): Promise<void> {
  const path = `workspaces/${workspaceId}`;
  try {
    await updateDoc(doc(db, 'workspaces', workspaceId), {
      name: truncate(name, SCHEMA_LIMITS.WORKSPACE_NAME_MAX) || '사내 공용 NAS',
      description: truncate(description, SCHEMA_LIMITS.WORKSPACE_DESC_MAX),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
