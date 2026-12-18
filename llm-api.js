// @ts-check
"use strict";

/** @import { Provider } from "./provider-model-discovery.js" */

/**
 * Streams a chat completion from /v1/chat/completions (SSE) and feeds incremental output to `addResponse`.
 *
 * @param {object} params
 * @param {Provider} params.provider
 * @param {string} params.model - e.g. "deepseek/deepseek-v4.1-flash"
 * @param {AbortSignal} params.abortSignal
 * @param {Object[]} params.messages - /v1/chat/completions messages.
 * @param {boolean} params.thinkingEnabled - enable reasoning for the LLM.
 * @param {function({content: string, thinking: string}): void} params.addResponse - Callback invoked with each streamed delta.
 * @param {Record<string, unknown>} modelSettings - Extra fields merged into the request body.
 * @returns {Promise<void>}
 * @throws {Error} on HTTP errors, non-SSE responses, malformed streams, or a `finish_reason` other than "stop".
 */
export async function llmChat({ provider, model, abortSignal, messages, thinkingEnabled, addResponse }, modelSettings) {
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
      ...provider.thinkingSettings(thinkingEnabled),
      ...provider.additionalSettings,
      ...modelSettings
    })
  });
  console.log(`[llmapi ${provider}]`, "Received response", { status: response.status, ok: response.ok, contentType: response.headers.get("content-type") });
  if (!response.ok) {
    throw new Error(`Fetch Request failed: HTTP ${response.status}: ${await response.text()}`);
  }
  if (!response.headers.get("content-type")?.toLowerCase().startsWith("text/event-stream")) {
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

/**
 * @param {string} buffer
 * @param {(data: any) => void} processData
 * @returns {string} The trailing incomplete event, to prepend to the next chunk.
 */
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

/**
 * @param {string} url
 * @param {RequestInit} options
 * @returns {Promise<Response>}
 * @throws {Error} if the request still returns 429 after RATE_LIMIT_RETRIES retries.
 */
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