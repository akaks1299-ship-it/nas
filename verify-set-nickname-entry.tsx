// 임시 검증 도구: 로그인된 본인(소유자)의 회원 문서 호칭(department)을 '구성원' ↔ 원래 값으로
// 잠깐 바꿔 강제 호칭 설정 모달을 실제 앱에서 확인하기 위한 페이지입니다. 검증 후 삭제합니다.
import { onAuthStateChanged, type User } from 'firebase/auth';
import { collection, doc, getDocs, limit, query, serverTimestamp, updateDoc, where } from 'firebase/firestore';
import { auth, db } from './src/lib/firebase';

const statusEl = document.getElementById('status')!;
const buttonsEl = document.getElementById('buttons')!;

let currentUser: User | null = null;
let workspaceId = '';
let originalDept = '';
let memberRef: ReturnType<typeof doc> | null = null;

function setStatus(msg: string) {
  statusEl.textContent = msg;
}

function renderButtons() {
  buttonsEl.innerHTML = '';
  const btn1 = document.createElement('button');
  btn1.textContent = "호칭을 '구성원'으로 변경 (강제 모달 테스트)";
  btn1.onclick = async () => {
    if (!memberRef) return;
    await updateDoc(memberRef, { department: '구성원', updatedAt: serverTimestamp() }).catch((e) => setStatus('오류: ' + String(e)));
    setStatus("department = '구성원' 으로 변경됨. 이제 라이브 앱을 새로고침하세요.");
  };
  const btn2 = document.createElement('button');
  btn2.textContent = `원래 호칭('${originalDept}')으로 복원`;
  btn2.onclick = async () => {
    if (!memberRef) return;
    await updateDoc(memberRef, { department: originalDept, updatedAt: serverTimestamp() }).catch((e) => setStatus('오류: ' + String(e)));
    setStatus(`department = '${originalDept}' 로 복원됨.`);
  };
  buttonsEl.append(btn1, btn2);
}

onAuthStateChanged(auth, async (user) => {
  if (!user) {
    setStatus('로그인되지 않음 — 이 브라우저에서 앱에 로그인한 상태여야 합니다.');
    return;
  }
  currentUser = user;
  try {
    const memSnap = await getDocs(
      query(collection(db, 'users', user.uid, 'memberships'), limit(10))
    );
    const first = memSnap.docs[0];
    if (!first) {
      setStatus('참여 중인 워크스페이스가 없습니다.');
      return;
    }
    workspaceId = first.get('workspaceId') as string;
    memberRef = doc(db, 'workspaces', workspaceId, 'members', user.uid);
    // 회원 문서는 list 규칙(existing().workspaceId == workspaceId) 때문에 본인 문서를 직접 읽기 위해
    // 목록 조회로 가져옵니다.
    const membersSnap = await getDocs(
      query(
        collection(db, 'workspaces', workspaceId, 'members'),
        where('workspaceId', '==', workspaceId),
        limit(100)
      )
    );
    const mine = membersSnap.docs.find((d) => d.id === user.uid);
    originalDept = ((mine?.data()?.department as string) || '').trim();
    setStatus(
      `로그인: ${user.email}\nworkspace: ${workspaceId}\n현재 호칭(department): ${JSON.stringify(originalDept)}`
    );
    renderButtons();
  } catch (err) {
    setStatus('오류: ' + (err instanceof Error ? err.message : String(err)));
  }
});
