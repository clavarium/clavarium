/* THE KIT (web/kit.js): one implementation per gesture. Its pure parts (states, colours) read directly;
   its pieces drawn on a small stand-in for the page's document (no browser here); and the page
   checked to load it and to draw a conversation with it, nowhere by hand. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FILES } from '../server/main.mjs';

const web = (name) => readFileSync(new URL(`../web/${name}`, import.meta.url), 'utf8');

/* Just enough of a document for the kit: elements with classes, data, attributes, children, events. */
class Node {
    constructor(tag) { this.tagName = tag.toUpperCase(); this.children = []; this.attributes = {}; this.dataset = {}; this.className = ''; this.listeners = {}; this.style = { props: {}, setProperty(k, v) { this.props[k] = v; } }; this.parent = null; this.text = ''; }
    set textContent(v) { this.children = []; this.text = String(v); }
    get textContent() { return this.text + this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join(''); }
    append(...kids) { for (const k of kids) { if (k && typeof k === 'object') k.parent = this; this.children.push(k); } }
    prepend(...kids) { for (const k of kids.reverse()) { if (k && typeof k === 'object') k.parent = this; this.children.unshift(k); } }
    replaceChildren(...kids) { this.children = []; this.text = ''; this.append(...kids); }
    setAttribute(k, v) { this.attributes[k] = String(v); }
    getAttribute(k) { return this.attributes[k] ?? null; }
    removeAttribute(k) { delete this.attributes[k]; }
    addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
    click() { const e = { type: 'click', target: this }; for (let n = this; n; n = n.parent) for (const fn of n.listeners?.click ?? []) fn(e); }
    get isConnected() { return Boolean(this.parent); }
    replaceWith(other) { const i = this.parent.children.indexOf(this); other.parent = this.parent; this.parent.children[i] = other; this.parent = null; }
    focus() { globalThis.document.activeElement = this; }
    get classes() { return this.className.split(/\s+/).filter(Boolean); }
    all(pred, out = []) { for (const c of this.children) if (typeof c === 'object') { if (pred(c)) out.push(c); c.all(pred, out); } return out; }
    find(cls) { return this.all((n) => n.classes.includes(cls))[0] ?? null; }
}
globalThis.document = { createElement: (tag) => new Node(tag), createElementNS: (ns, tag) => new Node(tag), activeElement: null };
const window = {};
/* The switch is Parley's (its kit, served beside it): loaded first, as the page does. */
new Function(readFileSync(new URL('../node_modules/clavarium-parley/ui/parley-kit.js', import.meta.url), 'utf8'))();
new Function('window', web('kit.js'))(window);
const KIT = window.clavariumKit;

test('the states are the list\'s six, worst first; older names say the same states', () => {
    assert.deepEqual(KIT.STATES, ['problem', 'wait', 'work', 'busy', 'ok', 'sleep']);
    for (const s of KIT.STATES) assert.equal(typeof KIT.STATE_WORDS[s], 'string');
    assert.equal(KIT.stateOf('ready'), 'ok');
    assert.equal(KIT.stateOf('waits'), 'wait');
    assert.equal(KIT.stateOf('asleep'), 'sleep');
    assert.equal(KIT.stateOf('busy'), 'busy');
    assert.equal(KIT.stateOf('nonsense'), 'ok');
    /* Every state has its colour in Parley's style (the shared palette), and none written here. */
    const css = readFileSync(new URL('../node_modules/clavarium-parley/ui/parley-ui.css', import.meta.url), 'utf8');
    for (const s of KIT.STATES) if (s !== 'ok') assert.match(css, new RegExp(`\\.parley-state-dot\\[data-state="${s}"\\] \\{[^}]*var\\(--state-`), s);
    assert.doesNotMatch(web('style.css'), /(?<!kit-conv > )\.state-dot\[data-state="[a-z]+"\] \{[^}]*background/, 'no state colour of its own');
});

test('one palette, one meaning per colour: Parley\'s state tokens are this page\'s colours, in both themes; each point >= 3:1', () => {
    const css = readFileSync(new URL('../node_modules/clavarium-parley/ui/parley-ui.css', import.meta.url), 'utf8');
    const style = web('style.css');
    const block = (text, sel) => { const i = text.indexOf(sel); assert.ok(i >= 0, sel); return text.slice(i, text.indexOf('}', i)); };
    const tok = (b, n) => (b.match(new RegExp(`--${n}:\\s*(#[0-9a-f]{6})`)) ?? [])[1];
    const mine = { light: block(style, ':root[data-theme="light"] {'), dark: block(style, ':root {') };
    const theirs = { light: block(css, ':root, .parley[data-theme="light"] {'), dark: block(css, ':root[data-theme="dark"], .parley[data-theme="dark"] {') };
    const MEANS = { ok: 'ok', waits: 'wait', working: 'brass-ink', busy: 'ink2', attention: 'warn', problem: 'danger', off: 'ink2' };
    const lum = (h) => { const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    for (const theme of ['light', 'dark']) {
        for (const [state, own] of Object.entries(MEANS)) {
            const value = tok(theirs[theme], `state-${state}`);
            assert.equal(value, tok(mine[theme], own), `${theme}: --state-${state} is this page's --${own}`);
            for (const bg of ['bg', 'panel', 'bar']) assert.ok(ratio(value, tok(mine[theme], bg)) >= 3, `${theme}: --state-${state} on --${bg}`);
        }
    }
    /* Before app.js says the theme, this page is dark: its dark ones, whatever the system. */
    assert.match(style, /:root:not\(\[data-theme="light"\]\) \{ --state-ok: var\(--ok\); --state-waits: var\(--wait\); --state-working: var\(--brass-ink\);/);
    /* "Waits for you" is blue wherever it is said; connecting and asleep are never the orange of attention. */
    for (const sel of ['.needs-mark {', '#simple-state[data-needs="true"] {', '.kit-chip[data-tone="need"] {']) assert.match(block(style, sel), /var\(--(?:state-waits|wait)\)/, sel);
    assert.doesNotMatch(style, /#state\[data-state="(?:waiting|off|ended|connecting)"\][^{]*\{[^}]*var\(--(?:warn|state-attention|wait|state-waits)\)/);
    assert.doesNotMatch(web('app.js'), /say\([^;]*'waiting'\)/, 'the terminal\'s state words: live, connecting, off, ended, problem');
});

test('a name has its colour, always the same, and its initial', () => {
    assert.equal(KIT.hueOf('Kitchen helper'), KIT.hueOf('Kitchen helper'));
    assert.notEqual(KIT.hueOf('Kitchen helper'), KIT.hueOf('Homework'));
    for (const n of ['a', 'Zoë', '', '日本', '🙂 smile']) { const h = KIT.hueOf(n); assert.ok(Number.isInteger(h) && h >= 0 && h < 360, n); }
    /* The same colour the rooms' members had before the kit (h * 31 + code point, mod 360). */
    let h = 0; for (const ch of 'Homework') h = (h * 31 + ch.codePointAt(0)) >>> 0;
    assert.equal(KIT.hueOf('Homework'), h % 360);
    assert.equal(KIT.initialOf('  kitchen'), 'K');
    assert.equal(KIT.initialOf(''), '?');
    assert.equal(KIT.initialOf(undefined), '?');
    assert.equal(KIT.initialOf('🙂 smile'), '🙂');
});

test('a point says its state, in the one vocabulary', () => {
    const d = KIT.StatusDot({ state: 'waits', label: 'waits for you' });
    assert.ok(d.classes.includes('state-dot'));
    assert.equal(d.dataset.state, 'wait');
    assert.equal(d.getAttribute('title'), 'waits for you'); assert.equal(d.getAttribute('aria-label'), 'waits for you');
    assert.ok(d.classes.includes('parley-state-dot'), 'Parley\'s point');
    assert.equal(KIT.StatusDot({ state: 'connecting' }).dataset.state, 'busy', 'connecting: the machine prepares');
    assert.equal(KIT.StatusDot({ state: 'warn', cls: 'x' }).classes.join(' '), 'parley-state-dot state-dot x');
});

test('a switch is a switch: role, its state, its name, and it turns', () => {
    const seen = [];
    const s = KIT.Switch({ on: false, label: 'Homework in the room', onChange: (v) => seen.push(v) });
    assert.equal(s.getAttribute('role'), 'switch');
    assert.equal(s.getAttribute('aria-checked'), 'false');
    assert.equal(s.getAttribute('aria-label'), 'Homework in the room');
    s.click(); assert.equal(s.getAttribute('aria-checked'), 'true');
    s.click(); assert.deepEqual(seen, [true, false]);
});

test('a segmented choice presses the one chosen, and only it', () => {
    const seen = [];
    const g = KIT.Segmented({ options: [{ value: 'all', label: 'All' }, { value: 'rooms', label: 'Rooms only' }], value: 'all', label: 'Show', onChange: (v) => seen.push(v) });
    assert.equal(g.getAttribute('role'), 'group');
    const [a, b] = g.children;
    assert.deepEqual([a.getAttribute('aria-pressed'), b.getAttribute('aria-pressed')], ['true', 'false']);
    b.click();
    assert.deepEqual([a.getAttribute('aria-pressed'), b.getAttribute('aria-pressed')], ['false', 'true']);
    assert.deepEqual(seen, ['rooms']);
    assert.ok(g.classes.includes('parley-seg') && g.classes.includes('kit-seg'), 'Parley\'s, with the page\'s class');
    assert.equal(b.dataset?.value ?? b.getAttribute('data-value'), 'rooms');
});

test('a group of the page taken over: its buttons, its key; set() presses one; the page\'s groups all go through the kit', () => {
    const g = new Node('div'); g.id = 'theme';
    for (const v of ['light', 'dark', 'system']) { const b = new Node('button'); b.setAttribute('data-theme', v); g.append(b); }
    const seg = KIT.Segmented({ element: g, key: 'theme' });
    assert.equal(seg, g); assert.equal(g.id, 'theme'); assert.equal(g.getAttribute('role'), 'group');
    seg.set('system');
    assert.deepEqual(g.children.map((b) => b.getAttribute('aria-pressed')), ['false', 'false', 'true']);
    const app = web('app.js'); const index = web('index.html'); const device = web('device.html');
    assert.match(app, /const segOf = \(g, key\) => \{ if \(!SEGS\.has\(g\)\) SEGS\.set\(g, KIT\.Segmented\(\{ element: g,/);
    assert.match(app, /for \(const g of document\.querySelectorAll\('\.kit-seg'\)\) if \(g\.querySelector\('button'\)\) segOf\(g\);/);
    for (const id of ['theme', 'network', 'hide-on', 'resume-on', 'm-escalate', 'm-dog', 'files-views', 'gitview-layout', 'map-mode', 'manager-mode', 'pressure-way', 'usage-measure', 'usage-span', 'share-by', 'views', 'connexion-provider', 'mailbox-provider', 'newconv-oc-mode'])
        assert.match(index, new RegExp(`id="${id}"[^>]*class="[^"]*\\bparley-seg kit-seg|class="[^"]*\\bparley-seg\\b[^"]*kit-seg[^"]*"[^>]*id="${id}"|id="${id}" class="parley-seg[^"]*kit-seg`), id);
    assert.match(device, /id="files-views" class="parley-seg kit-seg"/);
    assert.doesNotMatch(app, /setAttribute\('aria-pressed', String\(\(b\.dataset\.(?:on|online)/, 'no group pressed by hand');
});

test('a confirmation takes the button\'s place (Parley\'s): Cancel first and focused, then the action; Cancel and Escape put the button back', async () => {
    const host = new Node('div'); const button = new Node('button'); host.append(button);
    let done = 0;
    const { element } = KIT.InlineConfirm(button, { question: 'Remove it?', yes: 'Remove', onYes: () => { done += 1; } });
    assert.equal(host.children[0], element);
    assert.equal(element.getAttribute('role'), 'alertdialog');
    assert.ok(element.classes.includes('kit-confirm') && element.classes.includes('parley-confirm'));
    const [keep, yes] = element.all((n) => n.tagName === 'BUTTON');
    assert.equal(keep.textContent, 'Cancel', 'the way out, one word everywhere');
    assert.equal(document.activeElement, keep);
    assert.ok(yes.classes.includes('danger'));
    yes.click(); await Promise.resolve();
    assert.equal(done, 1);
    keep.click();
    assert.equal(host.children[0], button, 'Cancel: the button back'); assert.equal(document.activeElement, button);
    const again = KIT.InlineConfirm(button, { yes: 'Remove' });
    for (const fn of again.element.listeners.keydown) fn({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
    assert.equal(host.children[0], button, 'Escape: the same');
    keep.click();
    assert.equal(host.children[0], button);
});

const conv = { title: 'Kitchen helper', state: 'wait', stateLabel: 'waits for you', avatar: { name: 'Kitchen helper' }, when: '30 min', last: 'Leek quiche or soup?', now: '', who: 'Chef · OpenCode',
    chips: [{ text: 'asks you', tone: 'need', cls: 'needs-mark' }, { text: '1 wake-up', tone: 'note', cls: 'shared-mark' }, { text: 'Family room', icon: 'room', wide: true }] };
const chipsOf = (card) => card.all((n) => n.classes.includes('kit-chip')).map((n) => n.textContent);

test('one conversation, three sizes: the same avatar, point, name, line and chips; each place its gestures', () => {
    const row = KIT.ConvCard(conv, { size: 'row', cls: 'item' });
    const card = KIT.ConvCard(conv, { size: 'card', cls: 'conv-card' });
    const member = KIT.ConvCard(conv, { size: 'member', cls: 'salon-member-row', actions: [KIT.Switch({ label: 'in the room' })] });
    for (const [el, tag] of [[row, 'BUTTON'], [card, 'BUTTON'], [member, 'DIV']]) {
        assert.equal(el.tagName, tag);
        assert.ok(el.classes.includes('kit-conv'));
        /* The page's rules and tests find the point right under the row, the name in its only <b>. */
        const dot = el.children.find((c) => c.classes.includes('state-dot'));
        assert.equal(dot.dataset.state, 'wait');
        assert.equal(el.find('kit-av').textContent, 'K');
        assert.deepEqual(el.all((n) => n.tagName === 'B').map((b) => b.textContent), ['Kitchen helper']);
    }
    assert.ok(row.classes.includes('item'));
    assert.equal(row.find('when').textContent, '30 min');
    assert.equal(row.find('last').textContent, 'Leek quiche or soup?');
    /* Its room is said on a card; a member says only what waits for you. */
    assert.deepEqual(chipsOf(row), ['asks you', '1 wake-up']);
    assert.deepEqual(chipsOf(card), ['asks you', '1 wake-up', 'Family room']);
    assert.deepEqual(chipsOf(member), ['asks you']);
    /* A card leaves its tool to the details (06-11, the owner's tablet); a member keeps it. */
    assert.equal(card.find('kit-conv-now'), null);
    assert.equal(member.find('kit-conv-now').textContent, 'Chef · OpenCode');
    assert.equal(member.find('kit-conv-acts').children[0].getAttribute('role'), 'switch');
    /* Nothing to say: no empty line, no empty chips. */
    const quiet = KIT.ConvCard({ title: 'Homework', state: 'ok' }, { size: 'row' });
    assert.equal(quiet.find('kit-chips'), null);
    assert.equal(quiet.find('when'), null);
    let opened = 0; const open = KIT.ConvCard({ title: 'x' }, { size: 'card', onOpen: () => { opened += 1; } }); open.click(); assert.equal(opened, 1);
});

test('the pages load the kit before app.js, the server serves it, and app.js draws a conversation only with it', () => {
    assert.deepEqual(FILES['/kit.js'], ['web/kit.js', 'text/javascript; charset=utf-8']);
    for (const [page, kit, app] of [['index.html', '<script src="/kit.js">', '<script src="/app.js">'], ['device.html', '<script src="kit.js">', '<script src="app.js">']]) {
        const html = web(page);
        assert.ok(html.includes(kit), page);
        assert.ok(html.indexOf(kit) < html.indexOf(app), `${page}: the kit first`);
        const parley = page === 'index.html' ? '<script src="/vendor/parley-kit.js">' : '<script src="vendor/parley-kit.js">';
        assert.ok(html.includes(parley) && html.indexOf(parley) < html.indexOf(kit), `${page}: Parley's kit before it (its switch)`);
    }
    assert.match(FILES['/vendor/parley-kit.js'][0], /clavarium-parley[\\/]ui[\\/]parley-kit\.js$/);
    const app = web('app.js');
    for (const size of ['row', 'card', 'member']) assert.match(app, new RegExp(`KIT\\.ConvCard\\([^\\n]*size: '${size}'`), size);
    /* The hand-drawn copies are gone: the old card's plate and picture, the members' avatar, their switch. */
    assert.doesNotMatch(app, /conv-card-plate|conv-card-art|salon-av|'salon-switch'|className = 'state-dot'/);
    assert.match(app, /const statePoint = \(state\) => KIT\.StatusDot\(/);
});

test('steps: the done ones ticked, the one at hand marked, and where it is', () => {
    const f = KIT.StepFlow({ steps: ['Kind', 'Set up', 'Created'], at: 1, label: 'Steps' });
    const items = f.all((n) => n.tagName === 'LI');
    assert.equal(items.length, 3);
    assert.ok(items[0].classes.includes('done'));
    assert.equal(items[0].find('kit-step-n').textContent, '✓');
    assert.equal(items[1].getAttribute('aria-current'), 'step');
    assert.equal(items[2].getAttribute('aria-current'), null);
    assert.equal(f.find('kit-steps-count').textContent, '2 / 3');
    const end = KIT.StepFlow({ steps: ['Kind', 'Set up', 'Created'], at: 3 });
    assert.equal(end.all((n) => n.classes.includes('done')).length, 3);
    assert.equal(end.find('kit-steps-count').textContent, '3 / 3');
});

test('a key: its keys to choose, "+ New key…" opens a name in place, made and chosen', async () => {
    const made = [];
    const p = KIT.SecretPicker({ ids: { select: 'k', add: 'k-new', row: 'k-make', name: 'k-name', go: 'k-go' }, keys: [{ value: 'a', label: 'a (used by site)' }], none: 'No key yet', suggest: () => 'site',
        onMake: async (name) => { made.push(name); p.set([{ value: 'a' }, { value: name }], name); } });
    const byId = (id) => p.all((n) => n.id === id)[0];
    assert.equal(byId('k').children.length, 1);
    assert.equal(byId('k-make').hidden, true);
    byId('k-new').click();
    assert.equal(byId('k-make').hidden, false);
    assert.equal(byId('k-name').value, 'site');
    byId('k-go').click(); await new Promise((ok) => setTimeout(ok, 0));
    assert.deepEqual(made, ['site']);
    assert.equal(byId('k').value, 'site');
    assert.equal(byId('k-make').hidden, true);
    p.set([]);
    assert.equal(byId('k').children[0].textContent, 'No key yet');
});

test('new asset: one box -- its kinds, a form, one ending; its context on top', () => {
    const kinds = [{ kind: 'folder', label: 'Folder' }, { kind: 'git', label: 'Git repository' }];
    const seen = [];
    const there = new Node('div');
    const choose = KIT.NewAsset({ kinds, existing: there, context: { line: 'Will be attached to Homework' }, onKind: (k) => seen.push(k) });
    assert.equal(choose.dataset.step, 'kind');
    assert.equal(choose.find('kit-na-context').textContent, 'Will be attached to Homework');
    assert.ok(choose.children.includes(there), 'what is there already, in the box');
    const buttons = choose.find('as-kinds').children;
    assert.deepEqual(buttons.map((b) => b.dataset.kind), ['folder', 'git']);
    buttons[1].click(); assert.deepEqual(seen, ['git']);
    assert.equal(choose.all((n) => n.getAttribute('aria-current') === 'step')[0].textContent, '1Kind');
    const form = new Node('div');
    const filling = KIT.NewAsset({ kinds, kind: 'folder', form: () => form, context: { line: 'x', level: { options: [{ value: 'read' }, { value: 'write' }], value: 'write' } } });
    assert.equal(filling.dataset.step, 'form');
    assert.ok(filling.children.includes(form));
    assert.ok(filling.find('kit-seg'), 'the level, chosen in the context line');
    assert.equal(filling.find('kit-steps-count').textContent, '2 / 3');
    const ends = [];
    const done = KIT.NewAsset({ kinds, kind: 'folder', made: { said: 'seeds created' }, onAnother: () => ends.push('another'), onDone: () => ends.push('done') });
    assert.equal(done.dataset.step, 'done');
    assert.match(done.find('kit-na-made').textContent, /✓ seeds created/);
    for (const b of done.all((n) => n.tagName === 'BUTTON')) b.click();
    assert.deepEqual(ends, ['another', 'done']);
});

test('new asset: a kind of several steps (a voice box) says the one at hand', () => {
    const steps = ['Kind', 'Where', 'Plug it', 'Pair it', 'It answers'];
    const box = KIT.NewAsset({ kinds: [{ kind: 'box', label: 'Voice box' }], kind: 'box', at: 3, form: () => new Node('div'), words: { steps } });
    assert.equal(box.find('kit-steps-count').textContent, '4 / 5');
    assert.equal(box.all((n) => n.getAttribute('aria-current') === 'step')[0].textContent, '4Pair it');
    const answered = KIT.NewAsset({ kinds: [], kind: 'box', at: 3, made: { said: 'Kitchen answers in Homework' }, words: { steps } });
    assert.equal(answered.dataset.step, 'done');
    assert.equal(answered.find('kit-steps-count').textContent, '5 / 5');
});

test('a voice box and a device are kinds of the one box; every way in opens it, and the box is paired as before', () => {
    const app = web('app.js'); const html = web('index.html');
    assert.match(app, /\['box', uiSaid\('set-na-k-box', 'Voice box'\)\], \['device', uiSaid\('set-na-k-device', 'Device'\)\]/);
    /* One pairing code for every caller, the same request as before. */
    assert.equal((app.match(/\/boxes\/code/g) ?? []).length, 1, 'one place asks for a pairing code');
    assert.match(app, /function pairCode\(/);
    /* One new device, for every way in. */
    assert.equal((app.match(/openCompose\(accessFor/g) ?? []).length, 0);
    for (const id of ['map-new-device', 'share-new-device']) assert.match(app, new RegExp(`\\$\\('${id}'\\)\\.addEventListener\\('click', \\(\\) => newDevice\\(accessFor\\)\\)`), id);
    /* Its form, steps one at a time, keeps the names the page knew. */
    for (const id of ['box-new', 'box-newasset', 'box-add', 'box-conversation', 'box-room', 'box-code', 'box-ready', 'box-qr', 'box-link', 'box-key', 'box-code-shown', 'salon-new-box-add']) assert.match(html, new RegExp(`id="${id}"`), id);
});

test('the page makes every asset with the one box, and gives its git key with the SecretPicker', () => {
    const app = web('app.js'); const html = web('index.html');
    assert.equal((app.match(/KIT\.NewAsset\(/g) ?? []).length, 1, 'one place draws it');
    assert.match(app, /KIT\.SecretPicker\(/);
    /* Gone: the kinds drawn by hand, the second way to attach. */
    assert.doesNotMatch(app, /el\('div', 'as-kinds'\)/);
    assert.doesNotMatch(html, /id="access-assets-here"/);
    /* One verb for the forms' main button. */
    for (const form of ['folder-new', 'git-new', 'mailbox-new', 'list-new', 'secret-new']) {
        const part = html.slice(html.indexOf(`id="${form}"`), html.indexOf('</form>', html.indexOf(`id="${form}"`)));
        assert.match(part, /<button type="submit" class="primary">Create<\/button>/, form);
    }
});

test('who takes it: machines the largest first, at most six, the rest folded into Others; then the system, then what is free', () => {
    const parts = [3, 9, 1, 7, 5, 2, 8, 4].map((mb, i) => ({ key: `m${i}`, label: `M${i}`, mb }));
    parts.push({ key: 'zero', label: 'Z', mb: 0 }, { key: 'nan', label: 'N', mb: Number.NaN });
    const slots = new Map();
    const s = KIT.shareSlices(parts, { restMb: 10, freeMb: 50, slots });
    assert.deepEqual(s.map((x) => x.key), ['m1', 'm6', 'm3', 'm4', 'm7', 'm0', 'others', 'rest', 'free']);
    assert.deepEqual(s.map((x) => x.mb), [9, 8, 7, 5, 4, 3, 3, 10, 50]);
    const others = s.find((x) => x.key === 'others');
    assert.equal(others.slot, 0); assert.deepEqual(others.keys, ['m5', 'm2']); assert.equal(others.label, 'Others');
    assert.deepEqual(s.slice(0, 6).map((x) => x.slot), [1, 2, 3, 4, 5, 6]);
    assert.equal(s.find((x) => x.key === 'rest').slot, 'rest'); assert.equal(s.find((x) => x.key === 'free').slot, 'free');
    assert.ok(Math.abs(s.reduce((a, x) => a + x.share, 0) - 1) < 1e-9);
    assert.equal(s.find((x) => x.key === 'free').share, 50 / 99);
    /* A colour follows its machine, never its rank: m3 grows to the top, keeps its colour; a newcomer takes a free one. */
    const again = KIT.shareSlices([{ key: 'm3', label: 'M3', mb: 20 }, { key: 'm1', label: 'M1', mb: 9 }, { key: 'new', label: 'New', mb: 1 }], { slots });
    assert.deepEqual(again.map((x) => [x.key, x.slot]), [['m3', 3], ['m1', 1], ['new', 2]]);
    /* Nothing running: only the system and what is free; no Others; nothing at all, nothing drawn. */
    assert.deepEqual(KIT.shareSlices([], { restMb: 2, freeMb: 6 }).map((x) => x.key), ['rest', 'free']);
    assert.deepEqual(KIT.shareSlices([], {}), []);
    /* Six exactly: no Others. Words given: used. */
    const six = KIT.shareSlices(parts.slice(0, 6), { freeMb: 1, words: { free: 'Libre' } });
    assert.ok(!six.some((x) => x.key === 'others')); assert.equal(six.at(-1).label, 'Libre');
});

test('the donut: one arc a slice, its length its share, the main figure in its middle, a slice under the finger', () => {
    const slices = KIT.shareSlices([{ key: 'a', label: 'Alpha', mb: 2048 }], { restMb: 1024, freeMb: 1024 });
    const donut = KIT.ShareDonut({ slices, label: 'Memory by machine', fmt: (mb) => `${mb / 1024} GB`, center: { top: 'Used', main: '3 GB', sub: 'of 4 GB' } });
    const svg = donut.children[0];
    const arcs = donut.all((n) => n.attributes.class === 'share-arc');
    assert.deepEqual(arcs.map((x) => x.dataset.s), ['1', 'rest', 'free']);
    const C = 2 * Math.PI * 40;
    /* Half, a quarter, a quarter: each less the gap between slices, each starting where the one before ended. */
    assert.deepEqual(arcs.map((x) => Number(x.getAttribute('stroke-dasharray').split(' ')[0])), [C / 2 - 1.2, C / 4 - 1.2, C / 4 - 1.2].map((v) => Number(v.toFixed(2))));
    assert.deepEqual(arcs.map((x) => Number(x.getAttribute('stroke-dashoffset'))), [0, -C / 2, (-3 * C) / 4].map((v) => Number(v.toFixed(2))));
    assert.equal(svg.getAttribute('aria-label'), 'Memory by machine: Alpha 2 GB 50 %; System and others 1 GB 25 %; Free 1 GB 25 %');
    const mid = donut.find('share-mid');
    assert.equal(mid.textContent, 'Used3 GBof 4 GB');
    arcs[1].click();
    assert.equal(mid.textContent, 'System and others1 GB25 %');
    assert.equal(arcs[1].getAttribute('data-on'), 'true'); assert.equal(arcs[0].getAttribute('data-on'), 'false');
    /* The same slice again: the main figure back. */
    arcs[1].click();
    assert.equal(mid.textContent, 'Used3 GBof 4 GB');
    assert.equal(KIT.ShareKey(3).dataset.s, '3');
});

/* THE TOP BAR (06-11): one bar atop every page of the right pane, two variants. */
const kids = (n) => n.children.filter((c) => typeof c === 'object');
test('top bar, main: the fold, its dot, its title with its line under it, its views on the right; its "‹" first', () => {
    let folded = 0;
    const views = document.createElement('div'); views.className = 'views';
    const who = document.createElement('button'); who.id = 'salon-who';
    const bar = KIT.TopBar({ variant: 'main', fold: true, onFold: () => { folded += 1; }, back: { label: 'Back', said: 'set-back' }, state: { id: 'salon-state', state: 'working' }, title: 'Family room', sub: ['2 AIs', who], actions: [views] });
    assert.equal(bar.tagName, 'HEADER');
    assert.deepEqual(bar.classes.slice(0, 2), ['topbar', 'kit-topbar']);
    assert.equal(bar.dataset.variant, 'main');
    const [fold, back, dot, head, right] = kids(bar);
    assert.ok(fold.classes.includes('fold-here') && fold.classes.includes('topbar-fold'));
    assert.equal(fold.textContent, '«'); assert.equal(fold.getAttribute('aria-pressed'), 'false');
    fold.click(); assert.equal(folded, 1);
    /* Main: the way back is its sign alone, before the dot (shown on a narrow screen); its words its name. */
    assert.equal(back.className, 'topbar-lead-back'); assert.equal(back.textContent, '‹');
    assert.equal(back.getAttribute('aria-label'), 'Back'); assert.equal(back.dataset.saidLabel, 'set-back');
    assert.equal(dot.id, 'salon-state'); assert.equal(dot.dataset.state, 'work'); assert.ok(dot.classes.includes('topbar-dot'));
    assert.equal(head.className, 'topbar-title');
    assert.equal(head.find('topbar-name').textContent, 'Family room');
    const line = head.find('topbar-sub'); assert.ok(line.textContent.startsWith('2 AIs')); assert.ok(line.children.includes(who));
    assert.equal(right.className, 'bar-right'); assert.deepEqual(kids(right), [views]);
});

test('top bar, sub: no dot without a state, the page\'s own elements kept (ids, classes), its way back last, its words its key\'s', () => {
    const fold = document.createElement('button'); fold.id = 'fold';
    const title = document.createElement('b'); title.id = 'settings-title'; title.textContent = 'Settings';
    const close = document.createElement('button'); close.id = 'settings-close'; close.textContent = '‹ Conversations';
    const search = document.createElement('input');
    const bar = KIT.TopBar({ variant: 'sub', fold, title, back: { element: close, label: 'Conversations', said: 'set-back-convs' }, actions: [search], cls: 'access-top' });
    assert.equal(bar.dataset.variant, 'sub'); assert.ok(bar.classes.includes('access-top'));
    const parts = kids(bar);
    assert.equal(parts.length, 3, 'fold, title, right: no dot, no back on the left');
    assert.equal(parts[0], fold); assert.equal(fold.id, 'fold'); assert.ok(fold.classes.includes('topbar-fold'));
    assert.equal(parts[1].find('topbar-name'), title); assert.equal(title.id, 'settings-title');
    const right = parts[2]; assert.deepEqual(kids(right), [search, close]);
    assert.equal(close.id, 'settings-close');
    assert.deepEqual(close.classes, ['as-link', 'place-back', 'topbar-back']);
    assert.equal(close.textContent, '‹ Conversations');
    assert.equal(close.find('topbar-back-label').dataset.said, 'set-back-convs');
    /* Its default words: "Back"; any other variant is 'main'; the page's own dot kept as it is. */
    const own = document.createElement('span'); own.id = 'state';
    const other = KIT.TopBar({ variant: 'nonsense', state: own, back: {} , title: 'x' });
    assert.equal(other.dataset.variant, 'main');
    assert.equal(kids(other)[1], own); assert.equal(own.id, 'state');
    assert.equal(kids(other)[0].getAttribute('aria-label'), 'Back');
    assert.equal(KIT.TopBar({ variant: 'sub', back: {}, title: 'x' }).find('topbar-back-label').textContent, 'Back');
});

test('every top bar of the page is the kit\'s: no header drawn by hand, the old strip gone', () => {
    const app = web('app.js');
    assert.match(app, /KIT\.TopBar\(\{\s*variant,/);
    assert.equal((app.match(/KIT\.TopBar\(/g) ?? []).length, 3, 'the places\', a conversation\'s, a device\'s');
    assert.doesNotMatch(app, /createElement\('header'\)/);
    assert.match(web('style.css'), /header\.topbar \{[^}]*height: 52px/);
});

/* ---------- ASSETS, step 1 (06-11): AssetIcon, AssetCard, the rights' one table, RightsBadge, RightsPicker ---------- */
const sameFills = (a, b) => assert.deepEqual([...a.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort(), [...b.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort());

test('the rights: one table by kind and holder, "none" first everywhere; the same sets the page offers today', () => {
    for (const [key, cols] of Object.entries(KIT.RIGHTS)) {
        for (const [holder, levels] of Object.entries(cols)) {
            assert.equal(levels[0], 'none', `${key}/${holder}`);
            assert.ok(levels.length >= 2, `${key}/${holder}`);
            for (const l of levels) assert.ok(l in KIT.RIGHT_LEVELS, `${key}/${holder}: ${l}`);
        }
    }
    /* The page's own copy (levelOptionsFor, « Off » first) is gone (07-11, step 4): a group's rows use the one picker too. */
    const app = web('app.js');
    assert.doesNotMatch(app, /levelOptionsFor|\['none', 'Off'\]|\[\['off', 'Off'\], \['use'/);
    assert.deepEqual(KIT.rightsFor('connexion'), ['none', 'watch', 'propose', 'frame', 'free']);
    assert.deepEqual(KIT.rightsFor('secret'), ['none', 'use']);
    assert.deepEqual(KIT.rightsFor('mailbox'), ['none', 'read']);
    for (const k of ['folder', 'git', 'list']) assert.deepEqual(KIT.rightsFor(k), ['none', 'read', 'write'], k);
    /* A device (levelControl, partsControl): a folder or a repository to read or write, a conversation in parts; a secret, never. */
    assert.deepEqual(KIT.rightsFor('folder', 'device'), ['none', 'read', 'write']);
    assert.deepEqual(KIT.rightsFor('conversation', 'device'), ['none', 'terminal', 'chat', 'both']);
    assert.deepEqual(KIT.rightsFor('secret', 'device'), []);
    assert.deepEqual(KIT.rightsFor('nonsense'), []);
    /* A live link is a connexion, whatever it links; the lightest real level is what "give the group" gives (giveValue). */
    assert.equal(KIT.rightsKey({ kind: 'agenda', live: true }), 'connexion');
    assert.equal(KIT.rightsKey({ kind: 'mailbox', target: { id: 'mail-x' } }), 'connexion');
    assert.equal(KIT.rightsKey({ kind: 'mailbox' }), 'mailbox');
    assert.deepEqual(['connexion', 'secret', 'folder', 'list', 'mailbox'].map((k) => KIT.lightest(k)), ['watch', 'use', 'read', 'read', 'read']);
});

test('the rights as the server keeps them, and back: off and nothing are none; a device\'s r / rw / x / rwx', () => {
    for (const v of [undefined, null, '', 'off', 'none']) assert.equal(KIT.rightOf('folder', v), 'none', String(v));
    assert.equal(KIT.rightOf('secret', 'use'), 'use');
    assert.equal(KIT.rightOf('connexion', 'frame'), 'frame');
    assert.equal(KIT.rightOf('folder', 'write'), 'write');
    assert.equal(KIT.rightOf('folder', 'r', 'device'), 'read');
    assert.equal(KIT.rightOf('git', 'rw', 'device'), 'write');
    assert.deepEqual(['x', 'rw', 'rwx'].map((v) => KIT.rightOf('conversation', v, 'device')), ['terminal', 'chat', 'both']);
    assert.equal(KIT.rightOf('folder', 'nonsense'), 'none');
    assert.equal(KIT.storedOf('secret', 'none'), 'off');
    assert.equal(KIT.storedOf('secret', 'use'), 'use');
    assert.equal(KIT.storedOf('list', 'none'), 'none');
    assert.equal(KIT.storedOf('connexion', 'propose'), 'propose');
    assert.deepEqual(['none', 'read', 'write'].map((l) => KIT.storedOf('folder', l, 'device')), [null, 'r', 'rw']);
    assert.deepEqual(['terminal', 'chat', 'both'].map((l) => KIT.storedOf('conversation', l, 'device')), ['x', 'rw', 'rwx']);
    /* Each level and back again, for every column of the table. */
    for (const [key, cols] of Object.entries(KIT.RIGHTS)) for (const [holder, levels] of Object.entries(cols)) for (const l of levels) {
        assert.equal(KIT.rightOf(key, KIT.storedOf(key, l, holder), holder), l, `${key}/${holder}/${l}`);
    }
});

test('a right, read: its word, its tone, its line; as kept or as a level', () => {
    const w = KIT.RightsBadge({ level: 'write' });
    assert.ok(w.classes.includes('kit-rights'));
    assert.equal(w.textContent, 'Writes'); assert.equal(w.dataset.tone, 'w'); assert.equal(w.title, 'Reads and writes');
    assert.equal(KIT.RightsBadge({ key: 'secret', value: 'use' }).textContent, 'Uses');
    assert.equal(KIT.RightsBadge({ key: 'secret', value: 'off' }).dataset.level, 'none');
    assert.equal(KIT.RightsBadge({ key: 'folder', value: 'r', holder: 'device' }).dataset.tone, 'r');
    assert.equal(KIT.RightsBadge({ level: 'watch' }).dataset.tone, 'x');
    assert.equal(KIT.RightsBadge({ level: 'nonsense' }).textContent, 'None');
});

test('a right, set: the kind\'s levels, None first, the one held pressed; it waits while the page works, and goes back if refused', async () => {
    const seen = [];
    const p = KIT.RightsPicker({ key: 'folder', value: 'read', label: 'reports for Kitchen helper', onChange: async (l, s) => { seen.push([l, s]); } });
    assert.ok(p.classes.includes('kit-rights-pick') && p.classes.includes('kit-seg'));
    assert.deepEqual(p.children.map((b) => b.textContent), ['None', 'Read', 'Write']);
    assert.deepEqual(p.children.map((b) => b.getAttribute('aria-pressed')), ['false', 'true', 'false']);
    assert.equal(p.getAttribute('aria-label'), 'reports for Kitchen helper');
    assert.equal(p.children[2].title, 'Reads and writes');
    p.children[2].click(); await new Promise((ok) => setTimeout(ok, 0));
    assert.deepEqual(seen, [['write', 'write']]);
    assert.equal(p.children[2].getAttribute('aria-pressed'), 'true');
    assert.ok(p.children.every((b) => !b.disabled));
    p.children[2].click(); await new Promise((ok) => setTimeout(ok, 0));
    assert.equal(seen.length, 1, 'the one held: nothing to do');
    /* Refused (false, or it throws): the one held pressed again. */
    const no = KIT.RightsPicker({ key: 'secret', value: 'off', onChange: async () => false });
    assert.deepEqual(no.children.map((b) => b.dataset.value), ['none', 'use']);
    no.children[1].click(); await new Promise((ok) => setTimeout(ok, 0));
    assert.equal(no.children[0].getAttribute('aria-pressed'), 'true');
    const boom = KIT.RightsPicker({ key: 'connexion', value: 'watch', onChange: async () => { throw new Error('refused'); } });
    boom.children[4].click(); await new Promise((ok) => setTimeout(ok, 0));
    assert.equal(boom.children[1].getAttribute('aria-pressed'), 'true');
    /* A device, as it keeps them; a kind not given to that holder: nothing to choose. */
    const dev = []; const d = KIT.RightsPicker({ key: 'conversation', holder: 'device', value: 'x', onChange: (l, s) => { dev.push(s); } });
    assert.equal(d.children[1].getAttribute('aria-pressed'), 'true');
    d.children[3].click(); await new Promise((ok) => setTimeout(ok, 0));
    assert.deepEqual(dev, ['rwx']);
    assert.equal(KIT.RightsPicker({ key: 'secret', holder: 'device' }), null);
});

test('an asset\'s sign by its kind: the set\'s icon, a binder drawn here, an unknown kind a folder', () => {
    const asked = [];
    const prev = window.clavariumIcons;
    window.clavariumIcons = { icon: (name) => { asked.push(name); const s = document.createElementNS('svg', 'svg'); s.name = name; return s; } };
    try {
        for (const k of ['folder', 'git', 'mailbox', 'agenda', 'contacts', 'secret', 'acces', 'box', 'device']) assert.equal(KIT.AssetIcon({ kind: k }).dataset.kind, k);
        assert.deepEqual(asked, ['folder', 'git-branch', 'mail', 'calendar', 'user', 'key-round', 'link', 'mic', 'smartphone']);
        const list = KIT.AssetIcon({ kind: 'list' });
        assert.equal(list.children[0].tagName, 'SVG'); assert.equal(list.children[0].children.length, 5);
        assert.equal(KIT.AssetIcon({ kind: 'nonsense' }).dataset.kind, 'folder');
        assert.equal(KIT.AssetIcon({ kind: 'git' }).getAttribute('aria-hidden'), 'true');
    } finally { window.clavariumIcons = prev; }
    /* The icons the kit asks for are in the set (Parley's): none falls back to a blank page. */
    const set = readFileSync(new URL('../node_modules/clavarium-parley/ui/parley-icons.js', import.meta.url), 'utf8');
    for (const name of Object.values(KIT.ASSET_ICONS).filter(Boolean)) assert.match(set, new RegExp(`'${name}'\\s*:|\\b${name.replace(/-/g, '\\-')}\\s*:`), name);
});

test('one asset, three sizes: the same sign and name; a row says who has it or its right, a chip is small, a head its chips', () => {
    const repo = { key: 'git:website', kind: 'git', name: 'website', sub: '2 to send', state: 'wait', holders: [{ name: 'Kitchen helper' }, { name: 'Main Sales' }, { name: 'Homework' }, { name: 'Garden' }] };
    let opened = '';
    const row = KIT.AssetCard(repo, { size: 'row', current: true, onOpen: (k) => { opened = k; } });
    const chip = KIT.AssetCard(repo, { size: 'chip' });
    const head = KIT.AssetCard({ ...repo, chips: [{ text: 'Work ▾' }, { text: 'git' }] }, { size: 'head' });
    for (const [el, tag] of [[row, 'BUTTON'], [chip, 'SPAN'], [head, 'DIV']]) {
        assert.equal(el.tagName, tag);
        assert.ok(el.classes.includes('kit-asset'));
        assert.equal(el.dataset.asset, 'git:website');
        assert.equal(el.children[0].dataset.kind, 'git');
        assert.equal(el.find('kit-asset-name').textContent, 'website');
    }
    assert.equal(head.find('kit-asset-name').tagName, 'H2');
    assert.equal(row.getAttribute('aria-current'), 'true');
    row.click(); assert.equal(opened, 'git:website');
    /* Its line: the point when it asks for you, then its words. */
    assert.equal(row.find('kit-asset-sub').children[0].dataset.state, 'wait');
    assert.equal(row.find('kit-asset-sub').textContent, '2 to send');
    /* Who has it: three initials, then +1, their names in its title. A chip says none of it; a head its chips. */
    const who = row.find('kit-holders');
    assert.deepEqual(who.children.map((c) => c.textContent), ['K', 'M', 'H', '+1']);
    assert.equal(who.title, 'Kitchen helper, Main Sales, Homework, Garden');
    assert.equal(chip.find('kit-holders'), null); assert.equal(chip.find('kit-asset-sub'), null);
    assert.deepEqual(head.all((n) => n.classes.includes('kit-chip')).map((n) => n.textContent), ['Work ▾', 'git']);
    /* Nobody: said in grey. Seen from a conversation: its right in place of who has it. */
    assert.equal(KIT.AssetCard({ kind: 'folder', name: 'reports', holders: [] }).find('kit-holders-none').textContent, 'nobody');
    const given = KIT.AssetCard({ kind: 'agenda', name: 'Home calendar', live: true, right: { value: 'watch' }, holders: [{ name: 'x' }] });
    assert.equal(given.find('kit-rights').textContent, 'Watches');
    assert.equal(given.find('kit-holders'), null);
    assert.equal(KIT.AssetCard({ kind: 'secret', name: 'MODEL_KEY', right: { value: 'use' } }, { size: 'chip' }).find('kit-rights').textContent, 'Uses');
    /* Calls waiting: a count; quiet: no line, no side. */
    assert.equal(KIT.AssetCard({ key: 'demandes:all', kind: 'demandes', name: 'Requests', count: 2 }).find('kit-chip').textContent, '2');
    const quiet = KIT.AssetCard({ kind: 'folder', name: 'work' });
    assert.equal(quiet.find('kit-asset-sub'), null); assert.equal(quiet.find('kit-asset-side'), null);
    /* The place's own gestures, on its right. */
    const act = document.createElement('button');
    assert.ok(KIT.AssetCard({ kind: 'folder', name: 'work' }, { tag: 'div', actions: [act] }).find('kit-asset-side').children.includes(act));
});

test('the asset pieces\' words: English here, French in settingswords with « vous », one short line each, the same fills', async () => {
    const { SETTINGS_WORDS_FR } = await import('../server/settingswords.mjs');
    const kit = web('kit.js');
    const keys = new Set([...kit.matchAll(/say\('(set-[a-z0-9-]+)'/g)].map((m) => m[1]));
    for (const level of Object.keys(KIT.RIGHT_LEVELS)) for (const form of ['', 'pick-', 'hint-']) keys.add(`set-rt-${form}${level}`);
    for (const k of keys) {
        assert.ok(k in SETTINGS_WORDS_FR, k);
        assert.ok(SETTINGS_WORDS_FR[k].length <= 48 && !SETTINGS_WORDS_FR[k].includes('\n'), k);
        assert.doesNotMatch(SETTINGS_WORDS_FR[k], /\b(tu|ton|ta|tes)\b/i, k);
    }
    for (const [level, w] of Object.entries(KIT.RIGHT_LEVELS)) for (const form of ['badge', 'pick', 'hint']) sameFills(w[form], SETTINGS_WORDS_FR[`set-rt-${form === 'badge' ? '' : `${form}-`}${level}`]);
    /* The kit says them through the page's words when it hands them (setWords). */
    KIT.setWords((key, fallback) => SETTINGS_WORDS_FR[key] ?? fallback);
    try {
        assert.equal(KIT.RightsBadge({ level: 'read' }).textContent, 'Lit');
        assert.deepEqual(KIT.RightsPicker({ key: 'folder', value: 'none' }).children.map((b) => b.textContent), ['Aucun', 'Lire', 'Écrire']);
        assert.equal(KIT.Holders([]).textContent, 'personne');
    } finally { KIT.setWords((key, fallback) => fallback); }
});

test('the asset pieces have their style', () => {
    const css = web('style.css');
    for (const cls of ['kit-asset-ic', 'kit-asset-row', 'kit-asset-chip', 'kit-asset-head', 'kit-rights', 'kit-rights-pick', 'kit-holders', 'kit-aslist', 'kit-aslist-sec', 'kit-aslist-head', 'kit-aslist-open', 'kit-aslist-fold', 'kit-groupchip', 'kit-groupchip-sel']) assert.match(css, new RegExp(`\\.${cls}\\b`), cls);
    for (const tone of ['r', 'w', 'x', 'n']) assert.match(css, new RegExp(`\\.kit-rights\\[data-tone="${tone}"\\]`), tone);
});

/* THE ONE LIST (assets step 2): its model, alone. */
const KINDS = [['git', 'Git repositories'], ['folder', 'Folders'], ['mailbox', 'Mailboxes'], ['secret', 'Secrets'], ['list', 'Binders']];
const ITEMS = [
    { key: 'folder:photos', kind: 'folder', name: 'photos', holders: [{ name: 'Kitchen helper' }, { name: 'Phone' }] },
    { key: 'folder:recipes', kind: 'folder', name: 'Recipes', holders: [{ name: 'Kitchen helper' }] },
    { key: 'git:site', kind: 'git', name: 'site', holders: [{ name: 'Coder' }] },
    { key: 'secret:KEY', kind: 'secret', name: 'KEY', holders: [] },
    { key: 'connexion:files-a@example.com', kind: 'acces', name: 'a@example.com', holders: [] },
];
const GROUPS = [{ id: 'g1', label: 'Home', members: ['folder:photos', 'folder:recipes'] }, { id: 'g2', label: 'Empty', members: [] }];

test('the list by type: a type with nothing is not shown, in the page\'s order; a kind it did not name comes last, never dropped', () => {
    const m = KIT.assetListModel({ items: ITEMS, kinds: KINDS, by: 'type' });
    assert.equal(m.view, 'type');
    assert.deepEqual(m.sections.map((s) => s.title), ['Git repositories', 'Folders', 'Secrets', 'acces']);
    assert.deepEqual(m.sections.map((s) => s.items.length), [1, 2, 1, 1]);
    assert.equal(m.sections.some((s) => s.title === 'Mailboxes' || s.title === 'Binders'), false, 'no empty type');
    assert.deepEqual([m.shown, m.total], [5, 5]);
    /* Searched, any case: only the types it finds in. */
    const found = KIT.assetListModel({ items: ITEMS, kinds: KINDS, by: 'type', query: 'RECI' });
    assert.deepEqual(found.sections.map((s) => [s.title, s.items.map((i) => i.key)]), [['Folders', ['folder:recipes']]]);
    assert.equal(KIT.assetListModel({ items: ITEMS, kinds: KINDS, query: 'nothing' }).sections.length, 0);
});

test('the list\'s default view: groups once one exists, else types; a view chosen is kept; a conversation\'s by type', () => {
    assert.equal(KIT.assetListModel({ items: ITEMS, kinds: KINDS }).view, 'type', 'no group yet');
    assert.equal(KIT.assetListModel({ items: ITEMS, groups: GROUPS, kinds: KINDS }).view, 'group', 'a group exists');
    assert.equal(KIT.assetListModel({ items: ITEMS, groups: GROUPS, kinds: KINDS, by: 'type' }).view, 'type', 'types chosen');
    assert.equal(KIT.assetListModel({ items: ITEMS, kinds: KINDS, by: 'group' }).view, 'group', 'groups chosen, none made yet');
    const conv = KIT.assetListModel({ items: ITEMS, groups: GROUPS, kinds: KINDS, by: 'group', scope: 'conversation:cuisine' });
    assert.equal(conv.view, 'type');
    assert.equal(conv.canGroup, false);
    assert.equal(KIT.assetListModel({ items: ITEMS, scope: 'all' }).canGroup, true);
});

test('the list by group: each group (an empty one kept, a place to drag to), then the loose ones; who has a group\'s assets; folded kept', () => {
    const m = KIT.assetListModel({ items: ITEMS, groups: GROUPS, kinds: KINDS, folded: ['g1'] });
    assert.deepEqual(m.sections.map((s) => [s.title, s.items.length, s.drop, s.empty]), [['Home', 2, 'g1', ''], ['Empty', 0, 'g2', 'group'], ['No group', 3, '', '']]);
    assert.equal(m.sections[0].folded, true);
    assert.equal(m.sections[1].folded, false);
    assert.deepEqual(m.sections[0].holders.map((h) => h.name), ['Kitchen helper', 'Phone'], 'each once');
    /* Every asset in a group: "No group" stays, to drag one out, and says why it is empty. */
    const all = KIT.assetListModel({ items: ITEMS.slice(0, 2), groups: GROUPS, kinds: KINDS });
    assert.deepEqual(all.sections.at(-1), { id: 'group:', group: '', title: 'No group', items: [], drop: '', empty: 'grouped' });
    /* Searched: a group it finds nothing in is not shown. */
    const found = KIT.assetListModel({ items: ITEMS, groups: GROUPS, kinds: KINDS, query: 'site' });
    assert.deepEqual(found.sections.map((s) => [s.title, s.items.map((i) => i.key)]), [['No group', ['git:site']]]);
    /* Nothing at all: no section. */
    assert.deepEqual(KIT.assetListModel({ items: [], groups: [], kinds: KINDS, by: 'group' }).sections, []);
});

test('the list drawn: the same AssetCard rows (who has it in Assets, its right in a conversation), pinned rows first, a group\'s head folds and opens', () => {
    const opened = []; const folded = []; const groups = [];
    const pinned = KIT.AssetCard({ key: 'demandes:all', kind: 'demandes', name: 'Demandes', sub: '2 waiting', count: 2 }, { cls: 'as-row ts-entry' });
    const list = KIT.AssetList(KIT.assetListModel({ items: ITEMS, groups: GROUPS, kinds: KINDS }), { rowCls: 'as-row', chosen: 'folder:recipes', pinned: [pinned], onOpen: (k) => opened.push(k), onFold: (id) => folded.push(id), onGroup: (id) => groups.push(id) });
    assert.equal(list.dataset.view, 'group');
    assert.equal(list.children[0], pinned, 'what waits, first');
    const rows = list.all((n) => n.classes.includes('kit-asset-row') && n.dataset.asset && n !== pinned);
    assert.deepEqual(rows.map((r) => r.dataset.asset), ['folder:photos', 'folder:recipes', 'git:site', 'secret:KEY', 'connexion:files-a@example.com']);
    assert.ok(rows.every((r) => r.classes.includes('as-row')), 'the page\'s handle on each row');
    assert.equal(rows[1].getAttribute('aria-current'), 'true');
    assert.equal(rows[0].find('kit-holders').children.length, 2, 'initials, not a number');
    assert.equal(rows[3].find('kit-holders').textContent, 'nobody');
    rows[2].click();
    assert.deepEqual(opened, ['git:site']);
    const sections = list.all((n) => n.classes.includes('kit-aslist-sec'));
    assert.deepEqual(sections.map((s) => s.dataset.drop), ['g1', 'g2', '']);
    assert.match(sections[1].textContent, /drag an asset here/);
    /* A group's row: ▾ folds it, its name and count open it (no ⚙ any more), who has it on its right. */
    list.find('kit-aslist-fold').click();
    list.find('kit-aslist-open').click();
    assert.deepEqual([folded, groups], [['g1'], ['g1']]);
    assert.equal(list.find('kit-aslist-gear'), null);
    assert.equal(list.find('kit-aslist-fold').getAttribute('aria-label'), 'Fold Home');
    assert.equal(list.find('kit-aslist-open').textContent, 'Home2');
    assert.equal(list.find('kit-aslist-head').find('kit-holders').children.length, 2, 'who has its assets');
    /* Folded: its head stays, its rows go. */
    const shut = KIT.AssetList(KIT.assetListModel({ items: ITEMS, groups: GROUPS, kinds: KINDS, folded: ['g1'] }), {});
    assert.equal(shut.all((n) => n.dataset.asset === 'folder:photos').length, 0);
    assert.equal(shut.find('kit-aslist-fold').getAttribute('aria-expanded'), 'false');
    /* A conversation's: by type, each row its right, no head to fold, no gear. */
    const mine = KIT.AssetList(KIT.assetListModel({ items: [{ key: 'folder:work', kind: 'folder', name: 'work', right: { level: 'write' } }, { key: 'secret:KEY', kind: 'secret', name: 'KEY', right: { level: 'use' } }], scope: 'conversation:cuisine', kinds: KINDS }), {});
    assert.deepEqual(mine.all((n) => n.classes.includes('kit-rights')).map((b) => b.dataset.level), ['write', 'use']);
    assert.equal(mine.find('kit-holders'), null);
    assert.equal(mine.find('kit-aslist-open'), null);
    assert.deepEqual(mine.all((n) => n.tagName === 'H3').map((h) => h.textContent), ['Folders', 'Secrets']);
    /* Nothing at all, or nothing found: said. */
    assert.equal(KIT.AssetList(KIT.assetListModel({ items: [] }), { empty: 'Nothing is given to it yet.' }).find('kit-aslist-said').textContent, 'Nothing is given to it yet.');
    assert.equal(KIT.AssetList(KIT.assetListModel({ items: ITEMS, query: 'zzz' }), { noMatch: 'Nothing by that name.' }).find('kit-aslist-said').textContent, 'Nothing by that name.');
});

test('the screens draw the one list: Assets and a conversation\'s tab, one "+ New", the kit\'s words in the screen\'s language', () => {
    const app = web('app.js'); const html = web('index.html');
    assert.equal((app.match(/KIT\.AssetList\(/g) ?? []).length, 1, 'one place draws it');
    assert.match(app, /assetListModel\(\{[^}]*scope: 'all'/);
    assert.match(app, /assetListModel\(\{[^}]*scope: `conversation:\$\{current\}`/);
    assert.doesNotMatch(app, /function paintAsList|function paintAsGroups|'None yet'/);
    assert.match(app, /KIT\.setWords\(\(key, fallback\) => uiSaid\(key, fallback\)\)/);
    assert.match(html, /id="assets-new"/);
    assert.match(html, /id="cassets-search"/);
    assert.equal((app.match(/roundPlus\(`Add /g) ?? []).length, 0, 'no "+" per kind');
});

/* ONE ASSET OPENED (assets step 3): who has it (accessModel, AccessList) and its panel (AssetPanel, AssetDelete). */
const HOLDERS = [
    { id: 'conversation:cuisine', name: 'Kitchen helper', value: 'write' },
    { id: 'conversation:devoirs', name: 'Homework', value: 'none' },
    { id: 'conversation:clavarium', name: 'Clavarium dev', value: 'read' },
    { id: 'conversation:sleepy', name: 'Asleep', value: 'none', ready: false },
    { id: 'device:d1', name: 'Kitchen tablet', value: 'r' },
];

test('who has an asset: those given it (conversations, then devices), the ready others to give it to; seen from one, its row first', () => {
    const all = KIT.accessModel({ key: 'folder', holders: HOLDERS });
    assert.equal(all.here, null);
    assert.deepEqual(all.given.map((r) => [r.id, r.holder, r.level]), [['conversation:cuisine', 'conversation', 'write'], ['conversation:clavarium', 'conversation', 'read'], ['device:d1', 'device', 'read']]);
    assert.deepEqual(all.others.map((r) => r.id), ['conversation:devoirs'], 'a conversation not ready is not offered; a device never is');
    assert.equal(all.count, 3);
    assert.equal(all.said, '');
    const seen = KIT.accessModel({ key: 'folder', holders: HOLDERS, from: 'conversation:cuisine' });
    assert.equal(seen.here.id, 'conversation:cuisine');
    assert.deepEqual(seen.given.map((r) => r.id), ['conversation:clavarium', 'device:d1'], 'then « Also with »');
    /* A secret: kept "off" / "use"; never a device's. */
    const secret = KIT.accessModel({ key: 'secret', holders: [{ id: 'conversation:a', name: 'A', value: 'use' }, { id: 'conversation:b', name: 'B', value: 'off' }, { id: 'device:d1', name: 'T', value: 'r' }] });
    assert.deepEqual([secret.given.map((r) => r.level), secret.others.map((r) => r.level)], [['use'], ['none']]);
    /* Nobody, everybody, nobody ready: said. */
    assert.equal(KIT.accessModel({ key: 'folder', holders: [{ id: 'conversation:a', name: 'A', value: 'none' }] }).said, 'nobody');
    assert.equal(KIT.accessModel({ key: 'folder', holders: [{ id: 'conversation:a', name: 'A', value: 'read' }] }).said, 'everyone');
    assert.equal(KIT.accessModel({ key: 'folder', holders: [] }).said, 'noready');
});

test('who has it, drawn: a row each with « None » first, its right pressed; « + » opens the others; a change waits on the page', async () => {
    const changed = [];
    const box = KIT.AccessList(KIT.accessModel({ key: 'folder', holders: HOLDERS }), { key: 'folder', name: 'recipes', onChange: (row, level, stored) => { changed.push([row.id, level, stored]); return true; } });
    assert.equal(box.find('as-chapter').find('kit-access-give').getAttribute('aria-label'), 'Give to…');
    const given = box.all((n) => n.classes.includes('kit-access-given'))[0];
    const rows = given.all((n) => n.classes.includes('given-row'));
    assert.deepEqual(rows.map((r) => r.dataset.conversation ?? `device:${r.dataset.device}`), ['cuisine', 'clavarium', 'device:d1']);
    const pick = rows[0].find('kit-rights-pick');
    assert.deepEqual(pick.children.map((b) => b.textContent), ['None', 'Read', 'Write']);
    assert.equal(pick.children.find((b) => b.getAttribute('aria-pressed') === 'true').dataset.value, 'write');
    assert.equal(rows[2].find('kit-access-name').textContent, 'Kitchen tabletDevice', 'a device says so');
    assert.equal(rows[2].find('kit-rights-pick').dataset.holder, 'device');
    /* The others, behind « + », each at None. */
    const picker = box.find('as-picker');
    assert.equal(picker.hidden, true);
    box.find('kit-access-give').click();
    assert.equal(picker.hidden, false);
    assert.deepEqual(picker.all((n) => n.classes.includes('given-row')).map((r) => r.dataset.conversation), ['devoirs']);
    /* Set to None: the level, and as the server keeps it (a device's: taken back). */
    pick.children[0].click(); await new Promise((r) => setTimeout(r, 0));
    rows[2].find('kit-rights-pick').children[0].click(); await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(changed, [['conversation:cuisine', 'none', 'none'], ['device:d1', 'none', null]]);
    /* Seen from a conversation: its row first, apart; « Also with » the others. */
    const seen = KIT.AccessList(KIT.accessModel({ key: 'folder', holders: HOLDERS, from: 'conversation:cuisine' }), { key: 'folder' });
    assert.equal(seen.find('kit-access-here').find('given-row').dataset.conversation, 'cuisine');
    assert.equal(seen.find('kit-access-also').textContent, 'Also with');
    /* Nobody has it: said; nobody ready: said in the picker too. */
    assert.match(KIT.AccessList(KIT.accessModel({ key: 'folder', holders: [{ id: 'conversation:a', name: 'A', value: 'none' }] }), { key: 'folder' }).textContent, /No conversation uses it\./);
    assert.match(KIT.AccessList(KIT.accessModel({ key: 'folder', holders: [] }), { key: 'folder' }).find('as-picker').textContent, /No conversation is ready\./);
});

test('a calendar\'s and contacts\' levels say what they are: Watch = Read, Propose = Write; another link\'s do not', () => {
    for (const kind of ['agenda', 'contacts']) {
        const pick = KIT.RightsPicker({ key: 'connexion', kind, value: 'watch' });
        assert.deepEqual(pick.children.map((b) => b.textContent), ['None', 'Watch= Read', 'Propose= Write', 'Frame', 'Free'], kind);
        assert.match(pick.children[1].title, /\(= Read\)$/);
    }
    assert.deepEqual(KIT.RightsPicker({ key: 'connexion', kind: 'mailbox', value: 'watch' }).children.map((b) => b.textContent), ['None', 'Watch', 'Propose', 'Frame', 'Free']);
    assert.deepEqual(KIT.RIGHT_SAME.agenda, { watch: 'read', propose: 'write' });
    /* Through the page's words, in French too. */
    return import('../server/settingswords.mjs').then(({ SETTINGS_WORDS_FR }) => {
        KIT.setWords((key, fallback) => SETTINGS_WORDS_FR[key] ?? fallback);
        try { assert.deepEqual(KIT.RightsPicker({ key: 'connexion', kind: 'agenda', value: 'none' }).children.slice(1, 3).map((b) => b.textContent), ['Surveiller= Lire', 'Proposer= Écrire']); }
        finally { KIT.setWords((key, fallback) => fallback); }
    });
});

test('one asset opened: its head (an AssetCard head) under « ‹ Assets », its parts in order, a chapter for a titled one, its foot', () => {
    let backs = 0;
    const access = KIT.AccessList(KIT.accessModel({ key: 'folder', holders: HOLDERS }), { key: 'folder' });
    const files = document.createElement('div');
    const panel = KIT.AssetPanel({ key: 'folder:recipes', kind: 'folder', name: 'recipes', chips: [{ text: 'Home', tone: 'note' }, { text: 'Folder' }] },
        { back: { onBack: () => { backs++; } }, parts: [access, { title: 'Files', extra: [document.createElement('button')], body: [files] }, null], foot: [document.createElement('button')] });
    assert.equal(panel.dataset.asset, 'folder:recipes');
    const top = panel.children[0];
    assert.ok(top.classes.includes('as-title'));
    assert.equal(top.find('as-back').textContent, '‹ Assets');
    top.find('as-back').click();
    assert.equal(backs, 1);
    const head = top.find('kit-asset-head');
    assert.equal(head.all((n) => n.tagName === 'H2')[0].textContent, 'recipes');
    assert.deepEqual(head.find('kit-chips').children.map((c) => c.textContent), ['Home', 'Folder']);
    assert.equal(panel.children[1], access, 'who has it, then what is in it');
    assert.equal(panel.children[2].find('as-chapter').children[0].textContent, 'Files');
    assert.ok(panel.children[2].children.includes(files));
    assert.ok(panel.children.at(-1).classes.includes('as-foot'));
    /* No way back asked (wide): none drawn. */
    assert.equal(KIT.AssetPanel({ kind: 'secret', name: 'KEY' }).find('as-back'), null);
});

test('delete, out of the way: refused while used (said why), else asked in place, what is lost, Cancel first', async () => {
    const blocked = KIT.AssetDelete({ label: 'Delete...', blocked: 'used by 1 conversation: set it to None first' });
    assert.equal(blocked.find('danger-link').disabled, true);
    assert.match(blocked.textContent, /set it to None first/);
    let gone = 0;
    const free = KIT.AssetDelete({ label: 'Delete...', lost: 'Its value is lost for good.', yes: 'Yes, delete KEY', onYes: () => { gone++; } });
    free.find('danger-link').click();
    const ask = free.find('kit-confirm');
    assert.equal(ask.find('parley-confirm-q').textContent, 'Its value is lost for good.');
    const acts = ask.find('parley-confirm-acts');
    assert.deepEqual(acts.children.map((b) => b.textContent), ['Cancel', 'Yes, delete KEY']);
    acts.children[1].click(); await new Promise((r) => setTimeout(r, 0));
    assert.equal(gone, 1);
});

test('the screens open an asset in the one panel: the Assets menu and a conversation\'s tab, which shows at last what it was given live and its binders', () => {
    const app = web('app.js'); const css = web('style.css'); const html = web('index.html');
    assert.equal((app.match(/async function assetPanel\(/g) ?? []).length, 1, 'one panel');
    assert.match(app, /await assetPanel\(detail, chosen, \{ back, tether, groups: assetGroups \}\)/, 'from the menu');
    assert.match(app, /await assetPanel\(detail, chosen, \{ from: current, back, tether, gits, stale \}\)/, 'from a conversation (the last paint draws)');
    assert.equal((app.match(/KIT\.AccessList\(/g) ?? []).length, 4, 'one list of who has it: an asset\'s, a group\'s (step 5), a thing\'s devices and a conversation\'s Sharing (step 6)');
    assert.doesNotMatch(app, /function asTitle|chapter\('Used by'/, 'the old heads and « Used by » are gone');
    /* The tab: a calendar, contacts, an access given live, its binders -- one function (givenItems), which the bar's count
       and a room's « Leurs assets » use too (07-11: the same rows everywhere). */
    assert.match(app, /tgt\.grants\?\.\[`conversation:\$\{name\}`\]\?\.level/);
    assert.match(app, /l\.grants\?\.\[`conversation:\$\{name\}`\]/);
    assert.equal((app.match(/function givenItems\(/g) ?? []).length, 1, 'one list of what a conversation was given');
    assert.match(app, /const items = givenItems\(current, \{ all, secrets, boxes, tether, lists \}\)/, 'its tab');
    assert.match(app, /return givenItems\(c\.name, /, 'the bar\'s « Assets N »');
    assert.match(app, /const assetsOf = \(name\) => givenItems\(name, /, 'a room\'s « Leurs assets »');
    /* Its right said once: the head's badge only when no picker of its own row says it. */
    assert.match(app, /right: inMenu \|\| model\?\.here \? undefined : chosen\.right/);
    /* One verb in the tab (« Donner… »); the Assets bar without a way back of its own (the list, the bottom bar). */
    assert.match(html, /id="cassets-attach"[^>]*>.*data-said="set-as-give">Give…</);
    assert.doesNotMatch(html, /id="assets-close"/);
    /* A folder browsed from the menu: its files, in the panel, with the owner's rights. */
    assert.match(app, /embedFiles\(holder, chosen\.name, \{ owner: true \}\)/);
    assert.match(app, /const filesC = \(\) =>/);
    assert.match(html, /id="cassets-error"/);
    for (const cls of ['kit-aspanel', 'kit-access', 'kit-access-row', 'kit-access-here', 'kit-rights-same']) assert.match(css, new RegExp(`\\.${cls}\\b`), cls);
});

/* GIVE… (assets step 4): what a conversation has not yet, its right, then « Give »; a new asset below. */
test('give: the one list of what it has not yet, by type, searched; nothing left, said', () => {
    const m = KIT.assetPickModel({ items: ITEMS, given: ['folder:photos', 'git:site'], kinds: KINDS });
    assert.equal(m.view, 'type');
    assert.deepEqual(m.sections.map((x) => [x.id, x.items.map((i) => i.key)]), [['kind:folder', ['folder:recipes']], ['kind:secret', ['secret:KEY']], ['kind:acces', ['connexion:files-a@example.com']]]);
    assert.deepEqual(KIT.assetPickModel({ items: ITEMS, given: [], query: 'REC', kinds: KINDS }).sections.flatMap((x) => x.items.map((i) => i.key)), ['folder:recipes']);
    const none = KIT.AssetPicker({ items: ITEMS.slice(0, 1), given: ['folder:photos'], kinds: KINDS });
    assert.equal(none.find('kit-aslist-said').textContent, 'It has every asset already.');
});

test('give, drawn: a row chosen opens its right (no « None », the lightest pressed) and « Give »; a refusal leaves it; a new one below', async () => {
    const given = []; const picked = [];
    const na = KIT.NewAsset({ kinds: [{ kind: 'folder', label: 'Folder' }] });
    const box = KIT.AssetPicker({ items: ITEMS.map((i) => ({ ...i, holders: undefined })), given: ['folder:photos'], kinds: KINDS, newAsset: na, words: { who: 'Kitchen helper' },
        onPick: (k) => picked.push(k), onGive: async (card, level, stored) => { given.push([card.key, level, stored]); return given.length > 1; } });
    assert.ok(box.find('kit-aspick-search'));
    assert.equal(box.find('kit-aspick-give'), null, 'nothing chosen: no right yet');
    assert.equal(box.children.at(-1), na, 'the New asset box last');
    assert.equal(box.find('kit-aspick-or').textContent, 'or a new one');
    const row = (key) => box.all((n) => n.dataset.asset === key && n.classes.includes('kit-asset-row'))[0];
    row('git:site').click();
    assert.deepEqual(picked, ['git:site']);
    const bar = box.find('kit-aspick-give');
    const sec = bar.parent; assert.equal(sec.children[sec.children.indexOf(bar) - 1].dataset.asset, 'git:site', 'under the row chosen');
    const pick = bar.find('kit-rights-pick');
    assert.deepEqual(pick.children.map((b) => b.dataset.value), ['read', 'write']);
    assert.equal(pick.children.find((b) => b.getAttribute('aria-pressed') === 'true').dataset.value, 'read');
    pick.children[1].click();
    const go = bar.find('kit-aspick-go'); assert.equal(go.textContent, 'Give');
    go.click(); await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(given[0], ['git:site', 'write', 'write']);
    assert.equal(go.disabled, false, 'refused: it can be given again');
    /* A secret: Use only; kept as the server keeps it. */
    row('secret:KEY').click();
    const bar2 = box.find('kit-aspick-give');
    assert.deepEqual(bar2.find('kit-rights-pick').children.map((b) => b.dataset.value), ['use']);
    bar2.find('kit-aspick-go').click(); await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(given[1], ['secret:KEY', 'use', 'use']);
    /* Chosen again: closed. */
    row('secret:KEY').click();
    assert.equal(box.find('kit-aspick-give'), null);
});

test('the screens give from a conversation\'s tab: no Attach, no Detach; Settings › Access one line; its automatic sending in its repository', async () => {
    const app = web('app.js'); const html = web('index.html'); const css = web('style.css');
    const { SETTINGS_WORDS_FR } = await import('../server/settingswords.mjs');
    assert.doesNotMatch(html, /id="attach-(picker|open|rows|manage|box)"|id="panel-rows"|id="access-secrets"|id="secret-note"/, 'the old Attach and its lists are gone');
    assert.doesNotMatch(app, /function paintAttach|attachNew|'Detach'|set-acc-detach|Manage all assets|'Remove all'/);
    assert.equal((app.match(/KIT\.AssetPicker\(/g) ?? []).length, 1, 'one place gives');
    assert.match(app, /\$\('cassets-attach'\)\.addEventListener\('click', \(\) => \{ openGive\(\); \}\)/);
    assert.match(html, /id="access-assets"/);
    assert.match(app, /\$\('access-assets'\)\.addEventListener\('click', \(\) => \{ goTab\('assets'\); \}\)/);
    /* Kept from Settings › Access: its sign-in mailbox (not an asset), a repository's automatic sending, a secret's next start. */
    assert.match(html, /id="chapter-access"[\s\S]*id="signin-setup"[\s\S]*id="chapter-sharing"/);
    assert.match(app, /if \(!inMenu && !DEVICE && model\?\.here\?\.level === 'write'\) parts\.push\(autoSending\(from, chosen\.name\)\)/);
    assert.match(html, /id="cassets-note"/);
    assert.match(app, /secretNote\(chosen\.name, level !== 'none'\)/);
    /* Made in Give…: a live link given at Read watches, at Write proposes (as Attach did). */
    assert.match(app, /const targetLevel = \(level\) => \(level === 'write' \? 'propose' : 'watch'\)/);
    for (const k of ['set-give-go', 'set-give-all', 'set-acc-assets-1', 'set-acc-assets-n', 'set-acc-asset-1', 'set-acc-asset-n', 'set-secret-next-on', 'set-secret-next-off']) {
        assert.ok(k in SETTINGS_WORDS_FR, k);
        assert.match(app + web('kit.js'), new RegExp(`'${k}'`), k);
    }
    for (const cls of ['kit-aspick', 'kit-aspick-give', 'kit-aspick-go', 'access-assets']) assert.match(css, new RegExp(`\\.${cls}\\b`), cls);
});

/* A GROUP (assets step 5): only a label; « give the group » gives each member its own right, those that cannot are skipped. */
const MIXED = [
    { key: 'folder:photos', kind: 'folder', name: 'photos' },
    { key: 'folder:recipes', kind: 'folder', name: 'recipes' },
    { key: 'secret:KEY', kind: 'secret', name: 'KEY' },
    { key: 'secret:SHOP', kind: 'secret', name: 'SHOP' },
    { key: 'connexion:cal', kind: 'agenda', name: 'Agenda maison', live: true },
    { key: 'mailbox:news', kind: 'mailbox', name: 'news' },
];
test('a group\'s levels: every level one of its members takes, « None » first, in the table\'s order; a calendar\'s Read is Watch', () => {
    /* A calendar's Watch, Propose are Read, Write beside a folder: not offered twice. Alone, its own words. */
    assert.deepEqual(KIT.groupLevels(MIXED), ['none', 'read', 'write', 'use', 'frame', 'free']);
    assert.deepEqual(KIT.groupLevels([MIXED[4]]), ['none', 'watch', 'propose', 'frame', 'free']);
    assert.deepEqual(KIT.groupLevels([MIXED[0], { key: 'connexion:mcp', kind: 'acces', name: 'tools', live: true, target: { kind: 'browser' } }]), ['none', 'read', 'write', 'watch', 'propose', 'frame', 'free'], 'an access has no Read of its own');
    assert.deepEqual(KIT.groupLevels(MIXED.slice(0, 2)), ['none', 'read', 'write']);
    assert.deepEqual(KIT.groupLevels(MIXED, 'device'), ['none', 'read', 'write'], 'a device: folders and a mailbox only');
    assert.deepEqual(KIT.groupLevels([]), []);
    assert.equal(KIT.memberLevel(MIXED[4], 'read'), 'watch');
    assert.equal(KIT.memberLevel(MIXED[4], 'write'), 'propose');
    assert.equal(KIT.memberLevel(MIXED[4], 'frame'), 'frame');
    assert.equal(KIT.memberLevel(MIXED[5], 'write'), null, 'a mailbox copy only reads');
    assert.equal(KIT.memberLevel(MIXED[2], 'read'), null);
    assert.equal(KIT.memberLevel(MIXED[2], 'use', 'device'), null);
});

test('a holder\'s level of a group: the one all its members have, none, or « some » (how many of how many)', () => {
    const two = MIXED.slice(0, 2);
    assert.deepEqual(KIT.groupLevel(two, {}), { level: 'none', has: 0, of: 2 });
    assert.deepEqual(KIT.groupLevel(two, { 'folder:photos': 'read', 'folder:recipes': 'read' }), { level: 'read', has: 2, of: 2 });
    assert.deepEqual(KIT.groupLevel(two, { 'folder:photos': 'read' }), { level: 'some', has: 1, of: 2 });
    assert.deepEqual(KIT.groupLevel(two, { 'folder:photos': 'read', 'folder:recipes': 'write' }), { level: 'some', has: 2, of: 2 });
    /* A folder read and a calendar watched: both Read. A calendar alone keeps its own words. */
    assert.equal(KIT.groupLevel([MIXED[0], MIXED[4]], { 'folder:photos': 'read', 'connexion:cal': 'watch' }).level, 'read');
    assert.equal(KIT.groupLevel([MIXED[4]], { 'connexion:cal': 'watch' }).level, 'watch');
    /* A device: the secrets and the calendar are not counted (never given to a device). */
    assert.deepEqual(KIT.groupLevel(MIXED, { 'folder:photos': 'read', 'folder:recipes': 'read', 'mailbox:news': 'read' }, 'device'), { level: 'read', has: 3, of: 3 });
});

test('give the group: each member at the level, its own way of keeping it; a member that cannot is skipped, said once; « None » takes from all', () => {
    const read = KIT.groupFanOut({ members: MIXED, level: 'read', current: { 'folder:photos': 'read' } });
    assert.deepEqual(read.give.map((x) => [x.key, x.level, x.stored]), [['folder:recipes', 'read', 'read'], ['connexion:cal', 'watch', 'watch'], ['mailbox:news', 'read', 'read']], 'photos already reads: no call');
    assert.deepEqual(read.skip, [{ kind: 'secret', n: 2, levels: ['use'] }]);
    assert.equal(KIT.skippedSaid(read.skip), '2 skipped: Secret, Use only');
    const use = KIT.groupFanOut({ members: MIXED, level: 'use' });
    assert.deepEqual(use.give.map((x) => [x.key, x.stored]), [['secret:KEY', 'use'], ['secret:SHOP', 'use']], 'a secret kept as the server keeps it');
    assert.equal(KIT.skippedSaid(use.skip), '4 skipped: Folder, Read / Write only; Calendar, Watch / Propose / Frame / Free only; Mailbox, Read only');
    const write = KIT.groupFanOut({ members: MIXED, level: 'write' });
    assert.deepEqual(write.give.map((x) => [x.key, x.level]), [['folder:photos', 'write'], ['folder:recipes', 'write'], ['connexion:cal', 'propose']]);
    assert.equal(KIT.skippedSaid(write.skip), '3 skipped: Secret, Use only; Mailbox, Read only');
    /* None: from every member that has something, skipping none; a secret back to 'off'. */
    const none = KIT.groupFanOut({ members: MIXED, level: 'none', current: { 'folder:photos': 'read', 'secret:KEY': 'use', 'connexion:cal': 'watch' } });
    assert.deepEqual(none.give.map((x) => [x.key, x.stored]), [['folder:photos', 'none'], ['secret:KEY', 'off'], ['connexion:cal', 'none']]);
    assert.deepEqual(none.skip, []);
    assert.equal(KIT.skippedSaid(none.skip), '');
    /* A device: 'r' / 'rw', the others skipped (never given to a device); None: only those a device takes. */
    const dev = KIT.groupFanOut({ members: MIXED, level: 'write', holder: 'device' });
    assert.deepEqual(dev.give.map((x) => [x.key, x.stored]), [['folder:photos', 'rw'], ['folder:recipes', 'rw']]);
    assert.equal(KIT.skippedSaid(dev.skip), '4 skipped: Secret, not for a device; Calendar, not for a device; Mailbox, Read only');
    assert.deepEqual(KIT.groupFanOut({ members: MIXED, level: 'none', holder: 'device', current: { 'folder:photos': 'read' } }).give.map((x) => [x.key, x.stored]), [['folder:photos', null]]);
    assert.equal(KIT.skippedSaid([{ kind: 'secret', n: 1, levels: ['use'] }]), '1 skipped: Secret, Use only');
});

test('a group\'s « Who has it »: its levels offered, « some » pressed nowhere, how many said; a choice handed to the page', async () => {
    const levels = { conversation: KIT.groupLevels(MIXED.slice(0, 3)), device: KIT.groupLevels(MIXED.slice(0, 3), 'device') };
    const model = KIT.accessModel({ key: 'group', levels, holders: [
        { id: 'conversation:cuisine', name: 'Kitchen helper', level: 'some', sub: '1 of 3', parts: [{ name: 'photos', key: 'folder', level: 'read' }] },
        { id: 'conversation:coder', name: 'Coder', level: 'read' },
        { id: 'conversation:homework', name: 'Homework', level: 'none' },
        { id: 'device:d1', name: 'Kitchen tablet', level: 'read' },
    ] });
    assert.deepEqual(model.given.map((r) => [r.id, r.level]), [['conversation:cuisine', 'some'], ['conversation:coder', 'read'], ['device:d1', 'read']]);
    assert.deepEqual(model.others.map((r) => r.id), ['conversation:homework']);
    const changed = [];
    const list = KIT.AccessList(model, { key: 'group', name: 'Home', levels, onChange: (row, level) => { changed.push([row.id, level]); return true; } });
    const row = (who) => list.all((n) => n.dataset.conversation === who && n.classes.includes('given-row'))[0];
    const pick = row('cuisine').find('kit-rights-pick');
    assert.deepEqual(pick.children.map((b) => b.dataset.value), ['none', 'read', 'write', 'use']);
    assert.equal(pick.children.filter((b) => b.getAttribute('aria-pressed') === 'true').length, 0, 'mixed: none pressed');
    assert.match(row('cuisine').textContent, /1 of 3/);
    /* What it has of it, each with its right: nothing hidden behind the count. */
    assert.equal(row('cuisine').find('kit-access-parts').textContent, 'photosReads');
    assert.equal(row('coder').find('kit-access-parts'), null, 'all at one level: the pressed button says it');
    assert.deepEqual(list.all((n) => n.dataset.device === 'd1')[0].find('kit-rights-pick').children.map((b) => b.dataset.value), ['none', 'read', 'write']);
    pick.children[2].click(); await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(changed, [['conversation:cuisine', 'write']]);
    /* No member: nothing to give (the page says it is empty instead). */
    assert.deepEqual(KIT.accessModel({ key: 'group', levels: { conversation: [], device: [] }, holders: [{ id: 'conversation:x', name: 'X', level: 'none' }] }).others, []);
});

test('an asset\'s group, a chip: no group, its group, « New group… » made in place then placed', async () => {
    const placed = []; const made = [];
    const chip = KIT.GroupChip({ groups: GROUPS, value: 'g1', name: 'photos', onPlace: (id) => { placed.push(id); }, onMake: async (label) => { made.push(label); return made.length > 1; } });
    const sel = chip.find('kit-groupchip-sel');
    /* Where it is sorted in the list (#431): never to be taken for its access group (« Who has access »). */
    assert.deepEqual(sel.children.map((o) => [o.value, o.textContent]), [['', 'Not sorted'], ['g1', 'Home'], ['g2', 'Empty'], ['+new', 'New group…']]);
    assert.equal(sel.value, 'g1');
    assert.equal(sel.getAttribute('aria-label'), 'Where photos is sorted in the list');
    assert.equal(chip.find('kit-groupchip-label').textContent, 'Sorted in');
    const fire = async (node, type) => { for (const fn of node.listeners[type] ?? []) await fn({ preventDefault() {} }); };
    sel.value = ''; await fire(sel, 'change');
    assert.deepEqual(placed, [null], 'out of its group');
    const form = chip.find('kit-groupchip-form');
    assert.equal(form.hidden, true);
    sel.value = '+new'; await fire(sel, 'change');
    assert.deepEqual([form.hidden, sel.hidden, placed.length], [false, true, 1], 'a name asked, nothing placed yet');
    const input = form.children[0];
    input.value = '  '; await fire(form, 'submit');
    assert.deepEqual(made, [], 'no name, nothing made');
    input.value = 'Travail'; await fire(form, 'submit');
    assert.deepEqual(made, ['Travail']);
    assert.equal(form.children[1].disabled, false, 'refused: the name stays to fix');
    await fire(form, 'submit');
    assert.equal(form.children[1].disabled, true);
    /* Cancel: the chip again, on its group. */
    form.children[2].click();
    assert.deepEqual([form.hidden, sel.hidden, sel.value], [true, false, 'g1']);
    /* A head shows it among its chips, as a chip. */
    const head = KIT.AssetCard({ key: 'folder:photos', kind: 'folder', name: 'photos', chips: [{ node: chip }, { text: 'Folder' }] }, { size: 'head' });
    const chips = head.find('kit-chips');
    assert.equal(chips.children[0], chip);
    assert.ok(chip.classes.includes('kit-chip'));
    /* A group's own sign. */
    assert.equal(KIT.AssetIcon({ kind: 'group' }).dataset.kind, 'group');
    assert.ok(KIT.AssetIcon({ kind: 'group' }).children.length === 1);
});

test('the screens open a group in the one panel: who has it given to every member, its members, rename, remove; groups made from any view', async () => {
    const app = web('app.js');
    const { SETTINGS_WORDS_FR } = await import('../server/settingswords.mjs');
    assert.doesNotMatch(app, /function groupDetail|function groupPicker|giveValue|groupGiveShow|'Give all'|'Remove the group'|set-group-none-all/, 'the old group screen is gone');
    assert.match(app, /function groupPanel\(detail, group, items, \{ back, choose \}\)/);
    assert.match(app, /KIT\.AssetPanel\(card, \{ back: \{ onBack: [^}]*\} \}, parts, foot: \[rename, remove\], cls: 'as-group-panel' \}\)/);
    assert.match(app, /KIT\.accessModel\(\{ key: 'group', holders: groupHolders\(members\), levels \}\)/);
    assert.match(app, /KIT\.groupFanOut\(\{ members, level, holder: row\.holder, current: groupCurrent\(members, row\) \}\)/);
    assert.match(app, /KIT\.skippedSaid\(fan\.skip\)/);
    assert.match(app, /KIT\.GroupChip\(/, 'an asset\'s group, a chip on its head');
    assert.match(app, /chips: \[inMenu && groups && !own \? \{ node: groupChip\(chosen, groups\) \} : null, \.\.\.chipsOf\(chosen\)\]/);
    /* « + New group » above the list in either view, not only by group. */
    assert.match(app, /if \(!assetsQuery \|\| groupAdding\) pinned\.push\(newGroupBar\(\)\)/);
    assert.doesNotMatch(app, /if \(model\.view === 'group'\) pinned\.push\(newGroupBar\(\)\)/);
    /* Drag to a group kept. */
    assert.match(app, /if \(model\.view === 'group'\) dragToGroups\(\$\('assets-rows'\)\)/);
    for (const k of ['set-group-new', 'set-group-new-dots', 'set-group-name', 'set-group-add', 'set-group-cancel', 'set-group-of', 'set-group-in', 'set-group-has', 'set-group-per-asset', 'set-group-empty-hint',
        'set-group-rename', 'set-group-save', 'set-group-remove', 'set-group-remove-q', 'set-group-remove-yes', 'set-group-skipped-1', 'set-group-skipped-n', 'set-group-only', 'set-group-no-device']) {
        assert.ok(k in SETTINGS_WORDS_FR, k);
        assert.match(app + web('kit.js'), new RegExp(`'${k}'`), k);
    }
    for (const cls of ['as-group-panel', 'as-group-add', 'as-group-skipped', 'as-group-note', 'kit-groupchip-form']) assert.match(web('style.css') + app, new RegExp(`\\.?${cls}\\b`), cls);
});

test('a box\'s learning session in one state for its line: none, scheduled, running (kept), ended (kept)', () => {
    const now = Date.parse('2026-11-07T07:00:00Z');
    const s = { from: '2026-11-07T08:00:00Z', until: '2026-11-07T16:00:00Z' };
    assert.deepEqual(KIT.collectModel({ on: false, count: 0 }, now), { state: 'none' });
    assert.deepEqual(KIT.collectModel(null, now), { state: 'none' });
    assert.deepEqual(KIT.collectModel({ on: false, ...s, kept: 0 }, now), { state: 'scheduled', ...s });
    assert.equal(KIT.collectModel({ on: true, ...s, kept: 12 }, now + 3_600_000 * 2).kept, 12);
    assert.equal(KIT.collectModel({ on: true, ...s, kept: 12 }, now + 3_600_000 * 2).state, 'running');
    assert.equal(KIT.collectModel({ on: false, ...s, kept: 80 }, now + 10 * 3_600_000).state, 'ended', 'its end passed, before the clock turned it off');
    assert.deepEqual(KIT.collectModel({ on: false, last: { ...s, kept: 84 } }, now + 10 * 3_600_000), { state: 'ended', kept: 84, ...s });
});

test('idle (the tidy-up, 07-11): 12 h or more; never one that waits for you, never one asleep; said in hours, days, weeks', async () => {
    const H = 3600_000; const now = Date.parse('2026-11-07T12:00:00Z');
    assert.equal(KIT.IDLE_MS, 12 * H);
    assert.equal(KIT.idleFor(now - 11.9 * H, { now }), 0, 'under 12 h: not idle');
    assert.equal(KIT.idleFor(now - 12 * H, { now }), 12 * H, '12 h exactly: idle');
    assert.equal(KIT.idleFor(new Date(now - 30 * H).toISOString(), { now }), 30 * H, 'a date as text too');
    assert.equal(KIT.idleFor(now - 40 * H, { now, waits: true }), 0, 'waits for you: never');
    assert.equal(KIT.idleFor(now - 40 * H, { now, asleep: true }), 0, 'asleep already: never');
    assert.equal(KIT.idleFor(0, { now }), 0, 'nothing known: not idle');
    const list = KIT.tidyList([
        { id: 'fresh', at: now - 2 * H }, { id: 'quiet', at: now - 22 * H }, { id: 'old', at: now - 9 * 24 * H },
        { id: 'asks', at: now - 50 * H, waits: true }, { id: 'sleeps', at: now - 50 * H, asleep: true }, { id: 'hidden', at: now - 50 * H, hidden: true },
    ], now);
    assert.deepEqual(list.map((x) => x.id), ['old', 'quiet'], 'the idle ones only, the longest first');
    assert.equal(list[1].idle, 22 * H);
    assert.equal(KIT.idleWords(14 * H), 'idle for 14 h');
    assert.equal(KIT.idleWords(50 * H), 'idle for 2 d');
    assert.equal(KIT.idleWords(21 * 24 * H), 'idle for 3 wk');
    assert.equal(KIT.idleWords(90 * 24 * H), 'idle for 3 mo');
    const { SETTINGS_WORDS_FR } = await import('../server/settingswords.mjs');
    KIT.setWords((key, fallback) => SETTINGS_WORDS_FR[key] ?? fallback);
    try {
        assert.equal(KIT.idleWords(14 * H), 'rien depuis 14 h');
        assert.equal(KIT.idleWords(50 * H), 'rien depuis 2 j');
        assert.equal(KIT.idleWords(21 * 24 * H), 'rien depuis 3 sem.');
    } finally { KIT.setWords((key, fallback) => fallback); }
    /* A row says it in grey (its own class), in place of what it does now. */
    const row = KIT.ConvCard({ title: 'Main', state: 'ok', now: 'idle for 22 h', idle: true }, { size: 'row' });
    assert.ok(row.find('kit-conv-idle'));
    assert.equal(KIT.ConvCard({ title: 'Main', state: 'ok', now: 'restarting' }, { size: 'row' }).find('kit-conv-idle'), null);
});

/* A ROOM'S BAR (07-11): who is in it as up to 3 small stacked avatars on its right, a click opens the list. */
const ROOM = { id: 'r1', name: 'Family room', members: [
    { id: 'm4', kind: 'person', ref: 'owner', name: 'Owner' }, { id: 'm3', kind: 'box', ref: 'b1', name: 'Kitchen box' },
    { id: 'm2', kind: 'ai', ref: 'devoirs', name: 'Homework' }, { id: 'm1', kind: 'ai', ref: 'cuisine', name: 'Kitchen helper', host: true }] };
test('room members at a glance: the one that welcomes first, then its AIs, people, boxes; never more than 3 circles', () => {
    const m = KIT.memberStackModel(ROOM.members);
    assert.deepEqual(m.names, ['Kitchen helper', 'Homework', 'Owner', 'Kitchen box']);
    assert.deepEqual(m.shown.map((x) => x.name), ['Kitchen helper', 'Homework'], 'over 3: two avatars and "+2"');
    assert.equal(m.more, 2); assert.equal(m.shown[0].host, true);
    const three = KIT.memberStackModel(ROOM.members.slice(1));
    assert.deepEqual(three.shown.map((x) => x.name), ['Kitchen helper', 'Homework', 'Kitchen box']); assert.equal(three.more, 0);
    assert.deepEqual(KIT.memberStackModel([]), { shown: [], more: 0, names: [] });
    assert.equal(KIT.memberStackModel(ROOM.members, { max: 1 }).more, 4, 'one circle: "+4" alone');
});
test('room members drawn: in the page\'s own button (its id kept), avatars then "+n", the names said; a click opens', () => {
    let opened = 0;
    const own = document.createElement('button'); own.id = 'salon-who';
    const b = KIT.MemberStack(ROOM.members, { button: own, label: '1 person · 2 AIs · 1 box', onOpen: () => { opened += 1; } });
    assert.equal(b, own); assert.equal(b.id, 'salon-who'); assert.ok(b.classes.includes('kit-stack'));
    const parts = kids(b);
    assert.equal(parts.length, 3);
    assert.deepEqual(parts.slice(0, 2).map((a) => [a.className, a.textContent, a.dataset.kind]), [['kit-av', 'K', 'ai'], ['kit-av', 'H', 'ai']]);
    assert.ok(parts[2].classes.includes('kit-stack-more')); assert.equal(parts[2].textContent, '+2');
    assert.equal(b.getAttribute('aria-label'), '1 person · 2 AIs · 1 box: Kitchen helper, Homework, Owner, Kitchen box');
    b.click(); assert.equal(opened, 1);
    /* Drawn again (the room read again): the same button, its avatars replaced, not added. */
    KIT.MemberStack(ROOM.members.slice(1), { button: own });
    assert.deepEqual(kids(own).map((a) => a.dataset.kind), ['ai', 'ai', 'box']);
    assert.ok(kids(own)[2].find('kit-stack-box'), 'a box: its sign, not an initial');
});

/* A ROOM'S SETTINGS (07-11): each change saved at once -- one change, one request, or none. */
test('a room\'s change saved at once: its name, an AI or a box in or out, the one that welcomes; nothing when nothing changes', () => {
    assert.deepEqual(KIT.roomPatch(ROOM, { name: '  Home  ' }), { name: 'Home' });
    assert.equal(KIT.roomPatch(ROOM, { name: 'Family room' }), null, 'the same name');
    assert.equal(KIT.roomPatch(ROOM, { name: '   ' }), null, 'empty: the field shows its name again');
    assert.deepEqual(KIT.roomPatch(ROOM, { ai: 'factures', on: true }), { add: { conversations: ['factures'] } });
    assert.equal(KIT.roomPatch(ROOM, { ai: 'devoirs', on: true }), null, 'in already');
    assert.deepEqual(KIT.roomPatch(ROOM, { ai: 'devoirs', on: false }), { remove: ['m2'] });
    assert.equal(KIT.roomPatch(ROOM, { ai: 'factures', on: false }), null, 'not in it');
    assert.deepEqual(KIT.roomPatch(ROOM, { box: 'b2', on: true }), { add: { boxes: ['b2'] } });
    assert.deepEqual(KIT.roomPatch(ROOM, { box: 'b1', on: false }), { remove: ['m3'] });
    /* A box and an AI never mixed up: the same ref, another kind. */
    assert.equal(KIT.roomPatch({ members: [{ id: 'x', kind: 'box', ref: 'cuisine', name: 'Box' }] }, { ai: 'cuisine', on: false }), null);
    assert.deepEqual(KIT.roomPatch(ROOM, { host: 'devoirs' }), { host: 'm2' });
    assert.equal(KIT.roomPatch(ROOM, { host: 'cuisine' }), null, 'welcomes already');
    assert.equal(KIT.roomPatch(ROOM, { host: 'factures' }), null, 'not of the room');
    assert.equal(KIT.roomPatch(ROOM, {}), null);
});

test('a room\'s settings: the chapters of every settings page, saved at once (no Cancel / Save), « Welcomes » once, danger last', () => {
    const app = web('app.js'); const html = web('index.html');
    const page = html.slice(html.indexOf('<div id="salon-new"'), html.indexOf('<div id="assets"'));
    const chapters = [...page.matchAll(/<details class="chapter" id="([a-z-]+)" data-chapter="(room-[a-z]+)"/g)].map((m) => m[2]);
    assert.deepEqual(chapters, ['room-general', 'room-ais', 'room-assets', 'room-voice', 'room-advanced']);
    assert.doesNotMatch(page, /salon-new-cancel|set-room-save|set-room-cancel|room-group|sub-head|salon-new-host/);
    assert.equal((page.match(/data-said="set-room-welcomes"/g) ?? []).length, 0, 'the pill is drawn on the row that welcomes only');
    assert.equal((app.match(/uiSaid\('set-room-welcomes'/g) ?? []).length, 1);
    assert.match(app, /KIT\.roomPatch\(r, change\)/);
    assert.match(app, /\$\('salon-new-actions'\)\.hidden = Boolean\(editing\)/, '« Create » for a new room only');
    /* Its bar: one line, the members on its right before the gear, no line of counts under the name. */
    assert.match(app, /sub: \[live\], actions: \[\$\('salon-who'\), views\]/);
    assert.doesNotMatch(app, /\\u25BE`\)/);
});

/* DEVICE MODE (/c/, assets step 6): the same list and panel, scoped to the device; read-only by its rights, no New, no Give. */
const ME = { conversation: 'cuisine', work: 'kept', chatOnly: false,
    resources: [{ name: 'recipes', access: 'read', type: 'folder' }, { name: 'site', access: 'read', type: 'git' }],
    shared: [{ name: 'recipes', type: 'folder', access: 'write' }, { name: 'family-photos', type: 'folder', access: 'read' }, { name: 'news', type: 'mailbox', access: 'read' }] };

test('what a device sees: its conversation\'s work and what is attached to it, then what was given to the device; the larger right holds', () => {
    const items = KIT.deviceItems(ME);
    assert.deepEqual(items.map((i) => [i.key, i.right.level, i.via]), [
        ['folder:work', 'write', 'work'], ['folder:recipes', 'write', 'device'], ['git:site', 'read', 'conversation'], ['folder:family-photos', 'read', 'device'], ['mailbox:news', 'read', 'device']]);
    for (const i of items) assert.equal(i.right.holder, 'device');
    assert.equal(items.find((i) => i.name === 'site').sub, 'With cuisine');
    assert.equal(items.find((i) => i.name === 'news').sub, 'Given to this device');
    /* Given its chat alone: only what was given to the device itself. */
    assert.deepEqual(KIT.deviceItems({ ...ME, chatOnly: true }).map((i) => i.key), ['folder:recipes', 'folder:family-photos', 'mailbox:news']);
    /* No conversation (a device given folders only): those, and nothing else of the owner's. */
    assert.deepEqual(KIT.deviceItems({ shared: [{ name: 'album', type: 'folder', access: 'read' }] }).map((i) => i.key), ['folder:album']);
    assert.deepEqual(KIT.deviceItems({}), []);
    /* Its work on the disk of its machine: not offered. */
    assert.equal(KIT.deviceItems({ ...ME, work: 'disk' }).some((i) => i.name === 'work'), false);
});

test('the list, scoped to a device: by type, never by group, nothing to make or give; the owner\'s scopes keep New and Give', () => {
    const items = KIT.deviceItems(ME);
    const m = KIT.assetListModel({ items, groups: GROUPS, by: 'group', scope: 'device:p1', kinds: KINDS });
    assert.equal(m.view, 'type');
    assert.deepEqual([m.canGroup, m.canNew, m.canGive], [false, false, false]);
    assert.deepEqual(m.sections.map((s) => s.kind), ['git', 'folder', 'mailbox']);
    for (const scope of ['all', 'conversation:cuisine']) {
        const own = KIT.assetListModel({ items: ITEMS, scope });
        assert.deepEqual([own.canNew, own.canGive], [true, true], scope);
    }
    /* Drawn: the same AssetCard rows, each with its right read (a badge, never a picker); no group head, no « + ». */
    const list = KIT.AssetList(m, { rowCls: 'as-row' });
    assert.equal(list.dataset.scope, 'device');
    const rows = list.all((n) => n.classes.includes('as-row'));
    assert.equal(rows.length, 5);
    assert.equal(list.all((n) => n.classes.includes('kit-rights-pick')).length, 0);
    assert.deepEqual(rows.map((r) => r.find('kit-rights').dataset.level), ['read', 'write', 'write', 'read', 'read']);
    assert.equal(list.find('kit-aslist-fold'), null);
    /* Opened: the one panel, its right on its head, and nothing to give, rename or delete. */
    const site = items.find((i) => i.name === 'site');
    const panel = KIT.AssetPanel(site, { back: { label: '‹ Files', onBack: () => {} }, parts: [document.createElement('div')] });
    assert.equal(panel.find('as-back').textContent, '‹ Files');
    assert.equal(panel.find('kit-asset-head').find('kit-rights').textContent, 'Reads');
    assert.equal(panel.find('kit-access'), null);
    assert.equal(panel.find('as-foot'), null);
});

test('a device\'s own sharing on the same pieces: its panel (head gestures, its things, its foot); who has a thing without « Give to… »', () => {
    const fold = document.createElement('button');
    const panel = KIT.AssetPanel({ key: 'device:d1', kind: 'device', name: 'Kitchen tablet', sub: '2 things' }, { actions: [fold], parts: [{ title: 'What it has', body: [] }], foot: [document.createElement('button')] });
    assert.ok(panel.find('kit-asset-head').find('kit-asset-side').children.includes(fold));
    const box = KIT.AccessList(KIT.accessModel({ key: 'folder', holders: [{ id: 'device:d1', name: 'Kitchen tablet', value: 'r' }] }), { key: 'folder', name: 'recipes', title: '', give: false });
    assert.equal(box.find('kit-access-give'), null);
    assert.equal(box.find('as-chapter'), null);
    assert.equal(box.all((n) => n.classes.includes('given-row')).length, 1);
    /* A conversation given to a device: its parts are its levels (Terminal, Chat, Both), « None » takes it back. */
    assert.deepEqual(KIT.RightsPicker({ key: 'conversation', holder: 'device', value: 'rw' }).children.map((b) => [b.dataset.value, b.getAttribute('aria-pressed')]),
        [['none', 'false'], ['terminal', 'false'], ['chat', 'true'], ['both', 'false']]);
});

test('the screens: /c/ draws its Files with the one list and panel scoped to the device; the owner\'s device sharing with the kit\'s pieces', async () => {
    const app = web('app.js'); const device = web('device.html');
    const { SETTINGS_WORDS_FR } = await import('../server/settingswords.mjs');
    assert.match(app, /KIT\.deviceItems\(/);
    assert.match(app, /assetListModel\(\{[^}]*scope: `device:\$\{pairing\}`/);
    assert.match(device, /id="files-assets"/);
    assert.match(device, /id="files-panel"/);
    /* The owner's side: a device's card, by thing, the basket and a conversation's Sharing, on the kit's pieces. */
    assert.doesNotMatch(app, /function levelControl|function partsControl|const rightControl|const fixedRight|function grantRow/, 'the old controls are gone');
    assert.match(app, /function devicePanel\(/);
    assert.match(app, /KIT\.AccessList\(KIT\.accessModel\(\{ key: 'conversation'/);
    for (const k of ['set-dev-given', 'set-dev-with', 'set-dev-work', 'set-dev-files', 'set-dev-has', 'set-dev-revoke', 'set-dev-revoke-q', 'set-dev-revoke-yes', 'set-dev-more', 'set-dev-rename', 'set-dev-add', 'set-dev-added', 'set-dev-remove', 'set-dev-not-shared', 'set-dev-share', 'set-dev-things-1', 'set-dev-things-n', 'set-dev-chat-off', 'set-dev-save', 'set-dev-name', 'set-dev-collapse', 'set-dev-expand', 'set-dev-seen']) {
        assert.ok(k in SETTINGS_WORDS_FR, k);
        assert.ok(SETTINGS_WORDS_FR[k].length <= 48, k);
        assert.doesNotMatch(SETTINGS_WORDS_FR[k], /\b(tu|ton|ta|tes)\b/i, k);
        assert.match(app + web('kit.js'), new RegExp(`'${k}'`), k);
    }
});

test('one confirmation in the page: no question drawn by hand; each asked by the kit, its ids kept for the page\'s hooks', () => {
    const app = web('app.js'); const index = web('index.html');
    assert.match(index, /<div id="m-confirm" class="m-confirm" hidden><\/div>/);
    assert.match(index, /<div id="machines-confirm" class="callout" hidden><\/div>/);
    assert.match(app, /KIT\.InlineConfirm\(null, \{ element: \$\('m-confirm'\)[^]*?ids: \{ question: 'm-confirm-text', yes: 'm-confirm-yes', cancel: 'm-confirm-no' \}/);
    assert.match(app, /KIT\.InlineConfirm\(null, \{ element: \$\('machines-confirm'\)[^]*?ids: \{ question: 'machines-confirm-text', yes: 'machines-confirm-yes', cancel: 'machines-confirm-no' \}/);
    assert.match(app, /function takeBack\(button, question, yes, run\) \{\n\s+KIT\.InlineConfirm\(button,/);
    assert.match(app, /function confirmDelete\(\) \{[^]*?KIT\.InlineConfirm\(null, \{ element: box/);
    assert.doesNotMatch(app, /keep: uiSaid\(/, 'the way out is Cancel, everywhere');
    /* A file met twice: the way out first, the choice the page proposes last, on both pages. */
    for (const page of [index, web('device.html')]) assert.match(page, /id="files-ask-skip"[^]*?id="files-ask-replace"[^]*?id="files-ask-keep" class="primary"/);
});
