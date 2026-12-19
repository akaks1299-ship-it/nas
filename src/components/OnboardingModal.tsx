import React, { useState } from 'react';
import type { User } from 'firebase/auth';
import { KeyRound, X } from 'lucide-react';
import { joinWorkspaceByInvite } from '../lib/nasService';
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
  const [inviteCode, setInviteCode] = useState('');
  const [department, setDepartment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await joinWorkspaceByInvite(user, inviteCode, department.trim() || '구성원');
      onCompleted(res.workspaceId);
    } catch (err) {
      setError(err instanceof Error ? err.message : '처리 중 오류가 발생했습니다.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden">
        <div className="px-6 py-5 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-blue-600 shrink-0" />
              경남회관 NAS 입장
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              관리자에게 받은 초대 코드를 입력하면 바로 연결됩니다.
            </p>
          </div>
          {allowClose && onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="닫기"
              className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg transition-colors shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="p-6">
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="invite-code"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                초대 코드 <span className="text-red-500">*</span>
              </label>
              <input
                id="invite-code"
                type="text"
                required
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                maxLength={SCHEMA_LIMITS.INVITE_CODE_MAX}
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                placeholder="예: TV-8K4M9P2X"
                className="w-full px-3 py-2 text-sm font-mono uppercase bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
              />
            </div>

            <div>
              <label
                htmlFor="invite-department"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                소속 / 이름 <span className="text-slate-400 font-normal">(선택)</span>
              </label>
              <input
                id="invite-department"
                type="text"
                maxLength={SCHEMA_LIMITS.DEPARTMENT_MAX}
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                placeholder="예: 전기팀, 시설관리팀"
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
              />
              <p className="text-[11px] text-slate-400 mt-1">
                비워 두면 &apos;구성원&apos;으로 저장됩니다.
              </p>
            </div>

            {error && (
              <p
                className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2"
                role="alert"
              >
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
                {submitting ? '입장하는 중...' : '초대 코드로 입장'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
