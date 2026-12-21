import { canvasToJpeg, releaseCanvas, THUMB_WIDTH } from './cover';

// pdf.js is large, so it is only loaded the first time a PDF is actually opened.
let lib: Promise<typeof import('pdfjs-dist')> | undefined;
export function loadPdfjs() {
  return (lib ??= (async () => {
    const pdfjs = await import('pdfjs-dist');
    const worker = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
    pdfjs.GlobalWorkerOptions.workerSrc = worker;
    return pdfjs;
  })());
}

// Fonts / character maps / decoders are copied to /pdfjs by scripts/copy-pdfjs-assets.mjs
function runtimeAssets() {
  const base = new URL(`${import.meta.env.BASE_URL}pdfjs/`, location.href).href;
  return {
    wasmUrl: `${base}wasm/`,
    cMapUrl: `${base}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${base}standard_fonts/`,
    iccUrl: `${base}iccs/`,
  };
}

export async function openPdf(blob: Blob) {
  const pdfjs = await loadPdfjs();
  const data = new Uint8Array(await blob.arrayBuffer());
  const task = pdfjs.getDocument({ data, ...runtimeAssets() });
  const doc = await task.promise;
  // Call destroy() when finished: it frees the PDF's memory and stops its worker.
  return { doc, destroy: () => task.destroy() };
}

/** Render page 1 to a ~400px-wide JPEG and report the page count. */
export async function pdfCover(blob: Blob): Promise<{ cover: Blob; pageCount: number }> {
  const { doc, destroy } = await openPdf(blob);
  try {
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: THUMB_WIDTH / base.width });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, canvas, viewport }).promise;
    const cover = await canvasToJpeg(canvas);
    releaseCanvas(canvas);
    page.cleanup();
    return { cover, pageCount: doc.numPages };
  } finally {
    await destroy();
  }
}
