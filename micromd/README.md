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

Tests are written mostly in table-driven style, showing markdown and resulting HTML in a simple way. Tests should run in Node and we can use `'node:test'` and `'node:assert/strict'` and run without CSP for simplicity. The DOM could be mocked in Node, like

```js
import test from 'node:test';
import assert from 'node:assert/strict';

// TODO: handle textContent and mock textContent HTML escaping and make it beave more like the real DOM

function createMinimalDocument() {
  class MockElement {
    constructor(tag) {
      this.tag = tag.toLowerCase();
      this.attrs = {};
      this.children = [];
      this.textContent = '';
    }
    setAttribute(key, value) { this.attrs[key] = value; }
    appendChild(child) { this.children.push(child); return child; }
    get outerHTML() {
      const attrs = Object.entries(this.attrs).map(([k, v]) => ` ${k}="${v}"`).join('');
      const inner = this.children.length ? this.children.map(c => c.outerHTML).join('') : this.textContent;
      return `<${this.tag}${attrs}>${inner}</${this.tag}>`;
    }
  }
  return { createElement: (tag) => new MockElement(tag) };
}

test('renders expected HTML', () => {
  globalThis.document = createMinimalDocument();

  const div = document.createElement('div');
  div.setAttribute('id', 'app');
  const span = document.createElement('span');
  span.textContent = 'Hello';
  div.appendChild(span);

  assert.equal(div.outerHTML, '<div id="app"><span>Hello</span></div>');
});
```