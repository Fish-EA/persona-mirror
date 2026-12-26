/**
 * Explainable AI-role router for Persona Mirror.
 * Model capabilities and benchmark scores are administrator-supplied facts.
 * No provider credentials belong in this catalog.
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

function costScore(model) {
  const input = Math.max(0, Number(model.inputCostPerMillion) || 0);
  const output = Math.max(0, Number(model.outputCostPerMillion) || 0);
  // Unknown prices are neutral, not assumed to be free.
  if (model.inputCostPerMillion == null || model.outputCostPerMillion == null) return 0.5;
  return 1 / (1 + (input + output) / 20);
}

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
    const missing = spec.requires.filter((key) => capabilityValue(selected, key) < 0.5);
    if (missing.length || Number(selected.contextWindow || 0) < requiredContextTokens) {
      return {
        model: null,
        mode: "manual",
        reason: "手动指定模型不满足岗位能力或上下文长度要求",
        missingCapabilities: missing,
        candidates: [],
      };
    }
    return { model: selected, mode: "manual", reason: "使用管理员手动指定的模型", candidates: [] };
  }

  const weights = policy === "quality"
    ? { required: 0.25, preferred: 0.15, benchmark: 0.55, cost: 0.05 }
    : policy === "cost"
      ? { required: 0.20, preferred: 0.10, benchmark: 0.25, cost: 0.45 }
      : { required: 0.25, preferred: 0.20, benchmark: 0.40, cost: 0.15 };

  const candidates = models
    .filter((model) => model.enabled !== false)
    .filter((model) => spec.requires.every((key) => capabilityValue(model, key) >= 0.5))
    .filter((model) => Number(model.contextWindow || 0) >= requiredContextTokens)
    .map((model) => {
      const required = spec.requires.reduce((sum, key) => sum + capabilityValue(model, key), 0) /
        Math.max(1, spec.requires.length);
      const preferred = spec.prefers.reduce((sum, key) => sum + capabilityValue(model, key), 0) /
        Math.max(1, spec.prefers.length);
      const measured = model.benchmark?.roleScores?.[role];
      const benchmark = measured == null ? 0.65 : clamp(measured);
      const cost = costScore(model);
      const score = required * weights.required + preferred * weights.preferred +
        benchmark * weights.benchmark + cost * weights.cost;
      return {
        model,
        score: Number(score.toFixed(4)),
        benchmarkScore: benchmark,
        benchmarkMeasured: measured != null,
        costScore: Number(cost.toFixed(4)),
      };
    })
    .sort((a, b) => b.score - a.score);

  if (!candidates.length) {
    return {
      model: null,
      mode: "automatic",
      reason: "没有满足该岗位最低能力要求的已启用模型",
      candidates: [],
    };
  }

  return {
    model: candidates[0].model,
    mode: "automatic",
    reason: "综合岗位能力、实测评分、上下文容量和成本策略推荐",
    candidates,
  };
}

export function recommendAllRoles(options = {}) {
  return Object.keys(AI_ROLES).reduce((result, role) => {
    result[role] = selectModelForRole({ ...options, role });
    return result;
  }, {});
}
