import type { User } from 'firebase/auth';
import { deleteDoc, doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from './firebase';
import { resolveOneDriveWorkerUrl } from './onedriveStorage';
import type { GitHubStorageConfig } from '../types/nas';

/**
 * 업로드 푸시 알림(Web Push) 클라이언트
 * ------------------------------------------------------------------
 * 누가 파일을 올리면 다른 멤버 기기로 알림이 갑니다.
 *   · 구독: 이 기기의 PushSubscription을 Firestore
 *     workspaces/{wsId}/pushSubscriptions/{uid}_{기기해시} 문서에 저장합니다.
 *   · 발송: 업로드한 사람의 앱이 Worker(POST /push/notify)를 호출하고,
 *     Worker가 본인을 제외한 구독 기기로 Web Push를 보냅니다.
 *   · VAPID 공개키는 여기와 worker/worker.js에 같은 상수로 들어 있습니다.
 *     개인키는 Worker 비밀 변수 VAPID_PRIVATE_KEY에만 있습니다.
 *   · iOS는 홈 화면에 설치한 PWA에서만 푸시가 동작합니다(사파리 탭 불가).
 */

export const VAPID_PUBLIC_KEY =
  'BA9PFePzpml2GlDBo7lQFlC_l4N4rP90-Int8ov7Ct75QgQ6anww1b6ecu48tIspbCEAKX16ubaWyLcImtHxy1U';

// 이 기기에서 알림을 켠 워크스페이스 목록. 브라우저 구독은 기기당 하나라
// 한 워크스페이스에서 꺼도 다른 워크스페이스 구독이 남아 있으면 해지하지 않습니다.
const ENABLED_WORKSPACES_KEY = 'nas-push-enabled-workspaces';

export type PushToggleState =
  | 'unsupported' // 이 브라우저는 Web Push 미지원
  | 'ios-needs-install' // iOS 사파리 탭 — 홈 화면 설치 필요
  | 'denied' // 알림 권한 차단됨
  | 'on'
  | 'off';

function isIosDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  // iPadOS는 데스크톱 사파리로 위장하므로 터치 포인트로 함께 판별합니다.
  return /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
}

function isStandaloneApp(): boolean {
  if (typeof window === 'undefined') return false;
  const standalone = window.matchMedia?.('(display-mode: standalone)').matches ?? false;
  const iosStandalone =
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
  return standalone || iosStandalone;
}

export function isPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

function readEnabledWorkspaces(): string[] {
  try {
    const raw = window.localStorage.getItem(ENABLED_WORKSPACES_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

function writeEnabledWorkspaces(ids: string[]): void {
  try {
    window.localStorage.setItem(ENABLED_WORKSPACES_KEY, JSON.stringify(ids));
  } catch {
    // 저장소를 못 쓰는 브라우저는 그냥 진행합니다.
  }
}

function urlBase64ToUint8Array(base64Url: string): Uint8Array {
  const padding = '='.repeat((4 - (base64Url.length % 4)) % 4);
  const base64 = (base64Url + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) output[i] = raw.charCodeAt(i);
  return output;
}

function arrayBufferToBase64Url(buffer: ArrayBuffer | null): string {
  if (!buffer) return '';
  const bytes = new Uint8Array(buffer);
  let binary = '';
  bytes.forEach((b) => {
    binary += String.fromCharCode(b);
  });
  return window.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function subscriptionDocId(uid: string, endpoint: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint));
  const hex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `${uid}_${hex.slice(0, 16)}`;
}

async function getServiceWorkerRegistration(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration('/nas/');
  if (existing) return existing;
  return navigator.serviceWorker.register('/nas/sw.js', { scope: '/nas/' });
}

async function saveSubscription(
  workspaceId: string,
  uid: string,
  subscription: PushSubscription
): Promise<void> {
  const endpoint = subscription.endpoint;
  const p256dh = arrayBufferToBase64Url(subscription.getKey('p256dh'));
  const authKey = arrayBufferToBase64Url(subscription.getKey('auth'));
  if (!endpoint || !p256dh || !authKey) {
    throw new Error('알림 구독 정보를 만들지 못했습니다.');
  }
  const docId = await subscriptionDocId(uid, endpoint);
  const ref = doc(db, 'workspaces', workspaceId, 'pushSubscriptions', docId);
  // 규칙이 createdAt 보존을 요구하므로 기존 문서를 먼저 확인합니다.
  const existing = await getDoc(ref).catch(() => null);
  await setDoc(ref, {
    uid,
    workspaceId,
    endpoint,
    p256dh,
    auth: authKey,
    userAgent: (navigator.userAgent || '').slice(0, 300),
    createdAt: existing?.exists() ? existing.data().createdAt : serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

/** 현재 기기·워크스페이스 기준 알림 토글 상태를 조회합니다. */
export async function getPushToggleState(
  workspaceId: string,
  uid: string
): Promise<PushToggleState> {
  if (isIosDevice() && !isStandaloneApp()) return 'ios-needs-install';
  if (!isPushSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  try {
    const registration = await navigator.serviceWorker.getRegistration('/nas/');
    const subscription = await registration?.pushManager.getSubscription();
    if (!subscription) return 'off';
    const docId = await subscriptionDocId(uid, subscription.endpoint);
    const snap = await getDoc(doc(db, 'workspaces', workspaceId, 'pushSubscriptions', docId));
    return snap.exists() ? 'on' : 'off';
  } catch {
    return 'off';
  }
}

/**
 * 알림을 켭니다. 권한 요청 → 구독 → Firestore 저장.
 * 사용자 클릭 핸들러 안에서 호출해야 권한 창이 뜹니다(특히 iOS).
 */
export async function enablePushNotifications(
  workspaceId: string,
  uid: string
): Promise<PushToggleState> {
  if (isIosDevice() && !isStandaloneApp()) return 'ios-needs-install';
  if (!isPushSupported()) return 'unsupported';
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission === 'denied' ? 'denied' : 'off';

  const registration = await getServiceWorkerRegistration();
  await navigator.serviceWorker.ready;
  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY) as BufferSource,
    });
  }
  await saveSubscription(workspaceId, uid, subscription);
  const enabled = readEnabledWorkspaces();
  if (!enabled.includes(workspaceId)) writeEnabledWorkspaces([...enabled, workspaceId]);
  return 'on';
}

/** 알림을 끕니다. 이 워크스페이스 구독 문서를 지우고, 남은 워크스페이스가 없으면 브라우저 구독도 해지합니다. */
export async function disablePushNotifications(
  workspaceId: string,
  uid: string
): Promise<PushToggleState> {
  const registration = await navigator.serviceWorker
    .getRegistration('/nas/')
    .catch(() => undefined);
  const subscription = await registration?.pushManager.getSubscription().catch(() => null);
  if (subscription) {
    const docId = await subscriptionDocId(uid, subscription.endpoint);
    await deleteDoc(doc(db, 'workspaces', workspaceId, 'pushSubscriptions', docId)).catch(
      () => undefined
    );
  }
  const remaining = readEnabledWorkspaces().filter((id) => id !== workspaceId);
  writeEnabledWorkspaces(remaining);
  if (subscription && remaining.length === 0) {
    await subscription.unsubscribe().catch(() => false);
  }
  return 'off';
}

/**
 * 구독 엔드포인트가 교체된 경우(pushsubscriptionchange 등) Firestore 문서를
 * 현재 구독으로 다시 맞춰 둡니다. 알림을 켠 적 있는 워크스페이스에서만 동작합니다.
 */
export async function syncPushSubscription(workspaceId: string, uid: string): Promise<void> {
  if (!isPushSupported() || Notification.permission !== 'granted') return;
  if (!readEnabledWorkspaces().includes(workspaceId)) return;
  try {
    const registration = await getServiceWorkerRegistration();
    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY) as BufferSource,
      });
    }
    await saveSubscription(workspaceId, uid, subscription);
  } catch (err) {
    console.warn('알림 구독 동기화 실패:', err);
  }
}

/* ------------------------- 업로드 알림 발송 ------------------------- */

interface PendingNotify {
  workspaceId: string;
  user: User;
  uploaderName: string;
  count: number;
  firstFileName: string;
  workerUrl: string;
  timer: number;
}

// 폴더 업로드처럼 여러 번 나뉘어 올라가도 알림은 한 번만 가게 잠시 모읍니다.
const pendingNotifies = new Map<string, PendingNotify>();
const NOTIFY_COALESCE_MS = 3000;

async function sendUploadNotify(pending: PendingNotify): Promise<void> {
  try {
    const token = await pending.user.getIdToken();
    await fetch(`${pending.workerUrl}/push/notify`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'X-Workspace-Id': pending.workspaceId,
      },
      body: JSON.stringify({
        uploaderName: pending.uploaderName,
        count: pending.count,
        fileName: pending.count === 1 ? pending.firstFileName : '',
      }),
    });
  } catch (err) {
    // 알림 실패가 업로드 결과에 영향을 주면 안 됩니다.
    console.warn('업로드 알림 발송 실패:', err);
  }
}

/**
 * 업로드 성공 후 호출합니다. 실패해도 업로드에 영향이 없습니다.
 * 짧은 시간 안의 연속 업로드(폴더 업로드 등)는 하나로 묶어 보냅니다.
 */
export function notifyUploadPush(params: {
  workspaceId: string;
  user: User;
  uploaderName: string;
  uploadedCount: number;
  firstFileName?: string;
  storageConfig?: GitHubStorageConfig | null;
}): void {
  const { workspaceId, user, uploadedCount } = params;
  if (!workspaceId || uploadedCount <= 0) return;
  const workerUrl = resolveOneDriveWorkerUrl(params.storageConfig);
  const existing = pendingNotifies.get(workspaceId);
  if (existing) {
    window.clearTimeout(existing.timer);
    existing.count += uploadedCount;
    existing.user = user;
    existing.uploaderName = params.uploaderName;
    existing.workerUrl = workerUrl;
    existing.timer = window.setTimeout(() => {
      pendingNotifies.delete(workspaceId);
      void sendUploadNotify(existing);
    }, NOTIFY_COALESCE_MS);
    return;
  }
  const pending: PendingNotify = {
    workspaceId,
    user,
    uploaderName: params.uploaderName,
    count: uploadedCount,
    firstFileName: params.firstFileName || '',
    workerUrl,
    timer: 0,
  };
  pending.timer = window.setTimeout(() => {
    pendingNotifies.delete(workspaceId);
    void sendUploadNotify(pending);
  }, NOTIFY_COALESCE_MS);
  pendingNotifies.set(workspaceId, pending);
}
