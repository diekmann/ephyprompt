import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

// Mock DOM for Node test.
class MockElement {
    constructor(/** @type {string} */ tag) {
        this.tagName = tag.toUpperCase();
        this.attributes = new Map();
        this.children = [];
        this._textContent = '';
    }

    // TODO: we may need createTextNode for MicroMD.
    // TODO: Do we need to support void elements, such as <br>?

    setAttribute(name, value) {
        this.attributes.set(name, String(value));
    }

    appendChild(child) {
        this.children.push(child);
        return child;
    }

    get textContent() {
        if (this.children.length === 0) {
            return this._textContent;
        }
        return this.children.map(child => child.textContent).join('');
    }

    set textContent(value) {
        this.children = [];
        this._textContent = String(value);
    }

    get innerHTML() {
        return this.children.length ? this.children.map(child => child.outerHTML).join('') : MockElement.escapeHTML(this._textContent);
    }

    get outerHTML() {
        const attributes = [...this.attributes].map(([name, value]) => ` ${name}="${MockElement.escapeHTML(value)}"`).join('');
        return `<${this.tagName.toLowerCase()}${attributes}>${this.innerHTML}</${this.tagName.toLowerCase()}>`;
    }

    // Warning: over-escapes, not like real DOM.
    static escapeHTML(value) {
        return String(value)
            .replaceAll('&', '&amp;')
            .replaceAll('<', '&lt;')
            .replaceAll('>', '&gt;')
            .replaceAll('"', '&quot;')
            .replaceAll("'", '&#39;');
    }
}

function createMinimalDocument() {
    return {
        createElement(tag) {
            return new MockElement(tag);
        }
    };
}

describe('Mock DOM Meta Tests', () => {
    it('mock DOM', () => {
        const document = createMinimalDocument();

        const div = document.createElement('div');
        div.setAttribute('id', 'app');

        const span = document.createElement('span');
        span.textContent = 'Hello';

        div.appendChild(span);

        assert.equal(
            div.outerHTML,
            '<div id="app"><span>Hello</span></div>'
        );
    });

    it('escapes HTML in textContent', () => {
        const document = createMinimalDocument();

        const div = document.createElement('div');
        div.textContent = '<script>alert("hello")</script>';

        assert.equal(
            div.outerHTML,
            '<div>&lt;script&gt;alert(&quot;hello&quot;)&lt;/script&gt;</div>'
        );
    });

    it('escapes HTML in attributes', () => {
        const document = createMinimalDocument();

        const div = document.createElement('div');
        div.setAttribute('title', '"hello" & <world>');

        assert.equal(
            div.outerHTML,
            '<div title="&quot;hello&quot; &amp; &lt;world&gt;"></div>'
        );
    });

    it('supports nested elements', () => {
        const document = createMinimalDocument();

        const div = document.createElement('div');
        const p = document.createElement('p');
        const strong = document.createElement('strong');

        strong.textContent = 'Hello';
        p.appendChild(strong);
        div.appendChild(p);

        assert.equal(
            div.outerHTML,
            '<div><p><strong>Hello</strong></p></div>'
        );
    });

    it('textContent replaces existing children', () => {
        const document = createMinimalDocument();

        const div = document.createElement('div');
        const span = document.createElement('span');

        span.textContent = 'Old';
        div.appendChild(span);

        div.textContent = 'New';

        assert.equal(div.outerHTML, '<div>New</div>');
    });
});