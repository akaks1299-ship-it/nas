import { useState } from 'react';
import { ArrowUpRight, Check, Copy, Download, Link2, Trash2, X } from 'lucide-react';
import type { ShareLink, WorkspaceRole } from '../types/nas';
import { deleteShareLink, isShareLinkUsable, toggleShareLink } from '../lib/nasService';
import {
  canAdminWorkspace,
  canEditWorkspace,
  displayNameWithNickname,
  formatBytes,
  formatTimestamp,
} from '../lib/validation';

interface ShareLinksViewProps {
  workspaceId: string;
  shares: ShareLink[];
  currentRole: WorkspaceRole | null;
  currentUserId: string;
  /** uid -> 멤버 호칭 (공유자 표시에 구글 이름 대신 표시) */
  nicknameByUid?: Record<string, string>;
  onToast: (msg: string, tone?: 'default' | 'error') => void;
}

export function ShareLinksView({
  workspaceId,
  shares,
  currentRole,
  currentUserId,
  nicknameByUid,
  onToast,
}: ShareLinksViewProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const isAdmin = canAdminWorkspace(currentRole);
  const canEdit = canEditWorkspace(currentRole);

  const buildUrl = (shareId: string) =>
    `${window.location.origin}${window.location.pathname}?ws=${encodeURIComponent(
      workspaceId
    )}&share=${encodeURIComponent(shareId)}`;

  const handleCopy = async (shareId: string) => {
    try {
      await navigator.clipboard.writeText(buildUrl(shareId));
    } catch {
      onToast('링크 복사에 실패했습니다. 브라우저 권한을 확인해 주세요.', 'error');
      return;
    }
    setCopiedId(shareId);
    onToast('공유 링크가 클립보드에 복사되었습니다.');
    setTimeout(() => setCopiedId((prev) => (prev === shareId ? null : prev)), 2000);
  };

  const handleToggle = async (share: ShareLink) => {
    try {
      await toggleShareLink(workspaceId, share.id, !share.active);
      onToast(share.active ? '공유 링크를 중지했습니다.' : '공유 링크를 활성화했습니다.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '공유 링크 상태 변경 실패', 'error');
    }
  };

  const handleDelete = async (share: ShareLink) => {
    if (!window.confirm(`'${share.fileName}' 공유 링크를 삭제할까요? 이 링크로는 더 이상 받을 수 없습니다.`)) {
      return;
    }
    try {
      await deleteShareLink(workspaceId, share.id);
      onToast('공유 링크를 삭제했습니다.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '공유 링크 삭제 실패', 'error');
    }
  };

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="px-6 py-5 bg-white border-b border-slate-200">
        <h1 className="text-lg font-semibold text-slate-900">공유 링크 관리</h1>
        <p className="text-xs text-slate-500 mt-1">
          파일 상세 패널에서 생성한 사내 공유 링크를 확인하고 언제든 비활성화하거나 삭제할 수 있습니다.
        </p>
      </div>

      <div className="p-6 max-w-5xl">
        {shares.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl py-16 px-6 text-center">
            <Link2 className="w-9 h-9 text-slate-300 mx-auto mb-3" />
            <h3 className="text-sm font-semibold text-slate-900">생성된 공유 링크가 없습니다</h3>
            <p className="text-xs text-slate-500 mt-1">
              파일을 클릭한 뒤 우측 상세 패널의 [공유 링크] 버튼으로 동료에게 보낼 링크를 만드세요.
            </p>
          </div>
        ) : (
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="bg-slate-50/70 border-b border-slate-200 text-xs font-medium text-slate-500">
                    <th className="py-2.5 px-5">파일명</th>
                    <th className="py-2.5 px-4">생성자</th>
                    <th className="py-2.5 px-4">상태</th>
                    <th className="py-2.5 px-4 text-right">크기</th>
                    <th className="py-2.5 px-4 text-right hidden md:table-cell">생성일</th>
                    <th className="py-2.5 px-5 text-right">관리</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {shares.map((s) => {
                    const canManage = isAdmin || (canEdit && s.createdBy === currentUserId);
                    return (
                      <tr key={s.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-5 font-medium text-slate-900 max-w-[260px] truncate">
                          {s.fileName}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600">
                          {displayNameWithNickname(nicknameByUid, s.createdBy, s.createdByName)}
                        </td>
                        <td className="py-3 px-4 text-xs">
                          {isShareLinkUsable(s) ? (
                            <span className="text-emerald-700 font-medium">
                              활성
                              {s.expiresAt ? (
                                <span className="block text-[11px] text-slate-500 font-mono tabular-nums">
                                  {formatTimestamp(s.expiresAt)}까지
                                </span>
                              ) : null}
                            </span>
                          ) : (
                            <span className="text-slate-400">
                              {s.active ? '만료됨' : '중지됨'}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-xs font-mono tabular-nums text-slate-600 text-right whitespace-nowrap">
                          {s.storageProvider === 'external_link' ? 'URL' : formatBytes(s.fileSize)}
                        </td>
                        <td className="py-3 px-4 text-xs font-mono tabular-nums text-slate-500 text-right hidden md:table-cell whitespace-nowrap">
                          {formatTimestamp(s.createdAt)}
                        </td>
                        <td className="py-3 px-5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleCopy(s.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-md"
                            >
                              {copiedId === s.id ? (
                                <Check className="w-3.5 h-3.5 text-emerald-600" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                              복사
                            </button>
                            {canManage && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => void handleToggle(s)}
                                  className="px-2 py-1 text-xs text-slate-600 hover:bg-slate-100 rounded-md"
                                >
                                  {s.active ? '중지' : '활성화'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleDelete(s)}
                                  aria-label="공유 링크 삭제"
                                  className="p-1.5 text-slate-400 hover:text-red-600 rounded-md"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

interface SharedLinkBannerModalProps {
  share: ShareLink;
  /** uid -> 멤버 호칭 (같은 워크스페이스일 때만 전달) */
  nicknameByUid?: Record<string, string>;
  canDownloadDirectly: boolean;
  onDownload: () => void;
  onClose: () => void;
}

export function SharedLinkModal({
  share,
  nicknameByUid,
  canDownloadDirectly,
  onDownload,
  onClose,
}: SharedLinkBannerModalProps) {
  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-lg p-6">
        <div className="flex items-start justify-between gap-3 mb-4">
          <div>
            <p className="text-xs text-slate-500 mb-1">사내 공유 파일</p>
            <h3 className="text-base font-semibold text-slate-900 break-all">{share.fileName}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="닫기"
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-md"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs text-slate-600 mb-5 font-mono tabular-nums">
          공유자: {displayNameWithNickname(nicknameByUid, share.createdBy, share.createdByName)} · {share.storageProvider === 'external_link' ? '외부 링크' : formatBytes(share.fileSize)}
          {share.expiresAt ? ` · ${formatTimestamp(share.expiresAt)}까지 사용 가능` : ''}
        </p>

        {!isShareLinkUsable(share) ? (
          <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg p-3 mb-4">
            {share.active ? '만료된 공유 링크입니다.' : '비활성화된 공유 링크입니다.'}
          </p>
        ) : share.storageProvider === 'external_link' ? (
          <a
            href={share.externalUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
          >
            외부 파일 열기
            <ArrowUpRight className="w-4 h-4" />
          </a>
        ) : canDownloadDirectly ? (
          <button
            type="button"
            onClick={onDownload}
            className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
          >
            <Download className="w-4 h-4" />
            파일 다운로드
          </button>
        ) : (
          <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-3">
            비공개 사내 NAS 파일입니다. 해당 워크스페이스 초대 코드로 합류한 팀원만 다운로드할 수 있습니다.
          </p>
        )}
      </div>
    </div>
  );
}
