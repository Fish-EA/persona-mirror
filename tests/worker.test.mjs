import test from "node:test";
import assert from "node:assert/strict";
import { Script } from "node:vm";
import { createHash } from "node:crypto";
import worker from "../src/worker.mjs";
import { ADMIN_JS } from "../src/admin/assets.mjs";
import { getSurveyQuestions } from "../src/share/question-bank.mjs";

function makeDb() {
  const state = {
    admins: [],
    people: [],
    profiles: [],
    personaRevisions: [],
    evidence: [],
    evidenceRevisions: [],
    audits: [],
    importJobs: [],
    importFiles: [],
    importEvents: [],
    importFileEvents: [],
    storageObjects: [],
    shareLinks: [],
    surveySubmissions: [],
    writes: 0,
    rateCount: 0,
    diagnosticIncrements: [],
    erasureDiagnostics: {
      configuration_failures: 0,
      bucket_topology_blocks: 0,
      inventory_scope_blocks: 0,
      listing_failures: 0,
      object_delete_failures: 0,
      database_failures: 0,
      unexpected_failures: 0,
    },
  };

  function asPerson(row) {
    const evidence = state.evidence.filter((item) => item.person_id === row.id && !item.deleted_at);
    return {
      id: row.id,
      displayName: row.display_name,
      notes: row.notes,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      archivedAt: row.archived_at || null,
      erasureStatus: row.erasure_status || "active",
      erasureRequestedAt: row.erasure_requested_at || null,
      profileCount: state.profiles.filter((item) => item.person_id === row.id && !item.archived_at).length,
      evidenceCount: evidence.length,
      unreviewedEvidenceCount: evidence.filter((item) => item.verification_state === "unreviewed").length,
      latestEvidenceAt: evidence.map((item) => item.created_at).sort().at(-1) || null,
    };
  }

  const db = {
    state,
    prepare(sql) {
      let params = [];
      return {
        bind(...values) { params = values; return this; },
        async first() {
          if (sql.includes("FROM person_erasure_diagnostics")) {
            return {
              configurationFailures: state.erasureDiagnostics.configuration_failures,
              bucketTopologyBlocks: state.erasureDiagnostics.bucket_topology_blocks,
              inventoryScopeBlocks: state.erasureDiagnostics.inventory_scope_blocks,
              listingFailures: state.erasureDiagnostics.listing_failures,
              objectDeleteFailures: state.erasureDiagnostics.object_delete_failures,
              databaseFailures: state.erasureDiagnostics.database_failures,
              unexpectedFailures: state.erasureDiagnostics.unexpected_failures,
            };
          }
          if (sql.includes("FROM ingestion_jobs j") && sql.includes("j.status = 'queued'")) {
            const job = state.importJobs.find((item) => {
              if (item.job_type !== "import" || item.status !== "queued" ||
                  (item.available_at && item.available_at > params[0]) ||
                  Number(item.attempts || 0) >= Number(item.max_attempts || 3)) return false;
              const person = state.people.find((candidate) => candidate.id === item.person_id && !candidate.archived_at &&
                (candidate.erasure_status || "active") === "active");
              const files = state.importFiles.filter((file) => file.job_id === item.id && !file.deleted_at);
              return !!person && files.length > 0 && files.every((file) => file.upload_status === "uploaded");
            });
            return job ? { id: job.id } : null;
          }
          if (sql.includes("SELECT attempts, max_attempts AS maxAttempts") && sql.includes("FROM ingestion_jobs")) {
            const job = state.importJobs.find((item) =>
              item.id === params[0] && item.person_id === params[1] && item.job_type === "import" &&
              item.status === "running" && item.lease_token === params[2] &&
              item.lease_expires_at > params[3]
            );
            return job ? { attempts: job.attempts, maxAttempts: job.max_attempts } : null;
          }
          if (sql.includes("SELECT attempts FROM ingestion_jobs") && sql.includes("status = 'failed'")) {
            const job = state.importJobs.find((item) =>
              item.id === params[0] && item.person_id === params[1] && item.job_type === "import" && item.status === "failed"
            );
            return job ? { attempts: job.attempts } : null;
          }
          if (sql.includes("FROM ingestion_jobs WHERE id = ? AND lease_token = ?")) {
            const job = state.importJobs.find((item) => item.id === params[0] && item.lease_token === params[1]);
            return job ? {
              id: job.id, personId: job.person_id, jobType: job.job_type,
              status: job.status, attempts: job.attempts, maxAttempts: job.max_attempts,
              leaseExpiresAt: job.lease_expires_at, createdAt: job.created_at, startedAt: job.started_at,
            } : null;
          }
          if (sql.includes("FROM share_links sl JOIN people p") && sql.includes("WHERE sl.token_hash = ?")) {
            const link = state.shareLinks.find((item) => item.token_hash === params[0]);
            const person = link && state.people.find((item) => item.id === link.person_id);
            if (!link || !person) return null;
            return {
              id: link.id, surveyMode: link.survey_mode, permission: link.permission,
              expiresAt: link.expires_at || null, revokedAt: link.revoked_at || null,
              maxSubmissions: link.max_submissions, archivedAt: person.archived_at || null,
              erasureStatus: person.erasure_status || "active",
              submissionCount: state.surveySubmissions.filter((item) => item.share_link_id === link.id).length,
            };
          }
          if (sql.includes("SELECT id, erasure_status AS erasureStatus FROM people WHERE id = ? LIMIT 1")) {
            const row = state.people.find((item) => item.id === params[0]);
            return row ? { id: row.id, erasureStatus: row.erasure_status || "active" } : null;
          }
          if (sql.includes("FROM share_links WHERE id = ? AND person_id = ?")) {
            const row = state.shareLinks.find((item) => item.id === params[0] && item.person_id === params[1]);
            return row ? { id: row.id, revokedAt: row.revoked_at || null } : null;
          }
          if (sql.includes("SELECT 1 AS ok")) return { ok: 1 };
          if (sql.includes("SELECT id, erasure_status AS erasureStatus FROM people WHERE id = ?")) {
            const row = state.people.find((item) => item.id === params[0]);
            return row ? { id: row.id, erasureStatus: row.erasure_status || "active" } : null;
          }
          if (sql.includes("SELECT erasure_status AS erasureStatus FROM people WHERE id = ?")) {
            const row = state.people.find((item) => item.id === params[0]);
            return row ? { erasureStatus: row.erasure_status || "active" } : null;
          }
          if (sql.includes("f.delete_available_at AS deleteAvailableAt") && sql.includes("FROM ingestion_file_manifest f")) {
            const row = state.importFiles.find((item) => item.id === params[0] && item.person_id === params[1]);
            const person = row && state.people.find((item) => item.id === row.person_id && !item.archived_at &&
              (item.erasure_status || "active") === "active");
            const job = row && state.importJobs.find((item) => item.id === row.job_id);
            return row && person && job ? {
              id: row.id, jobId: row.job_id, objectKey: row.object_key,
              storageObjectId: row.storage_object_id || null,
              uploadStatus: row.upload_status, deletionStatus: row.deletion_status || "active",
              deleteAttempts: row.delete_attempts || 0, deleteAvailableAt: row.delete_available_at || null,
              deletedAt: row.deleted_at || null, jobStatus: job.status,
            } : null;
          }
          if (sql.includes("SELECT COUNT(*) AS activeFileCount FROM ingestion_file_manifest")) {
            return {
              activeFileCount: state.importFiles.filter((item) =>
                item.job_id === params[0] && !item.deleted_at && (item.deletion_status || "active") === "active"
              ).length,
            };
          }
          if (sql.includes("FROM ingestion_file_manifest f") && sql.includes("JOIN people p")) {
            const row = state.importFiles.find((item) =>
              item.id === params[0] && item.person_id === params[1] && !item.deleted_at
            );
            const person = row && state.people.find((item) => item.id === row.person_id && !item.archived_at &&
              (item.erasure_status || "active") === "active");
            const job = row && state.importJobs.find((item) => item.id === row.job_id && item.status !== "cancelled");
            return row && person && job ? {
              id: row.id, personId: row.person_id, jobId: row.job_id,
              originalFilename: row.original_filename, contentType: row.content_type,
              sizeBytes: Number(row.size_bytes), sha256: row.sha256,
              objectKey: row.object_key, uploadStatus: row.upload_status,
            } : null;
          }
          if (sql.includes("SELECT id FROM people WHERE id = ? LIMIT 1")) {
            const row = state.people.find((item) => item.id === params[0]);
            return row ? { id: row.id } : null;
          }
          if (sql.includes("SELECT id FROM people WHERE id = ? AND archived_at IS NULL")) {
            const row = state.people.find((item) => item.id === params[0] && !item.archived_at &&
              (item.erasure_status || "active") === "active");
            return row ? { id: row.id } : null;
          }
          if (sql.includes("FROM ingestion_jobs") && sql.includes("idempotency_key = ?")) {
            const row = state.importJobs.find((item) =>
              item.person_id === params[0] && item.job_type === "import" &&
              item.idempotency_key === params[1]
            );
            return row ? {
              id: row.id, status: row.status, attempts: row.attempts,
              maxAttempts: row.max_attempts, requestSha256: row.request_sha256,
              createdAt: row.created_at, updatedAt: row.updated_at,
            } : null;
          }
          if (sql.includes("FROM ingestion_file_manifest") && sql.includes("sha256 = ?")) {
            const row = state.importFiles.find((item) =>
              item.person_id === params[0] && item.sha256 === params[1] && !item.deleted_at
            );
            return row ? {
              id: row.id, jobId: row.job_id, originalFilename: row.original_filename,
            } : null;
          }
          if (sql.includes("SELECT id FROM admin_users WHERE role = 'owner'")) {
            return state.admins.find((row) => row.role === "owner" && row.is_active === 1) || null;
          }
          if (sql.includes("SELECT id, email, role, auth_provider, is_active FROM admin_users")) {
            return state.admins.find((row) => row.email.toLowerCase() === String(params[0]).toLowerCase()) || null;
          }
          if (sql.includes("SELECT COUNT(*) AS revisionCount, MAX(revision_number)")) {
            const revisions = state.evidenceRevisions.filter((revision) => revision.evidence_id === params[0]);
            return {
              revisionCount: revisions.length,
              maxRevisionNumber: revisions.length ? Math.max(...revisions.map((revision) => revision.revision_number)) : null,
            };
          }
          if (sql.includes("SELECT revision_number AS revisionNumber FROM persona_revisions WHERE id = ?")) {
            const revision = state.personaRevisions.find((item) => item.id === params[0]);
            return revision ? { revisionNumber: revision.revision_number } : null;
          }
          if (sql.includes("FROM persona_profiles WHERE person_id = ? AND archived_at IS NULL")) {
            const profile = state.profiles.find((item) => item.person_id === params[0] && !item.archived_at);
            return profile ? { id: profile.id, currentRevisionId: profile.current_revision_id || null } : null;
          }
          if (sql.includes("FROM evidence_items e") && sql.includes("e.person_id = ? AND e.id = ?")) {
            const row = state.evidence.find((item) => {
              const person = state.people.find((candidate) => candidate.id === item.person_id);
              return item.person_id === params[0] && item.id === params[1] && !item.deleted_at &&
                (!sql.includes("JOIN people p") || !person?.archived_at);
            });
            if (!row) return null;
            return {
              id: row.id,
              personId: row.person_id,
              sourceType: row.source_type,
              speaker: row.speaker,
              excerpt: row.excerpt,
              contextText: row.context_text,
              occurredAt: row.occurred_at || null,
              verificationState: row.verification_state,
              currentRevisionNumber: row.current_revision_number || 1,
              provenanceJson: row.provenance_json || "{}",
              createdAt: row.created_at,
              updatedAt: row.updated_at,
            };
          }
          if (sql.includes("INSERT INTO api_rate_limits")) {
            state.rateCount += 1;
            return { request_count: state.rateCount };
          }
          if (sql.includes("SELECT id, display_name AS displayName, archived_at AS archivedAt") &&
              sql.includes("FROM people WHERE id = ? LIMIT 1")) {
            const row = state.people.find((item) => item.id === params[0]);
            return row ? { id: row.id, displayName: row.display_name,
              archivedAt: row.archived_at || null, erasureStatus: row.erasure_status || "active" } : null;
          }
          if (sql.includes("FROM survey_submissions ss JOIN share_links sl") &&
              sql.includes("WHERE ss.id = ? AND sl.person_id = ?")) {
            const submission = state.surveySubmissions.find((item) => item.id === params[0]);
            const link = submission && state.shareLinks.find((entry) =>
              entry.id === submission.share_link_id && entry.person_id === params[1]
            );
            return submission && link ? {
              id: submission.id, shareLinkId: submission.share_link_id,
              answersJson: submission.answers_json, submittedAt: submission.submitted_at,
              surveyMode: link.survey_mode,
            } : null;
          }
          if (sql.includes("FROM survey_submissions ss JOIN share_links sl") &&
              sql.includes("WHERE sl.person_id = ?") && sql.includes("LIMIT 1")) {
            const submission = state.surveySubmissions
              .filter((item) => {
                const link = state.shareLinks.find((entry) => entry.id === item.share_link_id);
                return link && link.person_id === params[0];
              })
              .sort((a, b) => b.submitted_at.localeCompare(a.submitted_at))[0];
            if (!submission) return null;
            const link = state.shareLinks.find((item) => item.id === submission.share_link_id);
            return { id: submission.id, answersJson: submission.answers_json,
              submittedAt: submission.submitted_at, shareLinkId: submission.share_link_id,
              surveyMode: link.survey_mode };
          }
          if (sql.includes("FROM persona_profiles pp LEFT JOIN persona_revisions pr")) {
            const profile = state.profiles.find((item) => item.person_id === params[0] && !item.archived_at);
            if (!profile) return null;
            const revision = state.personaRevisions.find((item) => item.id === profile.current_revision_id);
            return {
              profileId: profile.id, profileTitle: profile.title,
              currentRevisionId: profile.current_revision_id || null,
              profileUpdatedAt: profile.updated_at,
              revisionNumber: revision?.revision_number ?? null,
              changeKind: revision?.change_kind ?? null,
              portraitStyle: revision?.portrait_style ?? null,
              revisionCreatedAt: revision?.created_at ?? null,
              resultJson: revision?.result_json ?? null,
            };
          }
          if (sql.includes("FROM people p WHERE p.id = ?")) {
            const row = state.people.find((item) => item.id === params[0]);
            if (!row || (sql.includes("WHERE p.archived_at IS NULL") && row.archived_at)) return null;
            return asPerson(row);
          }
          return null;
        },
        async all() {
          if (sql.includes("FROM evidence_items e JOIN people p") &&
              sql.includes("e.source_type = 'chat_text'") &&
              sql.includes("lower(trim(e.speaker)) = lower(?)")) {
            return {
              results: state.evidence.filter((item) => {
                const person = state.people.find((candidate) => candidate.id === item.person_id);
                return item.person_id === params[0] && item.source_type === "chat_text" &&
                  String(item.speaker || "").trim().toLowerCase() === String(params[1] || "").trim().toLowerCase() &&
                  ["verified", "corrected"].includes(item.verification_state) && !item.deleted_at &&
                  person && !person.archived_at && (person.erasure_status || "active") === "active";
              }).sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))
                .slice(0, 60).map((item) => ({
                  id: item.id, speaker: item.speaker, excerpt: item.excerpt,
                  occurredAt: item.occurred_at || null,
                  verificationState: item.verification_state,
                  revisionNumber: item.current_revision_number || 1,
                  provenanceJson: item.provenance_json || "{}",
                  createdAt: item.created_at,
                })),
            };
          }
          if (sql.includes("GROUP BY trim(e.speaker)")) {
            const groups = new Map();
            for (const item of state.evidence) {
              if (item.person_id !== params[0] || item.deleted_at ||
                  item.source_type !== "chat_text" ||
                  !["verified", "corrected"].includes(item.verification_state) ||
                  !String(item.speaker || "").trim()) continue;
              const speaker = String(item.speaker).trim();
              groups.set(speaker, (groups.get(speaker) || 0) + 1);
            }
            return { results: [...groups].map(([speaker, evidenceCount]) => ({ speaker, evidenceCount }))
              .sort((a, b) => b.evidenceCount - a.evidenceCount || a.speaker.localeCompare(b.speaker)) };
          }
          if (sql.includes("FROM survey_submissions ss JOIN share_links sl") && sql.includes("WHERE sl.person_id = ?")) {
            return {
              results: state.surveySubmissions.filter((submission) => {
                const link = state.shareLinks.find((item) => item.id === submission.share_link_id);
                return link && link.person_id === params[0];
              }).sort((a, b) => b.submitted_at.localeCompare(a.submitted_at)).map((submission) => {
                const link = state.shareLinks.find((item) => item.id === submission.share_link_id);
                return { id: submission.id, answersJson: submission.answers_json,
                  submittedAt: submission.submitted_at, surveyMode: link.survey_mode };
              }),
            };
          }
          if (sql.includes("FROM share_links sl") && sql.includes("WHERE sl.person_id = ?")) {
            return { results: state.shareLinks.filter((item) => item.person_id === params[0])
              .sort((a, b) => b.created_at.localeCompare(a.created_at)).map((item) => ({
                id: item.id, surveyMode: item.survey_mode, expiresAt: item.expires_at || null,
                maxSubmissions: item.max_submissions, createdAt: item.created_at, revokedAt: item.revoked_at || null,
                submissionCount: state.surveySubmissions.filter((submission) => submission.share_link_id === item.id).length,
              })) };
          }
          if (sql.includes("FROM ingestion_file_manifest") && sql.includes("deletion_status = 'pending'")) {
            return {
              results: state.importFiles.filter((item) =>
                (item.deletion_status || "active") === "pending" && item.deleted_at &&
                (!item.delete_available_at || item.delete_available_at <= params[0])
              ).slice(0, Number(params[1])).map((item) => ({
                id: item.id, jobId: item.job_id, objectKey: item.object_key,
                storageObjectId: item.storage_object_id || null,
                deleteAttempts: item.delete_attempts || 0,
              })),
            };
          }
          if (sql.includes("FROM ingestion_jobs") && sql.includes("lease_expires_at <= ?")) {
            return {
              results: state.importJobs.filter((job) =>
                job.job_type === "import" && job.status === "running" && job.lease_token &&
                job.lease_expires_at && job.lease_expires_at <= params[0]
              ).slice(0, Number(params[1])).map((job) => ({
                id: job.id, personId: job.person_id, attempts: job.attempts,
                maxAttempts: job.max_attempts, leaseToken: job.lease_token,
              })),
            };
          }
          if (sql.includes("FROM ingestion_file_manifest WHERE job_id = ?")) {
            return {
              results: state.importFiles.filter((item) => item.job_id === params[0] && !item.deleted_at)
                .sort((a, b) => a.created_at.localeCompare(b.created_at))
                .map((item) => ({
                  id: item.id, sourceKind: item.source_kind, origin: item.origin,
                  originalFilename: item.original_filename, contentType: item.content_type,
                  sizeBytes: item.size_bytes, sha256: item.sha256,
                  objectKey: item.object_key, storageObjectId: item.storage_object_id || null,
                  uploadStatus: item.upload_status,
                })),
            };
          }
          if (sql.includes("FROM ingestion_file_manifest f") && sql.includes("f.person_id = ?")) {
            return {
              results: state.importFiles
                .filter((item) => item.person_id === params[0] &&
                  (!sql.includes("f.person_id = ? AND f.deleted_at IS NULL") || !item.deleted_at))
                .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))
                .slice(0, Number(params[1]))
                .map((item) => ({
                  id: item.id, jobId: item.job_id, sourceKind: item.source_kind,
                  originalFilename: item.original_filename, contentType: item.content_type,
                  sizeBytes: item.size_bytes, sha256: item.sha256,
                  uploadStatus: item.upload_status, createdAt: item.created_at,
                  uploadedAt: item.uploaded_at || null,
                  deletionStatus: item.deletion_status || "active",
                  deletionErrorCode: item.delete_error_code || null,
                  deletionRetryAt: item.delete_available_at || null,
                  deletedAt: item.deleted_at || null,
                })),
            };
          }
          if (sql.includes("FROM ingestion_file_manifest WHERE job_id = ?")) {
            return {
              results: state.importFiles.filter((item) => item.job_id === params[0] && !item.deleted_at)
                .sort((a, b) => a.created_at.localeCompare(b.created_at))
                .map((item) => ({
                  id: item.id, sourceKind: item.source_kind,
                  originalFilename: item.original_filename, contentType: item.content_type,
                  sizeBytes: item.size_bytes, sha256: item.sha256,
                  objectKey: item.object_key, uploadStatus: item.upload_status,
                })),
            };
          }
          if (sql.includes("FROM ingestion_jobs j")) {
            return {
              results: state.importJobs.filter((job) => job.person_id === params[0] && job.job_type === "import")
                .slice(-Number(params[1])).reverse().map((job) => {
                  const files = state.importFiles.filter((file) => file.job_id === job.id && !file.deleted_at);
                  return {
                    id: job.id, status: job.status, attempts: job.attempts,
                    maxAttempts: job.max_attempts, errorCode: job.error_code,
                    createdAt: job.created_at, updatedAt: job.updated_at,
                    fileCount: files.length,
                    pendingUploadCount: files.filter((file) => ["pending_upload", "failed"].includes(file.upload_status)).length,
                    totalBytes: files.reduce((sum, file) => sum + file.size_bytes, 0),
                  };
                }),
            };
          }
          if (sql.includes("FROM people p")) {
            let rows = [...state.people];
            if (!sql.includes("WHERE 1 = 1")) rows = rows.filter((row) => !row.archived_at);
            if (sql.includes("instr(lower(")) {
              const needle = String(params[0] || "").toLowerCase();
              rows = rows.filter((row) => (row.display_name + " " + row.notes).toLowerCase().includes(needle));
            }
            return { results: rows.sort((a, b) => b.updated_at.localeCompare(a.updated_at)).map(asPerson).slice(0, 100) };
          }
          if (sql.includes("FROM evidence_revisions er LEFT JOIN admin_users")) {
            return {
              results: state.evidenceRevisions
                .filter((revision) => revision.evidence_id === params[0])
                .sort((a, b) => b.revision_number - a.revision_number)
                .slice(0, 50)
                .map((revision) => ({
                  id: revision.id,
                  revisionNumber: revision.revision_number,
                  snapshotJson: revision.snapshot_json,
                  changeReason: revision.change_reason || "",
                  createdAt: revision.created_at,
                  createdByEmail: revision.created_by_email || null,
                })),
            };
          }
          if (sql.includes("FROM persona_profiles")) {
            return {
              results: state.profiles
                .filter((row) => row.person_id === params[0] && !row.archived_at)
                .map((row) => ({
                  id: row.id,
                  title: row.title,
                  currentRevisionId: row.current_revision_id || null,
                  createdAt: row.created_at,
                  updatedAt: row.updated_at,
                })),
            };
          }
          if (sql.includes("FROM evidence_items e WHERE e.person_id = ?")) {
            let index = 1;
            const stateFilter = sql.includes("e.verification_state = ?");
            const searchFilter = sql.includes("instr(lower(e.speaker");
            const cursorFilter = sql.includes("e.created_at < ?");
            const verificationState = stateFilter ? params[index++] : null;
            const search = searchFilter ? String(params[index++]).toLowerCase() : "";
            const cursorCreatedAt = cursorFilter ? params[index++] : null;
            if (cursorFilter) index += 2;
            const limit = Number(params[index]);
            let rows = state.evidence.filter((row) =>
              row.person_id === params[0] && !row.deleted_at
            );
            if (verificationState) {
              rows = rows.filter((row) => row.verification_state === verificationState);
            }
            if (search) {
              rows = rows.filter((row) =>
                (String(row.speaker || "") + " " + String(row.excerpt || "") + " " + String(row.context_text || "")).toLowerCase().includes(search)
              );
            }
            if (cursorFilter) {
              const cursorId = params[index - 1];
              rows = rows.filter((row) =>
                row.created_at < cursorCreatedAt ||
                (row.created_at === cursorCreatedAt && row.id < cursorId)
              );
            }
            rows.sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
            return {
              results: rows.slice(0, limit).map((row) => ({
                id: row.id,
                sourceType: row.source_type,
                speaker: row.speaker,
                excerptPreview: String(row.excerpt || "").slice(0, 360),
                occurredAt: row.occurred_at || null,
                verificationState: row.verification_state,
                currentRevisionNumber: row.current_revision_number || 1,
                createdAt: row.created_at,
                updatedAt: row.updated_at,
                revisionCount: state.evidenceRevisions.filter((revision) => revision.evidence_id === row.id).length,
              })),
            };
          }
          if (sql.includes("FROM evidence_items") && sql.includes("GROUP BY verification_state")) {
            const grouped = new Map();
            for (const item of state.evidence.filter((row) => row.person_id === params[0] && !row.deleted_at)) {
              grouped.set(item.verification_state, (grouped.get(item.verification_state) || 0) + 1);
            }
            return { results: [...grouped].map(([verificationState, itemCount]) => ({ verificationState, itemCount })) };
          }
          return { results: [] };
        },
        async run() {
          const diagnosticMatch = /^UPDATE person_erasure_diagnostics SET ([a-z_]+)/.exec(sql);
          if (diagnosticMatch) {
            const column = diagnosticMatch[1];
            if (!sql.includes(" = " + column + " + 1 WHERE singleton = 'global'") ||
                !Object.hasOwn(state.erasureDiagnostics, column)) throw new Error("unknown diagnostic column");
            state.erasureDiagnostics[column] += 1;
            state.diagnosticIncrements.push({ column, sql, params });
            return { success: true, meta: { changes: 1 } };
          }
          if (sql.startsWith("UPDATE people SET erasure_status = 'pending'")) {
            const row = state.people.find((item) => item.id === params[2] &&
              (item.erasure_status || "active") === "active");
            if (row) {
              row.erasure_status = "pending";
              row.erasure_requested_at = params[0];
              row.updated_at = params[1];
            }
            return { success: true, meta: { changes: row ? 1 : 0 } };
          }
          if (sql.startsWith("UPDATE ingestion_jobs") && sql.includes("SET status = 'cancelled'") &&
              sql.includes("WHERE person_id = ? AND status IN ('queued','running')")) {
            const matching = state.importJobs.filter((item) => item.person_id === params[3] &&
              ["queued", "running"].includes(item.status));
            for (const row of matching) {
              row.status = "cancelled";
              row.cancelled_at = params[0];
              row.completed_at = params[1];
              row.updated_at = params[2];
              row.started_at = null;
              row.lease_expires_at = null;
              row.lease_token = null;
            }
            return { success: true, meta: { changes: matching.length } };
          }
          if (sql.startsWith("UPDATE share_links SET revoked_at")) {
            if (sql.includes("WHERE id = ? AND person_id = ?")) {
              const row = state.shareLinks.find((item) => item.id === params[1] && item.person_id === params[2] && !item.revoked_at);
              if (row) row.revoked_at = params[0];
              return { success: true, meta: { changes: row ? 1 : 0 } };
            }
            const matching = state.shareLinks.filter((item) => item.person_id === params[1] && !item.revoked_at);
            for (const row of matching) row.revoked_at = params[0];
            return { success: true, meta: { changes: matching.length } };
          }
          if (sql.startsWith("UPDATE ingestion_file_manifest") && sql.includes("SET upload_status = 'deleted'")) {
            const row = state.importFiles.find((item) =>
              item.id === params[2] && item.person_id === params[3] &&
              !item.deleted_at && (item.deletion_status || "active") === "active"
            );
            const job = row && state.importJobs.find((item) => item.id === params[4] && item.status !== "running");
            if (row && job) {
              row.upload_status = "deleted";
              row.deleted_at = params[0];
              row.deletion_status = "pending";
              row.delete_attempts = 0;
              row.delete_available_at = params[1];
              row.delete_error_code = null;
              return { success: true, meta: { changes: 1 } };
            }
            return { success: true, meta: { changes: 0 } };
          }
          if (sql.startsWith("UPDATE ingestion_file_manifest") && sql.includes("SET deletion_status = 'deleted'")) {
            const row = state.importFiles.find((item) =>
              item.id === params[0] && (item.deletion_status || "active") === "pending" && item.deleted_at
            );
            if (row) {
              row.deletion_status = "deleted";
              row.delete_available_at = null;
              row.delete_error_code = null;
            }
            return { success: true, meta: { changes: row ? 1 : 0 } };
          }
          if (sql.startsWith("UPDATE ingestion_file_manifest") && sql.includes("SET delete_attempts = ?")) {
            const row = state.importFiles.find((item) =>
              item.id === params[3] && (item.deletion_status || "active") === "pending" && item.deleted_at
            );
            if (row) {
              row.delete_attempts = params[0];
              row.delete_available_at = params[1];
              row.delete_error_code = params[2];
            }
            return { success: true, meta: { changes: row ? 1 : 0 } };
          }
          if (sql.startsWith("UPDATE ingestion_jobs")) {
            let row = null;
            if (sql.includes("SET status = 'running'")) {
              row = state.importJobs.find((item) => item.id === params[4] && item.status === "queued" &&
                item.available_at <= params[5] && item.attempts < item.max_attempts);
              const files = state.importFiles.filter((file) => file.job_id === params[4] && !file.deleted_at);
              const person = row && state.people.find((item) => item.id === row.person_id && !item.archived_at &&
              (item.erasure_status || "active") === "active");
              if (row && person && files.length && files.every((file) => file.upload_status === "uploaded")) {
                row.status = "running"; row.attempts += 1; row.started_at = params[0];
                row.lease_expires_at = params[1]; row.lease_token = params[2]; row.updated_at = params[3];
                row.error_code = null;
                return { success: true, meta: { changes: 1 } };
              }
              return { success: true, meta: { changes: 0 } };
            }
            if (sql.includes("SET lease_expires_at = ?")) {
              row = state.importJobs.find((item) => item.id === params[2] && item.person_id === params[3] &&
                item.status === "running" && item.lease_token === params[4] && item.lease_expires_at > params[5]);
              if (row) { row.lease_expires_at = params[0]; row.updated_at = params[1]; }
              return { success: true, meta: { changes: row ? 1 : 0 } };
            }
            if (sql.includes("SET status = 'succeeded'")) {
              row = state.importJobs.find((item) => item.id === params[3] && item.person_id === params[4] &&
                item.status === "running" && item.lease_token === params[5] && item.lease_expires_at > params[6]);
              if (row) {
                row.status = "succeeded"; row.result_json = params[0]; row.completed_at = params[1];
                row.updated_at = params[2]; row.started_at = null; row.lease_expires_at = null; row.lease_token = null;
              }
              return { success: true, meta: { changes: row ? 1 : 0 } };
            }
            if (sql.includes("SET status = ?") && sql.includes("last_error_at = ?") && sql.includes("lease_expires_at > ?")) {
              row = state.importJobs.find((item) => item.id === params[6] && item.person_id === params[7] &&
                item.status === "running" && item.lease_token === params[8] && item.lease_expires_at > params[9]);
              if (row) {
                row.status = params[0]; row.available_at = params[1]; row.error_code = params[2];
                row.last_error_at = params[3]; row.completed_at = params[4]; row.updated_at = params[5];
                row.started_at = null; row.lease_expires_at = null; row.lease_token = null;
              }
              return { success: true, meta: { changes: row ? 1 : 0 } };
            }
            if (sql.includes("SET status = 'cancelled'") && sql.includes("NOT EXISTS (SELECT 1 FROM ingestion_file_manifest")) {
              row = state.importJobs.find((item) => item.id === params[3] && item.person_id === params[4] && item.status === "queued");
              const remaining = state.importFiles.some((file) => file.job_id === params[5] &&
                !file.deleted_at && (file.deletion_status || "active") === "active");
              if (row && !remaining) {
                row.status = "cancelled"; row.cancelled_at = params[0]; row.completed_at = params[1];
                row.updated_at = params[2]; row.started_at = null; row.lease_expires_at = null;
                row.lease_token = null; row.error_code = "all_import_files_deleted";
              } else row = null;
              return { success: true, meta: { changes: row ? 1 : 0 } };
            }
            if (sql.includes("SET status = 'cancelled'")) {
              row = state.importJobs.find((item) => item.id === params[3] && item.person_id === params[4] &&
                ["queued", "running"].includes(item.status));
              if (row) {
                row.status = "cancelled"; row.cancelled_at = params[0]; row.completed_at = params[1];
                row.updated_at = params[2]; row.started_at = null; row.lease_expires_at = null; row.lease_token = null;
              }
              return { success: true, meta: { changes: row ? 1 : 0 } };
            }
            if (sql.includes("SET status = 'queued'") && sql.includes("attempts = 0")) {
              row = state.importJobs.find((item) => item.id === params[3] && item.person_id === params[4] && item.status === "failed");
              if (row) {
                row.status = "queued"; row.attempts = 0; row.error_code = null; row.available_at = params[0];
                row.last_error_at = params[1]; row.updated_at = params[2]; row.started_at = null;
                row.lease_expires_at = null; row.lease_token = null; row.completed_at = null; row.cancelled_at = null;
              }
              return { success: true, meta: { changes: row ? 1 : 0 } };
            }
            if (sql.includes("lease_expires_at <= ?")) {
              row = state.importJobs.find((item) => item.id === params[6] && item.status === "running" &&
                item.lease_token === params[7] && item.lease_expires_at <= params[8]);
              if (row) {
                row.status = params[0]; row.available_at = params[1]; row.error_code = params[2];
                row.last_error_at = params[3]; row.updated_at = params[4]; row.completed_at = params[5];
                row.started_at = null; row.lease_expires_at = null; row.lease_token = null;
              }
              return { success: true, meta: { changes: row ? 1 : 0 } };
            }
          }
          if (sql.startsWith("UPDATE ingestion_file_manifest SET upload_status = 'uploaded'")) {
            const row = state.importFiles.find((item) =>
              item.id === params[2] && item.person_id === params[3] &&
              ["pending_upload", "failed"].includes(item.upload_status) && !item.deleted_at
            );
            const person = state.people.find((item) => item.id === params[4] && !item.archived_at);
            const job = state.importJobs.find((item) => item.id === params[5] && item.status !== "cancelled");
            if (row && person && job) {
              row.upload_status = "uploaded";
              row.storage_object_id = params[0];
              row.uploaded_at = params[1];
              return { success: true, meta: { changes: 1 } };
            }
            return { success: true, meta: { changes: 0 } };
          } else if (sql.startsWith("UPDATE storage_objects SET deleted_at")) {
            const row = state.storageObjects.find((item) =>
              item.id === params[1] && item.object_key === params[2]
            );
            if (row) row.deleted_at = row.deleted_at || params[0];
          } else if (sql.startsWith("INSERT INTO storage_objects")) {
            const row = state.importFiles.find((item) =>
              item.id === params[5] && item.storage_object_id === params[6] && item.upload_status === "uploaded"
            );
            if (row) state.storageObjects.push({
              id: params[0], person_id: row.person_id, provider: params[1],
              bucket_name: params[2], object_key: row.object_key,
              original_filename: row.original_filename, content_type: row.content_type,
              size_bytes: row.size_bytes, sha256: row.sha256, encryption_mode: "server",
              created_by: params[3], created_at: params[4],
            });
          } else if (sql.startsWith("INSERT INTO ingestion_job_events") && sql.includes("'upload_completed'")) {
            const row = state.importFiles.find((item) =>
              item.id === params[5] && item.storage_object_id === params[6] && item.upload_status === "uploaded"
            );
            if (row) state.importEvents.push({
              id: params[0], job_id: params[1], event_type: "upload_completed",
              details_json: params[2], created_by: params[3], created_at: params[4],
            });
          } else if (sql.startsWith("INSERT INTO survey_submissions") && sql.includes("SELECT ?, sl.id")) {
            const link = state.shareLinks.find((item) => item.token_hash === params[3]);
            const person = link && state.people.find((item) => item.id === link.person_id);
            const count = link ? state.surveySubmissions.filter((item) => item.share_link_id === link.id).length : 0;
            const valid = link && person && !link.revoked_at && !person.archived_at &&
              (person.erasure_status || "active") === "active" &&
              (!link.expires_at || link.expires_at > params[4]) &&
              ["survey_only", "survey_and_initial_result"].includes(link.permission) &&
              count < Number(link.max_submissions || 1);
            if (valid) state.surveySubmissions.push({
              id: params[0], share_link_id: link.id, answers_json: params[1], submitted_at: params[2],
            });
            return { success: true, meta: { changes: valid ? 1 : 0 } };
          } else if (sql.startsWith("INSERT INTO share_links")) {
            state.shareLinks.push({ id: params[0], person_id: params[1], token_hash: params[2], permission: "survey_only",
              survey_mode: params[3], expires_at: params[4], max_submissions: params[5], created_by: params[6],
              created_at: params[7], revoked_at: null });
          } else if (sql.startsWith("INSERT INTO ingestion_jobs")) {
            state.importJobs.push({
              id: params[0], person_id: params[1], job_type: "import",
              status: "queued", input_object_ids_json: "[]", attempts: 0,
              created_by: params[2], created_at: params[3], updated_at: params[4],
              idempotency_key: params[5], request_sha256: params[6],
              max_attempts: 3, available_at: params[7],
            });
          } else if (sql.startsWith("INSERT INTO ingestion_file_manifest")) {
            state.importFiles.push({
              id: params[0], person_id: params[1], job_id: params[2],
              source_kind: params[3], origin: params[4], original_filename: params[5],
              content_type: params[6], size_bytes: params[7], sha256: params[8],
              object_key: params[9], upload_status: "pending_upload",
              created_by: params[10], created_at: params[11], deleted_at: null,
            });
          } else if (sql.startsWith("INSERT INTO ingestion_file_events")) {
            const typeMatch = sql.match(/SELECT \?, \?, \?, '([^']+)'/);
            const file = state.importFiles.find((item) => item.id === params[1]);
            if (file && (typeMatch?.[1] === "delete_requested" || file.deleted_at)) {
              state.importFileEvents.push({
                id: params[0], file_id: params[1], job_id: params[2],
                event_type: typeMatch?.[1] || "delete_requested", details_json: params[3],
                created_by: params[4], created_at: params[5],
              });
            }
          } else if (sql.startsWith("INSERT INTO ingestion_job_events")) {
            const staticType = sql.match(/'([a-z_]+)'/);
            const eventType = staticType ? staticType[1] : params[2];
            const job = state.importJobs.find((item) => item.id === params[1]);
            const shouldInsert = eventType !== "cancelled" ||
              (job?.status === "cancelled" && job.error_code === "all_import_files_deleted");
            if (shouldInsert) state.importEvents.push({
              id: params[0], job_id: params[1], event_type: eventType,
              details_json: params[2], created_by: params[3], created_at: params[4],
            });
          } else if (sql.startsWith("INSERT OR IGNORE INTO admin_users")) {
            if (!state.admins.some((row) => row.email.toLowerCase() === String(params[1]).toLowerCase())) {
              state.admins.push({
                id: params[0],
                email: params[1],
                role: "owner",
                auth_provider: "cloudflare_access",
                is_active: 1,
              });
            }
          } else if (sql.startsWith("UPDATE admin_users SET last_login_at")) {
            state.writes += 1;
          } else if (sql.startsWith("INSERT INTO persona_profiles")) {
            const person = state.people.find((item) => item.id === params[1] && !item.archived_at &&
              (item.erasure_status || "active") === "active");
            const existing = state.profiles.some((item) => item.person_id === params[5] && !item.archived_at);
            if (person && !existing) state.profiles.push({
              id: params[0], person_id: params[1], title: "默认人格档案",
              current_revision_id: null, created_at: params[2], updated_at: params[3], archived_at: null,
            });
            return { success: true, meta: { changes: person && !existing ? 1 : 0 } };
          } else if (sql.startsWith("INSERT INTO people")) {
            state.people.push({
              id: params[0],
              display_name: params[1],
              notes: params[2],
              created_at: params[3],
              updated_at: params[4],
              archived_at: null,
            });
          } else if (sql.startsWith("UPDATE people SET display_name")) {
            const row = state.people.find((item) => item.id === params[3]);
            if (row && !row.archived_at) {
              row.display_name = params[0];
              row.notes = params[1];
              row.updated_at = params[2];
            }
          } else if (sql.startsWith("UPDATE people SET archived_at = NULL")) {
            const row = state.people.find((item) => item.id === params[1]);
            if (row) { row.archived_at = null; row.updated_at = params[0]; }
          } else if (sql.startsWith("UPDATE people SET archived_at = ?")) {
            const row = state.people.find((item) => item.id === params[2]);
            if (row) { row.archived_at = params[0]; row.updated_at = params[1]; }
          } else if (sql.startsWith("UPDATE evidence_items SET speaker")) {
            const row = state.evidence.find((item) =>
              item.id === params[7] && item.person_id === params[8] && !item.deleted_at &&
              (item.current_revision_number || 1) === params[9]
            );
            const person = state.people.find((item) => item.id === params[10]);
            if (row && person && !person.archived_at) {
              row.speaker = params[0];
              row.excerpt = params[1];
              row.context_text = params[2];
              row.occurred_at = params[3];
              row.verification_state = params[4];
              row.current_revision_number = params[5];
              row.updated_at = params[6];
              return { success: true, meta: { changes: 1 } };
            }
            return { success: true, meta: { changes: 0 } };
          } else if (sql.startsWith("INSERT INTO evidence_revisions")) {
            const evidenceId = params[1];
            const expectedRevision = sql.includes("SELECT ?, ?, 1,")
              ? params[5]
              : params[8];
            const expectedUpdatedAt = sql.includes("SELECT ?, ?, 1,")
              ? params[6]
              : params[9];
            const evidence = state.evidence.find((item) =>
              item.id === evidenceId &&
              (item.current_revision_number || 1) === expectedRevision &&
              item.updated_at === expectedUpdatedAt
            );
            if (evidence) {
              state.evidenceRevisions.push(sql.includes("SELECT ?, ?, 1,")
                ? {
                    id: params[0], evidence_id: params[1], revision_number: 1,
                    snapshot_json: params[2], change_reason: "原始导入快照（系统补录）",
                    created_by: null, created_at: params[3],
                  }
                : {
                    id: params[0], evidence_id: params[1], revision_number: params[2],
                    snapshot_json: params[3], change_reason: params[4],
                    created_by: params[5], created_at: params[6],
                  });
            }
          } else if (sql.startsWith("INSERT INTO persona_revisions")) {
            const profile = state.profiles.find((item) => item.id === params[11] &&
              item.person_id === params[12] && !item.archived_at);
            const person = profile && state.people.find((item) => item.id === profile.person_id &&
              !item.archived_at && (item.erasure_status || "active") === "active");
            if (profile && person) {
              const revisionNumber = Math.max(0, ...state.personaRevisions
                .filter((item) => item.profile_id === profile.id)
                .map((item) => item.revision_number)) + 1;
              state.personaRevisions.push({
                id: params[0], profile_id: profile.id, revision_number: revisionNumber,
                change_kind: params[1], summary: params[2], portrait_style: params[3],
                full_prompt: params[4], compact_prompt: params[5], samples_json: params[6],
                result_json: params[7], evidence_manifest_json: params[8],
                created_by: params[9], created_at: params[10],
              });
              return { success: true, meta: { changes: 1 } };
            }
            return { success: true, meta: { changes: 0 } };
          } else if (sql.startsWith("UPDATE persona_profiles SET title = ?")) {
            const profile = state.profiles.find((item) => item.id === params[3] &&
              item.person_id === params[4] && !item.archived_at);
            const person = state.people.find((item) => item.id === params[5] &&
              !item.archived_at && (item.erasure_status || "active") === "active");
            const revision = state.personaRevisions.find((item) => item.id === params[6] &&
              item.profile_id === params[3]);
            if (profile && person && revision) {
              profile.title = params[0];
              profile.current_revision_id = params[1];
              profile.updated_at = params[2];
              return { success: true, meta: { changes: 1 } };
            }
            return { success: true, meta: { changes: 0 } };
          } else if (sql.startsWith("INSERT INTO audit_log") && sql.includes("SELECT ?, ?, ?, 'evidence_item'")) {
            state.audits.push({
              id: params[0], actor_id: params[1], action: params[2],
              target_type: "evidence_item", target_id: params[3],
              details_json: params[4], created_at: params[5],
            });
          } else if (sql.startsWith("INSERT INTO audit_log") && sql.includes("'import.file.upload'")) {
            const row = state.importFiles.find((item) =>
              item.id === params[5] && item.storage_object_id === params[6] && item.upload_status === "uploaded"
            );
            if (row) state.audits.push({
              id: params[0], actor_id: params[1], action: "import.file.upload",
              target_type: "ingestion_file", target_id: params[2],
              details_json: params[3], created_at: params[4],
            });
          } else if (sql.startsWith("INSERT INTO audit_log") && sql.includes("'import.file.upload_failed'")) {
            state.audits.push({
              id: params[0], actor_id: params[1], action: "import.file.upload_failed",
              target_type: "ingestion_file", target_id: params[2],
              details_json: params[3], created_at: params[4],
            });
          } else if (sql.startsWith("INSERT INTO audit_log")) {
            const parameterizedAction = sql.includes("VALUES (?, ?, ?, 'person'");
            const actionMatch = sql.match(/VALUES \(\?, \?, '([^']+)'/);
            const selectActionMatch = sql.match(/SELECT \?, \?, '([^']+)'/);
            state.audits.push({
              id: params[0],
              actor_id: params[1],
              action: parameterizedAction ? params[2] : (actionMatch?.[1] || selectActionMatch?.[1]),
              target_id: parameterizedAction ? params[3] : params[2],
              details_json: parameterizedAction ? params[4] : params[3],
              created_at: parameterizedAction ? params[5] : params[4],
            });
          }
          return { success: true, meta: { changes: 1 } };
        },
      };
    },
    async batch(statements) {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      return results;
    },
  };
  return db;
}

const envFor = (DB) => ({
  DB,
  ADMIN_OWNER_EMAIL: "owner@example.com",
  ADMIN_EMAIL_ALLOWLIST: "owner@example.com",
});

const ownerContext = {
  access: { getIdentity: async () => ({ email: "owner@example.com" }) },
};

test("health endpoint is read-only and does not disclose storage credentials", async () => {
  const DB = makeDb();
  const response = await worker.fetch(
    new Request("https://dev.example.test/healthz"),
    { ...envFor(DB), STORAGE_PROVIDER: "tigris", STORAGE_BUCKET: "persona-mirror-dev",
      STORAGE_ACCESS_KEY_ID: "never-return-this", STORAGE_SECRET_ACCESS_KEY: "also-secret" },
    {},
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.database, "connected");
  assert.equal(body.objectStorage.configured, true);
  assert.ok(!JSON.stringify(body).includes("never-return-this"));
  assert.ok(!JSON.stringify(body).includes("also-secret"));
});

test("admin identity endpoint is closed without Cloudflare Access", async () => {
  const response = await worker.fetch(
    new Request("https://dev.example.test/api/admin/me"),
    envFor(makeDb()),
    {},
  );
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error, "cloudflare_access_required");
});

test("person erasure diagnostics are anonymous, read-only, and Owner-only", async () => {
  const DB = makeDb();
  Object.assign(DB.state.erasureDiagnostics, {
    configuration_failures: 2, bucket_topology_blocks: 1, inventory_scope_blocks: 3,
    listing_failures: 4, object_delete_failures: 5, database_failures: 6,
    unexpected_failures: 7,
  });
  const env = envFor(DB);
  let response = await worker.fetch(
    new Request("https://dev.example.test/api/admin/person-erasure/diagnostics"),
    env, ownerContext,
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual((await response.json()).diagnostics, {
    configurationFailures: 2, bucketTopologyBlocks: 1, inventoryScopeBlocks: 3,
    listingFailures: 4, objectDeleteFailures: 5, databaseFailures: 6, unexpectedFailures: 7,
  });

  response = await worker.fetch(
    new Request("https://dev.example.test/api/admin/person-erasure/diagnostics", { method: "POST" }),
    env, ownerContext,
  );
  assert.equal(response.status, 405);
  assert.equal((await response.json()).error, "method_not_allowed");

  DB.state.admins.push({
    id: "admin-diagnostics", email: "admin@example.com", role: "admin",
    auth_provider: "cloudflare_access", is_active: 1,
  });
  const adminEnv = { ...env, ADMIN_EMAIL_ALLOWLIST: "owner@example.com,admin@example.com" };
  const adminContext = { access: { getIdentity: async () => ({ email: "admin@example.com" }) } };
  response = await worker.fetch(
    new Request("https://dev.example.test/api/admin/person-erasure/diagnostics"),
    adminEnv, adminContext,
  );
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, "owner_required");

  response = await worker.fetch(
    new Request("https://dev.example.test/api/admin/person-erasure/diagnostics"),
    env, {},
  );
  assert.equal(response.status, 401);
});

test("admin API requires explicit allowlist configuration", async () => {
  const DB = makeDb();
  const response = await worker.fetch(
    new Request("https://dev.example.test/api/admin/me"),
    { DB, ADMIN_OWNER_EMAIL: "owner@example.com" },
    ownerContext,
  );
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, "admin_access_not_configured");
});

test("owner can bootstrap, list people, and create a person through protected API", async () => {
  const DB = makeDb();
  const env = envFor(DB);

  let response = await worker.fetch(
    new Request("https://dev.example.test/api/admin/me"),
    env,
    ownerContext,
  );
  assert.equal(response.status, 200);
  assert.equal((await response.json()).admin.role, "owner");

  response = await worker.fetch(
    new Request("https://dev.example.test/api/admin/people"),
    env,
    ownerContext,
  );
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).people, []);

  response = await worker.fetch(
    new Request("https://dev.example.test/api/admin/people", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Origin": "https://dev.example.test" },
      body: JSON.stringify({ displayName: "测试档案", notes: "只用于 API 测试" }),
    }),
    env,
    ownerContext,
  );
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.person.displayName, "测试档案");
  assert.equal(body.person.evidenceCount, 0);
  assert.equal(DB.state.people.length, 1);
  assert.equal(DB.state.audits.length, 1);
});

test("admin can search people and read profile and evidence summaries", async () => {
  const DB = makeDb();
  const env = envFor(DB);
  DB.state.people.push({
    id: "person-1", display_name: "林同学", notes: "来自访谈",
    created_at: "2026-12-26T10:00:00.000Z", updated_at: "2026-12-26T10:00:00.000Z",
    archived_at: null,
  });
  DB.state.profiles.push({
    id: "profile-1", person_id: "person-1", title: "主档案",
    current_revision_id: "revision-1", created_at: "2026-12-26T10:00:00.000Z",
    updated_at: "2026-12-26T10:00:00.000Z", archived_at: null,
  });
  DB.state.evidence.push(
    { person_id: "person-1", verification_state: "unreviewed", created_at: "2026-12-26T10:01:00.000Z" },
    { person_id: "person-1", verification_state: "verified", created_at: "2026-12-26T10:02:00.000Z" },
  );

  let response = await worker.fetch(
    new Request("https://dev.example.test/api/admin/people?q=林同学"),
    env,
    ownerContext,
  );
  assert.equal(response.status, 200);
  const list = await response.json();
  assert.equal(list.people.length, 1);
  assert.equal(list.people[0].evidenceCount, 2);
  assert.equal(list.people[0].unreviewedEvidenceCount, 1);

  response = await worker.fetch(
    new Request("https://dev.example.test/api/admin/people/person-1"),
    env,
    ownerContext,
  );
  assert.equal(response.status, 200);
  const detail = await response.json();
  assert.equal(detail.person.id, "person-1");
  assert.equal(detail.profiles[0].currentRevisionId, "revision-1");
  assert.deepEqual(detail.evidenceSummary, {
    total: 2, unreviewed: 1, verified: 1, corrected: 0, rejected: 0,
  });
});

test("admin can browse evidence with verification filters, keyset pagination, and revision counts", async () => {
  const DB = makeDb();
  const env = envFor(DB);
  DB.state.people.push({
    id: "person-evidence", display_name: "证据测试人物", notes: "",
    created_at: "2026-12-26T09:00:00.000Z", updated_at: "2026-12-26T09:00:00.000Z",
    archived_at: null,
  });
  DB.state.evidence.push(
    {
      id: "evidence-1", person_id: "person-evidence", source_type: "chat_text",
      speaker: "本人", excerpt: "喜欢先观察再做决定", context_text: "访谈片段",
      occurred_at: "2026-12-20T10:00:00.000Z", verification_state: "unreviewed",
      current_revision_number: 1, created_at: "2026-12-26T10:00:00.000Z",
      updated_at: "2026-12-26T10:00:00.000Z", deleted_at: null,
    },
    {
      id: "evidence-2", person_id: "person-evidence", source_type: "questionnaire",
      speaker: "本人", excerpt: "遇到冲突时会先整理事实", context_text: "",
      occurred_at: null, verification_state: "unreviewed",
      current_revision_number: 2, created_at: "2026-12-26T10:02:00.000Z",
      updated_at: "2026-12-26T10:02:00.000Z", deleted_at: null,
    },
    {
      id: "evidence-3", person_id: "person-evidence", source_type: "manual_note",
      speaker: "朋友", excerpt: "表达偏好较为克制", context_text: "",
      occurred_at: null, verification_state: "unreviewed",
      current_revision_number: 1, created_at: "2026-12-26T10:01:00.000Z",
      updated_at: "2026-12-26T10:01:00.000Z", deleted_at: null,
    },
    {
      id: "evidence-deleted", person_id: "person-evidence", source_type: "chat_text",
      speaker: "本人", excerpt: "已删除条目", context_text: "",
      verification_state: "unreviewed", created_at: "2026-12-26T10:04:00.000Z",
      updated_at: "2026-12-26T10:04:00.000Z", deleted_at: "2026-12-26T10:05:00.000Z",
    },
    {
      id: "evidence-other-person", person_id: "someone-else", source_type: "chat_text",
      speaker: "本人", excerpt: "另一人物的资料", context_text: "",
      verification_state: "unreviewed", created_at: "2026-12-26T10:03:00.000Z",
      updated_at: "2026-12-26T10:03:00.000Z", deleted_at: null,
    },
  );
  DB.state.evidenceRevisions.push(
    { evidence_id: "evidence-2" },
    { evidence_id: "evidence-2" },
    { evidence_id: "evidence-3" },
  );

  let response = await worker.fetch(
    new Request("https://dev.example.test/api/admin/people/person-evidence/evidence?state=unreviewed&limit=2"),
    env,
    ownerContext,
  );
  assert.equal(response.status, 200);
  const firstPage = await response.json();
  assert.deepEqual(firstPage.evidence.map((item) => item.id), ["evidence-2", "evidence-3"]);
  assert.equal(firstPage.evidence[0].revisionCount, 2);
  assert.equal(firstPage.evidence[0].sourceType, "questionnaire");
  assert.ok(firstPage.nextCursor);
  assert.equal(Object.hasOwn(firstPage.evidence[0], "contextText"), false);

  const query = new URLSearchParams({ state: "unreviewed", limit: "2", cursor: firstPage.nextCursor });
  response = await worker.fetch(
    new Request("https://dev.example.test/api/admin/people/person-evidence/evidence?" + query.toString()),
    env,
    ownerContext,
  );
  assert.equal(response.status, 200);
  const secondPage = await response.json();
  assert.deepEqual(secondPage.evidence.map((item) => item.id), ["evidence-1"]);
  assert.equal(secondPage.nextCursor, null);

  response = await worker.fetch(
    new Request("https://dev.example.test/api/admin/people/person-evidence/evidence?q=偏好&state=unreviewed"),
    env,
    ownerContext,
  );
  assert.equal(response.status, 200);
  const filtered = await response.json();
  assert.deepEqual(filtered.evidence.map((item) => item.id), ["evidence-3"]);
});

test("evidence list rejects invalid filters, cursors, and limits", async () => {
  const DB = makeDb();
  const env = envFor(DB);
  DB.state.people.push({
    id: "person-4", display_name: "测试档案", notes: "",
    created_at: "2026-12-26T09:00:00.000Z", updated_at: "2026-12-26T09:00:00.000Z",
    archived_at: null,
  });

  const cases = [
    ["/api/admin/people/person-4/evidence?state=unknown", "invalid_evidence_verification_state"],
    ["/api/admin/people/person-4/evidence?limit=101", "evidence_limit_must_be_1_to_100"],
    ["/api/admin/people/person-4/evidence?limit=0", "evidence_limit_must_be_1_to_100"],
    ["/api/admin/people/person-4/evidence?cursor=invalid", "invalid_evidence_cursor"],
  ];

  for (const [path, expectedError] of cases) {
    const response = await worker.fetch(
      new Request("https://dev.example.test" + path),
      env,
      ownerContext,
    );
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, expectedError);
  }
});

test("admin can read an evidence item with context and immutable revision history", async () => {
  const DB = makeDb();
  const env = envFor(DB);
  DB.state.people.push({
    id: "person-detail", display_name: "证据详情人物", notes: "",
    created_at: "2026-12-26T09:00:00.000Z", updated_at: "2026-12-26T09:00:00.000Z",
    archived_at: null,
  });
  DB.state.evidence.push(
    {
      id: "evidence-detail", person_id: "person-detail", source_type: "chat_image",
      speaker: "本人", excerpt: "先观察一下再回答", context_text: "完整对话上下文",
      occurred_at: "2026-12-20T10:00:00.000Z", verification_state: "corrected",
      current_revision_number: 2,
      provenance_json: JSON.stringify({ importName: "conversation-01.png", page: 3 }),
      created_at: "2026-12-26T10:00:00.000Z", updated_at: "2026-12-26T11:00:00.000Z",
      deleted_at: null,
    },
    {
      id: "evidence-deleted-detail", person_id: "person-detail", source_type: "chat_text",
      speaker: "本人", excerpt: "不应显示", context_text: "",
      verification_state: "rejected", created_at: "2026-12-26T10:01:00.000Z",
      updated_at: "2026-12-26T10:01:00.000Z", deleted_at: "2026-12-26T10:02:00.000Z",
    },
  );
  DB.state.evidenceRevisions.push(
    {
      id: "revision-1", evidence_id: "evidence-detail", revision_number: 1,
      snapshot_json: JSON.stringify({ excerpt: "先观察一下再回答", verificationState: "unreviewed" }),
      change_reason: "初次导入", created_at: "2026-12-26T10:00:00.000Z",
      created_by_email: "owner@example.com",
    },
    {
      id: "revision-2", evidence_id: "evidence-detail", revision_number: 2,
      snapshot_json: JSON.stringify({ excerpt: "先观察一下再回答", verificationState: "corrected" }),
      change_reason: "人工核对", created_at: "2026-12-26T11:00:00.000Z",
      created_by_email: "owner@example.com",
    },
  );

  const response = await worker.fetch(
    new Request("https://dev.example.test/api/admin/people/person-detail/evidence/evidence-detail"),
    env,
    ownerContext,
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.evidence.contextText, "完整对话上下文");
  assert.deepEqual(body.evidence.provenance, { importName: "conversation-01.png", page: 3 });
  assert.equal(body.evidence.currentRevisionNumber, 2);
  assert.deepEqual(body.revisions.map((revision) => revision.revisionNumber), [2, 1]);
  assert.equal(body.revisions[0].changeReason, "人工核对");
  assert.equal(body.revisions[0].snapshot.verificationState, "corrected");
  assert.equal(body.revisions[0].createdByEmail, "owner@example.com");

  let missing = await worker.fetch(
    new Request("https://dev.example.test/api/admin/people/wrong-person/evidence/evidence-detail"),
    env,
    ownerContext,
  );
  assert.equal(missing.status, 404);

  missing = await worker.fetch(
    new Request("https://dev.example.test/api/admin/people/person-detail/evidence/evidence-deleted-detail"),
    env,
    ownerContext,
  );
  assert.equal(missing.status, 404);
});

test("evidence correction preserves the original snapshot and appends immutable revisions", async () => {
  const DB = makeDb();
  const env = envFor(DB);
  DB.state.admins.push({
    id: "admin-owner", email: "owner@example.com", role: "owner",
    auth_provider: "cloudflare_access", is_active: 1,
  });
  DB.state.people.push({
    id: "person-correction", display_name: "待校正人物", notes: "",
    created_at: "2026-12-26T09:00:00.000Z", updated_at: "2026-12-26T09:00:00.000Z",
    archived_at: null,
  });
  DB.state.evidence.push({
    id: "evidence-correction", person_id: "person-correction", source_type: "chat_text",
    speaker: "本人", excerpt: "原始识别文字", context_text: "原始上下文",
    occurred_at: "2026-12-20T10:00:00.000Z", verification_state: "unreviewed",
    current_revision_number: 1,
    provenance_json: JSON.stringify({ importId: "import-1", messageIndex: 7 }),
    created_at: "2026-12-26T10:00:00.000Z", updated_at: "2026-12-26T10:00:00.000Z",
    deleted_at: null,
  });

  const correction = {
    speaker: "本人",
    excerpt: "校正后的文字",
    contextText: "补充后的上下文",
    occurredAt: "2026-12-20T11:30:00+08:00",
    verificationState: "corrected",
    changeReason: "对照原始聊天截图，修正识别错误",
  };
  let response = await worker.fetch(
    new Request("https://dev.example.test/api/admin/people/person-correction/evidence/evidence-correction/revisions", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Origin": "https://dev.example.test" },
      body: JSON.stringify(correction),
    }),
    env,
    ownerContext,
  );
  assert.equal(response.status, 200);
  let body = await response.json();
  assert.equal(body.evidence.revisionNumber, 2);
  assert.equal(body.baselineCreated, true);
  assert.deepEqual(body.changedFields.sort(), ["contextText", "excerpt", "occurredAt", "verificationState"].sort());

  const row = DB.state.evidence[0];
  assert.equal(row.excerpt, "校正后的文字");
  assert.equal(row.context_text, "补充后的上下文");
  assert.equal(row.occurred_at, "2026-12-20T03:30:00.000Z");
  assert.equal(row.verification_state, "corrected");
  assert.equal(row.current_revision_number, 2);

  assert.equal(DB.state.evidenceRevisions.length, 2);
  const baseline = DB.state.evidenceRevisions.find((revision) => revision.revision_number === 1);
  const corrected = DB.state.evidenceRevisions.find((revision) => revision.revision_number === 2);
  assert.equal(JSON.parse(baseline.snapshot_json).excerpt, "原始识别文字");
  assert.equal(JSON.parse(baseline.snapshot_json).contextText, "原始上下文");
  assert.equal(baseline.change_reason, "原始导入快照（系统补录）");
  assert.equal(JSON.parse(corrected.snapshot_json).excerpt, "校正后的文字");
  assert.equal(corrected.change_reason, correction.changeReason);
  assert.equal(corrected.created_by, "admin-owner");

  assert.equal(DB.state.audits.length, 1);
  assert.equal(DB.state.audits[0].action, "evidence.correct");
  assert.equal(DB.state.audits[0].target_type, "evidence_item");
  const auditDetails = JSON.parse(DB.state.audits[0].details_json);
  assert.equal(auditDetails.revisionNumber, 2);
  assert.ok(auditDetails.changedFields.includes("excerpt"));
  assert.equal(auditDetails.previousState, "unreviewed");
  assert.equal(auditDetails.nextState, "corrected");
  assert.equal(Object.hasOwn(auditDetails, "excerpt"), false);

  // Status-only review creates another revision without rewriting either prior snapshot.
  response = await worker.fetch(
    new Request("https://dev.example.test/api/admin/people/person-correction/evidence/evidence-correction/revisions", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Origin": "https://dev.example.test" },
      body: JSON.stringify({ verificationState: "verified", changeReason: "再次核对原始来源，确认校正结果" }),
    }),
    env,
    ownerContext,
  );
  assert.equal(response.status, 200);
  body = await response.json();
  assert.equal(body.evidence.revisionNumber, 3);
  assert.equal(body.baselineCreated, false);
  assert.equal(row.verification_state, "verified");
  assert.equal(row.current_revision_number, 3);
  assert.equal(DB.state.evidenceRevisions.length, 3);
  assert.equal(JSON.parse(baseline.snapshot_json).excerpt, "原始识别文字");
  assert.equal(JSON.parse(corrected.snapshot_json).verificationState, "corrected");
  assert.deepEqual(DB.state.audits.map((audit) => audit.action), ["evidence.correct", "evidence.review"]);
});

test("evidence correction requires a reason, corrected state for content changes, and legal status transitions", async () => {
  const DB = makeDb();
  const env = envFor(DB);
  DB.state.admins.push({
    id: "admin-owner", email: "owner@example.com", role: "owner",
    auth_provider: "cloudflare_access", is_active: 1,
  });
  DB.state.people.push({
    id: "person-state", display_name: "状态流转人物", notes: "",
    created_at: "2026-12-26T09:00:00.000Z", updated_at: "2026-12-26T09:00:00.000Z",
    archived_at: null,
  });
  DB.state.evidence.push({
    id: "evidence-state", person_id: "person-state", source_type: "manual_note",
    speaker: "", excerpt: "原始证据", context_text: "", occurred_at: null,
    verification_state: "rejected", current_revision_number: 1,
    provenance_json: "{}", created_at: "2026-12-26T10:00:00.000Z",
    updated_at: "2026-12-26T10:00:00.000Z", deleted_at: null,
  });
  const url = "https://dev.example.test/api/admin/people/person-state/evidence/evidence-state/revisions";
  const post = (body, origin = "https://dev.example.test") => worker.fetch(
    new Request(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(origin ? { Origin: origin } : {}) },
      body: JSON.stringify(body),
    }),
    env,
    ownerContext,
  );

  let response = await post({ verificationState: "unreviewed" });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, "evidence_change_reason_must_be_2_to_500_characters");

  response = await post({ excerpt: "新文字", changeReason: "修正识别文字" });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, "evidence_text_changes_require_corrected_state");

  response = await post({ verificationState: "verified", changeReason: "不应允许跳过重新核验" });
  assert.equal(response.status, 409);
  assert.equal((await response.json()).error, "invalid_evidence_state_transition");

  response = await post({ verificationState: "unreviewed", changeReason: "重新打开已排除的证据" });
  assert.equal(response.status, 200);

  response = await post({ unsupportedField: true, changeReason: "不允许修改来源" });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, "unsupported_evidence_revision_field");

  response = await post({ verificationState: "verified", changeReason: "跨来源请求" }, "https://attacker.example");
  assert.equal(response.status, 403);

  response = await post({ verificationState: "verified", changeReason: "缺少 Origin" }, null);
  assert.equal(response.status, 403);

  assert.equal(DB.state.evidenceRevisions.length, 2); // Original snapshot + one valid state change.
  assert.equal(DB.state.audits.length, 1);
});

test("equivalent ISO timestamps do not create a false evidence revision", async () => {
  const DB = makeDb();
  const env = envFor(DB);
  DB.state.admins.push({
    id: "admin-owner", email: "owner@example.com", role: "owner",
    auth_provider: "cloudflare_access", is_active: 1,
  });
  DB.state.people.push({
    id: "person-time", display_name: "时间格式人物", notes: "",
    created_at: "2026-12-26T09:00:00.000Z", updated_at: "2026-12-26T09:00:00.000Z",
    archived_at: null,
  });
  DB.state.evidence.push({
    id: "evidence-time", person_id: "person-time", source_type: "manual_note",
    speaker: "本人", excerpt: "时间一致", context_text: "", occurred_at: "2026-12-20T03:30:00Z",
    verification_state: "unreviewed", current_revision_number: 1,
    provenance_json: "{}", created_at: "2026-12-26T10:00:00.000Z",
    updated_at: "2026-12-26T10:00:00.000Z", deleted_at: null,
  });

  const response = await worker.fetch(
    new Request("https://dev.example.test/api/admin/people/person-time/evidence/evidence-time/revisions", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Origin": "https://dev.example.test" },
      body: JSON.stringify({
        speaker: "本人",
        excerpt: "时间一致",
        contextText: "",
        occurredAt: "2026-12-20T11:30:00+08:00",
        verificationState: "unreviewed",
        changeReason: "确认时间格式无差异",
      }),
    }),
    env,
    ownerContext,
  );
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, "no_evidence_changes");
  assert.equal(DB.state.evidenceRevisions.length, 0);
  assert.equal(DB.state.audits.length, 0);
});

test("archived people and inconsistent revision histories cannot be corrected", async () => {
  const DB = makeDb();
  const env = envFor(DB);
  DB.state.admins.push({
    id: "admin-owner", email: "owner@example.com", role: "owner",
    auth_provider: "cloudflare_access", is_active: 1,
  });
  DB.state.people.push(
    {
      id: "person-archived", display_name: "已归档人物", notes: "",
      created_at: "2026-12-26T09:00:00.000Z", updated_at: "2026-12-26T09:00:00.000Z",
      archived_at: "2026-12-26T10:00:00.000Z",
    },
    {
      id: "person-inconsistent", display_name: "历史异常人物", notes: "",
      created_at: "2026-12-26T09:00:00.000Z", updated_at: "2026-12-26T09:00:00.000Z",
      archived_at: null,
    },
  );
  DB.state.evidence.push(
    {
      id: "evidence-archived", person_id: "person-archived", source_type: "manual_note",
      speaker: "", excerpt: "已归档证据", context_text: "", occurred_at: null,
      verification_state: "unreviewed", current_revision_number: 1,
      provenance_json: "{}", created_at: "2026-12-26T10:00:00.000Z",
      updated_at: "2026-12-26T10:00:00.000Z", deleted_at: null,
    },
    {
      id: "evidence-inconsistent", person_id: "person-inconsistent", source_type: "manual_note",
      speaker: "", excerpt: "修订历史不连续", context_text: "", occurred_at: null,
      verification_state: "unreviewed", current_revision_number: 3,
      provenance_json: "{}", created_at: "2026-12-26T10:00:00.000Z",
      updated_at: "2026-12-26T10:00:00.000Z", deleted_at: null,
    },
  );
  DB.state.evidenceRevisions.push(
    {
      id: "revision-inconsistent-1", evidence_id: "evidence-inconsistent", revision_number: 1,
      snapshot_json: JSON.stringify({ excerpt: "修订历史不连续" }), change_reason: "原始版本",
      created_at: "2026-12-26T10:00:00.000Z",
    },
  );

  const request = (personId, evidenceId) => worker.fetch(
    new Request("https://dev.example.test/api/admin/people/" + personId + "/evidence/" + evidenceId + "/revisions", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Origin": "https://dev.example.test" },
      body: JSON.stringify({ verificationState: "verified", changeReason: "核验来源" }),
    }),
    env,
    ownerContext,
  );

  let response = await request("person-archived", "evidence-archived");
  assert.equal(response.status, 404);

  response = await request("person-inconsistent", "evidence-inconsistent");
  assert.equal(response.status, 409);
  assert.equal((await response.json()).error, "evidence_revision_history_inconsistent");
  assert.equal(DB.state.evidenceRevisions.length, 1);
  assert.equal(DB.state.audits.length, 0);
});

test("admin can edit a person and the change is audited", async () => {
  const DB = makeDb();
  const env = envFor(DB);
  DB.state.people.push({
    id: "person-2", display_name: "旧名称", notes: "旧备注",
    created_at: "2026-12-26T10:00:00.000Z", updated_at: "2026-12-26T10:00:00.000Z",
    archived_at: null,
  });

  const response = await worker.fetch(
    new Request("https://dev.example.test/api/admin/people/person-2", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "Origin": "https://dev.example.test" },
      body: JSON.stringify({ displayName: "新名称", notes: "已校正" }),
    }),
    env,
    ownerContext,
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.person.displayName, "新名称");
  assert.equal(body.person.notes, "已校正");
  assert.equal(DB.state.audits.at(-1).action, "person.update");
});

test("archive hides a person without deleting it and restore makes it visible again", async () => {
  const DB = makeDb();
  const env = envFor(DB);
  DB.state.people.push({
    id: "person-3", display_name: "待归档档案", notes: "",
    created_at: "2026-12-26T10:00:00.000Z", updated_at: "2026-12-26T10:00:00.000Z",
    archived_at: null,
  });

  let response = await worker.fetch(
    new Request("https://dev.example.test/api/admin/people/person-3/archive", {
      method: "POST",
      headers: { "Origin": "https://dev.example.test" },
    }),
    env,
    ownerContext,
  );
  assert.equal(response.status, 200);
  assert.ok(DB.state.people[0].archived_at);
  assert.equal(DB.state.audits.at(-1).action, "person.archive");

  response = await worker.fetch(
    new Request("https://dev.example.test/api/admin/people"),
    env,
    ownerContext,
  );
  assert.equal((await response.json()).people.length, 0);

  response = await worker.fetch(
    new Request("https://dev.example.test/api/admin/people?includeArchived=1"),
    env,
    ownerContext,
  );
  assert.equal((await response.json()).people.length, 1);

  response = await worker.fetch(
    new Request("https://dev.example.test/api/admin/people/person-3/restore", {
      method: "POST",
      headers: { "Origin": "https://dev.example.test" },
    }),
    env,
    ownerContext,
  );
  const restoredBody = await response.json();
  assert.equal(response.status, 200, JSON.stringify(restoredBody));
  assert.equal(DB.state.people[0].archived_at, null);
  assert.equal(DB.state.audits.at(-1).action, "person.restore");
});

test("admin mutations reject cross-origin requests", async () => {
  const DB = makeDb();
  const response = await worker.fetch(
    new Request("https://dev.example.test/api/admin/people", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Origin": "https://attacker.example" },
      body: JSON.stringify({ displayName: "不应创建" }),
    }),
    envFor(DB),
    ownerContext,
  );
  assert.equal(response.status, 403);
  assert.equal(DB.state.people.length, 0);
});


test("admin can register import manifests with idempotency, deduplication, and job history", async () => {
  const DB = makeDb();
  const env = envFor(DB);
  DB.state.people.push({
    id: "person-import", display_name: "导入测试人物", notes: "",
    created_at: "2026-12-26T09:00:00.000Z", updated_at: "2026-12-26T09:00:00.000Z",
    archived_at: null,
  });

  const requestBody = {
    idempotencyKey: "manifest-req-001",
    files: [
      {
        sourceKind: "chat_text",
        originalFilename: "chat-export.txt",
        contentType: "text/plain",
        sizeBytes: 4096,
        sha256: "a".repeat(64),
      },
      {
        sourceKind: "chat_image",
        originalFilename: "screenshot.webp",
        contentType: "image/webp",
        sizeBytes: 8192,
        sha256: "b".repeat(64),
      },
    ],
  };
  const post = (body, origin = "https://dev.example.test") => worker.fetch(
    new Request("https://dev.example.test/api/admin/people/person-import/imports", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(origin ? { Origin: origin } : {}) },
      body: JSON.stringify(body),
    }),
    env,
    ownerContext,
  );

  let response = await post(requestBody);
  assert.equal(response.status, 201);
  let body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(body.idempotent, false);
  assert.equal(body.uploadEnabled, false);
  assert.equal(body.job.fileCount, 2);
  assert.equal(body.job.pendingUploadCount, 2);
  assert.equal(body.files.length, 2);
  assert.ok(body.files.every((file) => file.uploadStatus === "pending_upload"));
  assert.ok(body.files[0].objectKey.startsWith("people/person-import/imports/"));
  assert.equal(DB.state.importJobs.length, 1);
  assert.equal(DB.state.importFiles.length, 2);
  assert.equal(DB.state.importEvents.length, 1);
  assert.equal(DB.state.audits.at(-1).action, "import.manifest.create");

  response = await post(requestBody);
  assert.equal(response.status, 200);
  body = await response.json();
  assert.equal(body.idempotent, true);
  assert.equal(body.job.id, DB.state.importJobs[0].id);
  assert.equal(DB.state.importJobs.length, 1);
  assert.equal(DB.state.importFiles.length, 2);

  const mismatchedRetry = {
    ...requestBody,
    files: [{ ...requestBody.files[0], sha256: "c".repeat(64) }],
  };
  response = await post(mismatchedRetry);
  assert.equal(response.status, 409);
  assert.equal((await response.json()).error, "idempotency_key_reused_with_different_manifest");

  response = await post({
    idempotencyKey: "manifest-req-002",
    files: [{ ...requestBody.files[0], originalFilename: "renamed-copy.txt" }],
  });
  assert.equal(response.status, 409);
  assert.equal((await response.json()).error, "duplicate_import_file");

  response = await worker.fetch(
    new Request("https://dev.example.test/api/admin/people/person-import/imports"),
    env,
    ownerContext,
  );
  assert.equal(response.status, 200);
  const list = await response.json();
  assert.equal(list.jobs.length, 1);
  assert.equal(list.jobs[0].fileCount, 2);
  assert.equal(list.jobs[0].pendingUploadCount, 2);
  assert.equal(list.jobs[0].totalBytes, 12288);
  assert.equal(list.files.length, 2);
  assert.ok(list.files.every((item) => item.uploadStatus === "pending_upload"));
  assert.equal(list.files[0].sha256.length, 64);
  assert.ok(list.files.every((item) => item.jobId === list.jobs[0].id));
});

test("import manifest API rejects cross-origin writes, invalid metadata, and archived people", async () => {
  const DB = makeDb();
  const env = envFor(DB);
  DB.state.people.push({
    id: "person-import-guard", display_name: "导入保护测试", notes: "",
    created_at: "2026-12-26T09:00:00.000Z", updated_at: "2026-12-26T09:00:00.000Z",
    archived_at: null,
  }, {
    id: "person-import-archived", display_name: "已归档人物", notes: "",
    created_at: "2026-12-26T09:00:00.000Z", updated_at: "2026-12-26T09:00:00.000Z",
    archived_at: "2026-12-26T10:00:00.000Z",
  });
  const body = {
    idempotencyKey: "manifest-req-guard",
    files: [{
      sourceKind: "chat_text", originalFilename: "chat.txt", contentType: "text/plain",
      sizeBytes: 100, sha256: "d".repeat(64),
    }],
  };
  const request = (personId, payload = body, origin = "https://dev.example.test") => worker.fetch(
    new Request("https://dev.example.test/api/admin/people/" + personId + "/imports", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(origin ? { Origin: origin } : {}) },
      body: JSON.stringify(payload),
    }),
    env,
    ownerContext,
  );

  let response = await request("person-import-guard", body, "https://attacker.example");
  assert.equal(response.status, 403);
  response = await request("person-import-guard", { ...body, unexpected: true });
  assert.equal(response.status, 400);
  response = await request("person-import-archived");
  assert.equal(response.status, 404);
  response = await request("person-does-not-exist");
  assert.equal(response.status, 404);
  assert.equal(DB.state.importJobs.length, 0);
  assert.equal(DB.state.importFiles.length, 0);
  assert.equal(DB.state.importEvents.length, 0);
});


test("admin can stream an import file to Tigris and records verified storage metadata", async (t) => {
  const DB = makeDb();
  const env = {
    ...envFor(DB),
    STORAGE_PROVIDER: "tigris",
    STORAGE_BUCKET: "persona-mirror-dev",
    STORAGE_ACCESS_KEY_ID: "tid_testaccess",
    STORAGE_SECRET_ACCESS_KEY: "tsec_testsecret",
  };
  const bytes = new TextEncoder().encode("temporary non-personal import test");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const now = "2026-12-26T12:00:00.000Z";
  DB.state.people.push({
    id: "person-import-upload", display_name: "上传测试人物", notes: "",
    created_at: now, updated_at: now, archived_at: null,
  });
  DB.state.importJobs.push({
    id: "job-upload-1", person_id: "person-import-upload", job_type: "import",
    status: "queued", attempts: 0, max_attempts: 3,
  });
  DB.state.importFiles.push({
    id: "file-upload-1", person_id: "person-import-upload", job_id: "job-upload-1",
    source_kind: "chat_text", original_filename: "chat.txt", content_type: "text/plain",
    size_bytes: bytes.byteLength, sha256,
    object_key: "people/person-import-upload/imports/file-upload-1/" + sha256,
    upload_status: "pending_upload", deleted_at: null,
  });

  let stored = null;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    if (init.method === "PUT") {
      const uploaded = new Uint8Array(await new Response(init.body).arrayBuffer());
      const checksum = createHash("sha256").update(uploaded).digest("base64");
      if (init.headers["x-amz-checksum-sha256"] !== checksum) {
        return new Response("BadDigest", { status: 400 });
      }
      stored = {
        bytes: uploaded,
        contentType: init.headers["Content-Type"],
        sha256: init.headers["x-amz-meta-sha256"],
        checksum,
      };
      return new Response(null, { status: 200 });
    }
    if (init.method === "HEAD") {
      return new Response(null, {
        status: 200,
        headers: {
          "content-length": String(stored.bytes.byteLength),
          "content-type": stored.contentType,
          "x-amz-meta-sha256": stored.sha256,
          "x-amz-checksum-sha256": stored.checksum,
          etag: '"test-upload-etag"',
        },
      });
    }
    if (init.method === "DELETE") {
      stored = null;
      return new Response(null, { status: 204 });
    }
    throw new Error("Unexpected storage method");
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const response = await worker.fetch(
    new Request("https://dev.example.test/api/admin/people/person-import-upload/imports/file-upload-1/upload", {
      method: "POST",
      headers: {
        "Origin": "https://dev.example.test",
        "Content-Type": "text/plain",
        "Content-Length": String(bytes.byteLength),
      },
      body: bytes,
    }),
    env,
    ownerContext,
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(body.file.uploadStatus, "uploaded");
  assert.equal(body.file.sha256, sha256);
  assert.equal(DB.state.importFiles[0].upload_status, "uploaded");
  assert.ok(DB.state.importFiles[0].storage_object_id);
  assert.equal(DB.state.storageObjects.length, 1);
  assert.equal(DB.state.storageObjects[0].bucket_name, "persona-mirror-dev");
  assert.equal(DB.state.importEvents.at(-1).event_type, "upload_completed");
  assert.equal(DB.state.audits.at(-1).action, "import.file.upload");
  assert.equal(stored.bytes.byteLength, bytes.byteLength);

  const originalStored = stored;
  const retry = await worker.fetch(
    new Request("https://dev.example.test/api/admin/people/person-import-upload/imports/file-upload-1/upload", {
      method: "POST",
      headers: {
        "Origin": "https://dev.example.test",
        "Content-Type": "text/plain",
        "Content-Length": String(bytes.byteLength),
      },
      body: bytes,
    }),
    env,
    ownerContext,
  );
  assert.equal(retry.status, 200);
  assert.equal((await retry.json()).alreadyUploaded, true);
  assert.equal(stored, originalStored);
  assert.equal(DB.state.storageObjects.length, 1);
});

test("import upload rejects cross-origin, size, MIME, and missing-length requests before storage", async (t) => {
  const DB = makeDb();
  const env = {
    ...envFor(DB),
    STORAGE_PROVIDER: "tigris",
    STORAGE_BUCKET: "persona-mirror-dev",
    STORAGE_ACCESS_KEY_ID: "tid_testaccess",
    STORAGE_SECRET_ACCESS_KEY: "tsec_testsecret",
  };
  const bytes = new TextEncoder().encode("upload");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  DB.state.people.push({
    id: "person-upload-guard", display_name: "上传限制测试", notes: "",
    created_at: "2026-12-26T12:00:00.000Z", updated_at: "2026-12-26T12:00:00.000Z",
    archived_at: null,
  });
  DB.state.importJobs.push({ id: "job-upload-guard", person_id: "person-upload-guard", status: "queued" });
  DB.state.importFiles.push({
    id: "file-upload-guard", person_id: "person-upload-guard", job_id: "job-upload-guard",
    original_filename: "upload.txt", content_type: "text/plain", size_bytes: bytes.byteLength,
    sha256, object_key: "people/person-upload-guard/imports/file-upload-guard/" + sha256,
    upload_status: "pending_upload", deleted_at: null,
  });
  const originalFetch = globalThis.fetch;
  let fetchCount = 0;
  globalThis.fetch = async () => { fetchCount += 1; return new Response(null, { status: 500 }); };
  t.after(() => { globalThis.fetch = originalFetch; });
  const url = "https://dev.example.test/api/admin/people/person-upload-guard/imports/file-upload-guard/upload";
  const post = (headers, payload = bytes) => worker.fetch(
    new Request(url, { method: "POST", headers, body: payload }),
    env,
    ownerContext,
  );

  let response = await post({
    "Origin": "https://attacker.example",
    "Content-Type": "text/plain",
    "Content-Length": String(bytes.byteLength),
  });
  assert.equal(response.status, 403);

  response = await post({
    "Origin": "https://dev.example.test",
    "Content-Type": "text/plain",
    "Content-Length": String(bytes.byteLength + 1),
  });
  assert.equal(response.status, 413);

  response = await post({
    "Origin": "https://dev.example.test",
    "Content-Type": "application/json",
    "Content-Length": String(bytes.byteLength),
  });
  assert.equal(response.status, 415);

  const missingLength = new Request(url, {
    method: "POST",
    headers: { "Origin": "https://dev.example.test", "Content-Type": "text/plain" },
    body: bytes,
  });
  response = await worker.fetch(missingLength, env, ownerContext);
  assert.equal(response.status, 411);
  assert.equal(fetchCount, 0);
  assert.equal(DB.state.importFiles[0].upload_status, "pending_upload");
  assert.equal(DB.state.storageObjects.length, 0);
});

test("person erasure freeze is Owner-only, explicit, idempotent, and stops active work", async () => {
  const DB = makeDb();
  const env = envFor(DB);
  DB.state.people.push({
    id: "person-erase", display_name: "待清理人物", notes: "",
    created_at: "2026-12-27T08:00:00.000Z", updated_at: "2026-12-27T08:00:00.000Z",
    archived_at: null, erasure_status: "active",
  });
  DB.state.importJobs.push(
    { id: "job-queued-erase", person_id: "person-erase", job_type: "import", status: "queued", lease_token: null },
    { id: "job-running-erase", person_id: "person-erase", job_type: "import", status: "running", lease_token: "lease-secret", lease_expires_at: "2026-12-27T09:00:00.000Z" },
    { id: "job-other-person", person_id: "person-other", job_type: "import", status: "queued" },
  );
  DB.state.shareLinks.push(
    { id: "share-1", person_id: "person-erase", revoked_at: null },
    { id: "share-other", person_id: "person-other", revoked_at: null },
  );

  const post = (context, payload, origin = "https://dev.example.test") => worker.fetch(
    new Request("https://dev.example.test/api/admin/people/person-erase/erase", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(origin ? { Origin: origin } : {}),
      },
      body: JSON.stringify(payload),
    }),
    env,
    context,
  );

  let response = await post(ownerContext, { confirmation: "erase" });
  assert.equal(response.status, 400);
  assert.equal(DB.state.people[0].erasure_status, "active");

  const adminContext = {
    access: { getIdentity: async () => ({ email: "admin@example.com" }) },
  };
  DB.state.admins.push({
    id: "admin-1", email: "admin@example.com", role: "admin",
    auth_provider: "cloudflare_access", is_active: 1,
  });
  env.ADMIN_EMAIL_ALLOWLIST = "owner@example.com,admin@example.com";
  response = await post(adminContext, { confirmation: "ERASE_PERSON_DATA" });
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, "owner_required");
  assert.equal(DB.state.people[0].erasure_status, "active");

  response = await post(ownerContext, { confirmation: "ERASE_PERSON_DATA" });
  assert.equal(response.status, 202);
  const result = await response.json();
  assert.equal(result.erasureStatus, "pending");
  assert.equal(result.writesFrozen, true);
  assert.equal(result.deletionComplete, false);
  assert.equal(DB.state.people[0].erasure_status, "pending");
  assert.equal(DB.state.importJobs[0].status, "cancelled");
  assert.equal(DB.state.importJobs[1].status, "cancelled");
  assert.equal(DB.state.importJobs[1].lease_token, null);
  assert.equal(DB.state.importJobs[2].status, "queued");
  assert.ok(DB.state.shareLinks[0].revoked_at);
  assert.equal(DB.state.shareLinks[1].revoked_at, null);

  response = await post(ownerContext, { confirmation: "ERASE_PERSON_DATA" });
  assert.equal(response.status, 202);
  assert.equal((await response.json()).alreadyRequested, true);
  assert.equal(DB.state.people[0].erasure_status, "pending");

  response = await worker.fetch(
    new Request("https://dev.example.test/api/admin/people/person-erase", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Origin: "https://dev.example.test" },
      body: JSON.stringify({ displayName: "冻结后不应修改" }),
    }),
    env,
    ownerContext,
  );
  assert.equal(response.status, 409);
  assert.equal((await response.json()).error, "person_erasure_in_progress");
  assert.equal(DB.state.people[0].display_name, "待清理人物");
});

test("person erasure freeze rejects cross-origin and unknown-person requests", async () => {
  const DB = makeDb();
  const env = envFor(DB);
  DB.state.people.push({
    id: "person-erase-origin", display_name: "跨域测试", notes: "",
    created_at: "2026-12-27T08:00:00.000Z", updated_at: "2026-12-27T08:00:00.000Z",
    archived_at: null, erasure_status: "active",
  });
  const makeRequest = (personId, origin) => worker.fetch(
    new Request("https://dev.example.test/api/admin/people/" + personId + "/erase", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ confirmation: "ERASE_PERSON_DATA" }),
    }),
    env,
    ownerContext,
  );
  let response = await makeRequest("person-erase-origin", "https://attacker.example");
  assert.equal(response.status, 403);
  response = await makeRequest("not-a-person", "https://dev.example.test");
  assert.equal(response.status, 404);
  assert.equal(DB.state.people[0].erasure_status, "active");
});


test("Owner can create, list, and revoke person-specific survey share links without storing raw tokens", async () => {
  const DB = makeDb();
  const env = envFor(DB);
  DB.state.people.push({ id: "person-share", display_name: "分享测试人物", notes: "",
    created_at: "2026-12-27T00:00:00.000Z", updated_at: "2026-12-27T00:00:00.000Z",
    archived_at: null, erasure_status: "active" });
  let response = await worker.fetch(new Request("https://dev.example.test/api/admin/people/person-share/shares", {
    method: "POST", headers: { "Content-Type": "application/json", Origin: "https://dev.example.test" },
    body: JSON.stringify({ surveyMode: "quick", expiresInDays: 30, maxSubmissions: 3 }),
  }), env, ownerContext);
  assert.equal(response.status, 201);
  const created = await response.json();
  assert.equal(created.shareLink.surveyMode, "quick");
  assert.equal(created.shareLink.maxSubmissions, 3);
  assert.ok(created.shareLink.expiresAt);
  assert.match(created.path, /^\/s\/[0-9a-f]{64}$/);
  const token = created.path.split("/").at(-1);
  const expectedHash = createHash("sha256").update(token).digest("hex");
  assert.equal(DB.state.shareLinks[0].token_hash, expectedHash);
  assert.equal(DB.state.shareLinks[0].permission, "survey_only");
  assert.ok(!JSON.stringify(DB.state.audits).includes(token));
  assert.ok(!JSON.stringify(DB.state.audits).includes(expectedHash));

  response = await worker.fetch(new Request("https://dev.example.test/api/admin/people/person-share/shares"), env, ownerContext);
  assert.equal(response.status, 200);
  const list = await response.json();
  assert.equal(list.shareLinks[0].surveyMode, "quick");
  assert.equal(list.shareLinks[0].submissionCount, 0);
  assert.ok(!JSON.stringify(list).includes(token));
  assert.ok(!JSON.stringify(list).includes(expectedHash));

  response = await worker.fetch(new Request("https://dev.example.test/api/admin/people/person-share/shares/" +
    created.shareLink.id + "/revoke", { method: "POST", headers: { Origin: "https://dev.example.test" } }), env, ownerContext);
  assert.equal(response.status, 200);
  assert.ok(DB.state.shareLinks[0].revoked_at);
  response = await worker.fetch(new Request("https://dev.example.test/api/admin/people/person-share/shares/" +
    created.shareLink.id + "/revoke", { method: "POST", headers: { Origin: "https://dev.example.test" } }), env, ownerContext);
  assert.equal(response.status, 409);
  assert.equal((await response.json()).error, "share_link_already_revoked");
});

test("share-link creation validates same-origin, survey mode, expiry, and submission limits", async () => {
  const DB = makeDb(), env = envFor(DB);
  DB.state.people.push({ id: "person-share-validation", display_name: "验证档案", notes: "",
    created_at: "2026-12-27T00:00:00.000Z", updated_at: "2026-12-27T00:00:00.000Z",
    archived_at: null, erasure_status: "active" });
  const endpoint = "https://dev.example.test/api/admin/people/person-share-validation/shares";
  let response = await worker.fetch(new Request(endpoint, { method: "POST", headers: {
    "Content-Type": "application/json", Origin: "https://attacker.example",
  }, body: JSON.stringify({ surveyMode: "deep" }) }), env, ownerContext);
  assert.equal(response.status, 403);
  for (const body of [
    { surveyMode: "short" }, { surveyMode: "quick", expiresInDays: 0 },
    { surveyMode: "deep", expiresInDays: 366 }, { surveyMode: "deep", maxSubmissions: 0 },
    { surveyMode: "deep", maxSubmissions: 101 }, { surveyMode: "deep", unexpected: true },
  ]) {
    response = await worker.fetch(new Request(endpoint, { method: "POST", headers: {
      "Content-Type": "application/json", Origin: "https://dev.example.test",
    }, body: JSON.stringify(body) }), env, ownerContext);
    assert.equal(response.status, 400);
  }
  assert.equal(DB.state.shareLinks.length, 0);
});

test("share-link management is Owner-only and erasure-pending people cannot receive new links", async () => {
  const DB = makeDb();
  DB.state.admins.push({ id: "admin-share", email: "admin@example.com", role: "admin",
    auth_provider: "cloudflare_access", is_active: 1 });
  const env = { ...envFor(DB), ADMIN_EMAIL_ALLOWLIST: "owner@example.com,admin@example.com" };
  const adminContext = { access: { getIdentity: async () => ({ email: "admin@example.com" }) } };
  DB.state.people.push({ id: "person-share-admin", display_name: "管理员档案", notes: "",
    created_at: "2026-12-27T00:00:00.000Z", updated_at: "2026-12-27T00:00:00.000Z",
    archived_at: null, erasure_status: "active" });
  let response = await worker.fetch(new Request("https://dev.example.test/api/admin/people/person-share-admin/shares"), env, adminContext);
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, "owner_required");
  DB.state.people[0].erasure_status = "pending";
  response = await worker.fetch(new Request("https://dev.example.test/api/admin/people/person-share-admin/shares", {
    method: "POST", headers: { "Content-Type": "application/json", Origin: "https://dev.example.test" },
    body: JSON.stringify({ surveyMode: "quick" }),
  }), env, ownerContext);
  assert.equal(response.status, 404);
  assert.equal(DB.state.shareLinks.length, 0);
});


test("the shared question bank remains the original 52-question / 204-question design", () => {
  assert.equal(getSurveyQuestions("quick").length, 52);
  assert.equal(getSurveyQuestions("deep").length, 204);
  assert.equal(getSurveyQuestions("quick").filter((question) => question.required).length, 1);
});

test("public share page uses same-origin assets and blocks indexing, framing, and sensor permissions", async () => {
  const token = "a".repeat(64);
  const page = await worker.fetch(new Request("https://dev.example.test/s/" + token), envFor(makeDb()), {});
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-security-policy"), /script-src 'self'/);
  assert.match(page.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  assert.match(page.headers.get("content-security-policy"), /style-src 'self' 'unsafe-inline'/);
  assert.match(page.headers.get("content-security-policy"), /script-src 'self'/);
  assert.equal(page.headers.get("x-robots-tag"), "noindex, nofollow");
  assert.equal(page.headers.get("referrer-policy"), "no-referrer");
  const html = await page.text();
  assert.match(html, /\/share\/styles\.css/);
  assert.match(html, /\/share\/app\.js/);
  assert.doesNotMatch(html, /engine-drawer|voice-studio|api-key/i);

  const script = await worker.fetch(new Request("https://dev.example.test/share/app.js"), envFor(makeDb()), {});
  assert.equal(script.status, 200);
  assert.match(script.headers.get("content-type"), /javascript/);
  const source = await script.text();
  assert.match(source, /share-consent/);
  assert.match(source, /同意创建者为生成最终 Skill/);
  assert.match(source, /后台配置的 AI 服务商处理/);
  assert.match(source, /beforeunload/);
  assert.match(source, /关闭或刷新会丢失未提交答案/);
  assert.match(source, /choose-multi/);
  assert.doesNotMatch(source, /localStorage|sessionStorage|apiKey|voice-studio/i);
});

test("public share lookup returns the correct original chapter and question set without exposing person identity", async () => {
  const DB = makeDb();
  const token = "b".repeat(64);
  const tokenHash = createHash("sha256").update(token).digest("hex");
  DB.state.people.push({
    id: "private-person-1", display_name: "不应公开的人物", notes: "",
    created_at: "2026-12-27T00:00:00.000Z", updated_at: "2026-12-27T00:00:00.000Z",
    archived_at: null, erasure_status: "active",
  });
  DB.state.shareLinks.push({
    id: "share-quick", person_id: "private-person-1", token_hash: tokenHash,
    permission: "survey_only", survey_mode: "quick", expires_at: null,
    max_submissions: 2, created_at: "2026-12-27T00:00:00.000Z", revoked_at: null,
  });
  const response = await worker.fetch(
    new Request("https://dev.example.test/api/share/" + token), envFor(DB), {},
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.surveyMode, "quick");
  assert.equal(body.questionCount, 52);
  assert.equal(body.chapters.length, 7);
  assert.equal(body.chapters[0].questions[0].id, "name");
  assert.ok(!JSON.stringify(body).includes("private-person-1"));
  assert.ok(!JSON.stringify(body).includes("不应公开的人物"));
  assert.ok(!JSON.stringify(body).includes(token));
});

test("public survey submission validates original question types and writes within share-link limits", async () => {
  const DB = makeDb();
  const token = "c".repeat(64);
  const tokenHash = createHash("sha256").update(token).digest("hex");
  DB.state.people.push({
    id: "private-person-submit", display_name: "私有人物", notes: "",
    created_at: "2026-12-27T00:00:00.000Z", updated_at: "2026-12-27T00:00:00.000Z",
    archived_at: null, erasure_status: "active",
  });
  DB.state.shareLinks.push({
    id: "share-submit", person_id: "private-person-submit", token_hash: tokenHash,
    permission: "survey_only", survey_mode: "quick", expires_at: null,
    max_submissions: 1, created_at: "2026-12-27T00:00:00.000Z", revoked_at: null,
  });
  const endpoint = "https://dev.example.test/api/share/" + token;
  const headers = { "Content-Type": "application/json", Origin: "https://dev.example.test" };

  let response = await worker.fetch(new Request(endpoint, {
    method: "POST", headers, body: JSON.stringify({ answers: { id_threeWords: ["嘴硬心软", "慢热"] } }),
  }), envFor(DB), {});
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, "required_survey_answer_missing");

  response = await worker.fetch(new Request(endpoint, {
    method: "POST", headers, body: JSON.stringify({
      answers: { name: "鱼鱼", id_threeWords: ["嘴硬心软", "慢热"], id_confidence: 4 },
    }),
  }), envFor(DB), {});
  assert.equal(response.status, 201);
  assert.equal(DB.state.surveySubmissions.length, 1);
  const saved = JSON.parse(DB.state.surveySubmissions[0].answers_json);
  assert.equal(saved.tool, "soulprint");
  assert.equal(saved.version, 2);
  assert.equal(saved.mode, "quick");
  assert.deepEqual(saved.answers.id_threeWords, ["嘴硬心软", "慢热"]);

  response = await worker.fetch(new Request(endpoint, {
    method: "POST", headers, body: JSON.stringify({ answers: { name: "第二次" } }),
  }), envFor(DB), {});
  assert.equal(response.status, 410);
  assert.equal(DB.state.surveySubmissions.length, 1);
});

test("public submissions reject cross-origin requests, unknown quick-mode questions, and invalid answer values", async () => {
  const DB = makeDb();
  const token = "d".repeat(64);
  const tokenHash = createHash("sha256").update(token).digest("hex");
  DB.state.people.push({
    id: "private-person-validation", display_name: "验证人物", notes: "",
    created_at: "2026-12-27T00:00:00.000Z", updated_at: "2026-12-27T00:00:00.000Z",
    archived_at: null, erasure_status: "active",
  });
  DB.state.shareLinks.push({
    id: "share-validation", person_id: "private-person-validation", token_hash: tokenHash,
    permission: "survey_only", survey_mode: "quick", expires_at: null,
    max_submissions: 10, created_at: "2026-12-27T00:00:00.000Z", revoked_at: null,
  });
  const endpoint = "https://dev.example.test/api/share/" + token;
  let response = await worker.fetch(new Request(endpoint, {
    method: "POST", headers: { "Content-Type": "application/json", Origin: "https://attacker.example" },
    body: JSON.stringify({ answers: { name: "不应保存" } }),
  }), envFor(DB), {});
  assert.equal(response.status, 403);
  for (const answers of [
    { name: "小鱼", id_workRole: "发起任务、拆分工的" },
    { name: "小鱼", id_threeWords: ["嘴硬心软", "慢热", "理性脑", "独立"] },
    { name: "小鱼", id_confidence: 6 },
    { name: "小鱼", unknown_question: "value" },
    { name: 123 },
  ]) {
    response = await worker.fetch(new Request(endpoint, {
      method: "POST", headers: { "Content-Type": "application/json", Origin: "https://dev.example.test" },
      body: JSON.stringify({ answers }),
    }), envFor(DB), {});
    assert.equal(response.status, 400);
  }
  assert.equal(DB.state.surveySubmissions.length, 0);
});

test("simultaneous participants cannot exceed the final share-link submission slot", async () => {
  const DB = makeDb();
  const token = "e".repeat(64);
  const tokenHash = createHash("sha256").update(token).digest("hex");
  DB.state.people.push({
    id: "private-person-race", display_name: "并发测试人物", notes: "",
    created_at: "2026-12-27T00:00:00.000Z", updated_at: "2026-12-27T00:00:00.000Z",
    archived_at: null, erasure_status: "active",
  });
  DB.state.shareLinks.push({
    id: "share-race", person_id: "private-person-race", token_hash: tokenHash,
    permission: "survey_only", survey_mode: "quick", expires_at: null,
    max_submissions: 1, created_at: "2026-12-27T00:00:00.000Z", revoked_at: null,
  });
  const endpoint = "https://dev.example.test/api/share/" + token;
  const makeRequest = () => new Request(endpoint, {
    method: "POST", headers: { "Content-Type": "application/json", Origin: "https://dev.example.test" },
    body: JSON.stringify({ answers: { name: "并发参与者" } }),
  });
  const responses = await Promise.all([
    worker.fetch(makeRequest(), envFor(DB), {}),
    worker.fetch(makeRequest(), envFor(DB), {}),
  ]);
  assert.deepEqual(responses.map((response) => response.status).sort(), [201, 410]);
  assert.equal(DB.state.surveySubmissions.length, 1);
});

test("revoked, expired, archived, and erasure-pending share links cannot be read", async () => {
  const DB = makeDb();
  const token = "f".repeat(64);
  const tokenHash = createHash("sha256").update(token).digest("hex");
  DB.state.people.push({
    id: "private-person-invalid", display_name: "不可访问人物", notes: "",
    created_at: "2026-12-27T00:00:00.000Z", updated_at: "2026-12-27T00:00:00.000Z",
    archived_at: null, erasure_status: "active",
  });
  DB.state.shareLinks.push({
    id: "share-invalid", person_id: "private-person-invalid", token_hash: tokenHash,
    permission: "survey_only", survey_mode: "deep", expires_at: null,
    max_submissions: 1, created_at: "2026-12-27T00:00:00.000Z", revoked_at: "2026-12-27T00:00:00.000Z",
  });
  const endpoint = "https://dev.example.test/api/share/" + token;
  let response = await worker.fetch(new Request(endpoint), envFor(DB), {});
  assert.equal(response.status, 410);
  DB.state.shareLinks[0].revoked_at = null;
  DB.state.shareLinks[0].expires_at = "2000-01-01T00:00:00.000Z";
  response = await worker.fetch(new Request(endpoint), envFor(DB), {});
  assert.equal(response.status, 410);
  DB.state.shareLinks[0].expires_at = null;
  DB.state.people[0].archived_at = "2026-12-27T00:00:00.000Z";
  response = await worker.fetch(new Request(endpoint), envFor(DB), {});
  assert.equal(response.status, 410);
  DB.state.people[0].archived_at = null;
  DB.state.people[0].erasure_status = "pending";
  response = await worker.fetch(new Request(endpoint), envFor(DB), {});
  assert.equal(response.status, 410);
});

test("Owner can read submitted answer sheets with original question labels", async () => {
  const DB = makeDb();
  DB.state.people.push({
    id: "person-submission-review", display_name: "仅供Owner查看", notes: "",
    created_at: "2026-12-27T00:00:00.000Z", updated_at: "2026-12-27T00:00:00.000Z",
    archived_at: null, erasure_status: "active",
  });
  DB.state.shareLinks.push({
    id: "share-review", person_id: "person-submission-review", token_hash: "not-returned",
    permission: "survey_only", survey_mode: "quick", expires_at: null,
    max_submissions: 2, created_at: "2026-12-27T00:00:00.000Z", revoked_at: null,
  });
  DB.state.surveySubmissions.push({
    id: "submission-1", share_link_id: "share-review",
    answers_json: JSON.stringify({ tool: "soulprint", version: 2, mode: "quick", answers: { name: "测试昵称" } }),
    submitted_at: "2026-12-27T01:00:00.000Z",
  });
  const response = await worker.fetch(
    new Request("https://dev.example.test/api/admin/people/person-submission-review/submissions"),
    envFor(DB), ownerContext,
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.submissions.length, 1);
  assert.equal(body.submissions[0].answers.name, "测试昵称");
  assert.ok(body.questionLabels.quick.some((question) => question.id === "name" && question.label === "别人平时怎么叫你？"));
  assert.ok(!JSON.stringify(body).includes("not-returned"));
});

test("non-Owner cannot read submitted answer sheets", async () => {
  const DB = makeDb();
  DB.state.admins.push({ id: "admin-submissions", email: "admin@example.com", role: "admin",
    auth_provider: "cloudflare_access", is_active: 1 });
  const env = { ...envFor(DB), ADMIN_EMAIL_ALLOWLIST: "owner@example.com,admin@example.com" };
  const adminContext = { access: { getIdentity: async () => ({ email: "admin@example.com" }) } };
  DB.state.people.push({
    id: "person-private-submissions", display_name: "答卷隐私测试", notes: "",
    created_at: "2026-12-27T00:00:00.000Z", updated_at: "2026-12-27T00:00:00.000Z",
    archived_at: null, erasure_status: "active",
  });
  const response = await worker.fetch(
    new Request("https://dev.example.test/api/admin/people/person-private-submissions/submissions"),
    env, adminContext,
  );
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, "owner_required");
});


function completeQuickSurveyAnswers() {
  const answers = {};
  for (const question of getSurveyQuestions("quick")) {
    if (question.type === "single") answers[question.id] = question.options[0];
    else if (question.type === "multi") answers[question.id] = question.options.slice(0, Math.min(2, question.maxSelect));
    else if (question.type === "scale") answers[question.id] = 4;
    else if (question.type === "textarea" || question.type === "text") answers[question.id] = question.id === "name" ? "测试人物" : "补充原话";
  }
  answers.name = "测试人物";
  return answers;
}

test("Owner generation status combines the latest questionnaire and only verified chat speakers", async () => {
  const DB = makeDb();
  const personId = "person-generation-status";
  DB.state.people.push({
    id: personId, display_name: "测试人物", notes: "",
    created_at: "2026-12-27T00:00:00.000Z", updated_at: "2026-12-27T00:00:00.000Z",
    archived_at: null, erasure_status: "active",
  });
  DB.state.shareLinks.push({
    id: "share-generation", person_id: personId, token_hash: "not-returned",
    permission: "survey_only", survey_mode: "quick", expires_at: null,
    max_submissions: 2, created_at: "2026-12-27T00:00:00.000Z", revoked_at: null,
  });
  DB.state.surveySubmissions.push({
    id: "submission-generation", share_link_id: "share-generation",
    answers_json: JSON.stringify({ tool: "soulprint", version: 2, mode: "quick", answers: completeQuickSurveyAnswers() }),
    submitted_at: "2026-12-27T01:00:00.000Z",
  });
  DB.state.evidence.push(
    { id: "verified-chat", person_id: personId, source_type: "chat_text", speaker: "本人",
      excerpt: "刚躺下，怎么了", verification_state: "verified", created_at: "2026-12-27T01:10:00.000Z" },
    { id: "corrected-chat", person_id: personId, source_type: "chat_text", speaker: "朋友",
      excerpt: "朋友的发言", verification_state: "corrected", created_at: "2026-12-27T01:11:00.000Z" },
    { id: "unreviewed-chat", person_id: personId, source_type: "chat_text", speaker: "未核验",
      excerpt: "不能作为证据", verification_state: "unreviewed", created_at: "2026-12-27T01:12:00.000Z" },
  );
  const response = await worker.fetch(
    new Request("https://dev.example.test/api/admin/people/" + personId + "/generation"),
    envFor(DB), ownerContext,
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ai.configured, false);
  assert.equal(body.ai.model, "deepseek-chat");
  assert.equal(body.survey.answeredCount, 52);
  assert.equal(body.survey.validation.ok, true);
  assert.deepEqual(body.speakerStats, [
    { speaker: "朋友", evidenceCount: 1 },
    { speaker: "本人", evidenceCount: 1 },
  ]);
  assert.ok(!JSON.stringify(body).includes("刚躺下"));
});

test("only Owner can read generation status and generate a Skill", async () => {
  const DB = makeDb();
  DB.state.admins.push({
    id: "admin-generation", email: "admin@example.com", role: "admin",
    auth_provider: "cloudflare_access", is_active: 1,
  });
  const env = { ...envFor(DB), ADMIN_EMAIL_ALLOWLIST: "owner@example.com,admin@example.com" };
  const adminContext = { access: { getIdentity: async () => ({ email: "admin@example.com" }) } };
  const response = await worker.fetch(
    new Request("https://dev.example.test/api/admin/people/person-generation-private/generation"),
    env, adminContext,
  );
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, "owner_required");
});

test("generation refuses an unconfigured AI key before reading or writing any chat content", async () => {
  const DB = makeDb();
  const personId = "person-generation-no-key";
  DB.state.people.push({
    id: personId, display_name: "无密钥测试", notes: "",
    created_at: "2026-12-27T00:00:00.000Z", updated_at: "2026-12-27T00:00:00.000Z",
    archived_at: null, erasure_status: "active",
  });
  DB.state.shareLinks.push({
    id: "share-generation-no-key", person_id: personId, token_hash: "hidden",
    permission: "survey_only", survey_mode: "quick", expires_at: null,
    max_submissions: 1, created_at: "2026-12-27T00:00:00.000Z", revoked_at: null,
  });
  DB.state.surveySubmissions.push({
    id: "submission-generation-no-key", share_link_id: "share-generation-no-key",
    answers_json: JSON.stringify({ mode: "quick", answers: completeQuickSurveyAnswers() }),
    submitted_at: "2026-12-27T01:00:00.000Z",
  });
  DB.state.evidence.push({
    id: "evidence-generation-no-key", person_id: personId, source_type: "chat_text",
    speaker: "本人", excerpt: "这段内容不得被读取", verification_state: "verified",
    current_revision_number: 1, provenance_json: "{}", created_at: "2026-12-27T01:10:00.000Z",
    deleted_at: null,
  });
  const response = await worker.fetch(
    new Request("https://dev.example.test/api/admin/people/" + personId + "/generation", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://dev.example.test" },
      body: JSON.stringify({ targetSpeaker: "本人", portraitStyle: "faithful" }),
    }),
    envFor(DB), ownerContext,
  );
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, "ai_not_configured");
  assert.equal(DB.state.profiles.length, 0);
  assert.equal(DB.state.audits.length, 0);
});


test("Worker generates, persists, reloads, and regenerates one unified Skill revision", async () => {
  const DB = makeDb();
  const personId = "person-generation-success";
  DB.state.people.push({
    id: personId, display_name: "测试人物", notes: "",
    created_at: "2026-12-27T00:00:00.000Z", updated_at: "2026-12-27T00:00:00.000Z",
    archived_at: null, erasure_status: "active",
  });
  DB.state.shareLinks.push({
    id: "share-generation-success", person_id: personId, token_hash: "hidden",
    permission: "survey_only", survey_mode: "quick", expires_at: null,
    max_submissions: 2, created_at: "2026-12-27T00:00:00.000Z", revoked_at: null,
  });
  DB.state.surveySubmissions.push({
    id: "submission-generation-success", share_link_id: "share-generation-success",
    answers_json: JSON.stringify({ tool: "soulprint", version: 2, mode: "quick", answers: completeQuickSurveyAnswers() }),
    submitted_at: "2026-12-27T01:00:00.000Z",
  });
  DB.state.evidence.push(
    {
      id: "evidence-generation-verified", person_id: personId, source_type: "chat_text",
      speaker: "本人", excerpt: "刚躺下，怎么了", context_text: "",
      occurred_at: "2026-12-26T22:00:00.000Z", verification_state: "verified",
      current_revision_number: 2, provenance_json: JSON.stringify({ filename: "chat.txt", lineStart: 12, lineEnd: 12 }),
      created_at: "2026-12-27T01:10:00.000Z", updated_at: "2026-12-27T01:10:00.000Z", deleted_at: null,
    },
    {
      id: "evidence-generation-friend", person_id: personId, source_type: "chat_text",
      speaker: "朋友", excerpt: "朋友说的话", context_text: "",
      verification_state: "verified", current_revision_number: 1, provenance_json: "{}",
      created_at: "2026-12-27T01:11:00.000Z", updated_at: "2026-12-27T01:11:00.000Z", deleted_at: null,
    },
    {
      id: "evidence-generation-unreviewed", person_id: personId, source_type: "chat_text",
      speaker: "本人", excerpt: "未核验内容不应送出", context_text: "",
      verification_state: "unreviewed", current_revision_number: 1, provenance_json: "{}",
      created_at: "2026-12-27T01:12:00.000Z", updated_at: "2026-12-27T01:12:00.000Z", deleted_at: null,
    },
  );

  const env = { ...envFor(DB), SOULPRINT_API_KEY: "test-only-secret" };
  const url = "https://dev.example.test/api/admin/people/" + personId + "/generation";
  const body = { targetSpeaker: "本人", portraitStyle: "faithful" };
  const outputs = [
    {
      name: "测试人物",
      tagline: "慢热但真诚",
      keywords: ["慢热", "真诚"],
      system_prompt: "你是测试人物。表达自然、诚恳，保留不确定性。".repeat(8),
      compact_prompt: "你是测试人物，表达自然、诚恳。",
      voice_samples: ["刚躺下，怎么了"],
    },
    {
      name: "测试人物",
      tagline: "第二版生成结果",
      keywords: ["稳重"],
      system_prompt: "你是测试人物的第二版。表达自然、诚恳，保留不确定性。".repeat(8),
      compact_prompt: "第二版：你是测试人物，表达自然。",
      voice_samples: ["第二版样例"],
    },
  ];
  const originalFetch = globalThis.fetch;
  let providerCalls = 0;
  globalThis.fetch = async (input, init) => {
    providerCalls += 1;
    assert.equal(String(input), "https://api.deepseek.com/v1/chat/completions");
    assert.equal(init.headers.Authorization, "Bearer test-only-secret");
    const requestPayload = JSON.parse(init.body);
    assert.match(requestPayload.messages[1].content, /<survey>/);
    assert.match(requestPayload.messages[1].content, /<chat_evidence>/);
    assert.match(requestPayload.messages[1].content, /刚躺下，怎么了/);
    assert.doesNotMatch(requestPayload.messages[1].content, /朋友说的话|未核验内容不应送出/);
    const output = outputs[providerCalls - 1];
    return new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify(output) } }],
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  };

  const post = () => worker.fetch(new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://dev.example.test" },
    body: JSON.stringify(body),
  }), env, ownerContext);
  const get = () => worker.fetch(new Request(url), env, ownerContext);

  try {
    let response = await post();
    assert.equal(response.status, 201);
    let payload = await response.json();
    assert.equal(payload.revisionNumber, 1);
    assert.equal(payload.evidenceCount, 1);
    assert.equal(payload.skill.tagline, outputs[0].tagline);
    assert.equal(DB.state.profiles.length, 1);
    assert.equal(DB.state.personaRevisions.length, 1);
    assert.equal(DB.state.personaRevisions[0].change_kind, "initial");
    assert.equal(DB.state.personaRevisions[0].full_prompt, outputs[0].system_prompt);

    const manifest = JSON.parse(DB.state.personaRevisions[0].evidence_manifest_json);
    assert.equal(manifest.surveySubmission.submissionId, "submission-generation-success");
    assert.equal(manifest.chatEvidence.length, 1);
    assert.equal(manifest.chatEvidence[0].evidenceId, "evidence-generation-verified");
    assert.equal(manifest.chatEvidence[0].revisionNumber, 2);
    assert.equal(manifest.chatEvidence[0].provenance.filename, "chat.txt");

    const audit = DB.state.audits.find((item) => item.action === "persona.generate");
    assert.ok(audit);
    assert.doesNotMatch(audit.details_json, /刚躺下|本人|test-only-secret/);

    response = await get();
    assert.equal(response.status, 200);
    payload = await response.json();
    assert.equal(payload.currentSkill.revisionNumber, 1);
    assert.equal(payload.currentSkill.result.tagline, outputs[0].tagline);

    response = await post();
    assert.equal(response.status, 201);
    payload = await response.json();
    assert.equal(payload.revisionNumber, 2);
    assert.equal(DB.state.profiles.length, 1);
    assert.equal(DB.state.personaRevisions.length, 2);
    assert.deepEqual(DB.state.personaRevisions.map((item) => item.change_kind), ["initial", "regenerate"]);
    assert.equal(DB.state.profiles[0].current_revision_id, DB.state.personaRevisions[1].id);

    response = await get();
    assert.equal(response.status, 200);
    payload = await response.json();
    assert.equal(payload.currentSkill.revisionNumber, 2);
    assert.equal(payload.currentSkill.result.tagline, outputs[1].tagline);
    assert.equal(providerCalls, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("Owner AI connection probe sends only generic text and never returns a key", async () => {
  const DB = makeDb();
  const env = { ...envFor(DB), SOULPRINT_API_KEY: "test-only-secret" };
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (url, init) => {
    calls += 1;
    assert.equal(String(url), "https://api.deepseek.com/v1/chat/completions");
    assert.equal(init.headers.Authorization, "Bearer test-only-secret");
    const payload = JSON.parse(init.body);
    assert.equal(payload.messages[1].content, "请只回复两个大写字母：OK");
    assert.equal(payload.max_tokens, 16);
    assert.doesNotMatch(JSON.stringify(payload), /人物|问卷|聊天|测试人物/);
    return new Response(JSON.stringify({
      choices: [{ message: { content: "OK" } }],
    }), { status: 200 });
  };
  try {
    const response = await worker.fetch(new Request("https://dev.example.test/api/admin/ai/test", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://dev.example.test" },
      body: "{}",
    }), env, ownerContext);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body, {
      ok: true, provider: "openai", model: "deepseek-chat", responseReceived: true,
    });
    assert.equal(calls, 1);
    assert.equal(DB.state.profiles.length, 0);
    assert.equal(DB.state.audits.length, 0);
    assert.doesNotMatch(JSON.stringify(body), /test-only-secret|OK/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("AI connection probe requires Owner, same-origin POST, and a configured key", async () => {
  const DB = makeDb();
  let response = await worker.fetch(new Request("https://dev.example.test/api/admin/ai/test", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://dev.example.test" },
    body: "{}",
  }), envFor(DB), ownerContext);
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, "ai_not_configured");

  DB.state.admins.push({
    id: "admin-ai-test", email: "admin@example.com", role: "admin",
    auth_provider: "cloudflare_access", is_active: 1,
  });
  const env = { ...envFor(DB), ADMIN_EMAIL_ALLOWLIST: "owner@example.com,admin@example.com",
    SOULPRINT_API_KEY: "test-only-secret" };
  const adminContext = { access: { getIdentity: async () => ({ email: "admin@example.com" }) } };
  response = await worker.fetch(new Request("https://dev.example.test/api/admin/ai/test", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://dev.example.test" },
    body: "{}",
  }), env, adminContext);
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, "owner_required");

  response = await worker.fetch(new Request("https://dev.example.test/api/admin/ai/test", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://attacker.example.test" },
    body: "{}",
  }), envFor(DB), ownerContext);
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, "cross_origin_request_blocked");
});


test("AI connection probe is rate-limited before contacting the provider", async () => {
  const DB = makeDb();
  DB.state.rateCount = 40;
  const originalFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => { called = true; throw new Error("unexpected_provider_call"); };
  try {
    const response = await worker.fetch(new Request("https://dev.example.test/api/admin/ai/test", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://dev.example.test" },
      body: "{}",
    }), { ...envFor(DB), SOULPRINT_API_KEY: "test-only-secret" }, ownerContext);
    assert.equal(response.status, 429);
    assert.equal((await response.json()).error, "write_rate_limit_exceeded");
    assert.equal(called, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Owner admin bundle includes the unified Skill workflow and safe result controls", () => {
  assert.match(ADMIN_JS, /generation-speaker/);
  assert.match(ADMIN_JS, /generate-skill-button/);
  assert.match(ADMIN_JS, /loadGeneration/);
  assert.match(ADMIN_JS, /导出 Markdown/);
  assert.match(ADMIN_JS, /SOULPRINT_API_KEY/);
  assert.match(ADMIN_JS, /ai-test-button/);
  assert.match(ADMIN_JS, /api\/admin\/ai\/test/);
  assert.match(ADMIN_JS, /不会发送问卷、聊天记录或人物资料/);
  assert.doesNotMatch(ADMIN_JS, /SOULPRINT_API_KEY\s*[:=]\s*["'][^"']+/);
});

test("public AI, sharing, and storage APIs stay unavailable", async () => {
  const paths = ["/api/chat", "/api/storage/upload", "/api/storage/download"];
  for (const pathname of paths) {
    const response = await worker.fetch(
      new Request("https://dev.example.test" + pathname),
      envFor(makeDb()),
      ownerContext,
    );
    assert.equal(response.status, 404);
  }
});

test("collection room and static assets require Cloudflare Access identity", async () => {
  const DB = makeDb();
  const env = envFor(DB);
  for (const pathname of ["/admin", "/admin/app.js", "/admin/styles.css"]) {
    const response = await worker.fetch(
      new Request("https://dev.example.test" + pathname),
      env,
      {},
    );
    assert.equal(response.status, 401);
    assert.equal((await response.json()).error, "cloudflare_access_required");
  }
});

test("owner can load the collection room and its same-origin assets with a strict CSP", async () => {
  const DB = makeDb();
  const env = envFor(DB);

  let response = await worker.fetch(
    new Request("https://dev.example.test/admin"),
    env,
    ownerContext,
  );
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/html/);
  assert.match(response.headers.get("content-security-policy"), /script-src 'self'/);
  assert.match(response.headers.get("content-security-policy"), /style-src 'self'/);
  assert.equal(response.headers.get("x-robots-tag"), "noindex, nofollow");
  const html = await response.text();
  assert.match(html, /<title>采集室/);
  assert.match(html, /公开问卷分享/);
  assert.match(html, /share-survey-mode/);
  assert.match(html, /参与者答卷/);
  assert.match(html, /submission-refresh-button/);
  assert.match(html, /src="\/admin\/app\.js"/);
  assert.match(html, /href="\/admin\/styles\.css"/);
  assert.doesNotMatch(html, /https?:\/\//);

  response = await worker.fetch(
    new Request("https://dev.example.test/admin/styles.css"),
    env,
    ownerContext,
  );
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/css/);
  assert.match(await response.text(), /@media \(max-width: 640px\)/);

  response = await worker.fetch(
    new Request("https://dev.example.test/admin/app.js"),
    env,
    ownerContext,
  );
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /javascript/);
  const script = await response.text();
  assert.match(script, /\/api\/admin\/people/);
  assert.match(script, /\/api\/admin\/person-erasure\/diagnostics/);
  assert.match(script, /loadErasureDiagnostics/);
  assert.match(script, /\/evidence\?/);
  assert.match(script, /\/evidence\//);
  assert.match(script, /loadEvidence/);
  assert.match(script, /openEvidenceDetail/);
  assert.match(script, /\/revisions/);
  assert.match(script, /submitEvidenceRevision/);
  assert.match(script, /refreshActivePersonSummary/);
  assert.match(script, /sha256File/);
  assert.match(script, /crypto\.subtle\.digest/);
  assert.match(script, /uploadFileWithProgress/);
  assert.match(script, /XMLHttpRequest/);
  assert.match(script, /loadImports/);
  assert.match(script, /api\("\/api\/admin\/me"\)/);
  assert.match(script, /state\.isOwner = identity\.admin\?\.role === "owner"/);
  assert.match(script, /renderErasureStatus/);
  assert.match(script, /refreshErasureStatus/);
  assert.match(script, /ERASE_PERSON_DATA/);
  assert.match(script, /\/api\/admin\/people\/.*\/erase/);
  assert.match(script, /pending_upload/);
  assert.match(script, /最多选择 10 个文件/);
  assert.match(script, /evidence-edit-reason/);
  assert.match(script, /保存为新版本/);
  assert.match(script, /evidence-search.*addEventListener/);
  assert.doesNotThrow(() => new Script(ADMIN_JS), "admin browser script must parse as valid JavaScript");
  assert.match(script, /event\.preventDefault\(\)/);
  assert.match(script, /evidenceDetailDialog/);
  assert.match(script, /listRequestId/);
  assert.match(script, /Ignore stale responses/);
  assert.match(script, /textContent/);
  assert.doesNotMatch(script, /innerHTML/);
  assert.match(html, /id="evidence-list"/);
  assert.match(html, /id="evidence-detail-dialog"/);
  assert.match(html, /id="evidence-edit-form"/);
  assert.match(html, /id="evidence-edit-reason"/);
  assert.match(html, /id="import-file-input"/);
  assert.match(html, /id="import-source-kind"/);
  assert.match(html, /id="import-upload-button"/);
  assert.match(html, /id="import-job-list"/);
  assert.match(html, /id="erase-section"/);
  assert.match(html, /id="erasure-diagnostics"/);
  assert.match(html, /累计的失败尝试次数，不是失败人物数量/);
  assert.match(html, /id="erase-button"/);
  assert.match(html, /id="erase-check-button"/);
  const css = await (await worker.fetch(
    new Request("https://dev.example.test/admin/styles.css"), env, ownerContext
  )).text();
  assert.match(css, /\.evidence-card/);
  assert.match(css, /\.revision-item/);
  assert.match(css, /\.import-job-card/);
  assert.match(css, /\.import-progress-bar/);
  assert.match(css, /\.erase-status\.pending/);
  assert.match(css, /\.tag\.erasure-pending/);
});

test("collection room rejects unsupported methods", async () => {
  const response = await worker.fetch(
    new Request("https://dev.example.test/admin", { method: "POST" }),
    envFor(makeDb()),
    ownerContext,
  );
  assert.equal(response.status, 405);
  assert.equal(response.headers.get("allow"), "GET, HEAD");
});

test("admin mutations reject a missing or non-same-origin Origin header", async () => {
  const DB = makeDb();
  const env = envFor(DB);
  const requests = [
    new Request("https://dev.example.test/api/admin/people", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ displayName: "不得创建" }),
    }),
    new Request("https://dev.example.test/api/admin/people/person-x", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "Origin": "null" },
      body: JSON.stringify({ displayName: "不得修改" }),
    }),
    new Request("https://dev.example.test/api/admin/people/person-x/archive", {
      method: "POST",
    }),
    new Request("https://dev.example.test/api/admin/people/person-x/restore", {
      method: "POST",
      headers: { "Origin": "https://attacker.example", "Sec-Fetch-Site": "same-site" },
    }),
  ];

  for (const request of requests) {
    const response = await worker.fetch(request, env, ownerContext);
    assert.equal(response.status, 403);
    assert.equal((await response.json()).error, "cross_origin_request_blocked");
  }
  assert.equal(DB.state.people.length, 0);
  assert.equal(DB.state.audits.length, 0);
});

test("owner can claim an uploaded import job, heartbeat its lease, and complete it once", async () => {
  const DB = makeDb();
  const env = envFor(DB);
  const now = new Date().toISOString();
  DB.state.people.push({
    id: "person-claim", display_name: "领取测试", notes: "",
    created_at: now, updated_at: now, archived_at: null,
  });
  DB.state.importJobs.push({
    id: "job-claim", person_id: "person-claim", job_type: "import",
    status: "queued", attempts: 0, max_attempts: 3,
    available_at: "2026-01-01T00:00:00.000Z", created_at: now, updated_at: now,
  });
  DB.state.importFiles.push({
    id: "file-claim", person_id: "person-claim", job_id: "job-claim",
    source_kind: "chat_text", origin: "manual_upload", original_filename: "chat.txt",
    content_type: "text/plain", size_bytes: 10, sha256: "a".repeat(64),
    object_key: "people/person-claim/imports/file-claim/" + "a".repeat(64),
    upload_status: "uploaded", deleted_at: null,
  });

  const claimUrl = "https://dev.example.test/api/admin/imports/claim";
  let response = await worker.fetch(new Request(claimUrl, {
    method: "POST", headers: { Origin: "https://dev.example.test" },
  }), env, ownerContext);
  assert.equal(response.status, 200);
  const claimed = await response.json();
  assert.equal(claimed.job.id, "job-claim");
  assert.equal(claimed.job.status, "running");
  assert.equal(claimed.job.attempts, 1);
  assert.match(claimed.job.leaseToken, /^[0-9a-f-]{36}$/i);
  assert.equal(claimed.job.files.length, 1);
  assert.equal(DB.state.importEvents.at(-1).event_type, "processing_started");

  const actionUrl = "https://dev.example.test/api/admin/people/person-claim/imports/job-claim/";
  response = await worker.fetch(new Request(actionUrl + "heartbeat", {
    method: "POST",
    headers: { Origin: "https://dev.example.test", "Content-Type": "application/json" },
    body: JSON.stringify({ leaseToken: claimed.job.leaseToken }),
  }), env, ownerContext);
  assert.equal(response.status, 200);
  assert.ok((await response.json()).leaseExpiresAt);

  response = await worker.fetch(new Request(actionUrl + "complete", {
    method: "POST",
    headers: { Origin: "https://dev.example.test", "Content-Type": "application/json" },
    body: JSON.stringify({
      leaseToken: claimed.job.leaseToken,
      result: { fileCount: 1, evidenceCount: 0 },
    }),
  }), env, ownerContext);
  assert.equal(response.status, 200);
  assert.equal(DB.state.importJobs[0].status, "succeeded");
  assert.equal(DB.state.importJobs[0].lease_token, null);
  assert.equal(DB.state.importEvents.at(-1).event_type, "processing_succeeded");

  response = await worker.fetch(new Request(actionUrl + "complete", {
    method: "POST",
    headers: { Origin: "https://dev.example.test", "Content-Type": "application/json" },
    body: JSON.stringify({ leaseToken: claimed.job.leaseToken, result: {} }),
  }), env, ownerContext);
  assert.equal(response.status, 409);
});

test("failed import processing is requeued with backoff or reaches a terminal failure", async () => {
  const DB = makeDb();
  const env = envFor(DB);
  const now = new Date().toISOString();
  DB.state.people.push({
    id: "person-fail", display_name: "失败重试测试", notes: "",
    created_at: now, updated_at: now, archived_at: null,
  });
  DB.state.importJobs.push({
    id: "job-fail", person_id: "person-fail", job_type: "import",
    status: "queued", attempts: 0, max_attempts: 2,
    available_at: "2026-01-01T00:00:00.000Z", created_at: now, updated_at: now,
  });
  DB.state.importFiles.push({
    id: "file-fail", person_id: "person-fail", job_id: "job-fail",
    source_kind: "chat_text", origin: "manual_upload", original_filename: "chat.txt",
    content_type: "text/plain", size_bytes: 10, sha256: "b".repeat(64),
    object_key: "people/person-fail/imports/file-fail/" + "b".repeat(64),
    upload_status: "uploaded", deleted_at: null,
  });

  const claim = () => worker.fetch(new Request("https://dev.example.test/api/admin/imports/claim", {
    method: "POST", headers: { Origin: "https://dev.example.test" },
  }), env, ownerContext);
  let response = await claim();
  const first = await response.json();
  const action = "https://dev.example.test/api/admin/people/person-fail/imports/job-fail/fail";
  response = await worker.fetch(new Request(action, {
    method: "POST",
    headers: { Origin: "https://dev.example.test", "Content-Type": "application/json" },
    body: JSON.stringify({ leaseToken: first.job.leaseToken, errorCode: "temporary_storage_error" }),
  }), env, ownerContext);
  assert.equal(response.status, 200);
  const retry = await response.json();
  assert.equal(retry.status, "queued");
  assert.equal(DB.state.importJobs[0].attempts, 1);
  assert.equal(DB.state.importEvents.at(-1).event_type, "retry_scheduled");
  assert.ok(Date.parse(retry.availableAt) >= Date.now() + 29_000);

  DB.state.importJobs[0].available_at = "2026-01-01T00:00:00.000Z";
  response = await claim();
  const second = await response.json();
  response = await worker.fetch(new Request(action, {
    method: "POST",
    headers: { Origin: "https://dev.example.test", "Content-Type": "application/json" },
    body: JSON.stringify({
      leaseToken: second.job.leaseToken,
      errorCode: "permanent_parse_error",
      retryable: false,
    }),
  }), env, ownerContext);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).status, "failed");
  assert.equal(DB.state.importJobs[0].status, "failed");
  assert.equal(DB.state.importEvents.at(-1).event_type, "processing_failed");
});

test("expired import leases are reclaimed by the scheduled handler", async () => {
  const DB = makeDb();
  const env = envFor(DB);
  const now = new Date().toISOString();
  DB.state.importJobs.push({
    id: "job-expired", person_id: "person-expired", job_type: "import",
    status: "running", attempts: 3, max_attempts: 3, available_at: now,
    lease_token: "8f6b92c1-4944-4270-a2c8-7316b899d44c",
    lease_expires_at: "2020-01-01T00:00:00.000Z",
    created_at: now, updated_at: now,
  });
  await worker.scheduled({ scheduledTime: Date.now() }, env, {});
  assert.equal(DB.state.importJobs[0].status, "failed");
  assert.equal(DB.state.importJobs[0].error_code, "lease_expired_max_attempts");
  assert.equal(DB.state.importJobs[0].lease_token, null);
  assert.equal(DB.state.importEvents.at(-1).event_type, "processing_failed");
});


test("owner can delete a raw uploaded file while retaining derived evidence and revisions", async () => {
  const DB = makeDb();
  const now = "2026-12-27T10:00:00.000Z";
  const env = {
    ...envFor(DB),
    STORAGE_PROVIDER: "tigris",
    STORAGE_BUCKET: "persona-mirror-dev",
    STORAGE_ACCESS_KEY_ID: "tid_testaccess",
    STORAGE_SECRET_ACCESS_KEY: "tsec_testsecret",
  };
  DB.state.people.push({
    id: "person-delete", display_name: "原始资料删除测试", notes: "",
    created_at: now, updated_at: now, archived_at: null,
  });
  DB.state.importJobs.push({
    id: "job-delete", person_id: "person-delete", job_type: "import",
    status: "succeeded", attempts: 1, max_attempts: 3, created_at: now,
  });
  DB.state.importFiles.push({
    id: "file-delete", person_id: "person-delete", job_id: "job-delete",
    source_kind: "chat_text", original_filename: "conversation.txt",
    content_type: "text/plain", size_bytes: 10, sha256: "a".repeat(64),
    object_key: "people/person-delete/imports/file-delete/" + "a".repeat(64),
    storage_object_id: "storage-delete", upload_status: "uploaded",
    deletion_status: "active", delete_attempts: 0, deleted_at: null,
  });
  DB.state.storageObjects.push({
    id: "storage-delete", person_id: "person-delete", object_key: DB.state.importFiles[0].object_key,
    deleted_at: null,
  });
  DB.state.evidence.push({
    id: "evidence-retained", person_id: "person-delete", source_type: "chat_text",
    speaker: "本人", excerpt: "这条证据应在原始文件删除后保留",
    context_text: "已从 conversation.txt 提取", verification_state: "unreviewed",
    created_at: now, updated_at: now, deleted_at: null,
  });

  const originalFetch = globalThis.fetch;
  let deletedUrl = "";
  globalThis.fetch = async (url, init) => {
    assert.equal(init.method, "DELETE");
    deletedUrl = String(url);
    return new Response(null, { status: 204 });
  };
  try {
    const response = await worker.fetch(new Request(
      "https://dev.example.test/api/admin/people/person-delete/imports/file-delete/delete",
      { method: "POST", headers: { Origin: "https://dev.example.test" } },
    ), env, ownerContext);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.deletionStatus, "deleted");
    assert.equal(body.rawObjectDeleted, true);
    assert.equal(body.evidenceRetained, true);
    assert.match(deletedUrl, /persona-mirror-dev\.t3\.storage\.dev/);
    assert.equal(DB.state.importFiles[0].upload_status, "deleted");
    assert.equal(DB.state.importFiles[0].deletion_status, "deleted");
    assert.ok(DB.state.importFiles[0].deleted_at);
    assert.ok(DB.state.storageObjects[0].deleted_at);
    assert.equal(DB.state.importJobs[0].status, "succeeded");
    assert.equal(DB.state.evidence[0].deleted_at, null);
    assert.deepEqual(DB.state.importFileEvents.map((event) => event.event_type), [
      "delete_requested", "delete_completed",
    ]);
    assert.ok(DB.state.audits.some((event) => event.action === "import.file.delete_requested"));
    assert.ok(DB.state.audits.some((event) => event.action === "import.file.delete_completed"));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("failed object deletion is queued for scheduled retry without losing the tombstone", async () => {
  const DB = makeDb();
  const now = "2026-12-27T10:00:00.000Z";
  const env = {
    ...envFor(DB),
    STORAGE_PROVIDER: "tigris",
    STORAGE_BUCKET: "persona-mirror-dev",
    STORAGE_ACCESS_KEY_ID: "tid_testaccess",
    STORAGE_SECRET_ACCESS_KEY: "tsec_testsecret",
  };
  DB.state.people.push({
    id: "person-delete-retry", display_name: "删除重试测试", notes: "",
    created_at: now, updated_at: now, archived_at: null,
  });
  DB.state.importJobs.push({
    id: "job-delete-retry", person_id: "person-delete-retry", job_type: "import",
    status: "queued", attempts: 0, max_attempts: 3, created_at: now,
  });
  DB.state.importFiles.push({
    id: "file-delete-retry", person_id: "person-delete-retry", job_id: "job-delete-retry",
    source_kind: "chat_text", original_filename: "pending.txt",
    content_type: "text/plain", size_bytes: 8, sha256: "b".repeat(64),
    object_key: "people/person-delete-retry/imports/file-delete-retry/" + "b".repeat(64),
    upload_status: "pending_upload", deletion_status: "active", delete_attempts: 0,
    deleted_at: null,
  });

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    assert.equal(init.method, "DELETE");
    return new Response("temporary failure", { status: 503 });
  };
  try {
    const response = await worker.fetch(new Request(
      "https://dev.example.test/api/admin/people/person-delete-retry/imports/file-delete-retry/delete",
      { method: "POST", headers: { Origin: "https://dev.example.test" } },
    ), env, ownerContext);
    assert.equal(response.status, 202);
    const body = await response.json();
    assert.equal(body.deletionStatus, "pending");
    assert.equal(body.errorCode, "storage_delete_temporary_failure");
    assert.equal(DB.state.importFiles[0].upload_status, "deleted");
    assert.equal(DB.state.importFiles[0].deletion_status, "pending");
    assert.equal(DB.state.importFiles[0].delete_attempts, 1);
    assert.ok(DB.state.importFiles[0].delete_available_at);
    assert.equal(DB.state.importJobs[0].status, "cancelled");
    assert.ok(DB.state.importFileEvents.some((event) => event.event_type === "delete_retry_scheduled"));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("raw file deletion rejects cross-origin requests and files in a running job", async () => {
  const DB = makeDb();
  const now = "2026-12-27T10:00:00.000Z";
  const env = envFor(DB);
  DB.state.people.push({
    id: "person-delete-guard", display_name: "删除保护测试", notes: "",
    created_at: now, updated_at: now, archived_at: null,
  });
  DB.state.importJobs.push({
    id: "job-delete-running", person_id: "person-delete-guard", job_type: "import",
    status: "running", attempts: 1, max_attempts: 3, created_at: now,
  });
  DB.state.importFiles.push({
    id: "file-delete-running", person_id: "person-delete-guard", job_id: "job-delete-running",
    source_kind: "chat_text", original_filename: "running.txt",
    content_type: "text/plain", size_bytes: 8, sha256: "c".repeat(64),
    object_key: "people/person-delete-guard/imports/file-delete-running/" + "c".repeat(64),
    upload_status: "uploaded", deletion_status: "active", deleted_at: null,
  });

  let response = await worker.fetch(new Request(
    "https://dev.example.test/api/admin/people/person-delete-guard/imports/file-delete-running/delete",
    { method: "POST", headers: { Origin: "https://attacker.example" } },
  ), env, ownerContext);
  assert.equal(response.status, 403);
  response = await worker.fetch(new Request(
    "https://dev.example.test/api/admin/people/person-delete-guard/imports/file-delete-running/delete",
    { method: "POST", headers: { Origin: "https://dev.example.test" } },
  ), env, ownerContext);
  assert.equal(response.status, 409);
  assert.equal((await response.json()).error, "import_job_processing");
  assert.equal(DB.state.importFiles[0].deletion_status, "active");
  assert.equal(DB.state.importFiles[0].deleted_at, null);
});

test("import job lifecycle actions reject cross-origin and malformed lease tokens", async () => {
  const env = envFor(makeDb());
  let response = await worker.fetch(new Request("https://dev.example.test/api/admin/imports/claim", {
    method: "POST", headers: { Origin: "https://attacker.example" },
  }), env, ownerContext);
  assert.equal(response.status, 403);

  response = await worker.fetch(new Request("https://dev.example.test/api/admin/people/person-x/imports/job-x/heartbeat", {
    method: "POST",
    headers: { Origin: "https://dev.example.test", "Content-Type": "application/json" },
    body: JSON.stringify({ leaseToken: "not-a-uuid" }),
  }), env, ownerContext);
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, "invalid_import_lease_token");
});
