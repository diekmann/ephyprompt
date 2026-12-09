"use strict";

export const MODEL_OPTIONS = [
  // { id: "tensorx:deepseek/deepseek-v4.1-flash", provider: "tensorx", model: "deepseek/deepseek-v4.1-flash", label: "tensorx:deepseek/deepseek-v4.1-flash (Bilder)", supportsImages: true, info: "$xx/1M tokens, 1M context" },
];

export async function loadModelOptions() {
  await loadTensorXModels();
}

async function loadTensorXModels() {
  const rawModels = new Map();
  try {
    const response = await fetch("/v1/model/info", { headers: { "X-Ephy-Provider": "tensorx" } });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${await response.text()}`);
    }
    const payload = await response.json();
    if (!Array.isArray(payload?.data)) {
      throw new Error(`unexpected response shape from ${path}`);
    }
    const tensorXModels = payload.data;

    for (const entry of tensorXModels) { // model_name can appear more than once; keep the first entry per name.
      if (entry?.model_name && !rawModels.has(entry.model_name)) {
        if (entry.model_info?.mode !== "chat") {
          console.log(`[model-discovery loadTensorXModels] Filtering out non-chat model: ${entry.model_name}`, entry.model_info?.mode ?? "(No model mode available)");
          continue;
        }
        rawModels.set(entry.model_name, entry.model_info ?? {});
      }
    }
    console.log("[model-discovery loadTensorXModels]", "Model info loaded", { modelCount: rawModels.size });

    const models = [];
    for (const [modelName, modelInfo] of rawModels) {
      const pricePerMillionTokens = modelInfo.output_cost_per_token * 1000000;
      const maxInputTokens = modelInfo.max_input_tokens;
      const tags = [
        ...(modelInfo.supports_vision ? ["Bilder"] : []),
        ...(pricePerMillionTokens < 1 ? ["günstig"] : pricePerMillionTokens > 10 ? ["teuer"] : []),
        ...(maxInputTokens >= 1024 ** 2 ? ["langer Kontext"] : [])
      ];

      let context;
      if (maxInputTokens >= 1024 * 1024) {
        context = `${Math.round(maxInputTokens / (1024 * 1024))}M`;
      } else if (maxInputTokens >= 1024) {
        context = `${Math.round(maxInputTokens / 1024)}k`;
      } else {
        context = String(maxInputTokens);
      }
      const modelID = `tensorx:${modelName}`;
      models.push({
        id: modelID,
        provider: "tensorx",
        model: modelName,
        label: tags.length > 0 ? `${modelID} (${tags.join(", ")})` : modelID,
        supportsImages: Boolean(modelInfo.supports_vision),
        info: `$${pricePerMillionTokens.toFixed(2)}/1M tokens, ${context} context`,
      });
    }

    models.sort((a, b) => a.id.localeCompare(b.id)); // TODO: once this is a map, sort in the app.js
    MODEL_OPTIONS.push(...models);
  } catch (error) {
    console.error("[model-discovery loadTensorXModels]", `Failed to load model info ${error.message}`, { error: error });
    alert(`[model-discovery loadTensorXModels] Failed to load model info: ${error.message}`);
  }
}