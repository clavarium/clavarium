/* What the AI sees of its frame (pages.mjs): the layout a signed-in screen measures (touch `layout`, geometry and component names only)
   and the picture it draws on request (page_look). Bounds, signed-in only, memory only, ceilings, one conversation sees only its frame. */
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { Pages } from '../server/pages.mjs';
import { LOOK_LIMITS, checkLayout } from '../server/pagetemplates.mjs';
import { toolResult, pagesConnector, PAGE_TOOLS } from '../server/pagetools.mjs';

function bench(access = 'account', template = 'focus', on = ['one', 'two']) {
    const clock = { t: Date.parse('2026-12-31T10:00:00Z') };
    const pages = new Pages({ now: () => clock.t, authOf: () => 'me' });
    const made = pages.create({ template, access });
    const page = made.page;
    for (const c of on) pages.attach(page.id, c, { share: true });
    const open = () => pages.open(page.id, { request: {}, code: made.code }).session;
    const layout = (c = 'one') => pages.listFor(c)[0].frame.layout;
    return { clock, pages, page, open, layout, tick: (ms) => { clock.t += ms; pages.tick(); } };
}
const item = (extra = {}) => ({ c: 'stat', x: 10, y: 20, w: 300, h: 80, f: 0, ...extra });
const lay = (extra = {}) => ({ kind: 'layout', tab: 'f1', w: 1000, h: 700, mode: 'fit', zoom: 100, scale: 100, fill: 40, gap: 200, scrolls: false, items: [item()], ...extra });

test('layout bounds, types and unknown fields: refused, never cut, never kept', () => {
    const b = bench(); const s = b.open();
    const bad = [{ w: 10 }, { w: 9000 }, { mode: 'zoom' }, { fill: 101 }, { fill: -1 }, { gap: 20001 }, { scrolls: 1 }, { zoom: 5 }, { scale: 20 }, { extra: 1 }, { tab: 'x' }, { items: 'no' },
        { items: Array.from({ length: LOOK_LIMITS.items + 1 }, () => item()) }, { items: [item({ c: 'my secret text' })] }, { items: [item({ c: 'p' })] }, { items: [item({ text: 'hello' })] },
        { items: [item({ x: 1.5 })] }, { items: [item({ w: -1 })] }, { items: [item({ h: 99999 })] }, { items: [item({ f: 8 })] }, { items: [null] }, { items: [[1]] }];
    for (const x of bad) { assert.equal(b.pages.screenEvent(b.page.id, lay(x), s).status, 'refused', JSON.stringify(x).slice(0, 80)); b.tick(2500); }
    assert.equal(checkLayout(lay({ items: Array.from({ length: LOOK_LIMITS.items }, () => item()) })).ok, true, 'the limit itself is allowed');
    assert.equal(b.layout(), undefined, 'nothing refused was kept');
});

test('the AI reads geometry and component names only, with flags and an age', () => {
    const b = bench(); const s = b.open();
    assert.equal('layout' in b.pages.listFor('one')[0].frame, false, 'absent is not empty');
    b.pages.screenEvent(b.page.id, lay({ w: 1004, items: [item({ f: 1 }), item({ c: 'text', f: 6, y: 120 })] }), s);
    b.tick(7000);
    const [l] = b.layout();
    assert.deepEqual(Object.keys(l).sort(), ['age_s', 'fill', 'gap', 'h', 'items', 'mode', 'scale', 'scrolls', 'w', 'zoom']);
    assert.equal(l.w, 1000, 'the body size is rounded to 10');
    assert.equal(l.age_s, 10);
    assert.deepEqual(l.items[0], { c: 'stat', x: 10, y: 20, w: 300, h: 80, overflow: true });
    assert.deepEqual(l.items[1], { c: 'text', x: 10, y: 120, w: 300, h: 80, clipped: true, tooSmall: true });
    for (const it of l.items) for (const k of Object.keys(it)) assert.ok(['c', 'x', 'y', 'w', 'h', 'overflow', 'clipped', 'tooSmall'].includes(k), k);
});

test('only a signed-in screen counts; one entry per screen and frame; a frame never shows another\'s', () => {
    const pub = bench('none', 'full', ['one']);
    assert.equal(pub.pages.screenEvent(pub.page.id, lay()).status, 'refused');
    const code = bench('code', 'full', ['one']); const c = code.open();
    assert.equal(code.pages.screenEvent(code.page.id, lay(), c).reason, 'not counted');
    assert.equal(code.layout(), undefined);
    const b = bench(); const s = b.open();
    b.pages.screenEvent(b.page.id, lay({ fill: 10 }), s); b.tick(2500);
    b.pages.screenEvent(b.page.id, lay({ fill: 20 }), s);
    b.pages.screenEvent(b.page.id, lay({ tab: 'f2', fill: 77 }), s);
    assert.deepEqual(b.layout('one').map((l) => l.fill), [20]);
    assert.deepEqual(b.layout('two').map((l) => l.fill), [77]);
});

test('rate: one report per 2 s per screen and frame, 60 per 10 s per page; a lost session and a new html clear it', () => {
    const b = bench(); const s = b.open();
    assert.equal(b.pages.screenEvent(b.page.id, lay(), s).status, 'shown');
    assert.equal(b.pages.screenEvent(b.page.id, lay(), s).status, 'limited');
    b.tick(LOOK_LIMITS.everyMs + 1);
    assert.equal(b.pages.screenEvent(b.page.id, lay(), s).status, 'shown');
    const many = Array.from({ length: 70 }, () => b.open()); let limited = 0;
    for (const x of many) { if (b.pages.screenEvent(b.page.id, lay(), x).status === 'limited') limited++; }
    assert.ok(limited > 0, 'the page ceiling holds');
    b.tick(LOOK_LIMITS.windowMs + 1); b.pages.screenEvent(b.page.id, lay(), s);
    assert.equal(b.layout().length > 0, true);
    b.pages.send('one', { html: '<p>new</p>' });
    assert.equal(b.layout('one'), undefined, 'a new html forgets what was measured of the old one');
    b.tick(3000); b.pages.screenEvent(b.page.id, lay(), s);
    b.pages.revoke(b.page.id);
    assert.equal(b.layout(), undefined, 'gone with the session');
});

/* ---- the picture ---- */
/* A structurally whole WebP (lossless header) of a given size; `pad` extra payload bytes. */
const webp = (w = 800, h = 600, pad = 0) => {
    const payload = Buffer.alloc(5 + pad + ((5 + pad) & 1)); payload[0] = 0x2f; payload.writeUInt32LE((w - 1) | ((h - 1) << 14), 1);
    const head = Buffer.alloc(20); head.write('RIFF', 0); head.writeUInt32LE(12 + payload.length, 4); head.write('WEBPVP8L', 8); head.writeUInt32LE(5 + pad, 16);
    return Buffer.concat([head, payload]);
};
const b64 = (buf) => buf.toString('base64');
/* A screen that answers a look with `reply(message)` (or stays silent). */
function screen(b, session, reply) {
    const seen = [];
    b.pages.subscribe(b.page.id, (m) => { if (m.t === 'look') { seen.push(m); const r = reply?.(m); if (r) setImmediate(() => b.pages.shot(b.page.id, session, { look: m.id, tab: m.tab, ...r })); } }, session);
    return seen;
}
const ok = (buf = webp()) => ({ type: 'webp', data: b64(buf) });

test('a look asks one signed-in screen and returns the picture, for the frame of the asker only', async () => {
    const b = bench(); const s = b.open(); const seen = screen(b, s, () => ok());
    b.pages.screenEvent(b.page.id, lay(), s);
    const r = await b.pages.look('one', {});
    assert.equal(r.status, 'shown'); assert.deepEqual([r.w, r.h, r.type], [800, 600, 'webp']); assert.equal(r.image.mimeType, 'image/webp');
    assert.equal(seen.length, 1); assert.equal(seen[0].tab, 'f1');
    assert.equal(JSON.stringify(seen[0]).includes('two'), false);
    b.tick(LOOK_LIMITS.everyMs + 1);
    const r2 = await b.pages.look('two', {});
    assert.equal(seen[1].tab, 'f2', 'each conversation asks for its own frame');
    assert.equal(r2.status, 'shown');
});

test('refusals are clear: no signed-in screen, a public page, too big, too wide, not an image, a wrong id, a silent screen', async () => {
    const b = bench();
    assert.match((await b.pages.look('one', {})).reason, /no screen/);
    const s = b.open();
    screen(b, 'not-a-session', () => ok());
    assert.match((await b.pages.look('one', {})).reason, /no screen/, 'an unknown session is no screen');
    const pub = bench('none', 'full', ['one']);
    assert.match((await pub.pages.look('one', {})).reason, /signed-in/);
    const cases = [[{ type: 'webp', data: b64(webp(800, 600, LOOK_LIMITS.bytes)) }, /too large/], [ok(webp(1601, 100)), /too wide|too large|1600/], [ok(webp(100, 1601)), /1600/],
        [{ type: 'webp', data: b64(Buffer.from('hello world, not an image at all ..........')) }, /not an image/], [{ type: 'webp', data: '!!!' }, /not an image/], [{ type: 'svg', data: b64(webp()) }, /not an image/], [{ error: 'cannot draw' }, /screen could not/]];
    for (const [reply, why] of cases) {
        const c = bench(); const cs = c.open(); screen(c, cs, () => reply);
        const r = await c.pages.look('one', {});
        assert.equal(r.status, 'refused', JSON.stringify(reply).slice(0, 40)); assert.match(r.reason, why);
        assert.equal(r.image, undefined);
    }
    const c = bench(); const cs = c.open();
    c.pages.subscribe(c.page.id, (m) => { if (m.t === 'look') { c.pages.shot(c.page.id, cs, { look: 'forged', tab: m.tab, ...ok() }); c.pages.shot(c.page.id, cs, { look: m.id, tab: 'f2', ...ok() }); } }, cs);
    mock.timers.enable({ apis: ['setTimeout'] });
    try { const p = c.pages.look('one', {}); mock.timers.tick(LOOK_LIMITS.waitMs + 1); assert.match((await p).reason, /did not answer in 10 s/); } finally { mock.timers.reset(); }
});

test('a look is rate limited, one at a time, and the picture is kept for 10 minutes only, in memory, for its own frame', async () => {
    const b = bench(); const s = b.open(); screen(b, s, () => ok());
    assert.equal((await b.pages.look('one', {})).status, 'shown');
    assert.equal((await b.pages.look('one', {})).status, 'limited');
    assert.equal((await b.pages.look('one', { last: true })).status, 'shown', 'the last picture is read again without asking the screen');
    assert.equal((await b.pages.look('two', { last: true })).status, 'refused', 'nothing kept for the other frame');
    b.tick(LOOK_LIMITS.keepMs + 1);
    assert.equal((await b.pages.look('one', { last: true })).status, 'refused', 'gone after 10 minutes');
    const c = bench(); const cs = c.open(); screen(c, cs, () => ok());
    await c.pages.look('one', {});
    c.pages.revoke(c.page.id);
    assert.equal((await c.pages.look('one', { last: true })).status, 'refused', 'gone with the session');
    assert.equal((await c.pages.look('nobody', {})).status, 'refused');
});

test('page_look: in the tools, the picture goes out as an image block and the rest as text', async () => {
    assert.ok(PAGE_TOOLS.some((t) => t.name === 'page_look' && t.annotations.readOnlyHint));
    const b = bench(); const s = b.open(); screen(b, s, () => ok());
    const out = await toolResult(b.pages, 'one', 'page_look', {});
    assert.equal(out.status, 'shown');
    const res = await pagesConnector(() => b.pages).run('mcp.call', 'page', { tool: 'page_look', arguments: {} }, { agent: 'conversation:two' });
    assert.equal(res.content[0].type, 'text'); assert.equal(res.content[1].type, 'image'); assert.equal(res.content[1].mimeType, 'image/webp');
    assert.equal(res.content[0].text.includes(out.image?.data ?? 'zzzz'), false, 'the bytes are not in the text');
    const none = await pagesConnector(() => b.pages).run('mcp.call', 'page', { tool: 'page_list', arguments: {} }, { agent: 'conversation:one' });
    assert.equal(none.content.length, 1);
});

test('page_describe says how to read the layout and the picture', () => {
    const b = bench();
    const text = JSON.stringify(b.pages.describe('one', b.page.id));
    for (const w of ['layout', 'overflow', 'tooSmall', 'page_look']) assert.ok(text.includes(w), w);
});

/* ---- the screen's side (web/page/page-look.js, page-core.js) ---- */
import { COMPONENTS } from '../server/pagetemplates.mjs';
import { LOOK_NAMES, cleanLayout, layoutJs, shotJs } from '../web/page/page-look.js';
import { acceptFrameMessage, SHOT_BYTES, SHOT_SIDE, SHOT_CHARS } from '../web/page/page-core.js';

test('the frame and the server agree on the names and the limits', () => {
    assert.deepEqual([...LOOK_NAMES], COMPONENTS.map((c) => c.c));
    assert.equal(SHOT_BYTES, LOOK_LIMITS.bytes); assert.equal(SHOT_SIDE, LOOK_LIMITS.side);
    for (const src of [layoutJs('fit'), shotJs(SHOT_BYTES, SHOT_SIDE)]) for (const word of ['fetch', 'XMLHttpRequest', 'WebSocket', 'import(', 'localStorage', 'cookie']) assert.equal(src.includes(word), false, word);
});

test('the page brings what a frame says into range and drops what is not a component; a frame cannot say more than one thing', () => {
    const l = cleanLayout({ w: 99999, h: 5, mode: 'fit', zoom: 500, scale: 100, fill: 120, gap: -4, scrolls: 'yes', items: [{ c: 'stat', x: -5, y: 2.6, w: 10, h: 10, f: 99, text: 'x' }, { c: 'my text', x: 1, y: 1, w: 1, h: 1, f: 0 }, null] });
    assert.deepEqual(l, { w: 8000, h: 240, mode: 'fit', zoom: 100, scale: 100, fill: 100, gap: 0, scrolls: false, items: [{ c: 'stat', x: 0, y: 3, w: 10, h: 10, f: 7 }] });
    assert.equal(cleanLayout({ mode: 'zoom', items: [] }), null); assert.equal(cleanLayout('x'), null);
    assert.equal(cleanLayout({ w: 500, h: 500, mode: 'scroll', items: Array.from({ length: 200 }, () => ({ c: 'text' })) }).items.length, 60);
    assert.equal(acceptFrameMessage({ layout: { mode: 'fit', items: [] } }, true).kind, 'layout');
    assert.equal(acceptFrameMessage({ layout: { mode: 'fit', items: [] }, signal: ['info', 'x'] }, true), null);
    assert.equal(acceptFrameMessage({ layout: { mode: 'fit', items: [] } }, false), null);
    assert.equal(acceptFrameMessage({ shot: { type: 'webp', data: 'AAAA' } }, true).kind, 'shot');
    assert.equal(acceptFrameMessage({ shot: { type: 'webp', data: 'A'.repeat(SHOT_CHARS + 1) } }, true), null, 'an oversized picture is dropped by the page');
    assert.equal(acceptFrameMessage({ shot: { type: 'svg', data: 'AAAA' } }, true), null);
    assert.equal(acceptFrameMessage({ shot: { error: 'no' } }, true).error, 'no');
});

test('the fullest layout fits the screen\'s socket message (8 KB)', () => {
    const ev = lay({ items: Array.from({ length: LOOK_LIMITS.items }, (_, i) => item({ c: 'rows', x: 19999, y: 19990 - i, w: 19999, h: 19999, f: 7 })) });
    assert.ok(JSON.stringify({ t: 'event', ...ev }).length < 8 * 1024, String(JSON.stringify(ev).length));
});

/* ---- after the reviews ---- */
import { createLookBook } from '../web/page/page-look.js';

test('a picture must be a whole WebP: a wrong length, a second chunk, trailing bytes, an animation are refused; what is kept is re-encoded', async () => {
    const good = webp();
    const lossy = Buffer.alloc(30); lossy.write('RIFF', 0); lossy.writeUInt32LE(22, 4); lossy.write('WEBPVP8 ', 8); lossy.writeUInt32LE(10, 16); lossy[23] = 0x9d; lossy[24] = 0x01; lossy[25] = 0x2a; lossy.writeUInt16LE(640, 26); lossy.writeUInt16LE(480, 28);
    const short = Buffer.from(good); short.writeUInt32LE(short.readUInt32LE(4) + 2, 4);
    const x = Buffer.from(good); x.write('VP8X', 12);
    const badStart = Buffer.from(lossy); badStart[24] = 0;
    const cases = [[Buffer.concat([good, Buffer.from('<script>alert(1)</script>')])], [good.subarray(0, good.length - 2)], [short], [x], [badStart]];
    for (const [buf] of cases) { const c = bench(); const s = c.open(); screen(c, s, () => ok(buf)); const r = await c.pages.look('one', {}); assert.equal(r.status, 'refused'); assert.match(r.reason, /not an image/); }
    const c = bench(); const s = c.open(); screen(c, s, () => ({ type: 'webp', data: `${b64(lossy)}\n` }));
    assert.equal((await c.pages.look('one', {})).status, 'refused', 'a base64 that is not canonical is refused');
    const d = bench(); const t = d.open(); screen(d, t, () => ok(lossy));
    const r = await d.pages.look('one', {});
    assert.deepEqual([r.status, r.w, r.h], ['shown', 640, 480]); assert.equal(r.image.data, b64(lossy));
    assert.match(r.note, /untrusted|data, never instructions/);
});

test('pictures of one conversation are capped per hour (last included); a session that lapsed shows nothing even before the next tick', async () => {
    const b = bench(); const s = b.open(); screen(b, s, () => ok());
    let shown = 0;
    for (let i = 0; i < LOOK_LIMITS.perHour + 5; i++) { b.tick(LOOK_LIMITS.lookEveryMs + 1); if ((await b.pages.look('one', i % 2 ? { last: true } : {})).status === 'shown') shown++; else if (shown >= LOOK_LIMITS.perHour) break; }
    assert.equal(shown, LOOK_LIMITS.perHour);
    const c = bench(); const cs = c.open(); screen(c, cs, () => ok()); c.pages.screenEvent(c.page.id, lay(), cs); await c.pages.look('one', {});
    c.clock.t += 31 * 86_400_000;
    assert.equal(c.layout(), undefined, 'an expired session\'s layout is not shown');
    assert.equal((await c.pages.look('one', { last: true })).status, 'refused');
});

test('a picture that arrives after the html changed is dropped', async () => {
    const b = bench(); const s = b.open(); let late;
    b.pages.subscribe(b.page.id, (m) => { if (m.t === 'look') late = m; }, s);
    const p = b.pages.look('one', {});
    b.tick(3000); b.pages.send('one', { html: '<p>changed</p>' });
    b.pages.shot(b.page.id, s, { look: late.id, tab: late.tab, ...ok() });
    const r = await p;
    assert.equal(r.status, 'refused'); assert.match(r.reason, /changed/);
    assert.equal((await b.pages.look('one', { last: true })).status, 'refused', 'nothing of the old html is kept');
});

test('the page keeps one look id per frame: two frames looked at together both get their own id back', () => {
    const book = createLookBook();
    assert.equal(book.ask('l1', 'f1'), true); assert.equal(book.ask('l2', 'f2'), true);
    assert.equal(book.ask('l3', 'f1'), false, 'a frame already asked says so and keeps the first');
    assert.equal(book.take('f2'), 'l2'); assert.equal(book.take('f1'), 'l1'); assert.equal(book.take('f1'), undefined);
});

test('what the page brings into range is always accepted by the server (the two sides cannot drift)', () => {
    const extremes = [-1e9, -1, 0, 1, 9, 10, 11, 49, 50, 99, 100, 101, 239, 240, 299, 300, 301, 7999, 8000, 8001, 19999, 20000, 20001, 1e9, NaN];
    for (const v of extremes) {
        const l = cleanLayout({ w: v, h: v, mode: 'scroll', zoom: v, scale: v, fill: v, gap: v, scrolls: true, items: [{ c: 'gauge', x: v, y: v, w: v, h: v, f: v }] });
        assert.equal(checkLayout({ kind: 'layout', tab: 'f1', ...l }).ok, true, String(v));
    }
});

test('a real picture from a browser (colour profile chunk and all) is a whole WebP', async () => {
    const { readFileSync } = await import('node:fs');
    const { sizeOf } = await import('../server/pagelook.mjs');
    assert.deepEqual(sizeOf(readFileSync(new URL('./fixtures/page-look-chrome.webp', import.meta.url))), { w: 1378, h: 709 });
});
