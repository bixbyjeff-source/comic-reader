import { getComic, getFile, getProgress, notify, removeComic, saveProgress, type ComicMeta, type Progress } from '../db';
import { logEvent } from '../errorlog';
import { ZoomGestures } from './gestures';
import { openCbz, openPdfSource, type Box, type PageImage, type PageSource } from './pageSource';

const TWO_PAGE_KEY = 'comic-reader-two-page';
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Opens the full-screen reader. Rejects (with a readable message) if the comic can't be opened. */
export async function openReader(id: string): Promise<void> {
  const meta = await getComic(id);
  const file = await getFile(id);
  if (!meta || !file || meta.status !== 'ready') throw new Error('This comic isn’t ready to open.');
  const source = meta.format === 'pdf' ? await openPdfSource(file) : await openCbz(file);
  const progress = await getProgress(id);
  new Reader(meta, source, progress).start();
}

/** Pages grouped into what is on screen at once. */
function buildSpreads(count: number, twoPage: boolean): number[][] {
  const out: number[][] = [];
  if (!twoPage) { for (let i = 0; i < count; i++) out.push([i]); return out; }
  out.push([0]); // the cover is always alone
  for (let i = 1; i < count; i += 2) out.push(i + 1 < count ? [i, i + 1] : [i]);
  return out;
}

class Reader {
  private root!: HTMLElement;
  private stage!: HTMLElement;
  private zoomEl!: HTMLElement;
  private gestures!: ZoomGestures;
  private resizeObs?: ResizeObserver;

  private count: number;
  private rtl: boolean;
  private finished: boolean;
  private page: number; // first page currently shown (0-based)
  private twoPref = localStorage.getItem(TWO_PAGE_KEY) !== '0';

  private spreads: number[][] = [];
  private cur = 0; // index into spreads
  private token = 0; // cancels stale page loads when you flip quickly
  private stageW = 0;
  private stageH = 0;

  private cache = new Map<number, Promise<PageImage>>();
  private cacheKey = '';
  private prefetchChain: Promise<unknown> = Promise.resolve();

  private dirty = false;
  private freed = false; // page memory released while the app is in the background
  private autoHide: number | undefined;
  private saveTimer: number | undefined;
  private resizeTimer: number | undefined;
  private closed = false;

  constructor(private meta: ComicMeta, private source: PageSource, progress?: Progress) {
    this.count = source.count;
    this.rtl = progress?.rtl ?? false;
    this.finished = progress?.finished ?? false;
    // Resume where you left off. A finished comic starts again from the beginning.
    this.page = progress && !progress.finished ? Math.min(Math.max(0, progress.page), this.count - 1) : 0;
  }

  // ------------------------------------------------------------------ setup
  start() {
    this.root = document.createElement('div');
    this.root.className = 'reader';
    this.root.tabIndex = -1;
    this.root.innerHTML = `
      <div class="rd-stage"><div class="rd-zoom"></div><div class="rd-spin" hidden></div></div>
      <div class="rd-top">
        <button class="rd-back" data-act="back">‹ Library</button>
        <div class="rd-title">${esc(this.meta.title)}</div>
        <div class="rd-actions">
          <button data-act="two" title="Two-page view (landscape)">Two pages</button>
          <button data-act="rtl" title="Right-to-left (manga)">Right to left</button>
          <button data-act="done">Finished / Remove</button>
        </div>
      </div>
      <div class="rd-bottom">
        <span class="rd-label"></span>
        <input class="rd-slider" type="range" min="0" step="1" aria-label="Page">
      </div>`;
    document.body.appendChild(this.root);
    this.stage = this.root.querySelector('.rd-stage')!;
    this.zoomEl = this.root.querySelector('.rd-zoom')!;

    this.gestures = new ZoomGestures(this.stage, this.zoomEl, {
      tap: (zone) => {
        if (zone === 'center') { clearTimeout(this.autoHide); this.root.classList.toggle('show-ui'); }
        else this.step(zone === 'right' ? 1 : -1);
      },
      swipe: (dir) => this.step(dir === 'left' ? 1 : -1),
    });

    this.root.addEventListener('click', this.onUiClick);
    const slider = this.root.querySelector<HTMLInputElement>('.rd-slider')!;
    slider.max = String(this.count - 1);
    slider.addEventListener('input', () => this.setLabel(this.sliderPage(slider)));
    slider.addEventListener('change', () => this.jumpToPage(this.sliderPage(slider)));
    document.addEventListener('keydown', this.onKey);
    document.addEventListener('visibilitychange', this.onHidden);
    window.addEventListener('pagehide', this.onHidden);

    this.stageW = this.stage.clientWidth;
    this.stageH = this.stage.clientHeight;
    this.resizeObs = new ResizeObserver(() => {
      clearTimeout(this.resizeTimer);
      this.resizeTimer = window.setTimeout(() => this.onResize(), 150);
    });
    this.resizeObs.observe(this.stage);

    this.rebuild(this.page);

    // Show the controls for a moment so you know they're there; tap the middle any time to toggle them.
    this.root.classList.add('show-ui');
    this.autoHide = window.setTimeout(() => this.root.classList.remove('show-ui'), 2200);
  }

  // ------------------------------------------------------------------ layout
  private get twoPage() { return this.twoPref && this.stageW > this.stageH && this.count > 1; }

  private box(): Box {
    return { w: this.twoPage ? this.stageW / 2 : this.stageW, h: this.stageH };
  }

  private rebuild(page: number) {
    this.spreads = buildSpreads(this.count, this.twoPage);
    this.cur = Math.max(0, this.spreads.findIndex((s) => s.includes(page)));
    const key = `${Math.round(this.box().w)}x${Math.round(this.box().h)}`;
    if (key !== this.cacheKey) { this.dropCache(); this.cacheKey = key; }
    this.updateButtons();
    this.show(this.cur, 0);
  }

  private onResize() {
    if (this.closed) return;
    const w = this.stage.clientWidth, h = this.stage.clientHeight;
    if (Math.abs(w - this.stageW) < 2 && Math.abs(h - this.stageH) < 2) return;
    this.stageW = w; this.stageH = h;
    this.gestures.reset(false);
    this.rebuild(this.spreads[this.cur]?.[0] ?? this.page);
  }

  // ------------------------------------------------------------------ pages
  private getPage(i: number): Promise<PageImage> {
    let p = this.cache.get(i);
    if (!p) {
      p = this.source.render(i, this.box());
      this.cache.set(i, p);
      p.catch(() => { if (this.cache.get(i) === p) this.cache.delete(i); }); // allow a retry later
    }
    return p;
  }

  private prefetch(i: number) {
    if (i < 0 || i >= this.count || this.cache.has(i)) return;
    // one background render at a time, and only if the page is still wanted when its turn comes
    this.prefetchChain = this.prefetchChain.then(() => {
      if (this.closed || this.freed || !this.wanted(i)) return;
      return this.getPage(i).catch(() => {});
    });
  }

  private keepRange(): [number, number] {
    const from = this.spreads[Math.max(0, this.cur - 1)][0];
    const to = this.spreads[Math.min(this.spreads.length - 1, this.cur + 2)].at(-1)!;
    return [from, to];
  }
  private wanted(i: number) { const [a, b] = this.keepRange(); return i >= a && i <= b; }

  /** Free every page outside "previous, current, next two" — the memory window. */
  private evict() {
    const [a, b] = this.keepRange();
    for (const [i, p] of this.cache) {
      if (i < a || i > b) { this.cache.delete(i); p.then((img) => img.dispose(), () => {}); }
    }
  }

  private dropCache() {
    for (const p of this.cache.values()) p.then((img) => img.dispose(), () => {});
    this.cache.clear();
  }

  private async show(idx: number, dir: -1 | 0 | 1) {
    const token = ++this.token;
    this.cur = idx;
    const pages = this.spreads[idx];
    this.updateUi();

    const spin = this.root.querySelector<HTMLElement>('.rd-spin')!;
    const spinTimer = window.setTimeout(() => (spin.hidden = false), 200);
    const box = this.box();
    const imgs = await Promise.all(
      pages.map((p) => this.getPage(p).catch((e) => { logEvent(`reader:page ${p + 1}`, e); return null; })),
    );
    clearTimeout(spinTimer);
    spin.hidden = true;
    if (token !== this.token || this.closed) return; // you already moved on

    const slide = this.buildSlide(pages, imgs, box);
    this.gestures.reset(false);
    this.swap(slide, dir);
    this.savePosition();

    // read ahead (two spreads) and one behind
    const ahead = [this.spreads[idx + 1], this.spreads[idx + 2], this.spreads[idx - 1]];
    for (const s of ahead) s?.forEach((p) => this.prefetch(p));
  }

  private buildSlide(pages: number[], imgs: (PageImage | null)[], box: Box): HTMLElement {
    const slide = document.createElement('div');
    slide.className = 'rd-slide' + (pages.length === 2 ? ' two' : '');
    const order = pages.map((p, i) => ({ p, img: imgs[i] }));
    if (this.rtl) order.reverse(); // right-to-left: first page on the right
    for (const { p, img } of order) {
      const slot = document.createElement('div');
      slot.className = 'rd-slot';
      if (img) {
        const w = Math.min(box.w, box.h * img.aspect);
        img.el.style.width = `${w}px`;
        img.el.style.height = `${w / img.aspect}px`;
        slot.appendChild(img.el);
      } else {
        slot.textContent = `Couldn’t load page ${p + 1}`;
      }
      slide.appendChild(slot);
    }
    return slide;
  }

  private swap(slide: HTMLElement, dir: -1 | 0 | 1) {
    const olds = [...this.zoomEl.children] as HTMLElement[];
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!dir || reduce || !olds.length) {
      olds.forEach((o) => o.remove());
      this.zoomEl.appendChild(slide);
      this.evict();
      return;
    }
    // Slide the new spread in. Forward enters from the right (from the left when reading right-to-left).
    const sign = dir * (this.rtl ? -1 : 1);
    const last = olds.pop()!;
    olds.forEach((o) => o.remove()); // leftovers from very fast flipping
    slide.style.transform = `translateX(${sign * 100}%)`;
    this.zoomEl.appendChild(slide);
    void slide.offsetWidth; // let the browser register the start position
    const t = 'transform 220ms ease-out';
    slide.style.transition = last.style.transition = t;
    slide.style.transform = 'translateX(0)';
    last.style.transform = `translateX(${-sign * 100}%)`;
    window.setTimeout(() => { last.remove(); slide.style.transition = ''; this.evict(); }, 250);
  }

  // ------------------------------------------------------------------ navigation
  /**
   * `screen`: +1 = toward the right side (right-edge tap, swipe left, → key), -1 = toward the left.
   * In a left-to-right comic that means forward/back; in a right-to-left comic it is reversed.
   */
  private step(screen: 1 | -1) {
    const dir = (this.rtl ? -screen : screen) as 1 | -1; // +1 = forward in the story
    const next = this.cur + dir;
    if (next < 0 || next >= this.spreads.length) return;
    this.show(next, dir);
  }

  private jumpToPage(page: number) {
    const idx = this.spreads.findIndex((s) => s.includes(page));
    if (idx >= 0 && idx !== this.cur) this.show(idx, 0);
  }

  // ------------------------------------------------------------------ UI
  private sliderPage(slider: HTMLInputElement) {
    const v = Number(slider.value);
    return this.rtl ? this.count - 1 - v : v;
  }

  private setLabel(page: number) {
    this.root.querySelector('.rd-label')!.textContent = `${page + 1} / ${this.count}`;
  }

  private updateUi() {
    const pages = this.spreads[this.cur];
    const first = pages[0], last = pages[pages.length - 1];
    this.root.querySelector('.rd-label')!.textContent =
      first === last ? `${first + 1} / ${this.count}` : `${first + 1}–${last + 1} / ${this.count}`;
    const slider = this.root.querySelector<HTMLInputElement>('.rd-slider')!;
    slider.value = String(this.rtl ? this.count - 1 - first : first);
    this.root.classList.toggle('is-rtl', this.rtl);
  }

  private updateButtons() {
    const two = this.root.querySelector<HTMLElement>('[data-act="two"]')!;
    two.classList.toggle('on', this.twoPage);
    two.classList.toggle('off', this.stageW <= this.stageH);
    two.setAttribute('aria-pressed', String(this.twoPref));
    two.title = this.stageW > this.stageH ? 'Two-page view' : 'Two-page view (turn the iPad sideways)';
    this.root.querySelector('[data-act="rtl"]')!.classList.toggle('on', this.rtl);
  }

  private onUiClick = (e: Event) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
    if (!btn) return;
    switch (btn.dataset.act) {
      case 'back': this.close(); break;
      case 'two':
        this.twoPref = !this.twoPref;
        localStorage.setItem(TWO_PAGE_KEY, this.twoPref ? '1' : '0');
        this.rebuild(this.spreads[this.cur][0]);
        break;
      case 'rtl':
        this.rtl = !this.rtl;
        this.dirty = true;
        this.updateButtons();
        this.show(this.cur, 0);
        break;
      case 'done':
        if (confirm(`Finished with “${this.meta.title}”?\n\nThis deletes the comic and its cover from this device. You can’t undo this.`)) {
          this.close(true);
        }
        break;
    }
  };

  private onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') this.close();
    else if (e.key === 'ArrowRight') this.step(1);
    else if (e.key === 'ArrowLeft') this.step(-1);
  };

  // ------------------------------------------------------------------ progress
  private savePosition() {
    const pages = this.spreads[this.cur];
    this.page = pages[0];
    if (pages.includes(this.count - 1)) this.finished = true; // reached the end
    this.dirty = true;
    clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => this.flush(), 300);
  }

  private async flush(refreshUi = false): Promise<void> {
    clearTimeout(this.saveTimer);
    if (!this.dirty) return;
    this.dirty = false;
    try {
      await saveProgress(
        { id: this.meta.id, page: this.page, finished: this.finished, rtl: this.rtl, lastOpened: Date.now() },
        refreshUi,
      );
    } catch (e) { logEvent('reader:save-progress', e); }
  }

  // Save right away when the app is backgrounded or closed (iOS can end it at any moment).
  // Also hand the page bitmaps back while hidden: a small app is far less likely to be killed by iOS,
  // and on return the current page is simply drawn again.
  private onHidden = () => {
    void this.flush();
    if (document.hidden) {
      if (!this.freed) { this.freed = true; this.token++; this.dropCache(); }
    } else if (this.freed) {
      this.freed = false;
      this.show(this.cur, 0);
    }
  };

  // ------------------------------------------------------------------ close
  private async close(deleteComic = false) {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.resizeTimer);
    clearTimeout(this.autoHide);
    this.resizeObs?.disconnect();
    document.removeEventListener('keydown', this.onKey);
    document.removeEventListener('visibilitychange', this.onHidden);
    window.removeEventListener('pagehide', this.onHidden);
    this.gestures.destroy();
    this.token++;
    this.dropCache();
    this.root.remove();
    try { await this.source.destroy(); } catch (e) { logEvent('reader:destroy', e); }
    if (deleteComic) {
      await removeComic(this.meta.id).catch((e) => logEvent('reader:remove', e));
    } else {
      this.dirty = true; // always record "last opened" so Continue Reading is ordered correctly
      await this.flush(true); // saving also refreshes the library behind the reader
    }
    notify();
  }
}
