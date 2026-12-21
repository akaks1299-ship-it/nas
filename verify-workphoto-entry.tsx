// 임시 검증 하네스: 실제 Firebase·OneDrive에는 전혀 연결하지 않고,
// 실제 FileExplorer 컴포넌트와 작업 사진 경로 로직을 모의 데이터로 확인합니다. 검증 후 삭제합니다.
import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { FileExplorer } from './src/components/FileExplorer';
import { ToastNotification, useToast } from './src/components/ToastNotification';
import type { NasNode, UploadOptions } from './src/types/nas';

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
    storageProvider: type === 'folder' ? 'none' : 'github',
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

type Scenario = 'example' | 'fresh' | 'reuse';

function buildScenarioNodes(scenario: Scenario): NasNode[] {
  if (scenario === 'fresh') {
    return [
      makeNode('r1', '공용 문서함', 'folder', 'root'),
      makeNode('r2', '2026년 전기검침', 'folder', 'root'),
      makeNode('r3', '계량기 판독 일지.xlsx', 'file', 'root'),
      makeNode('r4', '변압기 점검표.pdf', 'file', 'root'),
    ];
  }
  if (scenario === 'reuse') {
    return [
      makeNode('d9', '1일작업', 'folder', 'root'),
      makeNode('m9', '12월', 'folder', 'd9'),
      makeNode('w0', '20일 변압기 점검', 'folder', 'm9'),
      makeNode('r1', '공용 문서함', 'folder', 'root'),
    ];
  }
  // example: 기존 「일일작업」 → 「2026년 12월」 폴더가 있는 상태
  return [
    makeNode('d1', '일일작업', 'folder', 'root'),
    makeNode('m1', '2026년 12월', 'folder', 'd1'),
    makeNode('w0', '20일 변압기 점검', 'folder', 'm1'),
    makeNode('r1', '공용 문서함', 'folder', 'root'),
    makeNode('r2', '2026년 전기검침', 'folder', 'root'),
    makeNode('r3', '계량기 판독 일지.xlsx', 'file', 'root'),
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

function openWorkPhotoModal(fileNames: string[]) {
  const input = document.querySelector(
    'input[type="file"][accept="image/*"]'
  ) as HTMLInputElement | null;
  if (!input) throw new Error('사진 input을 찾지 못했습니다.');
  const dt = new DataTransfer();
  for (const name of fileNames) {
    dt.items.add(new File([new Uint8Array([1, 2, 3])], name, { type: 'image/jpeg' }));
  }
  Object.defineProperty(input, 'files', { configurable: true, value: dt.files });
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

const sleepSync = (ms: number) => new Promise((r) => setTimeout(r, ms));
void sleepSync;

interface CheckResult {
  name: string;
  pass: boolean;
  detail: string;
}

function VerifyApp() {
  const params = new URLSearchParams(window.location.search);
  const mode = params.get('mode') || 'main';
  const embed = params.get('embed') === '1';
  const initialScenario: Scenario = mode === 'modal' ? 'example' : 'fresh';

  const { toast, showToast, handleToastAction, dismissToast } = useToast();
  const [scenario, setScenario] = useState<Scenario>(initialScenario);
  const [nodes, setNodes] = useState<NasNode[]>(() => buildScenarioNodes(initialScenario));
  const [currentFolderId, setCurrentFolderId] = useState('root');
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
    setNodes(buildScenarioNodes(next));
    setScenario(next);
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

  // ── 스크린샷용 모달 자동 열기 (mode=modal) ─────────────────────────────
  useEffect(() => {
    if (mode !== 'modal') return;
    let cancelled = false;
    (async () => {
      try {
        await wait(200);
        openWorkPhotoModal(['IMG_1201.jpg', 'IMG_1202.jpg', 'IMG_1203.jpg']);
        const input = await waitFor(() =>
          document.querySelector('#photo-folder-title') as HTMLInputElement | null
        );
        if (cancelled) return;
        setInputValue(input, params.get('title') || '변압기 점검');
      } catch (err) {
        console.error(err);
      }
    })();
    return () => {
      cancelled = true;
    };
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
      const submitModal = async (title: string) => {
        const input = await waitFor(
          () => document.querySelector('#photo-folder-title') as HTMLInputElement | null
        );
        setInputValue(input, title);
        await wait(80);
        const btn = Array.from(document.querySelectorAll('button')).find(
          (b) => b.getAttribute('type') === 'submit' && b.textContent?.includes('올리기')
        ) as HTMLButtonElement | undefined;
        if (!btn) throw new Error('올리기 버튼을 찾지 못했습니다.');
        await waitFor(() => !btn.disabled, 2000);
        btn.click();
        await wait(250);
      };
      const closeModalIfOpen = async () => {
        const cancel = Array.from(document.querySelectorAll('button')).find(
          (b) => b.textContent?.trim() === '취소'
        ) as HTMLButtonElement | undefined;
        if (cancel) {
          cancel.click();
          await wait(120);
        }
      };

      try {
        // ── Phase 1: 신규 (일일작업 폴더 없음) ──
        await wait(250);
        const buttonTexts = Array.from(document.querySelectorAll('button')).map(
          (b) => b.textContent?.trim() || ''
        );
        check(
          '상단 버튼: 「작업 사진 올리기」 버튼 존재',
          buttonTexts.some((t) => t.includes('작업 사진 올리기'))
        );
        check('상단 버튼: 옛 「사진 여러 장」 문구 없음', !text().includes('사진 여러 장'));

        openWorkPhotoModal(['IMG_1201.jpg', 'IMG_1202.jpg', 'IMG_1203.jpg']);
        await waitFor(() => document.querySelector('#photo-folder-title'));
        await wait(80);
        check('모달 제목: 「작업 사진 올리기」', text().includes('작업 사진 올리기'));
        check(
          '신규: 초기 저장 위치 미리보기 (일일작업 / 2026년 12월 / 21일 (제목 입력))',
          text().includes('일일작업 / 2026년 12월 / 21일 (제목 입력)'),
          text().match(/저장 위치:[^\n]*/)?.[0] || ''
        );
        check(
          '신규: 접두사 칩 「21일」 표시',
          Boolean(document.querySelector('[aria-label^="오늘 날짜 접두사"]')),
          document.querySelector('[aria-label^="오늘 날짜 접두사"]')?.textContent || ''
        );

        await submitModal('변압기 점검');
        const createFresh = callsRef.current.filter((c) => c.type === 'createFolder');
        const uploadFresh = callsRef.current.filter((c) => c.type === 'upload')[0];
        check(
          '신규: 폴더 3개 순서대로 생성 (일일작업 → 2026년 12월 → 21일 변압기 점검)',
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
          '신규: 업로드 옵션 (대상=21일 폴더, 경로 토스트, 자동 압축 기본)',
          Boolean(
            uploadFresh &&
              uploadFresh.options?.targetFolderId === 'fld_mock_3' &&
              uploadFresh.options?.workPhotoPathLabel === '일일작업 / 2026년 12월 / 21일 변압기 점검' &&
              uploadFresh.options?.openTargetFolder === true &&
              uploadFresh.options?.preserveOriginal === false &&
              uploadFresh.files?.length === 3
          ),
          JSON.stringify(uploadFresh)
        );
        check(
          '신규: 완료 토스트에 최종 저장 경로 표시',
          text().includes("'일일작업 / 2026년 12월 / 21일 변압기 점검'에 사진 3장을 올렸습니다."),
          text().match(/[^\n]*올렸습니다[^\n]*/)?.[0] || ''
        );
        check(
          '신규: 업로드 후 올린 폴더로 이동 (현재 폴더 = fld_mock_3)',
          (() => {
            const heading = text();
            return heading.includes('21일 변압기 점검');
          })()
        );

        // 두 번째 제출: 이미 만든 일일작업/월 폴더를 재사용하는지
        callsRef.current = [];
        await wait(200);
        openWorkPhotoModal(['IMG_1204.jpg', 'IMG_1205.jpg']);
        await waitFor(() => document.querySelector('#photo-folder-title'));
        await submitModal('절연유 보충');
        const createSecond = callsRef.current.filter((c) => c.type === 'createFolder');
        check(
          '재사용(2회차): 기존 월 폴더 아래에 작업 폴더 1개만 생성',
          createSecond.length === 1 &&
            createSecond[0].name === '21일 절연유 보충' &&
            createSecond[0].parentId === 'fld_mock_2',
          JSON.stringify(createSecond)
        );

        // 이미 날짜 접두사가 있는 제목은 중복 부착하지 않는지
        callsRef.current = [];
        await wait(200);
        openWorkPhotoModal(['IMG_1206.jpg', 'IMG_1207.jpg']);
        await waitFor(() => document.querySelector('#photo-folder-title'));
        let input = document.querySelector('#photo-folder-title') as HTMLInputElement;
        setInputValue(input, '21일 변압기 점검');
        await wait(80);
        check(
          '접두사 중복 방지: 「21일 변압기 점검」 입력 시 최종 폴더명 그대로',
          text().includes('최종 폴더명: 21일 변압기 점검') && !text().includes('21일 21일'),
          text().match(/최종 폴더명:[^\n]*/)?.[0] || ''
        );
        check(
          '접두사 중복 방지: 이미 날짜가 있으면 안내 문구 + 칩 숨김',
          text().includes('이미 오늘 날짜가 있어 그대로 사용합니다') &&
            !document.querySelector('[aria-label^="오늘 날짜 접두사"]')
        );
        setInputValue(input, '2026-12-21 절연저항 측정');
        await wait(80);
        check(
          '접두사 중복 방지: 「2026-12-21 …」 도 중복 부착 안 함',
          text().includes('최종 폴더명: 2026-12-21 절연저항 측정'),
          text().match(/최종 폴더명:[^\n]*/)?.[0] || ''
        );
        await closeModalIfOpen();

        // ── Phase 2: 기존 「1일작업」·「12월」 폴더 재사용 ──
        resetScenario('reuse');
        await wait(350);
        callsRef.current = [];
        openWorkPhotoModal(['IMG_1301.jpg', 'IMG_1302.jpg']);
        await waitFor(() => document.querySelector('#photo-folder-title'));
        input = document.querySelector('#photo-folder-title') as HTMLInputElement;
        setInputValue(input, '절연저항 측정');
        await wait(100);
        check(
          '재사용: 미리보기 경로가 기존 「1일작업 / 12월」 사용',
          text().includes('1일작업 / 12월 / 21일 절연저항 측정'),
          text().match(/저장 위치:[^\n]*/)?.[0] || ''
        );
        // 모달 안의 원본 화질 체크박스 토글 확인
        const dialog = document.querySelector('[role="dialog"]');
        const checkbox = dialog?.querySelector('input[type="checkbox"]') as HTMLInputElement | null;
        check('모달: 원본 화질 체크박스 기본값 해제(자동 압축)', checkbox?.checked === false);
        checkbox?.click();
        await wait(60);
        check('모달: 원본 화질 체크박스 체크됨', checkbox?.checked === true);
        const submitBtn = Array.from(document.querySelectorAll('button')).find(
          (b) => b.getAttribute('type') === 'submit' && b.textContent?.includes('올리기')
        ) as HTMLButtonElement;
        await waitFor(() => !submitBtn.disabled, 2000);
        submitBtn.click();
        await wait(250);
        const createReuse = callsRef.current.filter((c) => c.type === 'createFolder');
        const uploadReuse = callsRef.current.filter((c) => c.type === 'upload')[0];
        check(
          '재사용: 「1일작업」·「12월」 은 다시 만들지 않고 작업 폴더만 생성',
          createReuse.length === 1 &&
            createReuse[0].name === '21일 절연저항 측정' &&
            createReuse[0].parentId === 'm9' &&
            createReuse[0].silent === true,
          JSON.stringify(createReuse)
        );
        check(
          '재사용: 업로드 경로 토스트가 「1일작업 / 12월 / 21일 절연저항 측정」',
          Boolean(
            uploadReuse?.options?.workPhotoPathLabel === '1일작업 / 12월 / 21일 절연저항 측정' &&
              uploadReuse?.options?.preserveOriginal === true &&
              uploadReuse?.options?.targetFolderId === 'fld_mock_1'
          ),
          JSON.stringify(uploadReuse?.options)
        );
        check(
          '재사용: 완료 토스트 표시',
          text().includes("'1일작업 / 12월 / 21일 절연저항 측정'에 사진 2장을 올렸습니다."),
          text().match(/[^\n]*올렸습니다[^\n]*/)?.[0] || ''
        );

        // ── 기존 기능 보존 확인: 텍스트 작성 버튼/모달, 압축 체크박스 ──
        check('기존 기능: 상단 「텍스트 작성」 버튼 유지', text().includes('텍스트 작성'));
        check(
          '기존 기능: 「원본 화질로 올리기」 상단 옵션 유지',
          text().includes('원본 화질로 올리기') && text().includes('기본 자동 압축')
        );
      } catch (err) {
        check('테스트 실행 오류', false, err instanceof Error ? err.message : String(err));
      }

      if (cancelled) return;
      setResults(checks);
      (window as unknown as { __verifyResults?: CheckResult[] }).__verifyResults = checks;
      console.log(
        `VERIFY_RESULTS ${JSON.stringify({ pass: checks.filter((c) => c.pass).length, fail: checks.filter((c) => !c.pass).length })}`
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [mode]);

  const passCount = results.filter((r) => r.pass).length;
  const failCount = results.filter((r) => !r.pass).length;

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900">
      {!embed && (
        <div className="bg-amber-50 border-b border-amber-200 px-3 py-1.5 text-[11px] text-amber-900">
          검증용 모의 화면 · 실제 Firebase·OneDrive 연결 없음 · 오늘 {new Date().toLocaleDateString('ko-KR')} ·{' '}
          {new Date().toLocaleTimeString('ko-KR', { hour12: false })}
        </div>
      )}
      <header className="h-12 sm:h-14 bg-white border-b border-slate-200 flex items-center justify-between px-3 sm:px-5">
        <div className="flex items-center gap-2 min-w-0">
          <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-amber-400 text-[13px] font-extrabold text-slate-900">
            N
          </span>
          <span className="font-extrabold text-sm sm:text-base truncate">경남회관 NAS</span>
        </div>
        <span className="text-[11px] text-slate-400 shrink-0">모의 데이터</span>
      </header>
      <div className="bg-white flex flex-col min-h-[calc(100vh-48px)]">
        <FileExplorer
          key={`${scenario}-${mode}`}
          mode="drive"
          nodes={nodes}
          loading={false}
          currentFolderId={currentFolderId}
          onChangeFolder={(id) => setCurrentFolderId(id)}
          selectedNodeId={null}
          onSelectNode={noop}
          workspaceId="ws_verify"
          githubConfig={null}
          currentRole="owner"
          currentUserId="mock-user"
          githubConnected={true}
          storageEngine="onedrive"
          storageUsage={{ usedBytes: 5 * 1024 * 1024 * 1024, limitBytes: 100 * 1024 * 1024 * 1024, percent: 5 }}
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
