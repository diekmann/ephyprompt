import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { renderMarkdown } from './micromd.js';

// Small DOM mock. MicroMD intentionally needs only elements and text nodes.
class MockText {
    constructor(text) {
        this.nodeType = 3;
        this.textContent = String(text);
        this.parentNode = null;
    }

    get outerHTML() {
        return MockElement.escapeHTML(this.textContent);
    }
}

class MockFragment {
    constructor(ownerDocument) {
        this.nodeType = 11;
        this.ownerDocument = ownerDocument;
        this.children = [];
        this.parentNode = null;
    }

    appendChild(child) {
        if (child.parentNode) {
            child.parentNode.removeChild(child);
        }
        this.children.push(child);
        child.parentNode = this;
        return child;
    }

    removeChild(child) {
        const index = this.children.indexOf(child);
        if (index >= 0) {
            this.children.splice(index, 1);
        }
        child.parentNode = null;
        return child;
    }
}

class MockElement {
    constructor(tag, ownerDocument) {
        this.nodeType = 1;
        this.tagName = tag.toUpperCase();
        this.ownerDocument = ownerDocument;
        this.attributes = new Map();
        this.children = [];
        this.parentNode = null;
    }

    setAttribute(name, value) {
        this.attributes.set(name, String(value));
    }

    appendChild(child) {
        // Like the real DOM: inserting a DocumentFragment inserts its children.
        if (child.nodeType === 11) {
            for (const node of [...child.children]) { // Copy, because moving each node mutates child.children.
                this.appendChild(node);
            }
            return child;
        }
        if (child.parentNode) {
            child.parentNode.removeChild(child);
        }
        this.children.push(child);
        child.parentNode = this;
        return child;
    }

    removeChild(child) {
        const index = this.children.indexOf(child);
        if (index >= 0) {
            this.children.splice(index, 1);
        }
        child.parentNode = null;
        return child;
    }

    replaceChildren(...nodes) {
        while (this.firstChild) {
            this.removeChild(this.firstChild);
        }
        for (const node of nodes) {
            this.appendChild(node);
        }
    }

    get firstChild() {
        return this.children[0] ?? null;
    }

    get textContent() {
        return this.children.map(child => child.textContent).join('');
    }

    get innerHTML() {
        return this.children.map(child => child.outerHTML).join('');
    }

    get outerHTML() {
        const attrs = [...this.attributes].map(([name, value]) => ` ${name}="${MockElement.escapeHTML(value)}"`).join('');
        return `<${this.tagName.toLowerCase()}${attrs}>${this.innerHTML}</${this.tagName.toLowerCase()}>`;
    }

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
    const document = {
        createElement(tag) {
            return new MockElement(tag, document);
        },
        createTextNode(text) {
            return new MockText(text);
        },
        createDocumentFragment() {
            return new MockFragment(document);
        }
    };
    return document;
}

function renderHTML(markdown) {
    const document = createMinimalDocument();
    const parent = document.createElement('div');
    renderMarkdown(markdown, parent, document);
    return parent.innerHTML;
}

describe('MicroMD block syntax', () => {
    const cases = [
        ['heading levels',
            '# One\n## Two\n###### Six',
            '<h1>One</h1><h2>Two</h2><h6>Six</h6>'
        ],
        ['inline formatting in heading',
            '# A **bold** title',
            '<h1>A <strong>bold</strong> title</h1>'
        ],
        ['paragraphs and joined lines',
            'First line\ncontinues.\n\nSecond paragraph.',
            '<p>First line\ncontinues.</p><p>Second paragraph.</p>'
        ],
        ['horizontal rules',
            '***\n\n---\n\n___',
            '<hr></hr><hr></hr><hr></hr>'

        ],
        ['long horizontal rule',
            '---------------',
            '<hr></hr>'
        ],
        ['blockquote',
            '> A quotation.',
            '<blockquote><p>A quotation.</p></blockquote>'
        ],
        ['blockquote with paragraphs',
            '> First.\n>\n> Second.',
            '<blockquote><p>First.</p><p>Second.</p></blockquote>'
        ],
        ['inline formatting in blockquote',
            '> A **bold** quote.',
            '<blockquote><p>A <strong>bold</strong> quote.</p></blockquote>'
        ],
        ['unordered list',
            '- One\n- Two',
            '<ul><li>One</li><li>Two</li></ul>'
        ],
        ['unordered list markers',
            '+ One\n* Two',
            '<ul><li>One</li><li>Two</li></ul>'
        ],
        ['ordered list',
            '1. One\n2. Two',
            '<ol><li>One</li><li>Two</li></ol>'
        ],
        ['ordered list custom start',
            '8. foo\n9. bar',
            '<ol start="8"><li>foo</li><li>bar</li></ol>'
        ],
        ['ordered list ignores item numbers',
            '1. One\n2. Two\n4. Three',
            '<ol><li>One</li><li>Two</li><li>Three</li></ol>'
        ],
        ['nested list',
            '- Parent\n    - Child\n    - Another child\n- Sibling',
            '<ul><li>Parent<ul><li>Child</li><li>Another child</li></ul></li><li>Sibling</li></ul>'
        ],
        ['nested ordered list inside unordered list',
            '- One\n- Two\n    1. Twenty One\n    2. Twenty Two\n- Three',
            '<ul><li>One</li><li>Two<ol><li>Twenty One</li><li>Twenty Two</li></ol></li><li>Three</li></ul>'
        ],
        ['inline formatting in list item',
            '- A **bold** item',
            '<ul><li>A <strong>bold</strong> item</li></ul>'
        ],
        ['fenced code',
            '```js\nconst x = 1;\n```',
            '<div class="micromd-code"><span class="micromd-code-language">js</span><pre><code class="micromd-code-block">const x = 1;</code></pre></div>'
        ],
        ['fenced code without language',
            '```\n<hello>\n```',
            '<div class="micromd-code"><pre><code class="micromd-code-block">&lt;hello&gt;</code></pre></div>'
        ],
        ['indented code',
            '    const x = 1;',
            '<div class="micromd-code"><pre><code class="micromd-code-block">const x = 1;</code></pre></div>'
        ],
        ['code block keeps markdown literal',
            '```\n# Not a heading\n**not bold**\n```',
            '<div class="micromd-code"><pre><code class="micromd-code-block"># Not a heading\n**not bold**</code></pre></div>'
        ],
    ];
    for (const [name, markdown, expected] of cases) {
        it(name, () => assert.equal(renderHTML(markdown), expected));
    }
});

describe('MicroMD inline syntax', () => {
    const cases = [
        ['bold asterisks',
            'A **bold** word.',
            '<p>A <strong>bold</strong> word.</p>'
        ],
        ['underscores stay literal (bold)',
            'A __bold__ word.',
            '<p>A __bold__ word.</p>'
        ],
        ['snake_case stays literal',
            'A snake_case_word here.',
            '<p>A snake_case_word here.</p>'
        ],
        ['italic asterisks',
            'A *soft* word.',
            '<p>A <em>soft</em> word.</p>'
        ],
        // TODO: strikethrough
        ['underscores stay literal (italic)',
            'A _soft_ word.',
            '<p>A _soft_ word.</p>'
        ],
        ['bold and italic',
            '***Important***',
            '<p><em><strong>Important</strong></em></p>'
        ],
        ['inline code',
            'Use `const x = 1` here.',
            '<p>Use <code>const x = 1</code> here.</p>'
        ],
        ['code keeps markup literal',
            '`<img src=x onerror=alert(1)>`',
            '<p><code>&lt;img src=x onerror=alert(1)&gt;</code></p>'
        ],
        ['unclosed emphasis stays literal',
            'This is **unfinished',
            '<p>This is **unfinished</p>'
        ],
        ['unclosed code stays literal',
            'This is `unfinished',
            '<p>This is `unfinished</p>'
        ],
        ['bare URL stays literal',
            'Visit https://example.com/page.',
            '<p>Visit https://example.com/page.</p>'
        ],
        ['link and image stay literal for privacy',
            'a [link](http://exampl.com) and ![image](http://example.com/image.jpg)',
            '<p>a [link](http://exampl.com) and ![image](http://example.com/image.jpg)</p>'
        ],
        // TODO: potential bugs: Markdown escape characters
        // TODO: render backticks insisde inline code blocks, e.g, ` ```css ` should just show an escaped start of a CSS code block.
        // TODO: Bold code: *`code/*comment*/`* should render the inner code correctly.
    ];
    for (const [name, markdown, expected] of cases) {
        it(name, () => assert.equal(renderHTML(markdown), expected));
    }
});

describe('MicroMD safety and streaming behavior', () => {
    it('does not interpret raw HTML', () => {
        assert.equal(
            renderHTML('<script>alert(1)</script>'),
            '<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>'
        );
    });

    it('does not create links or images', () => {
        assert.equal(
            renderHTML('[label](https://example.com) ![alt](image.png)'),
            '<p>[label](https://example.com) ![alt](image.png)</p>'
        );
    });

    it('escapes text through text nodes', () => {
        assert.equal(
            renderHTML('A & B < C > D'),
            '<p>A &amp; B &lt; C &gt; D</p>'
        );
    });

    it('renders incomplete chunks verbatim when delimiters are not closed', () => {
        assert.equal(
            renderHTML('Text **bold\n```js\nunfinished'),
            '<p>Text **bold</p><div class="micromd-code"><span class="micromd-code-language">js</span><pre><code class="micromd-code-block">unfinished</code></pre></div>'
        );
    });

    it('replaces previous content on every render', () => {
        const document = createMinimalDocument();
        const parent = document.createElement('div');
        renderMarkdown('Old', parent, document);
        renderMarkdown('New', parent, document);
        assert.equal(parent.innerHTML, '<p>New</p>');
    });
});