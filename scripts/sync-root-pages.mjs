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

// 앱 버전 배지와 서비스 워커 캐시 버전이 어긋난 채 배포되지 않게 막는다.
function readVersion(relativePath, pattern, label) {
  const filePath = path.join(root, relativePath);
  const text = fs.readFileSync(filePath, 'utf8');
  const match = text.match(pattern);
  if (!match) {
    console.error(`[sync] ${label} 버전을 ${relativePath} 에서 찾지 못했습니다.`);
    process.exit(1);
  }
  return match[1];
}

const appVersion = readVersion(
  'src/lib/version.ts',
  /APP_VERSION\s*=\s*['"]([^'"]+)['"]/,
  'APP_VERSION'
);
const cacheVersion = readVersion(
  'public/sw.js',
  /CACHE_VERSION\s*=\s*['"]([^'"]+)['"]/,
  'CACHE_VERSION'
);
if (appVersion !== cacheVersion) {
  console.error(
    `[sync] 버전 불일치: APP_VERSION=${appVersion}, CACHE_VERSION=${cacheVersion}. ` +
      '두 값을 같은 버전으로 올린 뒤 다시 빌드하세요.'
  );
  process.exit(1);
}

fs.copyFileSync(path.join(dist, 'index.html'), path.join(root, 'index.html'));

const distAssets = path.join(dist, 'assets');
const rootAssets = path.join(root, 'assets');
// 루트 assets를 통째로 교체해 이전 빌드의 해시 파일이 남지 않게 한다.
fs.rmSync(rootAssets, { recursive: true, force: true });
if (fs.existsSync(distAssets)) {
  fs.cpSync(distAssets, rootAssets, { recursive: true });
}

function listFiles(dir, base = dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
      const fullPath = path.join(dir, entry.name);
      return entry.isDirectory() ? listFiles(fullPath, base) : [path.relative(base, fullPath)];
    })
    .sort();
}

const distAssetFiles = listFiles(distAssets);
const rootAssetFiles = listFiles(rootAssets);
if (JSON.stringify(distAssetFiles) !== JSON.stringify(rootAssetFiles)) {
  console.error('[sync] 루트 assets가 dist/assets와 일치하지 않습니다. 옛 해시 자산이 남았는지 확인하세요.');
  console.error(`[sync] dist: ${distAssetFiles.join(', ') || '(없음)'}`);
  console.error(`[sync] root: ${rootAssetFiles.join(', ') || '(없음)'}`);
  process.exit(1);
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
