/** A transport-level provider failure (HTTP status, network, malformed envelope). The chain moves to the next provider. */
export class ProviderError extends Error {
  /** HTTP status when the failure was an HTTP response; safe to log (the message is not). */
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = 'ProviderError';
    this.status = status;
  }
}

/**
 * Thrown by a provider or a wrapper (budget, slot, per-user limit) to say "not this time, no call was made".
 * The chain moves on without a retry and without touching the provider's reachable status.
 */
export class ProviderSkippedError extends Error {
  constructor(message = 'skipped') {
    super(message);
    this.name = 'ProviderSkippedError';
  }
}
