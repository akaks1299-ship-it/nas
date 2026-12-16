import React, { useState } from 'react';
import type { User } from 'firebase/auth';
import { Building2, KeyRound, X } from 'lucide-react';
import { createWorkspace, joinWorkspaceByInvite } from '../lib/nasService';
import { SCHEMA_LIMITS } from '../lib/validation';

interface OnboardingModalProps {
  user: User;
  allowClose: boolean;
  onClose?: () => void;
  onCompleted: (workspaceId: string) => void;
}

export function OnboardingModal({
  user,
  allowClose,
  onClose,
  onCompleted,
}: OnboardingModalProps) {
  const [mode, setMode] = useState<'create' | 'join'>('create');
  const [wsName, setWsName] = useState('');
  const [wsDesc, setWsDesc] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [department, setDepartment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (mode === 'create') {
        if (!wsName.trim()) {
          throw new Error('회사 또는 팀 NAS 이름을 입력해 주세요.');
        }
        const wsId = await createWorkspace(user, wsName, wsDesc, department || '관리팀');
        onCompleted(wsId);
      } else {
        const res = await joinWorkspaceByInvite(user, inviteCode, department || '구성원');
        onCompleted(res.workspaceId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '처리 중 오류가 발생했습니다.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden">
        <div className="px-6 py-5 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">사내 NAS 워크스페이스 시작</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              새 사내 드라이브를 개설하거나 초대 코드로 팀에 합류하세요.
            </p>
          </div>
          {allowClose && onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="닫기"
              className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="p-6">
          {/* Interactive Segmented Tab Control */}
          <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg mb-5">
            <button
              type="button"
              onClick={() => {
                setMode('create');
                setError(null);
              }}
              className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                mode === 'create'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Building2 className="w-3.5 h-3.5" />
              새 회사 NAS 만들기
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('join');
                setError(null);
              }}
              className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                mode === 'join'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" />
              초대 코드로 합류
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'create' ? (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    회사 또는 팀 이름
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={SCHEMA_LIMITS.WORKSPACE_NAME_MAX}
                    value={wsName}
                    onChange={(e) => setWsName(e.target.value)}
                    placeholder="예: 에이펙스 스튜디오 공용 NAS"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    설명 (선택)
                  </label>
                  <input
                    type="text"
                    maxLength={SCHEMA_LIMITS.WORKSPACE_DESC_MAX}
                    value={wsDesc}
                    onChange={(e) => setWsDesc(e.target.value)}
                    placeholder="예: 사내 프로젝트 문서 및 디자인 에셋 공유 서버"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                  />
                </div>
              </>
            ) : (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  관리자에게 받은 초대 코드
                </label>
                <input
                  type="text"
                  required
                  maxLength={SCHEMA_LIMITS.INVITE_CODE_MAX}
                  value={inviteCode}
                  onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                  placeholder="예: TV-8K4M9P2X"
                  className="w-full px-3 py-2 text-sm font-mono uppercase bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                소속 부서 / 직무
              </label>
              <input
                type="text"
                maxLength={SCHEMA_LIMITS.DEPARTMENT_MAX}
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                placeholder="예: 개발팀, 디자인팀, 경영지원"
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
              />
            </div>

            {error && (
              <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2" role="alert">
                {error}
              </p>
            )}

            <div className="pt-2 flex items-center justify-end gap-2">
              {allowClose && onClose && (
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap"
                >
                  취소
                </button>
              )}
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
              >
                {submitting
                  ? '처리 중...'
                  : mode === 'create'
                    ? 'NAS 생성하기'
                    : '팀 드라이브 합류'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
