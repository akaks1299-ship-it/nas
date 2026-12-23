import { useEffect, useState } from 'react';
import { Bell, BellOff, Loader2 } from 'lucide-react';
import {
  DEFAULT_PUSH_PREFERENCES,
  disablePushNotifications,
  enablePushNotifications,
  getPushPreferences,
  getPushToggleState,
  syncPushSubscription,
  updatePushPreferences,
  type PushPreferences,
  type PushToggleState,
} from '../lib/pushNotifications';
import type { UploadNotifyKind } from '../types/nas';

interface PushNotificationToggleProps {
  workspaceId: string;
  uid: string;
}

const KIND_OPTIONS: { kind: UploadNotifyKind; label: string }[] = [
  { kind: 'workPhoto', label: '작업 사진' },
  { kind: 'file', label: '일반 파일 업로드' },
  { kind: 'folder', label: '폴더 업로드' },
];

/**
 * 사이드바 "업로드 알림 받기" 토글 + 종류별 선택.
 * 켜면 이 기기가 Web Push를 구독하고, 아래에서 고른 종류만 알림이 옵니다.
 * 선택값은 구독 문서(preferences)에 저장돼 기기별로 적용됩니다.
 */
export function PushNotificationToggle({ workspaceId, uid }: PushNotificationToggleProps) {
  const [state, setState] = useState<PushToggleState | 'loading'>('loading');
  const [preferences, setPreferences] = useState<PushPreferences>({
    ...DEFAULT_PUSH_PREFERENCES,
  });
  const [busy, setBusy] = useState(false);
  const [prefsBusy, setPrefsBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setState('loading');
    setError('');
    // 구독 엔드포인트가 교체됐으면 문서부터 맞추고 상태·선택값을 다시 읽습니다.
    void syncPushSubscription(workspaceId, uid).then(async () => {
      const [next, prefs] = await Promise.all([
        getPushToggleState(workspaceId, uid),
        getPushPreferences(workspaceId, uid),
      ]);
      if (!cancelled) {
        setState(next);
        setPreferences(prefs);
      }
    });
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
      if (next === 'on') {
        setPreferences(await getPushPreferences(workspaceId, uid));
      }
    } catch (err) {
      console.warn('알림 설정 실패:', err);
      setError('알림 설정을 바꾸지 못했습니다. 잠시 후 다시 시도해 주세요.');
      setState(await getPushToggleState(workspaceId, uid));
    } finally {
      setBusy(false);
    }
  };

  const handlePreferenceChange = async (kind: UploadNotifyKind, checked: boolean) => {
    if (prefsBusy) return;
    const previous = preferences;
    const next = { ...preferences, [kind]: checked };
    setPreferences(next);
    setPrefsBusy(true);
    setError('');
    try {
      await updatePushPreferences(workspaceId, uid, next);
    } catch (err) {
      console.warn('알림 종류 저장 실패:', err);
      setPreferences(previous);
      setError('알림 종류를 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    } finally {
      setPrefsBusy(false);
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
              ? '아래에서 고른 종류만 이 기기로 알려드립니다.'
              : '다른 멤버가 파일을 올리면 이 기기로 알려드립니다. 종류는 켠 뒤 고를 수 있습니다.';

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
      {isOn && (
        <div className="mt-2 space-y-1.5">
          {KIND_OPTIONS.map(({ kind, label }) => (
            <label
              key={kind}
              className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer"
            >
              <input
                type="checkbox"
                checked={preferences[kind]}
                disabled={prefsBusy}
                onChange={(e) => void handlePreferenceChange(kind, e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 accent-blue-600"
              />
              {label}
            </label>
          ))}
        </div>
      )}
      {error && <p className="mt-1 text-[11px] text-red-600">{error}</p>}
    </div>
  );
}
