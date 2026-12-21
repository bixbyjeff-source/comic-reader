import { getProgress, saveProgress, type ComicMeta, type Progress } from './db';

// "Started" = it has been opened at least once and isn't finished.
export const isStarted = (p?: Progress) => !!p && !p.finished && p.lastOpened > 0;

/** 0..1 for the thin bar along the bottom of a cover. */
export function fraction(c: ComicMeta, p?: Progress): number {
  if (c.status !== 'ready' || !p) return 0;
  if (p.finished) return 1;
  if (!isStarted(p) || !c.pageCount) return 0;
  return Math.min(1, (p.page + 1) / c.pageCount);
}

export async function markFinished(c: ComicMeta) {
  const old = await getProgress(c.id);
  await saveProgress({
    id: c.id,
    page: Math.max(0, (c.pageCount ?? 1) - 1),
    finished: true,
    rtl: old?.rtl ?? false,
    lastOpened: Date.now(),
  });
}

export async function markUnread(c: ComicMeta) {
  const old = await getProgress(c.id);
  await saveProgress({ id: c.id, page: 0, finished: false, rtl: old?.rtl ?? false, lastOpened: 0 });
}

/** Temporary, for testing the rows before the reader exists (removed in Milestone D). */
export async function setHalfway(c: ComicMeta) {
  const old = await getProgress(c.id);
  await saveProgress({
    id: c.id,
    page: Math.floor((c.pageCount ?? 2) / 2),
    finished: false,
    rtl: old?.rtl ?? false,
    lastOpened: Date.now(),
  });
}
