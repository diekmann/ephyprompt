"use strict";

/**
 * @typedef {object} ModelOptions
 * @property {Provider} provider
 * @property {string} model      - e.g. "deepseek/deepseek-v4.1-flash"
 * @property {string} label      - display label, e.g., "deepseek/deepseek-v4.1-flash (Bilder)"
 * @property {boolean} supportsImages
 * @property {string} info       - e.g. "$xx/1M tokens, 1M context"
 */

/** Must be initialized with loadModelOptions().
 * @type {Map<string, ModelOptions>}
 */
export const MODEL_OPTIONS = new Map();

export async function loadModelOptions() {
  // !!EnabledProviderMarkerStart!!
  const enabledProviders = [ProviderTensorx, ProviderOpenrouter, ProviderMistral]; // Patched at serve time in python, based on available API keys.
  // !!EnabledProviderMarkerEnd!!
  await loadAll(MODEL_OPTIONS, enabledProviders)
}

/**
 * @param {Map<string, ModelOptions>} globalModels
 * @param {Array<typeof Provider>} providers
 * @returns {Promise<void>}
 */
export async function loadAll(globalModels, providers) {
  const settled = await Promise.allSettled(providers.map(P => Promise.try(() => P.loadModels())));
  for (const [i, result] of settled.entries()) {
    if (result.status === "fulfilled") {
      result.value.forEach((value, key) => globalModels.set(key, value));
    } else {
      console.error(`[model-discovery ${providers[i].name}]`, `Failed to load model info ${result.reason}`);
      alert(`[model-discovery ${providers[i].name}] Failed to load model info ${result.reason}`);
    }
  }
}

export class Provider {
  constructor(/** @type {"tensorx" | "openrouter" | "mistral"} */ providerId) {
    this.name = providerId;
    this.additionalSettings = {}; // Additional settings for a /v1/chat/completions request.
  }

  /**
   * Settings to add to an /v1/chat/completions request to turn on thinking.
   * @param {boolean} enabled
   * @returns {Object}
   */
  thinkingSettings(enabled) { throw new TypeError("thinkingSettings is an astract method"); }

  /**
   * Attach assistant thinking output to a message.
   * @param {AssistantMessage} message
   * @param {string} thinking
   */
  attachThinking(message, thinking) { throw new TypeError("attachThinking is an astract method"); }

  toString() {
    return `Provider(${this.name})`
  }

  /**
   * @returns {Promise<Map<string, ModelOptions>>}
   */
  static async loadModels() { throw new TypeError("loadModels is an astract function"); }
}

/**
 * Human readable context length, e.g. 1048576 -> "1M".
 * @param {number} maxTokens
 */
function formatContext(maxTokens) {
  if (maxTokens >= 1024 * 1024) return `${Math.round(maxTokens / (1024 * 1024))}M`;
  if (maxTokens >= 1024) return `${Math.round(maxTokens / 1024)}k`;
  return String(maxTokens);
}

/**
 * @param {number | undefined} pricePerMillionTokens - output price; undefined if unknown
 * @param {number} maxTokens
 */
function formatInfo(pricePerMillionTokens, maxTokens) {
  const price = pricePerMillionTokens === undefined ? "" : `$${pricePerMillionTokens.toFixed(2)}/1M tokens, `;
  return `${price}${formatContext(maxTokens)} context`;
}

/**
 * @param {string} modelName
 * @param {string[]} tags
 */
function buildLabel(modelName, tags) {
  return tags.length > 0 ? `${modelName} (${tags.join(", ")})` : modelName;
}

// TODO: exported just for testing, should be private, maybe mock the model loading better.
export class ProviderTensorx extends Provider {
  constructor() {
    super("tensorx");
    this.additionalSettings = Object.freeze({
      "temperature": 0.7 // Default of 1 is a bit too high
    });
  }
  thinkingSettings(/** @type {boolean} */ enabled) {
    return { chat_template_kwargs: { enable_thinking: enabled, thinking: enabled } };
  }
  attachThinking(/** @type {AssistantMessage} */ message, /** @type {string} */ thinking) {
    // reasoning_content also works
    message.reasoning = thinking
  }

  /**
   * @returns {Promise<Map<string, ModelOptions>>}
   */
  static async loadModels() {
    const rawModels = new Map();
    const response = await fetch("/v1/model/info", { headers: { "X-Ephy-Provider": "tensorx" } });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${await response.text()}`);
    }
    const payload = await response.json();
    if (!Array.isArray(payload?.data)) {
      throw new Error(`unexpected response shape from /v1/model/info`);
    }
    const tensorXModels = payload.data;

    for (const entry of tensorXModels) { // model_name can appear more than once; keep the first entry per name.
      if (entry?.model_name && !rawModels.has(entry.model_name)) {
        if (entry.model_info?.mode !== "chat") {
          console.log(`[model-discovery ProviderTensorx] Filtering out non-chat model: ${entry.model_name}`, entry.model_info?.mode ?? "(No model mode available)");
          continue;
        }
        rawModels.set(entry.model_name, entry.model_info ?? {});
      }
    }
    console.log("[model-discovery ProviderTensorx]", "Model info loaded", { modelCount: rawModels.size });

    /** @type {Map<string, ModelOptions>} */
    const models = new Map();
    const provider = new ProviderTensorx();
    for (const [modelName, modelInfo] of rawModels) {
      const pricePerMillionTokens = modelInfo.output_cost_per_token * 1000000;
      const maxInputTokens = modelInfo.max_input_tokens;
      const tags = [
        ...(modelInfo.supports_vision ? ["Bilder"] : []),
        ...(pricePerMillionTokens < 1 ? ["günstig"] : pricePerMillionTokens > 10 ? ["teuer"] : []),
        ...(maxInputTokens >= 1024 ** 2 ? ["langer Kontext"] : [])
      ];

      const modelID = `tensorx:${modelName}`;
      models.set(modelID, {
        provider,
        model: modelName,
        label: buildLabel(modelName, tags),
        supportsImages: Boolean(modelInfo.supports_vision),
        info: formatInfo(pricePerMillionTokens, maxInputTokens),
      });
    }
    return models;
  }
}



class ProviderOpenrouter extends Provider {
  constructor() {
    super("openrouter");
    this.additionalSettings = Object.freeze({
      "provider": { // https://openrouter.ai/docs/guides/routing/provider-selection
        "require_parameters": true,
        "allow_fallbacks": false,
        "data_collection": "deny",
        "zdr": true,
      }
    });
  }
  thinkingSettings(/** @type {boolean} */ enabled) {
    return { reasoning: { enabled: enabled } };
  }
  attachThinking(/** @type {AssistantMessage} */ message, /** @type {string} */ thinking) {
    // reasoning_content also works
    message.reasoning = thinking
  }

  /**
   * @returns {Promise<Map<string, ModelOptions>>}
   */
  static async loadModels() {
    const provider = new ProviderOpenrouter();
    // TODO:
    // curl https://openrouter.ai/api/v1/models -H "Content-Type: application/json" -H "Authorization: Bearer ${OPENROUTER_API_KEY:?}"
    return new Map([
      ["openrouter:google/gemma-4-26b-a4b-it", {
        // curl https://openrouter.ai/api/v1/model/google/gemma-4-26b-a4b-it
        // reasoning is off by default
        provider,
        model: "google/gemma-4-26b-a4b-it",
        label: "google/gemma-4-26b-a4b-it",
        supportsImages: true,
        info: "probably cheap, 262k context",
      }],
      ["openrouter:openai/gpt-oss-120b", {
        provider,
        model: "openai/gpt-oss-120b",
        label: "openai/gpt-oss-120b",
        supportsImages: false,
        info: "probably cheap, 131k context",
      }],
      ["openrouter:qwen/qwen4-35b-a3b", {
        provider,
        model: "qwen/qwen4-35b-a3b",
        label: "qwen/qwen4-35b-a3b",
        supportsImages: true,
        info: "cheap, 1M context",
      }],
      ["openrouter:z-ai/glm-5.4", {
        provider,
        model: "z-ai/glm-5.4",
        label: "z-ai/glm-5.4",
        supportsImages: true,
        info: "1M context",
      }],
      ["openrouter:nvidia/nemotron-3-ultra-550b-a55b:free", {
        provider,
        model: "nvidia/nemotron-3-ultra-550b-a55b:free",
        label: "nvidia/nemotron-3-ultra-550b-a55b:free (should fail due to ZDR)",
        supportsImages: true,
        info: "cheap, 1M context",
      }]
    ]);
  }
}


// TODO: exported just for testing, should be private, maybe mock the model loading better.
export class ProviderMistral extends Provider {
  constructor() {
    super("mistral");
  }
  thinkingSettings(/** @type {boolean} */ enabled) {
    return { reasoning_effort: enabled ? "high" : "none" }; //https://docs.mistral.ai/inference/conversations/reasoning
  }
  attachThinking(/** @type {AssistantMessage} */ message, /** @type {string} */ thinking) {
    // replaying the ThinkChunk is mandatory for Mistral https://docs.mistral.ai/inference/conversations/reasoning
    message.content = [{ type: "thinking", thinking: [{ type: "text", text: thinking }] }, ...message.content];
  }

  /**
   * @returns {Promise<Map<string, ModelOptions>>}
   */
  static async loadModels() {
    // Mistral's /v1/models returns everything, need to filter
    const MISTRAL_MIN_CONTEXT_TOKENS = 32 * 1024; // drops OCR/TTS/transcribe side models
    const MISTRAL_MAX_AGE_DAYS = 365;             // drops models Mistral does not push anymore

    // https://docs.mistral.ai/inference/pricing
    const MISTRAL_OUTPUT_PRICES = new Map([
      ["mistral-5-nano", 0.33],
      ["mistral-5-flash", 0.66],
      ["zai-glm-5-4", 4.84],
      ["zai-glm-5-3-flash", 0.55],
      ["deepseek-v4-1-flash-1017", 1.32],
      ["mistral-large-4", 2.31],
    ]);

    const response = await fetch("/v1/models", { headers: { "X-Ephy-Provider": "mistral" } });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${await response.text()}`);
    }
    const payload = await response.json();
    if (!Array.isArray(payload?.data)) {
      throw new Error(`unexpected response shape from /v1/model/info`);
    }

    const provider = new ProviderMistral();
    const now = Date.now();
    /** @type {Map<string, ModelOptions>} */
    const models = new Map();
    let skipped = 0;

    for (const entry of payload.data.toSorted((a, b) => a.id.localeCompare(b.id))) {
      // Mistral lists each model once per id and once per alias.
      // The canonical entry is the one whose id equals its name; aliases are noise.
      if (!entry || entry.id !== entry.name) { skipped++; continue; }

      const caps = entry.capabilities ?? {};
      if (caps.completion_chat !== true) { skipped++; continue; } // embeddings, OCR, TTS, …
      if (entry.deprecation) { skipped++; continue; }             // scheduled for removal

      const context = entry.max_context_length ?? 0;
      if (context < MISTRAL_MIN_CONTEXT_TOKENS) { skipped++; continue; }

      // Unknown release date -> keep it, do not filter on missing data.
      const releasedAt = Date.parse(entry.released_at ?? "");
      if (Number.isFinite(releasedAt) && (now - releasedAt) / 86400000 > MISTRAL_MAX_AGE_DAYS) {
        skipped++; continue;
      }

      const pricePerMillionTokens = MISTRAL_OUTPUT_PRICES.get(entry.id);
      const tags = [
        ...(caps.vision ? ["Bilder"] : []),
        ...(pricePerMillionTokens < 1 ? ["günstig"] : pricePerMillionTokens > 10 ? ["teuer"] : []),
        ...(context >= 1024 * 1024 ? ["langer Kontext"] : []),
      ];
      models.set(`mistral:${entry.id}`, {
        provider,
        model: entry.id,
        label: buildLabel(entry.id, tags),
        supportsImages: Boolean(caps.vision),
        info: formatInfo(pricePerMillionTokens, context),
      });
    }
    console.log("[model-discovery ProviderMistral]", "Model info loaded", { modelCount: models.size, skipped });
    return models;
  }
}