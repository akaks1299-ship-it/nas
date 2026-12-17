import { useCallback, useEffect, useState } from 'react';

/**
 * 경남회관 NAS — 안드로이드/데스크톱 Chrome 설치(PWA) 안내 상태.
 *
 * `beforeinstallprompt` 는 앱이 그려지기 전에 먼저 발생할 수 있어서,
 * 리액트 컴포넌트가 아니라 이 모듈이 로드되는 시점(앱 부팅)에 잡아 둔다.
 * `src/main.tsx` 가 이 모듈을 가장 먼저 import 한다.
 */

interface BeforeInstallPromptEvent extends Event {
  readonly platforms?: string[];
  readonly userChoice?: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt: () => Promise<void>;
}

interface PwaInstallState {
  /** 지금 설치 버튼을 눌러 설치 창을 띄울 수 있는지 */
  canInstall: boolean;
  /** 이미 설치된 앱(standalone)으로 실행 중인지 */
  isInstalled: boolean;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let installed = false;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((listener) => listener());
}

function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const standalone = window.matchMedia?.('(display-mode: standalone)').matches ?? false;
  // iOS 사파리 홈 화면 실행
  const iosStandalone = (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
  return standalone || iosStandalone;
}

function snapshot(): PwaInstallState {
  const isInstalled = installed || isStandalone();
  return { canInstall: !isInstalled && deferredPrompt !== null, isInstalled };
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    // 미니 인포바(자동 배너) 대신 앱 안의 [앱 설치] 버튼으로만 설치를 권한다.
    event.preventDefault();
    deferredPrompt = event as BeforeInstallPromptEvent;
    installed = false;
    emit();
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    installed = true;
    emit();
  });

  window.matchMedia?.('(display-mode: standalone)').addEventListener?.('change', () => emit());
}

export function usePwaInstall() {
  const [state, setState] = useState<PwaInstallState>(snapshot);

  useEffect(() => {
    const onChange = () => setState(snapshot());
    listeners.add(onChange);
    onChange(); // 마운트 전에 잡아 둔 이벤트 반영
    return () => {
      listeners.delete(onChange);
    };
  }, []);

  const promptInstall = useCallback(async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
    const promptEvent = deferredPrompt;
    if (!promptEvent) return 'unavailable';
    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      if (choice?.outcome === 'accepted') {
        deferredPrompt = null;
        emit();
        return 'accepted';
      }
      // 사용자가 이번에 닫아도 브라우저가 다시 허용하면 이벤트가 또 온다.
      return 'dismissed';
    } catch (error) {
      console.warn('설치 창을 열지 못했습니다.', error);
      return 'unavailable';
    }
  }, []);

  return { ...state, promptInstall };
}
