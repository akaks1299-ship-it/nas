import { useEffect, useState } from 'react';
import { Bell, BellOff, Loader2 } from 'lucide-react';
import {
  disablePushNotifications,
  enablePushNotifications,
  getPushToggleState,
  syncPushSubscription,
  type PushToggleState,
} from '../lib/pushNotifications';

interface PushNotificationToggleProps {
  workspaceId: string;
  uid: string;
}

/**
 * 사이드바 "업로드 알림 받기" 토글.
 * 켜면 이 기기가 Web Push를 구독해, 다른 멤버가 파일을 올릴 때 알림이 옵니다.
 */
export function PushNotificationToggle({ workspaceId, uid }: PushNotificationToggleProps) {
  const [state, setState] = useState<PushToggleState | 'loading'>('loading');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setState('loading');
    setError('');
    // 구독 엔드포인트가 교체됐으면 문서부터 맞추고 상태를 다시 읽습니다.
    void syncPushSubscription(workspaceId, uid).then(() =>
      getPushToggleState(workspaceId, uid).then((next) => {
        if (!cancelled) setState(next);
      })
    );
    return () => {
      cancelled = true;
    };
  }, [workspaceId, uid]);

  const handleToggle = async () => {
    if (busy || state === 'loading') return;
    setBusy(true);
    setError('');
    try {
      const next =
        state === 'on'
          ? await disablePushNotifications(workspaceId, uid)
          : await enablePushNotifications(workspaceId, uid);
      setState(next);
    } catch (err) {
      console.warn('알림 설정 실패:', err);
      setError('알림 설정을 바꾸지 못했습니다. 잠시 후 다시 시도해 주세요.');
      setState(await getPushToggleState(workspaceId, uid));
    } finally {
      setBusy(false);
    }
  };

  const isOn = state === 'on';
  const canToggle = state === 'on' || state === 'off';

  const description =
    state === 'loading'
      ? '알림 상태 확인 중…'
      : state === 'ios-needs-install'
        ? '아이폰은 홈 화면에 앱을 추가한 뒤 열어야 알림을 받을 수 있습니다.'
        : state === 'unsupported'
          ? '이 브라우저는 알림을 지원하지 않습니다.'
          : state === 'denied'
            ? '알림이 차단되어 있습니다. 브라우저·기기 설정에서 이 사이트 알림을 허용해 주세요.'
            : isOn
              ? '다른 멤버가 파일을 올리면 이 기기로 알려드립니다.'
              : '다른 멤버가 파일을 올리면 이 기기로 알려드립니다.';

  return (
    <div className="px-4 py-3.5 border-t border-slate-200">
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
          {isOn ? (
            <Bell className="w-3.5 h-3.5 text-slate-500" />
          ) : (
            <BellOff className="w-3.5 h-3.5 text-slate-500" />
          )}
          업로드 알림 받기
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={isOn}
          aria-label="업로드 알림 받기"
          disabled={!canToggle || busy}
          onClick={() => void handleToggle()}
          className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
            isOn ? 'bg-blue-600' : 'bg-slate-300'
          } ${!canToggle || busy ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
        >
          <span
            className={`absolute top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-white shadow transition-all ${
              isOn ? 'left-[22px]' : 'left-0.5'
            }`}
          >
            {busy && <Loader2 className="w-3 h-3 animate-spin text-slate-500" />}
          </span>
        </button>
      </div>
      <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500">{description}</p>
      {error && <p className="mt-1 text-[11px] text-red-600">{error}</p>}
    </div>
  );
}
