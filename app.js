"use strict";

import { loadModelOptions, MODEL_OPTIONS } from "./model-discovery.js";
import { llmChat } from "./llm-api.js";
import { doOCR } from "./ocr-api.js";

const elements = {
  model: document.getElementById("model"),
  modelInfo: document.getElementById("model-info"),
  thinking: document.getElementById("thinking"),
  textAttachments: document.getElementById("text-attachments"),
  imageAttachments: document.getElementById("image-attachments"),
  pdfAttachments: document.getElementById("pdf-attachments"),
  pdfStatus: document.getElementById("pdf-status"),
  pdfWidth: document.getElementById("pdf-width"),
  useOcr: document.getElementById("use-ocr"),
  downloadChatLink: document.getElementById("download-chat-link"),
  messages: document.getElementById("messages"),
  composer: document.getElementById("composer"),
  input: document.getElementById("input"),
  send: document.getElementById("send")
};


function renderModelOptions() {
  if (MODEL_OPTIONS.size === 0) {
    return;
  }
  const byProvider = Map.groupBy(MODEL_OPTIONS, ([modelID, modelInfo]) => modelInfo.provider);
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
  const model = MODEL_OPTIONS.get(elements.model.value);
  const prevProvider = messages.findLast(m => m._hidden_llm_provider)?._hidden_llm_provider;
  if (prevProvider && prevProvider !== model.provider) {
    alert(`Old messages were sent to provider ${prevProvider}. Chat messages are not fully compatible between providers, so switching to Provider ${model.provider} may cause issues.`);
  }

  elements.modelInfo.textContent = model?.info || "";
  const supportsImages = Boolean(model?.supportsImages);
  elements.imageAttachments.disabled = !supportsImages;
  elements.imageAttachments.title = supportsImages ? "Attach one or more images" : "Image uploads are not available for the selected model";
  elements.pdfAttachments.disabled = !supportsImages; // TODO: or elements.useOcr.value !== "none";
  elements.pdfAttachments.title = supportsImages ? "Upload a PDF; each page will be rasterized to a PNG" : "Image uploads are not available for the selected model";
}


const messages = [];
const pendingContent = []; // content that has been added but not yet sent.

let activeRequest = null;

// TODO: make this a Symbol name?
// Attach internal metadata to `messages`, which will not be sent to the API.
function withHiddenMetadata(obj, key, value=true) {
  Object.defineProperty(obj, key, {
    value: value,
    enumerable: false
  });
  return obj;
}

function createBubble(role) {
  const bubble = document.createElement("div");
  bubble.className = `bubble ${role}`;

  const label = document.createElement("div");
  label.className = "bubble-label";
  label.textContent = role.toUpperCase();

  bubble.appendChild(label);
  return bubble;
}

function createInputBubble(role, content) {
  const bubble = createBubble(role);
  const body = document.createElement("div");

  for (const item of content) {
    switch (item.type) {
      case "text": {
        if (item._hidden_only_render_abbreviated) {
          body.appendChild(textPreviewLink(item.text));
        } else {
          const text = document.createElement("div");
          text.textContent = item.text;
          body.appendChild(text);
        }
        break;
      }
      case "image_url": {
        body.appendChild(imagePreviewLink(item.image_url.url, "🖼️ View image"));
        break;
      }
    }
  }

  bubble.appendChild(body);
  elements.messages.appendChild(bubble);
  bubble.scrollIntoView({ behavior: "smooth", block: "end" });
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
  const bubble = createBubble("assistant");

  const copyBtn = document.createElement("button");
  copyBtn.type = "button";
  copyBtn.className = "copy-btn";
  copyBtn.textContent = "📋";
  copyBtn.title = "Copy response";
  copyBtn.setAttribute("aria-label", "Copy response");

  const thinking = document.createElement("div");
  thinking.className = "thinking";

  const status = document.createElement("div");
  status.className = "assistant-status visible";
  const thinkingAnimationDot = document.createElement("span");
  thinkingAnimationDot.className = "dot";
  const thinkingAnimationText = document.createElement("span");
  thinkingAnimationText.textContent = "Thinking…";
  status.replaceChildren(thinkingAnimationDot, thinkingAnimationText);

  const content = document.createElement("div");

  copyBtn.addEventListener("click", () => copyToClipboard(content.textContent, copyBtn));

  bubble.append(copyBtn, thinking, status, content);
  elements.messages.appendChild(bubble);
  bubble.scrollIntoView({ behavior: "smooth", block: "end" });

  return { bubble, copyBtn, thinking, content, status };
}


function updateAssistantBubble(assistantBubble, { content, thinking, loading }) {
  assistantBubble.thinking.textContent = thinking;
  assistantBubble.thinking.classList.toggle("visible", Boolean(thinking));

  assistantBubble.content.textContent = content;

  assistantBubble.status.classList.toggle("visible", loading);

  const hasContent = content && String(content).trim().length > 0;
  assistantBubble.copyBtn.classList.toggle("visible", hasContent);
}


// The file picker is just an import control: read the files once, append, reset.
async function handleTextSelected() {
  const files = Array.from(elements.textAttachments.files || []);
  const picked = await Promise.all(files.map(async (file) => ({ name: file.name, content: await file.text() }))); // may contain gibberish on non-text files.
  addTextToPendingContent(picked);
  elements.textAttachments.value = "";
}

function addTextToPendingContent(nameDataURLPairs) {
  const content = [];
  for (const attachment of nameDataURLPairs) {
    content.push({
      type: "text",
      text: `Filename: ${attachment.name}`
    });
    content.push(withHiddenMetadata({
      type: "text",
      text: attachment.content
    }, "_hidden_only_render_abbreviated"));
  }
  createInputBubble("user", content);
  pendingContent.push(...content);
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
  createInputBubble("user", content);
  pendingContent.push(...content);
}

function clearSelectedAttachments() {
  elements.textAttachments.value = "";
  elements.imageAttachments.value = "";
  elements.pdfAttachments.value = "";
}

function setPdfStatus(text, loading = false) {
  // TODO: rewrite such that we don't re-create the loading every time. Just like updateAssistantBubble
  elements.pdfStatus.replaceChildren(text ?? "");
  if (loading) {
    const node = document.createElement("span");
    node.className = "dot";
    elements.pdfStatus.prepend(node);
  }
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
async function rasterizePDFInWorker(arrayBuffer, filename, width) {
  if (!rasterizePDFInWorker.worker) { // Lazy loading.
    rasterizePDFInWorker.worker = new Worker(trustedTypesPolicy.createScriptURL(""), { type: "module" });
    await new Promise((resolve, reject) => {
      rasterizePDFInWorker.worker.onmessage = () => resolve();
      rasterizePDFInWorker.worker.onerror = (e) => reject(new Error(`PDF worker failed to load: ${e.error?.message ?? e.message}`));
    });
    console.log("[ephyprompt]", "pdfRasterizeWorker ready")
  }
  return new Promise((resolve, reject) => { // No parallel calls.
    rasterizePDFInWorker.worker.onmessage = ({ data }) => resolve(data);
    rasterizePDFInWorker.worker.onerror = (error) => reject(new Error(`PDF worker failed: ${error.message}`));
    rasterizePDFInWorker.worker.postMessage({ arrayBuffer, filename, width }, [arrayBuffer]);
  });
}

async function handlePdfSelected(event) {
  const file = event.target.files?.[0];
  if (!file) return;

  const modelConfig = MODEL_OPTIONS.get(elements.model.value);
  if (!modelConfig?.supportsImages) {
    alert("The selected model does not support image uploads.");
    elements.pdfAttachments.value = "";
    return;
  }

  setPdfStatus(`Rasterizing ${file.name}…`, true);
  elements.pdfAttachments.disabled = true;
  elements.send.disabled = true;


  try {
    console.log("[ephyprompt]", "PDF rasterization. Width:", elements.pdfWidth.value, "Filename:", file.name);
    const pdfAsDataURLs = await rasterizePDFInWorker(await file.arrayBuffer(), file.name, elements.pdfWidth.value)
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
      const OCR_CONCURRENCY = 10;
      for (let i = 0; i < pages.length; i += OCR_CONCURRENCY) {
        const batch = pages.slice(i, i + OCR_CONCURRENCY);
        setPdfStatus(`OCR for pages ${i+1}...${i+batch.length} (of ${pages.length})…`, true);
        const texts = await Promise.all(batch.map(({ name, url }) => doOCR(ocrProvider, url)));
        addTextToPendingContent(batch.map(({ name, url }, j) => ({ name: name, content: texts[j] })));
      }
    }

    setPdfStatus(`Added ${pages.length} page${pages.length === 1 ? "" : "s"} from ${file.name} (at ${elements.pdfWidth.value} px)`);
  } catch (error) {
    console.log("[ephyprompt]", "PDF processing failed", { error: error.message });
    alert(`Failed to process PDF: ${error.message}`);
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

  const modelConfig = MODEL_OPTIONS.get(elements.model.value);

  const textContent = [{
    type: "text",
    text: elements.input.value.trim()
  }];
  createInputBubble("user", textContent);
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
    // TODO: This spagehtti code needs to be upstreamed.
    switch (modelConfig.provider) {
      case "tensorx":
      case "openrouter":
        // reasoning_content also works on tensorx and openrouter
        m.reasoning = assistantThinking
        break;
      case "mistral":
        // replaying the ThinkCunk is mandatory for Mistral https://docs.mistral.ai/inference/conversations/reasoning
        m.content = [{ type: "thinking", thinking: [{ type: "text", text: assistantThinking }] }, ...m.content];
        break;
      default:
        throw new Error(`Unsupported provider: ${modelConfig.provider}`);
    }
    messages.push(withHiddenMetadata(m, "_hidden_llm_provider", modelConfig.provider));
  } catch (error) {
    cancelAnimationFrame(pendingFrame);
    pendingFrame = null;
    updateAssistantBubble(assistantBubble, { content: `${assistantText} [ERROR] ERROR: ${error.message}`, thinking: assistantThinking, loading: false });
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
        createInputBubble("system", message.content);
        break;
      case "user":
        createInputBubble("user", message.content);
        break;
      case "assistant":
        updateAssistantBubble(createAssistantBubble(), { content: message.content, thinking: message.reasoning_content ?? message.reasoning, loading: false });
        break;
    }
  }
});