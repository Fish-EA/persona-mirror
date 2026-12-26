import { createPresignedObjectUrl } from "../storage/s3-presign.mjs";
import { computeImportRetryDelayMs } from "./jobs.mjs";
import {
  extractTextEvidence,
  IMPORT_EXTRACTOR_VERSION,
  MAX_EVIDENCE_EXCERPT_CHARS,
} from "./extract.mjs";

export const MAX_IMPORT_FILE_PROCESS_BYTES = 2 * 1024 * 1024;
export const MAX_IMPORT_JOB_PROCESS_BYTES = 8 * 1024 * 1024;
export const MAX_IMPORT_EVIDENCE_ITEMS = 150;

export class ImportProcessingError extends Error {
  constructor(code, { retryable = false } = {}) {
    super(code);
    this.name = "ImportProcessingError";
    this.code = code;
    this.retryable = retryable;
  }
}

async function sha256Hex(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function deterministicUuid(seed) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(seed));
  const bytes = new Uint8Array(digest).slice(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

async function readVerifiedObject({ env, file, fetchImpl = fetch, now = new Date() }) {
  const sizeBytes = Number(file.sizeBytes);
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 1) throw new ImportProcessingError("invalid_manifest_size");
  if (sizeBytes > MAX_IMPORT_FILE_PROCESS_BYTES) throw new ImportProcessingError("file_exceeds_text_processor_limit");

  let signed;
  try {
    signed = await createPresignedObjectUrl({
      env, method: "GET", objectKey: file.objectKey, expiresInSeconds: 300, now,
    });
  } catch {
    throw new ImportProcessingError("storage_not_configured");
  }

  let response;
  try {
    response = await fetchImpl(signed.url, { method: "GET", redirect: "manual" });
  } catch {
    throw new ImportProcessingError("storage_download_unavailable", { retryable: true });
  }
  if (!response.ok) {
    const retryable = response.status >= 500 || response.status === 429;
    throw new ImportProcessingError(
      retryable ? "storage_download_temporary_failure" : "storage_object_unavailable",
      { retryable },
    );
  }
  const contentLength = response.headers.get("content-length");
  if (contentLength !== null && Number(contentLength) !== sizeBytes) {
    throw new ImportProcessingError("storage_object_size_mismatch");
  }
  const storedContentType = response.headers.get("content-type");
  if (storedContentType &&
      storedContentType.toLowerCase().split(";")[0].trim() !==
        String(file.contentType || "").toLowerCase().split(";")[0].trim()) {
    throw new ImportProcessingError("storage_object_content_type_mismatch");
  }
  if (!response.body) throw new ImportProcessingError("storage_object_body_missing", { retryable: true });

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > sizeBytes || total > MAX_IMPORT_FILE_PROCESS_BYTES) {
        await reader.cancel();
        throw new ImportProcessingError("storage_object_exceeds_manifest_size");
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof ImportProcessingError) throw error;
    throw new ImportProcessingError("storage_download_interrupted", { retryable: true });
  }
  if (total !== sizeBytes) throw new ImportProcessingError("storage_object_size_mismatch");

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  if (await sha256Hex(bytes) !== file.sha256) {
    throw new ImportProcessingError("storage_object_sha256_mismatch");
  }
  return bytes;
}

function formatFor(file) {
  const type = String(file.contentType || "").toLowerCase().split(";")[0].trim();
  if (type === "text/plain") return "text";
  if (type === "text/markdown") return "markdown";
  if (type === "application/json") return "json";
  return null;
}

async function makeEvidenceRows(job, file, drafts, now) {
  const rows = [];
  for (let index = 0; index < drafts.length; index += 1) {
    const draft = drafts[index];
    const seed = file.id + ":" + file.sha256 + ":" + index;
    const id = await deterministicUuid("persona-mirror:evidence:v1:" + seed);
    const revisionId = await deterministicUuid("persona-mirror:evidence-revision:v1:" + seed);
    const provenance = {
      ...draft.provenance,
      sourceKind: file.sourceKind,
      origin: file.origin || "manual_upload",
      extractor: IMPORT_EXTRACTOR_VERSION,
    };
    const row = {
      id,
      revisionId,
      personId: job.personId,
      sourceType: draft.sourceType,
      speaker: draft.speaker,
      excerpt: draft.excerpt.slice(0, MAX_EVIDENCE_EXCERPT_CHARS),
      contextText: draft.contextText,
      occurredAt: draft.occurredAt,
      provenanceJson: JSON.stringify(provenance),
      createdAt: now,
      updatedAt: now,
    };
    row.revisionSnapshotJson = JSON.stringify({
      personId: row.personId,
      sourceType: row.sourceType,
      speaker: row.speaker,
      excerpt: row.excerpt,
      contextText: row.contextText,
      occurredAt: row.occurredAt,
      verificationState: "unreviewed",
      provenance,
      createdAt: now,
      updatedAt: now,
      revisionNumber: 1,
    });
    rows.push(row);
  }
  return rows;
}

export async function extractImportJob(env, claimed, {
  fetchImpl = fetch,
  now = new Date().toISOString(),
} = {}) {
  if (!claimed?.job?.id || !claimed.job.personId || !Array.isArray(claimed.files) || !claimed.files.length) {
    throw new ImportProcessingError("invalid_claimed_import_job");
  }
  let totalBytes = 0;
  let totalEvidence = 0;
  const evidence = [];
  const files = [];

  for (const file of claimed.files) {
    if (!["chat_text", "questionnaire"].includes(file.sourceKind)) {
      throw new ImportProcessingError("source_kind_not_supported_yet");
    }
    const format = formatFor(file);
    if (!format || (file.sourceKind === "questionnaire" && format !== "json")) {
      throw new ImportProcessingError("file_format_not_supported_yet");
    }
    totalBytes += Number(file.sizeBytes) || 0;
    if (totalBytes > MAX_IMPORT_JOB_PROCESS_BYTES) {
      throw new ImportProcessingError("import_job_exceeds_text_processor_limit");
    }

    const bytes = await readVerifiedObject({ env, file, fetchImpl });
    let text;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw new ImportProcessingError("text_file_is_not_valid_utf8");
    }

    let drafts;
    try {
      drafts = extractTextEvidence({
        text,
        sourceKind: file.sourceKind,
        sourceFormat: format,
        filename: file.originalFilename,
        fileId: file.id,
        sha256: file.sha256,
      });
    } catch (error) {
      if (error?.code === "invalid_json_document") throw new ImportProcessingError("invalid_json_document");
      throw new ImportProcessingError("text_extraction_failed");
    }
    if (!drafts.length) throw new ImportProcessingError("text_file_contains_no_extractable_content");
    totalEvidence += drafts.length;
    if (totalEvidence > MAX_IMPORT_EVIDENCE_ITEMS) {
      throw new ImportProcessingError("import_job_exceeds_evidence_item_limit");
    }

    const rows = await makeEvidenceRows(claimed.job, file, drafts, now);
    evidence.push(...rows);
    files.push({ fileId: file.id, format, evidenceCount: rows.length });
  }

  return {
    evidence,
    result: {
      processor: IMPORT_EXTRACTOR_VERSION,
      fileCount: claimed.files.length,
      evidenceCount: evidence.length,
      byteCount: totalBytes,
      files,
    },
  };
}

export async function persistImportJobEvidence(DB, claimed, extracted, now = new Date().toISOString()) {
  const { job, leaseToken } = claimed;
  if (!job?.id || !job.personId || typeof leaseToken !== "string") {
    throw new TypeError("claimed job and lease token are required");
  }
  if (!Array.isArray(extracted?.evidence) || !extracted.evidence.length) {
    throw new TypeError("at least one evidence item is required");
  }

  const statements = [];
  for (const row of extracted.evidence) {
    statements.push(DB.prepare([
      "INSERT OR IGNORE INTO evidence_items (id, person_id, source_type, speaker, excerpt,",
      "context_text, occurred_at, verification_state, current_revision_number, provenance_json, created_at, updated_at)",
      "SELECT ?, ?, ?, ?, ?, ?, ?, 'unreviewed', 1, ?, ?, ?",
      "WHERE EXISTS (SELECT 1 FROM ingestion_jobs WHERE id = ? AND person_id = ?",
      "AND status = 'running' AND lease_token = ? AND lease_expires_at > ?)",
    ].join(" ")).bind(
      row.id, row.personId, row.sourceType, row.speaker, row.excerpt,
      row.contextText, row.occurredAt, row.provenanceJson, row.createdAt, row.updatedAt,
      job.id, job.personId, leaseToken, now,
    ));
    statements.push(DB.prepare([
      "INSERT OR IGNORE INTO evidence_revisions (id, evidence_id, revision_number, snapshot_json,",
      "change_reason, created_by, created_at)",
      "SELECT ?, ?, 1, ?, '导入原始快照（系统生成）', NULL, ?",
      "WHERE EXISTS (SELECT 1 FROM ingestion_jobs WHERE id = ? AND person_id = ?",
      "AND status = 'running' AND lease_token = ? AND lease_expires_at > ?)",
      "AND EXISTS (SELECT 1 FROM evidence_items WHERE id = ? AND person_id = ?)",
    ].join(" ")).bind(
      row.revisionId, row.id, row.revisionSnapshotJson, row.createdAt,
      job.id, job.personId, leaseToken, now, row.id, row.personId,
    ));
  }

  const resultJson = JSON.stringify(extracted.result);
  statements.push(DB.prepare([
    "UPDATE ingestion_jobs",
    "SET status = 'succeeded', result_json = ?, error_code = NULL, completed_at = ?,",
    "updated_at = ?, started_at = NULL, lease_expires_at = NULL, lease_token = NULL",
    "WHERE id = ? AND person_id = ? AND job_type = 'import' AND status = 'running'",
    "AND lease_token = ? AND lease_expires_at > ?",
  ].join(" ")).bind(resultJson, now, now, job.id, job.personId, leaseToken, now));
  statements.push(DB.prepare([
    "INSERT INTO ingestion_job_events (id, job_id, event_type, details_json, created_by, created_at)",
    "SELECT ?, ?, 'processing_succeeded', ?, NULL, ?",
    "WHERE EXISTS (SELECT 1 FROM ingestion_jobs WHERE id = ? AND person_id = ?",
    "AND status = 'succeeded' AND completed_at = ? AND lease_token IS NULL)",
  ].join(" ")).bind(crypto.randomUUID(), job.id, resultJson, now, job.id, job.personId, now));
  statements.push(DB.prepare([
    "INSERT INTO audit_log (id, actor_id, action, target_type, target_id, details_json, created_at)",
    "SELECT ?, NULL, 'ingestion.job.succeed', 'ingestion_job', ?, ?, ?",
    "WHERE EXISTS (SELECT 1 FROM ingestion_jobs WHERE id = ? AND person_id = ?",
    "AND status = 'succeeded' AND completed_at = ? AND lease_token IS NULL)",
  ].join(" ")).bind(crypto.randomUUID(), job.id, resultJson, now, job.id, job.personId, now));

  const batch = await DB.batch(statements);
  const completionIndex = statements.length - 3;
  if (Number(batch?.[completionIndex]?.meta?.changes || 0) !== 1) {
    return { ok: false, error: "import_job_lease_lost" };
  }
  return { ok: true, status: "succeeded", completedAt: now, result: extracted.result };
}

export async function recordImportProcessingFailure(DB, claimed, error, now = new Date().toISOString()) {
  const { job, leaseToken } = claimed;
  const attempts = Number(job?.attempts) || 1;
  const maxAttempts = Number(job?.maxAttempts) || 1;
  const code = /^[a-z0-9_-]{1,80}$/.test(error?.code || "") ? error.code : "processing_internal_error";
  const retryable = (error instanceof ImportProcessingError ? error.retryable : true) && attempts < maxAttempts;
  const status = retryable ? "queued" : "failed";
  const availableAt = retryable
    ? new Date(Date.parse(now) + computeImportRetryDelayMs(attempts)).toISOString()
    : now;
  const details = JSON.stringify({ errorCode: code, attempts, maxAttempts, nextStatus: status, availableAt });

  const batch = await DB.batch([
    DB.prepare([
      "UPDATE ingestion_jobs",
      "SET status = ?, available_at = ?, error_code = ?, last_error_at = ?,",
      "completed_at = ?, updated_at = ?, started_at = NULL, lease_expires_at = NULL, lease_token = NULL",
      "WHERE id = ? AND person_id = ? AND job_type = 'import' AND status = 'running'",
      "AND lease_token = ? AND lease_expires_at > ?",
    ].join(" ")).bind(
      status, availableAt, code, now, retryable ? null : now, now,
      job.id, job.personId, leaseToken, now,
    ),
    DB.prepare([
      "INSERT INTO ingestion_job_events (id, job_id, event_type, details_json, created_by, created_at)",
      "SELECT ?, ?, ?, ?, NULL, ?",
      "WHERE EXISTS (SELECT 1 FROM ingestion_jobs WHERE id = ? AND person_id = ?",
      "AND status = ? AND last_error_at = ? AND lease_token IS NULL)",
    ].join(" ")).bind(
      crypto.randomUUID(), job.id, retryable ? "retry_scheduled" : "processing_failed",
      details, now, job.id, job.personId, status, now,
    ),
    DB.prepare([
      "INSERT INTO audit_log (id, actor_id, action, target_type, target_id, details_json, created_at)",
      "SELECT ?, NULL, ?, 'ingestion_job', ?, ?, ?",
      "WHERE EXISTS (SELECT 1 FROM ingestion_jobs WHERE id = ? AND person_id = ?",
      "AND status = ? AND last_error_at = ? AND lease_token IS NULL)",
    ].join(" ")).bind(
      crypto.randomUUID(), retryable ? "ingestion.job.retry_scheduled" : "ingestion.job.failed",
      job.id, details, now, job.id, job.personId, status, now,
    ),
  ]);
  return Number(batch?.[0]?.meta?.changes || 0) === 1
    ? { ok: true, status, errorCode: code, availableAt }
    : { ok: false, error: "import_job_lease_lost" };
}

export { deterministicUuid, readVerifiedObject };
