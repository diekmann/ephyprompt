# MicroMD

MicroMD is a minimalist Markdown renderer for the browser.

It is self-contained, without external dependencies. The code is secure, simple, and explicit, which is my understanding of quality.

Language: Vanilla Strict ESM JavaScript with JSDoc TypeScript annotations.

Use case: Fast stream rendering of LLM output. For simplicity, we always render (and re-render) the full chunk (fully replacing the previous content). Which may be yet-incomplete Markdown, which is just emitted as verbatim text.

Only a minimal subset of Markdown is supported, to keep the parser simple and to protect privacy (no features which interact with the outside). It supports

* Headings (only basic `#` syntax)
* Paragraphs
* Bold, italics
* Blockquotes
* Lists, including nested lists
* Code and code blocks (no programming-language-specific syntax highlighting, but if available, the programming language is shown)
* Horizontal rules

In edge cases, we focus on code simplicity and output verbatim text instead of trying to guess a Markdown rendering.

Explicitly not supported for privacy: links, images, HTML.

It runs with super strict CSP, such as `default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types 'none';`. It never uses insecure `innerHTML`, instead, it accepts an HTML parent element and securely attaches the HTML children to the parent in a way which prevents injection by architecture.

Tests are written mostly in table-driven style, showing markdown and resulting HTML in a simple way. Tests should run in Node and we can use `'node:test'` and `'node:assert/strict'` and run without CSP for simplicity. The DOM could be mocked in Node, like in `micromd.test.js`.