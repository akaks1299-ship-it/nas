import React, { useState } from 'react';
import { Pencil, X } from 'lucide-react';
import {
  DEFAULT_NICKNAME_PLACEHOLDER,
  SCHEMA_LIMITS,
} from '../lib/validation';

interface NicknameModalProps {
  title: string;
  description?: string;
  initialValue?: string;
  /** false면 닫기·취소 버튼 없이 저장해야만 닫힙니다. (기존 '구성원'·빈 호칭 강제 설정) */
  allowClose: boolean;
  onClose?: () => void;
  onSave: (nickname: string) => Promise<void>;
  submitLabel?: string;
}

export function NicknameModal({
  title,
  description,
  initialValue = '',
  allowClose,
  onClose,
  onSave,
  submitLabel = '저장',
}: NicknameModalProps) {
  const [nickname, setNickname] = useState(initialValue);
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cleanNickname = nickname.trim();
  const nicknameError =
    cleanNickname.length === 0
      ? '호칭을 입력해 주세요.'
      : cleanNickname === DEFAULT_NICKNAME_PLACEHOLDER
        ? `'${DEFAULT_NICKNAME_PLACEHOLDER}' 대신 사용할 호칭을 입력해 주세요.`
        : null;
  const showNicknameError = (touched || nickname.length > 0) && nicknameError !== null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setTouched(true);
    if (nicknameError) {
      setError(nicknameError);
      return;
    }
    setSaving(true);
    try {
      await onSave(cleanNickname);
      // allowClose=false(강제 설정)일 때는 부모가 저장 결과를 받아 모달을 내릴 때까지 '저장 중' 상태를 유지합니다.
      if (allowClose) setSaving(false);
    } catch (err) {
      setSaving(false);
      setError(err instanceof Error ? err.message : '호칭 저장 중 오류가 발생했습니다.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="nickname-modal-title"
        className="w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden"
      >
        <div className="px-6 py-5 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2
              id="nickname-modal-title"
              className="text-base font-semibold text-slate-900 flex items-center gap-2"
            >
              <Pencil className="w-4 h-4 text-blue-600 shrink-0" />
              {title}
            </h2>
            {description && (
              <p className="text-xs text-slate-500 mt-1 break-keep">{description}</p>
            )}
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
                htmlFor="nickname-input"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                호칭 <span className="text-red-500">*</span>
              </label>
              <input
                id="nickname-input"
                type="text"
                required
                autoFocus
                autoComplete="off"
                maxLength={SCHEMA_LIMITS.NICKNAME_MAX}
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                onBlur={() => setTouched(true)}
                aria-invalid={showNicknameError}
                aria-describedby="nickname-help"
                placeholder="예: 김대리, 이주임"
                className={`w-full px-3 py-2 text-sm bg-white border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 ${
                  showNicknameError ? 'border-red-400' : 'border-slate-300'
                }`}
              />
              {showNicknameError ? (
                <p id="nickname-help" role="alert" className="text-[11px] text-red-600 mt-1">
                  {nicknameError}
                </p>
              ) : (
                <p id="nickname-help" className="text-[11px] text-slate-400 mt-1 break-keep">
                  팀원 목록과 내 프로필에 표시되는 이름입니다. 언제든 다시 바꿀 수 있습니다.
                </p>
              )}
            </div>

            {error && (
              <p
                className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2 break-keep"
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
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
                >
                  취소
                </button>
              )}
              <button
                type="submit"
                disabled={saving || nicknameError !== null}
                className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap"
              >
                {saving ? '저장 중...' : submitLabel}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
