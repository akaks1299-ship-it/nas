// 임시 검증 하네스(v18): 실제 Firebase·OneDrive에는 전혀 연결하지 않고,
// 실제 FileExplorer·Sidebar 컴포넌트를 모의 데이터로 렌더해
// PC 마우스 드래그 이동(행·카드 본문 / ⋮⋮ 핸들 / 다중 선택 / 뒤로 가기 / 브레드크럼 / 차단),
// 터치 노트북(첫 드래그), 모바일 터치 핸들 드래그·롱프레스, 상단 버전 배지 위치를 확인합니다.
// 검증 후 삭제합니다.
import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { FileExplorer } from './src/components/FileExplorer';
import { Sidebar } from './src/components/Sidebar';
import { ToastNotification, useToast } from './src/components/ToastNotification';
import { APP_VERSION } from './src/lib/version';
import type {
  GitHubStorageConfig,
  NasNode,
  NavSection,
  StorageEngine,
  UserMembershipRef,
  Workspace,
  WorkspaceRole,
} from './src/types/nas';

const ts = (d: Date) => ({ toDate: () => d, toMillis: () => d.getTime() }) as never;

const params = new URLSearchParams(window.location.search);
const ENV = params.get('env') || 'desktop'; // desktop | touchlaptop | mobile

/* ── env 시뮬레이션: React가 렌더되기 전에 브라우저 감지를 바꿔 끼웁니다. ── */
const fakeMql = (media: string, matches: boolean) =>
  ({
    matches,
    media,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }) as unknown as MediaQueryList;

if (ENV === 'touchlaptop') {
  // Windows 터치 노트북: 마우스·트랙패드(pointer: fine) + 터치(maxTouchPoints 5)
  // (구 detectTouchInput은 'ontouchstart' in window && maxTouchPoints>0 때문에 터치 UI로 잡혔습니다)
  Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, get: () => 5 });
  (window as unknown as { ontouchstart: null }).ontouchstart = null;
} else if (ENV === 'mobile') {
  // 순수 터치 기기: (pointer: coarse) true, (any-pointer: fine) false
  Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, get: () => 5 });
  (window as unknown as { ontouchstart: null }).ontouchstart = null;
  const origMatchMedia = window.matchMedia.bind(window);
  window.matchMedia = ((q: string) => {
    if (q === '(pointer: coarse)' || q === '(any-pointer: coarse)') return fakeMql(q, true);
    if (q === '(any-pointer: fine)' || q === '(pointer: fine)') return fakeMql(q, false);
    return origMatchMedia(q);
  }) as typeof window.matchMedia;
}

function makeNode(
  id: string,
  name: string,
  type: 'folder' | 'file',
  parentId: string,
  extra: Record<string, unknown> = {}
): NasNode {
  const when = ts(new Date(2026, 11, 20, 9, 30));
  return {
    id,
    workspaceId: 'ws_verify',
    name,
    type,
    parentId,
    mimeType:
      type === 'folder'
        ? 'inode/directory'
        : /\.(jpe?g|png)$/i.test(name)
          ? 'image/png'
          : 'application/pdf',
    size: type === 'folder' ? 0 : 188000,
    storageProvider: type === 'folder' ? 'none' : 'onedrive',
    githubPath: '',
    githubSha: '',
    githubRepo: '',
    externalUrl: '',
    description: '',
    tags: [],
    isStarred: false,
    isTrashed: false,
    createdBy: 'mock-user',
    createdByName: '도범',
    updatedBy: 'mock-user',
    updatedByName: '도범',
    createdAt: when,
    updatedAt: when,
    ...extra,
  } as NasNode;
}

function buildNodes(): NasNode[] {
  return [
    makeNode('r1', '공용 문서함', 'folder', 'root'),
    makeNode('r2', '2026년 전기검침', 'folder', 'root'),
    makeNode('e1', '점검일지.pdf', 'file', 'root'),
    makeNode('e2', '현장사진.jpg', 'file', 'root'),
    makeNode('e3', '메모.txt', 'file', 'root', { mimeType: 'text/plain' }),
    makeNode('e4', '확인서.pdf', 'file', 'root'),
    makeNode('e5', '도면.png', 'file', 'root'),
    makeNode('f1', '하위파일.pdf', 'file', 'r1'),
    makeNode('r1a', '하위폴더', 'folder', 'r1'),
    makeNode('f2', '깊은파일.txt', 'file', 'r1a', { mimeType: 'text/plain' }),
  ];
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor<T>(fn: () => T | null | undefined | false, timeout = 5000): Promise<T> {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const value = fn();
    if (value) return value;
    await wait(30);
  }
  throw new Error('waitFor timeout');
}

interface CheckResult {
  name: string;
  pass: boolean;
  detail: string;
}

interface MoveRecord {
  ids: string[];
  targetParentId: string;
  at: number;
}

function makeTouch(target: EventTarget, x: number, y: number, id = 77) {
  return new Touch({
    identifier: id,
    target,
    clientX: x,
    clientY: y,
    pageX: x,
    pageY: y,
    screenX: x,
    screenY: y,
    radiusX: 4,
    radiusY: 4,
    force: 1,
  });
}

function fireTouch(
  target: EventTarget,
  type: string,
  touches: Touch[],
  changed?: Touch[]
) {
  const ev = new TouchEvent(type, {
    bubbles: true,
    cancelable: true,
    touches,
    targetTouches: touches,
    changedTouches: changed || touches,
  });
  target.dispatchEvent(ev);
}

const MOBILE_HEADER = (
  <header
    id="mobile-header"
    className="lg:hidden h-14 px-4 bg-white border-b border-slate-200 flex items-center justify-between gap-2 shrink-0"
  >
    <button type="button" aria-label="메뉴 열기" className="p-2 -ml-2 text-slate-600 rounded-md shrink-0">
      <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M4 6h16M4 12h16M4 18h16" />
      </svg>
    </button>
    <span className="min-w-0 flex-1 flex items-center justify-center gap-1.5 text-sm font-bold text-slate-900">
      <img src="/nas/icon-192.png" alt="" aria-hidden="true" className="w-6 h-6 rounded-md shrink-0" />
      <span id="mobile-title" className="min-w-0 truncate">경남회관 NAS</span>
    </span>
    <a
      href="#"
      onClick={(e) => e.preventDefault()}
      className="shrink-0 flex items-center gap-1 h-8 px-2.5 rounded-lg bg-blue-600 text-white text-[11px] font-extrabold"
    >
      ⚡ 검침앱
    </a>
  </header>
);

function VerifyApp() {
  const mode = params.get('mode') || 'shot';
  const embed = params.get('embed') === '1';
  const { toast, showToast, handleToastAction, dismissToast } = useToast();
  const [nodes, setNodes] = useState<NasNode[]>(() => buildNodes());
  const [currentFolderId, setCurrentFolderId] = useState('root');
  const [explorerMode] = useState<NavSection>('drive');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [results, setResults] = useState<CheckResult[]>([]);
  const ranRef = useRef(false);

  const movesRef = useRef<MoveRecord[]>([]);
  const uploadsRef = useRef<string[][]>([]);
  const noop = () => {};

  // 검증용 전역 상태
  useEffect(() => {
    (window as unknown as { __v18: unknown }).__v18 = {
      env: ENV,
      moves: movesRef.current,
      uploads: uploadsRef.current,
    };
  }, []);

  // 실제 App의 onMoveNodes처럼 parentId를 옮기고 기록합니다.
  const handleMoveNodes = async (targets: NasNode[], targetParentId: string) => {
    const ids = targets.map((n) => n.id);
    movesRef.current.push({ ids, targetParentId, at: Date.now() });
    setNodes((prev) =>
      prev.map((n) => (ids.includes(n.id) ? ({ ...n, parentId: targetParentId } as NasNode) : n))
    );
    await wait(10);
  };

  // 시각 확인용 모드: 드래그 하이라이트 / 터치 드래그 배지 유지
  useEffect(() => {
    if (mode === 'highlight') {
      const t = window.setTimeout(() => {
        const src = document.querySelector('tr[data-node-id="e1"]') as HTMLElement | null;
        const dst = document.querySelector('tr[data-node-id="r1"]') as HTMLElement | null;
        if (!src || !dst) return;
        const dt = new DataTransfer();
        src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
        const r = dst.getBoundingClientRect();
        dst.dispatchEvent(
          new DragEvent('dragover', {
            bubbles: true,
            cancelable: true,
            dataTransfer: dt,
            clientX: r.left + r.width / 2,
            clientY: r.top + r.height / 2,
          })
        );
      }, 350);
      return () => window.clearTimeout(t);
    }
    if (mode === 'touchhold') {
      const t = window.setTimeout(() => {
        const handle = document.querySelector('[data-drag-handle="e1"]') as HTMLElement | null;
        const dst = document.querySelector('tr[data-node-id="r1"]') as HTMLElement | null;
        if (!handle || !dst) return;
        const hr = handle.getBoundingClientRect();
        const dr = dst.getBoundingClientRect();
        const sx = hr.left + hr.width / 2;
        const sy = hr.top + hr.height / 2;
        const tx = dr.left + dr.width / 2;
        const ty = dr.top + dr.height / 2;
        const t1 = makeTouch(handle, sx, sy);
        fireTouch(handle, 'touchstart', [t1]);
        const t2 = makeTouch(document.body, sx, sy + 16);
        fireTouch(document.body, 'touchmove', [t2], [t2]);
        const t3 = makeTouch(document.body, tx, ty);
        fireTouch(document.body, 'touchmove', [t3], [t3]);
      }, 350);
      return () => window.clearTimeout(t);
    }
    return undefined;
  }, [mode]);

  // 자동 검증 (mode=test)
  useEffect(() => {
    if (mode !== 'test' || ranRef.current) return;
    ranRef.current = true;
    let cancelled = false;
    (async () => {
      const checks: CheckResult[] = [];
      const check = (name: string, pass: boolean, detail = '') => {
        checks.push({ name, pass, detail });
      };
      try {
        await wait(350);

        // ── 1) 버전 배지: 전체 파일 바로 옆, v18, 사이드바 하단 제거 ──
        check(`APP_VERSION === 'v18'`, APP_VERSION === 'v18', APP_VERSION);
        const titleBtn = document.querySelector('[data-drop-target-key="crumb:root"]') as HTMLElement | null;
        const badge = document.querySelector('[data-app-version]') as HTMLElement | null;
        check(
          '브레드크럼 맨 앞 제목이 "전체 파일"',
          Boolean(titleBtn) && (titleBtn!.textContent || '').trim() === '전체 파일',
          (titleBtn?.textContent || '').trim()
        );
        check(
          '버전 배지 문구 == v18, aria-label="앱 버전 v18"',
          Boolean(badge) &&
            (badge!.textContent || '').trim() === 'v18' &&
            badge!.getAttribute('aria-label') === '앱 버전 v18',
          `${(badge?.textContent || '').trim()} / ${badge?.getAttribute('aria-label')}`
        );
        if (titleBtn && badge) {
          const tb = titleBtn.getBoundingClientRect();
          const bb = badge.getBoundingClientRect();
          const sameRow = titleBtn.parentElement === badge.parentElement;
          const gap = bb.left - tb.right;
          const verticalOverlap = bb.top < tb.bottom && bb.bottom > tb.top;
          check(
            '버전 배지가 "전체 파일" 바로 옆(같은 줄, 간격 0~24px)',
            sameRow && gap >= -1 && gap <= 24 && verticalOverlap,
            `gap=${gap.toFixed(1)}px sameRow=${sameRow} vOverlap=${verticalOverlap}`
          );
          check(
            '버전 배지가 화면(뷰포트) 안에 온전히 보임',
            bb.left >= 0 && bb.right <= window.innerWidth + 0.5 && bb.width > 10 && bb.height > 8,
            `left=${bb.left.toFixed(1)} right=${bb.right.toFixed(1)} vw=${window.innerWidth}`
          );
        } else {
          check('버전 배지 존재', false, '배지 없음');
        }
        const titleNotTruncated =
          Boolean(titleBtn) && titleBtn!.scrollWidth <= titleBtn!.clientWidth + 1;
        check('"전체 파일" 제목이 말줄임 없이 온전히 표시', titleNotTruncated, titleBtn ? `scroll=${titleBtn.scrollWidth} client=${titleBtn.clientWidth}` : '');
        check(
          '문서 가로 넘침 없음(가로 스크롤 없음)',
          document.documentElement.scrollWidth <= window.innerWidth + 1,
          `scroll=${document.documentElement.scrollWidth} vw=${window.innerWidth}`
        );

        const sidebarBadge = document.querySelector('aside [aria-label^="앱 버전"]');
        const sidebarText = (document.querySelector('aside') as HTMLElement | null)?.innerText || '';
        check(
          '사이드바 하단 버전 줄 제거됨(중복 없음)',
          !sidebarBadge && !/버전\s*v\d+/.test(sidebarText),
          sidebarBadge ? '사이드바에 배지가 남아 있음' : '사이드바 버전 줄 없음'
        );
        check(
          '앱 전체에 버전 배지는 한 곳뿐',
          document.querySelectorAll('[data-app-version]').length === 1 &&
            document.querySelectorAll('[aria-label^="앱 버전"]').length === 1,
          `data=${document.querySelectorAll('[data-app-version]').length} aria=${document.querySelectorAll('[aria-label^="앱 버전"]').length}`
        );

        const header = document.querySelector('#mobile-header') as HTMLElement | null;
        const mobileTitle = document.querySelector('#mobile-title') as HTMLElement | null;
        check(
          '상단 헤더(경남회관 NAS)에 버전 배지 없음',
          Boolean(header) && !/v1\d|버전/.test(header!.textContent || '') && !header!.querySelector('[data-app-version]'),
          (header?.textContent || '').replace(/\s+/g, ' ').trim()
        );
        check(
          '상단 헤더 제목 "경남회관 NAS" 말줄임 없음',
          Boolean(mobileTitle) &&
            (mobileTitle!.textContent || '') === '경남회관 NAS' &&
            mobileTitle!.scrollWidth <= mobileTitle!.clientWidth + 1,
          mobileTitle ? `scroll=${mobileTitle.scrollWidth} client=${mobileTitle.clientWidth}` : 'no title'
        );

        // ── 2) draggable 상태 (env별) ──
        const row = document.querySelector('tr[data-node-id="e1"]') as HTMLElement | null;
        const handle = document.querySelector('[data-drag-handle="e1"]') as HTMLElement | null;
        const folderRow = document.querySelector('tr[data-node-id="r1"]') as HTMLElement | null;
        check(
          '목록 행·핸들·폴더 행 렌더됨',
          Boolean(row && handle && folderRow),
          `row=${Boolean(row)} handle=${Boolean(handle)} folderRow=${Boolean(folderRow)}`
        );
        if (ENV === 'desktop' || ENV === 'touchlaptop') {
          check(
            `[${ENV}] 파일 행 tr draggable="true"`,
            row?.getAttribute('draggable') === 'true',
            String(row?.getAttribute('draggable'))
          );
          check(
            `[${ENV}] 폴더 행 tr draggable="true"`,
            folderRow?.getAttribute('draggable') === 'true',
            String(folderRow?.getAttribute('draggable'))
          );
          check(
            `[${ENV}] ⋮⋮ 핸들 draggable="true"`,
            handle?.getAttribute('draggable') === 'true',
            String(handle?.getAttribute('draggable'))
          );
        }
        if (ENV === 'touchlaptop') {
          const simActive =
            ('ontouchstart' in window) && (navigator.maxTouchPoints ?? 0) > 0;
          check(
            '터치 노트북 시뮬레이션 활성(ontouchstart + maxTouchPoints=5, 구 감지라면 터치 UI가 됐을 조건)',
            simActive,
            `ontouchstart=${'ontouchstart' in window} maxTouchPoints=${navigator.maxTouchPoints}`
          );
          check(
            '터치 노트북: 첫 마우스 드래그 전부터 행·핸들 draggable="true" (클릭 선행 불필요)',
            row?.getAttribute('draggable') === 'true' && handle?.getAttribute('draggable') === 'true',
            `row=${row?.getAttribute('draggable')} handle=${handle?.getAttribute('draggable')}`
          );
        }
        if (ENV === 'mobile') {
          check(
            '[mobile] 파일 행 tr draggable="false" (HTML5 드래그 간섭 없음)',
            row?.getAttribute('draggable') === 'false',
            String(row?.getAttribute('draggable'))
          );
          check(
            '[mobile] ⋮⋮ 핸들 draggable="false"',
            handle?.getAttribute('draggable') === 'false',
            String(handle?.getAttribute('draggable'))
          );

          // 모바일: ⋮⋮ 핸들 터치 드래그 → 폴더 r1로 이동
          if (handle && folderRow) {
            const hr = handle.getBoundingClientRect();
            const dr = folderRow.getBoundingClientRect();
            const sx = hr.left + hr.width / 2;
            const sy = hr.top + hr.height / 2;
            const tx = dr.left + dr.width / 2;
            const ty = dr.top + dr.height / 2;
            const t0 = makeTouch(handle, sx, sy);
            fireTouch(handle, 'touchstart', [t0]);
            await wait(30);
            const t1 = makeTouch(document.body, sx, sy + 14);
            fireTouch(document.body, 'touchmove', [t1], [t1]);
            await wait(30);
            const badgeVisibleDuringDrag = Boolean(document.querySelector('[data-touch-drag-badge]'));
            const t2 = makeTouch(document.body, tx, ty);
            fireTouch(document.body, 'touchmove', [t2], [t2]);
            await wait(40);
            const highlightOn = Boolean(
              document.querySelector('tr[data-node-id="r1"]')?.className.includes('ring-2')
            );
            const t3 = makeTouch(document.body, tx, ty);
            fireTouch(document.body, 'touchend', [], [t3]);
            await wait(150);
            const move = movesRef.current[0];
            check(
              '[mobile] ⋮⋮ 핸들 터치 드래그: 드래그 배지 표시',
              badgeVisibleDuringDrag,
              `badge=${badgeVisibleDuringDrag}`
            );
            check(
              '[mobile] ⋮⋮ 핸들 터치 드래그: 폴더 행 드롭 하이라이트',
              highlightOn,
              `highlight=${highlightOn}`
            );
            check(
              '[mobile] ⋮⋮ 핸들 터치 드래그로 e1 → r1 이동',
              Boolean(move) && move.ids.join(',') === 'e1' && move.targetParentId === 'r1',
              JSON.stringify(move || null)
            );
            check(
              '[mobile] 이동 후 루트 목록에서 e1 사라짐',
              !document.querySelector('tr[data-node-id="e1"]'),
              ''
            );
          }

          // 모바일: 본문 320ms 롱프레스 → 선택 모드
          const bodyRow = document.querySelector('tr[data-node-id="e5"]') as HTMLElement | null;
          if (bodyRow) {
            const nameEl = bodyRow.querySelector('p') as HTMLElement;
            const r = nameEl.getBoundingClientRect();
            const tt = makeTouch(nameEl, r.left + 20, r.top + 8);
            fireTouch(nameEl, 'touchstart', [tt]);
            await wait(420);
            fireTouch(nameEl, 'touchend', [], [makeTouch(nameEl, r.left + 20, r.top + 8)]);
            await wait(120);
            const bodyText = document.body.innerText.replace(/\s+/g, ' ');
            check(
              '[mobile] 본문 롱프레스(320ms) → 선택 모드 진입(1개 선택)',
              bodyText.includes('1개 선택') && bodyText.includes('선택 중'),
              bodyText.includes('1개 선택') ? '1개 선택' : '선택 모드 아님'
            );
          }
        }

        // ── 3) 외부(OS) 파일 드롭은 업로드로 처리되고 내부 이동 드래그와 섞이지 않는다 ──
        if (ENV !== 'mobile') {
          const table = document.querySelector('table') as HTMLElement | null;
          if (table) {
            const dt = new DataTransfer();
            dt.items.add(new File(['hello-os'], 'os-test.txt', { type: 'text/plain' }));
            table.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
            await wait(80);
            const overlayShown = document.body.innerText.includes('여기에 파일을 놓아 현재 폴더에 업로드하세요');
            table.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
            await wait(120);
            const overlayGone = !document.body.innerText.includes('여기에 파일을 놓아 현재 폴더에 업로드하세요');
            const uploaded = uploadsRef.current.some((names) => names.includes('os-test.txt'));
            check(
              '외부 파일 드래그: 업로드 오버레이 표시(내부 이동 드래그와 구분)',
              overlayShown,
              `overlay=${overlayShown}`
            );
            check(
              '외부 파일 드롭 → onUploadFiles 호출(os-test.txt), 이동 드래그로 오인 안 함',
              uploaded && movesRef.current.length === 0,
              JSON.stringify({ uploads: uploadsRef.current, moves: movesRef.current.length })
            );
            check('외부 파일 드롭 후 업로드 오버레이 사라짐', overlayGone, `gone=${overlayGone}`);
          }
        }
      } catch (err) {
        check('테스트 실행 오류', false, err instanceof Error ? err.message : String(err));
      }
      if (cancelled) return;
      setResults(checks);
      (window as unknown as { __verifyResults?: CheckResult[] }).__verifyResults = checks;
      console.log(
        `VERIFY_RESULTS ${JSON.stringify({
          env: ENV,
          pass: checks.filter((c) => c.pass).length,
          fail: checks.filter((c) => !c.pass).length,
        })}`
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [mode]);

  const passCount = results.filter((r) => r.pass).length;
  const failCount = results.filter((r) => !r.pass).length;

  const mockUser = {
    uid: 'mock-user',
    displayName: '도범',
    email: 'mock@example.com',
    photoURL: null,
  } as never;
  const mockMemberships: UserMembershipRef[] = [
    {
      workspaceId: 'ws_verify',
      workspaceName: 'TeamVault NAS',
      role: 'owner',
      joinedAt: ts(new Date(2026, 11, 16, 9, 0)),
    },
  ];
  const mockWorkspace: Workspace = {
    id: 'ws_verify',
    name: 'TeamVault NAS',
    description: '',
    ownerId: 'mock-user',
    storageMode: 'github',
    githubConnected: true,
    githubRepoLabel: 'OneDrive · TeamVault-NAS',
    totalFiles: 10,
    totalBytes: 72 * 1024 * 1024,
    createdAt: ts(new Date(2026, 11, 16, 9, 0)),
    updatedAt: ts(new Date(2026, 11, 20, 9, 0)),
  };
  const storageEngine: StorageEngine = 'onedrive';

  return (
    <div className="verify-app flex flex-col" style={{ height: '100vh' }}>
      <style>{'.verify-app .h-screen{height:100%!important}'}</style>
      {!embed && (
        <div className="shrink-0 bg-amber-50 border-b border-amber-200 px-3 py-1.5 text-[11px] text-amber-900">
          검증용 모의 화면 · 실제 Firebase·OneDrive 연결 없음 · env={ENV} ·{' '}
          {new Date().toLocaleTimeString('ko-KR', { hour12: false })}
        </div>
      )}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <Sidebar
          user={mockUser}
          memberships={mockMemberships}
          activeWorkspace={mockWorkspace}
          currentRole={'owner' as WorkspaceRole}
          activeNav={explorerMode}
          onSelectNav={noop}
          onSelectWorkspace={noop}
          onSignOut={noop}
          counts={{ allFiles: 10, starred: 0, trash: 0, shares: 0, members: 2 }}
          storageEngine={storageEngine}
          storageUsage={{
            usedBytes: 5 * 1024 * 1024 * 1024,
            limitBytes: 100 * 1024 * 1024 * 1024,
            percent: 5,
            remainingBytes: 95 * 1024 * 1024 * 1024,
          }}
          myNickname="도범"
          mobileOpen={mobileMenuOpen}
          onCloseMobile={() => setMobileMenuOpen(false)}
        />
        <div className="flex-1 flex flex-col min-w-0 h-screen overflow-hidden">
          {MOBILE_HEADER}
          <div className="bg-white flex flex-col flex-1 min-h-0 overflow-y-auto">
            <FileExplorer
              mode={explorerMode as Extract<NavSection, 'drive' | 'recent' | 'starred' | 'trash'>}
              nodes={nodes}
              loading={false}
              currentFolderId={currentFolderId}
              onChangeFolder={(id) => setCurrentFolderId(id)}
              selectedNodeId={null}
              onSelectNode={noop}
              workspaceId="ws_verify"
              githubConfig={null as GitHubStorageConfig | null}
              currentRole="owner"
              currentUserId="mock-user"
              githubConnected={true}
              storageEngine={storageEngine}
              storageUsage={{
                usedBytes: 5 * 1024 * 1024 * 1024,
                limitBytes: 100 * 1024 * 1024 * 1024,
                percent: 5,
              }}
              onUploadFiles={(files) => {
                uploadsRef.current.push(Array.from(files).map((f) => f.name));
              }}
              onEmptyTrash={async () => {}}
              onCreateFolder={async () => 'mock-id'}
              onAddExternalLink={async () => {}}
              onToggleStar={noop}
              onTrashOrRestore={noop}
              onPermanentDelete={noop}
              onRenameOrMove={async () => {}}
              onDownloadNode={noop}
              onDownloadSelection={noop}
              onBulkTrashOrRestore={async () => ({ ok: 0, failed: 0 })}
              onBulkPermanentDelete={async () => ({ ok: 0, failed: 0, skipped: 0 })}
              onMoveNodes={handleMoveNodes}
              onOpenStorageSetup={noop}
            />
          </div>
        </div>
      </div>
      {mode === 'test' && (
        <div className="p-3 sm:p-5">
          <div className="max-w-4xl mx-auto bg-white border border-slate-200 rounded-xl p-4">
            <h2 className="text-sm font-bold mb-2">
              자동 검증 결과 ({ENV}) — 통과 {passCount} · 실패 {failCount}
            </h2>
            <ul className="space-y-1">
              {results.map((r, idx) => (
                <li key={idx} className="text-[11px] font-mono">
                  <span className={r.pass ? 'text-emerald-700 font-bold' : 'text-red-600 font-bold'}>
                    {r.pass ? 'PASS' : 'FAIL'}
                  </span>{' '}
                  <span className="text-slate-800">{r.name}</span>
                  {!r.pass && r.detail && <span className="text-slate-500"> — {r.detail}</span>}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
      <ToastNotification toast={toast} onAction={() => void handleToastAction()} onDismiss={dismissToast} />
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<VerifyApp />);
