import React, { useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  CheckCircle2,
  Cloud,
  CloudUpload,
  Eye,
  EyeOff,
  GitBranch,
  HardDrive,
  Lock,
  RefreshCw,
  Search,
  ShieldAlert,
  Unlink,
} from 'lucide-react';
import type {
  ActivityLog,
  GitHubStorageConfig,
  NasNode,
  Workspace,
  WorkspaceRole,
} from '../types/nas';
import { testGitHubConnection } from '../lib/githubStorage';
import {
  disconnectGitHubConfig,
  disconnectOneDriveStorageConfig,
  disconnectR2StorageConfig,
  migrateInlineNodeToGitHub,
  saveGitHubConfig,
  saveOneDriveStorageConfig,
  saveR2StorageConfig,
} from '../lib/nasService';
import {
  DEFAULT_R2_BUCKET,
  DEFAULT_R2_WORKER_URL,
  isR2StorageConfig,
  r2QuotaState,
  r2UsageBytes,
  R2_FREE_LIMIT_BYTES,
  R2_SAFE_LIMIT_BYTES,
  testR2Worker,
} from '../lib/r2Storage';
import {
  DEFAULT_ONEDRIVE_ROOT_FOLDER,
  DEFAULT_ONEDRIVE_WORKER_URL,
  fetchOneDriveAuthUrl,
  fetchOneDriveStatus,
  isOneDriveNode,
  isOneDriveStorageConfig,
  oneDriveQuotaState,
  oneDriveUsageBytes,
  testOneDriveWorker,
  type OneDriveStatus,
} from '../lib/onedriveStorage';
import { canAdminWorkspace, formatBytes, formatTimestamp } from '../lib/validation';

interface StorageSettingsViewProps {
  workspace: Workspace;
  user: User;
  currentRole: WorkspaceRole | null;
  githubConfig: GitHubStorageConfig | null;
  nodes: NasNode[];
  activities: ActivityLog[];
  onToast: (msg: string, tone?: 'default' | 'error') => void;
}

export function StorageSettingsView({
  workspace,
  user,
  currentRole,
  githubConfig,
  nodes,
  activities,
  onToast,
}: StorageSettingsViewProps) {
  const isAdmin = canAdminWorkspace(currentRole);
  const r2Active = isR2StorageConfig(githubConfig);
  const oneDriveActive = isOneDriveStorageConfig(githubConfig);
  const githubActive = Boolean(githubConfig) && !r2Active && !oneDriveActive;

  const [r2WorkerUrl, setR2WorkerUrl] = useState(githubConfig && r2Active ? githubConfig.accessToken : DEFAULT_R2_WORKER_URL);
  const [r2Bucket, setR2Bucket] = useState(githubConfig && r2Active ? githubConfig.repo : DEFAULT_R2_BUCKET);
  const [r2Testing, setR2Testing] = useState(false);
  const [r2Saving, setR2Saving] = useState(false);
  const [r2TestResult, setR2TestResult] = useState<{ ok: boolean; message: string } | null>(null);

  const [odWorkerUrl, setOdWorkerUrl] = useState(
    githubConfig && oneDriveActive ? githubConfig.accessToken : DEFAULT_ONEDRIVE_WORKER_URL
  );
  const [odRootFolder, setOdRootFolder] = useState(
    githubConfig && oneDriveActive ? githubConfig.repo : DEFAULT_ONEDRIVE_ROOT_FOLDER
  );
  const [odTesting, setOdTesting] = useState(false);
  const [odSaving, setOdSaving] = useState(false);
  const [odAuthLoading, setOdAuthLoading] = useState(false);
  const [odAuthUrl, setOdAuthUrl] = useState<string | null>(null);
  const [odStatus, setOdStatus] = useState<OneDriveStatus | null>(null);
  const [odTestResult, setOdTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  const [owner, setOwner] = useState(githubConfig?.owner || '');
  const [repo, setRepo] = useState(githubConfig?.repo || '');
  const [branch, setBranch] = useState(githubConfig?.branch || 'main');
  const [basePath, setBasePath] = useState(githubConfig?.basePath || 'nas-files');
  const [accessToken, setAccessToken] = useState(githubConfig?.accessToken || '');
  const [showToken, setShowToken] = useState(false);

  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [migratingAll, setMigratingAll] = useState(false);
  // 활동 로그 표시: 최근 200건(서버 구독 한도)까지 두고, 처음 50건만 보여 준 뒤 '더 보기'로 50건씩 펼칩니다.
  const [activityLimit, setActivityLimit] = useState(50);
  const [activityQuery, setActivityQuery] = useState('');
  const ACTIVITY_PAGE_SIZE = 50;
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
    repoPrivate: boolean;
    repoSizeKb: number;
  } | null>(null);

  useEffect(() => {
    if (githubConfig) {
      setOwner(githubConfig.owner);
      setRepo(githubConfig.repo);
      setBranch(githubConfig.branch);
      setBasePath(githubConfig.basePath);
      setAccessToken(githubConfig.accessToken);
    }
  }, [githubConfig]);

  const activeFiles = nodes.filter((n) => n.type === 'file' && !n.isTrashed);
  const githubFiles = activeFiles.filter((n) => n.storageProvider === 'github');
  const inlineFiles = activeFiles.filter((n) => n.storageProvider === 'firebase_inline');
  const externalFiles = activeFiles.filter((n) => n.storageProvider === 'external_link');

  // 활동 로그 검색(파일명·내용·사용자 이름/호칭) — 입력한 검색어로 걸러 최신순 그대로 보여 줍니다.
  const filteredActivities = useMemo(() => {
    const q = activityQuery.trim().toLowerCase();
    if (!q) return activities;
    return activities.filter((act) =>
      [act.targetName, act.details, act.actorName].some((v) => (v || '').toLowerCase().includes(q))
    );
  }, [activities, activityQuery]);
  const visibleActivities = filteredActivities.slice(0, activityLimit);

  useEffect(() => {
    if (githubConfig && isR2StorageConfig(githubConfig)) {
      setR2WorkerUrl(githubConfig.accessToken || DEFAULT_R2_WORKER_URL);
      setR2Bucket(githubConfig.repo || DEFAULT_R2_BUCKET);
    }
    if (githubConfig && isOneDriveStorageConfig(githubConfig)) {
      setOdWorkerUrl(githubConfig.accessToken || DEFAULT_ONEDRIVE_WORKER_URL);
      setOdRootFolder(githubConfig.repo || DEFAULT_ONEDRIVE_ROOT_FOLDER);
    }
  }, [githubConfig]);

  // OneDrive 연결 상태(계정·실제 드라이브 용량)를 확인합니다.
  useEffect(() => {
    if (!isAdmin || !oneDriveActive) return;
    let cancelled = false;
    const workerUrl = (githubConfig?.accessToken || DEFAULT_ONEDRIVE_WORKER_URL).trim();
    fetchOneDriveStatus(workerUrl).then((status) => {
      if (!cancelled) setOdStatus(status);
    });
    return () => {
      cancelled = true;
    };
  }, [isAdmin, oneDriveActive, githubConfig]);

  const r2Usage = r2QuotaState(r2UsageBytes(nodes), 0);
  const r2FileCount = activeFiles.filter(
    (n) => n.storageProvider === 'github' && (n.githubPath || '').startsWith('r2://')
  ).length;
  const odUsage = oneDriveQuotaState(oneDriveUsageBytes(nodes), 0);
  const odFileCount = activeFiles.filter((n) => isOneDriveNode(n)).length;
  const odDriveQuota = odStatus?.connected ? odStatus.quota : null;
  const plainGithubFileCount = activeFiles.filter(
    (n) =>
      n.storageProvider === 'github' &&
      !(n.githubPath || '').startsWith('onedrive://') &&
      !(n.githubPath || '').startsWith('r2://')
  ).length;
  const workspaceFileBytes = activeFiles.reduce((sum, n) => sum + Math.max(0, n.size || 0), 0);

  const handleTestR2 = async () => {
    setR2Testing(true);
    setR2TestResult(null);
    const res = await testR2Worker(r2WorkerUrl);
    setR2Testing(false);
    setR2TestResult({ ok: res.ok, message: res.message });
  };

  const handleSaveR2 = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    setR2Saving(true);
    try {
      const check = await testR2Worker(r2WorkerUrl);
      if (!check.ok) {
        setR2TestResult({ ok: false, message: check.message });
        setR2Saving(false);
        return;
      }
      await saveR2StorageConfig(
        workspace.id,
        { workerUrl: r2WorkerUrl.trim(), bucket: (r2Bucket || DEFAULT_R2_BUCKET).trim() },
        user,
        Boolean(githubConfig)
      );
      setR2TestResult({ ok: true, message: `Cloudflare R2 연동 완료 · 버킷 ${check.bucket}` });
      onToast('Cloudflare R2 저장소가 연결되었습니다.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'R2 설정 저장 실패', 'error');
    } finally {
      setR2Saving(false);
    }
  };

  const handleDisconnectR2 = async () => {
    if (!isAdmin) return;
    setR2Saving(true);
    try {
      await disconnectR2StorageConfig(workspace.id, user);
      setR2WorkerUrl(DEFAULT_R2_WORKER_URL);
      setR2Bucket(DEFAULT_R2_BUCKET);
      setR2TestResult(null);
      onToast('Cloudflare R2 연결이 해제되었습니다. (R2에 있던 파일은 목록에 남습니다)');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'R2 연결 해제 실패', 'error');
    } finally {
      setR2Saving(false);
    }
  };

  const handleTestOneDrive = async () => {
    setOdTesting(true);
    setOdTestResult(null);
    const check = await testOneDriveWorker(odWorkerUrl);
    if (!check.ok) {
      setOdTesting(false);
      setOdTestResult({ ok: false, message: check.message });
      return;
    }
    const status = await fetchOneDriveStatus(odWorkerUrl);
    setOdStatus(status);
    setOdTesting(false);
    if (!status.configured) {
      setOdTestResult({ ok: false, message: check.message });
      return;
    }
    if (!status.connected) {
      setOdTestResult({
        ok: false,
        message: `Worker 연결 확인 · 다만 ${status.error || 'Microsoft 계정 권한 승인이 필요합니다.'}`,
      });
      return;
    }
    setOdTestResult({
      ok: true,
      message: `Microsoft OneDrive 연결 확인 · ${status.ownerName || status.ownerEmail || 'Microsoft 계정'} · 저장 폴더 ${status.rootFolder || odRootFolder}`,
    });
  };

  const handleSaveOneDrive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    setOdSaving(true);
    try {
      const check = await testOneDriveWorker(odWorkerUrl);
      if (!check.ok) {
        setOdTestResult({ ok: false, message: check.message });
        setOdSaving(false);
        return;
      }
      await saveOneDriveStorageConfig(
        workspace.id,
        { workerUrl: odWorkerUrl.trim(), rootFolder: (odRootFolder || DEFAULT_ONEDRIVE_ROOT_FOLDER).trim() },
        user,
        Boolean(githubConfig)
      );
      setOdTestResult({
        ok: true,
        message: `Microsoft OneDrive 연동 완료 · 저장 폴더 ${check.rootFolder}`,
      });
      onToast('Microsoft OneDrive 저장소가 연결되었습니다.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'OneDrive 설정 저장 실패', 'error');
    } finally {
      setOdSaving(false);
    }
  };

  const handleDisconnectOneDrive = async () => {
    if (!isAdmin) return;
    setOdSaving(true);
    try {
      await disconnectOneDriveStorageConfig(workspace.id, user);
      setOdTestResult(null);
      setOdAuthUrl(null);
      onToast('Microsoft OneDrive 연결이 해제되었습니다. (OneDrive에 있던 파일은 목록에 남습니다)');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'OneDrive 연결 해제 실패', 'error');
    } finally {
      setOdSaving(false);
    }
  };

  const handlePrepareOneDriveAuth = async () => {
    setOdAuthLoading(true);
    const res = await fetchOneDriveAuthUrl(odWorkerUrl);
    setOdAuthLoading(false);
    if (!res.ok || !res.authUrl) {
      onToast(res.error || 'OneDrive 권한 승인 URL을 만들지 못했습니다.', 'error');
      return;
    }
    setOdAuthUrl(res.authUrl);
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    const res = await testGitHubConnection({ owner, repo, branch, accessToken });
    setTesting(false);
    if (res.ok) {
      setTestResult({
        ok: true,
        message: `연결 확인 완료 · ${res.fullName} (${res.repoPrivate ? '비공개 저장소' : '공개 저장소'}, 현재 ${formatBytes(
          res.repoSizeKb * 1024
        )})`,
        repoPrivate: res.repoPrivate,
        repoSizeKb: res.repoSizeKb,
      });
    } else {
      setTestResult({
        ok: false,
        message: res.error || '연결에 실패했습니다.',
        repoPrivate: true,
        repoSizeKb: 0,
      });
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    setSaving(true);
    try {
      const check = await testGitHubConnection({ owner, repo, branch, accessToken });
      if (!check.ok) {
        setTestResult({
          ok: false,
          message: check.error || 'GitHub 연결 검증 실패',
          repoPrivate: true,
          repoSizeKb: 0,
        });
        setSaving(false);
        return;
      }

      await saveGitHubConfig(
        workspace.id,
        {
          owner: owner.trim(),
          repo: repo.trim(),
          branch: branch.trim() || check.defaultBranch || 'main',
          basePath: basePath.trim(),
          accessToken: accessToken.trim(),
          repoPrivate: check.repoPrivate,
          repoSizeKb: check.repoSizeKb,
        },
        user,
        Boolean(githubConfig)
      );

      setTestResult({
        ok: true,
        message: `연동 저장 완료 · ${check.fullName}`,
        repoPrivate: check.repoPrivate,
        repoSizeKb: check.repoSizeKb,
      });
      onToast('GitHub 무료 파일 저장소가 워크스페이스에 연동되었습니다.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '저장소 설정 저장 실패', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDisconnect = async () => {
    if (!isAdmin) return;
    setSaving(true);
    try {
      await disconnectGitHubConfig(workspace.id, user);
      setOwner('');
      setRepo('');
      setBranch('main');
      setBasePath('nas-files');
      setAccessToken('');
      setTestResult(null);
      onToast('GitHub 저장소 연결이 해제되었습니다.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '연결 해제 실패', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleMigrateAll = async () => {
    if (!githubConfig || inlineFiles.length === 0) return;
    setMigratingAll(true);
    let successCount = 0;
    for (const fileNode of inlineFiles) {
      try {
        await migrateInlineNodeToGitHub(workspace.id, fileNode, githubConfig, user);
        successCount++;
      } catch (err) {
        console.error('Migration failed for', fileNode.name, err);
      }
    }
    setMigratingAll(false);
    onToast(`${successCount}개 파일을 GitHub 저장소로 이전했습니다.`);
  };

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="px-6 py-5 bg-white border-b border-slate-200">
        <h1 className="text-lg font-semibold text-slate-900">저장소 연동 (Microsoft OneDrive · Cloudflare R2 · GitHub · Firebase)</h1>
        <p className="text-xs text-slate-500 mt-1">
          Firebase는 메타데이터·권한·검색을 담당하고, 실제 파일은 Microsoft OneDrive, Cloudflare R2,
          GitHub 중 연결한 곳에 저장합니다.
        </p>
      </div>

      <div className="p-6 max-w-5xl space-y-8">
        {/* Flat KPI Row (No Nested Cards) */}
        <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-200">
          <div className="p-5">
            <p className="text-xs text-slate-500 mb-1">현재 파일 저장 엔진</p>
            <p className="text-base font-semibold text-slate-900 flex items-center gap-2">
              {oneDriveActive ? (
                <>
                  <Cloud className="w-4 h-4 text-indigo-600 shrink-0" />
                  <span className="truncate">Microsoft OneDrive</span>
                </>
              ) : r2Active ? (
                <>
                  <CloudUpload className="w-4 h-4 text-sky-600 shrink-0" />
                  <span className="truncate">Cloudflare R2</span>
                </>
              ) : workspace.githubConnected ? (
                <>
                  <GitBranch className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span className="truncate">{workspace.githubRepoLabel}</span>
                </>
              ) : (
                <>
                  <HardDrive className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>Firebase 빠른 저장소</span>
                </>
              )}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              {oneDriveActive
                ? `저장 폴더 ${githubConfig?.repo || DEFAULT_ONEDRIVE_ROOT_FOLDER} · 총 용량 100GB`
                : r2Active
                  ? `버킷 ${githubConfig?.repo || DEFAULT_R2_BUCKET} · 파일당 최대 5GB`
                  : workspace.githubConnected
                    ? '파일당 최대 24MB · 무료 GitHub API'
                    : '파일당 최대 500KB · OneDrive·R2·GitHub 연결 권장'}
            </p>
          </div>

          <div className="p-5">
            <p className="text-xs text-slate-500 mb-1">워크스페이스 누적 파일</p>
            <p className="text-xl font-bold font-mono tabular-nums text-slate-900">
              {activeFiles.length}개 · {formatBytes(Math.max(0, workspace.totalBytes))}
            </p>
            <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
              OneDrive {odFileCount} · R2 {r2FileCount} · GitHub {plainGithubFileCount} · Firebase{' '}
              {inlineFiles.length} · 링크 {externalFiles.length}
            </p>
          </div>

          <div className="p-5">
            {oneDriveActive ? (
              <>
                <p className="text-xs text-slate-500 mb-1">총 용량 100GB</p>
                <p className="text-xl font-bold font-mono tabular-nums text-slate-900">
                  {formatBytes(odUsage.usedBytes)} / 100 GB
                </p>
                <div className="mt-2 h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      odUsage.percent >= 100 ? 'bg-red-500' : odUsage.percent >= 80 ? 'bg-amber-500' : 'bg-emerald-500'
                    }`}
                    style={{ width: `${Math.max(2, odUsage.percent)}%` }}
                  />
                </div>
                <p className="text-xs text-slate-500 mt-1.5">
                  남은 여유 {formatBytes(odUsage.remainingBytes)}
                </p>
              </>
            ) : (
              <>
                <p className="text-xs text-slate-500 mb-1">총 용량 9GB</p>
                <p className="text-xl font-bold font-mono tabular-nums text-slate-900">
                  {formatBytes(r2Usage.usedBytes)} / 9 GB
                </p>
                <div className="mt-2 h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      r2Usage.percent >= 100 ? 'bg-red-500' : r2Usage.percent >= 80 ? 'bg-amber-500' : 'bg-emerald-500'
                    }`}
                    style={{ width: `${Math.max(2, r2Usage.percent)}%` }}
                  />
                </div>
                <p className="text-xs text-slate-500 mt-1.5">
                  남은 여유 {formatBytes(r2Usage.remainingBytes)}
                </p>
              </>
            )}
          </div>
        </div>

        {/* Batch Migrate Callout if inline files exist & GitHub is connected */}
        {workspace.githubConnected && githubConfig && inlineFiles.length > 0 && isAdmin && (
          <div className="bg-blue-50 border border-blue-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-semibold text-blue-950">
                Firebase 임시 저장 파일 {inlineFiles.length}개를 GitHub로 이전할 수 있습니다
              </h2>
              <p className="text-xs text-blue-800 mt-1">
                GitHub 연동 전에 업로드된 파일을 연결된 리포지토리({githubConfig.owner}/{githubConfig.repo})로
                일괄 이동해 Firestore 용량을 비웁니다.
              </p>
            </div>
            <button
              type="button"
              onClick={handleMigrateAll}
              disabled={migratingAll}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg whitespace-nowrap"
            >
              <CloudUpload className="w-4 h-4" />
              {migratingAll ? '이전 중...' : '일괄 GitHub 이전'}
            </button>
          </div>
        )}

        {/* Cloudflare R2 Free Storage (10GB free · 9GB guard) */}
        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                Cloudflare R2
                {r2Active ? (
                  <span className="px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded">
                    연결됨
                  </span>
                ) : (
                  <span className="px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 bg-slate-100 border border-slate-200 rounded">
                    미연결
                  </span>
                )}
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Worker가 로그인 토큰을 검증한 뒤 Presigned URL만 발급합니다. 파일 본문은 브라우저에서 R2로 직접
                전송되고, R2 비밀키는 Worker에만 있습니다.
              </p>
            </div>
            {r2Active && isAdmin && (
              <button
                type="button"
                onClick={handleDisconnectR2}
                disabled={r2Saving}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Unlink className="w-3.5 h-3.5" />
                연결 해제
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-5">
            <div className="p-4 rounded-lg bg-slate-50 border border-slate-200">
              <p className="text-[11px] text-slate-500 mb-1">R2 사용량</p>
              <p className="text-lg font-bold font-mono tabular-nums text-slate-900">
                {formatBytes(r2Usage.usedBytes)}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">R2 파일 {r2FileCount}개</p>
            </div>
            <div className="p-4 rounded-lg bg-slate-50 border border-slate-200">
              <p className="text-[11px] text-slate-500 mb-1">총 용량</p>
              <p className="text-lg font-bold font-mono tabular-nums text-slate-900">9 GB</p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                남은 여유 {formatBytes(r2Usage.remainingBytes)}
              </p>
            </div>
            <div className="p-4 rounded-lg bg-slate-50 border border-slate-200">
              <p className="text-[11px] text-slate-500 mb-1">워크스페이스 전체 파일</p>
              <p className="text-lg font-bold font-mono tabular-nums text-slate-900">
                {formatBytes(workspaceFileBytes)}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">{activeFiles.length}개 · 전송 방식 합계</p>
            </div>
          </div>

          <div className="mb-5">
            <div className="h-2 w-full rounded-full bg-slate-200 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${
                  r2Usage.percent >= 100 ? 'bg-red-500' : r2Usage.percent >= 80 ? 'bg-amber-500' : 'bg-emerald-500'
                }`}
                style={{ width: `${Math.max(2, r2Usage.percent)}%` }}
              />
            </div>
            <p className="text-[11px] text-slate-500 mt-1.5">
              {formatBytes(r2Usage.usedBytes)} / 9 GB 사용 중
            </p>
          </div>

          {!isAdmin ? (
            <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600 flex items-start gap-2.5">
              <Lock className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
              <div>
                <p className="font-medium text-slate-800">관리자 전용 설정 영역입니다</p>
                <p className="mt-1">
                  {r2Active
                    ? `현재 Cloudflare R2(${githubConfig?.repo || DEFAULT_R2_BUCKET})에 연결되어 파일 업로드/다운로드가 활성화되어 있습니다.`
                    : '소유자 또는 관리자가 R2를 연결하면 파일당 최대 5GB까지 업로드할 수 있습니다.'}
                </p>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSaveR2} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Worker URL (Presigned URL 발급기)
                  </label>
                  <input
                    type="url"
                    required
                    value={r2WorkerUrl}
                    onChange={(e) => setR2WorkerUrl(e.target.value)}
                    placeholder={DEFAULT_R2_WORKER_URL}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-sky-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">버킷 이름</label>
                  <input
                    type="text"
                    required
                    value={r2Bucket}
                    onChange={(e) => setR2Bucket(e.target.value)}
                    placeholder={DEFAULT_R2_BUCKET}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-sky-600"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setR2WorkerUrl(DEFAULT_R2_WORKER_URL);
                    setR2Bucket(DEFAULT_R2_BUCKET);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap"
                >
                  기본값(배포된 Worker) 채우기
                </button>
                <span className="text-[11px] text-slate-500 font-mono truncate">{DEFAULT_R2_WORKER_URL}</span>
              </div>

              {r2TestResult && (
                <div
                  className={`p-3 rounded-lg text-xs flex items-start gap-2 border ${
                    r2TestResult.ok
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-red-50 border-red-200 text-red-800'
                  }`}
                >
                  {r2TestResult.ok ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  ) : (
                    <ShieldAlert className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  )}
                  <span>{r2TestResult.message}</span>
                </div>
              )}

              <div className="pt-1 flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={handleTestR2}
                  disabled={r2Testing || r2Saving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${r2Testing ? 'animate-spin' : ''}`} />
                  {r2Testing ? '확인 중...' : 'Worker 연결 테스트'}
                </button>
                <button
                  type="submit"
                  disabled={r2Saving || r2Testing}
                  className="px-4 py-2 text-xs font-medium text-white bg-sky-600 hover:bg-sky-700 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
                >
                  {r2Saving ? '저장 중...' : r2Active ? 'R2 설정 업데이트' : 'R2 연결 활성화'}
                </button>
              </div>

              {(githubActive || oneDriveActive) && (
                <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                  지금은 {oneDriveActive ? 'Microsoft OneDrive' : 'GitHub 저장소'}가 연결되어 있습니다. R2로 바꾸려면
                  해당 카드에서 [연결 해제] 후 R2를 활성화해 주세요.
                </p>
              )}
            </form>
          )}
        </div>

        {/* Microsoft OneDrive */}
        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <Cloud className="w-4 h-4 text-indigo-600" />
                Microsoft OneDrive
                {oneDriveActive ? (
                  <span className="px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded">
                    연결됨
                  </span>
                ) : (
                  <span className="px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 bg-slate-100 border border-slate-200 rounded">
                    미연결
                  </span>
                )}
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Microsoft 계정의 OneDrive에 파일을 저장합니다. 총 용량{' '}
                <strong className="text-slate-700">100GB</strong>
              </p>
            </div>
            {oneDriveActive && isAdmin && (
              <button
                type="button"
                onClick={handleDisconnectOneDrive}
                disabled={odSaving}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Unlink className="w-3.5 h-3.5" />
                연결 해제
              </button>
            )}
          </div>

          <div className="mb-5">
            {odStatus?.connected ? (
              <div className="p-3 rounded-lg text-xs flex items-start gap-2 border bg-emerald-50 border-emerald-200 text-emerald-900">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <span>
                  Microsoft OneDrive 연결됨 · {odStatus.ownerName || odStatus.ownerEmail || 'Microsoft 계정'}
                  {odStatus.ownerEmail && odStatus.ownerName ? ` (${odStatus.ownerEmail})` : ''}
                </span>
              </div>
            ) : odStatus && odStatus.configured ? (
              <div className="p-3 rounded-lg text-xs flex items-start gap-2 border bg-amber-50 border-amber-200 text-amber-900">
                <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  Worker는 OneDrive 설정을 갖추고 있지만 Microsoft 계정 권한 승인이 아직 완료되지 않았습니다.{' '}
                  {odStatus.error ? `(${odStatus.error})` : ''} 아래 [OneDrive 권한 승인]으로 Microsoft 로그인·동의를
                  진행해 주세요.
                </span>
              </div>
            ) : odStatus && !odStatus.configured ? (
              <div className="p-3 rounded-lg text-xs flex items-start gap-2 border bg-slate-50 border-slate-200 text-slate-600">
                <ShieldAlert className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                <span>Worker에 OneDrive 앱 자격증명(MS_CLIENT_ID/MS_CLIENT_SECRET)이 아직 등록되지 않았습니다.</span>
              </div>
            ) : null}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-5">
            <div className="p-4 rounded-lg bg-slate-50 border border-slate-200">
              <p className="text-[11px] text-slate-500 mb-1">사용량</p>
              <p className="text-lg font-bold font-mono tabular-nums text-slate-900">
                {formatBytes(odUsage.usedBytes)} / 100 GB
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">OneDrive 파일 {odFileCount}개 (휴지통 제외)</p>
            </div>
            <div className="p-4 rounded-lg bg-slate-50 border border-slate-200">
              <p className="text-[11px] text-slate-500 mb-1">남은 여유</p>
              <p className="text-lg font-bold font-mono tabular-nums text-slate-900">
                남은 여유 {formatBytes(odUsage.remainingBytes)}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">총 용량 100GB</p>
            </div>
          </div>

          <div className="mb-5">
            <div className="h-2 w-full rounded-full bg-slate-200 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${
                  odUsage.percent >= 100 ? 'bg-red-500' : odUsage.percent >= 80 ? 'bg-amber-500' : 'bg-indigo-500'
                }`}
                style={{ width: `${Math.max(2, odUsage.percent)}%` }}
              />
            </div>
            <p className="text-[11px] text-slate-500 mt-1.5">
              {formatBytes(odUsage.usedBytes)} / 100 GB 사용 중 · 남은 여유 {formatBytes(odUsage.remainingBytes)}
            </p>
          </div>

          {!isAdmin ? (
            <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600 flex items-start gap-2.5">
              <Lock className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
              <div>
                <p className="font-medium text-slate-800">관리자 전용 설정 영역입니다</p>
                <p className="mt-1">
                  {oneDriveActive
                    ? `현재 Microsoft OneDrive(${githubConfig?.repo || DEFAULT_ONEDRIVE_ROOT_FOLDER})에 연결되어 파일 업로드/다운로드가 활성화되어 있습니다.`
                    : '소유자 또는 관리자가 OneDrive를 연결하면 총 용량 100GB를 쓸 수 있습니다.'}
                </p>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSaveOneDrive} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Worker URL (OneDrive Graph 게이트웨이)
                  </label>
                  <input
                    type="url"
                    required
                    value={odWorkerUrl}
                    onChange={(e) => setOdWorkerUrl(e.target.value)}
                    placeholder={DEFAULT_ONEDRIVE_WORKER_URL}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    OneDrive 저장 폴더 (루트 아래)
                  </label>
                  <input
                    type="text"
                    required
                    value={odRootFolder}
                    onChange={(e) => setOdRootFolder(e.target.value)}
                    placeholder={DEFAULT_ONEDRIVE_ROOT_FOLDER}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setOdWorkerUrl(DEFAULT_ONEDRIVE_WORKER_URL);
                    setOdRootFolder(DEFAULT_ONEDRIVE_ROOT_FOLDER);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap"
                >
                  기본값(배포된 Worker) 채우기
                </button>
                <span className="text-[11px] text-slate-500 font-mono truncate">{DEFAULT_ONEDRIVE_WORKER_URL}</span>
              </div>

              {odTestResult && (
                <div
                  className={`p-3 rounded-lg text-xs flex items-start gap-2 border ${
                    odTestResult.ok
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-red-50 border-red-200 text-red-800'
                  }`}
                >
                  {odTestResult.ok ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  ) : (
                    <ShieldAlert className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  )}
                  <span>{odTestResult.message}</span>
                </div>
              )}

              {odAuthUrl && (
                <div className="p-3 rounded-lg text-xs bg-indigo-50 border border-indigo-200 text-indigo-900 space-y-1.5">
                  <p className="font-medium">아래 링크를 눌러 Microsoft 계정으로 로그인하고 OneDrive 권한(파일 읽기·쓰기, 오프라인 액세스)을 승인해 주세요.</p>
                  <a
                    href={odAuthUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-semibold text-indigo-700 underline"
                  >
                    Microsoft 로그인 · OneDrive 권한 승인 열기 ↗
                  </a>
                  <p className="text-[11px] text-indigo-700/80">
                    승인 후 돌아온 창에 "연결 완료"가 뜨면 이 화면에서 [연결 테스트]를 눌러 확인하세요.
                  </p>
                </div>
              )}

              <div className="pt-1 flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={handleTestOneDrive}
                  disabled={odTesting || odSaving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${odTesting ? 'animate-spin' : ''}`} />
                  {odTesting ? '확인 중...' : '연결 테스트'}
                </button>
                <button
                  type="button"
                  onClick={handlePrepareOneDriveAuth}
                  disabled={odAuthLoading || odSaving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-indigo-700 bg-white border border-indigo-300 hover:bg-indigo-50 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
                >
                  <Cloud className="w-3.5 h-3.5" />
                  {odAuthLoading ? '준비 중...' : 'OneDrive 권한 승인'}
                </button>
                <button
                  type="submit"
                  disabled={odSaving || odTesting}
                  className="px-4 py-2 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
                >
                  {odSaving ? '저장 중...' : oneDriveActive ? 'OneDrive 설정 업데이트' : 'OneDrive 연결 활성화'}
                </button>
              </div>

              {(r2Active || githubActive) && (
                <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                  지금은 {r2Active ? 'Cloudflare R2' : 'GitHub 저장소'}가 연결되어 있습니다. OneDrive로 바꾸려면 해당
                  카드에서 [연결 해제] 후 OneDrive를 활성화해 주세요. (이미 올린 r2:// 파일은 그대로 열고 삭제할 수
                  있습니다)
                </p>
              )}
            </form>
          )}
        </div>

        {/* GitHub Connection Form + 3-Step Guide */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6">
            <div className="flex items-center justify-between gap-3 mb-5">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">GitHub 리포지토리 연결 설정</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  관리자가 한 번 연동하면 워크스페이스 팀원 전체가 별도 설정 없이 파일을 업로드·다운로드합니다.
                </p>
              </div>
              {workspace.githubConnected && isAdmin && !r2Active && !oneDriveActive && (
                <button
                  type="button"
                  onClick={handleDisconnect}
                  disabled={saving}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <Unlink className="w-3.5 h-3.5" />
                  연결 해제
                </button>
              )}
            </div>

            {oneDriveActive ? (
              <div className="p-4 rounded-lg bg-indigo-50 border border-indigo-200 text-xs text-indigo-900 flex items-start gap-2.5">
                <Cloud className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-medium">지금은 Microsoft OneDrive가 파일 저장 엔진입니다</p>
                  <p className="mt-1">
                    OneDrive와 GitHub는 같은 저장소 설정을 공유하므로 동시에 쓸 수 없습니다. GitHub로 바꾸려면 위
                    OneDrive 카드에서 [연결 해제]를 누른 뒤 아래에 GitHub 저장소를 연동하세요. (이미 OneDrive에
                    올린 파일은 목록에 그대로 남습니다)
                  </p>
                </div>
              </div>
            ) : r2Active ? (
              <div className="p-4 rounded-lg bg-sky-50 border border-sky-200 text-xs text-sky-900 flex items-start gap-2.5">
                <CloudUpload className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-medium">지금은 Cloudflare R2가 파일 저장 엔진입니다</p>
                  <p className="mt-1">
                    R2와 GitHub는 같은 저장소 설정을 공유하므로 동시에 쓸 수 없습니다. GitHub로 바꾸려면 위 R2
                    카드에서 [연결 해제]를 누른 뒤 아래에 GitHub 저장소를 연동하세요. (이미 R2에 올린 파일은
                    목록에 그대로 남습니다)
                  </p>
                </div>
              </div>
            ) : !isAdmin ? (
              <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600 flex items-start gap-2.5">
                <Lock className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                <div>
                  <p className="font-medium text-slate-800">관리자 전용 설정 영역입니다</p>
                  <p className="mt-1">
                    {workspace.githubConnected
                      ? `현재 ${workspace.githubRepoLabel} 저장소에 연결되어 파일 업로드/다운로드가 활성화되어 있습니다.`
                      : '소유자 또는 관리자가 GitHub 저장소를 연동하면 파일당 최대 24MB까지 업로드할 수 있습니다.'}
                  </p>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSave} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      GitHub 계정 또는 조직명 (Owner)
                    </label>
                    <input
                      type="text"
                      required
                      value={owner}
                      onChange={(e) => setOwner(e.target.value)}
                      placeholder="예: my-company-org"
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      리포지토리 이름 (Repo)
                    </label>
                    <input
                      type="text"
                      required
                      value={repo}
                      onChange={(e) => setRepo(e.target.value)}
                      placeholder="예: company-nas-storage"
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      브랜치 (Branch)
                    </label>
                    <input
                      type="text"
                      required
                      value={branch}
                      onChange={(e) => setBranch(e.target.value)}
                      placeholder="main"
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      저장 기본 경로 (Base Folder)
                    </label>
                    <input
                      type="text"
                      value={basePath}
                      onChange={(e) => setBasePath(e.target.value)}
                      placeholder="nas-files"
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    GitHub Fine-Grained Personal Access Token
                  </label>
                  <div className="relative">
                    <input
                      type={showToken ? 'text' : 'password'}
                      required
                      value={accessToken}
                      onChange={(e) => setAccessToken(e.target.value)}
                      placeholder="github_pat_... 또는 ghp_..."
                      className="w-full pl-3 pr-10 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                    />
                    <button
                      type="button"
                      onClick={() => setShowToken((prev) => !prev)}
                      aria-label={showToken ? '토큰 숨기기' : '토큰 보기'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                    >
                      {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">
                    보안을 위해 반드시 이 NAS 전용 리포지토리 1개에만 Contents(Read & Write) 권한이 부여된 Fine-Grained 토큰을 사용하세요.
                  </p>
                </div>

                {testResult && (
                  <div
                    className={`p-3 rounded-lg text-xs flex items-start gap-2 border ${
                      testResult.ok
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        : 'bg-red-50 border-red-200 text-red-800'
                    }`}
                  >
                    {testResult.ok ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    ) : (
                      <ShieldAlert className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    )}
                    <span>{testResult.message}</span>
                  </div>
                )}

                <div className="pt-2 flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={handleTest}
                    disabled={testing || saving}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${testing ? 'animate-spin' : ''}`} />
                    {testing ? '연결 확인 중...' : '연결 테스트'}
                  </button>
                  <button
                    type="submit"
                    disabled={saving || testing}
                    className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
                  >
                    {saving ? '저장 중...' : '저장 및 GitHub 연동 적용'}
                  </button>
                </div>
              </form>
            )}
          </div>

          {/* 3-Step Free Setup Guide */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <h2 className="text-sm font-semibold text-slate-900">무료 GitHub 저장소 3분 준비 가이드</h2>
            <ol className="space-y-4 text-xs text-slate-600 leading-relaxed">
              <li>
                <p className="font-semibold text-slate-900 mb-1">01. 비공개 리포지토리 생성</p>
                GitHub에서 새 리포지토리(예: <code className="font-mono text-slate-800">company-nas-files</code>)를{' '}
                <strong className="text-slate-900">Private</strong>으로 만들고{' '}
                <strong className="text-slate-900">Add a README file</strong>을 체크해 초기 브랜치(main)를
                생성합니다.
              </li>
              <li>
                <p className="font-semibold text-slate-900 mb-1">02. 전용 토큰(Fine-Grained PAT) 발급</p>
                GitHub Settings → Developer settings → Personal access tokens → Fine-grained tokens에서{' '}
                <strong className="text-slate-900">Only select repositories</strong>로 위 리포지토리만 선택한 뒤,
                Repository permissions의 <strong className="text-slate-900">Contents: Read and write</strong>를
                허용합니다.
              </li>
              <li>
                <p className="font-semibold text-slate-900 mb-1">03. 연결 테스트 및 저장</p>
                왼쪽 입력란에 계정명·리포지토리명·토큰을 넣고 연결 테스트 후 저장하면, 모든 팀원이 즉시
                파일당 최대 24MB까지 무료로 업로드·다운로드할 수 있습니다.
              </li>
            </ol>
          </div>
        </div>

        {/* Workspace Audit Activity Log */}
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">최근 사내 NAS 활동 로그</h2>
              <p className="text-[11px] text-slate-500 mt-0.5">
                최신순으로 최대 {activities.length}건까지 표시합니다.
                {activityQuery.trim() ? ` 검색 결과 ${filteredActivities.length}건` : ''}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={activityQuery}
                  onChange={(e) => {
                    setActivityQuery(e.target.value);
                    setActivityLimit(ACTIVITY_PAGE_SIZE);
                  }}
                  placeholder="파일명·내용·사용자 검색"
                  aria-label="활동 로그 검색"
                  className="w-48 sm:w-56 pl-8 pr-2.5 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                />
              </div>
              <span className="text-xs font-mono tabular-nums text-slate-500 whitespace-nowrap">
                {visibleActivities.length} / {filteredActivities.length}건
              </span>
            </div>
          </div>
          {filteredActivities.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              {activityQuery.trim() ? '검색어와 일치하는 활동이 없습니다.' : '아직 기록된 활동이 없습니다.'}
            </div>
          ) : (
            <>
              {/* 데스크톱: 표 */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50/80 border-b border-slate-200 text-slate-500 font-medium">
                      <th className="py-2.5 px-4">일시</th>
                      <th className="py-2.5 px-4">사용자</th>
                      <th className="py-2.5 px-4">대상</th>
                      <th className="py-2.5 px-4">내용</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visibleActivities.map((act) => (
                      <tr key={act.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                          {formatTimestamp(act.createdAt)}
                        </td>
                        <td className="py-2.5 px-4 font-medium text-slate-900 whitespace-nowrap">
                          {act.actorName}
                        </td>
                        <td className="py-2.5 px-4 text-slate-800 max-w-[220px] truncate">
                          {act.targetName}
                        </td>
                        <td className="py-2.5 px-4 text-slate-600">{act.details}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {/* 모바일: 카드 목록 */}
              <ul className="md:hidden divide-y divide-slate-100">
                {visibleActivities.map((act) => (
                  <li key={act.id} className="px-4 py-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 truncate">{act.actorName}</span>
                      <span className="text-[11px] font-mono tabular-nums text-slate-500 whitespace-nowrap">
                        {formatTimestamp(act.createdAt)}
                      </span>
                    </div>
                    <p className="text-xs font-medium text-slate-800 mt-1 break-all">{act.targetName}</p>
                    <p className="text-[11px] text-slate-500 mt-0.5 break-words">{act.details}</p>
                  </li>
                ))}
              </ul>
              {filteredActivities.length > visibleActivities.length && (
                <div className="px-4 py-3 border-t border-slate-200 flex justify-center">
                  <button
                    type="button"
                    onClick={() =>
                      setActivityLimit((prev) => Math.min(prev + ACTIVITY_PAGE_SIZE, activities.length))
                    }
                    className="px-4 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors"
                  >
                    더 보기 ({Math.min(ACTIVITY_PAGE_SIZE, filteredActivities.length - visibleActivities.length)}건)
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
