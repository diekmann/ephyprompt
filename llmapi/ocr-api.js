"use strict";

import { llmChat } from "./llm-api.js";
import { MODEL_OPTIONS } from "./provider.js";

export async function doOCR(orcprovider, imageDataUrl) {
  switch (orcprovider) {
    case "mistral:mistral-ocr-3":
      return await mistralOCR("mistral-ocr-3", imageDataUrl);
    case "mistral:mistral-ocr-4-1":
      return await mistralOCR("mistral-ocr-4-1", imageDataUrl);
    case "mistral:mistral-5-nano": {
      const modelConfig = MODEL_OPTIONS.get("mistral:mistral-5-nano");
      if (!modelConfig) {
        throw new Error(`model ${orcprovider} not found.`);
      }
      const additionalOcrSettings = { temperature: 1.0, reasoning_effort: "low" }; // Hack: this model requires thinking and this temperature.
      return await vlmOCR(modelConfig.provider, modelConfig.model, imageDataUrl, additionalOcrSettings);
    }
    case "mistral:mistral-5-flash": {
      const modelConfig = MODEL_OPTIONS.get("mistral:mistral-5-flash");
      if (!modelConfig) {
        throw new Error(`model ${orcprovider} not found.`);
      }
      const additionalOcrSettings = { temperature: 1.0, reasoning_effort: "low" }; // Hack: this model requires thinking and this temperature.
      return await vlmOCR(modelConfig.provider, modelConfig.model, imageDataUrl, additionalOcrSettings);
    }
    case "tensorx:qwen/qwen4-35b-a3b": {
      // TODO: specific settings for QWEN? They have suggestions for non-thinking mode.
      const modelConfig = MODEL_OPTIONS.get("tensorx:qwen/qwen4-35b-a3b");
      if (!modelConfig) {
        throw new Error(`model ${orcprovider} not found.`);
      }
      return await vlmOCR(modelConfig.provider, modelConfig.model, imageDataUrl);
    }
    default:
      throw new Error(`Unsupported OCR provider: ${orcprovider}`);
  }
}

async function mistralOCR(model, imageDataUrl) {
  // https://docs.mistral.ai/api/endpoint/ocr
  const response = await fetch("/v1/ocr", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Ephy-Provider": "mistral",
    },
    body: JSON.stringify({
      "document": {
        "type": "image_url",
        "image_url": imageDataUrl
      },
      "model": model,
      // "confidence_scores_granularity": "page",
      "document_annotation_format": {
        "type": "json_schema",
        "json_schema": {
          "name": "document_annotation",
          "strict": true,
          "schema": {
            "type": "object",
            "title": "DocumentAnnotation",
            "properties": {
              "document_additional_visual_elements": {
                "type": "string",
                "description": "Additional visual elements of the document, capturing all text, handwriting, tables, and brief description of other visual artifacts NOT already captured in the existing OCR text. In the original language, no transation."
              }
            },
            "required": [
              "document_additional_visual_elements"
            ],
            "additionalProperties": false
          }
        }
      }
    })
  });
  console.log(`[mistralOCR]`, "Received response", { status: response.status, ok: response.ok, contentType: response.headers.get("content-type") });
  if (!response.ok) {
    throw new Error(`Fetch Request failed: HTTP ${response.status}: ${await response.text()}`);
  }
  if (!response.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    throw new Error(`Expected JSON, got ${response.headers.get("content-type") || "missing Content-Type"}`);
  }
  if (!response.body) {
    throw new Error("response body is not readable");
  }
  const json = await response.json();
  console.log(`[mistralOCR]`, "Received JSON", json);
  if (json.pages?.length !== 1) {
    throw new Error(`Expected 1 page, got ${json.pages.length}`);
  }
  const ocr = json.pages[0].markdown;
  const ocrAnnotations = json.document_annotation;
  return ocr + "\n\n" + ocrAnnotations;
}

async function vlmOCR(provider, model, imageDataUrl, additionalOcrSettings) {
  const prompt = [
    {
      "role": "system",
      "content": [
        {
          "type": "text",
          // TODO: go back to the simple prompt based on OvisOCR3 Technical Report prompts.
          "text": `You are an OCR engine. Your task is to transcribe the image faithfully.

Rules:
1. Extract all readable text in natural human reading order.
2. Preserve original wording, spelling, capitalization, and numbers.
3. Output a single Markdown document.
4. For text, do not translate, summarize, interpret, or paraphrase. But do describe visual elements which cannot be transcribed verbatim. Add annotations, e.g., when something was handwritten or underlined.
5. For tables of contents, preserve each entry and its corresponding page number.
6. Replace visual dot leaders with a single space. Never reproduce repeated dots, periods, dashes, or other decorative filler characters.
7. Never generate repeated characters or text to fill whitespace.
8. If text is unreadable, mark it as [illegible].
9. Describe meaningful visual elements that cannot be transcribed.

IMPORTANT: Every line of the output must represent actual content visible in the image. Never invent content or extend decorative patterns.

Output only the transcription. No introduction or explanations.`
        }
      ]
    },
    {
      "role": "user",
      "content": [
        {
          "type": "image_url",
          "image_url": {
            "url": imageDataUrl
          }
        }
      ],
    }
  ];
  const ocrSettings = {
    temperature: 0.1, // make OCR more deterministic.
    max_tokens: 8192, // safe-guard when LLM is trapped in a loop.
    ...additionalOcrSettings
  };
  let assistantText = "";
  const addResponse = ({ content, thinking }) => {
    assistantText += content;
    if (thinking) {
      console.warn(`[vlmOCR]`, "Received thinking (the model shouldn't think during OCR)", thinking);
    }
  }
  try {
    await llmChat({ provider, model, abortSignal: null, messages: prompt, thinkingEnabled: false, addResponse }, ocrSettings);
  } catch (error) {
    console.error(`[vlmOCR] Failed after ${assistantText.length} chars:`, error, `[vlmOCR] Partial output:\n${assistantText}`);
    throw error;
  }
  return assistantText;
}