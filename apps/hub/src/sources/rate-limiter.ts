export interface TokenBucketOptions {
  readonly capacity: number;
  readonly refillPerSec: number;
  readonly nowFn?: () => number;
}

/**
 * Per-source token-bucket rate limiter that honors upstream Retry-After cooldowns
 * and maintains a rolling 60-second request count for /api/metrics.
 */
export class TokenBucketLimiter {
  private tokens: number;
  private lastRefillMs: number;
  private cooldownUntilMs = 0;
  private readonly requestTimestamps: number[] = [];
  private readonly capacity: number;
  private readonly refillPerSec: number;
  private readonly nowFn: () => number;

  constructor(options: TokenBucketOptions) {
    this.capacity = Math.max(1, options.capacity);
    this.refillPerSec = options.refillPerSec;
    this.nowFn = options.nowFn ?? Date.now;
    this.tokens = this.capacity;
    this.lastRefillMs = this.nowFn();
  }

  private refill(now: number): void {
    const elapsedSec = Math.max(0, (now - this.lastRefillMs) / 1000);
    if (elapsedSec > 0) {
      this.tokens = Math.min(this.capacity, this.tokens + elapsedSec * this.refillPerSec);
      this.lastRefillMs = now;
    }
  }

  private pruneHistory(now: number): void {
    const cutoff = now - 60_000;
    while (this.requestTimestamps.length > 0 && (this.requestTimestamps[0] ?? 0) < cutoff) {
      this.requestTimestamps.shift();
    }
  }

  /** Apply an upstream Retry-After cooldown window (in ms). */
  applyCooldown(durationMs: number): void {
    const now = this.nowFn();
    this.cooldownUntilMs = Math.max(this.cooldownUntilMs, now + Math.max(0, durationMs));
    // Anchor refill to cooldown end with 1 token so a single probe is allowed without a burst
    this.tokens = 1;
    this.lastRefillMs = this.cooldownUntilMs;
  }

  /** Milliseconds until the next request token is allowed (0 if immediately available). */
  msUntilAvailable(): number {
    const now = this.nowFn();
    this.refill(now);
    const cooldownWait = Math.max(0, this.cooldownUntilMs - now);
    if (cooldownWait > 0) return cooldownWait;
    if (this.tokens >= 1) return 0;
    return Math.ceil(((1 - this.tokens) / this.refillPerSec) * 1000);
  }

  tryConsume(): boolean {
    const now = this.nowFn();
    this.refill(now);
    if (now < this.cooldownUntilMs || this.tokens < 1) {
      return false;
    }
    this.tokens -= 1;
    this.requestTimestamps.push(now);
    this.pruneHistory(now);
    return true;
  }

  async waitAndConsume(maxWaitMs = 15_000): Promise<boolean> {
    const start = this.nowFn();
    while (!this.tryConsume()) {
      const wait = this.msUntilAvailable();
      const elapsed = this.nowFn() - start;
      if (wait <= 0) continue;
      if (elapsed + wait > maxWaitMs) return false;
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
    return true;
  }

  requestsInLastMinute(): number {
    const now = this.nowFn();
    this.pruneHistory(now);
    return this.requestTimestamps.length;
  }
}
