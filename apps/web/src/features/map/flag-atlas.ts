import { getFlagDataUri } from '@/lib/airline-country';

export interface FlagAtlasEntry {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly mask: boolean;
}

export interface FlagAtlasSnapshot {
  readonly dataUrl: string;
  readonly mapping: Record<string, FlagAtlasEntry>;
  readonly version: number;
}

const FLAG_W = 24;
const FLAG_H = 16;
const COLS = 8;
const ROWS = 10;

/**
 * Lazy, zero-allocation-per-frame WebGL canvas atlas for mini 3:2 country flags
 * rendered beside zoomed-in / selected aircraft callsign labels on deck.gl.
 */
export class FlagCanvasAtlas {
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private dataUrl = '';
  private readonly mapping: Record<string, FlagAtlasEntry> = {};
  private readonly pending = new Set<string>();
  private nextSlot = 0;
  private version = 0;
  private flushScheduled = false;

  private scheduleFlush(): void {
    if (this.flushScheduled) return;
    this.flushScheduled = true;
    const flush = () => {
      this.flushScheduled = false;
      if (!this.canvas) return;
      this.dataUrl = this.canvas.toDataURL('image/png');
      this.version += 1;
    };
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(flush);
    } else {
      setTimeout(flush, 16);
    }
  }

  private ensureCanvas(): void {
    if (this.canvas || typeof document === 'undefined') return;
    const canvas = document.createElement('canvas');
    canvas.width = COLS * FLAG_W;
    canvas.height = ROWS * FLAG_H;
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
  }

  /** Request a country code to be present in the atlas; returns true if already drawn. */
  hasOrQueue(code: string): boolean {
    const upper = code.toUpperCase();
    if (this.mapping[upper]) return true;
    if (this.pending.has(upper) || this.nextSlot >= COLS * ROWS) return false;
    if (typeof Image === 'undefined') return false;

    const uri = getFlagDataUri(upper);
    if (!uri) return false;

    this.ensureCanvas();
    if (!this.ctx) return false;

    this.pending.add(upper);
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      this.pending.delete(upper);
      if (!this.ctx || this.mapping[upper] || this.nextSlot >= COLS * ROWS) return;
      const slot = this.nextSlot++;
      const col = slot % COLS;
      const row = Math.floor(slot / COLS);
      const x = col * FLAG_W;
      const y = row * FLAG_H;
      this.ctx.clearRect(x, y, FLAG_W, FLAG_H);
      this.ctx.drawImage(img, x + 1, y + 1, FLAG_W - 2, FLAG_H - 2);
      this.ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
      this.ctx.lineWidth = 1;
      this.ctx.strokeRect(x + 0.5, y + 0.5, FLAG_W - 1, FLAG_H - 1);
      this.mapping[upper] = {
        x,
        y,
        width: FLAG_W,
        height: FLAG_H,
        mask: false,
      };
      this.scheduleFlush();
    };
    img.onerror = () => {
      this.pending.delete(upper);
    };
    img.src = uri;
    return false;
  }

  getSnapshot(): FlagAtlasSnapshot | null {
    if (!this.dataUrl || this.version === 0) return null;
    return {
      dataUrl: this.dataUrl,
      mapping: this.mapping,
      version: this.version,
    };
  }
}
