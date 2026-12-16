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

console.log('Synced dist/index.html and dist/assets to repository root.');
