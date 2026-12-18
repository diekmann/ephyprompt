"use strict";

export async function llmChat({ provider, model, abortSignal, messages, thinkingEnabled, addResponse }, modelSettings) {
  let addThinking;
  let additionalSettings;
  // TODO: This spagehtti code needs to be upstreamed.
  switch (provider.name) {
    case "tensorx":
      addThinking = { chat_template_kwargs: { enable_thinking: thinkingEnabled, thinking: thinkingEnabled } } // TODO: This is TensorX-style
      additionalSettings = {
        "temperature": 0.7 // Default of 1 is a bit too high
      };
      break;
    case "openrouter":
      addThinking = { reasoning: { enabled: thinkingEnabled } } // TODO: This is OpenRouter-style
      additionalSettings = {
        "provider": { // https://openrouter.ai/docs/guides/routing/provider-selection
          "require_parameters": true,
          "allow_fallbacks": false,
          "data_collection": "deny",
          "zdr": true,
        }
      };
      break;
    case "mistral":
      addThinking = { reasoning_effort: thinkingEnabled ? "high" : "none" } //https://docs.mistral.ai/inference/conversations/reasoning
      break; // TODO: Mistral-style thinking is not yet implemented
    default:
      throw new Error(`Unsupported provider: ${provider}`);
  }
  const response = await fetchWithRetry("/v1/chat/completions", {
    method: "POST",
    signal: abortSignal,
    headers: {
      "Content-Type": "application/json",
      "Accept": "text/event-stream",
      "X-Ephy-Provider": provider.name,
    },
    body: JSON.stringify({
      model: model,
      messages: messages,
      stream: true,
      ...addThinking,
      ...additionalSettings,
      ...modelSettings
    })
  });
  console.log(`[llmapi ${provider}]`, "Received response", { status: response.status, ok: response.ok, contentType: response.headers.get("content-type") });
  if (!response.ok) {
    throw new Error(`Fetch Request failed: HTTP ${response.status}: ${await response.text()}`);
  }
  if (!response.headers.get("content-type").toLowerCase().startsWith("text/event-stream")) {
    throw new Error(`Expected SSE, got ${response.headers.get("content-type") || "missing Content-Type"}`);
  }
  if (!response.body) {
    throw new Error("response body is not readable");
  }

  let finishReason = undefined;
  let lastChunk = null; // the most recent parsed SSE chunk; normally, the final one has API metadata, like usage information.
  function processReceived(data) { // TODO: except for `lastChunk`, this function should be stand-alone and unit-tested for all the corner cases!
    lastChunk = data;
    const delta = data.choices?.[0]?.delta;
    if (data.choices?.[0]?.finish_reason) {
      finishReason = data.choices?.[0]?.finish_reason;
      console.log(`[llmapi ${provider}]`, "Stream finish reason", finishReason);
    }
    let thinkingDelta = delta?.reasoning_content ?? delta?.reasoning; // first is TensorX-style, second is OpenRouter-style
    let contentDelta = "";
    if (typeof delta?.content === "string") { // TensorX, OpenRouter, Mistral
      contentDelta = delta.content;
    } else if (Array.isArray(delta?.content)) { // Mistral
      thinkingDelta = "";
      for (const item of delta.content) {
        switch (item.type) {
          case "thinking":
            for (const thinkingItem of item.thinking) {
              if (thinkingItem.type !== "text") {
                console.warn(`[llmapi ${provider}]`, "Ignoring unknown thinkingItem type", thinkingItem.type, thinkingItem, delta.content);
                continue;
              }
              thinkingDelta += thinkingItem.text;
            }
            break;
          case "text": // yes, mistral-large-4 final thinking message also contains content.
            contentDelta += item.text;
            break;
          default:
            console.error(`[llmapi ${provider}]`, "Ignoring unknown content type", item.type, item);
        }
      }
    }
    addResponse({ content: contentDelta ?? "", thinking: thinkingDelta ?? "" });
  }

  let sseBuffer = "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    sseBuffer = processSSEBuffer(sseBuffer + decoder.decode(value, { stream: true }), processReceived);
  }
  const leftover = processSSEBuffer(sseBuffer + decoder.decode(), processReceived);

  console.log(`[llmapi ${provider}]`, "Final stream chunk", lastChunk);
  console.log(`[llmapi ${provider}]`, "Chat response completed");

  if (leftover) {
    console.warn(`[llmapi ${provider}]`, "unexpected leftover after processSSEBuffer: ", leftover);
    throw new Error(`Stream was not fully processed, found: ${leftover}`);
  }
  if (finishReason !== "stop") {
    throw new Error(`Stream did not finish normally: ${finishReason}`);
  }
}


function processSSEBuffer(buffer, processData) {
  const chunks = buffer.split("\n\n");
  const remainder = chunks.pop() || "";

  for (const chunk of chunks) {
    let dataLine = "";
    for (const line of chunk.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (trimmed.startsWith("data:")) dataLine = trimmed.slice(5).trim();
    }
    if (!dataLine) continue;
    if (dataLine === "[DONE]") {
      console.log("[llmapi]", "Stream finished");
      continue;
    }
    try {
      processData(JSON.parse(dataLine));
    } catch (error) {
      console.log("[llmapi]", "Failed to parse SSE payload", { dataLine, error: error.message });
      alert(error);
    }
  }
  return remainder;
}


export async function fetchWithRetry(url, options) {
  const RATE_LIMIT_RETRIES = 5;
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(url, options);
    if (response.status !== 429) {
      return response;
    }
    const errorBody = await response.text();
    if (attempt > RATE_LIMIT_RETRIES) {
      throw new Error(`Fetch Request failed: HTTP 429: ${errorBody}`);
    }
    const delay = 10000 * attempt + Math.random() * 10000; // linear backoff plus jitter
    console.warn(`[llmapi fetchWithRetry]`, `Rate limit 429 on attempt ${attempt}/${RATE_LIMIT_RETRIES + 1}, sleeping ${delay / 1000}s (Retry-After: ${response.headers.get("Retry-After")})`, errorBody);
    await new Promise(resolve => setTimeout(resolve, delay));
  }
}