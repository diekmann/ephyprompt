// @ts-check
"use strict";

import { loadModelOptions, MODEL_OPTIONS } from "./llmapi/provider.js";
import { llmChat } from "./llmapi/llm-api.js";
import { doOCR } from "./llmapi/ocr-api.js";
import { renderMarkdown } from './micromd/micromd.js';

/** @import { ModelOptions } from "./llmapi/provider.js" */

const elements = {
  model: /** @type {HTMLSelectElement} */ (document.getElementById("model")),
  modelInfo: /** @type {HTMLElement} */ (document.getElementById("model-info")),
  thinking: /** @type {HTMLInputElement} */ (document.getElementById("thinking")),
  textAttachments: /** @type {HTMLInputElement} */ (document.getElementById("text-attachments")),
  imageAttachments: /** @type {HTMLInputElement} */ (document.getElementById("image-attachments")),
  pdfAttachments: /** @type {HTMLInputElement} */ (document.getElementById("pdf-attachments")),
  pdfStatus: /** @type {HTMLElement} */ (document.getElementById("pdf-status")),
  pdfStatusDot: /** @type {HTMLElement} */ (document.getElementById("pdf-status-dot")),
  pdfStatusText: /** @type {HTMLElement} */ (document.getElementById("pdf-status-text")),
  pdfWidth: /** @type {HTMLInputElement} */ (document.getElementById("pdf-width")),
  useOcr: /** @type {HTMLSelectElement} */ (document.getElementById("use-ocr")),
  downloadChatLink: /** @type {HTMLAnchorElement} */ (document.getElementById("download-chat-link")),
  messages: /** @type {HTMLElement} */ (document.getElementById("messages")),
  composer: /** @type {HTMLFormElement} */ (document.getElementById("composer")),
  input: /** @type {HTMLTextAreaElement} */ (document.getElementById("input")),
  send: /** @type {HTMLButtonElement} */ (document.getElementById("send")),
};

const htmlTemplates = {
  inputBubble: /** @type {HTMLTemplateElement} */ (document.getElementById("tpl-bubble-input")),
  assistantBubble: /** @type {HTMLTemplateElement} */ (document.getElementById("tpl-bubble-assistant")),
};

function renderModelOptions() {
  if (MODEL_OPTIONS.size === 0) {
    return;
  }
  const byProvider = Map.groupBy(MODEL_OPTIONS, ([modelID, modelInfo]) => modelInfo.provider.name);
  const optgroups = [];
  for (const [provider, models] of byProvider) {
    const providerGroup = document.createElement("optgroup");
    providerGroup.label = provider;
    optgroups.push(providerGroup);
    for (const [modelID, modelInfo] of models) {
      providerGroup.append(new Option(modelInfo.label, modelID));
    }
  }
  elements.model.replaceChildren(...optgroups);

  if (EPHYPROMPT_DEFAULT_MODEL && MODEL_OPTIONS.has(EPHYPROMPT_DEFAULT_MODEL)) {
    elements.model.value = EPHYPROMPT_DEFAULT_MODEL;
  }
  updateModelControls();
}

function updateModelControls() {
  const model = /** @type {ModelOptions} */ (MODEL_OPTIONS.get(elements.model.value));
  const prevProvider = messages.findLast(m => m[ephyMetaLLMProvider])?.[ephyMetaLLMProvider];
  if (prevProvider && prevProvider !== model.provider.name) {
    alert(`Old messages were sent to provider ${prevProvider}. Chat messages are not fully compatible between providers, so switching to Provider ${model.provider.name} may cause issues.`);
  }

  elements.modelInfo.textContent = model?.info || "";
  const supportsImages = Boolean(model?.supportsImages);
  elements.imageAttachments.disabled = !supportsImages;
  elements.imageAttachments.title = supportsImages ? "Attach one or more images" : "Image uploads are not available for the selected model";
  elements.pdfAttachments.disabled = !supportsImages && elements.useOcr.value === "none";
  elements.pdfAttachments.title = "Upload a PDF; each page will be rasterized or OCR'ed";
}


const messages = [];
const pendingContent = []; // content that has been added but not yet sent.

let activeRequest = null;

const ephyMetaOnlyRenderAbbreviated = Symbol("ephy_meta_only_render_abbreviated");
const ephyMetaLLMProvider = Symbol("ephy_meta_llm_provider");
// Attach internal metadata to `messages`, which will not be sent to the API.
function withHiddenMetadata(/** @type {Object} */ obj, /** @type {ephyMetaOnlyRenderAbbreviated | ephyMetaLLMProvider} */ key, /** @type {any} */ value = true) {
  Object.defineProperty(obj, key, {
    value: value,
    enumerable: false
  });
  return obj;
}

function createInputBubble(/** @type{"user" | "system"} */ role) {
  const bubble = /** @type {HTMLElement} */ (document.importNode(htmlTemplates.inputBubble.content, true).firstElementChild);
  bubble.classList.add(role);
  const label = /** @type {HTMLElement} */ (bubble.querySelector(".bubble-label"));
  label.textContent = role.toUpperCase();
  const copyBtn = /** @type {HTMLElement} */ (bubble.querySelector(".copy-btn"));
  const content = /** @type {HTMLElement} */ (bubble.querySelector(".content"));
  const contentRaw = /** @type {string[]} */ ([]); // full unabbreviated text parts for the copy button (OCR output is expensive!)

  copyBtn.addEventListener("click", () => copyToClipboard(contentRaw.join("\n\n"), copyBtn));
  elements.messages.appendChild(bubble);
  bubble.scrollIntoView({ behavior: "smooth", block: "end" });

  return { bubble, content, copyBtn, contentRaw  };
}

// Appends content.
function updateInputBubble(inputBubble, { content }) {
  for (const item of content) {
    switch (item.type) {
      case "text": {
        inputBubble.contentRaw.push(item.text);
        if (item[ephyMetaOnlyRenderAbbreviated]) {
          inputBubble.content.appendChild(textPreviewLink(item.text));
          inputBubble.contentRaw.push("\n\n\n");  // some space after long abbreviated docs
        } else {
          const text = document.createElement("div");
          text.textContent = item.text;
          inputBubble.content.appendChild(text);
        }
        break;
      }
      case "image_url": {
        inputBubble.contentRaw.push(item.image_url.url, "\n\n\n");
        inputBubble.content.appendChild(imagePreviewLink(item.image_url.url, "🖼️ View image"));
        break;
      }
    }
  }
  inputBubble.copyBtn.classList.toggle("visible", inputBubble.contentRaw.length > 0);
}


function textPreviewLink(text) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.className = `attachment-chip`;
  link.textContent = text.substring(0, 80) + (text.length > 80 ? "..." : "");

  const pre = document.createElement("pre");
  pre.className = "text-preview";
  pre.textContent = text;

  link.appendChild(pre);
  return link;
}

// browsers don't like navigating to data URLs, so also show the image in-place.
function imagePreviewLink(dataUrlImage, text) {
  const link = document.createElement("a");
  link.href = dataUrlImage;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.className = `attachment-chip`;
  link.textContent = text;

  const img = document.createElement("img");
  img.src = dataUrlImage;

  link.appendChild(img);
  return link;
}

async function copyToClipboard(text, button) {
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = "✓";
    setTimeout(() => { button.textContent = "📋"; }, 1200);
  } catch (error) {
    console.error("Copy failed:", error);
    button.textContent = "❌";
  }
}

function createAssistantBubble() {
  const bubble = /** @type {HTMLElement} */ (document.importNode(htmlTemplates.assistantBubble.content, true).firstElementChild);
  const copyBtn = /** @type {HTMLElement} */ (bubble.querySelector(".copy-btn"));
  const thinking = /** @type {HTMLElement} */ (bubble.querySelector(".thinking"));
  const thinkingContent = /** @type {HTMLElement} */ (bubble.querySelector(".thinking-content"));
  const content = /** @type {HTMLElement} */ (bubble.querySelector(".content"));
  const contentRaw = document.createElement("div"); // hidden non-attached element for copying the raw text.
  const status = /** @type {HTMLElement} */ (bubble.querySelector(".assistant-status"));

  copyBtn.addEventListener("click", () => copyToClipboard(contentRaw.textContent, copyBtn));

  bubble.append(copyBtn, thinking, status, content);
  elements.messages.appendChild(bubble);
  bubble.scrollIntoView({ behavior: "smooth", block: "end" });

  return { bubble, copyBtn, thinking, thinkingContent, content, contentRaw, status };
}


// Replaces content, thinking, loading.
function updateAssistantBubble(assistantBubble, { content, thinking, loading }) {
  // TODO: also render thinking as Markdown.
  assistantBubble.thinkingContent.textContent = thinking;
  assistantBubble.thinking.classList.toggle("visible", Boolean(thinking));

  assistantBubble.contentRaw.textContent = content;
  renderMarkdown(content, assistantBubble.content);

  assistantBubble.status.classList.toggle("visible", loading);

  const hasContent = content && String(content).trim().length > 0;
  assistantBubble.copyBtn.classList.toggle("visible", hasContent);
}


// The file picker is just an import control: read the files once, append, reset.
async function handleTextSelected() {
  const files = Array.from(elements.textAttachments.files || []);
  const picked = await Promise.all(files.map(async (file) => ({ name: file.name, content: await file.text() }))); // may contain gibberish on non-text files.
  const text = textForPendingContent(picked);
  updateInputBubble(createInputBubble("user"), { content: text });
  pendingContent.push(...text);
  elements.textAttachments.value = "";
}

function textForPendingContent(nameDataURLPairs) {
  const content = [];
  for (const attachment of nameDataURLPairs) {
    content.push({
      type: "text",
      text: `Filename: ${attachment.name}`
    });
    content.push(withHiddenMetadata({
      type: "text",
      text: attachment.content
    }, ephyMetaOnlyRenderAbbreviated));
  }
  return content;
}

async function handleImagesSelected() {
  const files = Array.from(elements.imageAttachments.files || []);
  const picked = await Promise.all(files.map(async (file) => ({ name: file.name, url: await fileToDataUrl(file) })));
  addImagesToPendingContent(picked);
  elements.imageAttachments.value = "";
}

function addImagesToPendingContent(nameDataURLPairs) {
  const content = [];
  for (const attachment of nameDataURLPairs) {
    content.push({
      type: "text",
      text: `Filename: ${attachment.name}`
    });
    content.push({
      type: "image_url",
      image_url: { url: attachment.url }
    });
  }
  updateInputBubble(createInputBubble("user"), { content });
  pendingContent.push(...content);
}

function clearSelectedAttachments() {
  elements.textAttachments.value = "";
  elements.imageAttachments.value = "";
  elements.pdfAttachments.value = "";
}

function setPdfStatus(text, loading = false) {
  elements.pdfStatusText.textContent = text ?? "";
  elements.pdfStatusDot.hidden = !loading;
  elements.pdfStatus.hidden = !text;
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

const trustedTypesPolicy = trustedTypes.createPolicy("pdf-worker", { createScriptURL: (url) => "pdf-rasterize-worker.js" });
let pdfRasterizeWorker = null;
/**
 * @param {ArrayBuffer} arrayBuffer
 * @param {string} filename
 * @param {number} width
 * @returns {Promise<import("./pdf-rasterize-worker.js").RasterizedPdf>}
 */
async function rasterizePDFInWorker(arrayBuffer, filename, width) {
  if (!pdfRasterizeWorker) { // Lazy loading.
    pdfRasterizeWorker = new Worker(trustedTypesPolicy.createScriptURL(""), { type: "module" });
    await new Promise((resolve, reject) => {
      pdfRasterizeWorker.onmessage = () => resolve();
      pdfRasterizeWorker.onerror = (e) => reject(new Error(`PDF worker failed to load: ${e.error?.message ?? e.message}`));
    });
    console.log("[ephyprompt]", "pdfRasterizeWorker ready");
  }
  return new Promise((resolve, reject) => { // No parallel calls.
    pdfRasterizeWorker.onmessage = ({ data }) => resolve(data);
    pdfRasterizeWorker.onerror = (error) => reject(new Error(`PDF worker failed: ${error.message}`));
    pdfRasterizeWorker.postMessage({ arrayBuffer, filename, width }, [arrayBuffer]);
  });
}

async function handlePdfSelected(event) {
  const file = event.target.files?.[0];
  if (!file) return;

  setPdfStatus(`Rasterizing ${file.name}…`, true);
  elements.pdfAttachments.disabled = true;
  elements.send.disabled = true;

  try {
    console.log("[ephyprompt]", "PDF rasterization. Width:", elements.pdfWidth.value, "Filename:", file.name);
    const pdfAsDataURLs = await rasterizePDFInWorker(await file.arrayBuffer(), file.name, Number(elements.pdfWidth.value))
    console.assert(Array.isArray(pdfAsDataURLs.pages), typeof (pdfAsDataURLs.pages))
    const pages = pdfAsDataURLs.pages;
    if (pages.length === 0) {
      throw new Error("rasterizePDFInWorker returned no pages");
    }
    setPdfStatus(`Rasterized ${pages.length} page${pages.length === 1 ? "" : "s"} from ${file.name} (at ${elements.pdfWidth.value} px)`);
    console.log("[ephyprompt]", "PDF rasterized", { filename: file.name, pageCount: pages.length }, true);

    if (elements.useOcr.value === "none") {
      addImagesToPendingContent(pages);
    } else {
      const ocrProvider = elements.useOcr.value;
      console.log("[ephyprompt]", `Starting PDF OCR for ${pages.map(p => p.name).join(", ")} using ${ocrProvider}`);
      setPdfStatus(`Starting OCR…`, true);
      const inputBubble = createInputBubble("user");
      try {
        const content = [];
        for (const p of pages) {
          setPdfStatus(`OCR for page ${p.name} (of ${pages.length})…`, true);
          const ocrText = await doOCR(ocrProvider, p.url);
          const llmTextAttachment = textForPendingContent([{ name: p.name, content: ocrText }]);
          updateInputBubble(inputBubble, { content: llmTextAttachment });
          content.push(...llmTextAttachment);
        }
        pendingContent.push(...content);
      } catch (error) {
        updateInputBubble(inputBubble, { content: [{ type: "text", text: `ERROR: OCR for ${file.name} failed! ⚠️THIS BLOCK IS NOT ATTACHED TO THE LLM⚠️` }] });
        throw error;
      }
    }

    setPdfStatus(`Added ${pages.length} page${pages.length === 1 ? "" : "s"} from ${file.name} (at ${elements.pdfWidth.value} px)`);
  } catch (error) {
    console.error("[ephyprompt]", "PDF processing failed", error);
    alert(`Failed to process PDF: ${error}`);
    setPdfStatus(`failed`, false);
  } finally {
    elements.pdfAttachments.value = "";
    elements.pdfAttachments.disabled = false;
    elements.send.disabled = false;
  }
}

function setSendButtonReceiving(receiving) {
  elements.send.textContent = receiving ? "Stop" : "Send";
}

async function send(event) {
  event?.preventDefault();
  if (activeRequest) {
    activeRequest.abort();
    return;
  }

  const modelConfig = /** @type {ModelOptions} */ (MODEL_OPTIONS.get(elements.model.value));

  const textContent = [{
    type: "text",
    text: elements.input.value.trim()
  }];
  updateInputBubble(createInputBubble("user"), { content: textContent });
  pendingContent.push(...textContent);

  messages.push({ role: "user", content: [...pendingContent] });
  console.log("[ephyprompt]", "Sending chat request", { model: elements.model.value, messageCount: messages.length });

  pendingContent.length = 0;
  elements.input.value = "";
  clearSelectedAttachments();

  const assistantBubble = createAssistantBubble();

  activeRequest = new AbortController();
  setSendButtonReceiving(true);

  let assistantText = "";
  let assistantThinking = "";
  let pendingFrame = null;
  const addResponse = ({ content, thinking }) => {
    // TODO: track raw assitantText for copy button.
    assistantText += content;
    assistantThinking += thinking;
    if (!pendingFrame) {
      pendingFrame = requestAnimationFrame(() => {
        pendingFrame = null;
        updateAssistantBubble(assistantBubble, { content: assistantText, thinking: assistantThinking, loading: true });
      });
    }
  }
  try {
    await llmChat({
      provider: modelConfig.provider,
      model: modelConfig.model,
      abortSignal: activeRequest.signal,
      messages: messages,
      thinkingEnabled: elements.thinking.checked,
      addResponse: addResponse
    });
    cancelAnimationFrame(pendingFrame);
    pendingFrame = null;
    updateAssistantBubble(assistantBubble, { content: assistantText, thinking: assistantThinking, loading: false });
    const m = {
      role: "assistant",
      // Also echo back the thinking, not all models seem to respect this.
      content: [{ type: "text", text: assistantText }]
    };
    modelConfig.provider.attachThinking(m, assistantThinking);
    messages.push(withHiddenMetadata(m, ephyMetaLLMProvider, modelConfig.provider.name));
  } catch (error) {
    cancelAnimationFrame(pendingFrame);
    pendingFrame = null;
    updateAssistantBubble(assistantBubble, { content: `${assistantText} [ERROR] ${error}`, thinking: assistantThinking, loading: false });
    console.warn("[ephyprompt]", "Chat response failed");
  } finally {
    activeRequest = null;
    setSendButtonReceiving(false);
    assistantBubble.bubble.scrollIntoView({ behavior: "auto", block: "end" });
  }
  console.log("[ephyprompt]", "messages", messages);
}

document.addEventListener("DOMContentLoaded", () => {
  console.log("Ephyprompt starting");
  clearSelectedAttachments(); // clear browser trying to restore upload (firefox)

  loadModelOptions().then(() => renderModelOptions());
  elements.model.addEventListener("change", updateModelControls);
  elements.useOcr.addEventListener("change", updateModelControls); // enables non-vision models to accept pdfs.
  elements.pdfWidth.addEventListener("input", () => { elements.pdfWidth.value = elements.pdfWidth.value.replace(/[^0-9]/g, ""); });
  elements.textAttachments.addEventListener("change", handleTextSelected);
  elements.imageAttachments.addEventListener("change", handleImagesSelected);
  elements.pdfAttachments.addEventListener("change", handlePdfSelected);
  elements.composer.addEventListener("submit", send);
  elements.input.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      if (!activeRequest && !elements.send.disabled) {
        send(event);
      }
    }
  });

  elements.downloadChatLink.addEventListener("click", () => {
    const fullChat = pendingContent.length
      ? [...messages, { role: "user", content: [...pendingContent] }]
      : [...messages];
    elements.downloadChatLink.href = URL.createObjectURL(new Blob([JSON.stringify(fullChat, null, 2)], { type: "text/plain;charset=utf-8" }));
  });

  const startupMessages = window.EPHYPROMPT_STARTUP_MESSAGES ?? [];
  messages.push(...structuredClone(startupMessages));
  for (const message of messages) {
    console.log("[ephyprompt]", "Rendering startup message", { role: message.role, content: message.content });
    switch (message.role) {
      case "system":
        updateInputBubble(createInputBubble("system"), { content: message.content });
        break;
      case "user":
        updateInputBubble(createInputBubble("user"), { content: message.content });
        break;
      case "assistant":
        updateAssistantBubble(createAssistantBubble(), { content: message.content, thinking: message.reasoning_content ?? message.reasoning, loading: false });
        break;
    }
  }
});