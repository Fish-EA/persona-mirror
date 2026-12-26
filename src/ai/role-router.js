/**
 * Persona Mirror AI role router.
 *
 * Model records are supplied by the admin configuration; provider/model names
 * are deliberately not hard-coded. Auto assignment is explainable and can be
 * overridden per role. Scores are estimates until benchmark results exist.
 */

export const AI_ROLES = Object.freeze({
  image_ocr: {
    label: "图片识别 / OCR 复核",
    requires: ["vision", "chinese"],
    prefers: ["structured_output", "low_latency"],
  },
  chat_analysis: {
    label: "聊天记录分批分析",
    requires: ["long_context", "chinese"],
    prefers: ["structured_output", "low_cost"],
  },
  evidence_synthesis: {
    label: "人格证据汇总",
    requires: ["long_context", "reasoning", "chinese"],
    prefers: ["structured_output"],
  },
  final_persona: {
    label: "最终人格生成",
    requires: ["reasoning", "chinese"],
    prefers: ["style_fidelity", "long_context"],
  },
  output_review: {
    label: "结果复核 / 事实一致性检查",
    requires: ["reasoning", "structured_output"],
    prefers: ["chinese", "low_cost"],
  },
});

const clamp = (value, min = 0, max = 1) =>
  Math.max(min, Math.min(max, Number.isFinite(Number(value)) ? Number(value) : 0));

function capabilityValue(model, key) {
  const value = model.capabilities?.[key];
  if (typeof value === "boolean") return value ? 1 : 0;
  return clamp(value);
}

function supportsContext(model, requiredTokens = 0) {
  return Number(model.contextWindow || 0) >= requiredTokens;
}

/**
 * @param {object} input
 * @param {string} input.role
 * @param {Array<object>} input.models configured models, each with:
 *   id, provider, model, enabled, contextWindow, inputCost, outputCost,
 *   capabilities: { vision, chinese, reasoning, structured_output,
 *     style_fidelity, low_latency }
 *   benchmark: { roleScores: { [role]: 0..1 } }
 * @param {object} [input.overrides] role -> configured model id
 * @param {"quality"|"balanced"|"cost"} [input.policy]
 * @param {number} [input.requiredContextTokens]
 */
export function selectModelForRole({
  role,
  models = [],
  overrides = {},
  policy = "balanced",
  requiredContextTokens = 0,
} = {}) {
  const spec = AI_ROLES[role];
  if (!spec) throw new Error(`Unknown AI role: ${role}`);

  const overrideId = overrides[role];
  if (overrideId) {
    const selected = models.find((model) => model.id === overrideId && model.enabled !== false);
    if (!selected) {
      return { model: null, mode: "manual", reason: "指定模型不存在或已停用", candidates: [] };
    }
    return { model: selected, mode: "manual", reason: "使用管理员手动指定的模型", candidates: [] };
  }

  const candidates = models
    .filter((model) => model.enabled !== false)
    .filter((model) => spec.requires.every((key) => capabilityValue(model, key) >= 0.5))
    .filter((model) => supportsContext(model, requiredContextTokens))
    .map((model) => {
      const requiredScore = spec.requires.reduce((sum, key) => sum + capabilityValue(model, key), 0) /
        Math.max(1, spec.requires.length);
      const preferredScore = spec.prefers.reduce((sum, key) => sum + capabilityValue(model, key), 0) /
        Math.max(1, spec.prefers.length);
      const benchmarkScore = clamp(model.benchmark?.roleScores?.[role] ?? 0.65);
      const inputCost = Math.max(0, Number(model.inputCost) || 0);
      const outputCost = Math.max(0, Number(model.outputCost) || 0);
      const normalizedCost = clamp((inputCost + outputCost) / 100);
      const costScore = 1 - normalizedCost;
      const weights = policy === "quality"
        ? { required: 0.25, preferred: 0.15, benchmark: 0.55, cost: 0.05 }
        : policy === "cost"
          ? { required: 0.25, preferred: 0.15, benchmark: 0.20, cost: 0.40 }
          : { required: 0.25, preferred: 0.20, benchmark: 0.40, cost: 0.15 };
      const score = requiredScore * weights.required +
        preferredScore * weights.preferred +
        benchmarkScore * weights.benchmark +
        costScore * weights.cost;
      return { model, score: Number(score.toFixed(4)), benchmarkScore, costScore };
    })
    .sort((a, b) => b.score - a.score);

  if (!candidates.length) {
    return { model: null, mode: "automatic", reason: "没有满足该岗位最低能力要求的已启用模型", candidates: [] };
  }

  return {
    model: candidates[0].model,
    mode: "automatic",
    reason: "根据岗位能力、实测评分、上下文容量及成本策略自动推荐",
    candidates,
  };
}

export function recommendAllRoles(options = {}) {
  return Object.keys(AI_ROLES).reduce((result, role) => {
    result[role] = selectModelForRole({ ...options, role });
    return result;
  }, {});
}
