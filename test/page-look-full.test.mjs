/* page_look with full: true (pages.mjs, pagetools.mjs, web/page/page-full.js): the screen is asked to draw the WHOLE page (its tour
   and the frame's own picture pasted in place). Optional, false by default, same bounds as a look of the frame alone. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Pages } from '../server/pages.mjs';
import { LOOK_LIMITS } from '../server/pagetemplates.mjs';
import { PAGE_TOOLS } from '../server/pagetools.mjs';
import { fullSize, TOUR_GONE } from '../web/page/page-full.js';

function bench(access = 'account') {
    const clock = { t: Date.parse('2026-12-31T10:00:00Z') };
    const pages = new Pages({ now: () => clock.t, authOf: () => 'me' });
    const made = pages.create({ template: 'tabs', access });
    for (const c of ['one', 'two']) pages.attach(made.page.id, c, { share: true });
    const session = pages.open(made.page.id, { request: {}, code: made.code }).session;
    return { clock, pages, page: made.page, session, tick: (ms) => { clock.t += ms; pages.tick(); } };
}
const webp = (w = 800, h = 600) => {
    const payload = Buffer.alloc(6); payload[0] = 0x2f; payload.writeUInt32LE((w - 1) | ((h - 1) << 14), 1);
    const head = Buffer.alloc(20); head.write('RIFF', 0); head.writeUInt32LE(12 + payload.length, 4); head.write('WEBPVP8L', 8); head.writeUInt32LE(5, 16);
    return Buffer.concat([head, payload]);
};
const ok = (w, h) => ({ type: 'webp', data: webp(w, h).toString('base64') });
function screen(b, reply) {
    const seen = [];
    b.pages.subscribe(b.page.id, (m) => { if (m.t === 'look') { seen.push(m); const r = reply?.(m); if (r) setImmediate(() => b.pages.shot(b.page.id, b.session, { look: m.id, tab: m.tab, ...r })); } }, b.session);
    return seen;
}

test('full is false by default: the screen is asked for the frame alone, and only full: true asks for the page', async () => {
    const b = bench(); const seen = screen(b, () => ok());
    assert.equal((await b.pages.look('one', {})).status, 'shown');
    assert.equal('full' in seen[0], false, 'nothing about the page unless asked');
    b.tick(LOOK_LIMITS.lookEveryMs + 1);
    assert.equal((await b.pages.look('one', { full: false })).status, 'shown');
    assert.equal('full' in seen[1], false);
    b.tick(LOOK_LIMITS.lookEveryMs + 1);
    const r = await b.pages.look('one', { full: true });
    assert.equal(r.status, 'shown'); assert.equal(seen[2].full, true); assert.equal(seen[2].tab, 'f1');
    assert.deepEqual(Object.keys(seen[2]).sort(), ['full', 'id', 't', 'tab']);
});

test('a wrong full or an unknown field is refused and costs nothing (no look asked, no quota used)', async () => {
    const b = bench(); const seen = screen(b, () => ok());
    for (const [input, why] of [[{ full: 'yes' }, /full must be true or false/], [{ full: 1 }, /full must be/], [{ full: null }, /full must be/], [{ full: {} }, /full must be/], [{ frame: 'f2' }, /unknown field: frame/],
        [{ full: true, other: 1 }, /unknown field: other/], [{ full: true, last: true }, /cannot be full/]]) {
        const r = await b.pages.look('one', input);
        assert.equal(r.status, 'refused', JSON.stringify(input)); assert.match(r.reason, why);
    }
    assert.equal(seen.length, 0);
    assert.equal((await b.pages.look('one', { full: true })).status, 'shown', 'the refusals used no look');
});

test('full keeps the bounds of a look: one at a time, 1 per 20 s, 30 an hour, a public page and no screen refused', async () => {
    const b = bench(); screen(b, () => ok());
    assert.equal((await b.pages.look('one', { full: true })).status, 'shown');
    assert.equal((await b.pages.look('one', { full: true })).status, 'limited', 'one look every 20 seconds');
    assert.equal((await b.pages.look('one', {})).status, 'limited', 'full and frame alone share the same 20 seconds');
    const none = bench(); assert.match((await none.pages.look('one', { full: true })).reason, /no screen/);
    const pub = bench('none'); screen(pub, () => ok());
    assert.match((await pub.pages.look('one', { full: true })).reason, /signed-in/);
    const h = bench(); screen(h, () => ok());
    for (let i = 0; i < LOOK_LIMITS.perHour; i++) { h.tick(LOOK_LIMITS.lookEveryMs + 1); assert.equal((await h.pages.look('one', { full: true })).status, 'shown', String(i)); }
    h.tick(LOOK_LIMITS.lookEveryMs + 1);
    assert.match((await h.pages.look('one', { full: true })).reason, /an hour/);
});

test('a whole page picture obeys the same size ceiling: 300 KB and 1600 px, whole WebP only', async () => {
    const cases = [[ok(1601, 100), /1600/], [ok(100, 1601), /1600/], [{ type: 'webp', data: Buffer.alloc(LOOK_LIMITS.bytes + 2).toString('base64') }, /too large/], [{ type: 'png', data: 'AAAA' }, /not an image/]];
    for (const [reply, why] of cases) {
        const b = bench(); screen(b, () => reply);
        const r = await b.pages.look('one', { full: true });
        assert.equal(r.status, 'refused'); assert.match(r.reason, why); assert.equal(r.image, undefined);
    }
    const b = bench(); screen(b, () => ok(1600, 1600));
    assert.equal((await b.pages.look('one', { full: true })).status, 'shown', '1600 px itself is allowed');
});

test('the schema and page_describe say full, in one sentence each', () => {
    const tool = PAGE_TOOLS.find((t) => t.name === 'page_look');
    assert.equal(tool.inputSchema.properties.full.type, 'boolean');
    assert.match(tool.inputSchema.properties.full.description, /whole page|top bar/i);
    const text = JSON.stringify(bench().pages.describe('one', undefined));
    assert.match(text, /full: true/);
    assert.match(text, /other conversations|neighbo/i, 'says what is hidden');
});

test('fullSize: the whole page picture is at most 1600 px on its longer side, never larger than the screen', () => {
    assert.deepEqual(fullSize(1000, 700, 1600), { k: 1, w: 1000, h: 700 });
    assert.deepEqual(fullSize(3200, 1600, 1600), { k: 0.5, w: 1600, h: 800 });
    assert.equal(fullSize(1200, 4000, 1600).h, 1600);
    assert.equal(typeof TOUR_GONE, 'string');
});
