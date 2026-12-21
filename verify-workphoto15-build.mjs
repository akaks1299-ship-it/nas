// 임시 검증 하네스 빌드(검증 후 삭제)
import { build } from 'esbuild';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname);
await build({
  entryPoints: [path.join(dir, 'verify-workphoto15-entry.tsx')],
  outfile: path.join(dir, 'verify-workphoto15.js'),
  bundle: true,
  format: 'esm',
  platform: 'browser',
  jsx: 'automatic',
  minify: true,
  define: {
    'process.env.NODE_ENV': '"production"',
    'import.meta.env.BASE_URL': '"/nas/"',
  },
  plugins: [
    {
      name: 'stub-heavy',
      setup(b) {
        b.onResolve({ filter: /thumbnailLoader(\.ts)?$/ }, (args) => ({ path: args.path, namespace: 'stub-thumb' }));
        b.onLoad({ filter: /.*/, namespace: 'stub-thumb' }, () => ({
          contents: `export function isImageThumbnailNode(){ return false; } export async function loadNodeThumbnail(){ throw new Error('stubbed'); } export async function loadNodeThumbnailBlobFallback(){ throw new Error('stubbed'); }`,
          loader: 'js',
        }));
        b.onResolve({ filter: /NodeThumbnail(\.tsx)?$/ }, (args) => ({ path: args.path, namespace: 'stub-node' }));
        b.onLoad({ filter: /.*/, namespace: 'stub-node' }, () => ({
          contents: `export function NodeThumbnail(){ return null; }`,
          loader: 'js',
        }));
        b.onResolve({ filter: /videoPreview(\.ts)?$/ }, (args) => ({ path: args.path, namespace: 'stub-video' }));
        b.onLoad({ filter: /.*/, namespace: 'stub-video' }, () => ({
          contents: `export function isVideoFile(mimeType, name){ return /^(video\\/|\\.(mp4|webm|mov|m4v)$)/i.test(mimeType||'') || /\\.(mp4|webm|mov|m4v)$/i.test(name||''); }`,
          loader: 'js',
        }));
      },
    },
  ],
});
console.log('verify-workphoto15.js built');
