import {createRoot} from 'react-dom/client';
// 설치 안내(beforeinstallprompt)는 앱이 그려지기 전에 발생할 수 있어 가장 먼저 불러온다.
import './lib/pwaInstall';
import App from './App.tsx';
import { APP_VERSION } from './lib/version';
import './index.css';

createRoot(document.getElementById('root')!).render(<App />);

// PWA 서비스 워커 등록 — 오프라인 셸 + 배포 즉시 최신 버전 반영.
// 실패해도 앱 동작에는 영향이 없도록 조용히 넘어간다.
if ('serviceWorker' in navigator) {
  // 첫 설치 때는 controllerchange가 와도 "새 버전"이 아니므로 안내하지 않는다.
  const hadController = Boolean(navigator.serviceWorker.controller);
  let updateNoticeShown = false;

  const showUpdateNotice = () => {
    if (!hadController || updateNoticeShown || !document.body) return;
    // 같은 버전에서 이미 알렸으면 다시 띄우지 않는다 (새로고침·재방문 반복 표시 방지).
    try {
      if (localStorage.getItem('nas-update-notice-version') === APP_VERSION) return;
      localStorage.setItem('nas-update-notice-version', APP_VERSION);
    } catch {
      // localStorage를 못 쓰면 아래 자동 사라짐만으로 충분하다.
    }
    updateNoticeShown = true;

    const notice = document.createElement('div');
    notice.setAttribute('role', 'status');
    notice.style.cssText = [
      'position:fixed',
      'left:50%',
      'bottom:20px',
      'transform:translateX(-50%)',
      'z-index:2147483647',
      'display:flex',
      'align-items:center',
      'gap:10px',
      'max-width:calc(100vw - 24px)',
      'padding:10px 12px',
      'border-radius:12px',
      'background:#0f172a',
      'color:#fff',
      'box-shadow:0 10px 30px rgba(0,0,0,.35)',
      'font:600 13px system-ui,sans-serif',
    ].join(';');

    const message = document.createElement('span');
    message.textContent = '새 버전이 적용됐습니다.';
    const reloadButton = document.createElement('button');
    reloadButton.type = 'button';
    reloadButton.textContent = '새로고침';
    reloadButton.style.cssText =
      'border:0;border-radius:8px;padding:6px 10px;background:#f59e0b;color:#111827;font-weight:800;cursor:pointer';
    reloadButton.addEventListener('click', () => window.location.reload());
    const closeButton = document.createElement('button');
    closeButton.type = 'button';
    closeButton.textContent = '닫기';
    closeButton.style.cssText =
      'border:0;border-radius:8px;padding:6px 8px;background:transparent;color:#cbd5e1;font-weight:700;cursor:pointer';
    closeButton.addEventListener('click', () => notice.remove());

    notice.append(message, reloadButton, closeButton);
    document.body.appendChild(notice);
    // 닫기를 누르지 않아도 잠깐 뒤 자동으로 사라진다.
    window.setTimeout(() => notice.remove(), 5000);
  };

  navigator.serviceWorker.addEventListener('controllerchange', showUpdateNotice);
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/nas/sw.js', {scope: '/nas/'}).catch((error) => {
      console.warn('서비스 워커 등록 실패', error);
    });
  });
}
