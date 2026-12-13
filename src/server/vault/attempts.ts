import "server-only";

export const freeAttempts = 2;
export const longestDelay = 30_000;

export class UnlockAttempts {
  private failures = 0;
  private blockedUntil = 0;

  constructor(private readonly now = Date.now) {}

  wait() {
    return Math.max(0, this.blockedUntil - this.now());
  }

  fail() {
    this.failures++;
    if (this.failures <= freeAttempts) return;
    this.blockedUntil = this.now() + Math.min(longestDelay, 1_000 * (2 ** (this.failures - freeAttempts - 1)));
  }

  reset() {
    this.failures = 0;
    this.blockedUntil = 0;
  }
}
