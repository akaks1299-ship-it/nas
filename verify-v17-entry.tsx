// 임시 검증 하네스(v17): 실제 Firebase·OneDrive에는 전혀 연결하지 않고,
// 실제 FileExplorer·Sidebar 컴포넌트를 모의 데이터로 렌더해 휴지통 기본 정렬(수정일 내림차순)과
// 버전 표시 이동을 확인합니다. 검증 후 삭제합니다.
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
    mimeType: type === 'folder' ? 'inode/directory' : 'application/octet-stream',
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
  // 휴지통 4건: 12.10 / 12.12 / 12.15 / 12.19 (내림차순 기대: tB → tC → tD → tA)
  const trashed = [
    makeNode('tA', '가_오래된_점검.jpg', 'file', 'root', {
      isTrashed: true,
      mimeType: 'image/jpeg',
      updatedAt: ts(new Date(2026, 11, 10, 9, 0)),
    }),
    makeNode('tD', '라_중간폴더', 'folder', 'root', {
      isTrashed: true,
      updatedAt: ts(new Date(2026, 11, 12, 9, 0)),
    }),
    makeNode('tC', '다_중간_삭제.txt', 'file', 'root', {
      isTrashed: true,
      mimeType: 'text/plain',
      updatedAt: ts(new Date(2026, 11, 15, 9, 0)),
    }),
    makeNode('tB', '나_최근_삭제.pdf', 'file', 'root', {
      isTrashed: true,
      mimeType: 'application/pdf',
      updatedAt: ts(new Date(2026, 11, 19, 9, 0)),
    }),
  ];
  return [
    makeNode('r1', '공용 문서함', 'folder', 'root'),
    makeNode('r2', '2026년 전기검침', 'folder', 'root'),
    makeNode('e1', '점검일지.pdf', 'file', 'root', { mimeType: 'application/pdf' }),
    ...trashed,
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

function rowOrder() {
  return Array.from(document.querySelectorAll('tr[data-node-id]')).map((tr) =>
    tr.getAttribute('data-node-id')
  );
}

function findButton(text: string, root: ParentNode = document) {
  return Array.from(root.querySelectorAll('button')).find((b) =>
    (b.textContent || '').replace(/\s+/g, ' ').trim().includes(text)
  ) as HTMLButtonElement | undefined;
}

interface CheckResult {
  name: string;
  pass: boolean;
  detail: string;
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
  const params = new URLSearchParams(window.location.search);
  const mode = params.get('mode') || 'main';
  const embed = params.get('embed') === '1';

  const { toast, showToast, handleToastAction, dismissToast } = useToast();
  const [nodes] = useState<NasNode[]>(() => buildNodes());
  const [currentFolderId, setCurrentFolderId] = useState('root');
  const [explorerMode, setExplorerMode] = useState<NavSection>(mode === 'test' ? 'drive' : 'drive');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [results, setResults] = useState<CheckResult[]>([]);
  const ranRef = useRef(false);

  const noop = () => {};

  // 스크린샷용: mode=trash → 휴지통으로 진입
  useEffect(() => {
    if (mode !== 'trash') return;
    const t = setTimeout(() => setExplorerMode('trash'), 250);
    return () => clearTimeout(t);
  }, [mode]);

  // 기능 검증 자동 실행 (mode=test)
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
        await wait(300);
        // ── Phase A: 일반 폴더 기본 정렬(이름 오름차순, 폴더 먼저) ──
        const driveOrder = rowOrder();
        check(
          '일반 폴더 기본 정렬: 폴더 먼저 · 이름 오름차순',
          JSON.stringify(driveOrder) === JSON.stringify(['r1', 'r2', 'e1']),
          JSON.stringify(driveOrder)
        );

        // ── Phase B: 휴지통 진입 → 수정일 내림차순(최근이 맨 위) ──
        const trashBtn = findButton('휴지통');
        if (!trashBtn) throw new Error('사이드바 휴지통 버튼을 찾지 못했습니다.');
        trashBtn.click();
        await waitFor(() => rowOrder().length === 4, 3000);
        await wait(150);
        const trashOrder = rowOrder();
        check(
          '휴지통 진입 기본 정렬: 수정일 내림차순 (12.19 → 12.15 → 12.12 → 12.10)',
          JSON.stringify(trashOrder) === JSON.stringify(['tB', 'tC', 'tD', 'tA']),
          JSON.stringify(trashOrder)
        );
        const firstRowText = (document.querySelector('tr[data-node-id="tB"]') as HTMLElement | null)?.innerText || '';
        check(
          '휴지통 맨 위 행에 최근 항목(2026.12.19) 표시',
          firstRowText.includes('2026.12.19'),
          firstRowText.replace(/\s+/g, ' ').slice(0, 80)
        );

        // ── Phase C: 수정일 헤더 클릭 → 오름차순, 한 번 더 → 내림차순 ──
        const updatedHeader = findButton('수정일');
        if (!updatedHeader) throw new Error('수정일 헤더 버튼을 찾지 못했습니다.');
        updatedHeader.click();
        await wait(200);
        check(
          '휴지통: 수정일 헤더 클릭 → 오름차순 전환 (12.10 → 12.12 → 12.15 → 12.19)',
          JSON.stringify(rowOrder()) === JSON.stringify(['tA', 'tD', 'tC', 'tB']),
          JSON.stringify(rowOrder())
        );
        updatedHeader.click();
        await wait(200);
        check(
          '휴지통: 수정일 헤더 재클릭 → 내림차순 복귀',
          JSON.stringify(rowOrder()) === JSON.stringify(['tB', 'tC', 'tD', 'tA']),
          JSON.stringify(rowOrder())
        );

        // ── Phase D: 일반 폴더 복귀 → 기본값(name asc) 복원, 재진입 → desc ──
        findButton('전체 파일')!.click();
        await wait(250);
        check(
          '일반 폴더 복귀: 기본 정렬(폴더 먼저·이름 오름차순) 복원',
          JSON.stringify(rowOrder()) === JSON.stringify(['r1', 'r2', 'e1']),
          JSON.stringify(rowOrder())
        );
        findButton('휴지통')!.click();
        await waitFor(() => rowOrder().length === 4, 3000);
        await wait(150);
        check(
          '휴지통 재진입: 수정일 내림차순 기본값 다시 적용',
          JSON.stringify(rowOrder()) === JSON.stringify(['tB', 'tC', 'tD', 'tA']),
          JSON.stringify(rowOrder())
        );

        // ── Phase E: 버전 표시 ──
        check(`APP_VERSION === 'v17'`, APP_VERSION === 'v17', APP_VERSION);
        const badges = Array.from(document.querySelectorAll('[aria-label^="앱 버전"]')) as HTMLElement[];
        const badgeTexts = badges.map((el) => (el.textContent || '').trim());
        check(
          '버전 표시는 사이드바 맨 아래 한 곳뿐 (aria-label="앱 버전 v17")',
          badges.length === 1 && badges[0].getAttribute('aria-label') === '앱 버전 v17',
          JSON.stringify(badges.map((b) => b.getAttribute('aria-label')))
        );
        const badge = badges[0];
        check(
          '버전 한 줄 문구: "버전 v17"',
          Boolean(badge) && (badge.textContent || '').trim() === '버전 v17',
          (badge?.textContent || '').trim()
        );
        check(
          '버전 한 줄 스타일: text-[11px] + text-slate-400',
          Boolean(badge) && badge.className.includes('text-[11px]') && badge.className.includes('text-slate-400'),
          badge?.className || ''
        );
        const sidebarEl = document.querySelector('aside');
        check(
          '버전 한 줄이 사이드바의 마지막 요소(저장소 현황·계정 하단)',
          Boolean(sidebarEl && badge && sidebarEl.lastElementChild === badge),
          sidebarEl && badge ? `last=${sidebarEl.lastElementChild?.className?.slice(0, 40)}` : ''
        );
        const header = document.querySelector('#mobile-header') as HTMLElement | null;
        check(
          '모바일 상단 헤더에 버전 배지 없음 (aria-label·텍스트)',
          Boolean(header) &&
            !header!.querySelector('[aria-label^="앱 버전"]') &&
            !/v1[0-9]/.test(header!.textContent || ''),
          (header?.textContent || '').replace(/\s+/g, ' ').trim()
        );
        const brand = sidebarEl?.querySelector('.h-14') as HTMLElement | null;
        check(
          '사이드바 브랜드 헤더에 버전 배지 없음',
          Boolean(brand) && !brand!.querySelector('[aria-label^="앱 버전"]') && !/v1[0-9]/.test(brand!.textContent || ''),
          (brand?.textContent || '').replace(/\s+/g, ' ').trim()
        );

        // 384px 모바일 뷰포트에서는 제목 말줄임 여부까지 확인
        if (embed && window.innerWidth <= 420) {
          const title = document.querySelector('#mobile-title') as HTMLElement | null;
          check(
            '384px 모바일: 헤더 제목 "경남회관 NAS" 말줄임 없이 온전히 표시',
            Boolean(title) &&
              (title!.textContent || '') === '경남회관 NAS' &&
              title!.scrollWidth <= title!.clientWidth + 1,
            title ? `scroll=${title.scrollWidth} client=${title.clientWidth}` : 'no title'
          );
          check(
            '384px 모바일: 헤더가 화면 폭(384)을 넘치지 않음',
            Boolean(header) && header!.getBoundingClientRect().width <= 384.5,
            header ? `headerWidth=${header.getBoundingClientRect().width}` : ''
          );
        }
      } catch (err) {
        check('테스트 실행 오류', false, err instanceof Error ? err.message : String(err));
      }
      if (cancelled) return;
      setResults(checks);
      (window as unknown as { __verifyResults?: CheckResult[] }).__verifyResults = checks;
      console.log(
        `VERIFY_RESULTS ${JSON.stringify({
          pass: checks.filter((c) => c.pass).length,
          fail: checks.filter((c) => !c.pass).length,
        })}`
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [mode, embed]);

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
    totalFiles: 8,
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
          검증용 모의 화면 · 실제 Firebase·OneDrive 연결 없음 · 오늘{' '}
          {new Date().toLocaleDateString('ko-KR')} · {new Date().toLocaleTimeString('ko-KR', { hour12: false })}
        </div>
      )}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <Sidebar
          user={mockUser}
          memberships={mockMemberships}
          activeWorkspace={mockWorkspace}
          currentRole={'owner' as WorkspaceRole}
          activeNav={explorerMode}
          onSelectNav={(nav) => setExplorerMode(nav)}
          onSelectWorkspace={noop}
          onSignOut={noop}
          counts={{ allFiles: 4, starred: 0, trash: 4, shares: 0, members: 2 }}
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
              onUploadFiles={() => {}}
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
              onMoveNodes={async () => {}}
              onOpenStorageSetup={noop}
            />
          </div>
        </div>
      </div>
      {mode === 'test' && (
        <div className="p-3 sm:p-5">
          <div className="max-w-4xl mx-auto bg-white border border-slate-200 rounded-xl p-4">
            <h2 className="text-sm font-bold mb-2">
              자동 검증 결과 — 통과 {passCount} · 실패 {failCount}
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

// /nas/ 하위에서 상대 경로 자산을 읽도록 base를 맞춥니다.
void showToast;

createRoot(document.getElementById('root')!).render(<VerifyApp />);
