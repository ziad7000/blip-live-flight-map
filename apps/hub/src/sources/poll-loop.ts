export interface PollLoopOptions {
  readonly activeIntervalMs: number;
  readonly idleIntervalMs: number;
  readonly hasActiveClients: () => boolean;
  readonly onPoll: () => Promise<void>;
  readonly onError?: (err: unknown) => void;
}

/**
 * Adaptive single-flight poll loop:
 * - Polls at activeIntervalMs whenever >= 1 WebSocket client is connected.
 * - Drops to idleIntervalMs when 0 clients are connected to stay polite to upstream APIs.
 * - Immediately wakes from idle sleep when the first client connects.
 */
export class PollLoop {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  private inFlight = false;
  private lastPollFinishedMs = 0;

  private readonly activeIntervalMs: number;
  private readonly idleIntervalMs: number;
  private readonly hasActiveClients: () => boolean;
  private readonly onPoll: () => Promise<void>;
  private readonly onError?: (err: unknown) => void;

  constructor(options: PollLoopOptions) {
    this.activeIntervalMs = options.activeIntervalMs;
    this.idleIntervalMs = options.idleIntervalMs;
    this.hasActiveClients = options.hasActiveClients;
    this.onPoll = options.onPoll;
    this.onError = options.onError;
  }

  getMode(): 'active' | 'idle' {
    return this.hasActiveClients() ? 'active' : 'idle';
  }

  getCurrentIntervalMs(): number {
    return this.hasActiveClients() ? this.activeIntervalMs : this.idleIntervalMs;
  }

  start(runImmediately = true): void {
    if (this.running) return;
    this.running = true;
    if (runImmediately) {
      void this.executeCycle();
    } else {
      this.scheduleNext();
    }
  }

  stop(): void {
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  /** Called when client count transitions 0 -> 1 so viewers never wait for an idle 60s timer. */
  notifyClientConnected(): void {
    if (!this.running || this.inFlight) return;
    const elapsed = Date.now() - this.lastPollFinishedMs;
    if (elapsed >= this.activeIntervalMs) {
      if (this.timer) {
        clearTimeout(this.timer);
        this.timer = null;
      }
      void this.executeCycle();
    }
  }

  private scheduleNext(): void {
    if (!this.running) return;
    if (this.timer) clearTimeout(this.timer);
    const delay = this.getCurrentIntervalMs();
    this.timer = setTimeout(() => {
      void this.executeCycle();
    }, delay);
    // Avoid blocking Node shutdown if stop() wasn't called yet
    this.timer.unref();
  }

  async executeCycle(): Promise<void> {
    if (this.inFlight) return;
    this.inFlight = true;
    try {
      await this.onPoll();
    } catch (err) {
      this.onError?.(err);
    } finally {
      this.inFlight = false;
      this.lastPollFinishedMs = Date.now();
      this.scheduleNext();
    }
  }
}
