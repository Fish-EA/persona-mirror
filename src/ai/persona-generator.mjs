import engine from "../../public/engine.js";

export const DEFAULT_PERSONA_AI = Object.freeze({
  format: "openai",
  baseUrl: "https://api.deepseek.com/v1",
  model: "deepseek-chat",
});

export class PersonaGenerationError extends Error {
  constructor(code, status = 503, details = {}) {
    super(code);
    this.name = "PersonaGenerationError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

function clean(value) {
  return typeof value === "string" ? value.trim() : "";
}

export function resolvePersonaAIConfig(env = {}) {
  const format = clean(env.SOULPRINT_FORMAT) || DEFAULT_PERSONA_AI.format;
  const baseUrl = clean(env.SOULPRINT_BASE_URL) || DEFAULT_PERSONA_AI.baseUrl;
  const model = clean(env.SOULPRINT_MODEL) || DEFAULT_PERSONA_AI.model;
  const apiKey = clean(env.SOULPRINT_API_KEY);
  if (!engine.FORMATS.includes(format)) {
    throw new PersonaGenerationError("ai_provider_configuration_invalid", 503);
  }
  let parsed;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new PersonaGenerationError("ai_provider_configuration_invalid", 503);
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password ||
      parsed.search || parsed.hash || !model) {
    throw new PersonaGenerationError("ai_provider_configuration_invalid", 503);
  }
  if (!apiKey) return null;
  return { format, baseUrl, model, apiKey };
}

export function validateSurveyForGeneration(mode, answers) {
  return engine.validateForGeneration(mode, answers);
}

export function personaAIStatus(env = {}) {
  try {
    const config = resolvePersonaAIConfig(env);
    return {
      configured: !!config,
      provider: config?.format || (clean(env.SOULPRINT_FORMAT) || DEFAULT_PERSONA_AI.format),
      model: config?.model || (clean(env.SOULPRINT_MODEL) || DEFAULT_PERSONA_AI.model),
    };
  } catch {
    return { configured: false, provider: "unknown", model: "" };
  }
}

export function redactSensitiveText(value) {
  return String(value == null ? "" : value)
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[邮箱已隐去]")
    .replace(/\b1[3-9]\d{9}\b/g, "[手机号已隐去]")
    .replace(/\b\d{3}-\d{2}-\d{4}\b/g, "[身份号码已隐去]")
    .replace(/\b\d{17}[\dXx]\b/g, "[身份号码已隐去]")
    .replace(/\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[A-Z0-9]{16})\b/gi, "[凭据已隐去]");
}

function redactAnswerValue(value) {
  if (typeof value === "string") return redactSensitiveText(value);
  if (Array.isArray(value)) return value.map(redactAnswerValue);
  if (value && typeof value === "object") {
    const safe = {};
    for (const [key, item] of Object.entries(value)) safe[key] = redactAnswerValue(item);
    return safe;
  }
  return value;
}

function redactPersonaResult(result) {
  return {
    ...result,
    name: redactSensitiveText(result.name),
    tagline: redactSensitiveText(result.tagline),
    keywords: (result.keywords || []).map(redactSensitiveText),
    system_prompt: redactSensitiveText(result.system_prompt),
    compact_prompt: redactSensitiveText(result.compact_prompt),
    voice_samples: (result.voice_samples || []).map(redactSensitiveText),
  };
}

export function buildUnifiedGenerationMessages({
  mode,
  answers,
  evidence,
  targetSpeaker,
  portraitStyle = "faithful",
}) {
  const safeEvidence = (Array.isArray(evidence) ? evidence : []).slice(0, 80).map((item) => ({
    speaker: redactSensitiveText(item.speaker).replace(/[\r\n\t]+/g, " ").slice(0, 120),
    occurredAt: item.occurredAt || null,
    excerpt: redactSensitiveText(item.excerpt).slice(0, 2400),
  }));
  const safeAnswers = redactAnswerValue(answers || {});
  const safeTargetSpeaker = redactSensitiveText(targetSpeaker).replace(/[\r\n\t]+/g, " ").slice(0, 120);
  return engine.buildGenerationMessages(mode, safeAnswers, {
    portrait: portraitStyle,
    targetSpeaker: safeTargetSpeaker,
    evidence: safeEvidence,
  });
}

async function readProviderResponse(response) {
  const raw = await response.text();
  if (new TextEncoder().encode(raw).byteLength > 512 * 1024) {
    throw new PersonaGenerationError("ai_response_too_large", 502);
  }
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

async function callProvider(config, messages, {
  fetchImpl, timeoutMs, compat = false, maxOutputTokens = 8192,
}) {
  const request = engine.buildProviderRequest(config.format, config, messages, {
    temperature: 0.7,
    maxOutputTokens,
    compat,
  });
  let response;
  try {
    response = await fetchImpl(request.url, {
      method: "POST",
      headers: request.headers,
      body: JSON.stringify(request.body),
      signal: AbortSignal.timeout(timeoutMs),
      redirect: "error",
    });
  } catch (error) {
    if (error?.name === "TimeoutError" || error?.name === "AbortError") {
      throw new PersonaGenerationError("ai_provider_timeout", 504);
    }
    throw new PersonaGenerationError("ai_provider_unreachable", 503);
  }

  const payload = await readProviderResponse(response);
  if (!response.ok) {
    const message = engine.extractProviderError(config.format, payload, response.status);
    if (!compat && engine.isUnsupportedParamError(message)) {
      return callProvider(config, messages, { fetchImpl, timeoutMs, compat: true, maxOutputTokens });
    }
    throw new PersonaGenerationError("ai_provider_request_failed", 502, {
      upstreamStatus: response.status,
    });
  }

  const output = engine.extractProviderText(config.format, payload);
  if (!output || !output.trim()) {
    throw new PersonaGenerationError("ai_provider_empty_response", 502);
  }
  return output;
}

export async function generatePersonaResult({
  env,
  mode,
  answers,
  evidence,
  targetSpeaker,
  portraitStyle = "faithful",
  fetchImpl = fetch,
}) {
  const config = resolvePersonaAIConfig(env);
  if (!config) throw new PersonaGenerationError("ai_not_configured", 503);
  const messages = buildUnifiedGenerationMessages({
    mode, answers, evidence, targetSpeaker, portraitStyle,
  });
  const timeoutValue = Number(env.SOULPRINT_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(timeoutValue) && timeoutValue >= 10000
    ? Math.min(180000, Math.floor(timeoutValue))
    : 90000;
  const raw = await callProvider(config, messages, { fetchImpl, timeoutMs });
  const parsed = engine.parseModelOutput(raw, redactAnswerValue(answers || {}));
  if (!parsed?.result?.system_prompt || parsed.result.system_prompt.trim().length < 80) {
    throw new PersonaGenerationError("ai_output_incomplete", 502);
  }
  return {
    result: redactPersonaResult(parsed.result),
    warning: parsed.warning || "",
    provider: config.format,
    model: config.model,
  };
}


export async function testPersonaAIConnection({ env, fetchImpl = fetch } = {}) {
  const config = resolvePersonaAIConfig(env || {});
  if (!config) throw new PersonaGenerationError("ai_not_configured", 503);
  const timeoutValue = Number(env?.SOULPRINT_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(timeoutValue) && timeoutValue >= 10000
    ? Math.min(60000, Math.floor(timeoutValue))
    : 30000;
  await callProvider(config, engine.buildTestMessages(), {
    fetchImpl, timeoutMs, maxOutputTokens: 16,
  });
  return {
    provider: config.format,
    model: config.model,
    responseReceived: true,
  };
}
