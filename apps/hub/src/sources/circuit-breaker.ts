export type CircuitState = 'closed' | 'open' | 'half-open';

export interface CircuitBreakerOptions {
  readonly failureThreshold?: number;
  readonly baseBackoffMs?: number;
  readonly maxBackoffMs?: number;
  readonly nowFn?: () => number;
  readonly randomFn?: () => number;
}

/**
 * Per-source circuit breaker with exponential backoff and full jitter.
 * Transitions: closed -> open (after failureThreshold) -> half-open (after cooldown) -> closed/open.
 */
export class CircuitBreaker {
  private state: CircuitState = 'closed';
  private consecutiveFailures = 0;
  private openUntilMs = 0;
  private openTripCount = 0;

  private readonly failureThreshold: number;
  private readonly baseBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly nowFn: () => number;
  private readonly randomFn: () => number;

  constructor(options: CircuitBreakerOptions = {}) {
    this.failureThreshold = options.failureThreshold ?? 3;
    this.baseBackoffMs = options.baseBackoffMs ?? 10_000;
    this.maxBackoffMs = options.maxBackoffMs ?? 300_000;
    this.nowFn = options.nowFn ?? Date.now;
    this.randomFn = options.randomFn ?? Math.random;
  }

  getState(): CircuitState {
    if (this.state === 'open' && this.nowFn() >= this.openUntilMs) {
      this.state = 'half-open';
    }
    return this.state;
  }

  canAttempt(): boolean {
    const current = this.getState();
    return current === 'closed' || current === 'half-open';
  }

  recordSuccess(): void {
    this.consecutiveFailures = 0;
    this.openTripCount = 0;
    this.openUntilMs = 0;
    this.state = 'closed';
  }

  recordFailure(explicitCooldownMs?: number): void {
    this.consecutiveFailures += 1;

    if (this.state === 'half-open' || this.consecutiveFailures >= this.failureThreshold) {
      this.openTripCount += 1;
      const expMs = Math.min(
        this.maxBackoffMs,
        this.baseBackoffMs * 2 ** (this.openTripCount - 1),
      );
      // Full jitter between 50% and 100% of exponential delay to avoid thundering herds
      const jitterFactor = 0.5 + this.randomFn() * 0.5;
      const backoffMs = Math.max(explicitCooldownMs ?? 0, Math.round(expMs * jitterFactor));
      this.openUntilMs = this.nowFn() + backoffMs;
      this.state = 'open';
    }
  }

  msUntilRetry(): number {
    if (this.getState() !== 'open') return 0;
    return Math.max(0, this.openUntilMs - this.nowFn());
  }
}
