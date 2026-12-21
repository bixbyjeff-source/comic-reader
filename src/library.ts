import { getCover, listComics, onChange, removeComic, type ComicMeta } from './db';
import { importFiles, retryComic } from './import/importer';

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

// Milestone B: a simple grid so imports can be tested. Milestone C replaces this
// with the streaming-style rows.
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
    <div id="grid" class="grid"></div>
    <div id="empty" class="empty" hidden>
      <div class="logo">📚</div>
      <h2>No comics yet</h2>
      <p>Download DRM-free CBZ or PDF comics, then add them here.</p>
      <button id="add2" class="primary big">Add comics</button>
    </div>`;

  const picker = root.querySelector<HTMLInputElement>('#picker')!;
  const grid = root.querySelector<HTMLElement>('#grid')!;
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

  grid.addEventListener('click', async (ev) => {
    const el = ev.target as HTMLElement;
    const tile = el.closest<HTMLElement>('.tile');
    if (!tile) return;
    const id = tile.dataset.id!;
    const title = tile.dataset.title ?? 'this comic';
    if (el.closest('.retry')) retryComic(id);
    else if (el.closest('.more')) {
      if (confirm(`Remove “${title}” from this device?\nThis deletes it and its cover from app storage.`)) removeComic(id);
    }
    // Opening the reader arrives in Milestone D.
  });

  let urls: string[] = [];
  let busy = false, again = false;
  async function render() {
    if (busy) { again = true; return; }
    busy = true;
    try {
      const comics = await listComics();
      const covers = new Map<string, string>();
      for (const c of comics) {
        if (c.status !== 'ready') continue;
        const blob = await getCover(c.id);
        if (blob) covers.set(c.id, URL.createObjectURL(blob));
      }
      grid.innerHTML = comics.map((c) => tileHtml(c, covers.get(c.id))).join('');
      empty.hidden = comics.length > 0;
      urls.forEach((u) => URL.revokeObjectURL(u)); // free the previous thumbnails
      urls = [...covers.values()];
    } finally {
      busy = false;
      if (again) { again = false; render(); }
    }
  }
  onChange(render);
  render();
}

function tileHtml(c: ComicMeta, cover?: string) {
  let poster: string;
  if (c.status === 'processing') poster = `<div class="spinner" role="status" aria-label="Preparing cover"></div>`;
  else if (c.status === 'error')
    poster = `<div class="err"><b>Couldn’t read this file</b><small>${esc(c.error ?? '')}</small><button class="retry">Retry</button></div>`;
  else poster = cover ? `<img src="${cover}" alt="" draggable="false">` : '';
  const sub = c.status === 'processing' ? 'Preparing…' : c.subtitle ?? (c.pageCount ? `${c.pageCount} pages` : '');
  return `<div class="tile" data-id="${c.id}" data-title="${esc(c.title)}">
    <div class="poster">${poster}<button class="more" aria-label="Options">⋯</button></div>
    <div class="t-title">${esc(c.title)}</div><div class="t-sub">${esc(sub)}</div></div>`;
}
