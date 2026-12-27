# EphyPrompt

![Screenshot of EphyPrompt with a PDF upload](screenshot.png)

EphyPrompt is a simple LLM chat UI which runs completely locally and calls out to your LLM provider.

The name EphyPrompt is an abbreviation for Ephemeral Prompting.

It assumes the user brings their own LLM inference provider and has a quick and private chat with it.

With a vision model, it can handle images and whole PDFs (via brute-force, rendering each page as an image).

## CUJs

1. I can hard-code my OpenAI-compatible baseURL, (e.g., `TENSORX_URL = "https://api.tensorx.ai/v1/chat/completions"`), and pass my API key (e.g., `TENSORX_API_KEY=sk-XXX`) and start chatting. Currently hard-coded for tensorx.ai, Also tested (less often) on OpenRouter.
2. I can chat with the LLM API in the web UI via the streaming chat interface.
3. I can attach images, which are sent to the LLM API. The images and files are uploaded from my computer and sent directly to the LLM API as part of the prompt; they never leave my machine, except to the LLM API in the current chat session.
4. I can attach even weird PDFs or scans, which get sent to the LLM as _images_.
5. I can use EphyPrompt completely locally. No external resources are loaded (no CDNs, fonts, or telemetry); the only network access is to the LLM API.
6. My complete chat history and uploads are preserved for the current chat session; but all is cleared once I reload the page.

## Architecture

* A single (HTML, CSS, Javascript) website serves as the complete user interface.
* A tiny python webserver acts as proxy to send requests to the LLM provider.
  * It hardens the app by setting the strictest Content Security Policy (CSP).
  * The API key is only exposed to this webserver.
* PDF rasterization is happening in the browser, because the browser is probably the world's most supported and portable sandbox for easily processing untrusted documents.
  * The big third-pirty PDF rasterization happens in an isolated web worker with an extra strict CSP.
* No useless abstractions: The main application state is basically a global `messages` array, which holds raw openai `/v1/chat/completions` messages where the content is always a typed `ArrayOfContentPart`.
  * Typed, e.g., `[ {"role": "user", "content": [{"type": "text", "text": "Was geht?"}]} ]`, but not `[ {"role": "user", "content": "Was geht?"} ]`
  * So we can also cleanly attach and render files and images.
* The original goal was to stay below 1k LoC, but due to slight feature creep (multi-provider, OCR, ...), we are ~1.5k LoC.

## Properties

* If the external LLM provider has good privacy and does not retain any data, EphyPrompt is 100% private and retains 0 data.
* EphyPrompt is one single-page website. And a tiny local proxy due to CORS restrictions and to set a Content Security Policy.
* EphyPrompt relies on a minimal set of external modules (only `mupdf.js`) and does not include external data. This makes it extremely easy to audit.
* EphyPrompt can be easily run on common client operating systems. Tested on Linux and Windows.
* Data entered into EphyPrompt is only sent to your LLM API; it otherwise never leaves EphyPrompt.
* Metadata is only logged locally in the local proxy to STDOUT and to the JavaScript console. Never explicitly persisted or stored.
* The coding style is minimal and explicit. Simplicity is quality.

## Known Issues

* Never share your API key.
* Since EphyPrompt shall run without external dependencies, we cannot `npm install openai` or `import OpenAI from "openai";`.
* Due to above, EphyPrompt is not using the official OpenAI JavaScript module, but only uses raw `fetch`.
* Unfortunately, the tensorX API doesn't accept requests from the browser directly. Okay, this is actually a very good choice, since it prevents insecure setups which expose the API key to the client browser (which would be a feature in EphyPrompt, but is normally a very bad design). So we need a local proxy to resend the request to the API.
* The pdf renderer regularly requires security updates, but blast radius is contained, since it runs in the browser.

## Usage

### Any OS with python

`TENSORX_API_KEY=XXX OPENROUTER_API_KEY=YYY MISTRAL_API_KEY=ZZZ python3 proxy.py`

No `venv` or special libraries required, everything runs sandboxed in the browser.

### Linux with Isolation and Hardening

```sh
podman build -t ephyprompt --security-opt no-new-privileges .
```

```sh
podman run --rm -it --network host --security-opt no-new-privileges --cap-drop=all -e TENSORX_API_KEY=XXX -e OPENROUTER_API_KEY=YYY -e MISTRAL_API_KEY=ZZZ ephyprompt
```

The `--network host` is deliberate, since native EphyPrompt binds only to localhost.

### Windows

Download the zip of Ephyprompt (the green `<> Code` `Download Zip` at the top in GitHub).
Download [Python `Windows embeddable package (64-bit)`](https://www.python.org/downloads/windows/) (any recent version should do).
Extract both zip files.
In the ephyprompt-main folder, create a file `ephy.bat` (the `.bat` extension is important) and open it in Editor and add the following context:

```
set TENSORX_API_KEY=XXX
set OPENROUTER_API_KEY=YYY
set MISTRAL_API_KEY=ZZZ
"C:\Users\THE_PLACE_WHER_YOU_EXTRACTED_PYTHON_TO\python-3.15.3-embed-amd64\python.exe" proxy.py
PAUSE
```

Get your python path by right-clicking the extracted python.exe and select `Copy as path`.

Opening `ephy.bat` now opens a black terminal with the local webserver logs and further instructions.

## Development

```sh
npm install mupdf
ls *.js *.css *.html *.py micromd/* llmapi/* | TENSORX_API_KEY=XXX OPENROUTER_API_KEY=YYY MISTRAL_API_KEY=ZZZ entr -r python3 proxy.py
```

```sh
npm install --save-dev @types/node
node --test
```

Check size

```sh
cat proxy.py style.css ephyprompt.html $(find . -maxdepth 1 -name '*.js' ! -name '*test*') | wc -l
```


The minimal set of required mupdf files are also checked into the repo for convenience, so you don't need `npm` to just use it.
