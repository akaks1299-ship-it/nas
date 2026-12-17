import { usePwaInstall } from '../lib/pwaInstall';

interface InstallAppButtonProps {
  /** mobile: 상단 헤더의 ⚡검침앱 옆 / sidebar: 사이드바 브랜드 줄 */
  variant: 'mobile' | 'sidebar';
}

/**
 * 설치 가능한 상태(브라우저가 beforeinstallprompt 를 보낸 경우)에만 나타나는
 * 작은 [앱 설치] 버튼. 이미 설치본(standalone)으로 실행 중이면 렌더하지 않는다.
 */
export function InstallAppButton({ variant }: InstallAppButtonProps) {
  const { canInstall, promptInstall } = usePwaInstall();

  if (!canInstall) return null;

  const handleClick = () => {
    void promptInstall();
  };

  if (variant === 'sidebar') {
    return (
      <button
        type="button"
        onClick={handleClick}
        title="경남회관 NAS 앱 설치 (홈 화면에 추가)"
        aria-label="경남회관 NAS 앱 설치"
        className="flex items-center justify-center h-7 w-7 rounded-lg bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900 transition-colors"
      >
        <span aria-hidden className="text-[11px] leading-none">📲</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      title="경남회관 NAS 앱 설치 (홈 화면에 추가)"
      aria-label="경남회관 NAS 앱 설치"
      className="shrink-0 flex items-center gap-1 h-8 px-2 rounded-lg bg-slate-100 text-slate-700 hover:bg-slate-200 text-[11px] font-extrabold transition-colors"
    >
      <span aria-hidden className="text-[11px] leading-none">📲</span>
      앱 설치
    </button>
  );
}
