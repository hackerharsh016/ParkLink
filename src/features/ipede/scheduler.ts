import type { LocationFix } from '@/domain/types';

// Single-flight periodic geolocation scheduler with timeout, backoff & cancellation generation token.
// Targets ~5s between starts while active. NEVER overlaps concurrent location calls.

export interface SamplingSchedulerOptions {
  targetIntervalMs: number;
  timeoutMs: number;
  backoffMs?: number[];
  getFix: (timeoutMs: number) => Promise<LocationFix>;
  onFix: (fix: LocationFix) => void;
  onError: (err: Error, retryInMs: number | null) => void;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export class SamplingScheduler {
  private readonly opts: Required<SamplingSchedulerOptions>;
  private running = false;
  private inFlight = false;
  private generation = 0;
  private timerHandle: unknown = null;
  private consecutiveErrors = 0;

  constructor(options: SamplingSchedulerOptions) {
    this.opts = {
      backoffMs: [10_000, 20_000, 30_000],
      now: () => Date.now(),
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
      ...options,
    };
  }

  public isRunning(): boolean {
    return this.running;
  }

  public isInFlight(): boolean {
    return this.inFlight;
  }

  public start(): void {
    if (this.running) return;
    this.running = true;
    this.generation += 1;
    this.consecutiveErrors = 0;
    void this.tick(this.generation);
  }

  public stop(): void {
    this.running = false;
    this.generation += 1;
    if (this.timerHandle !== null) {
      this.opts.clearTimer(this.timerHandle);
      this.timerHandle = null;
    }
  }

  private scheduleNext(gen: number, delayMs: number): void {
    if (!this.running || gen !== this.generation) return;
    if (this.timerHandle !== null) {
      this.opts.clearTimer(this.timerHandle);
    }
    this.timerHandle = this.opts.setTimer(() => {
      this.timerHandle = null;
      void this.tick(gen);
    }, Math.max(0, delayMs));
  }

  private async tick(gen: number): Promise<void> {
    if (!this.running || gen !== this.generation) return;
    // Enforce single in-flight request strictly
    if (this.inFlight) return;

    const startedAt = this.opts.now();
    this.inFlight = true;

    try {
      const fix = await this.opts.getFix(this.opts.timeoutMs);
      this.inFlight = false;
      // Ignore late result if stopped or restarted
      if (!this.running || gen !== this.generation) return;

      this.consecutiveErrors = 0;
      this.opts.onFix(fix);

      const elapsed = this.opts.now() - startedAt;
      const nextDelay = Math.max(500, this.opts.targetIntervalMs - elapsed);
      this.scheduleNext(gen, nextDelay);
    } catch (rawErr) {
      this.inFlight = false;
      if (!this.running || gen !== this.generation) return;

      const err = rawErr instanceof Error ? rawErr : new Error('POSITION_ERROR');
      if (err.message === 'PERMISSION_DENIED') {
        this.stop();
        this.opts.onError(err, null);
        return;
      }

      const idx = Math.min(this.consecutiveErrors, this.opts.backoffMs.length - 1);
      const retryMs = this.opts.backoffMs[idx];
      this.consecutiveErrors += 1;
      this.opts.onError(err, retryMs);
      this.scheduleNext(gen, retryMs);
    }
  }
}
