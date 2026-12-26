import test from "node:test";
import assert from "node:assert/strict";
import { AI_ROLES, selectModelForRole, recommendAllRoles } from "../src/ai/role-router.mjs";

const models = [
  {
    id: "vision-fast", provider: "provider-a", model: "vision-fast", enabled: true,
    contextWindow: 64000, inputCostPerMillion: 0.1, outputCostPerMillion: 0.2,
    capabilities: { vision: true, chinese: true, structured_output: true, low_latency: true },
  },
  {
    id: "reasoning-pro", provider: "provider-b", model: "reasoning-pro", enabled: true,
    contextWindow: 1000000, inputCostPerMillion: 4, outputCostPerMillion: 20,
    capabilities: {
      chinese: true, reasoning: true, structured_output: true,
      style_fidelity: true, long_context: true,
    },
    benchmark: { roleScores: { final_persona: 0.96, evidence_synthesis: 0.94, output_review: 0.95 } },
  },
  {
    id: "cheap-text", provider: "provider-c", model: "cheap-text", enabled: true,
    contextWindow: 128000, inputCostPerMillion: 0.1, outputCostPerMillion: 0.1,
    capabilities: { chinese: true, long_context: true, structured_output: true },
  },
];

test("defines all intended AI jobs", () => {
  assert.deepEqual(Object.keys(AI_ROLES), [
    "image_ocr", "chat_analysis", "evidence_synthesis", "final_persona", "output_review",
  ]);
});

test("selects a vision model for image OCR", () => {
  assert.equal(selectModelForRole({ role: "image_ocr", models }).model.id, "vision-fast");
});

test("selects a measured reasoning model for final generation in quality mode", () => {
  assert.equal(selectModelForRole({ role: "final_persona", models, policy: "quality" }).model.id, "reasoning-pro");
});

test("honors manual overrides when capability requirements are met", () => {
  const result = selectModelForRole({
    role: "final_persona", models,
    overrides: { final_persona: "reasoning-pro" },
  });
  assert.equal(result.mode, "manual");
  assert.equal(result.model.id, "reasoning-pro");
});

test("rejects a manual override that lacks required capabilities", () => {
  const result = selectModelForRole({
    role: "image_ocr", models, overrides: { image_ocr: "cheap-text" },
  });
  assert.equal(result.model, null);
});

test("does not select a model that lacks required capabilities", () => {
  const result = selectModelForRole({ role: "image_ocr", models: [models[2]] });
  assert.equal(result.model, null);
});

test("returns no model when context window is insufficient", () => {
  const result = selectModelForRole({
    role: "chat_analysis", models, requiredContextTokens: 2000000,
  });
  assert.equal(result.model, null);
});

test("can recommend all roles in one pass", () => {
  const result = recommendAllRoles({ models });
  assert.equal(Object.keys(result).length, Object.keys(AI_ROLES).length);
});
