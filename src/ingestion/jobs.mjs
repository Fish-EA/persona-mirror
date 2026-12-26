export const IMPORT_LEASE_DURATION_MS = 10 * 60 * 1000;
export const IMPORT_RETRY_BASE_DELAY_MS = 30 * 1000;
export const IMPORT_RETRY_MAX_DELAY_MS = 30 * 60 * 1000;
export const IMPORT_RECOVERY_BATCH_SIZE = 25;

/**
 * Exponential backoff for a failed processing attempt.
 * Attempt 1 waits 30s, attempt 2 waits 60s, etc., capped at 30 minutes.
 */
export function computeImportRetryDelayMs(attempts) {
  const count = Number(attempts);
  if (!Number.isInteger(count) || count < 1) {
    throw new TypeError("attempts must be a positive integer");
  }
  return Math.min(
    IMPORT_RETRY_BASE_DELAY_MS * (2 ** Math.min(count - 1, 20)),
    IMPORT_RETRY_MAX_DELAY_MS,
  );
}

export function createImportLeaseExpiry(now = Date.now()) {
  const timestamp = now instanceof Date ? now.getTime() : Number(now);
  if (!Number.isFinite(timestamp)) throw new TypeError("now must be a valid timestamp");
  return new Date(timestamp + IMPORT_LEASE_DURATION_MS).toISOString();
}

export function isValidImportLeaseToken(value) {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
