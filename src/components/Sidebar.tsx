import type { User } from 'firebase/auth';
import {
  ChevronDown,
  CalendarDays,
  ChevronRight,
  ClipboardList,
  Clock,
  FolderOpen,
  GitBranch,
  HardDrive,
  Link2,
  LogOut,
  Pencil,
  Star,
  Trash2,
  Users,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import { useState } from 'react';
import type { FacilityTab, NavSection, StorageEngine, UserMembershipRef, Workspace, WorkspaceRole } from '../types/nas';
import type { OneDriveQuota } from '../lib/onedriveStorage';
import { formatBytes, getRoleLabel } from '../lib/validation';
import { InstallAppButton } from './InstallAppButton';
import { PushNotificationToggle } from './PushNotificationToggle';
import { DAILY_READ_LIMIT } from '../lib/readQuota';
import { useReadQuota } from '../lib/useReadQuota';

interface SidebarProps {
  user: User;
  memberships: UserMembershipRef[];
  activeWorkspace: Workspace | null;
  currentRole: WorkspaceRole | null;
  activeNav: NavSection;
  onSelectNav: (nav: NavSection) => void;
  facilityTab: FacilityTab;
  onSelectFacilityTab: (tab: FacilityTab) => void;
  onSelectWorkspace: (workspaceId: string) => void;
  onSignOut: () => void;
  storageEngine?: StorageEngine;
  storageUsage?: {
    usedBytes: number;
    limitBytes: number;
    percent: number;
    remainingBytes?: number;
    oneDriveDriveQuota?: OneDriveQuota | null;
  };
  counts: {
    allFiles: number;
    starred: number;
    trash: number;
    shares: number;
    members: number;
  };
  /** 현재 워크스페이스에서 내가 정한 호칭 (회원 문서 department) */
  myNickname?: string;
  /** 내 호칭 수정 모달 열기 (없으면 수정 버튼을 숨깁니다) */
  onEditNickname?: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  /** 제목 클릭 시 최상위(홈)로 이동 */
  onTitleClick?: () => void;
}

// 검침앱(GUNCHIM)으로 이동하는 링크 (같은 탭 이동)
const GUNCHIM_URL = 'https://akaks1299-ship-it.github.io/GUNCHIM/';

// 앱 아이콘(public/icon-192.png) — 안드로이드 앱 아이콘·브라우저 탭 파비콘과 같은 이미지
const NAS_LOGO_URL = `${import.meta.env.BASE_URL}icon-192.png`;

export function Sidebar({
  user,
  memberships,
  activeWorkspace,
  currentRole,
  activeNav,
  onSelectNav,
  facilityTab,
  onSelectFacilityTab,
  onSelectWorkspace,
  onSignOut,
  counts,
  storageEngine = 'firebase_inline',
  storageUsage,
  myNickname,
  onEditNickname,
  mobileOpen,
  onCloseMobile,
  onTitleClick,
}: SidebarProps) {
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [facilityOpen, setFacilityOpen] = useState(true);
  const readQuota = useReadQuota();
  const engineLabel =
    storageEngine === 'onedrive'
      ? 'Microsoft OneDrive'
      : storageEngine === 'r2'
        ? 'Cloudflare R2'
        : storageEngine === 'github'
          ? 'GitHub 연동됨'
          : '빠른 저장 모드';

  const driveItems: { id: NavSection; label: string; icon: typeof FolderOpen; count?: number }[] = [
    { id: 'facility', label: '시설관리', icon: ClipboardList },
    { id: 'drive', label: '전체 파일', icon: FolderOpen, count: counts.allFiles },
    { id: 'recent', label: '최근 파일', icon: Clock },
    { id: 'starred', label: '중요 파일', icon: Star, count: counts.starred },
    { id: 'shares', label: '공유 링크', icon: Link2, count: counts.shares },
    { id: 'trash', label: '휴지통', icon: Trash2, count: counts.trash },
  ];

  const adminItems: { id: NavSection; label: string; icon: typeof Users; count?: number }[] = [
    { id: 'team', label: '팀원 및 권한', icon: Users, count: counts.members },
    { id: 'storage', label: '저장소 연동', icon: GitBranch },
  ];

  const content = (
    <aside className="w-[280px] h-full bg-white border-r border-slate-200 flex flex-col select-none">
      {/* Brand Header */}
      <div className="h-14 px-4 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
        <button
          type="button"
          onClick={onTitleClick}
          className="flex items-center gap-2 min-w-0 cursor-pointer text-left"
        >
          <img
            src={NAS_LOGO_URL}
            alt=""
            aria-hidden="true"
            className="w-7 h-7 rounded-lg shrink-0"
          />
          <span className="text-base font-bold tracking-tight text-slate-900 truncate">
            경남회관 NAS
          </span>
        </button>
        <div className="flex items-center gap-1 shrink-0">
          <a
            href={GUNCHIM_URL}
            title="검침앱(GUNCHIM)으로 이동"
            aria-label="검침앱(GUNCHIM)으로 이동"
            className="flex items-center gap-1 h-7 px-2 rounded-lg bg-blue-50 text-blue-700 hover:bg-blue-100 text-[11px] font-bold transition-colors"
          >
            <Zap className="w-3.5 h-3.5" />
            {/* 모바일 메뉴 드로어에서는 브랜드 줄이 좁아 글자를 숨기고 ⚡ 아이콘만 보여 준다 */}
            <span className="hidden lg:inline">검침앱</span>
          </a>
          <InstallAppButton variant="sidebar" />
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="메뉴 닫기"
            className="lg:hidden p-1.5 text-slate-500 hover:text-slate-900 rounded-md"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Workspace Switcher */}
      <div className="p-3 border-b border-slate-200 relative">
        <button
          type="button"
          onClick={() => setSwitcherOpen((prev) => !prev)}
          className="w-full px-3 py-2 text-left rounded-lg border border-slate-200 hover:border-slate-300 bg-slate-50/70 transition-colors flex items-center justify-between gap-2"
        >
          <div className="min-w-0">
            <p className="text-sm font-semibold text-slate-900 truncate">
              {activeWorkspace?.name || '워크스페이스 선택'}
            </p>
            <p className="text-xs text-slate-500 truncate mt-0.5">
              {currentRole ? getRoleLabel(currentRole) : '권한 확인 중'}
              {activeWorkspace ? ` · ${activeWorkspace.githubConnected ? engineLabel : '빠른 저장 모드'}` : ''}
            </p>
          </div>
          <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
        </button>

        {switcherOpen && (
          <div className="absolute left-3 right-3 top-[68px] z-30 bg-white border border-slate-200 rounded-lg shadow-lg py-1.5">
            <div className="px-3 py-1 text-[11px] font-medium text-slate-400">
              참여 중인 사내 NAS
            </div>
            <div className="max-h-48 overflow-y-auto">
              {memberships.map((m) => (
                <button
                  key={m.workspaceId}
                  type="button"
                  onClick={() => {
                    onSelectWorkspace(m.workspaceId);
                    setSwitcherOpen(false);
                    onCloseMobile();
                  }}
                  className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between transition-colors ${
                    m.workspaceId === activeWorkspace?.id
                      ? 'bg-blue-50 text-blue-700 font-semibold'
                      : 'text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <span className="truncate">{m.workspaceName}</span>
                  <span className="text-[11px] text-slate-400 ml-2 shrink-0">
                    {getRoleLabel(m.role)}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Primary Navigation */}
      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        <div className="space-y-0.5">
          {driveItems.map((item) => {
            const Icon = item.icon;
            const active = activeNav === item.id;
            const isFacility = item.id === 'facility';
            return (
              <div key={item.id}>
              <button
                type="button"
                onClick={() => {
                  if (isFacility) setFacilityOpen(true);
                  onSelectNav(item.id);
                  onCloseMobile();
                }}
                className={`w-full px-3 py-2 rounded-lg text-sm flex items-center justify-between transition-colors ${
                  active
                    ? 'bg-slate-900 text-white font-medium'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-white' : 'text-slate-500'}`} />
                  <span className="truncate">{item.label}</span>
                </span>
                {typeof item.count === 'number' && item.count > 0 && (
                  <span
                    className={`text-xs font-mono tabular-nums ${
                      active ? 'text-slate-300' : 'text-slate-400'
                    }`}
                  >
                    {item.count}
                  </span>
                )}
                {isFacility && (
                  <span
                    role="button"
                    aria-label={facilityOpen ? '시설관리 하위 메뉴 접기' : '시설관리 하위 메뉴 열기'}
                    onClick={(e) => { e.stopPropagation(); setFacilityOpen((v) => !v); }}
                    className="p-0.5 -mr-1 shrink-0"
                  >
                    {facilityOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                  </span>
                )}
              </button>
              {isFacility && facilityOpen && (
                <div className="ml-6 mt-0.5 space-y-0.5 border-l border-slate-200 pl-2">
                  {([
                    { id: 'cards', label: '오늘 업무', icon: ClipboardList },
                    { id: 'calendar', label: '달력', icon: CalendarDays },
                    { id: 'expense', label: '지출', icon: Wallet },
                    { id: 'trash', label: '휴지통', icon: Trash2 },
                  ] as { id: FacilityTab; label: string; icon: typeof ClipboardList }[]).map((sub) => {
                    const SubIcon = sub.icon;
                    const subActive = activeNav === 'facility' && facilityTab === sub.id;
                    return (
                      <button
                        key={sub.id}
                        type="button"
                        onClick={() => { onSelectFacilityTab(sub.id); onCloseMobile(); }}
                        className={`w-full px-2.5 py-1.5 rounded-lg text-sm flex items-center gap-2 transition-colors ${
                          subActive ? 'bg-blue-600 text-white font-bold' : 'text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        <SubIcon className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{sub.label}</span>
                      </button>
                    );
                  })}
                </div>
              )}
              </div>
            );
          })}
        </div>

        <div className="pt-4 border-t border-slate-200 space-y-0.5">
          <div className="px-3 pb-1.5 text-xs font-medium text-slate-400">워크스페이스 관리</div>
          {adminItems.map((item) => {
            const Icon = item.icon;
            const active = activeNav === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelectNav(item.id);
                  onCloseMobile();
                }}
                className={`w-full px-3 py-2 rounded-lg text-sm flex items-center justify-between transition-colors ${
                  active
                    ? 'bg-slate-900 text-white font-medium'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-white' : 'text-slate-500'}`} />
                  <span className="truncate">{item.label}</span>
                </span>
                {typeof item.count === 'number' && item.count > 0 && (
                  <span
                    className={`text-xs font-mono tabular-nums ${
                      active ? 'text-slate-300' : 'text-slate-400'
                    }`}
                  >
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </nav>

      {/* 업로드 푸시 알림 토글 (이 기기 기준) */}
      {activeWorkspace && (
        <PushNotificationToggle workspaceId={activeWorkspace.id} uid={user.uid} />
      )}

      {/* Real Storage Summary */}
      {activeWorkspace && (
        <div className="px-4 py-3.5 border-t border-slate-200 bg-slate-50/70">
          <div className="flex items-center justify-between text-xs mb-1.5">
            <span className="font-medium text-slate-700 flex items-center gap-1.5">
              <HardDrive className="w-3.5 h-3.5 text-slate-500" />
              저장소 현황
            </span>
            <span className="font-mono tabular-nums text-slate-600">
              {storageEngine === 'onedrive' && storageUsage
                ? `${formatBytes(storageUsage.usedBytes)} / 100 GB`
                : storageEngine === 'r2' && storageUsage
                  ? `${formatBytes(storageUsage.usedBytes)} / 9 GB`
                  : formatBytes(Math.max(0, activeWorkspace.totalBytes))}
            </span>
          </div>
          {(storageEngine === 'r2' || storageEngine === 'onedrive') && storageUsage && (
            <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden mb-1.5">
              <div
                className={`h-full rounded-full transition-all ${
                  storageUsage.percent >= 100
                    ? 'bg-red-500'
                    : storageUsage.percent >= 80
                      ? 'bg-amber-500'
                      : 'bg-emerald-500'
                }`}
                style={{ width: `${Math.max(2, storageUsage.percent)}%` }}
              />
            </div>
          )}
          <p className="text-[11px] text-slate-500 truncate">
            {storageEngine === 'onedrive'
              ? `남은 여유 ${formatBytes(
                  storageUsage?.remainingBytes ?? Math.max(0, 100 * 1024 * 1024 * 1024 - (storageUsage?.usedBytes ?? 0))
                )}`
              : storageEngine === 'r2'
                ? `Cloudflare R2 · ${activeWorkspace.githubRepoLabel || 'teamvault-nas'}`
                : activeWorkspace.githubConnected
                  ? `GitHub · ${activeWorkspace.githubRepoLabel}`
                  : 'Firebase 빠른 저장소 · 파일당 500KB'}
          </p>
          {!activeWorkspace.githubConnected && (
            <button
              type="button"
              onClick={() => {
                onSelectNav('storage');
                onCloseMobile();
              }}
              className="mt-2 text-xs font-medium text-blue-600 hover:text-blue-700 transition-colors"
            >
              무료 GitHub 저장소 연결 →
            </button>
          )}
        </div>
      )}

      {/* 오늘 읽기 한도 (추정) — Firestore 무료 한도 하루 50,000번 */}
      <div
        className={`px-4 py-3 border-t ${
          readQuota.warning
            ? 'border-red-200 bg-red-50'
            : 'border-slate-200 bg-slate-50/70'
        }`}
        title="이 기기에서 오늘 읽은 문서 수로 추정한 값입니다. 다른 기기·다른 멤버가 읽은 것은 들어가지 않아 실제보다 적게 나올 수 있습니다. 한도는 미국 시간 자정(한국 시간 오후 4~5시쯤)에 초기화됩니다."
      >
        <div className="flex items-center justify-between gap-2 text-xs mb-1.5 whitespace-nowrap">
          <span className={`font-bold whitespace-nowrap ${readQuota.warning ? 'text-red-800' : 'text-slate-700'}`}>
            오늘 한도
          </span>
          <span className="font-mono tabular-nums text-slate-600 whitespace-nowrap">
            {readQuota.count.toLocaleString()}/{DAILY_READ_LIMIT.toLocaleString()} ·{' '}
            {readQuota.percent >= 10
              ? Math.floor(readQuota.percent)
              : readQuota.percent.toFixed(1)}
            %
          </span>
        </div>
        <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
          <div
            className={`h-full rounded-full transition-all ${
              readQuota.percent >= 100
                ? 'bg-red-600'
                : readQuota.warning
                  ? 'bg-red-500'
                  : readQuota.percent >= 50
                    ? 'bg-amber-500'
                    : 'bg-emerald-500'
            }`}
            style={{ width: `${Math.min(100, Math.max(readQuota.count > 0 ? 2 : 0, readQuota.percent))}%` }}
          />
        </div>
        {readQuota.warning && (
          <p role="alert" className="mt-1.5 text-[11px] font-bold text-red-700 whitespace-nowrap">
            ⚠ 한도 80% 넘음 · 검색·새로고침 줄이기
          </p>
        )}
      </div>

      {/* User Account Footer */}
      <div className="p-3 border-t border-slate-200 flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-2.5 min-w-0">
          {user.photoURL ? (
            <img
              src={user.photoURL}
              alt={myNickname || user.displayName || '사용자'}
              referrerPolicy="no-referrer"
              className="w-8 h-8 rounded-full object-cover border border-slate-200 shrink-0"
            />
          ) : (
            <div className="w-8 h-8 rounded-full bg-slate-200 text-slate-700 text-xs font-semibold flex items-center justify-center shrink-0">
              {(myNickname || user.displayName || user.email || 'U').charAt(0).toUpperCase()}
            </div>
          )}
          <div className="min-w-0">
            <p className="text-xs font-semibold text-slate-900 truncate">
              {myNickname || user.displayName || '팀원'}
            </p>
            <p className="text-[11px] text-slate-500 truncate">{user.email}</p>
          </div>
        </div>
        <div className="flex items-center shrink-0">
          {onEditNickname && (
            <button
              type="button"
              onClick={onEditNickname}
              title="호칭 수정"
              aria-label="호칭 수정"
              className="p-2 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded-lg transition-colors shrink-0"
            >
              <Pencil className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onSignOut}
            title="로그아웃"
            aria-label="로그아웃"
            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors shrink-0"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </aside>
  );

  return (
    <>
      <div className="hidden lg:block h-screen sticky top-0 shrink-0">{content}</div>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-900/40" onClick={onCloseMobile} />
          <div className="relative z-10 h-full">{content}</div>
        </div>
      )}
    </>
  );
}
