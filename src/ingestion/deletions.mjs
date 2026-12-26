export const FILE_DELETE_RECOVERY_BATCH_SIZE = 25;
export const FILE_DELETE_RETRY_BASE_MS = 30_000;
export const FILE_DELETE_RETRY_MAX_MS = 30 * 60_000;

export function computeFileDeleteRetryDelayMs(attempts) {
  const count = Math.max(1, Math.floor(Number(attempts) || 1));
  return Math.min(
    FILE_DELETE_RETRY_BASE_MS * (2 ** Math.min(count - 1, 20)),
    FILE_DELETE_RETRY_MAX_MS,
  );
}

export function getFileDeleteErrorCode(result) {
  if (result?.ok) return null;
  if (result?.reason === "storage_not_configured") return "storage_not_configured";
  if (Number(result?.status) === 404) return null;
  if (Number(result?.status) >= 500 || Number(result?.status) === 429) return "storage_delete_temporary_failure";
  if (Number.isFinite(Number(result?.status))) return "storage_delete_rejected";
  return "storage_delete_unavailable";
}
