import { SCHEMA_LIMITS } from '../types/pos';

export interface ProcessedLogoResult {
  dataUrl: string;
  width: number;
  height: number;
}

const MAX_WIDTH = 280;
const MAX_HEIGHT = 112;

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode image file. Please try a PNG, JPG, WebP, or SVG.'));
    img.src = src;
  });
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Unable to read image file.'));
      }
    };
    reader.onerror = () => reject(new Error('Unable to read image file.'));
    reader.readAsDataURL(file);
  });
}

export async function processReceiptLogoFile(file: File): Promise<ProcessedLogoResult> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose a PNG, JPG, WebP, or SVG image file.');
  }
  if (file.size > 8 * 1024 * 1024) {
    throw new Error('Logo file must be under 8 MB before optimization.');
  }

  const rawDataUrl = await readFileAsDataUrl(file);
  const img = await loadImageElement(rawDataUrl);

  const naturalWidth = img.naturalWidth || MAX_WIDTH;
  const naturalHeight = img.naturalHeight || MAX_HEIGHT;
  const baseScale = Math.min(1, MAX_WIDTH / naturalWidth, MAX_HEIGHT / naturalHeight);

  const scaleSteps = [1, 0.85, 0.7, 0.55];
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Browser canvas is unavailable for image resizing.');
  }

  for (const step of scaleSteps) {
    const targetW = Math.max(24, Math.round(naturalWidth * baseScale * step));
    const targetH = Math.max(16, Math.round(naturalHeight * baseScale * step));
    canvas.width = targetW;
    canvas.height = targetH;
    ctx.clearRect(0, 0, targetW, targetH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, targetW, targetH);

    // Prefer lossless PNG when compact enough so transparent logos stay sharp on thermal paper
    const pngUrl = canvas.toDataURL('image/png');
    if (pngUrl.length <= SCHEMA_LIMITS.RECEIPT_LOGO_URL_MAX) {
      return { dataUrl: pngUrl, width: targetW, height: targetH };
    }

    // Fallback to compact WebP/JPEG at stepped quality for photo-heavy logos
    for (const quality of [0.82, 0.68, 0.52]) {
      const webpUrl = canvas.toDataURL('image/webp', quality);
      if (webpUrl.startsWith('data:image/webp') && webpUrl.length <= SCHEMA_LIMITS.RECEIPT_LOGO_URL_MAX) {
        return { dataUrl: webpUrl, width: targetW, height: targetH };
      }

      // Flatten onto white before JPEG fallback so transparency does not render black
      const jpegCanvas = document.createElement('canvas');
      jpegCanvas.width = targetW;
      jpegCanvas.height = targetH;
      const jCtx = jpegCanvas.getContext('2d');
      if (jCtx) {
        jCtx.fillStyle = '#ffffff';
        jCtx.fillRect(0, 0, targetW, targetH);
        jCtx.drawImage(canvas, 0, 0);
        const jpegUrl = jpegCanvas.toDataURL('image/jpeg', quality);
        if (jpegUrl.length <= SCHEMA_LIMITS.RECEIPT_LOGO_URL_MAX) {
          return { dataUrl: jpegUrl, width: targetW, height: targetH };
        }
      }
    }
  }

  throw new Error('Logo image is too complex to compress for receipt storage. Try a simpler logo or an HTTPS image URL.');
}

export function isValidExternalLogoUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('data:image/')) {
    return trimmed.length <= SCHEMA_LIMITS.RECEIPT_LOGO_URL_MAX;
  }
  return /^https?:\/\/.+/i.test(trimmed) && trimmed.length <= 300;
}
