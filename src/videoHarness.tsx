import { createRoot } from 'react-dom/client';
import React, { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import { auth } from './lib/firebase';
import { FileInspectorDrawer } from './components/FileInspectorDrawer';
import { NodeIcon } from './components/FileExplorer';
import type { GitHubStorageConfig, NasNode } from './types/nas';

/* ---------- 검증용 스텁: 로그인 토큰·Worker 응답만 가짜로 돌립니다 ---------- */
try {
  Object.defineProperty(auth, 'currentUser', {
    configurable: true,
    get: () => ({ uid: 'verify-user', email: 'verify@test.local', getIdToken: async () => 'verify-token' }),
  });
} catch (err) {
  console.error('auth stub failed', err);
}

const origFetch = window.fetch.bind(window);
const ASSET_BASE = `${window.location.origin}/nas/test-assets`;

function jsonResponse(obj: unknown, status = 200): Response {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** sample.mp4를 조금씩 나눠 흘려보내는 스트림 (Blob 폴백 진행률 표시 확인용) */
async function streamedMp4(): Promise<Response> {
  const res = await origFetch(`${ASSET_BASE}/sample.mp4`);
  const buf = await res.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const chunk = 4096;
  let offset = 0;
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (offset >= bytes.length) {
        controller.close();
        return;
      }
      await new Promise((r) => setTimeout(r, 350));
      controller.enqueue(bytes.slice(offset, offset + chunk));
      offset += chunk;
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(bytes.length) },
  });
}

window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const kase = new URLSearchParams(window.location.search).get('case') || 'stream';

  if (url.includes('/onedrive/download-url')) {
    if (kase === 'stream') {
      return jsonResponse({ ok: true, downloadUrl: `${ASSET_BASE}/sample.mp4` });
    }
    if (kase === 'codec') {
      return jsonResponse({ ok: true, downloadUrl: `${ASSET_BASE}/broken.mp4` });
    }
    return jsonResponse({ ok: false, error: 'verify: 스트리밍 URL 없음' }, 502);
  }
  if (url.includes('/onedrive/content')) {
    if (kase === 'codec') {
      return new Response('this is not a video file', {
        status: 200,
        headers: { 'Content-Type': 'video/mp4', 'Content-Length': '24' },
      });
    }
    if (kase === 'blob-slow') {
      return streamedMp4();
    }
    const res = await origFetch(`${ASSET_BASE}/sample.mp4`);
    return new Response(await res.blob(), {
      status: 200,
      headers: { 'Content-Type': 'video/mp4', 'Content-Length': '64641' },
    });
  }
  if (url.includes('/presign')) {
    return jsonResponse({ ok: true, url: `${ASSET_BASE}/sample.mp4` });
  }
  return origFetch(input as RequestInfo, init);
}) as typeof window.fetch;
/* ------------------------------------------------------------------------ */

const ONEDRIVE_CONFIG: GitHubStorageConfig = {
  owner: '__onedrive__',
  repo: 'TeamVault-NAS',
  branch: 'auto',
  accessToken: 'https://teamvault-nas-r2.akaks1299.workers.dev',
  basePath: 'ws',
} as GitHubStorageConfig;

const R2_CONFIG: GitHubStorageConfig = {
  owner: '__cloudflare_r2__',
  repo: 'teamvault-nas',
  branch: 'auto',
  accessToken: 'https://teamvault-nas-r2.akaks1299.workers.dev',
  basePath: 'ws',
} as GitHubStorageConfig;

function makeNode(kase: string): { node: NasNode; config: GitHubStorageConfig } {
  const base = {
    id: 'node_verify',
    workspaceId: 'ws_verify',
    parentId: 'root',
    type: 'file' as const,
    createdBy: 'verify-user',
    createdByName: '차도범',
    description: '',
    tags: [],
    isStarred: false,
    isTrashed: false,
    storageProvider: 'github' as const,
    githubRepo: 'TeamVault-NAS',
    githubSha: 'etag',
  };

  if (kase === 'blob-slow') {
    return {
      config: ONEDRIVE_CONFIG,
      node: {
        ...base,
        name: '2026_제품소개영상.mp4',
        mimeType: 'video/mp4',
        size: 64641,
        githubPath: 'onedrive://ITEM_BLOB',
      } as NasNode,
    };
  }
  if (kase === 'big') {
    return {
      config: ONEDRIVE_CONFIG,
      node: {
        ...base,
        name: '2026_현장점검_장시간녹화.mp4',
        mimeType: 'video/mp4',
        size: 350 * 1024 * 1024,
        githubPath: 'onedrive://ITEM_BIG',
      } as NasNode,
    };
  }
  if (kase === 'mkv') {
    return {
      config: ONEDRIVE_CONFIG,
      node: {
        ...base,
        name: '회의녹화_20261219.mkv',
        mimeType: 'video/x-matroska',
        size: 180 * 1024 * 1024,
        githubPath: 'onedrive://ITEM_MKV',
      } as NasNode,
    };
  }
  if (kase === 'codec') {
    return {
      config: ONEDRIVE_CONFIG,
      node: {
        ...base,
        name: '손상된_코덱_영상.mov',
        mimeType: 'video/quicktime',
        size: 1024,
        githubPath: 'onedrive://ITEM_BAD',
      } as NasNode,
    };
  }
  if (kase === 'r2') {
    return {
      config: R2_CONFIG,
      node: {
        ...base,
        name: '창원천_산책로_영상.webm',
        mimeType: 'video/webm',
        size: 64641,
        githubPath: 'r2://teamvault-nas/ws/ws_verify/2026-12/node_verify_sample.mp4',
      } as NasNode,
    };
  }
  if (kase === 'list') {
    return {
      config: ONEDRIVE_CONFIG,
      node: {
        ...base,
        name: '2026_제품소개영상_4K.mp4',
        mimeType: 'video/mp4',
        size: 128 * 1024 * 1024,
        githubPath: 'onedrive://ITEM_STREAM',
      } as NasNode,
    };
  }
  return {
    config: ONEDRIVE_CONFIG,
    node: {
      ...base,
      name: '2026_제품소개영상_4K.mp4',
      mimeType: 'video/mp4',
      size: 128 * 1024 * 1024,
      githubPath: 'onedrive://ITEM_STREAM',
    } as NasNode,
  };
}

const LIST_ROWS = [
  { name: '2026_제품소개영상_4K.mp4', mimeType: 'video/mp4' },
  { name: '회의녹화_20261219.mkv', mimeType: 'video/x-matroska' },
  { name: '계약서_최종본.pdf', mimeType: 'application/pdf' },
];

function Harness() {
  const params = new URLSearchParams(window.location.search);
  const initial = params.get('case') || 'stream';
  const [kase, setKase] = useState(initial);
  const { node, config } = makeNode(kase);

  useEffect(() => {
    (window as unknown as { __setCase?: (k: string) => void }).__setCase = setKase;
  }, []);

  return (
    <div className="h-screen flex bg-slate-50">
      <div className="flex flex-col flex-1 min-w-0 border-r border-slate-200 bg-white">
        <div className="px-6 py-4 border-b border-slate-200">
          <p className="text-sm font-semibold text-slate-900">경남회관 NAS · 동영상 미리보기 검증</p>
          <p className="text-xs text-slate-500 mt-0.5">
            case: <span className="font-mono">{kase}</span>
          </p>
        </div>
        <div className="p-6 space-y-2">
          <p className="text-xs font-semibold text-slate-500">동영상 아이콘 확인</p>
          {LIST_ROWS.map((r) => (
            <div
              key={r.name}
              className={`flex items-center gap-2.5 px-3 py-2.5 rounded-lg border text-xs ${
                r.name === node.name
                  ? 'border-amber-300 bg-amber-50 text-slate-900'
                  : 'border-slate-200 text-slate-700'
              }`}
            >
              <NodeIcon node={{ ...node, name: r.name, mimeType: r.mimeType } as NasNode} className="w-4 h-4" />
              <span className="truncate">{r.name}</span>
            </div>
          ))}
        </div>
      </div>
      <FileInspectorDrawer
        workspaceId="ws_verify"
        node={node}
        user={{ uid: 'verify-user', displayName: '차도범' } as unknown as User}
        currentRole="owner"
        githubConfig={config}
        onClose={() => {}}
        onToggleStar={() => {}}
        onDownload={() => {
          const w = window as unknown as { __downloadClicks?: number };
          w.__downloadClicks = (w.__downloadClicks || 0) + 1;
        }}
        onRequestMove={() => {}}
        onToast={() => {}}
      />
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Harness />);
