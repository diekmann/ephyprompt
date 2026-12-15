"use strict";

export async function doOCR(orcprovider, imageDataUrl) {
  switch (orcprovider) {
    case "mistral:mistral-ocr-3":
      return await mistralOCR("mistral-ocr-3", imageDataUrl);
    case "mistral:mistral-ocr-4-1":
      return await mistralOCR("mistral-ocr-4-1", imageDataUrl);
    case "tensorx:qwen/qwen4-35b-a3b":
      return await vlmOCR("tensorx", "qwen/qwen4-35b-a3b", imageDataUrl);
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
  if (!response.headers.get("content-type").toLowerCase().startsWith("application/json")) {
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

async function vlmOCR(provider, model, imageDataUrl) {
  const response = await fetch("/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Ephy-Provider": provider,
    },
    body: JSON.stringify({
      model: model,
      messages: [
        {
          "role": "system",
          "content": [
            {
              "type": "text",
              // Loosely based on OvisOCR3 Technical Report prompts.
              "text": "Extract all readable content from the image in natural human reading order and output the result asa single Markdown document. Transcribe all text and visual elements as standard Markdown. Preserve the original textwithout translation or paraphrasing."
            }
          ]
        },
        {
          "role": "user",
          "content": [
            {
              "type": "text",
              "text": "Filename: bo.pdf-page-1.png"
            },
            {
              "type": "image_url",
              "image_url": {
                "url": imageDataUrl
              }
            }
          ],
        }
      ],
      stream: false,
      chat_template_kwargs: { enable_thinking: false, thinking: false } // TODO: This is TensorX-style
    })
  });
  console.log(`[vlmOCR]`, "Received response", { status: response.status, ok: response.ok, contentType: response.headers.get("content-type") });
  if (!response.ok) {
    throw new Error(`Fetch Request failed: HTTP ${response.status}: ${await response.text()}`);
  }
  if (!response.headers.get("content-type").toLowerCase().startsWith("application/json")) {
    throw new Error(`Expected JSON, got ${response.headers.get("content-type") || "missing Content-Type"}`);
  }
  if (!response.body) {
    throw new Error("response body is not readable");
  }
  const json = await response.json();
  console.log(`[vlmOCR]`, "Received JSON", json);
  if (json.choices?.length !== 1) {
    throw new Error(`Expected 1 choice, got ${json.choices.length}`);
  }
  if (json.choices[0].finish_reason !== "stop") {
    throw new Error(`Expected finish_reason "stop", got ${json.choices[0].finish_reason}`);
  }
  const ocr = json.choices[0].message.content
  return ocr;
}