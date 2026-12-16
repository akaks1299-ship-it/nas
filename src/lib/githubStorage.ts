import type { GitHubStorageConfig } from '../types/nas';
import { SCHEMA_LIMITS } from './validation';

const GITHUB_API_BASE = 'https://api.github.com';

export interface GitHubConnectionResult {
  ok: boolean;
  repoPrivate: boolean;
  repoSizeKb: number;
  defaultBranch: string;
  canPush: boolean;
  fullName: string;
  error?: string;
}

export interface GitHubUploadResult {
  path: string;
  sha: string;
  repo: string;
}

function encodeGitHubPath(path: string): string {
  return path
    .split('/')
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

function sanitizeFileNameForGitHub(fileName: string): string {
  return fileName
    .replace(/[\\/:*?"<>|#%{}^~\[\]`]/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 120);
}

export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('파일을 읽는 중 오류가 발생했습니다.'));
    reader.readAsDataURL(file);
  });
}

export function base64ToBlob(base64: string, mimeType: string): Blob {
  const clean = base64.replace(/\s/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType || 'application/octet-stream' });
}

function authHeaders(token: string, accept = 'application/vnd.github+json'): HeadersInit {
  return {
    Authorization: `Bearer ${token.trim()}`,
    Accept: accept,
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

export async function testGitHubConnection(params: {
  owner: string;
  repo: string;
  branch: string;
  accessToken: string;
}): Promise<GitHubConnectionResult> {
  const owner = params.owner.trim();
  const repo = params.repo.trim();
  const branch = params.branch.trim() || 'main';
  const token = params.accessToken.trim();

  if (!owner || !repo || !token) {
    return {
      ok: false,
      repoPrivate: true,
      repoSizeKb: 0,
      defaultBranch: branch,
      canPush: false,
      fullName: `${owner}/${repo}`,
      error: 'GitHub 소유자, 리포지토리 이름, Personal Access Token을 모두 입력해 주세요.',
    };
  }

  try {
    const repoRes = await fetch(
      `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
      { headers: authHeaders(token) }
    );

    if (!repoRes.ok) {
      const body = await repoRes.json().catch(() => ({}));
      const msg =
        repoRes.status === 401
          ? '토큰 인증에 실패했습니다. GitHub Fine-Grained PAT가 유효한지 확인해 주세요.'
          : repoRes.status === 404
            ? '리포지토리를 찾을 수 없습니다. 소유자/리포지토리 이름 또는 토큰의 접근 범위를 확인해 주세요.'
            : body?.message || `GitHub API 오류 (${repoRes.status})`;
      return {
        ok: false,
        repoPrivate: true,
        repoSizeKb: 0,
        defaultBranch: branch,
        canPush: false,
        fullName: `${owner}/${repo}`,
        error: msg,
      };
    }

    const repoData = await repoRes.json();
    const canPush = Boolean(repoData.permissions?.push ?? true);

    // Check branch existence (non-fatal if empty repo; warn gently)
    const branchRes = await fetch(
      `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches/${encodeURIComponent(branch)}`,
      { headers: authHeaders(token) }
    );

    if (!branchRes.ok && branchRes.status === 404) {
      return {
        ok: false,
        repoPrivate: Boolean(repoData.private),
        repoSizeKb: Number(repoData.size || 0),
        defaultBranch: String(repoData.default_branch || 'main'),
        canPush,
        fullName: String(repoData.full_name || `${owner}/${repo}`),
        error: `'${branch}' 브랜치를 찾을 수 없습니다. 기본 브랜치('${repoData.default_branch || 'main'}')로 설정하거나 리포지토리에 README.md를 먼저 생성해 주세요.`,
      };
    }

    return {
      ok: true,
      repoPrivate: Boolean(repoData.private),
      repoSizeKb: Number(repoData.size || 0),
      defaultBranch: String(repoData.default_branch || branch),
      canPush,
      fullName: String(repoData.full_name || `${owner}/${repo}`),
    };
  } catch (err) {
    return {
      ok: false,
      repoPrivate: true,
      repoSizeKb: 0,
      defaultBranch: branch,
      canPush: false,
      fullName: `${owner}/${repo}`,
      error: err instanceof Error ? err.message : 'GitHub 연결 테스트 중 네트워크 오류가 발생했습니다.',
    };
  }
}

export async function uploadBase64ToGitHub(
  config: Pick<GitHubStorageConfig, 'owner' | 'repo' | 'branch' | 'basePath' | 'accessToken'>,
  base64Content: string,
  fileName: string,
  nodeId: string
): Promise<GitHubUploadResult> {
  const now = new Date();
  const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const safeName = sanitizeFileNameForGitHub(fileName);
  const prefix = config.basePath.replace(/^\/+|\/+$/g, '');
  const fullPath = [prefix, ym, `${nodeId}_${safeName}`].filter(Boolean).join('/');

  const url = `${GITHUB_API_BASE}/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}/contents/${encodeGitHubPath(fullPath)}`;

  const res = await fetch(url, {
    method: 'PUT',
    headers: {
      ...authHeaders(config.accessToken),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      message: `[TeamVault NAS] Upload ${fileName}`,
      content: base64Content,
      branch: config.branch,
    }),
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body?.message || `GitHub 파일 업로드 실패 (HTTP ${res.status})`);
  }

  const data = await res.json();
  return {
    path: String(data.content?.path || fullPath),
    sha: String(data.content?.sha || ''),
    repo: `${config.owner}/${config.repo}`,
  };
}

export async function uploadFileToGitHub(
  config: Pick<GitHubStorageConfig, 'owner' | 'repo' | 'branch' | 'basePath' | 'accessToken'>,
  file: File,
  nodeId: string
): Promise<GitHubUploadResult> {
  if (file.size > SCHEMA_LIMITS.GITHUB_MAX_RAW_BYTES) {
    throw new Error('GitHub Contents API는 파일당 최대 24MB까지 직접 업로드를 지원합니다. 더 큰 파일은 외부 링크 등록을 이용해 주세요.');
  }
  const base64 = await fileToBase64(file);
  return uploadBase64ToGitHub(config, base64, file.name, nodeId);
}

export async function downloadFileFromGitHub(
  config: Pick<GitHubStorageConfig, 'owner' | 'repo' | 'branch' | 'accessToken'>,
  githubPath: string,
  githubSha: string,
  mimeType: string
): Promise<Blob> {
  // First fetch contents JSON (works for files <= 1MB directly, and returns sha for larger files)
  const contentUrl = `${GITHUB_API_BASE}/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}/contents/${encodeGitHubPath(githubPath)}?ref=${encodeURIComponent(config.branch)}`;

  const res = await fetch(contentUrl, {
    headers: authHeaders(config.accessToken),
  });

  if (res.ok) {
    const json = await res.json();
    if (json && typeof json.content === 'string' && json.content.length > 0) {
      return base64ToBlob(json.content, mimeType);
    }
    // Larger than 1MB: fallback to Git Blobs API (supports up to 100MB!)
    const blobSha = json?.sha || githubSha;
    if (blobSha) {
      const blobRes = await fetch(
        `${GITHUB_API_BASE}/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}/git/blobs/${encodeURIComponent(blobSha)}`,
        { headers: authHeaders(config.accessToken) }
      );
      if (blobRes.ok) {
        const blobJson = await blobRes.json();
        if (typeof blobJson.content === 'string') {
          return base64ToBlob(blobJson.content, mimeType);
        }
      }
    }
  } else if (githubSha) {
    // Direct Git Blob API fallback when Contents API rejects >1MB
    const blobRes = await fetch(
      `${GITHUB_API_BASE}/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}/git/blobs/${encodeURIComponent(githubSha)}`,
      { headers: authHeaders(config.accessToken) }
    );
    if (blobRes.ok) {
      const blobJson = await blobRes.json();
      if (typeof blobJson.content === 'string') {
        return base64ToBlob(blobJson.content, mimeType);
      }
    }
  }

  throw new Error('GitHub 저장소에서 파일을 불러오지 못했습니다. 저장소 연결 및 토큰 권한을 확인해 주세요.');
}

export async function deleteFileFromGitHub(
  config: Pick<GitHubStorageConfig, 'owner' | 'repo' | 'branch' | 'accessToken'>,
  githubPath: string,
  githubSha: string
): Promise<void> {
  if (!githubPath || !githubSha) return;
  const url = `${GITHUB_API_BASE}/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}/contents/${encodeGitHubPath(githubPath)}`;

  const res = await fetch(url, {
    method: 'DELETE',
    headers: {
      ...authHeaders(config.accessToken),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      message: `[TeamVault NAS] Delete ${githubPath}`,
      sha: githubSha,
      branch: config.branch,
    }),
  });

  // Ignore 404 (already deleted on GitHub)
  if (!res.ok && res.status !== 404) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body?.message || `GitHub 파일 삭제 실패 (HTTP ${res.status})`);
  }
}
