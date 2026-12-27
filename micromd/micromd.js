/**
 * MicroMD: a deliberately small, DOM-only Markdown renderer.
 * @module micromd
 */

/** @typedef {Document | { createElement(tag: string): any, createTextNode(text: string): any, createDocumentFragment(): any }} DocumentLike */
/** @typedef {{ appendChild(node: any): any, replaceChildren(...nodes: any[]): void, setAttribute(name: string, value: string): void, ownerDocument?: DocumentLike }} ElementLike */


/**
 * Render a Markdown string into an existing parent element.
 * Existing children are replaced. No HTML strings are parsed or assigned.
 *
 * @param {string} markdown
 * @param {ElementLike & { ownerDocument?: DocumentLike, textContent?: string }} parent
 * @param {DocumentLike} [documentRef]
 * @returns {ElementLike} The parent element.
 */
export function renderMarkdown(markdown, parent, documentRef = parent.ownerDocument) {
    if (!parent || typeof parent.appendChild !== 'function' || typeof parent.replaceChildren !== 'function') throw new TypeError('A DOM parent element is required.');
    if (!documentRef || typeof documentRef.createElement !== 'function' || typeof documentRef.createTextNode !== 'function') throw new TypeError('A document with createElement and createTextNode is required.');

    const lines = markdown.replace(/\r\n?/g, '\n').split('\n');

    const fragment = documentRef.createDocumentFragment();
    renderBlocks(lines, fragment, documentRef);
    parent.replaceChildren(fragment);
    return parent;
}

function element(doc, parent, tag, text) {
    const node = doc.createElement(tag);
    if (text !== undefined) node.appendChild(doc.createTextNode(text));
    parent.appendChild(node);
    return node;
}

function appendText(doc, parent, text) {
    if (text) parent.appendChild(doc.createTextNode(text));
}

function isBlank(line) { return /^\s*$/.test(line); }
function isFence(line) { return /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line); }
function isHr(line) { return /^ {0,3}(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/.test(line); }
function isHeading(line) { return /^ {0,3}(#{1,6})[ \t]+(.+?)\s*#*\s*$/.exec(line); }
function isQuote(line) { return /^ {0,3}> ?(.*)$/.exec(line); }
function isList(line) { return /^(\s*)([-+*]|\d+\.)[ \t]+(.*)$/.exec(line); }
function isSpecial(line) { return !!(isFence(line) || isHr(line) || isHeading(line) || isQuote(line) || isList(line)); }

function renderBlocks(lines, parent, doc) {
    let i = 0;
    while (i < lines.length) {
        const line = lines[i];
        if (isBlank(line)) { i++; continue; }

        const fence = isFence(line);
        if (fence) {
            const marker = fence[1];
            const close = new RegExp('^ {0,3}' + marker[0] + '{' + marker.length + ',}\\s*$');
            const body = [];
            i++;
            while (i < lines.length && !close.test(lines[i])) body.push(lines[i++]);
            if (i < lines.length) i++;
            renderCodeBlock(body.join('\n'), fence[2].trim().split(/\s+/)[0] || '', parent, doc);
            continue;
        }

        if (isHr(line)) { element(doc, parent, 'hr'); i++; continue; }

        const heading = isHeading(line);
        if (heading) {
            renderInline(heading[2], element(doc, parent, 'h' + heading[1].length), doc);
            i++;
            continue;
        }

        if (/^(?: {4}|\t)/.test(line)) {
            const body = [];
            while (i < lines.length && (/^(?: {4}|\t)/.test(lines[i]) || isBlank(lines[i]))) {
                body.push(isBlank(lines[i]) ? '' : lines[i].replace(/^(?: {4}|\t)/, ''));
                i++;
            }
            while (body.length && body[body.length - 1] === '') body.pop();
            renderCodeBlock(body.join('\n'), '', parent, doc);
            continue;
        }

        if (isQuote(line)) {
            const quoteLines = [];
            while (i < lines.length) {
                const match = isQuote(lines[i]);
                if (match) { quoteLines.push(match[1]); i++; }
                else if (isBlank(lines[i])) { quoteLines.push(''); i++; }
                else break;
            }
            while (quoteLines.length && quoteLines[quoteLines.length - 1] === '') quoteLines.pop();
            renderBlocks(quoteLines, element(doc, parent, 'blockquote'), doc);
            continue;
        }

        if (isList(line)) {
            i = renderList(lines, i, parent, doc, isList(line)[1].length);
            continue;
        }

        const paragraph = [line.trim()];
        i++;
        while (i < lines.length && !isBlank(lines[i]) && !isSpecial(lines[i]) && !/^(?: {4}|\t)/.test(lines[i])) { paragraph.push(lines[i].trim()); i++; }
        const p = element(doc, parent, 'p');
        renderInline(paragraph.join('\n'), p, doc);
    }
}

function renderCodeBlock(code, language, parent, doc) {
    const wrapper = element(doc, parent, 'div');
    wrapper.setAttribute('class', 'micromd-code');
    if (language) {
        const label = element(doc, wrapper, 'span', language);
        label.setAttribute('class', 'micromd-code-language');
    }
    const pre = element(doc, wrapper, 'pre');
    const codeElement = element(doc, pre, 'code');
    codeElement.setAttribute('class', 'micromd-code-block');
    appendText(doc, codeElement, code);
}

/**
 * Parse a list using indentation as the nesting boundary.
 * @returns {number} First unconsumed line index.
 */
function renderList(lines, start, parent, doc, baseIndent) {
    const first = isList(lines[start]);
    const ordered = /^\d/.test(first[2]);
    const list = element(doc, parent, ordered ? 'ol' : 'ul');
    if (ordered) {
        const startNumber = parseInt(first[2], 10);
        if (startNumber !== 1) list.setAttribute('start', String(startNumber));
    }

    let lastItem = null;
    let i = start;
    while (i < lines.length) {
        const match = isList(lines[i]);
        if (!match) break;
        const indent = match[1].replace(/\t/g, '    ').length;
        if (indent < baseIndent) break;
        if (indent > baseIndent) {
            // A nested list belongs to the preceding item.
            if (!lastItem) { i++; continue; }
            const nestedIndent = indent;
            const nestedLines = [];
            while (i < lines.length) {
                const next = isList(lines[i]);
                if (next && next[1].replace(/\t/g, '    ').length >= nestedIndent) { nestedLines.push(lines[i].slice(nestedIndent)); i++; continue; }
                if (isBlank(lines[i])) { nestedLines.push(''); i++; continue; }
                break;
            }
            renderBlocks(nestedLines, lastItem, doc);
            continue;
        }
        if (/^\d/.test(match[2]) !== ordered) break;
        const li = element(doc, list, 'li');
        lastItem = li;
        renderInline(match[3], li, doc);
        i++;
        // Blank lines are tolerated between items; indented continuation lines are handled as nested content.
        while (i < lines.length && isBlank(lines[i])) {
            if (i + 1 < lines.length && isList(lines[i + 1]) && isList(lines[i + 1])[1].replace(/\t/g, '    ').length === baseIndent) { i++; break; }
            if (i + 1 >= lines.length || !isList(lines[i + 1]) || isList(lines[i + 1])[1].replace(/\t/g, '    ').length <= baseIndent) break;
            i++;
        }
    }
    return i;
}

function renderInline(source, parent, doc) {
    // Deliberately small scanner: code spans are opaque; emphasis is recognized only when closed.
    let i = 0;
    let plain = '';
    const flush = () => { appendText(doc, parent, plain); plain = ''; };
    while (i < source.length) {
        if (source[i] === '`') {
            let count = 1;
            while (source[i + count] === '`') count++;
            const delimiter = '`'.repeat(count);
            const end = source.indexOf(delimiter, i + count);
            if (end !== -1) {
                flush();
                const value = source.slice(i + count, end).replace(/\n/g, ' ').replace(/^ (.*) $/, '$1');
                element(doc, parent, 'code', value);
                i = end + count;
                continue;
            }
        }

        let matched = false;
        for (const [delimiter, tag] of [['***', 'both'], ['**', 'strong'], ['*', 'em']]) {
            if (!source.startsWith(delimiter, i)) continue;
            const end = source.indexOf(delimiter, i + delimiter.length);
            if (end <= i + delimiter.length) continue;
            const content = source.slice(i + delimiter.length, end);
            if (!content || /^\s|\s$/.test(content)) continue;
            flush();
            if (tag === 'both') {
                const em = element(doc, parent, 'em');
                renderInline(content, element(doc, em, 'strong'), doc);
            } else renderInline(content, element(doc, parent, tag), doc);
            i = end + delimiter.length;
            matched = true;
            break;
        }
        if (matched) continue;

        // Unsupported links, images and raw HTML stay literal text.
        plain += source[i++];
    }
    flush();
}