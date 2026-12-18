/**
 * 다운로드 진행률·취소(AbortSignal) 공통 도우미
 * ------------------------------------------------------------------
 * · OneDrive / R2 / GitHub 저장소 다운로드 함수가 공통으로 받는 options 타입
 * · fetch 응답을 스트리밍(ReadableStream reader)으로 읽으며 loaded/total 바이트를 보고
 * · 취소(AbortSignal)가 걸리면 DOMException(name = 'AbortError')를 던져 상위에서 중단 처리
 */

export interface DownloadTransferOptions {
  /** 다운로드 취소용 AbortSignal — fetch와 스트림 읽기에 그대로 전달합니다. */
  signal?: AbortSignal;
  /** 청크를 받을 때마다 호출: loaded = 지금까지 받은 바이트, total = Content-Length(없으면 0) */
  onProgress?: (loaded: number, total: number) => void;
}

/** 취소를 나타내는 공통 AbortError를 만듭니다. (DOMException 미지원 환경 폴백 포함) */
export function createAbortError(): Error {
  try {
    return new DOMException('다운로드를 취소했습니다.', 'AbortError');
  } catch {
    const err = new Error('다운로드를 취소했습니다.');
    err.name = 'AbortError';
    return err;
  }
}

/** AbortError 여부 판별 (fetch가 던진 DOMException, 직접 만든 Error 모두 포함) */
export function isAbortError(err: unknown): boolean {
  if (!err) return false;
  if (typeof DOMException !== 'undefined' && err instanceof DOMException && err.name === 'AbortError') {
    return true;
  }
  return err instanceof Error && err.name === 'AbortError';
}

/** 이미 취소된 signal이면 즉시 AbortError를 던집니다. */
export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw createAbortError();
}

/**
 * fetch 응답 본문을 Blob으로 읽습니다.
 * · onProgress가 있고 response.body.getReader()를 쓸 수 있으면 청크 스트리밍으로 진행률을 보고합니다.
 * · 그렇지 않으면 response.blob()으로 한 번에 읽고 완료 시 onProgress를 한 번 호출합니다.
 * · signal이 취소되면 reader.cancel() 후 AbortError를 던집니다.
 */
export async function readResponseBlobWithProgress(
  response: Response,
  mimeType: string,
  options?: DownloadTransferOptions
): Promise<Blob> {
  const signal = options?.signal;
  throwIfAborted(signal);

  const headerLength = Number(response.headers.get('Content-Length') || 0);
  const total = Number.isFinite(headerLength) && headerLength > 0 ? headerLength : 0;
  const onProgress = options?.onProgress;
  const type = mimeType || response.headers.get('Content-Type') || 'application/octet-stream';

  const reader =
    onProgress && response.body && typeof response.body.getReader === 'function'
      ? response.body.getReader()
      : null;

  if (!reader) {
    const blob = await response.blob();
    throwIfAborted(signal);
    onProgress?.(blob.size, total || blob.size);
    return mimeType ? new Blob([blob], { type: mimeType }) : blob;
  }

  const chunks: BlobPart[] = [];
  let loaded = 0;
  onProgress?.(0, total);

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (signal?.aborted) {
        try {
          await reader.cancel();
        } catch {
          // 이미 닫힌 스트림은 무시합니다.
        }
        throw createAbortError();
      }
      if (value && value.byteLength > 0) {
        chunks.push(new Uint8Array(value));
        loaded += value.byteLength;
        onProgress?.(loaded, total);
      }
    }
  } catch (err) {
    if (isAbortError(err) || signal?.aborted) throw createAbortError();
    throw err;
  }

  throwIfAborted(signal);
  return new Blob(chunks, { type });
}
