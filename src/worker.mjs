import { authenticateAdmin } from "./auth/cloudflare-access.mjs";
import { getStorageStatus } from "./storage/provider.mjs";
import { ADMIN_HTML, ADMIN_CSS, ADMIN_JS } from "./admin/assets.mjs";
import { createImportObjectKey, validateImportManifestRequest } from "./ingestion/manifest.mjs";
import { getStorageConfiguration } from "./storage/provider.mjs";
import { uploadAndVerifyObject, deleteStoredObject } from "./storage/object-operations.mjs";
import { computeImportRetryDelayMs, createImportLeaseExpiry, isValidImportLeaseToken, IMPORT_RECOVERY_BATCH_SIZE } from "./ingestion/jobs.mjs";
import { extractImportJob, persistImportJobEvidence, recordImportProcessingFailure } from "./ingestion/processor.mjs";
import { computeFileDeleteRetryDelayMs, getFileDeleteErrorCode, FILE_DELETE_RECOVERY_BATCH_SIZE } from "./ingestion/deletions.mjs";
import { processPendingPersonErasure } from "./ingestion/person-erasure.mjs";
import { getSurveyChapters, getSurveyQuestions, QUESTION_BANK_VERSION } from "./share/question-bank.mjs";
import { SHARE_HTML, SHARE_CSS, SHARE_APP_JS } from "./share/assets.mjs";
import { countSurveyAnswers } from "./share/question-bank.mjs";
import {
  PersonaGenerationError, generatePersonaResult, personaAIStatus, testPersonaAIConnection, validateSurveyForGeneration,
} from "./ai/persona-generator.mjs";

// Tigris PUT requests are aborted after 15 minutes; the extra margin lets
// cleanup and the D1 lease release finish before a retry considers it stale.
const IMPORT_UPLOAD_OPERATION_LEASE_MS = 30 * 60 * 1000;

const BASE_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
};

const PERSON_SELECT = [
  "SELECT p.id, p.display_name AS displayName, p.notes,",
  "p.created_at AS createdAt, p.updated_at AS updatedAt, p.archived_at AS archivedAt,",
  "p.erasure_status AS erasureStatus, p.erasure_requested_at AS erasureRequestedAt,",
  "(SELECT COUNT(*) FROM persona_profiles pp WHERE pp.person_id = p.id AND pp.archived_at IS NULL) AS profileCount,",
  "(SELECT COUNT(*) FROM evidence_items e WHERE e.person_id = p.id AND e.deleted_at IS NULL) AS evidenceCount,",
  "(SELECT COUNT(*) FROM evidence_items e WHERE e.person_id = p.id AND e.deleted_at IS NULL AND e.verification_state = 'unreviewed') AS unreviewedEvidenceCount,",
  "(SELECT MAX(e.created_at) FROM evidence_items e WHERE e.person_id = p.id AND e.deleted_at IS NULL) AS latestEvidenceAt",
  "FROM people p",
].join(" ");

function json(payload, status = 200, extraHeaders = {}) {
  const headers = new Headers(BASE_HEADERS);
  for (const [key, value] of Object.entries(extraHeaders)) headers.set(key, value);
  return new Response(JSON.stringify(payload), { status, headers });
}

function notFound() {
  return json({ ok: false, error: "not_found" }, 404);
}

async function consumeWriteLimit(DB, adminId) {
  const now = new Date().toISOString();
  const cutoff = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const row = await DB.prepare(`
    INSERT INTO api_rate_limits (rate_key, window_started_at, request_count, updated_at)
    VALUES (?, ?, 1, ?)
    ON CONFLICT(rate_key) DO UPDATE SET
      request_count = CASE
        WHEN api_rate_limits.window_started_at <= ? THEN 1
        ELSE api_rate_limits.request_count + 1
      END,
      window_started_at = CASE
        WHEN api_rate_limits.window_started_at <= ? THEN excluded.window_started_at
        ELSE api_rate_limits.window_started_at
      END,
      updated_at = excluded.updated_at
    RETURNING request_count
  `).bind("admin-write:" + adminId, now, now, cutoff, cutoff).first();

  return Number(row?.request_count || 0) <= 40;
}

async function readJsonBody(request, maxBytes = 8192) {
  const contentType = request.headers.get("content-type") || "";
  if (!/^application\/json(?:\s*;|\s*$)/i.test(contentType)) {
    return { ok: false, status: 415, error: "application_json_required" };
  }

  const declaredLength = Number(request.headers.get("content-length") || 0);
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    return { ok: false, status: 413, error: "request_body_too_large" };
  }

  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > maxBytes) {
    return { ok: false, status: 413, error: "request_body_too_large" };
  }

  try {
    const value = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return { ok: false, status: 400, error: "invalid_json_object" };
    }
    return { ok: true, value };
  } catch {
    return { ok: false, status: 400, error: "invalid_json" };
  }
}

function isSameOriginMutation(request, url) {
  // Mutating browser requests must carry an exact Origin match. Treat a
  // missing Origin as untrusted rather than silently allowing a CSRF fallback.
  const origin = request.headers.get("origin");
  if (!origin || origin !== url.origin) return false;

  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin") return false;
  return true;
}

async function writeAudit(DB, adminId, action, targetId, details, createdAt) {
  await DB.prepare(
    "INSERT INTO audit_log (id, actor_id, action, target_type, target_id, details_json, created_at) VALUES (?, ?, ?, 'person', ?, ?, ?)",
  ).bind(
    crypto.randomUUID(),
    adminId,
    action,
    targetId,
    JSON.stringify(details),
    createdAt,
  ).run();
}

async function handlePeopleCollection(request, env, admin, url) {
  if (request.method === "GET") {
    const search = (url.searchParams.get("q") || "").trim().slice(0, 80);
    const includeArchived = url.searchParams.get("includeArchived") === "1";
    let sql = PERSON_SELECT + (includeArchived ? " WHERE 1 = 1" : " WHERE p.archived_at IS NULL");
    const params = [];
    if (search) {
      sql += " AND instr(lower(p.display_name || ' ' || p.notes), lower(?)) > 0";
      params.push(search);
    }
    sql += " ORDER BY p.updated_at DESC LIMIT 100";

    try {
      const result = await env.DB.prepare(sql).bind(...params).all();
      return json({ ok: true, people: result.results || [], limit: 100 });
    } catch {
      return json({ ok: false, error: "database_unavailable" }, 503);
    }
  }

  if (request.method !== "POST") {
    return json({ ok: false, error: "method_not_allowed" }, 405, { Allow: "GET, POST" });
  }
  if (!isSameOriginMutation(request, url)) {
    return json({ ok: false, error: "cross_origin_request_blocked" }, 403);
  }

  const body = await readJsonBody(request);
  if (!body.ok) return json({ ok: false, error: body.error }, body.status);

  const displayName = typeof body.value.displayName === "string"
    ? body.value.displayName.trim()
    : "";
  const notes = typeof body.value.notes === "string" ? body.value.notes.trim() : "";

  if (!displayName || displayName.length > 80) {
    return json({ ok: false, error: "display_name_must_be_1_to_80_characters" }, 400);
  }
  if (notes.length > 1500) {
    return json({ ok: false, error: "notes_too_long" }, 400);
  }

  try {
    if (!await consumeWriteLimit(env.DB, admin.id)) {
      return json({ ok: false, error: "write_rate_limit_exceeded" }, 429);
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO people (id, display_name, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
      ).bind(id, displayName, notes, now, now),
      env.DB.prepare(
        "INSERT INTO audit_log (id, actor_id, action, target_type, target_id, details_json, created_at) VALUES (?, ?, 'person.create', 'person', ?, ?, ?)",
      ).bind(crypto.randomUUID(), admin.id, id, JSON.stringify({ displayNameLength: displayName.length }), now),
    ]);

    return json({
      ok: true,
      person: {
        id,
        displayName,
        notes,
        createdAt: now,
        updatedAt: now,
        archivedAt: null,
        profileCount: 0,
        evidenceCount: 0,
        unreviewedEvidenceCount: 0,
        latestEvidenceAt: null,
      },
    }, 201);
  } catch {
    return json({ ok: false, error: "database_write_failed" }, 503);
  }
}

async function handlePerson(request, env, admin, url, personId) {
  if (request.method === "GET") {
    try {
      const person = await env.DB.prepare(PERSON_SELECT + " WHERE p.id = ? LIMIT 1")
        .bind(personId).first();
      if (!person) return notFound();

      const [profilesResult, evidenceResult] = await Promise.all([
        env.DB.prepare(
          "SELECT id, title, current_revision_id AS currentRevisionId, created_at AS createdAt, updated_at AS updatedAt FROM persona_profiles WHERE person_id = ? AND archived_at IS NULL ORDER BY updated_at DESC",
        ).bind(personId).all(),
        env.DB.prepare(
          "SELECT verification_state AS verificationState, COUNT(*) AS itemCount FROM evidence_items WHERE person_id = ? AND deleted_at IS NULL GROUP BY verification_state",
        ).bind(personId).all(),
      ]);

      const evidenceSummary = {
        total: 0,
        unreviewed: 0,
        verified: 0,
        corrected: 0,
        rejected: 0,
      };
      for (const row of evidenceResult.results || []) {
        const count = Number(row.itemCount) || 0;
        evidenceSummary.total += count;
        if (Object.prototype.hasOwnProperty.call(evidenceSummary, row.verificationState)) {
          evidenceSummary[row.verificationState] = count;
        }
      }

      return json({
        ok: true,
        person,
        profiles: profilesResult.results || [],
        evidenceSummary,
      });
    } catch {
      return json({ ok: false, error: "database_unavailable" }, 503);
    }
  }

  if (request.method !== "PATCH") {
    return json({ ok: false, error: "method_not_allowed" }, 405, { Allow: "GET, PATCH" });
  }
  if (!isSameOriginMutation(request, url)) {
    return json({ ok: false, error: "cross_origin_request_blocked" }, 403);
  }

  const body = await readJsonBody(request);
  if (!body.ok) return json({ ok: false, error: body.error }, body.status);
  const keys = Object.keys(body.value);
  if (!keys.length || keys.some((key) => key !== "displayName" && key !== "notes")) {
    return json({ ok: false, error: "only_displayName_and_notes_can_be_updated" }, 400);
  }

  let displayName;
  if (Object.prototype.hasOwnProperty.call(body.value, "displayName")) {
    if (typeof body.value.displayName !== "string") {
      return json({ ok: false, error: "display_name_must_be_a_string" }, 400);
    }
    displayName = body.value.displayName.trim();
    if (!displayName || displayName.length > 80) {
      return json({ ok: false, error: "display_name_must_be_1_to_80_characters" }, 400);
    }
  }

  let notes;
  if (Object.prototype.hasOwnProperty.call(body.value, "notes")) {
    if (typeof body.value.notes !== "string") {
      return json({ ok: false, error: "notes_must_be_a_string" }, 400);
    }
    notes = body.value.notes.trim();
    if (notes.length > 1500) {
      return json({ ok: false, error: "notes_too_long" }, 400);
    }
  }

  try {
    const existing = await env.DB.prepare(
      PERSON_SELECT + " WHERE p.id = ? LIMIT 1",
    ).bind(personId).first();
    if (!existing || existing.archivedAt) return notFound();
    if (existing.erasureStatus === "pending") {
      return json({ ok: false, error: "person_erasure_in_progress" }, 409);
    }

    if (!await consumeWriteLimit(env.DB, admin.id)) {
      return json({ ok: false, error: "write_rate_limit_exceeded" }, 429);
    }

    const nextName = displayName === undefined ? existing.displayName : displayName;
    const nextNotes = notes === undefined ? existing.notes : notes;
    const now = new Date().toISOString();
    await env.DB.batch([
      env.DB.prepare(
        "UPDATE people SET display_name = ?, notes = ?, updated_at = ? WHERE id = ? AND archived_at IS NULL AND erasure_status = 'active'",
      ).bind(nextName, nextNotes, now, personId),
      env.DB.prepare(
        "INSERT INTO audit_log (id, actor_id, action, target_type, target_id, details_json, created_at) VALUES (?, ?, 'person.update', 'person', ?, ?, ?)",
      ).bind(
        crypto.randomUUID(),
        admin.id,
        personId,
        JSON.stringify({
          changedFields: keys,
          displayNameLength: displayName === undefined ? undefined : displayName.length,
          notesLength: notes === undefined ? undefined : notes.length,
        }),
        now,
      ),
    ]);

    const updated = await env.DB.prepare(PERSON_SELECT + " WHERE p.id = ? LIMIT 1")
      .bind(personId).first();
    return json({ ok: true, person: updated });
  } catch {
    return json({ ok: false, error: "database_write_failed" }, 503);
  }
}

async function handleEvidenceDetail(request, env, personId, evidenceId) {
  if (request.method !== "GET") {
    return json({ ok: false, error: "method_not_allowed" }, 405, { Allow: "GET" });
  }

  try {
    const row = await env.DB.prepare([
      "SELECT e.id, e.person_id AS personId, e.source_type AS sourceType, e.speaker,",
      "e.excerpt, e.context_text AS contextText, e.occurred_at AS occurredAt,",
      "e.verification_state AS verificationState,",
      "e.current_revision_number AS currentRevisionNumber,",
      "e.provenance_json AS provenanceJson, e.created_at AS createdAt, e.updated_at AS updatedAt",
      "FROM evidence_items e",
      "WHERE e.person_id = ? AND e.id = ? AND e.deleted_at IS NULL LIMIT 1",
    ].join(" ")).bind(personId, evidenceId).first();

    if (!row) return notFound();

    const revisionsResult = await env.DB.prepare([
      "SELECT er.id, er.revision_number AS revisionNumber,",
      "er.snapshot_json AS snapshotJson, er.change_reason AS changeReason,",
      "er.created_at AS createdAt, a.email AS createdByEmail",
      "FROM evidence_revisions er",
      "LEFT JOIN admin_users a ON a.id = er.created_by",
      "WHERE er.evidence_id = ?",
      "ORDER BY er.revision_number DESC LIMIT 50",
    ].join(" ")).bind(evidenceId).all();

    const evidence = {
      id: row.id,
      personId: row.personId,
      sourceType: row.sourceType,
      speaker: row.speaker,
      excerpt: row.excerpt,
      contextText: row.contextText,
      occurredAt: row.occurredAt,
      verificationState: row.verificationState,
      currentRevisionNumber: row.currentRevisionNumber,
      provenance: JSON.parse(row.provenanceJson || "{}"),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
    const revisions = (revisionsResult.results || []).map((revision) => ({
      id: revision.id,
      revisionNumber: revision.revisionNumber,
      snapshot: JSON.parse(revision.snapshotJson),
      changeReason: revision.changeReason,
      createdAt: revision.createdAt,
      createdByEmail: revision.createdByEmail || null,
    }));

    return json({ ok: true, evidence, revisions, revisionLimit: 50 });
  } catch {
    return json({ ok: false, error: "database_unavailable" }, 503);
  }
}

const EVIDENCE_STATE_TRANSITIONS = {
  unreviewed: new Set(["verified", "corrected", "rejected"]),
  verified: new Set(["corrected", "rejected", "unreviewed"]),
  corrected: new Set(["verified", "rejected", "unreviewed"]),
  rejected: new Set(["unreviewed", "corrected"]),
};

function evidenceSnapshot(row, revisionNumber) {
  return {
    personId: row.personId,
    sourceType: row.sourceType,
    speaker: row.speaker || "",
    excerpt: row.excerpt || "",
    contextText: row.contextText || "",
    occurredAt: row.occurredAt || null,
    verificationState: row.verificationState,
    provenance: JSON.parse(row.provenanceJson || "{}"),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    revisionNumber,
  };
}

async function handleEvidenceRevision(request, env, admin, url, personId, evidenceId) {
  if (request.method !== "POST") {
    return json({ ok: false, error: "method_not_allowed" }, 405, { Allow: "POST" });
  }
  if (!isSameOriginMutation(request, url)) {
    return json({ ok: false, error: "cross_origin_request_blocked" }, 403);
  }

  const body = await readJsonBody(request);
  if (!body.ok) return json({ ok: false, error: body.error }, body.status);

  const allowedFields = new Set(["speaker", "excerpt", "contextText", "occurredAt", "verificationState", "changeReason"]);
  if (Object.keys(body.value).some((key) => !allowedFields.has(key))) {
    return json({ ok: false, error: "unsupported_evidence_revision_field" }, 400);
  }

  const changeReason = typeof body.value.changeReason === "string"
    ? body.value.changeReason.trim()
    : "";
  if (changeReason.length < 2 || changeReason.length > 500) {
    return json({ ok: false, error: "evidence_change_reason_must_be_2_to_500_characters" }, 400);
  }

  try {
    const row = await env.DB.prepare([
      "SELECT e.id, e.person_id AS personId, e.source_type AS sourceType, e.speaker,",
      "e.excerpt, e.context_text AS contextText, e.occurred_at AS occurredAt,",
      "e.verification_state AS verificationState,",
      "e.current_revision_number AS currentRevisionNumber,",
      "e.provenance_json AS provenanceJson, e.created_at AS createdAt, e.updated_at AS updatedAt",
      "FROM evidence_items e JOIN people p ON p.id = e.person_id",
      "WHERE e.person_id = ? AND e.id = ? AND e.deleted_at IS NULL AND p.archived_at IS NULL AND p.erasure_status = 'active' LIMIT 1",
    ].join(" ")).bind(personId, evidenceId).first();

    if (!row) return notFound();

    const revisionInfo = await env.DB.prepare(
      "SELECT COUNT(*) AS revisionCount, MAX(revision_number) AS maxRevisionNumber FROM evidence_revisions WHERE evidence_id = ?",
    ).bind(evidenceId).first();

    const currentRevision = Number(row.currentRevisionNumber || 1);
    const revisionCount = Number(revisionInfo?.revisionCount || 0);
    const maxRevision = revisionInfo?.maxRevisionNumber === null || revisionInfo?.maxRevisionNumber === undefined
      ? 0
      : Number(revisionInfo.maxRevisionNumber);
    const needsBaseline = revisionCount === 0 && currentRevision === 1;

    if (!needsBaseline && (revisionCount !== currentRevision || maxRevision !== currentRevision)) {
      return json({ ok: false, error: "evidence_revision_history_inconsistent" }, 409);
    }

    const next = {
      speaker: row.speaker || "",
      excerpt: row.excerpt || "",
      contextText: row.contextText || "",
      occurredAt: row.occurredAt || null,
      verificationState: row.verificationState,
    };
    const changedFields = [];

    for (const field of ["speaker", "excerpt", "contextText"]) {
      if (Object.prototype.hasOwnProperty.call(body.value, field)) {
        if (typeof body.value[field] !== "string") {
          return json({ ok: false, error: "evidence_" + field + "_must_be_text" }, 400);
        }
        const value = body.value[field].trim();
        const max = field === "excerpt" ? 4000 : (field === "contextText" ? 6000 : 120);
        if (value.length > max) {
          return json({ ok: false, error: "evidence_" + field + "_too_long" }, 400);
        }
        next[field] = value;
      }
    }

    if (!next.excerpt) {
      return json({ ok: false, error: "evidence_excerpt_required" }, 400);
    }

    if (Object.prototype.hasOwnProperty.call(body.value, "occurredAt")) {
      const value = body.value.occurredAt;
      if (value === null || value === "") {
        next.occurredAt = null;
      } else if (typeof value === "string" &&
          /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
          Number.isFinite(Date.parse(value))) {
        next.occurredAt = new Date(value).toISOString();
      } else {
        return json({ ok: false, error: "evidence_occurred_at_must_be_iso8601" }, 400);
      }
    }

    if (Object.prototype.hasOwnProperty.call(body.value, "verificationState")) {
      const state = body.value.verificationState;
      if (!["unreviewed", "verified", "corrected", "rejected"].includes(state)) {
        return json({ ok: false, error: "invalid_evidence_verification_state" }, 400);
      }
      next.verificationState = state;
    }

    for (const field of ["speaker", "excerpt", "contextText", "occurredAt", "verificationState"]) {
      const previous = field === "occurredAt"
        ? (row.occurredAt || null)
        : (field === "speaker" || field === "excerpt" || field === "contextText" ? (row[field] || "") : row[field]);
      let sameValue = next[field] === previous;
      if (field === "occurredAt" && next[field] && previous) {
        const nextTime = Date.parse(next[field]);
        const previousTime = Date.parse(previous);
        if (Number.isFinite(nextTime) && Number.isFinite(previousTime)) {
          sameValue = nextTime === previousTime;
        }
      }
      if (!sameValue) changedFields.push(field);
    }

    if (!changedFields.length) {
      return json({ ok: false, error: "no_evidence_changes" }, 400);
    }

    const contentChanged = changedFields.some((field) =>
      ["speaker", "excerpt", "contextText", "occurredAt"].includes(field)
    );
    if (contentChanged && next.verificationState !== "corrected") {
      return json({ ok: false, error: "evidence_text_changes_require_corrected_state" }, 400);
    }

    if (next.verificationState !== row.verificationState &&
        !EVIDENCE_STATE_TRANSITIONS[row.verificationState]?.has(next.verificationState)) {
      return json({ ok: false, error: "invalid_evidence_state_transition" }, 409);
    }

    if (!await consumeWriteLimit(env.DB, admin.id)) {
      return json({ ok: false, error: "write_rate_limit_exceeded" }, 429);
    }

    const now = new Date().toISOString();
    const revisionNumber = currentRevision + 1;
    const snapshot = {
      personId,
      sourceType: row.sourceType,
      ...next,
      provenance: JSON.parse(row.provenanceJson || "{}"),
      createdAt: row.createdAt,
      updatedAt: now,
      revisionNumber,
    };
    const updated = await env.DB.batch([
      env.DB.prepare([
        "UPDATE evidence_items SET speaker = ?, excerpt = ?, context_text = ?, occurred_at = ?,",
        "verification_state = ?, current_revision_number = ?, updated_at = ?",
        "WHERE id = ? AND person_id = ? AND deleted_at IS NULL AND current_revision_number = ?",
        "AND EXISTS (SELECT 1 FROM people WHERE id = ? AND archived_at IS NULL)",
      ].join(" ")).bind(
        next.speaker, next.excerpt, next.contextText, next.occurredAt,
        next.verificationState, revisionNumber, now,
        evidenceId, personId, currentRevision, personId,
      ),
      ...(needsBaseline ? [env.DB.prepare(
        "INSERT INTO evidence_revisions (id, evidence_id, revision_number, snapshot_json, change_reason, created_by, created_at) SELECT ?, ?, 1, ?, '原始导入快照（系统补录）', NULL, ? WHERE EXISTS (SELECT 1 FROM evidence_items WHERE id = ? AND current_revision_number = ? AND updated_at = ?)",
      ).bind(
        crypto.randomUUID(), evidenceId,
        JSON.stringify(evidenceSnapshot(row, 1)), row.createdAt,
        evidenceId, revisionNumber, now,
      )] : []),
      env.DB.prepare(
        "INSERT INTO evidence_revisions (id, evidence_id, revision_number, snapshot_json, change_reason, created_by, created_at) SELECT ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM evidence_items WHERE id = ? AND current_revision_number = ? AND updated_at = ?)",
      ).bind(
        crypto.randomUUID(), evidenceId, revisionNumber, JSON.stringify(snapshot),
        changeReason, admin.id, now,
        evidenceId, revisionNumber, now,
      ),
      env.DB.prepare([
        "INSERT INTO audit_log (id, actor_id, action, target_type, target_id, details_json, created_at)",
        "SELECT ?, ?, ?, 'evidence_item', ?, ?, ?",
        "WHERE EXISTS (SELECT 1 FROM evidence_items WHERE id = ? AND current_revision_number = ? AND updated_at = ?)",
      ].join(" ")).bind(
        crypto.randomUUID(), admin.id,
        contentChanged ? "evidence.correct" : "evidence.review",
        evidenceId,
        JSON.stringify({
          revisionNumber,
          changedFields,
          previousState: row.verificationState,
          nextState: next.verificationState,
          changeReasonLength: changeReason.length,
        }),
        now, evidenceId, revisionNumber, now,
      ),
    ]);

    if (Number(updated?.[0]?.meta?.changes || 0) !== 1) {
      return json({ ok: false, error: "evidence_changed_concurrently" }, 409);
    }

    return json({
      ok: true,
      evidence: { id: evidenceId, revisionNumber, ...next, updatedAt: now },
      changedFields,
      baselineCreated: needsBaseline,
    });
  } catch {
    return json({ ok: false, error: "database_write_failed" }, 503);
  }
}

async function handlePersonEvidence(request, env, url, personId) {
  if (request.method !== "GET") {
    return json({ ok: false, error: "method_not_allowed" }, 405, { Allow: "GET" });
  }

  const verificationState = (url.searchParams.get("state") || "").trim();
  const allowedStates = new Set(["unreviewed", "verified", "corrected", "rejected"]);
  if (verificationState && !allowedStates.has(verificationState)) {
    return json({ ok: false, error: "invalid_evidence_verification_state" }, 400);
  }

  const rawLimit = url.searchParams.get("limit");
  const limit = rawLimit === null ? 50 : Number(rawLimit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    return json({ ok: false, error: "evidence_limit_must_be_1_to_100" }, 400);
  }

  const search = (url.searchParams.get("q") || "").trim().slice(0, 80);
  const rawCursor = url.searchParams.get("cursor");
  let cursorCreatedAt = "";
  let cursorId = "";
  if (rawCursor !== null) {
    const splitAt = rawCursor.indexOf("|");
    if (rawCursor.length > 256 || splitAt < 1 || splitAt === rawCursor.length - 1) {
      return json({ ok: false, error: "invalid_evidence_cursor" }, 400);
    }
    cursorCreatedAt = rawCursor.slice(0, splitAt);
    cursorId = rawCursor.slice(splitAt + 1);
    if (!Number.isFinite(Date.parse(cursorCreatedAt)) || cursorId.length > 128) {
      return json({ ok: false, error: "invalid_evidence_cursor" }, 400);
    }
  }

  try {
    const person = await env.DB.prepare(PERSON_SELECT + " WHERE p.id = ? LIMIT 1")
      .bind(personId).first();
    if (!person) return notFound();

    let sql = [
      "SELECT e.id, e.source_type AS sourceType, e.speaker,",
      "substr(e.excerpt, 1, 360) AS excerptPreview,",
      "e.occurred_at AS occurredAt, e.verification_state AS verificationState,",
      "e.current_revision_number AS currentRevisionNumber,",
      "e.created_at AS createdAt, e.updated_at AS updatedAt,",
      "(SELECT COUNT(*) FROM evidence_revisions er WHERE er.evidence_id = e.id) AS revisionCount",
      "FROM evidence_items e WHERE e.person_id = ? AND e.deleted_at IS NULL",
    ].join(" ");
    const params = [personId];

    if (verificationState) {
      sql += " AND e.verification_state = ?";
      params.push(verificationState);
    }
    if (search) {
      sql += " AND instr(lower(e.speaker || ' ' || e.excerpt || ' ' || e.context_text), lower(?)) > 0";
      params.push(search);
    }
    if (rawCursor !== null) {
      sql += " AND (e.created_at < ? OR (e.created_at = ? AND e.id < ?))";
      params.push(cursorCreatedAt, cursorCreatedAt, cursorId);
    }

    sql += " ORDER BY e.created_at DESC, e.id DESC LIMIT ?";
    params.push(limit + 1);

    const result = await env.DB.prepare(sql).bind(...params).all();
    const rows = result.results || [];
    const hasMore = rows.length > limit;
    const evidence = rows.slice(0, limit);
    const last = evidence[evidence.length - 1];

    return json({
      ok: true,
      evidence,
      nextCursor: hasMore && last ? last.createdAt + "|" + last.id : null,
      limit,
    });
  } catch {
    return json({ ok: false, error: "database_unavailable" }, 503);
  }
}



function createShareToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
async function hashShareToken(token) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
async function handlePersonShareLinks(request, env, admin, url, personId) {
  if (admin.role !== "owner") return json({ ok: false, error: "owner_required" }, 403);
  if (!["GET", "POST"].includes(request.method)) return json({ ok: false, error: "method_not_allowed" }, 405, { Allow: "GET, POST" });
  try {
    const person = await env.DB.prepare("SELECT id FROM people WHERE id = ? AND archived_at IS NULL AND erasure_status = 'active' LIMIT 1").bind(personId).first();
    if (!person) return notFound();
    if (request.method === "GET") {
      const result = await env.DB.prepare([
        "SELECT sl.id, sl.survey_mode AS surveyMode, sl.expires_at AS expiresAt,",
        "sl.max_submissions AS maxSubmissions, sl.created_at AS createdAt, sl.revoked_at AS revokedAt,",
        "(SELECT COUNT(*) FROM survey_submissions ss WHERE ss.share_link_id = sl.id) AS submissionCount",
        "FROM share_links sl WHERE sl.person_id = ? ORDER BY sl.created_at DESC, sl.id DESC LIMIT 50",
      ].join(" ")).bind(personId).all();
      return json({ ok: true, shareLinks: result.results || [] });
    }
    if (!isSameOriginMutation(request, url)) return json({ ok: false, error: "cross_origin_request_blocked" }, 403);
    const parsed = await readJsonBody(request, 4096);
    if (!parsed.ok) return json({ ok: false, error: parsed.error }, parsed.status);
    const body = parsed.value;
    const allowedKeys = new Set(["surveyMode", "expiresInDays", "maxSubmissions"]);
    if (Object.keys(body).some((key) => !allowedKeys.has(key))) return json({ ok: false, error: "unsupported_share_link_field" }, 400);
    const surveyMode = body.surveyMode === undefined ? "deep" : body.surveyMode;
    if (!["quick", "deep"].includes(surveyMode)) return json({ ok: false, error: "invalid_share_survey_mode" }, 400);
    const expiresInDays = body.expiresInDays === undefined ? 30 : body.expiresInDays;
    if (expiresInDays !== null && (!Number.isInteger(expiresInDays) || expiresInDays < 1 || expiresInDays > 365)) {
      return json({ ok: false, error: "invalid_share_expiry_days" }, 400);
    }
    const maxSubmissions = body.maxSubmissions === undefined ? 1 : body.maxSubmissions;
    if (!Number.isInteger(maxSubmissions) || maxSubmissions < 1 || maxSubmissions > 100) {
      return json({ ok: false, error: "invalid_share_submission_limit" }, 400);
    }
    if (!await consumeWriteLimit(env.DB, admin.id)) return json({ ok: false, error: "write_rate_limit_exceeded" }, 429);
    const token = createShareToken();
    const tokenHash = await hashShareToken(token);
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const expiresAt = expiresInDays === null ? null : new Date(Date.parse(now) + expiresInDays * 86400000).toISOString();
    const details = JSON.stringify({ shareLinkId: id, surveyMode, expiresAt, maxSubmissions, permission: "survey_only" });
    await env.DB.batch([
      env.DB.prepare([
        "INSERT INTO share_links (id, person_id, token_hash, permission, survey_mode, expires_at, max_submissions, created_by, created_at)",
        "VALUES (?, ?, ?, 'survey_only', ?, ?, ?, ?, ?)",
      ].join(" ")).bind(id, personId, tokenHash, surveyMode, expiresAt, maxSubmissions, admin.id, now),
      env.DB.prepare("INSERT INTO audit_log (id, actor_id, action, target_type, target_id, details_json, created_at) VALUES (?, ?, 'share_link.create', 'person', ?, ?, ?)")
        .bind(crypto.randomUUID(), admin.id, personId, details, now),
    ]);
    // Return raw token only once to the Owner; never persist it or its hash in logs/audit.
    return json({ ok: true, shareLink: { id, surveyMode, expiresAt, maxSubmissions, createdAt: now, revokedAt: null, submissionCount: 0 }, path: "/s/" + token }, 201);
  } catch (error) {
    if (String(error?.message || "").includes("person erasure is pending")) return json({ ok: false, error: "person_erasure_in_progress" }, 409);
    return json({ ok: false, error: "database_write_failed" }, 503);
  }
}

function isShareToken(value) {
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
}

function isShareAvailable(link, now) {
  if (!link || link.revokedAt || link.archivedAt || link.erasureStatus !== "active") return false;
  if (link.expiresAt && Date.parse(link.expiresAt) <= Date.parse(now)) return false;
  if (!["quick", "deep"].includes(link.surveyMode)) return false;
  return Number(link.submissionCount || 0) < Number(link.maxSubmissions || 1);
}

async function readPublicShareContext(DB, tokenHash) {
  return DB.prepare([
    "SELECT sl.id, sl.survey_mode AS surveyMode, sl.permission,",
    "sl.expires_at AS expiresAt, sl.revoked_at AS revokedAt,",
    "sl.max_submissions AS maxSubmissions,",
    "p.archived_at AS archivedAt, p.erasure_status AS erasureStatus,",
    "(SELECT COUNT(*) FROM survey_submissions ss WHERE ss.share_link_id = sl.id) AS submissionCount",
    "FROM share_links sl JOIN people p ON p.id = sl.person_id",
    "WHERE sl.token_hash = ? LIMIT 1",
  ].join(" ")).bind(tokenHash).first();
}

function validatePublicSurveyAnswers(mode, answers) {
  if (!answers || typeof answers !== "object" || Array.isArray(answers)) {
    return { ok: false, error: "invalid_survey_answers" };
  }
  const questions = getSurveyQuestions(mode);
  const questionMap = new Map(questions.map((question) => [question.id, question]));
  const keys = Object.keys(answers);
  if (keys.length > questions.length || keys.some((key) => !questionMap.has(key))) {
    return { ok: false, error: "survey_answer_contains_unknown_question" };
  }

  const normalized = Object.create(null);
  for (const key of keys) {
    const question = questionMap.get(key);
    const value = answers[key];
    if (value === null || value === undefined) continue;

    if (question.type === "single") {
      if (value === "") continue;
      if (typeof value !== "string" || !question.options.includes(value)) {
        return { ok: false, error: "invalid_single_choice_answer" };
      }
      normalized[key] = value;
      continue;
    }

    if (question.type === "multi") {
      if (!Array.isArray(value) || value.length > question.maxSelect ||
          value.some((item) => typeof item !== "string" || !question.options.includes(item)) ||
          new Set(value).size !== value.length) {
        return { ok: false, error: "invalid_multiple_choice_answer" };
      }
      if (value.length) normalized[key] = value;
      continue;
    }

    if (question.type === "scale") {
      if (!Number.isInteger(value) || value < 1 || value > 5) {
        return { ok: false, error: "invalid_scale_answer" };
      }
      normalized[key] = value;
      continue;
    }

    if (question.type === "textarea" || question.type === "text") {
      const maximum = Number(question.maxLength) || 400;
      if (typeof value !== "string" || value.length > maximum) {
        return { ok: false, error: "invalid_text_answer" };
      }
      if (value.trim()) normalized[key] = value;
      continue;
    }

    return { ok: false, error: "unsupported_survey_question_type" };
  }

  for (const question of questions) {
    if (question.required && (typeof normalized[question.id] !== "string" ||
        !normalized[question.id].trim())) {
      return { ok: false, error: "required_survey_answer_missing" };
    }
  }
  return { ok: true, answers: normalized };
}

async function handlePublicShareApi(request, env, token) {
  if (!isShareToken(token)) return notFound();
  if (request.method !== "GET" && request.method !== "POST") {
    return json({ ok: false, error: "method_not_allowed" }, 405, { Allow: "GET, POST" });
  }

  try {
    const tokenHash = await hashShareToken(token);
    const now = new Date().toISOString();
    const link = await readPublicShareContext(env.DB, tokenHash);
    if (!link || !["survey_only", "survey_and_initial_result"].includes(link.permission)) return notFound();
    if (!isShareAvailable(link, now)) {
      return json({ ok: false, error: "share_link_unavailable" }, 410);
    }

    if (request.method === "GET") {
      const chapters = getSurveyChapters(link.surveyMode);
      const questions = chapters.reduce((items, chapter) => items.concat(chapter.questions), []);
      return json({
        ok: true,
        surveyMode: link.surveyMode,
        questionCount: questions.length,
        requiredCount: questions.filter((question) => question.required).length,
        chapters,
      });
    }

    const url = new URL(request.url);
    if (!isSameOriginMutation(request, url)) {
      return json({ ok: false, error: "cross_origin_request_blocked" }, 403);
    }
    const body = await readJsonBody(request, 96 * 1024);
    if (!body.ok) return json({ ok: false, error: body.error }, body.status);
    if (Object.keys(body.value).some((key) => key !== "answers")) {
      return json({ ok: false, error: "unsupported_survey_submission_field" }, 400);
    }
    const validated = validatePublicSurveyAnswers(link.surveyMode, body.value.answers);
    if (!validated.ok) return json({ ok: false, error: validated.error }, 400);

    const submittedAt = new Date().toISOString();
    const answersJson = JSON.stringify({
      tool: "soulprint",
      version: QUESTION_BANK_VERSION,
      mode: link.surveyMode,
      exportedAt: submittedAt,
      answers: validated.answers,
    });
    // A single conditional INSERT is the final authority for max_submissions.
    // Even concurrent requests must re-check the quota inside the write statement.
    const result = await env.DB.prepare([
      "INSERT INTO survey_submissions (id, share_link_id, answers_json, submitted_at)",
      "SELECT ?, sl.id, ?, ? FROM share_links sl",
      "JOIN people p ON p.id = sl.person_id",
      "WHERE sl.token_hash = ? AND sl.permission IN ('survey_only','survey_and_initial_result')",
      "AND sl.revoked_at IS NULL AND (sl.expires_at IS NULL OR sl.expires_at > ?)",
      "AND p.archived_at IS NULL AND p.erasure_status = 'active'",
      "AND (SELECT COUNT(*) FROM survey_submissions ss WHERE ss.share_link_id = sl.id) < sl.max_submissions",
    ].join(" ")).bind(
      crypto.randomUUID(), answersJson, submittedAt, tokenHash, submittedAt,
    ).run();

    if (Number(result?.meta?.changes || 0) !== 1) {
      return json({ ok: false, error: "share_link_unavailable" }, 410);
    }
    return json({ ok: true, submittedAt }, 201);
  } catch (error) {
    if (String(error?.message || "").includes("person erasure is pending")) {
      return json({ ok: false, error: "share_link_unavailable" }, 410);
    }
    return json({ ok: false, error: "survey_submission_unavailable" }, 503);
  }
}


function parseStoredSurvey(row) {
  if (!row) return null;
  try {
    const stored = JSON.parse(row.answersJson);
    if (!stored || !stored.answers || typeof stored.answers !== "object" || Array.isArray(stored.answers)) return null;
    if (!["quick", "deep"].includes(row.surveyMode)) return null;
    return {
      id: row.id,
      shareLinkId: row.shareLinkId,
      surveyMode: row.surveyMode,
      submittedAt: row.submittedAt,
      answers: stored.answers,
    };
  } catch {
    return null;
  }
}

async function loadPersonGenerationStatus(env, personId) {
  const person = await env.DB.prepare([
    "SELECT id, display_name AS displayName, archived_at AS archivedAt,",
    "erasure_status AS erasureStatus",
    "FROM people WHERE id = ? LIMIT 1",
  ].join(" ")).bind(personId).first();
  if (!person) return null;

  const [surveyRow, speakerResult, profileRow] = await Promise.all([
    env.DB.prepare([
      "SELECT ss.id, ss.answers_json AS answersJson, ss.submitted_at AS submittedAt,",
      "ss.share_link_id AS shareLinkId, sl.survey_mode AS surveyMode",
      "FROM survey_submissions ss JOIN share_links sl ON sl.id = ss.share_link_id",
      "WHERE sl.person_id = ? ORDER BY ss.submitted_at DESC, ss.id DESC LIMIT 1",
    ].join(" ")).bind(personId).first(),
    env.DB.prepare([
      "SELECT trim(e.speaker) AS speaker, COUNT(*) AS evidenceCount",
      "FROM evidence_items e",
      "WHERE e.person_id = ? AND e.source_type = 'chat_text'",
      "AND e.verification_state IN ('verified','corrected') AND e.deleted_at IS NULL",
      "AND length(trim(e.speaker)) > 0",
      "GROUP BY trim(e.speaker) ORDER BY evidenceCount DESC, speaker COLLATE NOCASE ASC LIMIT 40",
    ].join(" ")).bind(personId).all(),
    env.DB.prepare([
      "SELECT pp.id AS profileId, pp.title AS profileTitle,",
      "pp.current_revision_id AS currentRevisionId, pp.updated_at AS profileUpdatedAt,",
      "pr.revision_number AS revisionNumber, pr.change_kind AS changeKind,",
      "pr.portrait_style AS portraitStyle, pr.created_at AS revisionCreatedAt,",
      "pr.result_json AS resultJson",
      "FROM persona_profiles pp LEFT JOIN persona_revisions pr ON pr.id = pp.current_revision_id",
      "WHERE pp.person_id = ? AND pp.archived_at IS NULL",
      "ORDER BY pp.updated_at DESC, pp.id DESC LIMIT 1",
    ].join(" ")).bind(personId).first(),
  ]);

  const survey = parseStoredSurvey(surveyRow);
  let surveyValidation = null;
  if (survey) {
    surveyValidation = validateSurveyForGeneration(survey.surveyMode, survey.answers);
  }
  let currentSkill = null;
  if (profileRow?.profileId && profileRow.resultJson) {
    try {
      currentSkill = {
        profileId: profileRow.profileId,
        title: profileRow.profileTitle,
        revisionId: profileRow.currentRevisionId,
        revisionNumber: Number(profileRow.revisionNumber) || null,
        changeKind: profileRow.changeKind || null,
        portraitStyle: profileRow.portraitStyle || "faithful",
        updatedAt: profileRow.revisionCreatedAt || profileRow.profileUpdatedAt,
        result: JSON.parse(profileRow.resultJson),
      };
    } catch {
      currentSkill = null;
    }
  }

  return {
    person,
    ai: personaAIStatus(env),
    survey: survey ? {
      id: survey.id,
      surveyMode: survey.surveyMode,
      submittedAt: survey.submittedAt,
      answeredCount: countSurveyAnswers(survey.surveyMode, survey.answers),
      questionCount: getSurveyQuestions(survey.surveyMode).length,
      validation: surveyValidation,
    } : null,
    speakerStats: (speakerResult.results || []).map((row) => ({
      speaker: String(row.speaker || "").trim(),
      evidenceCount: Number(row.evidenceCount) || 0,
    })),
    currentSkill,
  };
}

function safeEvidenceProvenance(value) {
  let source = {};
  try { source = JSON.parse(value || "{}"); } catch { source = {}; }
  const fields = [
    "filename", "fileId", "sha256", "extractor", "format",
    "recordIndex", "paragraphIndex", "chunkIndex", "lineStart", "lineEnd",
    "charStart", "charEnd", "offsetSpace",
  ];
  const output = {};
  for (const field of fields) {
    const item = source[field];
    if (typeof item === "string") output[field] = item.slice(0, field === "filename" ? 255 : 160);
    else if (Number.isSafeInteger(item) && item >= 0) output[field] = item;
  }
  return output;
}

async function handlePersonGeneration(request, env, admin, url, personId) {
  if (admin.role !== "owner") return json({ ok: false, error: "owner_required" }, 403);
  if (request.method !== "GET" && request.method !== "POST") {
    return json({ ok: false, error: "method_not_allowed" }, 405, { Allow: "GET, POST" });
  }
  try {
    const status = await loadPersonGenerationStatus(env, personId);
    if (!status) return notFound();

    if (request.method === "GET") {
      return json({
        ok: true,
        ai: status.ai,
        person: {
          id: status.person.id,
          displayName: status.person.displayName,
          archivedAt: status.person.archivedAt,
          erasureStatus: status.person.erasureStatus,
        },
        survey: status.survey,
        speakerStats: status.speakerStats,
        currentSkill: status.currentSkill,
      });
    }

    if (!isSameOriginMutation(request, url)) {
      return json({ ok: false, error: "cross_origin_request_blocked" }, 403);
    }
    if (status.person.archivedAt || status.person.erasureStatus !== "active") {
      return json({ ok: false, error: "person_not_available_for_generation" }, 409);
    }

    const parsed = await readJsonBody(request, 4096);
    if (!parsed.ok) return json({ ok: false, error: parsed.error }, parsed.status);
    const body = parsed.value;
    const allowed = new Set(["targetSpeaker", "portraitStyle"]);
    if (Object.keys(body).some((key) => !allowed.has(key))) {
      return json({ ok: false, error: "unsupported_persona_generation_field" }, 400);
    }
    const targetSpeaker = typeof body.targetSpeaker === "string" ? body.targetSpeaker.trim() : "";
    const portraitStyle = body.portraitStyle === undefined ? "faithful" : body.portraitStyle;
    if (!targetSpeaker || targetSpeaker.length > 120) {
      return json({ ok: false, error: "target_speaker_required" }, 400);
    }
    if (!["faithful", "soft", "drama"].includes(portraitStyle)) {
      return json({ ok: false, error: "invalid_portrait_style" }, 400);
    }
    if (!status.survey) return json({ ok: false, error: "survey_submission_required" }, 409);
    if (!status.survey.validation?.ok) {
      return json({
        ok: false,
        error: "survey_answers_insufficient",
        validationErrors: status.survey.validation?.errors || [],
      }, 409);
    }
    const speaker = status.speakerStats.find((item) =>
      item.speaker.toLocaleLowerCase() === targetSpeaker.toLocaleLowerCase()
    );
    if (!speaker) return json({ ok: false, error: "target_speaker_not_found" }, 400);
    if (!status.ai.configured) return json({ ok: false, error: "ai_not_configured" }, 503);
    if (!await consumeWriteLimit(env.DB, admin.id)) {
      return json({ ok: false, error: "write_rate_limit_exceeded" }, 429);
    }

    const evidenceResult = await env.DB.prepare([
      "SELECT e.id, e.speaker, e.excerpt, e.occurred_at AS occurredAt,",
      "e.verification_state AS verificationState, e.current_revision_number AS revisionNumber,",
      "e.provenance_json AS provenanceJson, e.created_at AS createdAt",
      "FROM evidence_items e JOIN people p ON p.id = e.person_id",
      "WHERE e.person_id = ? AND e.source_type = 'chat_text'",
      "AND e.verification_state IN ('verified','corrected') AND e.deleted_at IS NULL",
      "AND lower(trim(e.speaker)) = lower(?)",
      "AND p.archived_at IS NULL AND p.erasure_status = 'active'",
      "ORDER BY e.created_at DESC, e.id DESC LIMIT 60",
    ].join(" ")).bind(personId, targetSpeaker).all();
    const evidenceRows = (evidenceResult.results || []).slice().reverse();
    if (!evidenceRows.length) {
      return json({ ok: false, error: "verified_chat_evidence_required" }, 409);
    }

    const modelEvidence = [];
    const manifestEvidence = [];
    let characterBudget = 48000;
    for (const row of evidenceRows) {
      if (characterBudget <= 0) break;
      const excerpt = String(row.excerpt || "").trim();
      if (!excerpt) continue;
      const safeExcerpt = excerpt.slice(0, Math.min(2400, characterBudget));
      characterBudget -= safeExcerpt.length;
      modelEvidence.push({
        speaker: String(row.speaker || "").trim(),
        occurredAt: row.occurredAt || null,
        excerpt: safeExcerpt,
      });
      manifestEvidence.push({
        evidenceId: row.id,
        revisionNumber: Number(row.revisionNumber) || 1,
        verificationState: row.verificationState,
        speaker: String(row.speaker || "").trim(),
        occurredAt: row.occurredAt || null,
        provenance: safeEvidenceProvenance(row.provenanceJson),
      });
    }
    if (!modelEvidence.length) {
      return json({ ok: false, error: "verified_chat_evidence_required" }, 409);
    }

    const submissionRow = await env.DB.prepare([
      "SELECT ss.id, ss.share_link_id AS shareLinkId, ss.answers_json AS answersJson,",
      "ss.submitted_at AS submittedAt, sl.survey_mode AS surveyMode",
      "FROM survey_submissions ss JOIN share_links sl ON sl.id = ss.share_link_id",
      "WHERE ss.id = ? AND sl.person_id = ? LIMIT 1",
    ].join(" ")).bind(status.survey.id, personId).first();
    const survey = parseStoredSurvey(submissionRow);
    if (!survey) return json({ ok: false, error: "survey_submission_unavailable" }, 409);
    const validation = validateSurveyForGeneration(survey.surveyMode, survey.answers);
    if (!validation.ok) {
      return json({ ok: false, error: "survey_answers_insufficient", validationErrors: validation.errors }, 409);
    }

    const generated = await generatePersonaResult({
      env,
      mode: survey.surveyMode,
      answers: survey.answers,
      evidence: modelEvidence,
      targetSpeaker,
      portraitStyle,
    });

    const now = new Date().toISOString();
    const candidateProfileId = crypto.randomUUID();
    await env.DB.prepare([
      "INSERT INTO persona_profiles (id, person_id, title, created_at, updated_at)",
      "SELECT ?, ?, '默认人格档案', ?, ?",
      "WHERE EXISTS (SELECT 1 FROM people WHERE id = ? AND archived_at IS NULL AND erasure_status = 'active')",
      "AND NOT EXISTS (SELECT 1 FROM persona_profiles WHERE person_id = ? AND archived_at IS NULL)",
    ].join(" ")).bind(
      candidateProfileId, personId, now, now, personId, personId,
    ).run();

    const profile = await env.DB.prepare([
      "SELECT id, current_revision_id AS currentRevisionId",
      "FROM persona_profiles WHERE person_id = ? AND archived_at IS NULL",
      "ORDER BY updated_at DESC, id DESC LIMIT 1",
    ].join(" ")).bind(personId).first();
    if (!profile) return json({ ok: false, error: "person_not_available_for_generation" }, 409);

    const revisionId = crypto.randomUUID();
    const auditId = crypto.randomUUID();
    const resultJson = JSON.stringify(generated.result);
    const evidenceManifest = {
      version: 1,
      surveySubmission: {
        submissionId: survey.id,
        shareLinkId: survey.shareLinkId,
        surveyMode: survey.surveyMode,
        submittedAt: survey.submittedAt,
        answeredCount: validation.answered,
      },
      targetSpeaker,
      chatEvidence: manifestEvidence,
    };
    const details = {
      profileId: profile.id,
      revisionId,
      surveySubmissionId: survey.id,
      chatEvidenceCount: manifestEvidence.length,
      provider: generated.provider,
      model: generated.model,
      portraitStyle,
    };
    const changeKind = profile.currentRevisionId ? "regenerate" : "initial";
    const batch = await env.DB.batch([
      env.DB.prepare([
        "INSERT INTO persona_revisions (id, profile_id, revision_number, change_kind, summary,",
        "portrait_style, full_prompt, compact_prompt, samples_json, result_json, evidence_manifest_json, created_by, created_at)",
        "SELECT ?, pp.id,",
        "(SELECT COALESCE(MAX(revision_number), 0) + 1 FROM persona_revisions WHERE profile_id = pp.id),",
        "?, ?, ?, ?, ?, ?, ?, ?, ?, ?",
        "FROM persona_profiles pp JOIN people p ON p.id = pp.person_id",
        "WHERE pp.id = ? AND pp.person_id = ? AND pp.archived_at IS NULL",
        "AND p.archived_at IS NULL AND p.erasure_status = 'active'",
      ].join(" ")).bind(
        revisionId, changeKind, generated.result.tagline || "", portraitStyle,
        generated.result.system_prompt, generated.result.compact_prompt,
        JSON.stringify(generated.result.voice_samples || []), resultJson,
        JSON.stringify(evidenceManifest), admin.id, now, profile.id, personId,
      ),
      env.DB.prepare([
        "UPDATE persona_profiles SET title = ?, current_revision_id = ?, updated_at = ?",
        "WHERE id = ? AND person_id = ? AND archived_at IS NULL",
        "AND EXISTS (SELECT 1 FROM people WHERE id = ? AND archived_at IS NULL AND erasure_status = 'active')",
        "AND EXISTS (SELECT 1 FROM persona_revisions WHERE id = ? AND profile_id = persona_profiles.id)",
      ].join(" ")).bind(
        generated.result.name || "默认人格档案", revisionId, now,
        profile.id, personId, personId, revisionId,
      ),
      env.DB.prepare([
        "INSERT INTO audit_log (id, actor_id, action, target_type, target_id, details_json, created_at)",
        "SELECT ?, ?, 'persona.generate', 'person', ?, ?, ?",
        "WHERE EXISTS (SELECT 1 FROM persona_revisions WHERE id = ?)",
        "AND EXISTS (SELECT 1 FROM people WHERE id = ? AND archived_at IS NULL AND erasure_status = 'active')",
      ].join(" ")).bind(
        auditId, admin.id, personId, JSON.stringify(details), now, revisionId, personId,
      ),
    ]);
    if (Number(batch?.[0]?.meta?.changes || 0) !== 1) {
      return json({ ok: false, error: "person_not_available_for_generation" }, 409);
    }

    const revision = await env.DB.prepare(
      "SELECT revision_number AS revisionNumber FROM persona_revisions WHERE id = ? LIMIT 1",
    ).bind(revisionId).first();
    return json({
      ok: true,
      warning: generated.warning || "",
      provider: generated.provider,
      model: generated.model,
      evidenceCount: manifestEvidence.length,
      revisionNumber: Number(revision?.revisionNumber) || null,
      skill: generated.result,
    }, 201);
  } catch (error) {
    if (error instanceof PersonaGenerationError) {
      return json({ ok: false, error: error.code, ...(error.details || {}) }, error.status);
    }
    if (String(error?.message || "").includes("person erasure is pending")) {
      return json({ ok: false, error: "person_not_available_for_generation" }, 409);
    }
    return json({ ok: false, error: "persona_generation_unavailable" }, 503);
  }
}

async function handlePersonSubmissions(request, env, admin, personId) {
  if (admin.role !== "owner") return json({ ok: false, error: "owner_required" }, 403);
  if (request.method !== "GET") return json({ ok: false, error: "method_not_allowed" }, 405, { Allow: "GET" });
  try {
    const person = await env.DB.prepare(
      "SELECT id, erasure_status AS erasureStatus FROM people WHERE id = ? LIMIT 1",
    ).bind(personId).first();
    if (!person) return notFound();
    if (person.erasureStatus === "pending") {
      return json({ ok: false, error: "person_erasure_in_progress" }, 409);
    }
    const result = await env.DB.prepare([
      "SELECT ss.id, ss.answers_json AS answersJson, ss.submitted_at AS submittedAt,",
      "sl.survey_mode AS surveyMode",
      "FROM survey_submissions ss JOIN share_links sl ON sl.id = ss.share_link_id",
      "WHERE sl.person_id = ? ORDER BY ss.submitted_at DESC, ss.id DESC LIMIT 50",
    ].join(" ")).bind(personId).all();
    const submissions = (result.results || []).map((row) => {
      const parsed = JSON.parse(row.answersJson);
      return {
        id: row.id,
        surveyMode: row.surveyMode,
        submittedAt: row.submittedAt,
        answers: parsed && parsed.answers && typeof parsed.answers === "object" ? parsed.answers : {},
      };
    });
    const labels = {
      quick: getSurveyQuestions("quick").map((question) => ({ id: question.id, label: question.label })),
      deep: getSurveyQuestions("deep").map((question) => ({ id: question.id, label: question.label })),
    };
    return json({ ok: true, submissions, questionLabels: labels });
  } catch {
    return json({ ok: false, error: "survey_submissions_unavailable" }, 503);
  }
}

const SHARE_PAGE_HEADERS = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "X-Robots-Tag": "noindex, nofollow",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
};

function serveShareAsset(body, contentType, request) {
  const headers = new Headers(SHARE_PAGE_HEADERS);
  headers.set("Content-Type", contentType);
  if (request.method === "HEAD") return new Response(null, { status: 200, headers });
  return new Response(body, { status: 200, headers });
}

async function handlePersonShareRevoke(request, env, admin, url, personId, shareId) {
  if (admin.role !== "owner") return json({ ok: false, error: "owner_required" }, 403);
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405, { Allow: "POST" });
  if (!isSameOriginMutation(request, url)) return json({ ok: false, error: "cross_origin_request_blocked" }, 403);
  try {
    const person = await env.DB.prepare("SELECT id FROM people WHERE id = ? AND archived_at IS NULL AND erasure_status = 'active' LIMIT 1").bind(personId).first();
    if (!person) return notFound();
    const link = await env.DB.prepare("SELECT id, revoked_at AS revokedAt FROM share_links WHERE id = ? AND person_id = ? LIMIT 1").bind(shareId, personId).first();
    if (!link) return notFound();
    if (link.revokedAt) return json({ ok: false, error: "share_link_already_revoked" }, 409);
    if (!await consumeWriteLimit(env.DB, admin.id)) return json({ ok: false, error: "write_rate_limit_exceeded" }, 429);
    const now = new Date().toISOString();
    const batch = await env.DB.batch([
      env.DB.prepare("UPDATE share_links SET revoked_at = ? WHERE id = ? AND person_id = ? AND revoked_at IS NULL").bind(now, shareId, personId),
      env.DB.prepare([
        "INSERT INTO audit_log (id, actor_id, action, target_type, target_id, details_json, created_at)",
        "SELECT ?, ?, 'share_link.revoke', 'person', ?, ?, ?",
        "WHERE EXISTS (SELECT 1 FROM share_links WHERE id = ? AND person_id = ? AND revoked_at = ?)",
      ].join(" ")).bind(crypto.randomUUID(), admin.id, personId, JSON.stringify({ shareLinkId: shareId }), now, shareId, personId, now),
    ]);
    if (Number(batch?.[0]?.meta?.changes || 0) !== 1) return json({ ok: false, error: "share_link_changed_concurrently" }, 409);
    return json({ ok: true, revokedAt: now });
  } catch (error) {
    if (String(error?.message || "").includes("person erasure is pending")) return json({ ok: false, error: "person_erasure_in_progress" }, 409);
    return json({ ok: false, error: "database_write_failed" }, 503);
  }
}

async function handlePersonImports(request, env, admin, url, personId) {
  if (request.method !== "GET" && request.method !== "POST") {
    return json({ ok: false, error: "method_not_allowed" }, 405, { Allow: "GET, POST" });
  }

  try {
    const person = await env.DB.prepare(
      "SELECT id FROM people WHERE id = ? AND archived_at IS NULL AND erasure_status = 'active' LIMIT 1",
    ).bind(personId).first();
    if (!person) return notFound();

    if (request.method === "GET") {
      const rawLimit = url.searchParams.get("limit");
      const limit = rawLimit === null ? 25 : Number(rawLimit);
      if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
        return json({ ok: false, error: "import_job_limit_must_be_1_to_50" }, 400);
      }
      const sql = [
        "SELECT j.id, j.status, j.attempts, j.max_attempts AS maxAttempts,",
        "j.error_code AS errorCode, j.created_at AS createdAt,",
        "j.available_at AS availableAt, j.started_at AS startedAt,",
        "j.lease_expires_at AS leaseExpiresAt, j.completed_at AS completedAt,",
        "j.updated_at AS updatedAt,",
        "SUM(CASE WHEN f.deleted_at IS NULL THEN 1 ELSE 0 END) AS fileCount,",
        "SUM(CASE WHEN f.deleted_at IS NULL AND f.upload_status IN ('pending_upload','failed') THEN 1 ELSE 0 END) AS pendingUploadCount,",
        "SUM(CASE WHEN f.deleted_at IS NOT NULL THEN 1 ELSE 0 END) AS deletedFileCount,",
        "COALESCE(SUM(CASE WHEN f.deleted_at IS NULL THEN f.size_bytes ELSE 0 END), 0) AS totalBytes",
        "FROM ingestion_jobs j",
        "LEFT JOIN ingestion_file_manifest f ON f.job_id = j.id",
        "WHERE j.person_id = ? AND j.job_type = 'import'",
        "GROUP BY j.id ORDER BY j.created_at DESC, j.id DESC LIMIT ?",
      ].join(" ");
      const [result, filesResult] = await Promise.all([
        env.DB.prepare(sql).bind(personId, limit).all(),
        env.DB.prepare([
          "SELECT f.id, f.job_id AS jobId, f.source_kind AS sourceKind,",
          "f.original_filename AS originalFilename, f.content_type AS contentType,",
          "f.size_bytes AS sizeBytes, f.sha256, f.upload_status AS uploadStatus,",
          "f.deletion_status AS deletionStatus, f.delete_error_code AS deletionErrorCode,",
          "f.delete_available_at AS deletionRetryAt, f.deleted_at AS deletedAt,",
          "f.created_at AS createdAt, f.uploaded_at AS uploadedAt",
          "FROM ingestion_file_manifest f",
          "WHERE f.person_id = ?",
          "ORDER BY f.created_at DESC, f.id DESC LIMIT ?",
        ].join(" ")).bind(personId, limit * 10).all(),
      ]);
      return json({
        ok: true,
        jobs: result.results || [],
        files: filesResult.results || [],
        limit,
      });
    }

    if (!isSameOriginMutation(request, url)) {
      return json({ ok: false, error: "cross_origin_request_blocked" }, 403);
    }
    const parsed = await readJsonBody(request, 8192);
    if (!parsed.ok) return json({ ok: false, error: parsed.error }, parsed.status);
    const validated = validateImportManifestRequest(parsed.value);
    if (!validated.ok) return json({ ok: false, error: validated.error }, 400);
    const manifest = validated.value;
    const fingerprintBytes = new Uint8Array(await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(JSON.stringify(manifest)),
    ));
    const requestSha256 = Array.from(fingerprintBytes, (byte) =>
      byte.toString(16).padStart(2, "0")).join("");

    const existingSql = [
      "SELECT id, status, attempts, max_attempts AS maxAttempts, request_sha256 AS requestSha256,",
      "created_at AS createdAt, updated_at AS updatedAt",
      "FROM ingestion_jobs",
      "WHERE person_id = ? AND job_type = 'import' AND idempotency_key = ? LIMIT 1",
    ].join(" ");
    const existingJob = await env.DB.prepare(existingSql)
      .bind(personId, manifest.idempotencyKey).first();

    if (existingJob) {
      if (existingJob.requestSha256 && existingJob.requestSha256 !== requestSha256) {
        return json({ ok: false, error: "idempotency_key_reused_with_different_manifest" }, 409);
      }
      const existingFilesSql = [
        "SELECT id, source_kind AS sourceKind, original_filename AS originalFilename,",
        "content_type AS contentType, size_bytes AS sizeBytes, sha256,",
        "object_key AS objectKey, upload_status AS uploadStatus",
        "FROM ingestion_file_manifest WHERE job_id = ? AND deleted_at IS NULL",
        "ORDER BY created_at, id",
      ].join(" ");
      const existingFiles = await env.DB.prepare(existingFilesSql).bind(existingJob.id).all();
      return json({
        ok: true,
        idempotent: true,
        job: existingJob,
        files: existingFiles.results || [],
      });
    }

    const duplicateSql = [
      "SELECT id, job_id AS jobId, original_filename AS originalFilename",
      "FROM ingestion_file_manifest",
      "WHERE person_id = ? AND sha256 = ? AND deleted_at IS NULL LIMIT 1",
    ].join(" ");
    for (const file of manifest.files) {
      const duplicate = await env.DB.prepare(duplicateSql).bind(personId, file.sha256).first();
      if (duplicate) {
        return json({ ok: false, error: "duplicate_import_file", duplicate }, 409);
      }
    }

    if (!await consumeWriteLimit(env.DB, admin.id)) {
      return json({ ok: false, error: "write_rate_limit_exceeded" }, 429);
    }

    const now = new Date().toISOString();
    const jobId = crypto.randomUUID();
    const files = manifest.files.map((file) => {
      const id = crypto.randomUUID();
      return {
        id,
        personId,
        jobId,
        ...file,
        origin: "manual_upload",
        objectKey: createImportObjectKey(personId, id, file.sha256),
        uploadStatus: "pending_upload",
        createdAt: now,
      };
    });
    const totalBytes = files.reduce((sum, item) => sum + item.sizeBytes, 0);

    const statements = [
      env.DB.prepare([
        "INSERT INTO ingestion_jobs (",
        "id, person_id, job_type, status, input_object_ids_json, result_json,",
        "error_code, attempts, created_by, created_at, updated_at, completed_at,",
        "idempotency_key, request_sha256, max_attempts, available_at",
        ") VALUES (?, ?, 'import', 'queued', '[]', NULL, NULL, 0, ?, ?, ?, NULL, ?, ?, 3, ?)",
      ].join(" ")).bind(jobId, personId, admin.id, now, now, manifest.idempotencyKey, requestSha256, now),
      ...files.map((file) => env.DB.prepare([
        "INSERT INTO ingestion_file_manifest (",
        "id, person_id, job_id, source_kind, origin, original_filename,",
        "content_type, size_bytes, sha256, object_key, upload_status,",
        "created_by, created_at",
        ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_upload', ?, ?)",
      ].join(" ")).bind(
        file.id, file.personId, file.jobId, file.sourceKind, file.origin,
        file.originalFilename, file.contentType, file.sizeBytes, file.sha256,
        file.objectKey, admin.id, now,
      )),
      env.DB.prepare(
        "INSERT INTO ingestion_job_events (id, job_id, event_type, details_json, created_by, created_at) VALUES (?, ?, 'created', ?, ?, ?)",
      ).bind(
        crypto.randomUUID(), jobId,
        JSON.stringify({ fileCount: files.length, totalBytes, uploadPending: files.length }),
        admin.id, now,
      ),
      env.DB.prepare(
        "INSERT INTO audit_log (id, actor_id, action, target_type, target_id, details_json, created_at) VALUES (?, ?, 'import.manifest.create', 'ingestion_job', ?, ?, ?)",
      ).bind(
        crypto.randomUUID(), admin.id, jobId,
        JSON.stringify({ personId, fileCount: files.length, totalBytes }),
        now,
      ),
    ];

    await env.DB.batch(statements);
    return json({
      ok: true,
      idempotent: false,
      job: {
        id: jobId,
        personId,
        status: "queued",
        attempts: 0,
        maxAttempts: 3,
        createdAt: now,
        updatedAt: now,
        fileCount: files.length,
        pendingUploadCount: files.length,
        totalBytes,
      },
      files,
      uploadEnabled: false,
    }, 201);
  } catch (error) {
    const message = String(error?.message || "");
    if (message.includes("idx_ingestion_manifest_person_sha_active") ||
        message.includes("idx_ingestion_jobs_idempotency")) {
      return json({ ok: false, error: "import_manifest_conflict" }, 409);
    }
    return json({ ok: false, error: "database_unavailable" }, 503);
  }
}


async function recoverExpiredImportJobs(DB, now = new Date().toISOString()) {
  const expiredResult = await DB.prepare([
    "SELECT id, person_id AS personId, attempts, max_attempts AS maxAttempts,",
    "lease_token AS leaseToken",
    "FROM ingestion_jobs",
    "WHERE job_type = 'import' AND status = 'running'",
    "AND EXISTS (SELECT 1 FROM people p WHERE p.id = ingestion_jobs.person_id AND p.erasure_status = 'active')",
    "AND lease_token IS NOT NULL AND lease_expires_at IS NOT NULL",
    "AND lease_expires_at <= ?",
    "ORDER BY lease_expires_at, id LIMIT ?",
  ].join(" ")).bind(now, IMPORT_RECOVERY_BATCH_SIZE).all();

  let recovered = 0;
  for (const row of expiredResult.results || []) {
    const attempts = Number(row.attempts) || 0;
    const maxAttempts = Number(row.maxAttempts) || 1;
    const retryable = attempts < maxAttempts;
    const nextStatus = retryable ? "queued" : "failed";
    const delayMs = retryable ? computeImportRetryDelayMs(Math.max(1, attempts)) : 0;
    const availableAt = new Date(Date.parse(now) + delayMs).toISOString();
    const errorCode = retryable ? "lease_expired" : "lease_expired_max_attempts";
    const eventType = retryable ? "retry_scheduled" : "processing_failed";
    const auditAction = retryable ? "ingestion.job.retry_scheduled" : "ingestion.job.failed";

    const batch = await DB.batch([
      DB.prepare([
        "UPDATE ingestion_jobs",
        "SET status = ?, available_at = ?, error_code = ?, last_error_at = ?,",
        "started_at = NULL, lease_expires_at = NULL, lease_token = NULL,",
        "updated_at = ?, completed_at = ?",
        "WHERE id = ? AND job_type = 'import' AND status = 'running'",
        "AND lease_token = ? AND lease_expires_at <= ?",
      ].join(" ")).bind(
        nextStatus, availableAt, errorCode, now, now,
        retryable ? null : now,
        row.id, row.leaseToken, now,
      ),
      DB.prepare([
        "INSERT INTO ingestion_job_events (id, job_id, event_type, details_json, created_by, created_at)",
        "SELECT ?, ?, ?, ?, NULL, ?",
        "WHERE EXISTS (SELECT 1 FROM ingestion_jobs WHERE id = ? AND status = ?",
        "AND lease_token IS NULL AND last_error_at = ?)",
      ].join(" ")).bind(
        crypto.randomUUID(), row.id, eventType,
        JSON.stringify({ reason: "lease_expired", attempts, maxAttempts, nextAvailableAt: availableAt }),
        now, row.id, nextStatus, now,
      ),
      DB.prepare([
        "INSERT INTO audit_log (id, actor_id, action, target_type, target_id, details_json, created_at)",
        "SELECT ?, NULL, ?, 'ingestion_job', ?, ?, ?",
        "WHERE EXISTS (SELECT 1 FROM ingestion_jobs WHERE id = ? AND status = ?",
        "AND lease_token IS NULL AND last_error_at = ?)",
      ].join(" ")).bind(
        crypto.randomUUID(), auditAction, row.id,
        JSON.stringify({ reason: "lease_expired", attempts, maxAttempts, nextStatus, availableAt }),
        now, row.id, nextStatus, now,
      ),
    ]);
    if (Number(batch?.[0]?.meta?.changes || 0) === 1) recovered += 1;
  }
  return recovered;
}

async function claimNextImportJob(DB, adminId, now = new Date().toISOString()) {
  const candidate = await DB.prepare([
    "SELECT j.id",
    "FROM ingestion_jobs j",
    "JOIN people p ON p.id = j.person_id AND p.archived_at IS NULL AND p.erasure_status = 'active'",
    "WHERE j.job_type = 'import' AND j.status = 'queued'",
    "AND j.available_at <= ? AND j.attempts < j.max_attempts",
    "AND EXISTS (SELECT 1 FROM ingestion_file_manifest f",
    "WHERE f.job_id = j.id AND f.deleted_at IS NULL)",
    "AND NOT EXISTS (SELECT 1 FROM ingestion_file_manifest f",
    "WHERE f.job_id = j.id AND f.deleted_at IS NULL AND f.upload_status != 'uploaded')",
    "ORDER BY j.available_at, j.created_at, j.id LIMIT 1",
  ].join(" ")).bind(now).first();

  if (!candidate?.id) return null;

  const leaseToken = crypto.randomUUID();
  const leaseExpiresAt = createImportLeaseExpiry(Date.parse(now));
  const batch = await DB.batch([
    DB.prepare([
      "UPDATE ingestion_jobs",
      "SET status = 'running', attempts = attempts + 1, started_at = ?,",
      "lease_expires_at = ?, lease_token = ?, updated_at = ?, error_code = NULL",
      "WHERE id = ? AND job_type = 'import' AND status = 'queued'",
      "AND available_at <= ? AND attempts < max_attempts",
      "AND EXISTS (SELECT 1 FROM people p WHERE p.id = ingestion_jobs.person_id AND p.archived_at IS NULL AND p.erasure_status = 'active')",
      "AND EXISTS (SELECT 1 FROM ingestion_file_manifest f WHERE f.job_id = ingestion_jobs.id AND f.deleted_at IS NULL)",
      "AND NOT EXISTS (SELECT 1 FROM ingestion_file_manifest f WHERE f.job_id = ingestion_jobs.id",
      "AND f.deleted_at IS NULL AND f.upload_status != 'uploaded')",
    ].join(" ")).bind(now, leaseExpiresAt, leaseToken, now, candidate.id, now),
    DB.prepare([
      "INSERT INTO ingestion_job_events (id, job_id, event_type, details_json, created_by, created_at)",
      "SELECT ?, ?, 'processing_started', ?, ?, ?",
      "WHERE EXISTS (SELECT 1 FROM ingestion_jobs WHERE id = ? AND status = 'running' AND lease_token = ?)",
    ].join(" ")).bind(
      crypto.randomUUID(), candidate.id,
      JSON.stringify({ leaseExpiresAt, leaseDurationMs: 10 * 60 * 1000 }),
      adminId, now, candidate.id, leaseToken,
    ),
    DB.prepare([
      "INSERT INTO audit_log (id, actor_id, action, target_type, target_id, details_json, created_at)",
      "SELECT ?, ?, 'ingestion.job.claim', 'ingestion_job', ?, ?, ?",
      "WHERE EXISTS (SELECT 1 FROM ingestion_jobs WHERE id = ? AND status = 'running' AND lease_token = ?)",
    ].join(" ")).bind(
      crypto.randomUUID(), adminId, candidate.id,
      JSON.stringify({ leaseExpiresAt }), now, candidate.id, leaseToken,
    ),
  ]);
  if (Number(batch?.[0]?.meta?.changes || 0) !== 1) return null;

  const job = await DB.prepare([
    "SELECT id, person_id AS personId, job_type AS jobType, status,",
    "attempts, max_attempts AS maxAttempts, lease_expires_at AS leaseExpiresAt,",
    "created_at AS createdAt, started_at AS startedAt",
    "FROM ingestion_jobs WHERE id = ? AND lease_token = ? LIMIT 1",
  ].join(" ")).bind(candidate.id, leaseToken).first();
  if (!job) return null;

  const files = await DB.prepare([
    "SELECT id, source_kind AS sourceKind, origin, original_filename AS originalFilename,",
    "content_type AS contentType, size_bytes AS sizeBytes, sha256,",
    "object_key AS objectKey, storage_object_id AS storageObjectId",
    "FROM ingestion_file_manifest WHERE job_id = ? AND deleted_at IS NULL",
    "ORDER BY created_at, id",
  ].join(" ")).bind(candidate.id).all();

  return {
    job,
    leaseToken,
    files: files.results || [],
  };
}

async function handleImportClaim(request, env, admin, url) {
  if (request.method !== "POST") {
    return json({ ok: false, error: "method_not_allowed" }, 405, { Allow: "POST" });
  }
  if (!isSameOriginMutation(request, url)) {
    return json({ ok: false, error: "cross_origin_request_blocked" }, 403);
  }

  try {
    const recovered = await recoverExpiredImportJobs(env.DB);
    if (!await consumeWriteLimit(env.DB, admin.id)) {
      return json({ ok: false, error: "write_rate_limit_exceeded" }, 429);
    }
    const claimed = await claimNextImportJob(env.DB, admin.id);
    return json({
      ok: true,
      job: claimed ? {
        ...claimed.job,
        leaseToken: claimed.leaseToken,
        files: claimed.files,
      } : null,
      recoveredExpiredLeases: recovered,
    });
  } catch {
    return json({ ok: false, error: "database_unavailable" }, 503);
  }
}

async function handlePersonImportJobAction(request, env, admin, url, personId, jobId, action) {
  if (request.method !== "POST") {
    return json({ ok: false, error: "method_not_allowed" }, 405, { Allow: "POST" });
  }
  if (!isSameOriginMutation(request, url)) {
    return json({ ok: false, error: "cross_origin_request_blocked" }, 403);
  }

  const body = ["cancel", "retry"].includes(action) ? { ok: true, value: {} } : await readJsonBody(request, 8192);
  if (!body.ok) return json({ ok: false, error: body.error }, body.status);
  const value = body.value || {};

  if (action === "heartbeat" || action === "complete" || action === "fail") {
    if (!isValidImportLeaseToken(value.leaseToken)) {
      return json({ ok: false, error: "invalid_import_lease_token" }, 400);
    }
    const allowed = action === "heartbeat" ? ["leaseToken"]
      : action === "complete" ? ["leaseToken", "result"]
        : ["leaseToken", "errorCode", "retryable"];
    if (Object.keys(value).some((key) => !allowed.includes(key))) {
      return json({ ok: false, error: "unsupported_import_job_action_field" }, 400);
    }
  }

  try {
    const person = await env.DB.prepare(
      "SELECT id, erasure_status AS erasureStatus FROM people WHERE id = ? LIMIT 1",
    ).bind(personId).first();
    if (!person) return notFound();
    if (person.erasureStatus === "pending") {
      return json({ ok: false, error: "person_erasure_in_progress" }, 409);
    }

    const now = new Date().toISOString();
    if (action === "heartbeat") {
      const leaseExpiresAt = createImportLeaseExpiry(Date.parse(now));
      const update = await env.DB.prepare([
        "UPDATE ingestion_jobs",
        "SET lease_expires_at = ?, updated_at = ?",
        "WHERE id = ? AND person_id = ? AND job_type = 'import'",
        "AND status = 'running' AND lease_token = ? AND lease_expires_at > ?",
      ].join(" ")).bind(
        leaseExpiresAt, now, jobId, personId, value.leaseToken, now,
      ).run();
      if (Number(update?.meta?.changes || 0) !== 1) {
        return json({ ok: false, error: "import_job_lease_lost" }, 409);
      }
      return json({ ok: true, leaseExpiresAt });
    }

    if (action === "complete") {
      let resultJson = null;
      if (Object.prototype.hasOwnProperty.call(value, "result")) {
        if (!value.result || typeof value.result !== "object" || Array.isArray(value.result)) {
          return json({ ok: false, error: "import_job_result_must_be_object" }, 400);
        }
        resultJson = JSON.stringify(value.result);
        if (new TextEncoder().encode(resultJson).byteLength > 6000) {
          return json({ ok: false, error: "import_job_result_too_large" }, 400);
        }
      }
      const batch = await env.DB.batch([
        env.DB.prepare([
          "UPDATE ingestion_jobs",
          "SET status = 'succeeded', result_json = ?, error_code = NULL,",
          "completed_at = ?, updated_at = ?, started_at = NULL,",
          "lease_expires_at = NULL, lease_token = NULL",
          "WHERE id = ? AND person_id = ? AND job_type = 'import'",
          "AND status = 'running' AND lease_token = ? AND lease_expires_at > ?",
        ].join(" ")).bind(
          resultJson, now, now, jobId, personId, value.leaseToken, now,
        ),
        env.DB.prepare([
          "INSERT INTO ingestion_job_events (id, job_id, event_type, details_json, created_by, created_at)",
          "SELECT ?, ?, 'processing_succeeded', ?, ?, ?",
          "WHERE EXISTS (SELECT 1 FROM ingestion_jobs WHERE id = ? AND person_id = ?",
          "AND status = 'succeeded' AND completed_at = ? AND lease_token IS NULL)",
        ].join(" ")).bind(
          crypto.randomUUID(), jobId, resultJson || "{}", admin.id, now,
          jobId, personId, now,
        ),
        env.DB.prepare([
          "INSERT INTO audit_log (id, actor_id, action, target_type, target_id, details_json, created_at)",
          "SELECT ?, ?, 'ingestion.job.succeed', 'ingestion_job', ?, ?, ?",
          "WHERE EXISTS (SELECT 1 FROM ingestion_jobs WHERE id = ? AND person_id = ?",
          "AND status = 'succeeded' AND completed_at = ? AND lease_token IS NULL)",
        ].join(" ")).bind(
          crypto.randomUUID(), admin.id, jobId, resultJson || "{}", now,
          jobId, personId, now,
        ),
      ]);
      if (Number(batch?.[0]?.meta?.changes || 0) !== 1) {
        return json({ ok: false, error: "import_job_lease_lost" }, 409);
      }
      return json({ ok: true, status: "succeeded", completedAt: now });
    }

    if (action === "fail") {
      const errorCode = typeof value.errorCode === "string" ? value.errorCode.trim() : "processing_failed";
      if (!/^[a-z0-9_-]{1,80}$/.test(errorCode)) {
        return json({ ok: false, error: "invalid_import_job_error_code" }, 400);
      }
      if (value.retryable !== undefined && typeof value.retryable !== "boolean") {
        return json({ ok: false, error: "import_job_retryable_must_be_boolean" }, 400);
      }
      const current = await env.DB.prepare([
        "SELECT attempts, max_attempts AS maxAttempts",
        "FROM ingestion_jobs WHERE id = ? AND person_id = ? AND job_type = 'import'",
        "AND status = 'running' AND lease_token = ? AND lease_expires_at > ? LIMIT 1",
      ].join(" ")).bind(jobId, personId, value.leaseToken, now).first();
      if (!current) return json({ ok: false, error: "import_job_lease_lost" }, 409);

      const attempts = Number(current.attempts) || 0;
      const maxAttempts = Number(current.maxAttempts) || 1;
      const retryable = value.retryable !== false && attempts < maxAttempts;
      const nextStatus = retryable ? "queued" : "failed";
      const availableAt = retryable
        ? new Date(Date.parse(now) + computeImportRetryDelayMs(Math.max(1, attempts))).toISOString()
        : now;
      const batch = await env.DB.batch([
        env.DB.prepare([
          "UPDATE ingestion_jobs",
          "SET status = ?, available_at = ?, error_code = ?, last_error_at = ?,",
          "completed_at = ?, updated_at = ?, started_at = NULL,",
          "lease_expires_at = NULL, lease_token = NULL",
          "WHERE id = ? AND person_id = ? AND job_type = 'import'",
          "AND status = 'running' AND lease_token = ? AND lease_expires_at > ?",
        ].join(" ")).bind(
          nextStatus, availableAt, errorCode, now,
          retryable ? null : now, now, jobId, personId, value.leaseToken, now,
        ),
        env.DB.prepare([
          "INSERT INTO ingestion_job_events (id, job_id, event_type, details_json, created_by, created_at)",
          "SELECT ?, ?, ?, ?, ?, ?",
          "WHERE EXISTS (SELECT 1 FROM ingestion_jobs WHERE id = ? AND person_id = ?",
          "AND status = ? AND last_error_at = ? AND lease_token IS NULL)",
        ].join(" ")).bind(
          crypto.randomUUID(), jobId, retryable ? "retry_scheduled" : "processing_failed",
          JSON.stringify({ errorCode, attempts, maxAttempts, nextStatus, availableAt }),
          admin.id, now, jobId, personId, nextStatus, now,
        ),
        env.DB.prepare([
          "INSERT INTO audit_log (id, actor_id, action, target_type, target_id, details_json, created_at)",
          "SELECT ?, ?, ?, 'ingestion_job', ?, ?, ?",
          "WHERE EXISTS (SELECT 1 FROM ingestion_jobs WHERE id = ? AND person_id = ?",
          "AND status = ? AND last_error_at = ? AND lease_token IS NULL)",
        ].join(" ")).bind(
          crypto.randomUUID(), admin.id,
          retryable ? "ingestion.job.retry_scheduled" : "ingestion.job.failed",
          jobId, JSON.stringify({ errorCode, attempts, maxAttempts, nextStatus, availableAt }),
          now, jobId, personId, nextStatus, now,
        ),
      ]);
      if (Number(batch?.[0]?.meta?.changes || 0) !== 1) {
        return json({ ok: false, error: "import_job_lease_lost" }, 409);
      }
      return json({ ok: true, status: nextStatus, availableAt, attempts, maxAttempts });
    }

    if (action === "cancel") {
      if (!await consumeWriteLimit(env.DB, admin.id)) {
        return json({ ok: false, error: "write_rate_limit_exceeded" }, 429);
      }
      const batch = await env.DB.batch([
        env.DB.prepare([
          "UPDATE ingestion_jobs",
          "SET status = 'cancelled', cancelled_at = ?, completed_at = ?,",
          "updated_at = ?, started_at = NULL, lease_expires_at = NULL, lease_token = NULL",
          "WHERE id = ? AND person_id = ? AND job_type = 'import'",
          "AND status IN ('queued','running')",
        ].join(" ")).bind(now, now, now, jobId, personId),
        env.DB.prepare([
          "INSERT INTO ingestion_job_events (id, job_id, event_type, details_json, created_by, created_at)",
          "SELECT ?, ?, 'cancelled', ?, ?, ?",
          "WHERE EXISTS (SELECT 1 FROM ingestion_jobs WHERE id = ? AND person_id = ?",
          "AND status = 'cancelled' AND cancelled_at = ? AND lease_token IS NULL)",
        ].join(" ")).bind(
          crypto.randomUUID(), jobId, JSON.stringify({ cancelledBy: "admin" }), admin.id, now,
          jobId, personId, now,
        ),
        env.DB.prepare([
          "INSERT INTO audit_log (id, actor_id, action, target_type, target_id, details_json, created_at)",
          "SELECT ?, ?, 'ingestion.job.cancel', 'ingestion_job', ?, ?, ?",
          "WHERE EXISTS (SELECT 1 FROM ingestion_jobs WHERE id = ? AND person_id = ?",
          "AND status = 'cancelled' AND cancelled_at = ? AND lease_token IS NULL)",
        ].join(" ")).bind(
          crypto.randomUUID(), admin.id, jobId,
          JSON.stringify({ cancelled: true }), now, jobId, personId, now,
        ),
      ]);
      if (Number(batch?.[0]?.meta?.changes || 0) !== 1) {
        return json({ ok: false, error: "import_job_not_cancellable" }, 409);
      }
      return json({ ok: true, status: "cancelled", cancelledAt: now });
    }

    if (action === "retry") {
      if (!await consumeWriteLimit(env.DB, admin.id)) {
        return json({ ok: false, error: "write_rate_limit_exceeded" }, 429);
      }
      const prior = await env.DB.prepare(
        "SELECT attempts FROM ingestion_jobs WHERE id = ? AND person_id = ? AND job_type = 'import' AND status = 'failed' LIMIT 1",
      ).bind(jobId, personId).first();
      if (!prior) return json({ ok: false, error: "import_job_not_retryable" }, 409);
      const activeFiles = await env.DB.prepare(
        "SELECT COUNT(*) AS activeFileCount FROM ingestion_file_manifest WHERE job_id = ? AND deleted_at IS NULL AND deletion_status = 'active'",
      ).bind(jobId).first();
      if (Number(activeFiles?.activeFileCount || 0) < 1) {
        return json({ ok: false, error: "import_job_has_no_active_files" }, 409);
      }
      const previousAttempts = Number(prior.attempts) || 0;
      const batch = await env.DB.batch([
        env.DB.prepare([
          "UPDATE ingestion_jobs",
          "SET status = 'queued', attempts = 0, error_code = NULL, available_at = ?,",
          "started_at = NULL, lease_expires_at = NULL, lease_token = NULL,",
          "last_error_at = ?, completed_at = NULL, cancelled_at = NULL, updated_at = ?",
          "WHERE id = ? AND person_id = ? AND job_type = 'import' AND status = 'failed'",
        ].join(" ")).bind(now, now, now, jobId, personId),
        env.DB.prepare([
          "INSERT INTO ingestion_job_events (id, job_id, event_type, details_json, created_by, created_at)",
          "SELECT ?, ?, 'retry_scheduled', ?, ?, ?",
          "WHERE EXISTS (SELECT 1 FROM ingestion_jobs WHERE id = ? AND person_id = ?",
          "AND status = 'queued' AND updated_at = ? AND attempts = 0)",
        ].join(" ")).bind(
          crypto.randomUUID(), jobId,
          JSON.stringify({ manual: true, previousAttempts, availableAt: now }),
          admin.id, now, jobId, personId, now,
        ),
        env.DB.prepare([
          "INSERT INTO audit_log (id, actor_id, action, target_type, target_id, details_json, created_at)",
          "SELECT ?, ?, 'ingestion.job.manual_retry', 'ingestion_job', ?, ?, ?",
          "WHERE EXISTS (SELECT 1 FROM ingestion_jobs WHERE id = ? AND person_id = ?",
          "AND status = 'queued' AND updated_at = ? AND attempts = 0)",
        ].join(" ")).bind(
          crypto.randomUUID(), admin.id, jobId,
          JSON.stringify({ previousAttempts, availableAt: now }),
          now, jobId, personId, now,
        ),
      ]);
      if (Number(batch?.[0]?.meta?.changes || 0) !== 1) {
        return json({ ok: false, error: "import_job_not_retryable" }, 409);
      }
      return json({ ok: true, status: "queued", attempts: 0, availableAt: now });
    }

    return json({ ok: false, error: "not_found" }, 404);
  } catch {
    return json({ ok: false, error: "database_unavailable" }, 503);
  }
}

async function recordImportUploadFailure(DB, adminId, personId, fileId, jobId, failure, now) {
  try {
    await DB.batch([
      DB.prepare(
        "UPDATE ingestion_file_manifest SET upload_status = 'failed' WHERE id = ? AND upload_status IN ('pending_upload','failed') AND deleted_at IS NULL",
      ).bind(fileId),
      DB.prepare([
        "INSERT INTO ingestion_job_events (id, job_id, event_type, details_json, created_by, created_at)",
        "SELECT ?, ?, 'upload_failed', ?, ?, ?",
        "WHERE EXISTS (SELECT 1 FROM ingestion_file_manifest WHERE id = ? AND upload_status = 'failed')",
      ].join(" ")).bind(
        crypto.randomUUID(), jobId,
        JSON.stringify({
          fileId,
          stage: failure.stage || "unknown",
          error: failure.error || "upload_failed",
          upstreamStatus: Number.isInteger(failure.status) ? failure.status : null,
        }),
        adminId, now, fileId,
      ),
      DB.prepare([
        "INSERT INTO audit_log (id, actor_id, action, target_type, target_id, details_json, created_at)",
        "SELECT ?, ?, 'import.file.upload_failed', 'ingestion_file', ?, ?, ?",
        "WHERE EXISTS (SELECT 1 FROM ingestion_file_manifest WHERE id = ? AND upload_status = 'failed')",
      ].join(" ")).bind(
        crypto.randomUUID(), adminId, fileId,
        JSON.stringify({
          personId,
          jobId,
          stage: failure.stage || "unknown",
          error: failure.error || "upload_failed",
        }),
        now, fileId,
      ),
    ]);
  } catch {
    // Do not leak storage response bodies or credentials while reporting failure.
  }
}

async function finalizeImportFileDeletion(DB, file, now = new Date().toISOString()) {
  const batch = await DB.batch([
    DB.prepare([
      "UPDATE ingestion_file_manifest",
      "SET deletion_status = 'deleted', delete_available_at = NULL, delete_error_code = NULL",
      "WHERE id = ? AND deletion_status = 'pending' AND deleted_at IS NOT NULL",
    ].join(" ")).bind(file.id),
    DB.prepare([
      "UPDATE storage_objects SET deleted_at = COALESCE(deleted_at, ?)",
      "WHERE id = ? AND object_key = ?",
    ].join(" ")).bind(now, file.storageObjectId || "", file.objectKey),
    DB.prepare([
      "INSERT INTO ingestion_file_events (id, file_id, job_id, event_type, details_json, created_by, created_at)",
      "SELECT ?, ?, ?, 'delete_completed', ?, ?, ?",
      "WHERE EXISTS (SELECT 1 FROM ingestion_file_manifest WHERE id = ? AND deletion_status = 'deleted')",
    ].join(" ")).bind(
      crypto.randomUUID(), file.id, file.jobId,
      JSON.stringify({ objectDeleted: true }), file.actorId || null, now, file.id,
    ),
    DB.prepare([
      "INSERT INTO audit_log (id, actor_id, action, target_type, target_id, details_json, created_at)",
      "SELECT ?, ?, 'import.file.delete_completed', 'ingestion_file', ?, ?, ?",
      "WHERE EXISTS (SELECT 1 FROM ingestion_file_manifest WHERE id = ? AND deletion_status = 'deleted')",
    ].join(" ")).bind(
      crypto.randomUUID(), file.actorId || null, file.id,
      JSON.stringify({ jobId: file.jobId, rawObjectDeleted: true }), now, file.id,
    ),
  ]);
  return Number(batch?.[0]?.meta?.changes || 0) === 1;
}

async function recordImportFileDeleteRetry(DB, file, errorCode, now = new Date().toISOString()) {
  const attempts = Math.max(1, Number(file.deleteAttempts || 0) + 1);
  const availableAt = new Date(Date.parse(now) + computeFileDeleteRetryDelayMs(attempts)).toISOString();
  const details = JSON.stringify({ errorCode, attempts, availableAt });
  const batch = await DB.batch([
    DB.prepare([
      "UPDATE ingestion_file_manifest",
      "SET delete_attempts = ?, delete_available_at = ?, delete_error_code = ?",
      "WHERE id = ? AND deletion_status = 'pending' AND deleted_at IS NOT NULL",
    ].join(" ")).bind(attempts, availableAt, errorCode, file.id),
    DB.prepare([
      "INSERT INTO ingestion_file_events (id, file_id, job_id, event_type, details_json, created_by, created_at)",
      "SELECT ?, ?, ?, 'delete_retry_scheduled', ?, ?, ?",
      "WHERE EXISTS (SELECT 1 FROM ingestion_file_manifest WHERE id = ? AND deletion_status = 'pending' AND delete_attempts = ?)",
    ].join(" ")).bind(
      crypto.randomUUID(), file.id, file.jobId, details, file.actorId || null, now, file.id, attempts,
    ),
    DB.prepare([
      "INSERT INTO audit_log (id, actor_id, action, target_type, target_id, details_json, created_at)",
      "SELECT ?, ?, 'import.file.delete_retry_scheduled', 'ingestion_file', ?, ?, ?",
      "WHERE EXISTS (SELECT 1 FROM ingestion_file_manifest WHERE id = ? AND deletion_status = 'pending' AND delete_attempts = ?)",
    ].join(" ")).bind(
      crypto.randomUUID(), file.actorId || null, file.id, details, now, file.id, attempts,
    ),
  ]);
  return Number(batch?.[0]?.meta?.changes || 0) === 1
    ? { attempts, availableAt, errorCode }
    : null;
}

async function recoverPendingImportFileDeletions(env, now = new Date().toISOString()) {
  const result = await env.DB.prepare([
    "SELECT id, job_id AS jobId, object_key AS objectKey,",
    "storage_object_id AS storageObjectId, delete_attempts AS deleteAttempts",
    "FROM ingestion_file_manifest",
    "WHERE deletion_status = 'pending' AND deleted_at IS NOT NULL",
    "AND EXISTS (SELECT 1 FROM people p WHERE p.id = ingestion_file_manifest.person_id AND p.erasure_status = 'active')",
    "AND (delete_available_at IS NULL OR delete_available_at <= ?)",
    "ORDER BY delete_available_at, deleted_at, id LIMIT ?",
  ].join(" ")).bind(now, FILE_DELETE_RECOVERY_BATCH_SIZE).all();

  let deleted = 0;
  let rescheduled = 0;
  for (const row of result.results || []) {
    let deletion;
    try {
      deletion = await deleteStoredObject({ env, objectKey: row.objectKey });
    } catch {
      deletion = { ok: false, reason: getStorageConfiguration(env).configured
        ? "storage_unavailable" : "storage_not_configured" };
    }
    if (deletion?.ok) {
      if (await finalizeImportFileDeletion(env.DB, row, new Date().toISOString())) deleted += 1;
      continue;
    }
    const errorCode = getFileDeleteErrorCode(deletion) || "storage_delete_unavailable";
    if (await recordImportFileDeleteRetry(env.DB, row, errorCode, new Date().toISOString())) rescheduled += 1;
  }
  return { deleted, rescheduled };
}

async function handlePersonImportFileDelete(request, env, admin, url, personId, fileId) {
  if (request.method !== "POST") {
    return json({ ok: false, error: "method_not_allowed" }, 405, { Allow: "POST" });
  }
  if (!isSameOriginMutation(request, url)) {
    return json({ ok: false, error: "cross_origin_request_blocked" }, 403);
  }

  try {
    const file = await env.DB.prepare([
      "SELECT f.id, f.job_id AS jobId, f.object_key AS objectKey,",
      "f.storage_object_id AS storageObjectId, f.upload_status AS uploadStatus,",
      "f.deletion_status AS deletionStatus, f.delete_attempts AS deleteAttempts,",
      "f.delete_available_at AS deleteAvailableAt, f.deleted_at AS deletedAt, j.status AS jobStatus",
      "FROM ingestion_file_manifest f",
      "JOIN people p ON p.id = f.person_id AND p.archived_at IS NULL AND p.erasure_status = 'active'",
      "JOIN ingestion_jobs j ON j.id = f.job_id AND j.person_id = f.person_id",
      "WHERE f.id = ? AND f.person_id = ? LIMIT 1",
    ].join(" ")).bind(fileId, personId).first();
    if (!file) return notFound();

    if (file.deletionStatus !== "active" || file.deletedAt) {
      return json({
        ok: true,
        alreadyRequested: true,
        deletionStatus: file.deletionStatus || "pending",
        retryAt: file.deleteAvailableAt || null,
      }, file.deletionStatus === "deleted" ? 200 : 202);
    }
    if (file.jobStatus === "running") {
      return json({ ok: false, error: "import_job_processing" }, 409);
    }
    if (!await consumeWriteLimit(env.DB, admin.id)) {
      return json({ ok: false, error: "write_rate_limit_exceeded" }, 429);
    }

    const now = new Date().toISOString();
    const details = JSON.stringify({
      personId, jobId: file.jobId, previousUploadStatus: file.uploadStatus,
      rawObjectOnly: true,
    });
    const batch = await env.DB.batch([
      env.DB.prepare([
        "UPDATE ingestion_file_manifest",
        "SET upload_status = 'deleted', deleted_at = ?, deletion_status = 'pending',",
        "delete_attempts = 0, delete_available_at = ?, delete_error_code = NULL",
        "WHERE id = ? AND person_id = ? AND deleted_at IS NULL AND deletion_status = 'active'",
        "AND EXISTS (SELECT 1 FROM ingestion_jobs WHERE id = ? AND status != 'running')",
      ].join(" ")).bind(now, now, fileId, personId, file.jobId),
      env.DB.prepare([
        "UPDATE ingestion_jobs",
        "SET status = 'cancelled', cancelled_at = ?, completed_at = ?, updated_at = ?,",
        "started_at = NULL, lease_expires_at = NULL, lease_token = NULL, error_code = 'all_import_files_deleted'",
        "WHERE id = ? AND person_id = ? AND status = 'queued'",
        "AND NOT EXISTS (SELECT 1 FROM ingestion_file_manifest",
        "WHERE job_id = ? AND deleted_at IS NULL AND deletion_status = 'active')",
      ].join(" ")).bind(now, now, now, file.jobId, personId, file.jobId),
      env.DB.prepare([
        "INSERT INTO ingestion_job_events (id, job_id, event_type, details_json, created_by, created_at)",
        "SELECT ?, ?, 'cancelled', ?, ?, ?",
        "WHERE EXISTS (SELECT 1 FROM ingestion_jobs WHERE id = ? AND status = 'cancelled'",
        "AND error_code = 'all_import_files_deleted' AND cancelled_at = ?)",
      ].join(" ")).bind(
        crypto.randomUUID(), file.jobId,
        JSON.stringify({ reason: "all_import_files_deleted", fileId }),
        admin.id, now, file.jobId, now,
      ),
      env.DB.prepare([
        "INSERT INTO ingestion_file_events (id, file_id, job_id, event_type, details_json, created_by, created_at)",
        "SELECT ?, ?, ?, 'delete_requested', ?, ?, ?",
        "WHERE EXISTS (SELECT 1 FROM ingestion_file_manifest WHERE id = ? AND deletion_status = 'pending')",
      ].join(" ")).bind(
        crypto.randomUUID(), fileId, file.jobId, details, admin.id, now, fileId,
      ),
      env.DB.prepare([
        "INSERT INTO audit_log (id, actor_id, action, target_type, target_id, details_json, created_at)",
        "SELECT ?, ?, 'import.file.delete_requested', 'ingestion_file', ?, ?, ?",
        "WHERE EXISTS (SELECT 1 FROM ingestion_file_manifest WHERE id = ? AND deletion_status = 'pending')",
      ].join(" ")).bind(
        crypto.randomUUID(), admin.id, fileId, details, now, fileId,
      ),
    ]);
    if (Number(batch?.[0]?.meta?.changes || 0) !== 1) {
      return json({ ok: false, error: "import_file_delete_conflict" }, 409);
    }

    let deletion;
    try {
      deletion = await deleteStoredObject({ env, objectKey: file.objectKey });
    } catch {
      deletion = { ok: false, reason: getStorageConfiguration(env).configured
        ? "storage_unavailable" : "storage_not_configured" };
    }

    if (deletion?.ok) {
      const completed = await finalizeImportFileDeletion(
        env.DB, { ...file, actorId: admin.id }, new Date().toISOString(),
      );
      if (completed) {
        return json({
          ok: true, deletionStatus: "deleted", rawObjectDeleted: true,
          evidenceRetained: file.jobStatus === "succeeded",
        });
      }
    }

    const errorCode = getFileDeleteErrorCode(deletion) || "storage_delete_unavailable";
    const retry = await recordImportFileDeleteRetry(
      env.DB, { ...file, actorId: admin.id }, errorCode, new Date().toISOString(),
    );
    return json({
      ok: true,
      deletionStatus: "pending",
      retryAt: retry?.availableAt || null,
      errorCode,
      evidenceRetained: file.jobStatus === "succeeded",
    }, 202);
  } catch {
    return json({ ok: false, error: "database_or_storage_unavailable" }, 503);
  }
}

async function handlePersonImportUpload(request, env, admin, url, personId, fileId) {
  let storedObjectKey = null;
  let storageOperationId = null;
  if (request.method !== "POST") {
    return json({ ok: false, error: "method_not_allowed" }, 405, { Allow: "POST" });
  }
  if (!isSameOriginMutation(request, url)) {
    return json({ ok: false, error: "cross_origin_request_blocked" }, 403);
  }
  if (!request.body) {
    return json({ ok: false, error: "upload_body_required" }, 400);
  }

  const declaredSize = Number(request.headers.get("content-length"));
  if (!Number.isSafeInteger(declaredSize) || declaredSize < 1) {
    return json({ ok: false, error: "content_length_required" }, 411);
  }

  const configuredStorage = getStorageConfiguration(env);
  if (!configuredStorage.configured) {
    return json({ ok: false, error: "object_storage_not_configured" }, 503);
  }

  try {
    const file = await env.DB.prepare([
      "SELECT f.id, f.person_id AS personId, f.job_id AS jobId,",
      "f.original_filename AS originalFilename, f.content_type AS contentType,",
      "f.size_bytes AS sizeBytes, f.sha256, f.object_key AS objectKey,",
      "f.upload_status AS uploadStatus, f.deletion_status AS deletionStatus",
      "FROM ingestion_file_manifest f",
      "JOIN people p ON p.id = f.person_id AND p.archived_at IS NULL AND p.erasure_status = 'active'",
      "JOIN ingestion_jobs j ON j.id = f.job_id AND j.status NOT IN ('cancelled')",
      "WHERE f.id = ? AND f.person_id = ? AND f.deleted_at IS NULL",
      "AND f.deletion_status = 'active' LIMIT 1",
    ].join(" ")).bind(fileId, personId).first();

    if (!file) return notFound();

    if (file.uploadStatus === "uploaded") {
      try { await request.body.cancel(); } catch {}
      return json({ ok: true, alreadyUploaded: true, file: {
        id: file.id, sizeBytes: file.sizeBytes, contentType: file.contentType,
        sha256: file.sha256, uploadStatus: "uploaded",
      }});
    }

    if (!["pending_upload", "failed"].includes(file.uploadStatus)) {
      return json({ ok: false, error: "file_not_uploadable" }, 409);
    }
    if (declaredSize !== Number(file.sizeBytes) || declaredSize > 50 * 1024 * 1024) {
      return json({ ok: false, error: "upload_size_mismatch" }, 413);
    }
    const requestType = (request.headers.get("content-type") || "")
      .trim().toLowerCase().split(";")[0].trim();
    if (requestType !== file.contentType) {
      return json({ ok: false, error: "upload_content_type_mismatch" }, 415);
    }
    if (!await consumeWriteLimit(env.DB, admin.id)) {
      return json({ ok: false, error: "write_rate_limit_exceeded" }, 429);
    }

    const startedAt = new Date().toISOString();
    const operationId = crypto.randomUUID();
    const operationExpiresAt = new Date(
      Date.parse(startedAt) + IMPORT_UPLOAD_OPERATION_LEASE_MS,
    ).toISOString();
    const operationLease = await env.DB.prepare([
      "INSERT INTO person_storage_operations (id, person_id, operation_type, started_at, expires_at)",
      "SELECT ?, ?, 'upload', ?, ?",
      "WHERE EXISTS (SELECT 1 FROM people WHERE id = ? AND archived_at IS NULL AND erasure_status = 'active')",
      "AND EXISTS (SELECT 1 FROM ingestion_file_manifest WHERE id = ? AND person_id = ?",
      "AND deleted_at IS NULL AND deletion_status = 'active'",
      "AND upload_status IN ('pending_upload','failed'))",
    ].join(" ")).bind(
      operationId, personId, startedAt, operationExpiresAt,
      personId, fileId, personId,
    ).run();
    if (Number(operationLease?.meta?.changes || 0) !== 1) {
      return json({ ok: false, error: "person_erasure_or_upload_conflict" }, 409);
    }
    storageOperationId = operationId;

    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO ingestion_job_events (id, job_id, event_type, details_json, created_by, created_at) VALUES (?, ?, 'upload_started', ?, ?, ?)",
      ).bind(
        crypto.randomUUID(), file.jobId,
        JSON.stringify({ fileId, declaredSize, contentType: file.contentType }),
        admin.id, startedAt,
      ),
      env.DB.prepare(
        "INSERT INTO audit_log (id, actor_id, action, target_type, target_id, details_json, created_at) VALUES (?, ?, 'import.file.upload_started', 'ingestion_file', ?, ?, ?)",
      ).bind(
        crypto.randomUUID(), admin.id, fileId,
        JSON.stringify({ personId, jobId: file.jobId, sizeBytes: declaredSize }),
        startedAt,
      ),
    ]);
    const result = await uploadAndVerifyObject({
      env,
      objectKey: file.objectKey,
      body: request.body,
      sizeBytes: Number(file.sizeBytes),
      contentType: file.contentType,
      sha256: file.sha256,
    });

    storedObjectKey = file.objectKey;
    if (!result.ok) {
      storedObjectKey = null;
      await recordImportUploadFailure(
        env.DB, admin.id, personId, fileId, file.jobId, result, startedAt,
      );
      const status = result.error === "storage_checksum_or_request_rejected" ? 422 : 502;
      return json({
        ok: false,
        error: result.error,
        stage: result.stage,
      }, status);
    }

    const now = result.verifiedAt;
    const storageObjectId = crypto.randomUUID();
    const statements = [
      env.DB.prepare([
        "UPDATE ingestion_file_manifest",
        "SET upload_status = 'uploaded', storage_object_id = ?, uploaded_at = ?",
        "WHERE id = ? AND person_id = ? AND upload_status IN ('pending_upload','failed')",
        "AND deleted_at IS NULL AND deletion_status = 'active'",
        "AND EXISTS (SELECT 1 FROM people p WHERE p.id = ? AND p.archived_at IS NULL)",
        "AND EXISTS (SELECT 1 FROM ingestion_jobs j WHERE j.id = ? AND j.status != 'cancelled')",
      ].join(" ")).bind(
        storageObjectId, now, fileId, personId, personId, file.jobId,
      ),
      env.DB.prepare([
        "INSERT INTO storage_objects (",
        "id, person_id, provider, bucket_name, object_key, original_filename,",
        "content_type, size_bytes, sha256, encryption_mode, created_by, created_at",
        ") SELECT ?, f.person_id, ?, ?, f.object_key, f.original_filename,",
        "f.content_type, f.size_bytes, f.sha256, 'server', ?, ?",
        "FROM ingestion_file_manifest f",
        "WHERE f.id = ? AND f.storage_object_id = ? AND f.upload_status = 'uploaded'",
        "AND f.deleted_at IS NULL AND f.deletion_status = 'active'",
      ].join(" ")).bind(
        storageObjectId, configuredStorage.provider, configuredStorage.bucket,
        admin.id, now, fileId, storageObjectId,
      ),
      env.DB.prepare([
        "INSERT INTO ingestion_job_events (id, job_id, event_type, details_json, created_by, created_at)",
        "SELECT ?, ?, 'upload_completed', ?, ?, ?",
        "WHERE EXISTS (SELECT 1 FROM ingestion_file_manifest WHERE id = ? AND storage_object_id = ? AND upload_status = 'uploaded')",
      ].join(" ")).bind(
        crypto.randomUUID(), file.jobId,
        JSON.stringify({
          fileId, storageObjectId, sizeBytes: result.sizeBytes,
          sha256: file.sha256, verified: true,
        }),
        admin.id, now, fileId, storageObjectId,
      ),
      env.DB.prepare([
        "INSERT INTO audit_log (id, actor_id, action, target_type, target_id, details_json, created_at)",
        "SELECT ?, ?, 'import.file.upload', 'ingestion_file', ?, ?, ?",
        "WHERE EXISTS (SELECT 1 FROM ingestion_file_manifest WHERE id = ? AND storage_object_id = ? AND upload_status = 'uploaded')",
      ].join(" ")).bind(
        crypto.randomUUID(), admin.id, fileId,
        JSON.stringify({
          personId, jobId: file.jobId, storageObjectId,
          sizeBytes: result.sizeBytes, sha256: file.sha256,
        }),
        now, fileId, storageObjectId,
      ),
    ];

    const batch = await env.DB.batch(statements);
    if (Number(batch?.[0]?.meta?.changes || 0) !== 1) {
      const current = await env.DB.prepare(
        "SELECT upload_status AS uploadStatus, storage_object_id AS storageObjectId FROM ingestion_file_manifest WHERE id = ? AND person_id = ? AND deleted_at IS NULL LIMIT 1",
      ).bind(fileId, personId).first();
      if (current?.uploadStatus === "uploaded" && current.storageObjectId) {
        storedObjectKey = null;
        return json({
          ok: true,
          alreadyUploaded: true,
          file: {
            id: fileId,
            storageObjectId: current.storageObjectId,
            sizeBytes: file.sizeBytes,
            contentType: file.contentType,
            sha256: file.sha256,
            uploadStatus: "uploaded",
          },
        });
      }
      const cleanup = await deleteStoredObject({ env, objectKey: file.objectKey });
      if (cleanup.ok) storedObjectKey = null;
      return json({ ok: false, error: "import_file_changed_concurrently" }, 409);
    }

    storedObjectKey = null;
    return json({
      ok: true,
      alreadyUploaded: false,
      file: {
        id: file.id,
        storageObjectId,
        sizeBytes: result.sizeBytes,
        contentType: result.contentType,
        sha256: result.sha256,
        uploadStatus: "uploaded",
        verifiedAt: result.verifiedAt,
      },
    }, 200);
  } catch {
    if (storedObjectKey) {
      try { await deleteStoredObject({ env, objectKey: storedObjectKey }); } catch {}
    }
    return json({ ok: false, error: "database_or_storage_unavailable" }, 503);
  } finally {
    if (storageOperationId) {
      try {
        await env.DB.prepare("DELETE FROM person_storage_operations WHERE id = ?")
          .bind(storageOperationId).run();
      } catch {
        // If the lease cannot be released, its expiry safely delays erasure.
      }
    }
  }
}

async function handlePersonEraseRequest(request, env, admin, url, personId) {
  if (request.method !== "POST") {
    return json({ ok: false, error: "method_not_allowed" }, 405, { Allow: "POST" });
  }
  if (!isSameOriginMutation(request, url)) {
    return json({ ok: false, error: "cross_origin_request_blocked" }, 403);
  }
  if (admin.role !== "owner") {
    return json({ ok: false, error: "owner_required" }, 403);
  }

  const body = await readJsonBody(request, 4096);
  if (!body.ok) return json({ ok: false, error: body.error }, body.status);
  if (Object.keys(body.value).length !== 1 ||
      body.value.confirmation !== "ERASE_PERSON_DATA") {
    return json({ ok: false, error: "explicit_erasure_confirmation_required" }, 400);
  }

  try {
    const existing = await env.DB.prepare(
      "SELECT id, erasure_status AS erasureStatus FROM people WHERE id = ? LIMIT 1",
    ).bind(personId).first();
    if (!existing) return notFound();
    if (existing.erasureStatus === "pending") {
      return json({ ok: true, alreadyRequested: true, erasureStatus: "pending", deletionComplete: false }, 202);
    }
    if (!await consumeWriteLimit(env.DB, admin.id)) {
      return json({ ok: false, error: "write_rate_limit_exceeded" }, 429);
    }

    const now = new Date().toISOString();
    const batch = await env.DB.batch([
      env.DB.prepare([
        "UPDATE people SET erasure_status = 'pending', erasure_requested_at = ?, updated_at = ?",
        "WHERE id = ? AND erasure_status = 'active'",
      ].join(" ")).bind(now, now, personId),
      env.DB.prepare([
        "UPDATE ingestion_jobs",
        "SET status = 'cancelled', cancelled_at = ?, completed_at = ?, updated_at = ?,",
        "started_at = NULL, lease_expires_at = NULL, lease_token = NULL",
        "WHERE person_id = ? AND status IN ('queued','running')",
      ].join(" ")).bind(now, now, now, personId),
      env.DB.prepare(
        "UPDATE share_links SET revoked_at = ? WHERE person_id = ? AND revoked_at IS NULL",
      ).bind(now, personId),
    ]);

    if (Number(batch?.[0]?.meta?.changes || 0) !== 1) {
      const current = await env.DB.prepare(
        "SELECT erasure_status AS erasureStatus FROM people WHERE id = ? LIMIT 1",
      ).bind(personId).first();
      if (current?.erasureStatus === "pending") {
        return json({ ok: true, alreadyRequested: true, erasureStatus: "pending", deletionComplete: false }, 202);
      }
      return notFound();
    }

    return json({
      ok: true,
      erasureStatus: "pending",
      writesFrozen: true,
      queuedAndRunningJobsCancelled: true,
      shareLinksRevoked: true,
      deletionComplete: false,
      message: "人物资料已冻结；对象存储版本与 D1 关联数据尚未清理。",
    }, 202);
  } catch {
    return json({ ok: false, error: "person_erasure_freeze_failed" }, 503);
  }
}

async function handlePersonArchive(request, env, admin, url, personId, action) {
  if (request.method !== "POST") {
    return json({ ok: false, error: "method_not_allowed" }, 405, { Allow: "POST" });
  }
  if (!isSameOriginMutation(request, url)) {
    return json({ ok: false, error: "cross_origin_request_blocked" }, 403);
  }

  try {
    const existing = await env.DB.prepare(PERSON_SELECT + " WHERE p.id = ? LIMIT 1")
      .bind(personId).first();
    if (!existing) return notFound();
    if (existing.erasureStatus === "pending") {
      return json({ ok: false, error: "person_erasure_in_progress" }, 409);
    }

    const restoring = action === "restore";
    if (restoring && !existing.archivedAt) {
      return json({ ok: false, error: "person_is_not_archived" }, 409);
    }
    if (!restoring && existing.archivedAt) {
      return json({ ok: false, error: "person_is_already_archived" }, 409);
    }

    if (!await consumeWriteLimit(env.DB, admin.id)) {
      return json({ ok: false, error: "write_rate_limit_exceeded" }, 429);
    }

    const now = new Date().toISOString();
    const update = restoring
      ? env.DB.prepare(
        "UPDATE people SET archived_at = NULL, updated_at = ? WHERE id = ? AND archived_at IS NOT NULL AND erasure_status = 'active'",
      ).bind(now, personId)
      : env.DB.prepare(
        "UPDATE people SET archived_at = ?, updated_at = ? WHERE id = ? AND archived_at IS NULL AND erasure_status = 'active'",
      ).bind(now, now, personId);
    const audit = env.DB.prepare(
      "INSERT INTO audit_log (id, actor_id, action, target_type, target_id, details_json, created_at) VALUES (?, ?, ?, 'person', ?, ?, ?)",
    ).bind(
      crypto.randomUUID(),
      admin.id,
      restoring ? "person.restore" : "person.archive",
      personId,
      JSON.stringify({ archived: !restoring }),
      now,
    );
    await env.DB.batch([update, audit]);

    const person = await env.DB.prepare(PERSON_SELECT + " WHERE p.id = ? LIMIT 1")
      .bind(personId).first();
    return json({ ok: true, person });
  } catch {
    return json({ ok: false, error: "database_write_failed" }, 503);
  }
}

const ADMIN_PAGE_HEADERS = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "X-Robots-Tag": "noindex, nofollow",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
};

function serveAdminAsset(body, contentType) {
  const headers = new Headers(ADMIN_PAGE_HEADERS);
  headers.set("Content-Type", contentType);
  return new Response(body, { status: 200, headers });
}

async function handleAdminPage(request, env, ctx, url) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return json({ ok: false, error: "method_not_allowed" }, 405, { Allow: "GET, HEAD" });
  }

  // The page and every same-origin asset are checked independently. Worker-level
  // Cloudflare Access remains the outer gate; this is the application-level gate.
  const auth = await authenticateAdmin(ctx, env);
  if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);

  let body;
  let contentType;
  if (url.pathname === "/admin" || url.pathname === "/admin/") {
    body = ADMIN_HTML;
    contentType = "text/html; charset=utf-8";
  } else if (url.pathname === "/admin/styles.css") {
    body = ADMIN_CSS;
    contentType = "text/css; charset=utf-8";
  } else if (url.pathname === "/admin/app.js") {
    body = ADMIN_JS;
    contentType = "text/javascript; charset=utf-8";
  } else {
    return notFound();
  }

  const response = serveAdminAsset(body, contentType);
  if (request.method === "HEAD") {
    return new Response(null, { status: response.status, headers: response.headers });
  }
  return response;
}

async function handlePersonErasureDiagnostics(request, env, admin) {
  if (request.method !== "GET") {
    return json({ ok: false, error: "method_not_allowed" }, 405, { Allow: "GET" });
  }
  if (admin.role !== "owner") return json({ ok: false, error: "owner_required" }, 403);

  try {
    const row = await env.DB.prepare([
      "SELECT configuration_failures AS configurationFailures,",
      "bucket_topology_blocks AS bucketTopologyBlocks,",
      "inventory_scope_blocks AS inventoryScopeBlocks,",
      "listing_failures AS listingFailures,",
      "object_delete_failures AS objectDeleteFailures,",
      "database_failures AS databaseFailures,",
      "unexpected_failures AS unexpectedFailures",
      "FROM person_erasure_diagnostics WHERE singleton = 'global' LIMIT 1",
    ].join(" ")).first();
    if (!row) return json({ ok: false, error: "person_erasure_diagnostics_unavailable" }, 503);

    const fields = [
      "configurationFailures", "bucketTopologyBlocks", "inventoryScopeBlocks",
      "listingFailures", "objectDeleteFailures", "databaseFailures", "unexpectedFailures",
    ];
    const diagnostics = {};
    for (const field of fields) {
      const value = Number(row[field]);
      if (!Number.isSafeInteger(value) || value < 0) {
        return json({ ok: false, error: "person_erasure_diagnostics_unavailable" }, 503);
      }
      diagnostics[field] = value;
    }
    return json({ ok: true, diagnostics });
  } catch {
    return json({ ok: false, error: "person_erasure_diagnostics_unavailable" }, 503);
  }
}


async function handleAdminAIConnectionTest(request, env, admin, url) {
  if (admin.role !== "owner") return json({ ok: false, error: "owner_required" }, 403);
  if (request.method !== "POST") {
    return json({ ok: false, error: "method_not_allowed" }, 405, { Allow: "POST" });
  }
  if (!isSameOriginMutation(request, url)) {
    return json({ ok: false, error: "cross_origin_request_blocked" }, 403);
  }
  const parsed = await readJsonBody(request, 1024);
  if (!parsed.ok) return json({ ok: false, error: parsed.error }, parsed.status);
  if (Object.keys(parsed.value).length) {
    return json({ ok: false, error: "unsupported_ai_test_field" }, 400);
  }
  try {
    if (!await consumeWriteLimit(env.DB, admin.id)) {
      return json({ ok: false, error: "write_rate_limit_exceeded" }, 429);
    }
    const result = await testPersonaAIConnection({ env });
    return json({ ok: true, ...result });
  } catch (error) {
    if (error instanceof PersonaGenerationError) {
      return json({ ok: false, error: error.code, ...(error.details || {}) }, error.status);
    }
    return json({ ok: false, error: "ai_connection_test_unavailable" }, 503);
  }
}

async function handleAdmin(request, env, ctx, url) {
  // Cloudflare Access authentication and an application-level exact email
  // allowlist are both required. No management route is available by default.
  const auth = await authenticateAdmin(ctx, env);
  if (!auth.ok) {
    return json({ ok: false, error: auth.error }, auth.status);
  }
  const admin = auth.admin;
  const path = url.pathname;

  if (path === "/api/admin/me" && request.method === "GET") {
    return json({ ok: true, admin });
  }
  if (path === "/api/admin/ai/test") {
    return handleAdminAIConnectionTest(request, env, admin, url);
  }
  if (path === "/api/admin/person-erasure/diagnostics") {
    return handlePersonErasureDiagnostics(request, env, admin);
  }
  if (path === "/api/admin/people") {
    return handlePeopleCollection(request, env, admin, url);
  }

  if (path === "/api/admin/imports/claim") {
    return handleImportClaim(request, env, admin, url);
  }

  const segments = path.split("/");
  if (segments.length === 6 && segments[1] === "api" && segments[2] === "admin" &&
      segments[3] === "people" && segments[4] && segments[5] === "generation") {
    return handlePersonGeneration(request, env, admin, url, segments[4]);
  }
  if (segments.length === 6 && segments[1] === "api" && segments[2] === "admin" &&
      segments[3] === "people" && segments[4] && segments[5] === "submissions") {
    return handlePersonSubmissions(request, env, admin, segments[4]);
  }
  if (segments.length === 8 && segments[1] === "api" && segments[2] === "admin" && segments[3] === "people" && segments[4] && segments[5] === "shares" && segments[6] && segments[7] === "revoke") {
    return handlePersonShareRevoke(request, env, admin, url, segments[4], segments[6]);
  }
  if (segments.length === 6 && segments[1] === "api" && segments[2] === "admin" && segments[3] === "people" && segments[4] && segments[5] === "shares") {
    return handlePersonShareLinks(request, env, admin, url, segments[4]);
  }
  if (segments.length === 8 && segments[1] === "api" && segments[2] === "admin" &&
      segments[3] === "people" && segments[4] && segments[5] === "imports" &&
      segments[6] && ["heartbeat", "complete", "fail", "cancel", "retry"].includes(segments[7])) {
    return handlePersonImportJobAction(
      request, env, admin, url, segments[4], segments[6], segments[7],
    );
  }
  if (segments.length === 8 && segments[1] === "api" && segments[2] === "admin" &&
      segments[3] === "people" && segments[4] && segments[5] === "imports" &&
      segments[6] && segments[7] === "delete") {
    return handlePersonImportFileDelete(request, env, admin, url, segments[4], segments[6]);
  }
  if (segments.length === 8 && segments[1] === "api" && segments[2] === "admin" &&
      segments[3] === "people" && segments[4] && segments[5] === "imports" &&
      segments[6] && segments[7] === "upload") {
    return handlePersonImportUpload(request, env, admin, url, segments[4], segments[6]);
  }

  if (segments.length === 6 && segments[1] === "api" && segments[2] === "admin" &&
      segments[3] === "people" && segments[4] && segments[5] === "imports") {
    return handlePersonImports(request, env, admin, url, segments[4]);
  }

  if (segments.length === 6 && segments[1] === "api" && segments[2] === "admin" &&
      segments[3] === "people" && segments[4] && segments[5] === "erase") {
    return handlePersonEraseRequest(request, env, admin, url, segments[4]);
  }

  if (segments.length === 6 && segments[1] === "api" && segments[2] === "admin" &&
      segments[3] === "people" && segments[4] && ["archive", "restore"].includes(segments[5])) {
    return handlePersonArchive(request, env, admin, url, segments[4], segments[5]);
  }

  if (segments.length === 6 && segments[1] === "api" && segments[2] === "admin" &&
      segments[3] === "people" && segments[4] && segments[5] === "evidence") {
    return handlePersonEvidence(request, env, url, segments[4]);
  }

  if (segments.length === 7 && segments[1] === "api" && segments[2] === "admin" &&
      segments[3] === "people" && segments[4] && segments[5] === "evidence" && segments[6]) {
    return handleEvidenceDetail(request, env, segments[4], segments[6]);
  }

  if (segments.length === 8 && segments[1] === "api" && segments[2] === "admin" &&
      segments[3] === "people" && segments[4] && segments[5] === "evidence" &&
      segments[6] && segments[7] === "revisions") {
    return handleEvidenceRevision(request, env, admin, url, segments[4], segments[6]);
  }

  if (segments.length === 5 && segments[1] === "api" && segments[2] === "admin" &&
      segments[3] === "people" && segments[4]) {
    return handlePerson(request, env, admin, url, segments[4]);
  }

  return notFound();
}

export default {
  async scheduled(controller, env) {
    if (!env.DB) throw new Error("D1 binding is required for ingestion lease recovery");
    const scheduledAt = Number(controller?.scheduledTime);
    const now = Number.isFinite(scheduledAt)
      ? new Date(scheduledAt).toISOString()
      : new Date().toISOString();

    // Give one pending person erasure the Cron slot first. If object deletion
    // is incomplete or fails, leave the person frozen and retry next invocation.
    const erasure = await processPendingPersonErasure(env, now);
    // While an old upload lease is still alive, let unrelated people continue
    // normal ingestion; an actual storage-erasure pass keeps the Cron slot
    // exclusive until that person's Tigris work is complete.
    if (erasure.processed && !erasure.complete && !erasure.waitingForActiveOperations) return;

    await recoverPendingImportFileDeletions(env, now);
    await recoverExpiredImportJobs(env.DB, now);

    // Handle at most one ready text import per scheduled invocation. Every
    // write is guarded by the claim lease; a lost lease cannot commit evidence.
    const claimed = await claimNextImportJob(env.DB, null, now);
    if (!claimed) return;

    try {
      const extracted = await extractImportJob(env, claimed);
      await persistImportJobEvidence(env.DB, claimed, extracted, new Date().toISOString());
    } catch (error) {
      await recordImportProcessingFailure(env.DB, claimed, error, new Date().toISOString());
    }
  },

  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === "/admin" || url.pathname === "/admin/" || url.pathname.startsWith("/admin/")) {
      return handleAdminPage(request, env, ctx, url);
    }

    if (url.pathname === "/healthz" && request.method === "GET") {
      try {
        if (!env.DB) return json({ ok: false, database: "not_bound" }, 503);
        await env.DB.prepare("SELECT 1 AS ok").first();
        return json({
          ok: true,
          service: "persona-mirror-dev",
          database: "connected",
          objectStorage: getStorageStatus(env),
          adminApi: env.ADMIN_OWNER_EMAIL && env.ADMIN_EMAIL_ALLOWLIST
            ? "cloudflare_access_and_email_allowlist_required"
            : "disabled_until_admin_allowlist_is_configured",
        });
      } catch {
        return json({ ok: false, database: "unavailable" }, 503);
      }
    }

    if (url.pathname === "/api/admin" || url.pathname.startsWith("/api/admin/")) {
      if (!["GET", "POST", "PATCH"].includes(request.method)) {
        return json({ ok: false, error: "method_not_allowed" }, 405, { Allow: "GET, POST, PATCH" });
      }
      return handleAdmin(request, env, ctx, url);
    }

    if (url.pathname.startsWith("/api/share/")) {
      const segments = url.pathname.split("/");
      if (segments.length !== 4 || segments[1] !== "api" || segments[2] !== "share") return notFound();
      return handlePublicShareApi(request, env, segments[3]);
    }

    if (url.pathname.startsWith("/s/")) {
      const segments = url.pathname.split("/");
      if (segments.length !== 3 || !isShareToken(segments[2])) return notFound();
      if (request.method !== "GET" && request.method !== "HEAD") {
        return json({ ok: false, error: "method_not_allowed" }, 405, { Allow: "GET, HEAD" });
      }
      return serveShareAsset(SHARE_HTML, "text/html; charset=utf-8", request);
    }

    if (url.pathname === "/share/styles.css" || url.pathname === "/share/app.js") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return json({ ok: false, error: "method_not_allowed" }, 405, { Allow: "GET, HEAD" });
      }
      return url.pathname === "/share/styles.css"
        ? serveShareAsset(SHARE_CSS, "text/css; charset=utf-8", request)
        : serveShareAsset(SHARE_APP_JS, "text/javascript; charset=utf-8", request);
    }

    // Public AI and object-storage routes remain disabled.
    return notFound();
  },
};
