import type { ComicInfo } from './title';
import type { ZipEntry, ZipFile } from './zip';

const IMAGE_RE = /\.(jpe?g|png|webp|gif|avif|bmp)$/i;
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

const baseName = (n: string) => n.split('/').pop() ?? n;
const isJunk = (n: string) => /(^|\/)__MACOSX\//.test(n) || baseName(n).startsWith('.');

/** Image pages in natural filename order (page2 before page10), ignoring junk. */
export function imagePages(zip: ZipFile): ZipEntry[] {
  return zip.entries
    .filter((e) => !e.name.endsWith('/') && !isJunk(e.name) && IMAGE_RE.test(e.name))
    .sort((a, b) => collator.compare(a.name, b.name));
}

export function mimeFor(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase();
  switch (ext) {
    case 'png': return 'image/png';
    case 'webp': return 'image/webp';
    case 'gif': return 'image/gif';
    case 'avif': return 'image/avif';
    case 'bmp': return 'image/bmp';
    default: return 'image/jpeg';
  }
}

export async function readComicInfo(zip: ZipFile): Promise<ComicInfo> {
  const entry = zip.entries.find((e) => !isJunk(e.name) && baseName(e.name).toLowerCase() === 'comicinfo.xml');
  if (!entry) return {};
  try {
    const xml = new TextDecoder('utf-8').decode(await zip.read(entry)).replace(/^\uFEFF/, '');
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    if (doc.querySelector('parsererror')) return {};
    const get = (tag: string) => doc.getElementsByTagName(tag)[0]?.textContent?.trim() || undefined;
    return { series: get('Series'), number: get('Number'), title: get('Title') };
  } catch {
    return {}; // bad metadata should never block an import
  }
}
