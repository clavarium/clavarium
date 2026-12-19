/* THE CHAT BESIDE A FILE (web/chatdock.js, 18-12): the chat itself is moved into the file's window and put back where
   it was -- the same node, never a copy; the last words of its AI on one line; when a file takes the chat with it.
   Stand-in nodes: only what the DOM does that chatdock.js uses. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const box = {};
vm.runInNewContext(readFileSync(new URL('../web/chatdock.js', import.meta.url), 'utf8'), box);
const { dock, lastReply, wanted } = box.clavariumDock;

class Node {
    constructor(name, { cls = '', attrs = {}, text = '' } = {}) { this.name = name; this.cls = cls.split(' ').filter(Boolean); this.attrs = attrs; this.text = text; this.children = []; this.parentNode = null; }
    get nodeType() { return 1; }
    get tagName() { return this.name.toUpperCase(); }
    /* Its own text first, as a text node, then its elements. */
    get childNodes() { return [...(this.text ? [{ nodeType: 3, data: this.text }] : []), ...this.children]; }
    get nextSibling() { const p = this.parentNode; if (!p) return null; return p.children[p.children.indexOf(this) + 1] ?? null; }
    get textContent() { return this.text + this.children.map((c) => c.textContent).join(''); }
    remove() { if (this.parentNode) this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1); this.parentNode = null; }
    appendChild(n) { n.remove(); n.parentNode = this; this.children.push(n); return n; }
    insertBefore(n, ref) { if (!ref) return this.appendChild(n); n.remove(); n.parentNode = this; this.children.splice(this.children.indexOf(ref), 0, n); return n; }
    contains(n) { for (let x = n; x; x = x.parentNode) if (x === this) return true; return false; }
    /* Only the selectors chatdock.js asks: a list of classes, and `button:not(.a-class)`. */
    matches(sel) {
        return sel.split(',').map((s) => s.trim()).some((s) => {
            if (s.startsWith('.')) return this.cls.includes(s.slice(1));
            const not = /^(\w+):not\(\.([\w-]+)\)$/.exec(s);
            return not ? this.name === not[1] && !this.cls.includes(not[2]) : this.name === s;
        });
    }
    querySelectorAll(sel) {
        const m = /^\.([\w-]+)\[data-from="(\w+)"\]$/.exec(sel); const out = [];
        const walk = (n) => { for (const c of n.children) { if (c.cls.includes(m[1]) && c.attrs['data-from'] === m[2]) out.push(c); walk(c); } };
        walk(this); return out;
    }
}
const el = (name, o, ...kids) => { const n = new Node(name, o); for (const k of kids) n.appendChild(k); return n; };

/* The page: #simple with its chat first, the line that offers to turn it on after it; the window with its slot. */
function page() {
    const chat = el('div', { attrs: { id: 'simple-thread' } }, el('textarea', { cls: 'parley-box', text: 'a draft' }));
    const after = el('div', { attrs: { id: 'chat-turn' } });
    const simple = el('div', { attrs: { id: 'simple' } }, chat, after, el('div', { attrs: { id: 'simple-plain' } }));
    const slot = el('div', { attrs: { id: 'viewer-chat' } }, el('button', { attrs: { id: 'viewer-last' } }));
    return { chat, after, simple, slot };
}

test('moved, not copied: the very node, its draft with it; put back before the same sibling', () => {
    const { chat, after, simple, slot } = page();
    const draft = chat.children[0];
    const undock = dock(chat, slot);
    assert.equal(typeof undock, 'function');
    assert.equal(chat.parentNode, slot, 'in the window');
    assert.equal(slot.children.at(-1), chat, 'after its last-words line');
    assert.equal(simple.children.includes(chat), false, 'nowhere else: one chat on the page');
    assert.equal(chat.children[0], draft, 'the same draft');
    assert.equal(undock(), true);
    assert.equal(chat.parentNode, simple);
    assert.equal(chat.nextSibling, after, 'exactly where it was');
    assert.equal(simple.children.indexOf(chat), 0);
    assert.equal(undock(), false, 'once');
    assert.equal(simple.children.indexOf(chat), 0);
});

test('its sibling gone meanwhile: put back last of the same parent; nothing to move, nothing done', () => {
    const { chat, after, simple, slot } = page();
    const undock = dock(chat, slot);
    after.remove();
    undock();
    assert.equal(chat.parentNode, simple);
    assert.equal(simple.children.at(-1), chat);
    assert.equal(dock(chat, simple), null, 'already there');
    assert.equal(dock(el('div'), slot), null, 'a node on no page');
    assert.equal(dock(chat, null), null);
    assert.equal(dock(simple, chat), null, 'never into itself');
});

/* A browser moves a node and forgets how far everything in it was scrolled; shown or folded away (upright), it scrolls
   or does not. The stand-in does the same. */
class Scroller extends Node {
    constructor(name, o, { height = 2000, client = 400, top = 0 } = {}) { super(name, o); this.scrollHeight = height; this.client = client; this.at = top; }
    get clientHeight() { for (let x = this.parentNode; x; x = x.parentNode) if (x.folded) return 0; return this.client; }
    get scrollTop() { return this.at; }
    set scrollTop(v) { this.at = this.clientHeight > 0 ? Math.max(0, Math.min(v, this.scrollHeight - this.clientHeight)) : 0; }
}
function forget(n) { if (n instanceof Scroller) n.at = 0; for (const c of n.children) forget(c); }
const moving = (n) => { const ap = n.appendChild.bind(n); const ib = n.insertBefore.bind(n); n.appendChild = (x) => { forget(x); return ap(x); }; n.insertBefore = (x, r) => { forget(x); return ib(x, r); }; return n; };

test('#652: put back, the chat where it was read -- not at its top; at its newest when it was there, what came meanwhile included', () => {
    const { chat, simple, slot } = page();
    moving(simple); moving(slot);
    const thread = new Scroller('div', { cls: 'parley-thread' }, { top: 900 });
    chat.appendChild(thread);
    /* Folded away in the window (upright): it cannot scroll there; back, where it was. */
    slot.folded = true;
    let undock = dock(chat, slot);
    assert.equal(thread.scrollTop, 0, 'folded away');
    undock();
    assert.equal(thread.scrollTop, 900);
    /* Shown in the window (wide): given there too; scrolled there by the reader, back where it was left. */
    slot.folded = false;
    undock = dock(chat, slot);
    assert.equal(thread.scrollTop, 900, 'in the window, where it was read');
    thread.scrollTop = 300;
    undock();
    assert.equal(thread.scrollTop, 300);
    /* At its newest, and news came while the file was open: at the newest still. */
    thread.scrollTop = 1600;
    slot.folded = true;
    undock = dock(chat, slot);
    thread.scrollHeight = 2600;
    undock();
    assert.equal(thread.scrollTop, 2200);
});

test('the last words of its AI, on one line: its name, time and buttons left out', () => {
    const root = el('div', {},
        el('div', { cls: 'parley-said', attrs: { 'data-from': 'agent' } }, el('p', { cls: 'parley-text', text: 'First.' })),
        el('div', { cls: 'parley-said', attrs: { 'data-from': 'person' } }, el('p', { cls: 'parley-text', text: 'Mine.' })),
        el('div', { cls: 'parley-said', attrs: { 'data-from': 'agent' } },
            el('div', { cls: 'parley-who', text: 'Assistant 10:02' }),
            el('div', { cls: 'parley-md' }, el('p', { text: 'Noted:\n  the ' }, el('strong', { text: 'margin' })), el('p', { text: 'is too long.' })),
            el('button', { cls: 'parley-react-open', text: 'React' }),
            el('span', { cls: 'parley-time', text: '10:02' })),
        el('div', { cls: 'parley-said', attrs: { 'data-from': 'person' } }, el('p', { cls: 'parley-text', text: 'After.' })));
    assert.equal(lastReply(root), 'Noted: the margin is too long.', 'two paragraphs, two words apart');
    assert.doesNotMatch(lastReply(root), /Assistant|React|10:02|Mine|After/);
    const long = el('div', {}, el('div', { cls: 'parley-said', attrs: { 'data-from': 'agent' } }, el('p', { text: 'x'.repeat(500) })));
    assert.equal(lastReply(long, 20), `${'x'.repeat(19)}…`);
    assert.equal(lastReply(el('div')), '', 'none yet');
    assert.equal(lastReply(null), '');
});

test('a chip it cites (a list, a mail) is read by its name in the last words; its other buttons are not (18-12)', () => {
    const root = el('div', {}, el('div', { cls: 'parley-said', attrs: { 'data-from': 'agent' } },
        el('div', { cls: 'parley-md' }, el('p', { text: 'Here: ' }, el('button', { cls: 'parley-refchip', text: 'Lots' }), el('span', { text: ', or ' }), el('button', { cls: 'parley-refchip', text: 'Priorities' }), el('span', { text: '.' }))),
        el('button', { cls: 'parley-react-open', text: 'React' })));
    assert.equal(lastReply(root), 'Here: Lots, or Priorities.');
});

test('a path it links (a file it opens) is read as text in the last words (#662)', () => {
    const root = el('div', {}, el('div', { cls: 'parley-said', attrs: { 'data-from': 'agent' } },
        el('div', { cls: 'parley-md' }, el('p', { text: 'The page is ' }, el('button', { cls: 'parley-pathlink', text: '/work/page.html' }), el('span', { text: '.' }))),
        el('button', { cls: 'parley-react-open', text: 'React' })));
    assert.equal(lastReply(root), 'The page is /work/page.html.');
});

test('which files take the chat with them: its chat on, from its conversation, not a mail sheet nor a room\'s file', () => {
    assert.equal(wanted({ chatOn: true }), true);
    assert.equal(wanted({ chatOn: false }), false, 'its chat off: the window as before');
    assert.equal(wanted({ chatOn: true, mail: true }), false, 'a mail: its sheet beside the thread already');
    assert.equal(wanted({ chatOn: true, room: true }), false, 'a room\'s file: not this chat\'s');
    assert.equal(wanted({ chatOn: true, elsewhere: true }), false, 'from its Lists or its settings');
    assert.equal(wanted(), false);
});

test('the page loads it before app.js, and the server serves it', () => {
    const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
    assert.ok(html.indexOf('<script src="/chatdock.js"></script>') > 0 && html.indexOf('<script src="/chatdock.js"></script>') < html.indexOf('<script src="/app.js"></script>'));
    assert.match(readFileSync(new URL('../server/main.mjs', import.meta.url), 'utf8'), /'\/chatdock\.js': \['web\/chatdock\.js', 'text\/javascript; charset=utf-8'\]/);
});
