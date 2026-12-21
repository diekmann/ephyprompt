import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';

import { llmChat } from "./llm-api.js";
import { ProviderTensorx } from "./provider.js";

describe('llmChat TensorX', () => {
  const provider = new ProviderTensorx();

  it('TensorX Thinking Streaming Request', async (t) => {
    const fetchMock = mock.method(globalThis, 'fetch', async (url) => {
      assert.equal(url, '/v1/chat/completions');
      // curl -N -s -i https://api.tensorx.ai/v1/chat/completions -H "Content-Type: application/json" -H "Authorization: Bearer ${TENSORX_API_KEY:?}" -d '{"model": "qwen/qwen3.8-2.4t-a95b", "messages": [{"role": "user", "content": "Test, just say hello!"}], "stream": true }'
      return new Response(
        String.raw`data: {"choices":[{"delta":{"role":"assistant"},"finish_reason":null,"index":0}],"created":1797851028,"id":"chatcmpl-someid","model":"qwen/qwen3.8-2.4t-a95b","object":"chat.completion.chunk"}

data: {"choices":[{"delta":{"reasoning_content":"The user "},"finish_reason":null,"index":0}],"created":1797851028,"id":"chatcmpl-someid","model":"qwen/qwen3.8-2.4t-a95b","object":"chat.completion.chunk"}

data: {"choices":[{"delta":{"reasoning_content":"has "},"finish_reason":null,"index":0}],"created":1797851028,"id":"chatcmpl-someid","model":"qwen/qwen3.8-2.4t-a95b","object":"chat.completion.chunk"}

data: {"choices":[{"delta":{"reasoning_content":"requested a "},"finish_reason":null,"index":0}],"created":1797851028,"id":"chatcmpl-someid","model":"qwen/qwen3.8-2.4t-a95b","object":"chat.completion.chunk"}

data: {"choices":[{"delta":{"reasoning_content":"test ..."},"finish_reason":null,"index":0}],"created":1797851028,"id":"chatcmpl-someid","model":"qwen/qwen3.8-2.4t-a95b","object":"chat.completion.chunk"}

data: {"choices":[{"delta":{"content":"Hello!"},"finish_reason":null,"index":0}],"created":1797851028,"id":"chatcmpl-someid","model":"qwen/qwen3.8-2.4t-a95b","object":"chat.completion.chunk"}

data: {"choices":[{"delta":{"content":" 😊"},"finish_reason":"stop","index":0}],"created":1797851028,"id":"chatcmpl-someid","model":"qwen/qwen3.8-2.4t-a95b","object":"chat.completion.chunk"}

data: {"choices":[],"created":1797851028,"id":"chatcmpl-someid","model":"qwen/qwen3.8-2.4t-a95b","object":"chat.completion.chunk","usage":{"completion_tokens":81,"completion_tokens_details":{"reasoning_tokens":70,"text_tokens":11},"prompt_tokens":18,"prompt_tokens_details":{"cached_tokens":0},"total_tokens":99}}

data: [DONE]

`,
        { status: 200, headers: { 'content-type': 'text/event-stream' } }
      );
    });

    const messages = [];
    let assistantText = "";
    let assistantThinking = "";
    const addResponse = ({ content, thinking }) => {
      assistantText += content;
      assistantThinking += thinking;
    }

    await llmChat({ provider, model: "qwen/qwen3.8-2.4t-a95b", abortSignal: null, messages, thinkingEnabled: true, addResponse }, {});

    assert.deepEqual(messages, []); // Doesn't add to messages (yet)
    assert.equal(fetchMock.mock.callCount(), 1);

    assert.equal(assistantThinking, "The user has requested a test ...");
    assert.equal(assistantText, "Hello! 😊");

    t.after(() => fetchMock.mock.restore());
  });


  it('throws on HTTP errors', async (t) => {
    const fetchMock = mock.method(globalThis, 'fetch', async () => {
      return new Response(
        String.raw`{"error":{"code":"401","message":"Invalid API key or unauthorised access.","type":"authentication_error"}}`,
        { status: 401, headers: { 'content-type': 'application/json; charset=utf-8' } });
    });

    const messages = [];
    let assistantText = "";
    let assistantThinking = "";
    const addResponse = ({ content, thinking }) => {
      assistantText += content;
      assistantThinking += thinking;
    }

    await assert.rejects(
      llmChat({ provider, model: "qwen/qwen3.8-2.4t-a95b", abortSignal: null, messages, thinkingEnabled: true, addResponse }, {}),
      { message: 'Fetch Request failed: HTTP 401: {"error":{"code":"401","message":"Invalid API key or unauthorised access.","type":"authentication_error"}}' }
    );

    t.after(() => fetchMock.mock.restore());
  });

});