export type Zone = 'left' | 'right' | 'center';
export interface GestureHandlers {
  /** A confirmed single tap (double-taps are handled internally as zoom). */
  tap(zone: Zone): void;
  /** Direction the finger moved. */
  swipe(dir: 'left' | 'right'): void;
}

const MAX_SCALE = 5;
const DOUBLE_TAP_ZOOM = 2.5;
const EDGE = 0.3; // outer 30% on each side = page-turn tap zones
const DOUBLE_TAP_MS = 300;

/**
 * Pinch-zoom, pan, double-tap, tap zones and swipes, built on Pointer Events.
 * The `zoom` element is transformed; the `stage` receives the touches.
 */
export class ZoomGestures {
  scale = 1;
  tx = 0;
  ty = 0;

  private pointers = new Map<number, { x: number; y: number }>();
  private mode: 'none' | 'single' | 'pinch' = 'none';
  private start = { x: 0, y: 0, t: 0, tx: 0, ty: 0, moved: false };
  private pinch = { dist: 1, scale: 1, mx: 0, my: 0, tx: 0, ty: 0 };
  private lastTap: { t: number; x: number; y: number } | null = null;
  private tapTimer: number | undefined;
  private animTimer: number | undefined;

  constructor(private stage: HTMLElement, private zoom: HTMLElement, private h: GestureHandlers) {
    zoom.style.transformOrigin = '0 0';
    stage.addEventListener('pointerdown', this.down);
    stage.addEventListener('pointermove', this.move);
    stage.addEventListener('pointerup', this.up);
    stage.addEventListener('pointercancel', this.up);
  }

  get zoomed() { return this.scale > 1.01; }

  destroy() {
    this.stage.removeEventListener('pointerdown', this.down);
    this.stage.removeEventListener('pointermove', this.move);
    this.stage.removeEventListener('pointerup', this.up);
    this.stage.removeEventListener('pointercancel', this.up);
    clearTimeout(this.tapTimer);
    clearTimeout(this.animTimer);
  }

  reset(animated = false) {
    this.scale = 1; this.tx = 0; this.ty = 0;
    this.apply(animated);
  }

  /** Re-apply limits, e.g. after the window was resized or rotated. */
  refit() { this.clamp(); this.apply(false); }

  // ---------------------------------------------------------------- helpers
  private rel(e: PointerEvent) {
    const r = this.stage.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private clamp() {
    const W = this.stage.clientWidth, H = this.stage.clientHeight;
    this.tx = Math.min(0, Math.max(W - W * this.scale, this.tx));
    this.ty = Math.min(0, Math.max(H - H * this.scale, this.ty));
  }

  private apply(animated: boolean) {
    clearTimeout(this.animTimer);
    this.zoom.style.transition = animated ? 'transform .2s ease-out' : 'none';
    this.zoom.style.transform = `translate3d(${this.tx}px, ${this.ty}px, 0) scale(${this.scale})`;
    if (animated) this.animTimer = window.setTimeout(() => (this.zoom.style.transition = 'none'), 230);
  }

  private zoomAt(x: number, y: number, scale: number) {
    // keep the point under the finger fixed while changing scale
    const px = (x - this.tx) / this.scale, py = (y - this.ty) / this.scale;
    this.scale = scale;
    this.tx = x - px * scale;
    this.ty = y - py * scale;
    this.clamp();
  }

  // ---------------------------------------------------------------- pointer events
  private down = (e: PointerEvent) => {
    try { this.stage.setPointerCapture(e.pointerId); } catch { /* not an active pointer */ }
    const p = this.rel(e);
    this.pointers.set(e.pointerId, p);
    if (this.pointers.size === 1) {
      this.mode = 'single';
      this.start = { x: p.x, y: p.y, t: performance.now(), tx: this.tx, ty: this.ty, moved: false };
    } else if (this.pointers.size === 2) {
      this.beginPinch();
    }
  };

  private beginPinch() {
    const [a, b] = [...this.pointers.values()];
    this.mode = 'pinch';
    this.start.moved = true; // never counts as a tap
    clearTimeout(this.tapTimer);
    this.pinch = {
      dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      scale: this.scale,
      mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2,
      tx: this.tx, ty: this.ty,
    };
  }

  private move = (e: PointerEvent) => {
    if (!this.pointers.has(e.pointerId)) return;
    const p = this.rel(e);
    this.pointers.set(e.pointerId, p);

    if (this.mode === 'pinch' && this.pointers.size >= 2) {
      const [a, b] = [...this.pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      const s = Math.min(MAX_SCALE, Math.max(1, (this.pinch.scale * dist) / this.pinch.dist));
      // content point under the original midpoint should follow the current midpoint
      const cx = (this.pinch.mx - this.pinch.tx) / this.pinch.scale;
      const cy = (this.pinch.my - this.pinch.ty) / this.pinch.scale;
      this.scale = s;
      this.tx = mx - cx * s;
      this.ty = my - cy * s;
      this.clamp();
      this.apply(false);
      return;
    }

    if (this.mode === 'single') {
      const dx = p.x - this.start.x, dy = p.y - this.start.y;
      if (!this.start.moved && Math.hypot(dx, dy) > 10) this.start.moved = true;
      if (this.start.moved && this.zoomed) {
        this.tx = this.start.tx + dx;
        this.ty = this.start.ty + dy;
        this.clamp();
        this.apply(false);
      }
    }
  };

  private up = (e: PointerEvent) => {
    if (!this.pointers.has(e.pointerId)) return;
    const p = this.rel(e);
    this.pointers.delete(e.pointerId);

    if (this.mode === 'pinch') {
      if (this.scale < 1.05) this.reset(true);
      if (this.pointers.size === 1) {
        // one finger left: carry on panning from here
        const [q] = [...this.pointers.values()];
        this.mode = 'single';
        this.start = { x: q.x, y: q.y, t: performance.now(), tx: this.tx, ty: this.ty, moved: true };
      } else if (this.pointers.size === 0) {
        this.mode = 'none';
      }
      return;
    }

    if (this.mode !== 'single') return;
    this.mode = 'none';
    const dx = p.x - this.start.x, dy = p.y - this.start.y;
    const dt = performance.now() - this.start.t;

    if (e.type === 'pointercancel') return;

    if (!this.start.moved && dt < 500) {
      this.handleTap(p.x, p.y);
      return;
    }

    const horizontal = Math.abs(dx) > Math.abs(dy) * 1.3;
    if (!this.zoomed) {
      const fast = Math.abs(dx) / Math.max(dt, 1) > 0.4 && Math.abs(dx) > 25;
      if (horizontal && (Math.abs(dx) > 50 || fast)) this.h.swipe(dx < 0 ? 'left' : 'right');
    } else if (horizontal && Math.abs(dx) > 70) {
      // zoomed in: a swipe that *started* at the edge of the page turns it
      const W = this.stage.clientWidth;
      const atRight = this.start.tx <= W - W * this.scale + 2;
      const atLeft = this.start.tx >= -2;
      if (dx < 0 && atRight) this.h.swipe('left');
      if (dx > 0 && atLeft) this.h.swipe('right');
    }
  };

  // ---------------------------------------------------------------- taps
  private handleTap(x: number, y: number) {
    const W = this.stage.clientWidth;
    const zone: Zone = x < W * EDGE ? 'left' : x > W * (1 - EDGE) ? 'right' : 'center';

    // Page-turn zones react instantly when not zoomed.
    if (!this.zoomed && zone !== 'center') {
      this.lastTap = null;
      this.h.tap(zone);
      return;
    }

    const now = performance.now();
    const prev = this.lastTap;
    if (prev && now - prev.t < DOUBLE_TAP_MS && Math.hypot(x - prev.x, y - prev.y) < 40) {
      clearTimeout(this.tapTimer);
      this.lastTap = null;
      if (this.zoomed) this.reset(true);
      else { this.zoomAt(x, y, DOUBLE_TAP_ZOOM); this.apply(true); }
      return;
    }
    this.lastTap = { t: now, x, y };
    clearTimeout(this.tapTimer);
    this.tapTimer = window.setTimeout(() => { this.lastTap = null; this.h.tap('center'); }, DOUBLE_TAP_MS - 20);
  }
}
