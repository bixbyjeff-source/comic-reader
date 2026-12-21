import { imagePages, mimeFor } from '../import/cbz';
import { decodeImage } from '../import/cover';
import { openPdf } from '../import/pdf';
import { openZip } from '../import/zip';

// A "page source" produces one page at a time, already scaled to the screen.
// Nothing here keeps more than the page being rendered in memory.
export interface Box { w: number; h: number } // CSS pixels available for one page
export interface PageImage { el: HTMLCanvasElement; aspect: number; dispose(): void }
export interface PageSource {
  count: number;
  render(index: number, box: Box): Promise<PageImage>;
  destroy(): Promise<void> | void;
}

const MAX_PIXELS = 6_000_000; // keeps each page bitmap to ~24 MB, well inside iPad Safari's limits
const HEADROOM = 1.25; // a little extra resolution so modest zoom stays sharp

/** Canvas pixel size for a page of this aspect ratio that fits `box` at the device's resolution. */
function targetSize(aspect: number, box: Box) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cssW = Math.min(box.w, box.h * aspect);
  const cssH = cssW / aspect;
  let pw = cssW * dpr * HEADROOM;
  let ph = cssH * dpr * HEADROOM;
  const px = pw * ph;
  if (px > MAX_PIXELS) { const f = Math.sqrt(MAX_PIXELS / px); pw *= f; ph *= f; }
  return { pw: Math.max(1, Math.round(pw)), ph: Math.max(1, Math.round(ph)) };
}

function pageImage(canvas: HTMLCanvasElement, aspect: number): PageImage {
  canvas.className = 'page';
  return { el: canvas, aspect, dispose: () => { canvas.width = canvas.height = 0; } };
}

export async function openCbz(file: Blob): Promise<PageSource> {
  const zip = await openZip(file); // reads only the file list
  const pages = imagePages(zip);
  if (!pages.length) throw new Error('No images found in this archive.');
  return {
    count: pages.length,
    async render(i, box) {
      const bytes = await zip.read(pages[i]); // just this one page, decompressed
      const img = await decodeImage(new Blob([bytes as BlobPart], { type: mimeFor(pages[i].name) }));
      try {
        const aspect = img.w / img.h;
        const { pw, ph } = targetSize(aspect, box);
        const canvas = document.createElement('canvas');
        canvas.width = pw; canvas.height = ph;
        const ctx = canvas.getContext('2d')!;
        ctx.imageSmoothingQuality = 'high';
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, pw, ph);
        ctx.drawImage(img.src, 0, 0, pw, ph);
        return pageImage(canvas, aspect);
      } finally {
        img.close(); // release the full-size decoded image immediately
      }
    },
    destroy() {},
  };
}

export async function openPdfSource(file: Blob): Promise<PageSource> {
  const { doc, destroy } = await openPdf(file);
  return {
    count: doc.numPages,
    async render(i, box) {
      const page = await doc.getPage(i + 1);
      try {
        const v1 = page.getViewport({ scale: 1 });
        const aspect = v1.width / v1.height;
        const { pw } = targetSize(aspect, box); // render at screen resolution, not the PDF's native size
        const viewport = page.getViewport({ scale: pw / v1.width });
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, canvas, viewport }).promise;
        return pageImage(canvas, aspect);
      } finally {
        page.cleanup();
      }
    },
    destroy,
  };
}
