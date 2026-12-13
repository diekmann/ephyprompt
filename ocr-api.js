"use strict";

export async function mistralOCR(imageDataUrl) {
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
      "model": "mistral-ocr-3", // TODO: use newer better more expensive "mistral-ocr-4-1". This needs to be selectable!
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

// TODO: generalize OCR and also do some cheap TensorX QWEN Vision LLM OCR