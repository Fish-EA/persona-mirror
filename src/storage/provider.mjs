/**
 * Provider-neutral object storage configuration.
 * Actual credentials must be configured as Worker secrets, never in D1 or Git.
 */
export function getStorageConfiguration(env = {}) {
  const provider = String(env.STORAGE_PROVIDER || "").trim().toLowerCase();
  if (!provider) return { configured: false, provider: null, reason: "storage_provider_not_selected" };

  if (provider !== "tigris" && provider !== "s3-compatible") {
    return { configured: false, provider, reason: "unsupported_storage_provider" };
  }

  const endpoint = String(env.STORAGE_ENDPOINT || (provider === "tigris" ? "https://t3.storage.dev" : "")).trim();
  const bucket = String(env.STORAGE_BUCKET || "").trim();
  const accessKeyId = String(env.STORAGE_ACCESS_KEY_ID || "").trim();
  const secretAccessKey = String(env.STORAGE_SECRET_ACCESS_KEY || "").trim();

  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    return { configured: false, provider, reason: "storage_credentials_or_bucket_missing" };
  }

  return {
    configured: true,
    provider,
    endpoint,
    bucket,
    region: String(env.STORAGE_REGION || (provider === "tigris" ? "auto" : "us-east-1")),
    accessKeyId,
    secretAccessKey,
  };
}

export function getStorageStatus(env = {}) {
  const config = getStorageConfiguration(env);
  return {
    configured: config.configured,
    provider: config.provider,
    reason: config.reason || null,
  };
}
