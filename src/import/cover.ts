const THUMB_WIDTH = 400;

export function canvasToJpeg(canvas: HTMLCanvasElement, quality = 0.8): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode thumbnail.'))), 'image/jpeg', quality),
  );
}

/** Free a canvas's memory right away (Safari is slow to do this on its own). */
export function releaseCanvas(canvas: HTMLCanvasElement) {
  canvas.width = canvas.height = 0;
}

function scaledCanvas(w: number, h: number) {
  const scale = Math.min(1, THUMB_WIDTH / w);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff'; // JPEG has no transparency
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return { canvas, ctx };
}

/** Decode an image Blob and downscale it to a ~400px-wide JPEG thumbnail. */
export async function coverFromImage(blob: Blob): Promise<Blob> {
  let src: CanvasImageSource;
  let w: number, h: number;
  let cleanup = () => {};
  try {
    const bmp = await createImageBitmap(blob);
    src = bmp; w = bmp.width; h = bmp.height; cleanup = () => bmp.close();
  } catch {
    // Fallback for image types createImageBitmap can't handle.
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.src = url;
    try { await img.decode(); } catch { URL.revokeObjectURL(url); throw new Error('Could not decode the first page image.'); }
    src = img; w = img.naturalWidth; h = img.naturalHeight; cleanup = () => URL.revokeObjectURL(url);
  }
  try {
    const { canvas, ctx } = scaledCanvas(w, h);
    ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
    const out = await canvasToJpeg(canvas);
    releaseCanvas(canvas);
    return out;
  } finally {
    cleanup();
  }
}

export { scaledCanvas, THUMB_WIDTH };
