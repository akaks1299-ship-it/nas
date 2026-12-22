import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, getRedirectResult, signInWithPopup, signInWithRedirect, signOut } from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
// 오프라인에서도 목록을 볼 수 있도록 영속 캐시를 켭니다. (지원하지 않는 환경이면 기본 캐시로 폴백)
function createDb() {
  try {
    return initializeFirestore(
      app,
      {
        localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
      },
      firebaseConfig.firestoreDatabaseId
    );
  } catch (err) {
    console.warn('Firestore 영속 캐시를 켜지 못해 기본 캐시로 진행합니다:', err);
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
}
export const db = createDb();
export const auth = getAuth(app);

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export async function signInWithGooglePopup() {
  try {
    return await signInWithPopup(auth, googleProvider);
  } catch (err) {
    const code = (err as { code?: string } | null)?.code || '';
    // 팝업이 차단된 환경(사내 브라우저·모바일 웹뷰 등)에서는 같은 화면에서 이동하는 리다이렉트 방식으로 재시도합니다.
    if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
      await signInWithRedirect(auth, googleProvider);
      return null;
    }
    throw err;
  }
}

const REDIRECT_FLAG = 'teamvault:auth-redirect-pending';

/** 팝업을 쓸 수 없는 환경(사내망·웹뷰 등)을 위한 같은 화면 이동 방식 로그인 */
export async function signInWithGoogleRedirect() {
  try {
    window.localStorage.setItem(REDIRECT_FLAG, '1');
  } catch {
    // 저장소를 못 쓰는 브라우저는 그냥 진행합니다.
  }
  return signInWithRedirect(auth, googleProvider);
}

/**
 * 리다이렉트 로그인으로 돌아온 경우에만 결과를 정리합니다.
 * (리다이렉트를 시작한 적이 없으면 호출하지 않아, 인증 초기화가 붙잡히는 일을 막습니다)
 */
export async function completeRedirectSignIn(): Promise<void> {
  let pending = false;
  try {
    pending = window.localStorage.getItem(REDIRECT_FLAG) === '1';
    if (pending) window.localStorage.removeItem(REDIRECT_FLAG);
  } catch {
    return;
  }
  if (!pending) return;
  try {
    await getRedirectResult(auth);
  } catch (err) {
    console.warn('Redirect sign-in result:', err);
  }
}

export async function signOutUser() {
  return signOut(auth);
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

/** Firestore 오류를 사용자에게 보여줄 한국어 메시지로 바꿉니다. (이메일 등 개인정보는 넣지 않습니다) */
export function firestoreErrorMessage(error: unknown): string {
  const code = (error as { code?: string } | null)?.code || '';
  switch (code) {
    case 'permission-denied':
      return '권한이 없어 처리하지 못했습니다. 관리자에게 권한을 확인해 주세요.';
    case 'unauthenticated':
      return '로그인이 만료되었습니다. 다시 로그인해 주세요.';
    case 'unavailable':
    case 'deadline-exceeded':
      return '서버에 연결할 수 없습니다. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.';
    case 'resource-exhausted':
      return '서버 사용 한도를 초과했습니다. 잠시 후 다시 시도해 주세요.';
    case 'not-found':
      return '항목을 찾을 수 없습니다. 이미 삭제되었을 수 있습니다.';
    case 'already-exists':
      return '이미 존재하는 항목입니다.';
    case 'failed-precondition':
      return '현재 상태에서는 처리할 수 없습니다. 새로고침 후 다시 시도해 주세요.';
    case 'cancelled':
    case 'aborted':
      return '작업이 중단되었습니다. 다시 시도해 주세요.';
    default:
      return '처리 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.';
  }
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  // 자세한 내용은 콘솔에만 남기고(개인정보 제외), 사용자에게는 한국어 메시지만 던집니다.
  console.error('Firestore Error:', {
    operationType,
    path,
    code: (error as { code?: string } | null)?.code || '',
    message: error instanceof Error ? error.message : String(error),
  });
  throw new Error(firestoreErrorMessage(error));
}
