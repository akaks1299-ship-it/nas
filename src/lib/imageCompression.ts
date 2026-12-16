/**
 * 사진 업로드 자동 압축 유틸리티
 * ------------------------------------------------------------------
 * - 기본 업로드에서는 일반 정지 사진(JPEG/PNG/WebP)을 긴 변 최대 1920px,
 *   품질 0.80으로 다시 인코딩해 용량을 줄입니다.
 * - PNG/WebP(투명도 보존)는 WebP로, JPEG는 JPEG로 인코딩합니다.
 * - GIF·SVG·애니메이션 WebP·브라우저가 디코딩할 수 없는 파일은 건드리지 않습니다.
 * - 변환 결과가 원본보다 크거나 같으면 원본 파일을 그대로 사용합니다.
 */

export const IMAGE_COMPRESSION_MAX_DIMENSION = 1920;
export const IMAGE_COMPRESSION_QUALITY = 0.8;

type SupportedImageMime = 'image/jpeg' | 'image/png' | 'image/webp';

export interface ImageCompressionOptions {
  maxDimension?: number;
  quality?: number;
}

export interface ImageCompressionResult {
  /** 실제로 업로드에 사용할 파일(압축됐거나 원본 유지) */
  file: File;
  /** 실제로 압축/변환이 적용됐는지 여부 */
  compressed: boolean;
  originalSize: number;
  originalWidth: number;
  originalHeight: number;
  /** 결과 파일의 픽셀 크기 (원본 유지 시 원본과 동일) */
  width: number;
  height: number;
  /** 압축을 건너뛴 이유 (compressed === false일 때) */
  reason?: string;
}

/** 업로드 시 자동 압축 대상이 되는지 빠르게 판별합니다. (GIF·SVG·비이미지 제외) */
export function isCompressibleImage(file: File): boolean {
  return detectSupportedMime(file) !== null;
}

function detectSupportedMime(file: File): SupportedImageMime | null {
  const type = (file.type || '').toLowerCase().trim();
  if (type === 'image/jpeg' || type === 'image/jpg' || type === 'image/pjpeg') return 'image/jpeg';
  if (type === 'image/png') return 'image/png';
  if (type === 'image/webp') return 'image/webp';
  // GIF(애니메이션 포함)·SVG·HEIC 등 다른 이미지/비이미지는 type이 있는 한 그대로 업로드합니다.
  if (type && type !== 'application/octet-stream') return null;

  // MIME이 비어 있는 경우에만 확장자로 판별합니다.
  const lower = file.name.toLowerCase();
  if (/\.(jpe?g)$/.test(lower)) return 'image/jpeg';
  if (/\.png$/.test(lower)) return 'image/png';
  if (/\.webp$/.test(lower)) return 'image/webp';
  return null;
}

async function isAnimatedWebp(file: File): Promise<boolean> {
  if (file.size < 30) return false;
  try {
    const head = new Uint8Array(await file.slice(0, 32).arrayBuffer());
    const tag = (start: number, end: number) =>
      String.fromCharCode(...Array.from(head.slice(start, end)));
    if (tag(0, 4) !== 'RIFF' || tag(8, 12) !== 'WEBP') return false;
    // VP8X 확장 청크의 플래그 바이트(오프셋 20)의 0x02 비트가 애니메이션 여부입니다.
    if (tag(12, 16) === 'VP8X') return (head[20] & 0x02) !== 0;
    return false;
  } catch {
    return false;
  }
}

interface DecodedImage {
  source: CanvasImageSource;
  width: number;
  height: number;
  release: () => void;
}

async function decodeImage(file: File): Promise<DecodedImage> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      if (bitmap.width > 0 && bitmap.height > 0) {
        return {
          source: bitmap,
          width: bitmap.width,
          height: bitmap.height,
          release: () => bitmap.close(),
        };
      }
      bitmap.close();
    } catch {
      // 아래 HTMLImageElement 경로로 폴백
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = objectUrl;
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('이미지를 디코딩할 수 없습니다.'));
    });
    if (typeof img.decode === 'function') {
      try {
        await img.decode();
      } catch {
        // 이미 onload가 완료됐으므로 무시
      }
    }
    if (!img.naturalWidth || !img.naturalHeight) {
      throw new Error('이미지 크기를 읽을 수 없습니다.');
    }
    return {
      source: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      release: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), mime, quality);
    } catch {
      resolve(null);
    }
  });
}

function drawOnCanvas(
  source: CanvasImageSource,
  width: number,
  height: number,
  opaqueBackground: boolean
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D 컨텍스트를 생성할 수 없습니다.');
  if (opaqueBackground) {
    // JPEG는 투명도를 지원하지 않으므로 투명 영역이 검게 변하지 않도록 흰색으로 채웁니다.
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, width, height);
  return canvas;
}

function extensionMatchesMime(name: string, mime: string): boolean {
  const match = /\.([a-zA-Z0-9]+)$/.exec(name || '');
  const ext = (match?.[1] || '').toLowerCase();
  if (mime === 'image/jpeg') return ext === 'jpg' || ext === 'jpeg';
  if (mime === 'image/webp') return ext === 'webp';
  return false;
}

function renamedForMime(name: string, mime: string): string {
  const base = (name || 'image').replace(/\.[^./\\]+$/, '') || 'image';
  return `${base}.${mime === 'image/webp' ? 'webp' : 'jpg'}`;
}

/**
 * 사진 파일을 업로드용으로 압축합니다. 절대 예외를 던지지 않고, 실패하면 원본 파일을
 * 그대로 돌려줍니다(업로드 흐름이 압축 때문에 막히지 않도록).
 */
export async function compressImageForUpload(
  file: File,
  options: ImageCompressionOptions = {}
): Promise<ImageCompressionResult> {
  const maxDimension = options.maxDimension ?? IMAGE_COMPRESSION_MAX_DIMENSION;
  const quality = options.quality ?? IMAGE_COMPRESSION_QUALITY;
  const originalSize = file.size;

  const unchanged = (reason: string, width = 0, height = 0): ImageCompressionResult => ({
    file,
    compressed: false,
    originalSize,
    originalWidth: width,
    originalHeight: height,
    width,
    height,
    reason,
  });

  const sourceMime = detectSupportedMime(file);
  if (!sourceMime) return unchanged('unsupported');

  try {
    if (sourceMime === 'image/webp' && (await isAnimatedWebp(file))) {
      return unchanged('animated');
    }

    const decoded = await decodeImage(file);
    const { width: srcWidth, height: srcHeight } = decoded;
    try {
      if (srcWidth <= 0 || srcHeight <= 0) return unchanged('invalid_dimensions');
      if (originalSize <= 0) return unchanged('empty_file', srcWidth, srcHeight);

      const longest = Math.max(srcWidth, srcHeight);
      const scale = longest > maxDimension ? maxDimension / longest : 1;
      const targetWidth = Math.max(1, Math.round(srcWidth * scale));
      const targetHeight = Math.max(1, Math.round(srcHeight * scale));

      // JPEG 원본은 JPEG로, PNG/WebP 원본은 알파(투명도)를 살릴 수 있는 WebP로 인코딩합니다.
      let outputMime: 'image/jpeg' | 'image/webp' = sourceMime === 'image/jpeg' ? 'image/jpeg' : 'image/webp';
      let blob: Blob | null = null;

      if (outputMime === 'image/jpeg') {
        const canvas = drawOnCanvas(decoded.source, targetWidth, targetHeight, true);
        blob = await canvasToBlob(canvas, 'image/jpeg', quality);
      } else {
        const canvas = drawOnCanvas(decoded.source, targetWidth, targetHeight, false);
        blob = await canvasToBlob(canvas, 'image/webp', quality);
        // WebP 인코딩을 지원하지 않는 브라우저는 JPEG로 폴백합니다.
        if (!blob || blob.type !== 'image/webp') {
          outputMime = 'image/jpeg';
          const fallbackCanvas = drawOnCanvas(decoded.source, targetWidth, targetHeight, true);
          blob = await canvasToBlob(fallbackCanvas, 'image/jpeg', quality);
        }
      }

      if (!blob || blob.size === 0) return unchanged('encode_failed', srcWidth, srcHeight);

      // 변환 후가 원본보다 작지 않으면 원본을 그대로 사용합니다.
      if (blob.size >= originalSize) {
        return unchanged('not_smaller', srcWidth, srcHeight);
      }

      const nextName = extensionMatchesMime(file.name, outputMime)
        ? file.name
        : renamedForMime(file.name, outputMime);
      const compressedFile = new File([blob], nextName, {
        type: blob.type || outputMime,
        lastModified: Date.now(),
      });

      return {
        file: compressedFile,
        compressed: true,
        originalSize,
        originalWidth: srcWidth,
        originalHeight: srcHeight,
        width: targetWidth,
        height: targetHeight,
      };
    } finally {
      decoded.release();
    }
  } catch (err) {
    console.warn('Image compression skipped:', file.name, err);
    return unchanged('decode_failed');
  }
}
