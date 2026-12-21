import { getComic, getFile, listComics, putCover, putFile, removeComic, saveComic, type ComicMeta } from '../db';
import { logEvent } from '../errorlog';
import { imagePages, mimeFor, readComicInfo } from './cbz';
import { coverFromImage } from './cover';
import { pdfCover } from './pdf';
import { buildTitle, deriveTitle } from './title';
import { openZip } from './zip';

export interface ImportReport {
  added: number;
  messages: string[]; // friendly notes to show the user (unsupported, duplicates)
}

function formatOf(name: string): 'cbz' | 'pdf' | 'cbr' | 'epub' | null {
  const ext = name.split('.').pop()?.toLowerCase();
  if (ext === 'cbz' || ext === 'zip') return 'cbz';
  if (ext === 'pdf') return 'pdf';
  if (ext === 'cbr' || ext === 'rar') return 'cbr';
  if (ext === 'epub') return 'epub';
  return null;
}

// Imports run strictly one after another (also across multiple button taps),
// to avoid memory spikes on the iPad.
let queue: Promise<unknown> = Promise.resolve();
export function importFiles(files: File[]): Promise<ImportReport> {
  const job = queue.then(() => run(files));
  queue = job.catch(() => {});
  return job;
}

async function run(files: File[]): Promise<ImportReport> {
  const report: ImportReport = { added: 0, messages: [] };
  const existing = await listComics();
  const pending: string[] = [];

  // Pass 1: copy each file into IndexedDB and show a placeholder tile right away.
  for (const file of files) {
    const fmt = formatOf(file.name);
    if (fmt === 'cbr') {
      report.messages.push(`“${file.name}” is a CBR (RAR) file, which isn’t supported yet. Convert it to CBZ and add it again.`);
      continue;
    }
    if (fmt === 'epub') {
      report.messages.push(`“${file.name}” is an EPUB, which isn’t supported yet. Only CBZ and PDF work for now.`);
      continue;
    }
    if (!fmt) {
      report.messages.push(`“${file.name}” isn’t a supported format. Use CBZ or PDF.`);
      continue;
    }
    if (existing.some((c) => c.fileName === file.name && c.size === file.size)) {
      report.messages.push(`“${file.name}” is already in your library.`);
      continue;
    }
    const meta: ComicMeta = {
      id: crypto.randomUUID(),
      fileName: file.name,
      format: fmt,
      size: file.size,
      title: deriveTitle(file.name),
      status: 'processing',
      addedAt: Date.now(),
    };
    try {
      await putFile(meta.id, file);
      await saveComic(meta);
      existing.push(meta);
      pending.push(meta.id);
      report.added++;
    } catch (e) {
      logEvent(`import:copy:${file.name}`, e);
      await removeComic(meta.id).catch(() => {});
      report.messages.push(`Couldn’t save “${file.name}” (is the iPad out of storage?). See Settings → Error log.`);
    }
  }

  // Pass 2: build covers and read metadata, one file at a time.
  for (const id of pending) await processComic(id);
  return report;
}

/** (Re)build cover + metadata for one stored comic. Never throws. */
export async function processComic(id: string): Promise<void> {
  const meta = await getComic(id);
  const file = await getFile(id);
  if (!meta) return;
  try {
    if (!file) throw new Error('The stored file is missing.');
    if (meta.format === 'cbz') {
      const zip = await openZip(file);
      const pages = imagePages(zip);
      if (!pages.length) throw new Error('No images found in this archive.');
      const first = await zip.read(pages[0]);
      const cover = await coverFromImage(new Blob([first as BlobPart], { type: mimeFor(pages[0].name) }));
      const { title, subtitle } = buildTitle(await readComicInfo(zip), meta.fileName);
      await putCover(id, cover);
      await saveComic({ ...meta, title, subtitle, pageCount: pages.length, status: 'ready', error: undefined });
    } else {
      const { cover, pageCount } = await pdfCover(file);
      await putCover(id, cover);
      await saveComic({ ...meta, pageCount, status: 'ready', error: undefined });
    }
  } catch (e) {
    logEvent(`import:${meta.fileName}`, e);
    const msg = e instanceof Error ? e.message : String(e);
    await saveComic({ ...meta, status: 'error', error: msg });
  }
}

export async function retryComic(id: string) {
  const meta = await getComic(id);
  if (!meta) return;
  await saveComic({ ...meta, status: 'processing', error: undefined });
  await (queue = queue.then(() => processComic(id)).catch(() => {}));
}
