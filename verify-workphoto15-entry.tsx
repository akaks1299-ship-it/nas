// 임시 검증 하네스(v16): 실제 Firebase·OneDrive에는 전혀 연결하지 않고,
// 실제 FileExplorer·Sidebar 컴포넌트와 작업 사진 경로 로직을 모의 데이터로 확인합니다. 검증 후 삭제합니다.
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
  UploadOptions,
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

type Scenario = 'fresh' | 'example';

function buildScenarioNodes(scenario: Scenario): NasNode[] {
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

  if (scenario === 'example') {
    return [
      makeNode('d9', '1일작업', 'folder', 'root'),
      makeNode('m9', '12월', 'folder', 'd9'),
      makeNode('w0', '20일 변압기 점검', 'folder', 'm9'),
      makeNode('r1', '공용 문서함', 'folder', 'root'),
      makeNode('e1', '점검일지.pdf', 'file', 'root', { mimeType: 'application/pdf' }),
      ...trashed,
    ];
  }

  // fresh: 「일일작업」 없음 + 탭 필터 확인용 이미지·동영상·문서·기타 파일
  return [
    makeNode('r1', '공용 문서함', 'folder', 'root'),
    makeNode('r2', '2026년 전기검침', 'folder', 'root'),
    makeNode('img1', 'IMG_1201.jpg', 'file', 'root', { mimeType: 'image/jpeg' }),
    makeNode('img2', 'IMG_1202.png', 'file', 'root', { mimeType: 'image/png' }),
    makeNode('vid1', '현장 영상.mp4', 'file', 'root', { mimeType: 'video/mp4' }),
    makeNode('vid2', '점검 영상.mkv', 'file', 'root', { mimeType: 'application/octet-stream' }),
    makeNode('vid3', '입출차.avi', 'file', 'root', { mimeType: 'application/x-msvideo' }),
    makeNode('vid4', '트레일러', 'file', 'root', { mimeType: 'video/mp4' }),
    makeNode('doc1', '계량기 판독 일지.xlsx', 'file', 'root', {
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    makeNode('doc2', '변압기 점검표.pdf', 'file', 'root', { mimeType: 'application/pdf' }),
    makeNode('audio1', '안내방송.mp3', 'file', 'root', { mimeType: 'audio/mpeg' }),
    makeNode('code1', 'script.py', 'file', 'root', { mimeType: 'text/x-python' }),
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

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

type FileSpec = { name: string; type?: string };

function findPhotoInput() {
  return document.querySelector('input[type="file"][accept="image/*"]') as HTMLInputElement | null;
}

function findFileInput() {
  return document.querySelector('input[type="file"]:not([accept])') as HTMLInputElement | null;
}

function selectFiles(input: HTMLInputElement, specs: FileSpec[]) {
  const dt = new DataTransfer();
  for (const s of specs) {
    dt.items.add(new File([new Uint8Array([1, 2, 3])], s.name, { type: s.type ?? 'image/jpeg' }));
  }
  Object.defineProperty(input, 'files', { configurable: true, value: dt.files });
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

function dropFilesOnExplorer(specs: FileSpec[]) {
  const host = Array.from(document.querySelectorAll('div')).find(
    (el) => typeof el.className === 'string' && el.className.includes('flex-1 flex flex-col min-w-0 relative')
  );
  if (!host) throw new Error('FileExplorer 루트 div를 찾지 못했습니다.');
  const dt = new DataTransfer();
  for (const s of specs) {
    dt.items.add(new File([new Uint8Array([1, 2, 3])], s.name, { type: s.type ?? 'image/jpeg' }));
  }
  const ev = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt });
  host.dispatchEvent(ev);
}

function findButton(text: string, root: ParentNode = document) {
  return Array.from(root.querySelectorAll('button')).find((b) =>
    (b.textContent || '').replace(/\s+/g, ' ').trim().includes(text)
  ) as HTMLButtonElement | undefined;
}

/** 필터 탭 버튼: 글자가 정확히 탭 이름과 같은 버튼만 찾습니다(사이드바 「전체 파일」 등과 구분). */
function findTab(label: string) {
  return Array.from(document.querySelectorAll('button')).find(
    (b) => (b.textContent || '').trim() === label
  ) as HTMLButtonElement | undefined;
}

function isGridView() {
  const btn = document.querySelector('button[aria-label="그리드 보기"]');
  return Boolean(btn && typeof btn.className === 'string' && btn.className.includes('bg-white'));
}

function isListView() {
  const btn = document.querySelector('button[aria-label="목록 보기"]');
  return Boolean(btn && typeof btn.className === 'string' && btn.className.includes('bg-white'));
}

function rowOrder() {
  return Array.from(document.querySelectorAll('tr[data-node-id]')).map((tr) =>
    tr.getAttribute('data-node-id')
  );
}

interface CheckResult {
  name: string;
  pass: boolean;
  detail: string;
}

const MOBILE_HEADER = (
  <header className="lg:hidden h-14 px-4 bg-white border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
    <button type="button" aria-label="메뉴 열기" className="p-2 -ml-2 text-slate-600 rounded-md shrink-0">
      <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M4 6h16M4 12h16M4 18h16" />
      </svg>
    </button>
    <span className="min-w-0 flex-1 flex items-center justify-center gap-1.5 text-sm font-bold text-slate-900">
      <img src="/nas/icon-192.png" alt="" aria-hidden="true" className="w-6 h-6 rounded-md shrink-0" />
      <span className="min-w-0 truncate">경남회관 NAS</span>
      <span
        className="shrink-0 text-[11px] px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-500 font-medium leading-none"
        aria-label={`앱 버전 ${APP_VERSION}`}
      >
        {APP_VERSION}
      </span>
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
  const initialScenario: Scenario = mode === 'example' || mode === 'example384' ? 'example' : 'fresh';

  const { toast, showToast, handleToastAction, dismissToast } = useToast();
  const [scenario, setScenario] = useState<Scenario>(initialScenario);
  const [resetKey, setResetKey] = useState(0);
  const [nodes, setNodes] = useState<NasNode[]>(() => buildScenarioNodes(initialScenario));
  const [currentFolderId, setCurrentFolderId] = useState('root');
  const [explorerMode, setExplorerMode] = useState<NavSection>('drive');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [results, setResults] = useState<CheckResult[]>([]);
  const [log, setLog] = useState<string[]>([]);
  const callsRef = useRef<
    {
      type: 'createFolder' | 'upload';
      name?: string;
      parentId?: string;
      silent?: boolean;
      files?: string[];
      options?: UploadOptions;
    }[]
  >([]);
  const idCounter = useRef(0);
  const ranRef = useRef(false);
  const scenarioRef = useRef<Scenario>(initialScenario);

  const appendLog = (line: string) => {
    setLog((prev) => [line, ...prev].slice(0, 10));
  };

  const resetScenario = (next: Scenario) => {
    scenarioRef.current = next;
    callsRef.current = [];
    idCounter.current = 0;
    setCurrentFolderId('root');
    setExplorerMode('drive');
    setNodes(buildScenarioNodes(next));
    setScenario(next);
    setResetKey((prev) => prev + 1);
  };

  const onCreateFolder: React.ComponentProps<typeof FileExplorer>['onCreateFolder'] = async (
    name,
    options
  ) => {
    const parentId = options?.parentId ?? (currentFolderId || 'root');
    callsRef.current.push({
      type: 'createFolder',
      name,
      parentId,
      silent: Boolean(options?.silent),
    });
    appendLog(`폴더 생성(모의): ${name} ← parent=${parentId} silent=${Boolean(options?.silent)}`);
    idCounter.current += 1;
    const newId = `fld_mock_${idCounter.current}`;
    setNodes((prev) => [...prev, makeNode(newId, name, 'folder', parentId)]);
    return newId;
  };

  const onUploadFiles: React.ComponentProps<typeof FileExplorer>['onUploadFiles'] = (files, options) => {
    const list = Array.from(files as File[]);
    callsRef.current.push({
      type: 'upload',
      files: list.map((f) => f.name),
      options: options ? { ...options } : undefined,
    });
    appendLog(
      `업로드(모의): ${list.length}장 → target=${options?.targetFolderId ?? 'current'} path=${
        options?.workPhotoPathLabel ?? '-'
      }`
    );
    if (options?.workPhotoPathLabel) {
      showToast(`'${options.workPhotoPathLabel}'에 사진 ${list.length}장을 올렸습니다.`);
      if (options.openTargetFolder !== false && options.targetFolderId) {
        setCurrentFolderId(options.targetFolderId);
      }
    }
  };

  const noop = () => {};

  // ── 스크린샷용 자동 조작 ──────────────────────────────────────────────
  //  mode=video        : 데스크톱, 동영상 탭 클릭(그리드)
  //  mode=video384     : 384px iframe 안에서 동영상 탭 클릭(그리드) + 모바일 헤더 배지
  //  mode=modal1       : 작업 사진 올리기 1장 모달 열고 제목 입력
  //  mode=trash        : 휴지통 진입(수정 날짜 오름차순)
  useEffect(() => {
    if (mode === 'video' || mode === 'video384') {
      let cancelled = false;
      (async () => {
        try {
          await wait(300);
          const btn = findTab('동영상');
          btn?.click();
          await wait(150);
          if (!cancelled) {
            /* no-op */
          }
        } catch (err) {
          console.error(err);
        }
      })();
      return () => {
        cancelled = true;
      };
    }
    if (mode === 'modal1' || mode === 'example384') {
      let cancelled = false;
      (async () => {
        try {
          await wait(250);
          const input = findPhotoInput();
          if (!input) throw new Error('사진 input 없음');
          selectFiles(input, [{ name: 'IMG_1201.jpg', type: 'image/jpeg' }]);
          const titleInput = await waitFor(
            () => document.querySelector('#photo-folder-title') as HTMLInputElement | null
          );
          if (cancelled) return;
          setInputValue(titleInput, params.get('title') || '변압기 점검');
        } catch (err) {
          console.error(err);
        }
      })();
      return () => {
        cancelled = true;
      };
    }
    if (mode === 'trash') {
      let cancelled = false;
      (async () => {
        try {
          await wait(300);
          setExplorerMode('trash');
        } catch (err) {
          console.error(err);
        }
      })();
      return () => {
        cancelled = true;
      };
    }
  }, [mode]);

  // ── 기능 검증 자동 실행 (mode=test) ───────────────────────────────────
  useEffect(() => {
    if (mode !== 'test' || ranRef.current) return;
    ranRef.current = true;
    let cancelled = false;
    (async () => {
      const checks: CheckResult[] = [];
      const check = (name: string, pass: boolean, detail = '') => {
        checks.push({ name, pass, detail });
      };
      const text = () => document.body.innerText || '';
      const dialogText = () =>
        (document.querySelector('[role="dialog"]') as HTMLElement | null)?.innerText || '';
      const submitModal = async (title: string) => {
        const input = await waitFor(
          () => document.querySelector('#photo-folder-title') as HTMLInputElement | null
        );
        setInputValue(input, title);
        await wait(80);
        const btn = Array.from(document.querySelectorAll('button')).find(
          (b) => b.getAttribute('type') === 'submit' && (b.textContent || '').includes('올리기')
        ) as HTMLButtonElement | undefined;
        if (!btn) throw new Error('올리기 버튼을 찾지 못했습니다.');
        await waitFor(() => !btn.disabled, 2000);
        btn.click();
        await wait(300);
      };
      const closeModalIfOpen = async () => {
        const dlg = document.querySelector('[role="dialog"]');
        const cancel = dlg
          ? (findButton('취소', dlg) as HTMLButtonElement | undefined)
          : undefined;
        if (cancel) {
          cancel.click();
          await wait(150);
        }
      };

      try {
        // ══ Phase A: 필터 탭(전체·문서·이미지·동영상) + 보기 자동 전환 ══
        await wait(300);

        const tabButtons = Array.from(document.querySelectorAll('button')).filter((b) =>
          ['전체', '문서', '이미지', '동영상'].includes((b.textContent || '').trim())
        );
        check(
          '탭: 전체·문서·이미지·동영상 4개 존재',
          tabButtons.length === 4 &&
            ['전체', '문서', '이미지', '동영상'].every((label) =>
              tabButtons.some((b) => (b.textContent || '').trim() === label)
            ),
          tabButtons.map((b) => (b.textContent || '').trim()).join(', ')
        );
        check(
          '기본: 전체 탭 + 목록 보기',
          isListView() && !isGridView() && Boolean(document.querySelector('table'))
        );

        // 이미지 탭 → 그리드 자동 전환
        findTab('이미지')!.click();
        await wait(150);
        check(
          '이미지 탭: 그리드 보기 자동 전환',
          isGridView() && !document.querySelector('table'),
          `grid=${isGridView()} table=${Boolean(document.querySelector('table'))}`
        );
        check(
          '이미지 탭: 이미지 파일만 모아 보기 (IMG_1201.jpg·IMG_1202.png)',
          text().includes('IMG_1201.jpg') &&
            text().includes('IMG_1202.png') &&
            !text().includes('계량기 판독 일지.xlsx') &&
            !text().includes('현장 영상.mp4') &&
            !text().includes('공용 문서함'),
          text().slice(0, 120)
        );

        // 같은 탭 안 수동 토글 → 목록 보기 유지, 같은 탭 재클릭 시 수동 선택 유지
        (document.querySelector('button[aria-label="목록 보기"]') as HTMLButtonElement).click();
        await wait(120);
        check('이미지 탭: 수동으로 목록 보기 전환 가능', isListView() && Boolean(document.querySelector('table')));
        findTab('이미지')!.click();
        await wait(120);
        check('이미지 탭: 활성 탭 재클릭 시 수동 보기(목록) 유지', isListView() && !isGridView());
        (document.querySelector('button[aria-label="그리드 보기"]') as HTMLButtonElement).click();
        await wait(120);
        check('이미지 탭: 수동으로 다시 그리드 보기 가능', isGridView());

        // 전체 탭 → 기본 목록 보기 복귀
        findTab('전체')!.click();
        await wait(150);
        check(
          '전체 탭: 탭 전환 시 기본 목록 보기로 복귀',
          isListView() && !isGridView() && Boolean(document.querySelector('table'))
        );

        // 문서 탭 → 목록, 문서만
        findTab('문서')!.click();
        await wait(150);
        check(
          '문서 탭: 목록 보기 + 문서만 표시',
          isListView() &&
            text().includes('계량기 판독 일지.xlsx') &&
            text().includes('변압기 점검표.pdf') &&
            !text().includes('IMG_1201.jpg') &&
            !text().includes('현장 영상.mp4')
        );
        // 문서 탭에서 수동 그리드 → 동영상 탭 → 그리드 유지 + 동영상만
        (document.querySelector('button[aria-label="그리드 보기"]') as HTMLButtonElement).click();
        await wait(100);
        findTab('동영상')!.click();
        await wait(150);
        check(
          '동영상 탭: 그리드 보기 + 동영상 파일만 모아 보기',
          isGridView() &&
            text().includes('현장 영상.mp4') &&
            text().includes('점검 영상.mkv') &&
            text().includes('입출차.avi') &&
            text().includes('트레일러') &&
            !text().includes('IMG_1201.jpg') &&
            !text().includes('변압기 점검표.pdf') &&
            !text().includes('안내방송.mp3') &&
            !text().includes('script.py'),
          text().slice(0, 200)
        );
        // 동영상 탭은 2개(2개 파일) ... 목록 보기로 전환했다가 이미지 탭으로 가도 그리드 유지
        findTab('이미지')!.click();
        await wait(150);
        check(
          '동영상 → 이미지 탭: 그리드 보기 유지 + 이미지만',
          isGridView() && text().includes('IMG_1201.jpg') && !text().includes('현장 영상.mp4')
        );
        findTab('전체')!.click();
        await wait(150);
        check('전체 탭 복귀: 목록 보기', isListView() && Boolean(document.querySelector('table')));

        // ══ Phase B: 작업 사진 올리기 버튼 → 이미지 1장 → 모달 → 자동 경로 저장 ══
        const photoInput = findPhotoInput();
        const fileInput = findFileInput();
        if (!photoInput || !fileInput) throw new Error('업로드 input을 찾지 못했습니다.');

        // 버튼 클릭 → 사진 input 클릭 위임 확인 (네이티브 피커는 열지 않도록 click만 가로챔)
        let photoInputClicks = 0;
        const origPhotoClick = photoInput.click.bind(photoInput);
        (photoInput as unknown as { click: () => void }).click = () => {
          photoInputClicks += 1;
        };
        findButton('작업 사진 올리기')!.click();
        await wait(80);
        check(
          '작업 사진 버튼 클릭 → 사진 input(accept=image/*) 열림 위임',
          photoInputClicks === 1,
          `clicks=${photoInputClicks}`
        );
        (photoInput as unknown as { click: () => void }).click = origPhotoClick;

        // 이미지 1장 선택
        selectFiles(photoInput, [{ name: 'IMG_1201.jpg', type: 'image/jpeg' }]);
        const titleInput = await waitFor(
          () => document.querySelector('#photo-folder-title') as HTMLInputElement | null
        );
        await wait(100);
        check(
          '1장 선택: 「작업 사진 올리기」 모달 열림',
          Boolean(document.querySelector('[role="dialog"][aria-label="작업 사진 올리기"]')),
          dialogText().slice(0, 80)
        );
        check(
          '1장 모달 문구: 「사진 1장을 오늘 날짜의 작업 폴더에 자동으로 올립니다.」',
          dialogText().includes('사진 1장을 오늘 날짜의 작업 폴더에 자동으로 올립니다.') &&
            !dialogText().includes('총 1개 파일'),
          dialogText().match(/사진[^\n]*/)?.[0] || ''
        );
        check('1장 모달: 선택 파일 목록에 IMG_1201.jpg', dialogText().includes('IMG_1201.jpg'));
        check(
          '1장 모달: 초기 저장 위치 미리보기 (일일작업 / 2026년 12월 / 21일 (제목 입력))',
          dialogText().includes('일일작업 / 2026년 12월 / 21일 (제목 입력)'),
          dialogText().match(/저장 위치:[^\n]*/)?.[0] || ''
        );
        const chip = document.querySelector('[aria-label^="오늘 날짜 접두사"]');
        check('1장 모달: 날짜 접두사 칩 「21일」', Boolean(chip) && (chip?.textContent || '').includes('21일'));

        setInputValue(titleInput, '변압기 점검');
        await wait(100);
        check(
          '1장 모달: 제목 입력 시 최종 폴더명·저장 위치 실시간 갱신',
          dialogText().includes('최종 폴더명: 21일 변압기 점검') &&
            dialogText().includes('저장 위치: 일일작업 / 2026년 12월 / 21일 변압기 점검'),
          dialogText().match(/최종 폴더명:[^\n]*/)?.[0] || ''
        );

        await submitModal('변압기 점검');
        const createFresh = callsRef.current.filter((c) => c.type === 'createFolder');
        const uploadFresh = callsRef.current.filter((c) => c.type === 'upload')[0];
        check(
          '1장: 폴더 3개 순서대로 생성 (일일작업 → 2026년 12월 → 21일 변압기 점검)',
          createFresh.length === 3 &&
            createFresh[0].name === '일일작업' &&
            createFresh[0].parentId === 'root' &&
            createFresh[0].silent === true &&
            createFresh[1].name === '2026년 12월' &&
            createFresh[1].parentId === 'fld_mock_1' &&
            createFresh[1].silent === true &&
            createFresh[2].name === '21일 변압기 점검' &&
            createFresh[2].parentId === 'fld_mock_2' &&
            createFresh[2].silent === true,
          JSON.stringify(createFresh)
        );
        check(
          '1장: 업로드 옵션 (대상=작업 폴더, 경로 라벨, 자동 이동, 자동 압축 기본, 파일 1개)',
          Boolean(
            uploadFresh &&
              uploadFresh.options?.targetFolderId === 'fld_mock_3' &&
              uploadFresh.options?.workPhotoPathLabel === '일일작업 / 2026년 12월 / 21일 변압기 점검' &&
              uploadFresh.options?.openTargetFolder === true &&
              uploadFresh.options?.preserveOriginal === false &&
              uploadFresh.files?.length === 1 &&
              uploadFresh.files?.[0] === 'IMG_1201.jpg'
          ),
          JSON.stringify(uploadFresh)
        );
        check(
          '1장: 완료 토스트에 최종 저장 경로 (사진 1장)',
          text().includes("'일일작업 / 2026년 12월 / 21일 변압기 점검'에 사진 1장을 올렸습니다."),
          text().match(/[^\n]*올렸습니다[^\n]*/)?.[0] || ''
        );
        check('1장: 업로드 후 작업 폴더로 이동', text().includes('21일 변압기 점검'));

        // ══ Phase C: 같은 버튼으로 이미지 2장 선택 → 2장 문구 + 기존 월 폴더 재사용 ══
        callsRef.current = [];
        await wait(150);
        selectFiles(photoInput, [
          { name: 'IMG_1204.jpg', type: 'image/jpeg' },
          { name: 'IMG_1205.jpg', type: 'image/jpeg' },
        ]);
        await waitFor(() => document.querySelector('#photo-folder-title'));
        await wait(100);
        check(
          '2장 선택: 문구가 「사진 2장(총 2개 파일)을 … 모아 올립니다.」',
          dialogText().includes('사진 2장(총 2개 파일)을 오늘 날짜의 작업 폴더에 자동으로 모아 올립니다.'),
          dialogText().match(/사진[^\n]*/)?.[0] || ''
        );
        await submitModal('절연유 보충');
        const createSecond = callsRef.current.filter((c) => c.type === 'createFolder');
        const uploadSecond = callsRef.current.filter((c) => c.type === 'upload')[0];
        check(
          '2장: 기존 월 폴더 재사용 — 작업 폴더 1개만 생성',
          createSecond.length === 1 &&
            createSecond[0].name === '21일 절연유 보충' &&
            createSecond[0].parentId === 'fld_mock_2',
          JSON.stringify(createSecond)
        );
        check(
          '2장: 경로 라벨·토스트 (사진 2장)',
          Boolean(
            uploadSecond?.options?.workPhotoPathLabel === '일일작업 / 2026년 12월 / 21일 절연유 보충' &&
              uploadSecond.files?.length === 2 &&
              text().includes("'일일작업 / 2026년 12월 / 21일 절연유 보충'에 사진 2장을 올렸습니다.")
          )
        );

        // ══ Phase D: 기존 파일 업로드·드래그앤드롭 동작 유지 ══
        resetScenario('fresh');
        await wait(350);
        const photoInput2 = findPhotoInput()!;
        const fileInput2 = findFileInput()!;

        let fileInputClicks = 0;
        const origFileClick = fileInput2.click.bind(fileInput2);
        (fileInput2 as unknown as { click: () => void }).click = () => {
          fileInputClicks += 1;
        };
        findButton('파일 업로드')!.click();
        await wait(80);
        check('파일 업로드 버튼 → 파일 input 열림 위임', fileInputClicks === 1);
        (fileInput2 as unknown as { click: () => void }).click = origFileClick;

        // 파일 업로드 input으로 이미지 1장 → 모달 없이 바로 업로드
        callsRef.current = [];
        selectFiles(fileInput2, [{ name: 'direct1.jpg', type: 'image/jpeg' }]);
        await wait(200);
        const direct1 = callsRef.current.filter((c) => c.type === 'upload')[0];
        check(
          '파일 업로드: 이미지 1장은 모달 없이 현재 폴더에 바로 업로드 (기존 동작 유지)',
          !document.querySelector('#photo-folder-title') &&
            Boolean(direct1 && direct1.files?.[0] === 'direct1.jpg' && !direct1.options?.workPhotoPathLabel),
          JSON.stringify(direct1)
        );

        // 파일 업로드 input으로 이미지 2장 → 모달
        callsRef.current = [];
        selectFiles(fileInput2, [
          { name: 'direct2.jpg', type: 'image/jpeg' },
          { name: 'direct3.jpg', type: 'image/jpeg' },
        ]);
        await waitFor(() => document.querySelector('#photo-folder-title'));
        await wait(80);
        check(
          '파일 업로드: 이미지 2장은 작업 사진 올리기 모달 (기존 동작 유지)',
          dialogText().includes('사진 2장(총 2개 파일)을')
        );
        await closeModalIfOpen();

        // 드래그앤드롭 이미지 1장 → 바로 업로드
        callsRef.current = [];
        dropFilesOnExplorer([{ name: 'drop1.jpg', type: 'image/jpeg' }]);
        await wait(200);
        const drop1 = callsRef.current.filter((c) => c.type === 'upload')[0];
        check(
          '드래그앤드롭: 이미지 1장은 모달 없이 바로 업로드 (기존 동작 유지)',
          !document.querySelector('#photo-folder-title') &&
            Boolean(drop1 && drop1.files?.[0] === 'drop1.jpg' && !drop1.options?.workPhotoPathLabel),
          JSON.stringify(drop1)
        );

        // 드래그앤드롭 이미지 2장 → 모달
        callsRef.current = [];
        dropFilesOnExplorer([
          { name: 'drop2.jpg', type: 'image/jpeg' },
          { name: 'drop3.jpg', type: 'image/jpeg' },
        ]);
        await waitFor(() => document.querySelector('#photo-folder-title'));
        await wait(80);
        check(
          '드래그앤드롭: 이미지 2장은 작업 사진 올리기 모달 (기존 동작 유지)',
          dialogText().includes('사진 2장(총 2개 파일)을')
        );
        await closeModalIfOpen();

        // 사진 input에 이미지가 아닌 파일만 들어오면 모달 없이 바로 업로드(폴백)
        callsRef.current = [];
        selectFiles(photoInput2, [{ name: 'note.txt', type: 'text/plain' }]);
        await wait(200);
        check(
          '사진 input: 이미지가 아닌 파일은 모달 없이 바로 업로드(폴백)',
          !document.querySelector('#photo-folder-title') &&
            callsRef.current.some((c) => c.type === 'upload' && c.files?.[0] === 'note.txt')
        );

        // 기존 기능 보존: 텍스트 작성 · 원본 화질 옵션
        check(
          '기존 기능: 「텍스트 작성」·「원본 화질로 올리기」 유지',
          text().includes('텍스트 작성') &&
            text().includes('원본 화질로 올리기') &&
            text().includes('기본 자동 압축')
        );
        findButton('텍스트 작성')!.click();
        await wait(120);
        check(
          '기존 기능: 「📝 텍스트 파일 만들기」 모달 열림',
          Boolean(document.querySelector('[role="dialog"][aria-label="텍스트 파일 만들기"]'))
        );
        await closeModalIfOpen();

        // ══ Phase E: 기존 「1일작업 / 12월」 재사용 + 원본 화질 체크 (example) ══
        resetScenario('example');
        await wait(350);
        selectFiles(findPhotoInput()!, [{ name: 'IMG_1301.jpg', type: 'image/jpeg' }]);
        await waitFor(() => document.querySelector('#photo-folder-title'));
        let exInput = document.querySelector('#photo-folder-title') as HTMLInputElement;
        setInputValue(exInput, '절연저항 측정');
        await wait(100);
        check(
          '재사용: 미리보기 경로가 기존 「1일작업 / 12월」 사용',
          dialogText().includes('1일작업 / 12월 / 21일 절연저항 측정'),
          dialogText().match(/저장 위치:[^\n]*/)?.[0] || ''
        );
        const dlg = document.querySelector('[role="dialog"]') as HTMLElement;
        const modalCheckbox = Array.from(dlg.querySelectorAll('input[type="checkbox"]')).find((c) =>
          (c.parentElement?.textContent || '').includes('원본 화질로 올리기')
        ) as HTMLInputElement | undefined;
        check('모달: 원본 화질 체크박스 기본값 해제(자동 압축)', modalCheckbox?.checked === false);
        modalCheckbox?.click();
        await wait(60);
        callsRef.current = [];
        await submitModal('절연저항 측정');
        const createReuse = callsRef.current.filter((c) => c.type === 'createFolder');
        const uploadReuse = callsRef.current.filter((c) => c.type === 'upload')[0];
        check(
          '재사용: 「1일작업」·「12월」은 다시 만들지 않고 작업 폴더만 생성',
          createReuse.length === 1 &&
            createReuse[0].name === '21일 절연저항 측정' &&
            createReuse[0].parentId === 'm9' &&
            createReuse[0].silent === true,
          JSON.stringify(createReuse)
        );
        check(
          '재사용: 1장 업로드 경로 토스트 + 원본 화질 옵션 반영',
          Boolean(
            uploadReuse?.options?.workPhotoPathLabel === '1일작업 / 12월 / 21일 절연저항 측정' &&
              uploadReuse?.options?.preserveOriginal === true &&
              uploadReuse?.options?.targetFolderId === 'fld_mock_3' &&
              uploadReuse.files?.length === 1 &&
              text().includes("'1일작업 / 12월 / 21일 절연저항 측정'에 사진 1장을 올렸습니다.")
          ),
          JSON.stringify(uploadReuse?.options)
        );

        // ══ Phase F: 휴지통 기본 정렬 — 수정 날짜 오름차순 ══
        resetScenario('fresh');
        await wait(350);
        const driveOrder = rowOrder();
        const expectedDriveOrder = [
          'r2',
          'r1',
          'doc1',
          'doc2',
          'audio1',
          'vid3',
          'vid2',
          'vid4',
          'vid1',
          'img1',
          'img2',
          'code1',
        ];
        check(
          '일반 폴더: 기본 정렬 유지 (폴더 먼저, 이름 자연순 오름차순)',
          JSON.stringify(driveOrder) === JSON.stringify(expectedDriveOrder),
          JSON.stringify(driveOrder)
        );

        // 휴지통 진입 (컴포넌트 리마운트 없이 mode prop만 변경 — 실제 앱과 동일)
        setExplorerMode('trash');
        await wait(250);
        check(
          '휴지통: 안내 문구·휴지통 화면 표시',
          text().includes('30일') && rowOrder().length === 4,
          JSON.stringify(rowOrder())
        );
        check(
          '휴지통 기본 정렬: 수정 날짜 오름차순 (tA 12-10 → tD 12-12 → tC 12-15 → tB 12-19)',
          JSON.stringify(rowOrder()) === JSON.stringify(['tA', 'tD', 'tC', 'tB']),
          JSON.stringify(rowOrder())
        );

        // 헤더로 정렬 직접 변경: 수정일 클릭 → 내림차순, 다시 클릭 → 오름차순
        const updatedHeader = Array.from(document.querySelectorAll('th button')).find((b) =>
          (b.textContent || '').includes('수정일')
        ) as HTMLButtonElement | undefined;
        updatedHeader?.click();
        await wait(120);
        check(
          '휴지통: 수정일 헤더 클릭 → 내림차순 전환',
          JSON.stringify(rowOrder()) === JSON.stringify(['tB', 'tC', 'tD', 'tA']),
          JSON.stringify(rowOrder())
        );
        updatedHeader?.click();
        await wait(120);
        check(
          '휴지통: 수정일 헤더 재클릭 → 오름차순 복귀',
          JSON.stringify(rowOrder()) === JSON.stringify(['tA', 'tD', 'tC', 'tB']),
          JSON.stringify(rowOrder())
        );

        // 다른 기준(이름) 정렬도 사용자가 바꿀 수 있음 (폴더 먼저 + 이름 오름차순)
        const nameHeader = Array.from(document.querySelectorAll('th button')).find((b) =>
          (b.textContent || '').includes('이름')
        ) as HTMLButtonElement | undefined;
        nameHeader?.click();
        await wait(120);
        check(
          '휴지통: 이름 헤더 클릭 → 폴더 먼저 + 이름 오름차순(tD → tA → tB → tC)',
          JSON.stringify(rowOrder()) === JSON.stringify(['tD', 'tA', 'tB', 'tC']),
          JSON.stringify(rowOrder())
        );

        // 휴지통에서 드라이브로 복귀 → 기본 정렬(이름 오름차순, 폴더 먼저) 복원
        setExplorerMode('drive');
        await wait(250);
        const backOrder = rowOrder();
        check(
          '일반 폴더 복귀: 기본 정렬 복원 (폴더 먼저)',
          (backOrder[0] === 'r1' || backOrder[0] === 'r2') &&
            (backOrder[1] === 'r1' || backOrder[1] === 'r2'),
          JSON.stringify(backOrder)
        );

        // 다시 휴지통 진입 → 수정 날짜 오름차순 기본값 재적용
        setExplorerMode('trash');
        await wait(250);
        check(
          '휴지통 재진입: 수정 날짜 오름차순 기본값 다시 적용',
          JSON.stringify(rowOrder()) === JSON.stringify(['tA', 'tD', 'tC', 'tB']),
          JSON.stringify(rowOrder())
        );

        // ══ Phase G: 버전 배지 ══
        const badges = Array.from(document.querySelectorAll('[aria-label^="앱 버전"]')).map((el) =>
          (el.textContent || '').trim()
        );
        check(
          `버전 배지: APP_VERSION ${APP_VERSION} 값이 데스크톱 사이드바·모바일 헤더에 표시`,
          APP_VERSION === 'v16' && badges.length >= 2 && badges.every((b) => b === APP_VERSION),
          JSON.stringify(badges)
        );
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
    totalFiles: 4,
    totalBytes: 72 * 1024 * 1024,
    createdAt: ts(new Date(2026, 11, 16, 9, 0)),
    updatedAt: ts(new Date(2026, 11, 20, 9, 0)),
  };
  const storageEngine: StorageEngine = 'onedrive';

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900">
      {!embed && (
        <div className="bg-amber-50 border-b border-amber-200 px-3 py-1.5 text-[11px] text-amber-900">
          검증용 모의 화면 · 실제 Firebase·OneDrive 연결 없음 · 오늘 {new Date().toLocaleDateString('ko-KR')} ·{' '}
          {new Date().toLocaleTimeString('ko-KR', { hour12: false })}
        </div>
      )}
      <div className={embed ? 'h-[860px] overflow-hidden flex' : 'h-[860px] overflow-hidden flex'}>
        <Sidebar
          user={mockUser}
          memberships={mockMemberships}
          activeWorkspace={mockWorkspace}
          currentRole={'owner' as WorkspaceRole}
          activeNav={explorerMode}
          onSelectNav={(nav) => setExplorerMode(nav)}
          onSelectWorkspace={noop}
          onSignOut={noop}
          counts={{ allFiles: 12, starred: 0, trash: 4, shares: 0, members: 2 }}
          storageEngine={storageEngine}
          storageUsage={{
            usedBytes: 5 * 1024 * 1024 * 1024,
            limitBytes: 100 * 1024 * 1024 * 1024,
            percent: 5,
          }}
          myNickname="도범"
          mobileOpen={mobileMenuOpen}
          onCloseMobile={() => setMobileMenuOpen(false)}
        />
        <div className="flex-1 flex flex-col min-w-0 h-[860px] overflow-hidden">
          {MOBILE_HEADER}
          <div className="bg-white flex flex-col flex-1 min-h-0 overflow-y-auto">
            <FileExplorer
              key={`${scenario}-${resetKey}`}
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
              onUploadFiles={onUploadFiles}
              onEmptyTrash={async () => {}}
              onCreateFolder={onCreateFolder}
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
            <div className="mt-3 text-[11px] text-slate-500">
              최근 동작 기록: {log.slice(0, 3).join(' | ') || '(없음)'}
            </div>
          </div>
        </div>
      )}
      <ToastNotification toast={toast} onAction={() => void handleToastAction()} onDismiss={dismissToast} />
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<VerifyApp />);
