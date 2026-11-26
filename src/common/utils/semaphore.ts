/** Thrown when too many heavy jobs are already waiting. The API answers 503 with Retry-After instead of piling up. */
export class BusyError extends Error {
  constructor(message = "The server is busy. Please try again in a moment.") {
    super(message);
    this.name = "BusyError";
  }
}

/**
 * Lets at most `max` jobs run at once; the rest wait in line (up to `maxWaiting`, then BusyError).
 * Used for the two heavy operations (searching and exporting a patient register), so a few large registers can never
 * use all of the server's CPU and memory at the same moment.
 */
export class Semaphore {
  private active = 0;
  private readonly waiting: (() => void)[] = [];
  constructor(
    private readonly max: number,
    private readonly maxWaiting = 20,
  ) {}

  async run<T>(job: () => Promise<T>): Promise<T> {
    if (this.active >= this.max) {
      if (this.waiting.length >= this.maxWaiting) throw new BusyError();
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    }
    this.active++;
    try {
      return await job();
    } finally {
      this.active--;
      this.waiting.shift()?.();
    }
  }
}

/** Gives the event loop a turn, so other requests are answered while a long job is working. */
export const yieldToEventLoop = () => new Promise<void>((resolve) => setImmediate(resolve));
