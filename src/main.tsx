import {createRoot} from 'react-dom/client';
// 설치 안내(beforeinstallprompt)는 앱이 그려지기 전에 발생할 수 있어 가장 먼저 불러온다.
import './lib/pwaInstall';
import App from './App.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(<App />);

// PWA 서비스 워커 등록 — 오프라인 셸 + 배포 즉시 최신 버전 반영.
// 실패해도 앱 동작에는 영향이 없도록 조용히 넘어간다.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/nas/sw.js', {scope: '/nas/'}).catch((error) => {
      console.warn('서비스 워커 등록 실패', error);
    });
  });
}
