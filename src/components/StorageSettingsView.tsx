import React, { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  CheckCircle2,
  CloudUpload,
  Eye,
  EyeOff,
  GitBranch,
  HardDrive,
  Lock,
  RefreshCw,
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
  migrateInlineNodeToGitHub,
  saveGitHubConfig,
} from '../lib/nasService';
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

  const [owner, setOwner] = useState(githubConfig?.owner || '');
  const [repo, setRepo] = useState(githubConfig?.repo || '');
  const [branch, setBranch] = useState(githubConfig?.branch || 'main');
  const [basePath, setBasePath] = useState(githubConfig?.basePath || 'nas-files');
  const [accessToken, setAccessToken] = useState(githubConfig?.accessToken || '');
  const [showToken, setShowToken] = useState(false);

  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [migratingAll, setMigratingAll] = useState(false);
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
        <h1 className="text-lg font-semibold text-slate-900">저장소 연동 (GitHub + Firebase)</h1>
        <p className="text-xs text-slate-500 mt-1">
          Firebase는 메타데이터·권한·검색을 담당하고, 무료 GitHub 비공개 리포지토리를 실제 파일
          저장소로 연결합니다.
        </p>
      </div>

      <div className="p-6 max-w-5xl space-y-8">
        {/* Flat KPI Row (No Nested Cards) */}
        <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-200">
          <div className="p-5">
            <p className="text-xs text-slate-500 mb-1">현재 파일 저장 엔진</p>
            <p className="text-base font-semibold text-slate-900 flex items-center gap-2">
              {workspace.githubConnected ? (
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
              {workspace.githubConnected
                ? '파일당 최대 24MB · 무료 GitHub API'
                : '파일당 최대 500KB · GitHub 연결 권장'}
            </p>
          </div>

          <div className="p-5">
            <p className="text-xs text-slate-500 mb-1">워크스페이스 누적 파일</p>
            <p className="text-xl font-bold font-mono tabular-nums text-slate-900">
              {activeFiles.length}개 · {formatBytes(Math.max(0, workspace.totalBytes))}
            </p>
            <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
              GitHub {githubFiles.length} · Firebase {inlineFiles.length} · 링크 {externalFiles.length}
            </p>
          </div>

          <div className="p-5">
            <p className="text-xs text-slate-500 mb-1">무료 플랫폼 기준 한도</p>
            <p className="text-base font-semibold text-slate-900">월 0원 운영</p>
            <p className="text-xs text-slate-500 mt-1">
              Firestore 일일 50K 읽기 · GitHub 비공개 저장소 무료
            </p>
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
              {workspace.githubConnected && isAdmin && (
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

            {!isAdmin ? (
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
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">최근 사내 NAS 활동 로그</h2>
            <span className="text-xs font-mono tabular-nums text-slate-500">최근 {activities.length}건</span>
          </div>
          {activities.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">아직 기록된 활동이 없습니다.</div>
          ) : (
            <div className="overflow-x-auto">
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
                  {activities.slice(0, 20).map((act) => (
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
          )}
        </div>
      </div>
    </div>
  );
}
