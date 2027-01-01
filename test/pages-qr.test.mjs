/* The address of a screen in its asset panel, and its QR code: the same link as the Open button, made by the server's one QR
   mechanism (no service, nothing sent out), never with the screen code or a session in it. pagehttp.mjs, web/pages-ui.js. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { Pages } from '../server/pages.mjs';
import { handlePagesApi } from '../server/pagehttp.mjs';

const ORIGIN = 'https://box.example.org';
async function bench(t, member = null) {
    const pages = new Pages({ file: '', exists: () => true, authOf: () => 'me' });
    const drawn = [];
    const server = createServer(async (request, response) => {
        if (await handlePagesApi(request, response, pages, { headers: {}, originOk: () => true, ...(member ? { member } : {}), qr: async (text) => { drawn.push(text); return `<svg data-of="x"></svg>`; } })) return;
        response.writeHead(404).end();
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => { server.closeAllConnections(); server.close(); });
    const get = async (path) => { const r = await fetch(`http://127.0.0.1:${server.address().port}${path}`); return { status: r.status, body: await r.json().catch(() => null) }; };
    return { pages, drawn, get };
}

test('the QR is of the Open link and nothing else: origin and path, never the code or a session', async (t) => {
    const b = await bench(t);
    const made = b.pages.create({ template: 'full', access: 'code' });
    const id = made.page.id;
    assert.ok(made.code, 'a code page has a code');
    const { session } = b.pages.open(id, { code: made.code, address: '127.0.0.1' });
    const r = await b.get(`/api/pages/${id}/qr?origin=${encodeURIComponent(ORIGIN)}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.url, `${ORIGIN}/c/page/${id}`, 'the link of the Open button');
    assert.match(r.body.qr, /^<svg/);
    assert.deepEqual(b.drawn, [`${ORIGIN}/c/page/${id}`], 'the code is drawn of exactly this text');
    for (const secret of [made.code, made.code.replace('-', ''), session]) assert.ok(!JSON.stringify(r.body).includes(secret) && !b.drawn.join().includes(secret), 'no secret in it');
});

test('a public screen gets the same and nothing more; a strange origin, a page that is not there, or no QR maker are refused', async (t) => {
    const b = await bench(t);
    const { page } = b.pages.create({ template: 'full', access: 'none' });
    assert.deepEqual((await b.get(`/api/pages/${page.id}/qr?origin=${encodeURIComponent(ORIGIN)}`)).body.url, `${ORIGIN}/c/page/${page.id}`);
    for (const bad of ['', 'javascript:alert(1)', `${ORIGIN}/x`, `${ORIGIN}?code=ABCD`, `${ORIGIN}#frag`, 'https://user:pw@box.example.org', 'ftp://box.example.org', `https://${'a'.repeat(300)}.org`]) {
        const r = await b.get(`/api/pages/${page.id}/qr?origin=${encodeURIComponent(bad)}`);
        assert.equal(r.status, 400, `origin ${bad.slice(0, 30)}`);
    }
    assert.equal((await b.get(`/api/pages/ffff/qr?origin=${encodeURIComponent(ORIGIN)}`)).status, 404);
    assert.equal(b.drawn.length, 1, 'only the good one was drawn');
});

test('a member who may not read the screen gets no address from it; one who may, gets it; a port is a port', async (t) => {
    const allowed = new Set();
    const b = await bench(t, { email: 'kid@example.com', may: () => true, mayRead: (thing) => allowed.has(thing) });
    const { page } = b.pages.create({ template: 'full', access: 'account' });
    const ask = (origin = ORIGIN) => b.get(`/api/pages/${page.id}/qr?origin=${encodeURIComponent(origin)}`);
    assert.equal((await ask()).status, 404, 'not its to see: as if it were not there');
    assert.equal(b.drawn.length, 0);
    allowed.add(`page:${page.id}`);
    assert.equal((await ask()).status, 200);
    assert.equal((await ask('http://box.example.org:99999')).status, 400);
});

test('the panel shows the address with a copy button and the QR, in short words with their French', () => {
    const ui = readFileSync(new URL('../web/pages-ui.js', import.meta.url), 'utf8');
    assert.match(ui, /\/qr\?origin=/, 'the QR comes from the server, for this origin');
    assert.match(ui, /data-act': 'copy'/);
    assert.match(ui, /location\.origin \+ `\/c\/page\/\$\{p\.id\}`|new URL\(`\/c\/page\/\$\{p\.id\}`, location\.origin\)/, 'the address is the Open link, made whole');
    assert.ok(!/codes\.get\(p\.id\)[^\n]*qr/i.test(ui), 'the code is not near the QR');
    const words = readFileSync(new URL('../server/settingswords.mjs', import.meta.url), 'utf8');
    for (const key of ['set-pg-link', 'set-pg-copy', 'set-pg-copied']) {
        assert.match(ui, new RegExp(`say\\('${key}', '[^']{2,24}'\\)`), `${key}: short English`);
        assert.match(words, new RegExp(`'${key}':`), `${key}: French`);
    }
});
