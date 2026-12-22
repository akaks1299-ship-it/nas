import React, { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import { Check, Copy, KeyRound, Pencil, Plus, Trash2, UserMinus } from 'lucide-react';
import type { Workspace, WorkspaceInvite, WorkspaceMember, WorkspaceRole } from '../types/nas';
import {
  createInviteCode,
  deleteInviteCode,
  listWorkspaceInvites,
  removeMember,
  toggleInviteCode,
  updateMemberNickname,
  updateMemberRole,
  updateWorkspaceMeta,
} from '../lib/nasService';
import {
  canAdminWorkspace,
  formatTimestamp,
  getRoleLabel,
  isNicknameMissing,
  SCHEMA_LIMITS,
} from '../lib/validation';
import { NicknameModal } from './NicknameModal';

interface TeamManagementViewProps {
  workspace: Workspace;
  user: User;
  currentRole: WorkspaceRole | null;
  members: WorkspaceMember[];
  onToast: (msg: string, tone?: 'default' | 'error') => void;
  /** 내 호칭 수정 모달 열기 */
  onEditMyNickname?: () => void;
}

export function TeamManagementView({
  workspace,
  user,
  currentRole,
  members,
  onToast,
  onEditMyNickname,
}: TeamManagementViewProps) {
  const isAdmin = canAdminWorkspace(currentRole);

  const [invites, setInvites] = useState<WorkspaceInvite[]>([]);
  const [inviteRole, setInviteRole] = useState<'admin' | 'editor' | 'viewer'>('editor');
  const [creatingInvite, setCreatingInvite] = useState(false);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  const [wsName, setWsName] = useState(workspace.name);
  const [wsDesc, setWsDesc] = useState(workspace.description);
  const [savingWs, setSavingWs] = useState(false);
  // 관리자가 다른 팀원의 호칭을 고치는 모달 대상
  const [editingMember, setEditingMember] = useState<WorkspaceMember | null>(null);

  useEffect(() => {
    setWsName(workspace.name);
    setWsDesc(workspace.description);
  }, [workspace.id, workspace.name, workspace.description]);

  const refreshInvites = async () => {
    if (!isAdmin) return;
    try {
      const data = await listWorkspaceInvites(workspace.id);
      setInvites(
        data.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0))
      );
    } catch (err) {
      console.error(err);
    }
  };

  useEffect(() => {
    void refreshInvites();
  }, [workspace.id, isAdmin]);

  const handleCreateInvite = async () => {
    if (!isAdmin) return;
    setCreatingInvite(true);
    try {
      const code = await createInviteCode(workspace, inviteRole, user);
      try {
        await navigator.clipboard.writeText(code);
        setCopiedCode(code);
        onToast(`초대 코드(${code})가 발급되어 복사되었습니다. 7일 후 만료됩니다.`);
      } catch {
        onToast(`초대 코드(${code})가 발급되었습니다. 7일 후 만료됩니다. (자동 복사 실패)`);
      }
      await refreshInvites();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '초대 코드 발급 실패', 'error');
    } finally {
      setCreatingInvite(false);
    }
  };

  const handleCopyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      onToast('초대 코드 복사에 실패했습니다. 브라우저 권한을 확인해 주세요.', 'error');
      return;
    }
    setCopiedCode(code);
    onToast(`초대 코드 ${code}가 복사되었습니다.`);
    setTimeout(() => setCopiedCode((prev) => (prev === code ? null : prev)), 2000);
  };

  const handleToggleInvite = async (inv: WorkspaceInvite) => {
    try {
      await toggleInviteCode(workspace.id, inv.code, !inv.active);
      await refreshInvites();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '초대 코드 상태 변경 실패', 'error');
    }
  };

  const handleDeleteInvite = async (inv: WorkspaceInvite) => {
    if (!window.confirm(`초대 코드 ${inv.code}를 삭제할까요? 이 코드로는 더 이상 합류할 수 없습니다.`)) {
      return;
    }
    try {
      await deleteInviteCode(workspace.id, inv.code);
      await refreshInvites();
      onToast('초대 코드를 삭제했습니다.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '초대 코드 삭제 실패', 'error');
    }
  };

  const handleRoleChange = async (member: WorkspaceMember, nextRole: 'admin' | 'editor' | 'viewer') => {
    try {
      await updateMemberRole(workspace.id, member.uid, nextRole, member.department);
      onToast(`${member.displayName}님의 권한이 ${getRoleLabel(nextRole)}(으)로 변경되었습니다.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '권한 변경 실패', 'error');
    }
  };

  const handleRemoveMember = async (member: WorkspaceMember) => {
    try {
      await removeMember(workspace.id, member.uid);
      onToast(`${member.displayName}님이 워크스페이스에서 제외되었습니다.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '팀원 제외 실패', 'error');
    }
  };

  const handleSaveWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    setSavingWs(true);
    try {
      await updateWorkspaceMeta(workspace.id, wsName, wsDesc);
      onToast('워크스페이스 정보가 업데이트되었습니다.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '정보 수정 실패', 'error');
    } finally {
      setSavingWs(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="px-6 py-5 bg-white border-b border-slate-200">
        <h1 className="text-lg font-semibold text-slate-900">팀원 및 접근 권한</h1>
        <p className="text-xs text-slate-500 mt-1">
          초대 코드로 사내 팀원을 합류시키고, 편집자(업로드·수정) 또는 열람자(다운로드·코멘트) 권한을 관리합니다.
        </p>
      </div>

      <div className="p-6 max-w-5xl space-y-8">
        {/* Invite Code Management (Admins Only) */}
        {isAdmin && (
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-blue-600" />
                  사내 팀원 초대 코드
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  발급된 코드를 동료에게 공유하면 Google 로그인 후 바로 합류할 수 있습니다. 코드는 발급 후 7일이 지나면 만료됩니다.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <select
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value as 'admin' | 'editor' | 'viewer')}
                  className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                >
                  <option value="editor">편집자 권한으로 초대</option>
                  <option value="viewer">열람자 권한으로 초대</option>
                  <option value="admin">관리자 권한으로 초대</option>
                </select>
                <button
                  type="button"
                  onClick={handleCreateInvite}
                  disabled={creatingInvite}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {creatingInvite ? '발급 중...' : '새 초대 코드 발급'}
                </button>
              </div>
            </div>

            {invites.length === 0 ? (
              <div className="px-5 py-8 text-center text-xs text-slate-500">
                아직 발급된 초대 코드가 없습니다. 위 버튼을 눌러 회사 동료용 초대 코드를 생성하세요.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {invites.map((inv) => (
                  <div
                    key={inv.code}
                    className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                  >
                    <div className="flex items-center gap-3">
                      <code className="font-mono text-sm font-semibold text-slate-900 tracking-wide">
                        {inv.code}
                      </code>
                      <span className="text-slate-500">
                        {getRoleLabel(inv.role)} ·{' '}
                        {inv.active &&
                        inv.expiresAt &&
                        inv.expiresAt.toMillis() <= Date.now()
                          ? '만료됨'
                          : inv.active
                            ? '사용 가능'
                            : '비활성'}{' '}
                        ·{' '}
                        <span className="font-mono tabular-nums">{formatTimestamp(inv.createdAt)}</span>
                        {inv.expiresAt ? (
                          <>
                            {' '}· 만료{' '}
                            <span className="font-mono tabular-nums">
                              {formatTimestamp(inv.expiresAt)}
                            </span>
                          </>
                        ) : null}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleCopyCode(inv.code)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-md"
                      >
                        {copiedCode === inv.code ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        복사
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleToggleInvite(inv)}
                        className="px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-md"
                      >
                        {inv.active ? '중지' : '재활성화'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteInvite(inv)}
                        aria-label="초대 코드 삭제"
                        className="p-1.5 text-slate-400 hover:text-red-600 rounded-md"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Members Table */}
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">참여 중인 팀원</h2>
            <span className="text-xs font-mono tabular-nums text-slate-500">총 {members.length}명</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-slate-50/70 border-b border-slate-200 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-5 whitespace-nowrap">이름</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">호칭</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">권한</th>
                  <th className="py-2.5 px-4 text-right whitespace-nowrap">합류일</th>
                  {isAdmin && <th className="py-2.5 px-5 text-right whitespace-nowrap">관리</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {members.map((m) => (
                  <tr key={m.uid} className="hover:bg-slate-50/70">
                    <td className="py-3 px-5">
                      <div className="flex items-center gap-2.5">
                        {m.photoURL ? (
                          <img
                            src={m.photoURL}
                            alt={m.displayName}
                            referrerPolicy="no-referrer"
                            className="w-7 h-7 rounded-full object-cover border border-slate-200 shrink-0"
                          />
                        ) : (
                          <div className="w-7 h-7 rounded-full bg-slate-200 text-slate-700 text-xs font-semibold flex items-center justify-center shrink-0">
                            {m.displayName.charAt(0).toUpperCase()}
                          </div>
                        )}
                        <span className="font-medium text-slate-900 whitespace-nowrap">
                          {m.displayName}
                          {m.uid === user.uid && (
                            <span className="text-xs text-slate-400 font-normal ml-1.5">(나)</span>
                          )}
                        </span>
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600">
                      <div className="flex items-center gap-1.5 whitespace-nowrap">
                        <span className="text-slate-900">
                          {isNicknameMissing(m.department) ? '—' : m.department}
                        </span>
                        {m.uid === user.uid && onEditMyNickname && (
                          <button
                            type="button"
                            onClick={onEditMyNickname}
                            title="내 호칭 수정"
                            aria-label="내 호칭 수정"
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-medium text-blue-600 hover:bg-blue-50 rounded-md transition-colors whitespace-nowrap"
                          >
                            <Pencil className="w-3 h-3" />
                            수정
                          </button>
                        )}
                        {m.uid !== user.uid && isAdmin && m.role !== 'owner' && (
                          <button
                            type="button"
                            onClick={() => setEditingMember(m)}
                            title={`${m.displayName}님 호칭 수정`}
                            aria-label={`${m.displayName}님 호칭 수정`}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-medium text-blue-600 hover:bg-blue-50 rounded-md transition-colors whitespace-nowrap"
                          >
                            <Pencil className="w-3 h-3" />
                            수정
                          </button>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs">
                      {isAdmin && m.role !== 'owner' ? (
                        <select
                          value={m.role}
                          onChange={(e) =>
                            handleRoleChange(m, e.target.value as 'admin' | 'editor' | 'viewer')
                          }
                          className="px-2.5 py-1 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
                        >
                          <option value="admin">관리자</option>
                          <option value="editor">편집자</option>
                          <option value="viewer">열람자</option>
                        </select>
                      ) : (
                        <span className="text-slate-700 font-medium">{getRoleLabel(m.role)}</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs font-mono tabular-nums text-slate-500 text-right whitespace-nowrap">
                      {formatTimestamp(m.joinedAt)}
                    </td>
                    {isAdmin && (
                      <td className="py-3 px-5 text-right">
                        {m.role !== 'owner' && m.uid !== user.uid ? (
                          <button
                            type="button"
                            onClick={() => handleRemoveMember(m)}
                            title="팀원 제외"
                            className="inline-flex items-center gap-1 px-2 py-1 text-xs text-red-600 hover:bg-red-50 rounded-md"
                          >
                            <UserMinus className="w-3.5 h-3.5" />
                            제외
                          </button>
                        ) : (
                          <span className="text-xs text-slate-300">—</span>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Workspace Settings */}
        {isAdmin && (
          <form
            onSubmit={handleSaveWorkspace}
            className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 max-w-xl"
          >
            <h2 className="text-sm font-semibold text-slate-900">워크스페이스 기본 정보</h2>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">NAS 이름</label>
              <input
                type="text"
                required
                maxLength={SCHEMA_LIMITS.WORKSPACE_NAME_MAX}
                value={wsName}
                onChange={(e) => setWsName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">설명</label>
              <input
                type="text"
                maxLength={SCHEMA_LIMITS.WORKSPACE_DESC_MAX}
                value={wsDesc}
                onChange={(e) => setWsDesc(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
              />
            </div>
            <button
              type="submit"
              disabled={savingWs}
              className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg"
            >
              {savingWs ? '저장 중...' : '변경사항 저장'}
            </button>
          </form>
        )}
      </div>

      {editingMember && (
        <NicknameModal
          key={`${editingMember.uid}-${editingMember.department}`}
          title="팀원 호칭 수정"
          description={`${editingMember.displayName || '팀원'}님이 사용할 호칭을 정해 주세요.`}
          initialValue={isNicknameMissing(editingMember.department) ? '' : editingMember.department}
          allowClose
          onClose={() => setEditingMember(null)}
          submitLabel="저장"
          onSave={async (value) => {
            if (editingMember.role === 'owner') {
              throw new Error('소유자의 호칭은 관리자가 바꿀 수 없습니다.');
            }
            const saved = await updateMemberNickname(
              workspace.id,
              editingMember.uid,
              editingMember.role,
              value
            );
            setEditingMember(null);
            onToast(`${editingMember.displayName || '팀원'}님의 호칭이 '${saved}'(으)로 수정되었습니다.`);
          }}
        />
      )}
    </div>
  );
}
