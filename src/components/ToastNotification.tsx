import { useEffect, useRef, useState } from 'react';
import { Loader2, Undo2, X } from 'lucide-react';

export interface ToastAction {
  /** 버튼에 표시할 문구 (예: '취소하기') */
  label: string;
  /** 버튼을 누르면 실행할 동작. 끝나면 결과 토스트를 직접 띄웁니다. */
  onClick: () => void | Promise<void>;
}

export interface ToastOptions {
  action?: ToastAction;
  /** 표시 시간(ms). 지정하지 않으면 액션 유무에 따라 4.5초 / 7초 */
  durationMs?: number;
}

export interface ToastState {
  id: number;
  message: string;
  tone: 'default' | 'error';
  action?: ToastAction;
  /** 액션 버튼을 눌러 처리 중인지 (중복 클릭 방지 · 진행 표시) */
  pending?: boolean;
}

export const TOAST_DEFAULT_DURATION_MS = 4500;
export const TOAST_ACTION_DURATION_MS = 7000;

/**
 * 앱 공통 토스트 상태 훅.
 * showToast(message, tone) 기존 호출은 그대로 호환되고,
 * 세 번째 인자로 { action: { label: '취소하기', onClick } } 을 넘기면
 * 토스트에 액션 버튼이 붙고 표시 시간이 7초로 늘어납니다.
 */
export function useToast() {
  const [toast, setToast] = useState<ToastState | null>(null);
  const timerRef = useRef(0);
  const seqRef = useRef(0);
  const actionBusyRef = useRef<number | null>(null);

  const clearTimer = () => {
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = 0;
    }
  };

  useEffect(
    () => () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    },
    []
  );

  const dismissToast = () => {
    clearTimer();
    actionBusyRef.current = null;
    setToast(null);
  };

  const showToast = (message: string, tone: 'default' | 'error' = 'default', options?: ToastOptions) => {
    clearTimer();
    actionBusyRef.current = null;
    const id = ++seqRef.current;
    const action = options?.action;
    const duration = options?.durationMs ?? (action ? TOAST_ACTION_DURATION_MS : TOAST_DEFAULT_DURATION_MS);
    setToast({ id, message, tone, action });
    const timerId = window.setTimeout(() => {
      // 복원 처리 중에는 자동으로 닫지 않습니다.
      setToast((prev) => (prev?.id === id && !prev.pending ? null : prev));
      if (timerRef.current === timerId) timerRef.current = 0;
    }, duration);
    timerRef.current = timerId;
  };

  /** 토스트의 액션 버튼(예: 취소하기)을 실행합니다. */
  const handleToastAction = async () => {
    const current = toast;
    if (!current?.action || current.pending) return;
    if (actionBusyRef.current === current.id) return;
    actionBusyRef.current = current.id;
    clearTimer();
    setToast((prev) => (prev && prev.id === current.id ? { ...prev, pending: true } : prev));
    try {
      await current.action.onClick();
      // 액션 결과 토스트가 새로 뜨지 않았다면 원래 토스트를 닫습니다.
      setToast((prev) => (prev && prev.id === current.id ? null : prev));
      actionBusyRef.current = null;
    } catch (err) {
      actionBusyRef.current = null;
      const msg = err instanceof Error && err.message ? err.message : '작업을 완료하지 못했습니다.';
      showToast(msg, 'error');
    }
  };

  return { toast, showToast, handleToastAction, dismissToast };
}

interface ToastNotificationProps {
  toast: ToastState | null;
  onAction: () => void;
  onDismiss: () => void;
}

export function ToastNotification({ toast, onAction, onDismiss }: ToastNotificationProps) {
  if (!toast) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="app-toast"
      className={`fixed bottom-5 left-1/2 -translate-x-1/2 z-50 w-[calc(100vw-1.5rem)] sm:w-auto sm:max-w-[32rem] px-4 py-2.5 rounded-lg shadow-lg text-xs font-medium flex items-center gap-3 ${
        toast.tone === 'error' ? 'bg-red-700 text-white' : 'bg-slate-900 text-white'
      }`}
    >
      <span className="min-w-0 flex-1 text-left break-keep break-words leading-relaxed">{toast.message}</span>
      {toast.action && (
        <button
          type="button"
          data-testid="toast-action"
          onClick={onAction}
          disabled={Boolean(toast.pending)}
          aria-busy={toast.pending ? true : undefined}
          className="shrink-0 inline-flex items-center gap-1 whitespace-nowrap px-2.5 py-1.5 rounded-md bg-white/15 hover:bg-white/25 active:bg-white/30 text-xs font-bold text-white transition-colors disabled:opacity-70 disabled:cursor-wait"
        >
          {toast.pending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Undo2 className="w-3.5 h-3.5" />}
          <span>{toast.pending ? '복원 중...' : toast.action.label}</span>
        </button>
      )}
      <button
        type="button"
        onClick={onDismiss}
        aria-label="알림 닫기"
        className="text-white/70 hover:text-white shrink-0"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
