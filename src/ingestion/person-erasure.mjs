import { erasePersonStoredObjects } from "../storage/object-operations.mjs";

const PERSON_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
export const PERSON_ERASURE_RECOVERY_BATCH_SIZE = 1;

const ERASURE_DIAGNOSTIC_COLUMN_BY_ERROR = Object.freeze({
  storage_not_configured: "configuration_failures",
  tigris_storage_required: "configuration_failures",
  storage_bucket_inspection_unavailable: "configuration_failures",
  storage_bucket_inspection_rejected: "configuration_failures",
  storage_fork_topology_requires_manual_review: "bucket_topology_blocks",
  storage_object_key_outside_person_prefix_requires_review: "inventory_scope_blocks",
  storage_listing_prefix_mismatch: "inventory_scope_blocks",
  storage_version_listing_failed: "listing_failures",
  storage_object_listing_failed: "listing_failures",
  storage_soft_delete_listing_failed: "listing_failures",
  storage_soft_delete_listing_unverified: "listing_failures",
  storage_version_listing_invalid: "listing_failures",
  storage_object_listing_invalid: "listing_failures",
  storage_listing_key_encoding_invalid: "listing_failures",
  storage_version_delete_failed: "object_delete_failures",
  storage_object_delete_failed: "object_delete_failures",
  storage_soft_delete_purge_failed: "object_delete_failures",
  person_erasure_not_pending: "database_failures",
  person_erasure_database_failed: "database_failures",
  person_erasure_processing_unavailable: "unexpected_failures",
  storage_erasure_failed: "unexpected_failures",
});

async function recordPersonErasureFailure(DB, errorCode) {
  const safeCode = Object.hasOwn(ERASURE_DIAGNOSTIC_COLUMN_BY_ERROR, errorCode)
    ? errorCode : "person_erasure_processing_unavailable";
  const column = ERASURE_DIAGNOSTIC_COLUMN_BY_ERROR[safeCode];
  // This identifier comes only from the fixed allowlist. No person/object data
  // or timestamp is passed into this global-only update.
  try {
    await DB.prepare(
      "UPDATE person_erasure_diagnostics SET " + column + " = " + column +
      " + 1 WHERE singleton = 'global'",
    ).run();
  } catch {
    // Best-effort only; this is not an audit ledger.
  }
  return safeCode;
}

function statement(DB, sql, ...params) {
  return DB.prepare(sql).bind(...params);
}

/**
 * Final D1 erasure is one batch/transaction. The audit rows are removed first,
 * while their target rows still exist and the narrowly-scoped erasure triggers
 * can prove that every target belongs to the pending person.
 */
export async function finalizePersonErasure(DB, personId, now = new Date().toISOString()) {
  if (typeof personId !== "string" || !PERSON_ID_PATTERN.test(personId)) {
    throw new TypeError("personId is invalid");
  }
  if (typeof now !== "string" || !Number.isFinite(Date.parse(now))) {
    throw new TypeError("now must be an ISO-compatible timestamp");
  }

  const prefix = "people/" + personId + "/";
  const batch = await DB.batch([
    statement(DB, [
      "INSERT INTO person_erasure_metrics (singleton, completed_count)",
      "SELECT 'global', 1 WHERE EXISTS (",
      "SELECT 1 FROM people WHERE id = ? AND erasure_status = 'pending'",
      ") ON CONFLICT(singleton) DO UPDATE SET",
      "completed_count = person_erasure_metrics.completed_count + 1",
    ].join(" "), personId),

    // Keep this first: audit deletion triggers resolve ownership through the
    // people / evidence / job / file / profile / storage rows below.
    statement(DB, [
      "DELETE FROM audit_log WHERE",
      "(target_type = 'person' AND target_id = ?) OR",
      "(target_type = 'evidence_item' AND target_id IN (",
      "SELECT id FROM evidence_items WHERE person_id = ?)) OR",
      "(target_type = 'ingestion_job' AND target_id IN (",
      "SELECT id FROM ingestion_jobs WHERE person_id = ?)) OR",
      "(target_type = 'ingestion_file' AND target_id IN (",
      "SELECT id FROM ingestion_file_manifest WHERE person_id = ?)) OR",
      "(target_type = 'persona_profile' AND target_id IN (",
      "SELECT id FROM persona_profiles WHERE person_id = ?)) OR",
      "(target_type = 'storage_object' AND target_id IN (",
      "SELECT id FROM storage_objects WHERE person_id = ? OR substr(object_key, 1, length(?)) = ?))",
    ].join(" "), personId, personId, personId, personId, personId, personId, prefix, prefix),

    statement(DB, [
      "DELETE FROM survey_submissions WHERE share_link_id IN (",
      "SELECT id FROM share_links WHERE person_id = ?)",
    ].join(" "), personId),
    statement(DB, "DELETE FROM share_links WHERE person_id = ?", personId),

    statement(DB, [
      "DELETE FROM ingestion_file_events WHERE file_id IN (",
      "SELECT id FROM ingestion_file_manifest WHERE person_id = ?)",
    ].join(" "), personId),
    statement(DB, [
      "DELETE FROM ingestion_job_events WHERE job_id IN (",
      "SELECT id FROM ingestion_jobs WHERE person_id = ?)",
    ].join(" "), personId),

    statement(DB, [
      "DELETE FROM evidence_revisions WHERE evidence_id IN (",
      "SELECT id FROM evidence_items WHERE person_id = ?)",
    ].join(" "), personId),
    statement(DB, "DELETE FROM evidence_items WHERE person_id = ?", personId),

    statement(DB, [
      "DELETE FROM persona_revisions WHERE profile_id IN (",
      "SELECT id FROM persona_profiles WHERE person_id = ?)",
    ].join(" "), personId),
    statement(DB, "DELETE FROM persona_profiles WHERE person_id = ?", personId),

    statement(DB, "DELETE FROM ingestion_file_manifest WHERE person_id = ?", personId),
    statement(DB, [
      "DELETE FROM storage_objects WHERE person_id = ? OR substr(object_key, 1, length(?)) = ?",
    ].join(" "), personId, prefix, prefix),
    statement(DB, "DELETE FROM ingestion_jobs WHERE person_id = ?", personId),
    statement(DB, "DELETE FROM person_storage_operations WHERE person_id = ?", personId),

    // Parent record is deliberately last. A trigger rejects this unless the
    // status remains pending, and the change count guards the aggregate counter.
    statement(DB, "DELETE FROM people WHERE id = ? AND erasure_status = 'pending'", personId),
  ]);

  const finalResult = batch?.[batch.length - 1];
  if (Number(finalResult?.meta?.changes || 0) !== 1) {
    return { ok: false, errorCode: "person_erasure_not_pending" };
  }
  return { ok: true };
}

/**
 * Processes at most one pending person per invocation. There is intentionally
 * no per-person progress row or receipt: the frozen person row itself is the
 * temporary retry marker until its data and object prefix have been removed.
 */
export async function processPendingPersonErasure(env, now = new Date().toISOString(), {
  eraseObjects = erasePersonStoredObjects,
} = {}) {
  if (!env?.DB) return { processed: false, complete: false, errorCode: "database_not_configured" };

  let stage = "database";
  const fail = async (errorCode) => ({
    processed: true,
    complete: false,
    errorCode: await recordPersonErasureFailure(env.DB, errorCode),
  });

  try {
    const pending = await env.DB.prepare([
      "SELECT id FROM people WHERE erasure_status = 'pending'",
      "ORDER BY erasure_requested_at, id LIMIT ?",
    ].join(" ")).bind(PERSON_ERASURE_RECOVERY_BATCH_SIZE).first();
    if (!pending?.id) return { processed: false, complete: false };

    const activeOperations = await env.DB.prepare([
      "SELECT COUNT(*) AS activeCount FROM person_storage_operations",
      "WHERE person_id = ? AND expires_at > ?",
    ].join(" ")).bind(pending.id, now).first();
    if (Number(activeOperations?.activeCount || 0) > 0) {
      return { processed: true, complete: false, waitingForActiveOperations: true };
    }

    const objectKeys = await env.DB.prepare([
      "SELECT object_key AS objectKey FROM storage_objects WHERE person_id = ?",
      "UNION",
      "SELECT object_key AS objectKey FROM ingestion_file_manifest WHERE person_id = ?",
    ].join(" ")).bind(pending.id, pending.id).all();
    const expectedPrefix = "people/" + pending.id + "/";
    if ((objectKeys?.results || []).some((row) =>
      typeof row.objectKey !== "string" || !row.objectKey.startsWith(expectedPrefix)
    )) {
      return await fail("storage_object_key_outside_person_prefix_requires_review");
    }

    stage = "storage";
    const storage = await eraseObjects({
      env, personId: pending.id, now: new Date(now), maxDeletes: 25,
    });
    if (!storage?.ok) return await fail(storage?.errorCode || "storage_erasure_failed");
    // Bounded work and further pages are progress, not failed attempts.
    if (storage.complete !== true) {
      return { processed: true, complete: false, deletedObjects: Number(storage.deleted) || 0 };
    }

    stage = "database";
    const result = await finalizePersonErasure(env.DB, pending.id, now);
    if (!result.ok) return await fail(result.errorCode || "person_erasure_database_failed");
    return { processed: true, complete: true, erasedObjectCount: Number(storage.deleted) || 0 };
  } catch {
    return await fail(stage === "database"
      ? "person_erasure_database_failed"
      : "person_erasure_processing_unavailable");
  }
}
