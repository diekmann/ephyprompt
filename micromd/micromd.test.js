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