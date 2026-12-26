export const IMPORT_EXTRACTOR_VERSION = "text-v1";
export const MAX_EVIDENCE_EXCERPT_CHARS = 4000;
export const MAX_EVIDENCE_CONTEXT_CHARS = 6000;

const MESSAGE_KEYS = ["messages", "mapping", "records", "items", "entries", "history", "chat_history", "conversation", "conversations", "data"];
const TEXT_KEYS = ["content", "text", "message", "body", "answer", "response", "value", "parts"];

function normalizeText(value) {
  return String(value ?? "").replace(/\r\n?/g, "\n").replace(/^\uFEFF/, "");
}

function valueText(value, depth = 0) {
  if (depth > 8 || value == null) return "";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.map((item) => valueText(item, depth + 1)).filter(Boolean).join("\n");
  if (typeof value === "object") {
    for (const key of ["text", "content", "body", "value", "answer", "parts"]) {
      if (Object.prototype.hasOwnProperty.call(value, key)) {
        const result = valueText(value[key], depth + 1);
        if (result.trim()) return result;
      }
    }
  }
  return "";
}

function firstText(record) {
  if (typeof record === "string") return record;
  if (!record || typeof record !== "object" || Array.isArray(record)) return "";
  for (const key of TEXT_KEYS) {
    if (Object.prototype.hasOwnProperty.call(record, key)) {
      const result = valueText(record[key]);
      if (result.trim()) return result;
    }
  }
  return "";
}

function speakerOf(record) {
  if (!record || typeof record !== "object") return "";
  for (const key of ["speaker", "role", "author", "sender", "from", "name"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim().slice(0, 120);
    if (value && typeof value === "object") {
      for (const nested of ["name", "display_name", "username", "label", "role"]) {
        if (typeof value[nested] === "string" && value[nested].trim()) return value[nested].trim().slice(0, 120);
      }
    }
  }
  return "";
}

function timestampOf(record) {
  if (!record || typeof record !== "object") return null;
  for (const key of ["occurred_at", "occurredAt", "timestamp", "created_at", "createdAt", "create_time", "createTime", "time", "date"]) {
    const value = record[key];
    let milliseconds = NaN;
    if (typeof value === "number" && Number.isFinite(value)) {
      milliseconds = value > 1e12 ? value : value > 1e9 ? value * 1000 : NaN;
    } else if (typeof value === "string" && value.trim()) {
      milliseconds = Date.parse(value.trim());
    }
    if (Number.isFinite(milliseconds)) return new Date(milliseconds).toISOString();
  }
  return null;
}

function findMessageArray(root) {
  const seen = new Set();
  function visit(value, depth) {
    if (!value || typeof value !== "object" || depth > 8 || seen.has(value)) return null;
    seen.add(value);
    if (Array.isArray(value)) {
      const rows = value.filter((item) => firstText(item).trim());
      if (rows.length) return rows;
      for (const item of value) {
        const nested = visit(item, depth + 1);
        if (nested) return nested;
      }
      return null;
    }
    for (const key of MESSAGE_KEYS) {
      if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
      const child = value[key];
      if ((key === "mapping" || key === "messages") && child &&
          typeof child === "object" && !Array.isArray(child)) {
        const keyedRows = Object.values(child)
          .map((item) => item && typeof item === "object" && item.message ? item.message : item)
          .filter((item) => firstText(item).trim());
        if (keyedRows.length) return keyedRows;
      }
      const nested = visit(child, depth + 1);
      if (nested) return nested;
    }
    for (const [key, child] of Object.entries(value)) {
      if (MESSAGE_KEYS.includes(key)) continue;
      const nested = visit(child, depth + 1);
      if (nested) return nested;
    }
    return null;
  }
  return visit(root, 0);
}

function findAnswers(root) {
  const seen = new Set();
  function visit(value, depth) {
    if (!value || typeof value !== "object" || depth > 8 || seen.has(value)) return undefined;
    seen.add(value);
    for (const key of ["answers", "responses", "answer_list", "response_list"]) {
      if (Object.prototype.hasOwnProperty.call(value, key) && value[key] != null) return value[key];
    }
    for (const child of Object.values(value)) {
      const found = visit(child, depth + 1);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  return visit(root, 0) ?? root;
}

function flattenJson(value, path = "", output = [], depth = 0) {
  if (output.length >= 1000 || depth > 10 || value == null) return output;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    const text = String(value).trim();
    if (text) output.push({ text: path ? path + ": " + text : text, speaker: "", occurredAt: null });
    return output;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => flattenJson(item, path + "[" + index + "]", output, depth + 1));
  } else if (typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      flattenJson(child, path ? path + "." + key : key, output, depth + 1);
      if (output.length >= 1000) break;
    }
  }
  return output;
}

function jsonRecords(value, sourceKind) {
  if (sourceKind === "questionnaire") {
    const answers = findAnswers(value);
    if (Array.isArray(answers)) {
      const rows = answers.map((item, index) => {
        if (!item || typeof item !== "object" || Array.isArray(item)) {
          return { text: valueText(item), speaker: "", occurredAt: null, recordIndex: index };
        }
        const question = ["question", "question_text", "prompt", "title", "label", "key"]
          .map((key) => typeof item[key] === "string" ? item[key].trim() : "").find(Boolean) || "";
        const answer = ["answer", "response", "value", "text", "content"]
          .map((key) => valueText(item[key]).trim()).find(Boolean) || "";
        return {
          text: [question, answer].filter(Boolean).join("\n") || firstText(item),
          speaker: "",
          occurredAt: timestampOf(item),
          recordIndex: index,
        };
      }).filter((item) => item.text.trim());
      if (rows.length) return rows;
    }
    if (answers && typeof answers === "object" && !Array.isArray(answers)) {
      const question = [answers.question, answers.question_text, answers.prompt]
        .find((item) => typeof item === "string" && item.trim()) || "";
      const answer = [answers.answer, answers.response, answers.value, answers.text]
        .map((item) => valueText(item).trim()).find(Boolean) || "";
      if (question || answer) return [{ text: [question, answer].filter(Boolean).join("\n"), speaker: "", occurredAt: timestampOf(answers), recordIndex: 0 }];
    }
    return flattenJson(answers).map((item, index) => ({ ...item, recordIndex: index }));
  }

  const messages = findMessageArray(value);
  if (messages) {
    const rows = messages.map((item, index) => ({
      text: firstText(item),
      speaker: speakerOf(item),
      occurredAt: timestampOf(item),
      recordIndex: index,
    })).filter((item) => item.text.trim());
    if (rows.length) return rows;
  }
  // Do not convert arbitrary metadata keys into purported chat evidence.
  const rootText = firstText(value);
  return rootText ? [{ text: rootText, speaker: speakerOf(value), occurredAt: timestampOf(value), recordIndex: 0 }] : [];
}

function splitText(block, startOffset, maxChars) {
  const chunks = [];
  let offset = 0;
  while (offset < block.length) {
    let end = Math.min(offset + maxChars, block.length);
    if (end < block.length) {
      const minBoundary = offset + Math.floor(maxChars * 0.65);
      const boundary = Math.max(block.lastIndexOf("\n", end), block.lastIndexOf(" ", end));
      if (boundary >= minBoundary) end = boundary;
    }
    const raw = block.slice(offset, end);
    const leftTrim = raw.length - raw.trimStart().length;
    const rightTrim = raw.length - raw.trimEnd().length;
    const excerpt = raw.trim();
    if (excerpt) chunks.push({ excerpt, charStart: startOffset + offset + leftTrim, charEnd: startOffset + end - rightTrim });
    offset = end;
    while (offset < block.length && /\s/.test(block[offset])) offset += 1;
  }
  return chunks;
}

function chunkRecord(record, fullText, sourceFormat, file, sourceKind, maxChars) {
  const text = normalizeText(record.text);
  const result = [];
  const paragraphPattern = /\S[\s\S]*?(?=\n[\t ]*\n|$)/g;
  let match;
  let paragraphIndex = 0;
  while ((match = paragraphPattern.exec(text)) !== null) {
    for (const part of splitText(match[0], match.index, maxChars)) {
      const context = text.slice(Math.max(0, part.charStart - 900), Math.min(text.length, part.charEnd + 900))
        .trim().slice(0, MAX_EVIDENCE_CONTEXT_CHARS);
      const hasLineMap = (sourceFormat === "text" || sourceFormat === "markdown") && Boolean(fullText);
      result.push({
        sourceType: sourceKind === "questionnaire" ? "questionnaire" : "chat_text",
        speaker: String(record.speaker || "").slice(0, 120),
        excerpt: part.excerpt.slice(0, MAX_EVIDENCE_EXCERPT_CHARS),
        contextText: context,
        occurredAt: record.occurredAt || null,
        provenance: {
          filename: String(file.filename || "").slice(0, 255),
          fileId: file.fileId,
          sha256: file.sha256,
          extractor: IMPORT_EXTRACTOR_VERSION,
          format: sourceFormat,
          recordIndex: record.recordIndex,
          paragraphIndex,
          chunkIndex: result.length,
          lineStart: hasLineMap ? fullText.slice(0, part.charStart).split("\n").length : null,
          lineEnd: hasLineMap ? fullText.slice(0, Math.max(part.charStart, part.charEnd - 1)).split("\n").length : null,
          charStart: hasLineMap ? part.charStart : null,
          charEnd: hasLineMap ? part.charEnd : null,
          offsetSpace: hasLineMap ? "normalized_source_text" : null,
        },
      });
    }
    paragraphIndex += 1;
  }
  return result;
}

export function extractTextEvidence({
  text,
  sourceKind = "chat_text",
  sourceFormat = "text",
  filename = "",
  fileId = "",
  sha256 = "",
  maxChars = MAX_EVIDENCE_EXCERPT_CHARS,
} = {}) {
  if (typeof text !== "string") throw new TypeError("text must be a string");
  if (!Number.isInteger(maxChars) || maxChars < 256 || maxChars > MAX_EVIDENCE_EXCERPT_CHARS) throw new RangeError("invalid maxChars");
  if (!["chat_text", "questionnaire"].includes(sourceKind)) throw new TypeError("unsupported sourceKind");
  if (!["text", "markdown", "json"].includes(sourceFormat)) throw new TypeError("unsupported sourceFormat");

  const normalized = normalizeText(text);
  let records;
  if (sourceFormat === "json") {
    let parsed;
    try { parsed = JSON.parse(normalized); }
    catch {
      const error = new SyntaxError("invalid_json_document");
      error.code = "invalid_json_document";
      throw error;
    }
    records = jsonRecords(parsed, sourceKind);
  } else {
    records = [{ text: normalized, speaker: "", occurredAt: null, recordIndex: 0 }];
  }

  const output = [];
  const file = { filename, fileId, sha256 };
  for (const record of records) {
    if (record.text && record.text.trim()) {
      output.push(...chunkRecord(record, normalized, sourceFormat, file, sourceKind, maxChars));
    }
  }
  return output;
}
