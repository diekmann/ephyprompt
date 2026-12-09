"use strict";

export async function llmChat({ provider, model, abortSignal, messages, thinkingEnabled, addResponse }) {
  const response = await fetch("/v1/chat/completions", {
    method: "POST",
    signal: abortSignal,
    headers: {
      "Content-Type": "application/json",
      "Accept": "text/event-stream",
      "X-Ephy-Provider": provider,
    },
    body: JSON.stringify({
      model: model,
      messages: messages,
      stream: true,
      chat_template_kwargs: { enable_thinking: thinkingEnabled, thinking: thinkingEnabled }, // TODO: This is TensorX-style
      reasoning: { enabled: thinkingEnabled } // TODO: This is OpenRouter-style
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
  function processReceived(data) {
    lastChunk = data;
    const delta = data.choices?.[0]?.delta;
    const thinkingDelta = delta?.reasoning_content ?? delta?.reasoning;
    if (data.choices?.[0]?.finish_reason) {
      finishReason = data.choices?.[0]?.finish_reason;
      console.log(`[llmapi ${provider}]`, "Stream finish reason", finishReason);
    }
    addResponse({ content: delta?.content ?? "", thinking: thinkingDelta ?? "" });
  }

  let sseBuffer = "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    sseBuffer = processSSEBuffer(sseBuffer + decoder.decode(value, { stream: true }), processReceived);
  }
  processSSEBuffer(sseBuffer + decoder.decode(), processReceived);

  console.log(`[llmapi ${provider}]`, "Final stream chunk", lastChunk);
  console.log(`[llmapi ${provider}]`, "Chat response completed");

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