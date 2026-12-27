/* THE PORT OF THE BOX IS NEVER LEFT OPEN (26-12): after a failure, a new try, or a sheet that is left while the browser
   was still being asked, every port that was opened is closed -- « Try again » never meets « already open ». The sheet
   (web/boxone.js) runs here on a bare stand-in of the page's elements and a port that counts, and refuses to open twice
   as a real one does (InvalidStateError). */
import { test } from 'node:test';
import assert from 'node:assert/strict';

class Node_ {
    constructor(tag) { this.tag = tag; this.children = []; this.dataset = {}; this.handlers = {}; this.style = {}; this.classList = { toggle() {}, add() {}, remove() {} }; this.textContent = ''; this.attrs = {}; }
    get childNodes() { return this.children; }
    get firstChild() { return this.children[0] ?? null; }
    get lastChild() { return this.children.at(-1) ?? null; }
    append(...n) { this.children.push(...n.filter((x) => typeof x === 'object')); }
    replaceChildren(...n) { this.children = n.filter((x) => typeof x === 'object'); }
    addEventListener(type, fn) { this.handlers[type] = fn; }
    setAttribute(k, v) { this.attrs[k] = v; }
    querySelector() { return null; }
    querySelectorAll() { return []; }
    focus() {}
    find(act) { if (this.dataset.act === act) return this; for (const c of this.children) { const f = c.find?.(act); if (f) return f; } return null; }
}
const kit = new Proxy({}, { get: () => () => new Node_('kit') });
globalThis.document = { createElement: (tag) => new Node_(tag), createDocumentFragment: () => new Node_('frag') };
globalThis.clavariumKit = kit;
globalThis.MutationObserver = class { observe() {} disconnect() {} };
const { boxSheet } = await import('../web/boxone.js');

const FAST = { settleMs: 0, pollMs: 10, pairMs: 100, joinMs: 100, findMs: 100, tryMs: 20, retryMs: 5, doneMs: 30 };
const later = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const until = async (what, ok) => { for (let i = 0; i < 400; i++) { if (ok()) return; await later(5); } assert.fail(`waited for ${what}`); };

/* The box's side: ports that count, and a browser that refuses to open an open port. */
function rig({ silent = 0, ask = null, flashOnly = false, mode = 'asset', extra = {} } = {}) {
    const cables = [];
    const log = { invalid: 0, silent, asked: [], reports: [], done: 0, released: 0 };
    const reopen = async (how) => {
        log.asked.push(how?.click === true);
        if (ask) await ask;
        if (cables.some((c) => c.open)) { log.invalid++; throw Object.assign(new Error('The port is already open.'), { name: 'InvalidStateError' }); }
        const c = { open: true, closes: 0 };
        c.port = { async close() { c.closes++; c.open = false; } };
        c.link = {
            async close() { c.linkClosed = true; },
            async who() { return { id: '', firmware: '', room: '', wifi: 'no network' }; },
            async scan() { if (log.silent > 0) { log.silent--; throw new Error('the box did not answer'); } return [{ ssid: 'Maison', rssi: -50, secure: true }]; },
        };
        cables.push(c);
        return { port: c.port, link: c.link, release: async () => { log.released++; await c.link.close(); await c.port.close(); } };
    };
    const sheet = boxSheet({ say: (k, en, v) => String(en).replace(/\{(\w+)\}/g, (m, x) => v?.[x] ?? m), name: 'Box', where: 'home', mode, way: () => 'serial', timing: FAST, reopen, boxes: async () => [], pairCode: async () => ({}), flash: async () => ({ ok: true, text: 'flashed' }), flashOnly, report: (ok, text) => log.reports.push({ ok, text }), onDone() { log.done++; }, onCancel() {}, ...extra });
    return { sheet, cables, log, click: (act) => sheet.root.find(act).handlers.click() };
}

test('(a) the box does not answer: the port opened is closed before « Try again » is offered', async () => {
    const r = rig({ silent: 2 });
    r.click('resume');
    await until('the error', () => r.sheet.state() === 'err');
    assert.equal(r.cables.length, 1);
    await until('the port closed', () => !r.cables[0].open);
    assert.equal(r.cables[0].closes, 1);
});

test('(b) « Try again » twice in a row: never a second open on an open port, and the third one gets through', async () => {
    const r = rig({ silent: 2 });
    r.click('resume');
    await until('the first error', () => r.sheet.state() === 'err');
    r.click('retry');
    await until('the second try is on its way', () => r.cables.length === 2);
    await until('the second error', () => r.sheet.state() === 'err' && !r.cables[1].open);
    r.click('retry');
    await until('the box is found', () => r.sheet.state() === 'name');
    assert.equal(r.log.invalid, 0, 'no InvalidStateError was met');
    assert.deepEqual(r.cables.map((c) => c.open), [false, false, true], 'only the live one is open');
});

test('(c) the sheet is left while the browser is still being asked: the port that arrives is closed, nothing goes on', async () => {
    let arrive; const ask = new Promise((r) => { arrive = r; });
    const r = rig({ ask });
    r.click('resume');
    await later(20);
    r.sheet.destroy();
    arrive();
    await until('the port arrived', () => r.cables.length === 1);
    await until('closed', () => !r.cables[0].open);
    await later(40);
    assert.notEqual(r.sheet.state(), 'name', 'the run did not go on to the next step');
    assert.equal(r.cables[0].closes, 1);
});

/* (d-g) 26-12, the Wi-Fi is a step of its own (design 25-12, route B): the writing ends at « Installed » and touches no port. */
test('(d) after the writing: « Installed », the port never asked or opened, a button for the Wi-Fi', async () => {
    const r = rig();
    r.click('install');
    await until('installed', () => r.sheet.state() === 'done');
    await later(60);
    assert.equal(r.sheet.state(), 'done', 'it stays there, nothing goes on by itself');
    assert.deepEqual(r.log.asked, [], 'the port was never asked for');
    assert.equal(r.cables.length, 0, 'no port was opened');
    assert.ok(r.sheet.root.find('wifi'), 'one button for the Wi-Fi');
    assert.ok(r.sheet.root.find('finish'), 'and a way to stop here');
});

test('(e) the Wi-Fi button asks for the box once, by a click, and goes on to the name', async () => {
    const r = rig();
    r.click('install');
    await until('installed', () => r.sheet.state() === 'done');
    r.click('wifi');
    await until('the name', () => r.sheet.state() === 'name');
    assert.deepEqual(r.log.asked, [true], 'one search, started by the tap');
    assert.equal(r.cables.length, 1);
    assert.equal(r.log.invalid, 0);
});

test('(f) the AI wants the writing alone: « Installed » is the end, reported once, no Wi-Fi button', async () => {
    const r = rig({ flashOnly: true, mode: 'job' });
    r.click('install');
    await until('installed', () => r.sheet.state() === 'done');
    assert.equal(r.sheet.root.find('wifi'), null);
    assert.deepEqual(r.log.reports, [{ ok: true, text: 'flashed' }]);
    /* The AI is answered: the card goes by itself (one authorization, rule 10), with no « Done » left to tap. */
    assert.equal(r.sheet.root.find('finish'), null);
    await until('closed by itself', () => r.log.done === 1);
});

test('(g) the AI asked for the Wi-Fi too and the owner stops at « Installed »: the AI is told once', async () => {
    const r = rig({ mode: 'job' });
    r.click('install');
    await until('installed', () => r.sheet.state() === 'done');
    assert.deepEqual(r.log.reports, [], 'nothing is told while the Wi-Fi may still come');
    r.click('finish');
    r.click('finish');
    assert.equal(r.log.reports.length, 1);
    assert.equal(r.log.reports[0].ok, true);
    assert.match(r.log.reports[0].text, /Wi-Fi/);
});

/* (h-j) 26-12, the one cable (boxusb.js): the sheet never keeps the box to itself -- it hands it back on every path. */
test('(h) the sheet is left with the box held: the one cable is handed back', async () => {
    const r = rig();
    r.click('resume');
    await until('the box is found', () => r.sheet.state() === 'name');
    const before = r.log.released;
    r.sheet.destroy();
    await until('handed back', () => r.log.released > before);
});

test('(i) the box does not answer: it is handed back before « Try again » is offered', async () => {
    const r = rig({ silent: 2 });
    r.click('resume');
    await until('the error', () => r.sheet.state() === 'err');
    await until('handed back', () => r.log.released >= 1);
});

test('(j) busy here (another use holds the box) is its own line, not « box not found »: said in the sheet', async () => {
    const { portProblem, errorKind } = await import('../web/boxone.js');
    const held = Object.assign(new Error('the box is in use (journal)'), { kind: 'busy', reason: 'journal' });
    assert.equal(errorKind(held, 'wifi'), 'notfound');
    assert.equal(portProblem(held), 'locked');
    const elsewhere = Object.assign(new Error('the port is in use'), { kind: 'busy', reason: '' });
    assert.equal(portProblem(elsewhere), 'busy');
});

/* PROGRAM THE BOX IN ONE GESTURE (27-12): it starts by itself, the box is looked for again after the writing and checked, then it
   closes by itself -- never a second tap. A box that does not come back is said in one line, and « Try again » looks again, writing nothing. */
test('(k) one gesture: the writing starts by itself, the box is checked after it, the sheet closes by itself', async () => {
    let verified = 0;
    const r = rig({ flashOnly: true, extra: { oneGesture: true, verify: async () => { verified++; return { ok: true }; } } });
    await until('closed by itself', () => r.log.done === 1);
    assert.equal(verified, 1, 'the box was looked for again');
    assert.equal(r.sheet.root.find('install'), null, 'no button was needed');
    assert.equal(r.sheet.root.find('finish'), null, 'and none is left');
});

test('(l) one gesture: a box that does not come back says so; Try again looks again and writes nothing more', async () => {
    let tries = 0; let wrote = 0;
    const r = rig({ flashOnly: true, extra: { oneGesture: true, flash: async () => { wrote++; return { ok: true, text: 'flashed' }; }, verify: async () => (++tries < 2 ? { ok: false, text: 'the box did not come back' } : { ok: true }) } });
    await until('the error', () => r.sheet.state() === 'err');
    assert.equal(wrote, 1);
    r.click('retry');
    await until('closed by itself', () => r.log.done === 1);
    assert.equal(wrote, 1, 'nothing was written again');
    assert.equal(tries, 2);
});
