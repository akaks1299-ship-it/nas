// Copies the built Vite output to the repository root so GitHub Pages
// (legacy source: main /) can serve the production app at /nas/.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const dist = path.join(root, 'dist');

if (!fs.existsSync(path.join(dist, 'index.html'))) {
  console.error('dist/index.html not found. Run "vite build" first.');
  process.exit(1);
}

fs.copyFileSync(path.join(dist, 'index.html'), path.join(root, 'index.html'));

const distAssets = path.join(dist, 'assets');
const rootAssets = path.join(root, 'assets');
if (fs.existsSync(distAssets)) {
  fs.rmSync(rootAssets, { recursive: true, force: true });
  fs.cpSync(distAssets, rootAssets, { recursive: true });
}

// PWA 자산(매니페스트·서비스 워커·아이콘)도 저장소 루트로 복사해
// https://akaks1299-ship-it.github.io/nas/ 아래에서 그대로 서빙되게 한다.
const pwaFiles = ['manifest.webmanifest', 'sw.js', 'icon-192.png', 'icon-512.png'];
for (const file of pwaFiles) {
  const from = path.join(dist, file);
  if (fs.existsSync(from)) {
    fs.copyFileSync(from, path.join(root, file));
  } else {
    console.warn(`[sync] dist/${file} 이 없습니다. public/ 에 파일이 있는지 확인하세요.`);
  }
}

console.log('Synced dist/index.html, dist/assets and PWA files to repository root.');
