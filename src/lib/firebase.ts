import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, getRedirectResult, signInWithPopup, signInWithRedirect, signOut } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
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

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();
