// Turn "[Group] Amazing_Spider-Man_v2_012 (2019) (Digital) (Zone-Empire).cbz"
// into "Amazing Spider-Man v2 012".
export function deriveTitle(fileName: string): string {
  const base = fileName.replace(/\.[^./\\]+$/, ''); // strip extension
  let t = base
    .replace(/\[[^\]]*\]/g, ' ') // [release group]
    .replace(/\([^)]*\)/g, ' ') // (2019) (Digital) (Group)
    .replace(/_/g, ' ');
  // "Batman.001.Something" -> spaces, but only if there are no spaces already
  if (!/\s/.test(t.trim())) t = t.replace(/\./g, ' ');
  t = t.replace(/\s+/g, ' ').replace(/^[\s\-–—]+|[\s\-–—]+$/g, '');
  return t || base || fileName;
}

export interface ComicInfo { series?: string; number?: string; title?: string }

// Use ComicInfo.xml fields when present, else fall back to the filename.
export function buildTitle(info: ComicInfo, fileName: string): { title: string; subtitle?: string } {
  const { series, number, title } = info;
  if (series) {
    return { title: number ? `${series} #${number}` : series, subtitle: title || undefined };
  }
  if (title) return { title: number ? `${title} #${number}` : title };
  return { title: deriveTitle(fileName) };
}
