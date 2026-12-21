import { getCover, listComics, listProgress, onChange, removeComic, type ComicMeta, type Progress } from './db';
import { importFiles, retryComic } from './import/importer';
import { fraction, isStarted, markFinished, markUnread, setHalfway } from './progress';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function toast(messages: string[]) {
  if (!messages.length) return;
  const box = document.createElement('div');
  box.className = 'notice';
  box.innerHTML = messages.map((m) => `<p>${esc(m)}</p>`).join('') + '<button>OK</button>';
  box.querySelector('button')!.onclick = () => box.remove();
  document.body.appendChild(box);
  setTimeout(() => box.remove(), 15000);
}

interface Item { c: ComicMeta; p?: Progress }
type RowKey = 'continue' | 'next' | 'finished';
const ROWS: { key: RowKey; title: string }[] = [
  { key: 'continue', title: 'Continue Reading' },
  { key: 'next', title: 'Up Next' },
  { key: 'finished', title: 'Finished' },
];

function rowOf({ c, p }: Item): RowKey {
  if (c.status !== 'ready') return 'next'; // importing / failed files wait in "Up Next"
  if (p?.finished) return 'finished';
  return isStarted(p) ? 'continue' : 'next';
}

const sorters: Record<RowKey, (a: Item, b: Item) => number> = {
  continue: (a, b) => (b.p?.lastOpened ?? 0) - (a.p?.lastOpened ?? 0), // most recent first
  next: (a, b) => b.c.addedAt - a.c.addedAt,
  finished: (a, b) => (b.p?.lastOpened ?? 0) - (a.p?.lastOpened ?? 0),
};

export function mountLibrary(root: HTMLElement, openSettings: () => void) {
  root.innerHTML = `
    <header class="bar">
      <h1>Comics</h1>
      <div class="row">
        <button id="add" class="primary">Add comics</button>
        <button id="settings-btn" aria-label="Settings">⚙︎</button>
      </div>
    </header>
    <input id="picker" type="file" multiple accept=".cbz,.zip,.pdf,.cbr,.rar,.epub" hidden>
    <div id="rows"></div>
    <div id="empty" class="empty" hidden>
      <div class="logo">📚</div>
      <h2>No comics yet</h2>
      <p>Download DRM-free CBZ or PDF comics, then add them here.</p>
      <button id="add2" class="primary big">Add comics</button>
    </div>`;

  const picker = root.querySelector<HTMLInputElement>('#picker')!;
  const rowsEl = root.querySelector<HTMLElement>('#rows')!;
  const empty = root.querySelector<HTMLElement>('#empty')!;
  const openPicker = () => picker.click();
  root.querySelector('#add')!.addEventListener('click', openPicker);
  root.querySelector('#add2')!.addEventListener('click', openPicker);
  root.querySelector('#settings-btn')!.addEventListener('click', openSettings);

  picker.addEventListener('change', () => {
    const files = Array.from(picker.files ?? []);
    picker.value = '';
    if (files.length) importFiles(files).then((r) => toast(r.messages));
  });

  // ---- current data (kept so menus know what a tile is) ----
  let items = new Map<string, Item>();

  // ---- taps, "⋯" button and long-press ----
  let suppressClick = false;
  let pressTimer: number | undefined;
  let startX = 0, startY = 0;
  const cancelPress = () => { clearTimeout(pressTimer); pressTimer = undefined; };

  rowsEl.addEventListener('pointerdown', (ev) => {
    const poster = (ev.target as HTMLElement).closest<HTMLElement>('.poster');
    if (!poster || (ev.target as HTMLElement).closest('.more, .retry')) return;
    startX = ev.clientX; startY = ev.clientY;
    cancelPress();
    pressTimer = window.setTimeout(() => {
      suppressClick = true; // the finger lifting after a long-press must not "tap" the tile
      const id = poster.closest<HTMLElement>('.tile')!.dataset.id!;
      openMenu(id);
    }, 500);
  });
  rowsEl.addEventListener('pointermove', (ev) => {
    if (pressTimer && Math.hypot(ev.clientX - startX, ev.clientY - startY) > 10) cancelPress();
  });
  for (const t of ['pointerup', 'pointercancel', 'pointerleave', 'scroll'] as const) rowsEl.addEventListener(t, cancelPress, true);
  rowsEl.addEventListener('contextmenu', (e) => e.preventDefault());

  rowsEl.addEventListener('click', (ev) => {
    if (suppressClick) { suppressClick = false; return; }
    const el = ev.target as HTMLElement;
    const tile = el.closest<HTMLElement>('.tile');
    if (!tile) return;
    const id = tile.dataset.id!;
    if (el.closest('.retry')) retryComic(id);
    else if (el.closest('.more')) openMenu(id);
    else if (items.get(id)?.c.status === 'ready') {
      toast(['The reader arrives in the next milestone. For now, use ⋯ or press-and-hold on a cover to try the menu.']);
    }
  });

  // ---- action menu ----
  function openMenu(id: string) {
    const it = items.get(id);
    if (!it) return;
    const { c, p } = it;
    const actions: { label: string; run: () => void; danger?: boolean }[] = [];
    if (c.status === 'ready') {
      if (!p?.finished) actions.push({ label: 'Mark as finished', run: () => markFinished(c) });
      if (p?.finished || isStarted(p)) actions.push({ label: 'Mark as unread', run: () => markUnread(c) });
      if ((c.pageCount ?? 0) > 1) actions.push({ label: 'Set progress to halfway (test only)', run: () => setHalfway(c) });
    }
    if (c.status === 'error') actions.push({ label: 'Retry', run: () => retryComic(c.id) });
    actions.push({
      label: 'Remove…',
      danger: true,
      run: () => {
        if (confirm(`Remove “${c.title}” from this device?\nThis deletes the comic and its cover from app storage.`)) removeComic(c.id);
      },
    });

    const back = document.createElement('div');
    back.className = 'menu-back';
    back.innerHTML = `<div class="menu" role="dialog"><div class="menu-title">${esc(c.title)}</div>` +
      actions.map((a, i) => `<button data-i="${i}" class="${a.danger ? 'danger' : ''}">${esc(a.label)}</button>`).join('') +
      `<button data-i="x" class="cancel">Cancel</button></div>`;
    const close = () => back.remove();
    back.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('button');
      if (e.target === back || b?.dataset.i === 'x') return close();
      if (b) { close(); actions[Number(b.dataset.i)].run(); }
    });
    document.body.appendChild(back);
  }

  // ---- rendering ----
  const coverUrls = new Map<string, string>(); // id -> object URL, created once per cover
  let busy = false, again = false;

  async function render() {
    if (busy) { again = true; return; }
    busy = true;
    try {
      const [comics, progress] = await Promise.all([listComics(), listProgress()]);
      const pmap = new Map(progress.map((p) => [p.id, p]));
      items = new Map(comics.map((c) => [c.id, { c, p: pmap.get(c.id) }]));

      // Thumbnails: load only for ready comics, free the rest.
      for (const [id, url] of coverUrls) {
        if (items.get(id)?.c.status !== 'ready') { URL.revokeObjectURL(url); coverUrls.delete(id); }
      }
      for (const { c } of items.values()) {
        if (c.status === 'ready' && !coverUrls.has(c.id)) {
          const blob = await getCover(c.id);
          if (blob) coverUrls.set(c.id, URL.createObjectURL(blob));
        }
      }

      // Remember each row's horizontal scroll position across re-renders.
      const scroll = new Map<string, number>();
      rowsEl.querySelectorAll<HTMLElement>('.rail').forEach((r) => scroll.set(r.dataset.rail!, r.scrollLeft));

      const buckets: Record<RowKey, Item[]> = { continue: [], next: [], finished: [] };
      for (const it of items.values()) buckets[rowOf(it)].push(it);
      rowsEl.innerHTML = ROWS.filter((r) => buckets[r.key].length)
        .map((r) => `<section class="sec"><h2>${r.title}</h2><div class="rail" data-rail="${r.key}">` +
          buckets[r.key].sort(sorters[r.key]).map((it) => tileHtml(it, coverUrls.get(it.c.id))).join('') +
          `</div></section>`).join('');
      rowsEl.querySelectorAll<HTMLElement>('.rail').forEach((r) => (r.scrollLeft = scroll.get(r.dataset.rail!) ?? 0));
      empty.hidden = comics.length > 0;

      // Free thumbnails of removed comics.
      for (const [id, url] of coverUrls) if (!items.has(id)) { URL.revokeObjectURL(url); coverUrls.delete(id); }
    } finally {
      busy = false;
      if (again) { again = false; render(); }
    }
  }
  onChange(render);
  render();
}

function tileHtml({ c, p }: Item, cover?: string) {
  let poster: string;
  if (c.status === 'processing') poster = `<div class="spinner" role="status" aria-label="Preparing cover"></div>`;
  else if (c.status === 'error')
    poster = `<div class="err"><b>Couldn’t read this file</b><small>${esc(c.error ?? '')}</small><button class="retry">Retry</button></div>`;
  else poster = cover ? `<img src="${cover}" alt="" draggable="false">` : '';

  const f = fraction(c, p);
  const bar = f > 0 ? `<div class="pbar${p?.finished ? ' done' : ''}"><i style="width:${(f * 100).toFixed(1)}%"></i></div>` : '';

  let sub = c.subtitle ?? (c.pageCount ? `${c.pageCount} pages` : '');
  if (c.status === 'processing') sub = 'Preparing…';
  else if (isStarted(p) && c.pageCount) sub = `Page ${p!.page + 1} of ${c.pageCount}`;
  else if (p?.finished) sub = 'Finished';

  return `<div class="tile" data-id="${c.id}">
    <div class="poster" role="button" tabindex="0" aria-label="${esc(c.title)}">${poster}${bar}<button class="more" aria-label="Options for ${esc(c.title)}">⋯</button></div>
    <div class="t-title">${esc(c.title)}</div><div class="t-sub">${esc(sub)}</div></div>`;
}
