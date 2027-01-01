import {
  getDoc as firestoreGetDoc,
  getDocs as firestoreGetDocs,
  onSnapshot as firestoreOnSnapshot,
  type DocumentData,
  type DocumentReference,
  type DocumentSnapshot,
  type FirestoreError,
  type Query,
  type QuerySnapshot,
  type Unsubscribe,
} from 'firebase/firestore';

/**
 * Firestore 일일 읽기 한도 추정 게이지
 * ------------------------------------------------------------------
 * 무료(Spark) 한도는 하루 문서 읽기 50,000번이고, 미국 태평양 시간
 * 자정에 초기화됩니다(한국 시간 오후 4~5시쯤).
 *
 * 실제 사용량은 Firebase 콘솔에서만 볼 수 있어, 이 앱이 서버에서
 * 읽어온 문서 수를 이 기기(localStorage)에 세어 추정으로 보여줍니다.
 * 다른 기기·다른 멤버·서버(Worker)가 읽은 것은 들어가지 않으므로
 * 실제보다 적게 나올 수 있습니다. 그래서 화면에도 "추정"이라고
 * 적습니다.
 *
 * 세는 법(과금 방식에 맞춘 근사):
 * - 실시간 구독(onSnapshot): 캐시가 아닌 서버 스냅샷에서 바뀐
 *   문서 수(docChanges)만큼. 처음 열 때 결과 전체가 한 번에
 *   들어오고, 그 뒤에는 바뀐 문서만 셉니다. 빈 결과는 1번.
 * - getDocs: 받아온 문서 수(빈 결과는 1번), getDoc: 1번.
 * - 캐시에서 온 결과(metadata.fromCache)는 서버 읽기가 아니라
 *   세지 않습니다.
 */

export const DAILY_READ_LIMIT = 50000;
export const READ_QUOTA_WARN_RATIO = 0.8;

const STORAGE_KEY = 'nas-read-quota-v1';

/** 한도가 초기화되는 기준(태평양 시간)의 날짜 키. 예: '2027-01-01' */
export function quotaDayKey(now: Date = new Date()): string {
  // en-CA 로케일은 YYYY-MM-DD 형식으로 나옵니다.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function readQuotaPercent(count: number): number {
  if (!Number.isFinite(count) || count <= 0) return 0;
  return (count / DAILY_READ_LIMIT) * 100;
}

export function isReadQuotaWarning(count: number): boolean {
  return count >= DAILY_READ_LIMIT * READ_QUOTA_WARN_RATIO;
}

interface SnapshotLike {
  metadata?: { fromCache?: boolean };
  size?: number;
  docChanges?: () => unknown[];
}

/** 스냅샷 하나가 서버 읽기 몇 번으로 추정되는지. 캐시 결과는 0. */
export function snapshotReadEstimate(snap: SnapshotLike): number {
  if (snap.metadata?.fromCache) return 0;
  if (typeof snap.docChanges === 'function') {
    const changed = snap.docChanges().length;
    if (changed > 0) return changed;
    // 바뀐 게 없어도 빈 결과 조회는 1번으로 셉니다.
    return snap.size === 0 ? 1 : 0;
  }
  return 1;
}

interface StoredQuota {
  day: string;
  count: number;
}

let memoryFallback: StoredQuota | null = null;
const listeners = new Set<(count: number) => void>();

function readStored(): StoredQuota {
  const today = quotaDayKey();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredQuota>;
      if (parsed.day === today && typeof parsed.count === 'number' && parsed.count >= 0) {
        return { day: today, count: Math.floor(parsed.count) };
      }
    }
  } catch {
    if (memoryFallback?.day === today) return memoryFallback;
  }
  return { day: today, count: 0 };
}

function writeStored(value: StoredQuota) {
  memoryFallback = value;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
  } catch {
    // 저장소를 못 쓰는 브라우저는 메모리 값만으로 진행합니다.
  }
}

export function getEstimatedReadsToday(): number {
  return readStored().count;
}

export function recordEstimatedReads(n: number): number {
  if (!Number.isFinite(n) || n <= 0) return getEstimatedReadsToday();
  const current = readStored();
  const next = { day: current.day, count: current.count + Math.floor(n) };
  writeStored(next);
  listeners.forEach((listener) => listener(next.count));
  return next.count;
}

/** 추정 횟수가 바뀔 때(다른 탭 포함) 알려줍니다. */
export function subscribeEstimatedReads(listener: (count: number) => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) listener(getEstimatedReadsToday());
  };
  try {
    window.addEventListener('storage', onStorage);
  } catch {
    // 브라우저가 아닌 환경에서는 무시합니다.
  }
  return () => {
    listeners.delete(listener);
    try {
      window.removeEventListener('storage', onStorage);
    } catch {
      // 무시
    }
  };
}

// ── 읽기 횟수를 세는 Firestore 래퍼 ─────────────────────────────
// 기존 호출부는 import 경로만 이 파일로 바꾸면 그대로 동작합니다.

export function onSnapshot<T extends DocumentData>(
  reference: DocumentReference<T>,
  onNext: (snap: DocumentSnapshot<T>) => void,
  onError?: (error: FirestoreError) => void
): Unsubscribe;
export function onSnapshot<T extends DocumentData>(
  query: Query<T>,
  onNext: (snap: QuerySnapshot<T>) => void,
  onError?: (error: FirestoreError) => void
): Unsubscribe;
export function onSnapshot(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  reference: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onNext: (snap: any) => void,
  onError?: (error: FirestoreError) => void
): Unsubscribe {
  const wrapped = (snap: DocumentSnapshot | QuerySnapshot) => {
    recordEstimatedReads(snapshotReadEstimate(snap as SnapshotLike));
    onNext(snap);
  };
  // 문서/쿼리 오버로드를 하나로 합쳐 호출합니다.
  return (firestoreOnSnapshot as (...args: unknown[]) => Unsubscribe)(
    reference,
    wrapped,
    onError
  );
}

export async function getDoc<T extends DocumentData>(
  reference: DocumentReference<T>
): Promise<DocumentSnapshot<T>> {
  const snap = await firestoreGetDoc(reference);
  recordEstimatedReads(snapshotReadEstimate(snap as SnapshotLike));
  return snap;
}

export async function getDocs<T extends DocumentData>(
  query: Query<T>
): Promise<QuerySnapshot<T>> {
  const snap = await firestoreGetDocs(query);
  if (!snap.metadata.fromCache) {
    recordEstimatedReads(Math.max(1, snap.size));
  }
  return snap;
}
