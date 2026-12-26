import test from "node:test";
import assert from "node:assert/strict";
import {
  extractTextEvidence,
  MAX_EVIDENCE_EXCERPT_CHARS,
  MAX_EVIDENCE_CONTEXT_CHARS,
} from "../src/ingestion/extract.mjs";

test("plain text chunks include source line positions and nearby context", () => {
  const text = "第一行：先观察，再作决定。\n第二行：尽量收集事实。\n\n第三段：遇到分歧时先确认问题。";
  const rows = extractTextEvidence({
    text, sourceKind: "chat_text", sourceFormat: "text",
    filename: "conversation.txt", fileId: "file-1", sha256: "a".repeat(64),
  });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].sourceType, "chat_text");
  assert.equal(rows[0].provenance.filename, "conversation.txt");
  assert.equal(rows[0].provenance.lineStart, 1);
  assert.equal(rows[0].provenance.lineEnd, 2);
  assert.match(rows[1].excerpt, /遇到分歧/);
  assert.equal(rows[0].speaker, "");
  assert.equal(rows[0].occurredAt, null);
});

test("long paragraphs split under the excerpt limit and retain bounded context", () => {
  const text = "起始内容。" + "这是一段用于切分测试的文本。".repeat(700);
  const rows = extractTextEvidence({ text, sourceKind: "chat_text" });
  assert.ok(rows.length > 1);
  for (const row of rows) {
    assert.ok(row.excerpt.length <= MAX_EVIDENCE_EXCERPT_CHARS);
    assert.ok(row.contextText.length <= MAX_EVIDENCE_CONTEXT_CHARS);
    assert.ok(row.contextText.includes(row.excerpt.slice(0, 20)));
  }
});

test("JSON chat exports preserve only explicitly supplied speaker and timestamps", () => {
  const text = JSON.stringify({
    conversations: [{ messages: [
      { role: "user", content: "我会先把问题拆开，再逐项确认。", timestamp: "2026-12-20T10:00:00Z" },
      { role: "assistant", content: [{ type: "text", text: "可以先从事实开始。" }], timestamp: 1797760800 },
    ] }],
  });
  const rows = extractTextEvidence({ text, sourceKind: "chat_text", sourceFormat: "json" });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].speaker, "user");
  assert.equal(rows[0].occurredAt, "2026-12-20T10:00:00.000Z");
  assert.equal(rows[1].speaker, "assistant");
  assert.equal(rows[1].occurredAt, new Date(1797760800 * 1000).toISOString());
  assert.equal(rows[0].provenance.charStart, null);
  assert.equal(rows[0].provenance.lineStart, null);
});

test("keyed ChatGPT mapping exports preserve message roles and create_time", () => {
  const text = JSON.stringify({
    mapping: {
      "node-1": { message: { author: { role: "user" }, content: { parts: ["我会先检查事实。"] }, create_time: 1797760800 } },
      "node-2": { message: { author: { role: "assistant" }, content: { parts: ["再逐步作出判断。"] }, create_time: 1797760860 } },
      "node-3": { message: null },
    },
  });
  const rows = extractTextEvidence({ text, sourceKind: "chat_text", sourceFormat: "json" });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].speaker, "user");
  assert.equal(rows[1].speaker, "assistant");
  assert.equal(rows[0].occurredAt, new Date(1797760800 * 1000).toISOString());
  assert.equal(rows[0].provenance.recordIndex, 0);
});

test("questionnaire JSON extracts answer fields without unrelated metadata", () => {
  const rows = extractTextEvidence({
    text: JSON.stringify({
      metadata: { title: "不应作为答案" },
      answers: { "遇到冲突时": "先听取双方观点", "做决定时": "列出利弊" },
    }),
    sourceKind: "questionnaire",
    sourceFormat: "json",
  });
  assert.equal(rows.length, 2);
  assert.ok(rows.every((row) => row.sourceType === "questionnaire"));
  assert.match(rows[0].excerpt, /遇到冲突时/);
  assert.ok(rows.every((row) => !row.excerpt.includes("metadata")));
});

test("malformed JSON is rejected instead of silently treated as plain text", () => {
  assert.throws(
    () => extractTextEvidence({ text: "{broken", sourceFormat: "json" }),
    (error) => error.code === "invalid_json_document",
  );
});

test("unsupported sources and invalid chunk settings are rejected", () => {
  assert.throws(() => extractTextEvidence({ text: "x", sourceKind: "audio" }), TypeError);
  assert.throws(() => extractTextEvidence({ text: "x", maxChars: 5000 }), RangeError);
});

test("JSON metadata without a recognized message field is not converted into evidence", () => {
  const rows = extractTextEvidence({
    text: JSON.stringify({ metadata: { title: "导出标题", account: "example" }, exportedAt: "2026-12-27T00:00:00Z" }),
    sourceKind: "chat_text",
    sourceFormat: "json",
  });
  assert.deepEqual(rows, []);
});
