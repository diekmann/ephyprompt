#!/usr/bin/env python3
"""A tiny proxy to make requests to the LLM API, since the API may not accept request from a browser due to CORS."""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from collections import Counter
import base64
import json
import os
import sys
import socket
import urllib.error
import urllib.request
import argparse

PROVIDERS = {}

if TENSORX_API_KEY := os.environ.get("TENSORX_API_KEY"):
    print("Enabling provider TensorX")
    PROVIDERS["tensorx"] = {
        "api_key": TENSORX_API_KEY,
        "url": "https://api.tensorx.ai", # good old OpenAI-compatible Chat Completions API
        "additional_headers": {},
    }
if OPENROUTER_API_KEY := os.environ.get("OPENROUTER_API_KEY"):
    print("Enabling provider OpenRouter")
    PROVIDERS["openrouter"] = {
        "api_key": OPENROUTER_API_KEY,
        "url": "https://openrouter.ai/api", # TODO: "https://eu.openrouter.ai/api" requires a business plan.
        "additional_headers": {}, #"User-Agent": "Ephyprompt", required for EU endpoint
    }
if MISTRAL_API_KEY := os.environ.get("MISTRAL_API_KEY"):
    print("Enabling provider Mistral")
    PROVIDERS["mistral"] = {
        "api_key": MISTRAL_API_KEY,
        "url": "https://api.eu.mistral.ai",
        "additional_headers": {},
    }

if len(PROVIDERS) == 0:
    raise ValueError("At least one provider API key, such as TENSORX_API_KEY, OPENROUTER_API_KEY, MISTRAL_API_KEY must be set via environment variables.")

# Auto-generated JavaScript, based on available API keys.
_PROVIDER_LOADERS = ["load"+k.capitalize() for k in PROVIDERS.keys()]
MODEL_DISCOVERY_JS=r'''"use strict";

import {loadAll, '''+", ".join(_PROVIDER_LOADERS)+r'''} from "./provider-model-discovery.js";

export const MODEL_OPTIONS = new Map();
export async function loadModelOptions() {
  await loadAll(MODEL_OPTIONS, ['''+", ".join(_PROVIDER_LOADERS)+'''])
}
'''

flag_parser = argparse.ArgumentParser()
flag_parser.add_argument("--startup-config", type=str, default="startup-config.js", help="Startup configuration file")
flag_parser.add_argument("--port", type=int, default=3000, help="Port to run the server on, 0 for a random free port")

args = flag_parser.parse_args()
print(f"Startup config file: {args.startup_config}")

def load_file(filename: str) -> bytes:
    file_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), filename)
    if not os.path.isfile(file_path):
        raise RuntimeError(f"{filename} not found")
    with open(file_path, "rb") as fh:
        return fh.read()

CSP_MAIN = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'none'; img-src 'self' data:; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; media-src 'none'; frame-src 'none'; worker-src 'self'; manifest-src 'none'; require-trusted-types-for 'script'; trusted-types pdf-worker;"
CSP_RESTRICTED = "default-src 'none'; frame-ancestors 'none'; sandbox;"
CSP_WORKER = "default-src 'none'; connect-src 'self'; script-src 'self' 'wasm-unsafe-eval'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'; require-trusted-types-for 'script'; trusted-types 'none';"

STATIC_FILES = {
    "/": (load_file("ephyprompt.html"), "text/html; charset=utf-8", CSP_MAIN),
    "/ephyprompt.html": (load_file("ephyprompt.html"), "text/html; charset=utf-8", CSP_MAIN),
    "/favicon.ico": (load_file("favicon.ico"), "image/x-icon", CSP_RESTRICTED),
    "/style.css": (load_file("style.css"), "text/css; charset=utf-8", CSP_RESTRICTED),
    "/provider-model-discovery.js": (load_file("provider-model-discovery.js"), "application/javascript; charset=utf-8", CSP_RESTRICTED),
    "/model-discovery.js": (MODEL_DISCOVERY_JS.encode(), "application/javascript; charset=utf-8", CSP_RESTRICTED),
    "/llm-api.js": (load_file("llm-api.js"), "application/javascript; charset=utf-8", CSP_RESTRICTED),
    "/ocr-api.js": (load_file("ocr-api.js"), "application/javascript; charset=utf-8", CSP_RESTRICTED),
    "/pdf-rasterize-worker.js": (load_file("pdf-rasterize-worker.js"), "application/javascript; charset=utf-8", CSP_WORKER),
    "/app.js": (load_file("app.js"), "application/javascript; charset=utf-8", CSP_RESTRICTED),
    "/startup-config.js": (load_file(args.startup_config), "application/javascript; charset=utf-8", CSP_RESTRICTED),
    "/node_modules/mupdf/dist/mupdf.js": (load_file("node_modules/mupdf/dist/mupdf.js"), "application/javascript; charset=utf-8", CSP_RESTRICTED),
    "/node_modules/mupdf/dist/mupdf-wasm.js": (load_file("node_modules/mupdf/dist/mupdf-wasm.js"), "application/javascript; charset=utf-8", CSP_RESTRICTED),
    "/node_modules/mupdf/dist/mupdf-wasm.wasm": (load_file("node_modules/mupdf/dist/mupdf-wasm.wasm"), "application/wasm", CSP_RESTRICTED),
}

def summarize_chatcompletion_payload(payload, raw_body):
    messages = payload.get("messages") or []
    return {
        **{k: v for k, v in payload.items() if k != "messages"},
        "messages": {
            "count": len(messages),
            "roles": Counter(m.get("role", "?") for m in messages if isinstance(m, dict)),
            "types": Counter(
                p.get("type", "?")
                for m in messages if isinstance(m, dict)
                for p in (m.get("content") if isinstance(m.get("content"), list) else [])
                if isinstance(p, dict)
            ),
        },
        "Mbytes": len(raw_body)/1024/1024,
    }


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.0"  # One connection per request, because we abort requests by aborting the connection.

    def send_api_headers(self):
        """Strict headers with strict Content Security Policy for raw bytes API requests."""
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", CSP_RESTRICTED)
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("Referrer-Policy", "no-referrer")

    def send_json(self, status: int, body: bytes):
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_api_headers()
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(200)
        self.send_api_headers()
        self.end_headers()

    def do_GET(self):
        path = self.path
        if path in ("/v1/model/info", "/v1/models"):
            provider = self.headers.get("X-Ephy-Provider")
            if not provider or provider not in PROVIDERS:
                self.send_error(400, "Missing or invalid X-Ephy-Provider")
                return
            provider = PROVIDERS[provider]
            self.fwd_request(urllib.request.Request(
                    provider['url'] + path,
                    headers={
                        "Authorization": f"Bearer {provider['api_key']}",
                        "Content-Type": "application/json"
                    },
                    method="GET"
                ), cache=True)  # hack to speet things up: models change rarely, let the browser cache!
            return

        entry = STATIC_FILES.get(path)
        if entry is None:
            self.send_error(404, "Not Found")
            return
        content, content_type, content_security_policy = entry
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Content-Security-Policy", content_security_policy)
        self.end_headers()
        self.wfile.write(content)

    def do_POST(self):
        if self.headers.get("Sec-Fetch-Site") != "same-origin":  # CORS: same-origin requests only.
            self.send_error(403, "Refusing non-local request")
            return
        path = self.path

        if path not in ("/v1/chat/completions", "/v1/ocr"):
            self.send_error(404, "Not Found")
            return

        try:
            length = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(length)
            payload = json.loads(body or b"{}")
        except (BrokenPipeError, ConnectionResetError):
            print("Client disconnected while sending request body")
            return
        except ValueError as e:
            print(f"[proxy] bad request: {e}", file=sys.stderr)
            self.send_json(400, json.dumps({"error": str(e)}).encode("utf-8"))
            return

        if path == "/v1/chat/completions":
            print(f"[proxy] will send request: {summarize_chatcompletion_payload(payload, body)}")

        # TODO: dedup and make fwd_request_to_provider method
        provider = self.headers.get("X-Ephy-Provider")
        if not provider or provider not in PROVIDERS:
            self.send_error(400, "Missing or invalid X-Ephy-Provider")
            return
        provider = PROVIDERS[provider]
        self.fwd_request(urllib.request.Request(
                provider['url'] + path,
                data=json.dumps(payload).encode("utf-8"),
                headers=provider["additional_headers"] | {
                    "Authorization": f"Bearer {provider['api_key']}",
                    "Content-Type": "application/json",
                },
                method="POST"
            ))

    def fwd_request(self, req: urllib.request.Request, cache: bool = False):
        dbg_headers = {k: ('XXX' if k == 'Authorization' else v) for k, v in req.header_items()}
        print(f"[proxy] {req.method} {req.full_url} headers={dbg_headers}")
        IDLE_TIMEOUT = 300 # seconds
        try:
            with urllib.request.urlopen(req, timeout=IDLE_TIMEOUT) as resp:
                status = resp.getcode()
                content_type = resp.headers.get("Content-Type", "application/json")
                print(f"[proxy] upstream status={status} content-type={content_type}")

                self.send_response(status)
                self.send_header("Content-Type", content_type)
                self.send_api_headers()
                self.send_header("Cache-Control", "no-store" if not cache else "max-age=3600")
                self.end_headers()

                while True:
                    print(".", end="", flush=True)
                    chunk = resp.read1(65536)
                    if not chunk:
                        print()
                        break
                    self.wfile.write(chunk)
                    self.wfile.flush()
        except socket.timeout as e:
            print(f"\n[proxy] ERROR: upstream silent for {IDLE_TIMEOUT}s, closing connection: {e}", file=sys.stderr)
            self.wfile.write(f"ERROR: upstream silent for {IDLE_TIMEOUT}s, closing connection".encode("utf-8"))
            self.wfile.flush()
        except urllib.error.HTTPError as e:
            error_body = e.read().decode("utf-8", "replace")
            print(f"[proxy] upstream error status={e.code} body={error_body[:500]}", file=sys.stderr)
            self.send_json(e.code, error_body.encode("utf-8"))
        except (BrokenPipeError, ConnectionResetError) as e:
            print(f"Client disconnected: {type(e).__name__}")
        except Exception as e:
            print(f"[proxy] request failed: {e}", file=sys.stderr)
            error_body = json.dumps({"error": str(e)}).encode("utf-8")
            self.send_json(500, error_body)


if __name__ == "__main__":
    server = ThreadingHTTPServer(("localhost", args.port), Handler)
    print(f"EphyPrompt running at http://localhost:{server.server_address[1]}/")
    server.serve_forever()
