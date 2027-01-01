#!/usr/bin/env node
/* A fake server for the interactive display, for designers and testers: it serves web/page/ and sends demo states, so every
 * template and style can be opened by its URL, without Clavarium running.
 *
 *   node tools/page-fake-server.mjs [--port 8099] [--host 127.0.0.1] [--csp]
 *
 *   /                                  the list of every combination
 *   /c/page/demo?template=tabs&style=lcars[&access=none|code|account][&signal=info|attention|urgent|quiet]
 *                                      redirects to /c/page/demo-tabs-lcars[-none][-urgent]: the id carries the choice
 *   /c/page/closed-revoked             a page that answers "closed" (also: closed-deleted)
 *   /c/page/nosocket-tabs-cyan         a page whose websocket is refused: the screen falls back on polling
 *   access=code: the screen code is 1234 (a wrong one is refused; five wrong ones in ten minutes, a wait)
 *
 * It speaks the screen protocol of the fabrication plan (open, ws hello/state/event, state?since, event); nothing is kept.
 * The states come from tools/page-demo-states.mjs. --csp sends a strict Content-Security-Policy on the shell, to see what it
 * does to the frames (a srcdoc frame inherits its parent's policy). */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { demoState, TEMPLATES, STYLES } from './page-demo-states.mjs';
import { KITS } from '../server/pagetemplates.mjs';
import { PAGE_NAME } from '../server/pages.mjs';

const ROOT = fileURLToPath(new URL('../web/page/', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const CODE = '1234';
const ID = /^(demo|nosocket)-(full|tabs|boxes|focus)-(sober|lcars|cyan|cockpit)(?:-(account|code|none))?(?:-(info|attention|urgent|quiet))?$/;
const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const port = Number(opt('port', 8099));
const host = opt('host', '127.0.0.1');
const csp = args.includes('--csp');

function stateOf(id) {
    const closed = /^closed-(revoked|deleted)$/.exec(id);
    if (closed) return { t: 'closed', reason: closed[1] };
    const m = ID.exec(id);
    if (!m) return null;
    return demoState(m[2], m[3], { access: m[4] ?? 'account', signal: m[5] === 'quiet' ? null : (m[5] ?? 'attention') });
}
const accessOf = (id) => ID.exec(id)?.[4] ?? 'account';

const send = (res, status, body, headers = {}) => { res.writeHead(status, { 'cache-control': 'no-store', ...headers }); res.end(body); };
const json = (res, status, obj) => send(res, status, JSON.stringify(obj), { 'content-type': 'application/json' });

function indexPage() {
    const rows = TEMPLATES.map((t) => `<tr><th>${t}</th>${STYLES.map((s) => `<td><a href="/c/page/demo?template=${t}&style=${s}">${s}</a></td>`).join('')}</tr>`).join('');
    return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Remote page demos</title>
<style>body{font:16px system-ui;margin:1.5em}td,th{padding:.5em 1em;text-align:left}a{color:inherit}</style>
<h1>Remote page demos</h1><table>${rows}</table>
<p>More: add <code>&amp;access=none</code> (public banner), <code>&amp;access=code</code> (code 1234), <code>&amp;signal=urgent</code>, <code>&amp;signal=quiet</code>.
Also <a href="/c/page/closed-revoked">closed-revoked</a>, <a href="/c/page/nosocket-tabs-cyan">nosocket-tabs-cyan</a> (polling fallback).</p>`;
}

const wrong = new Map(); // address -> times of wrong codes
function codeOk(address, code) {
    const t = Date.now();
    const list = (wrong.get(address) ?? []).filter((x) => t - x < 600000);
    if (list.length >= 5) return 'wait';
    if (code === CODE) return 'ok';
    list.push(t); wrong.set(address, list);
    return 'wrong';
}

async function readBody(req) {
    let text = '';
    for await (const chunk of req) { text += chunk; if (text.length > 4096) break; }
    try { return JSON.parse(text || '{}'); } catch { return {}; }
}

/* A small in-memory manager door (/api/pages), enough to try the Settings panel at /settings-demo. */
const made = [];
async function managerApi(req, res, p) {
    if (p === '/api/pages' && req.method === 'GET') return json(res, 200, { pages: made, templates: KITS.map((k) => ({ id: k.id, name: k.name, layout: k.layout, style: k.style, about: k.about, preview: k.preview })), styles: STYLES.map((id) => ({ id })), accesses: ['account', 'code', 'none'] });
    if (p === '/api/pages' && req.method === 'POST') {
        const b = await readBody(req);
        if (b.access && b.access !== 'account' && b.share !== true) return json(res, 409, { error: 'Sharing needs a confirmation (share).' });
        const kit = KITS.find((k) => k.id === b.template) ?? KITS[0];
        const page = { id: `p${made.length + 1}`, title: b.title || 'Untitled', template: kit.layout, style: kit.style, kit: kit.id, access: b.access ?? 'account', rev: 1, screens: 0, frames: [] };
        made.push(page);
        return json(res, 200, { page, ...(b.access === 'code' ? { code: 'K7Q2-M9XD' } : {}) });
    }
    const m = /^\/api\/pages\/(\w+)(?:\/(\w+))?$/.exec(p);
    const page = m && made.find((x) => x.id === m[1]);
    if (!page) return json(res, 404, { error: 'Not found.' });
    const b = req.method === 'POST' ? await readBody(req) : {};
    if (req.method === 'DELETE') { made.splice(made.indexOf(page), 1); return json(res, 200, { ok: true }); }
    if (!m[2] && req.method === 'PUT') {
        const b2 = await readBody(req);
        if (b2.access && b2.access !== 'account' && b2.access !== page.access && b2.share !== true) return json(res, 409, { error: 'Sharing needs a confirmation (share).' });
        const kit = KITS.find((k) => k.id === b2.template);
        if (kit) Object.assign(page, { template: kit.layout, style: kit.style, kit: kit.id });
        if (b2.title) page.title = b2.title;
        if (b2.access) page.access = b2.access;
        return json(res, 200, { page, ...(b2.access === 'code' ? { code: 'K7Q2-M9XD' } : {}) });
    }
    if (m[2] === 'attach') {
        if (page.access !== 'account' && b.share !== true) return json(res, 409, { error: 'Needs a confirmation (share).' });
        page.frames.push({ id: `f${page.frames.length + 1}`, conversation: b.conversation, name: b.conversation, sent: false });
    } else if (m[2] === 'detach') page.frames = page.frames.filter((f) => f.conversation !== b.conversation);
    else if (m[2] === 'revoke') return json(res, 200, page.access === 'code' ? { code: 'R3VK-D0NE' } : {});
    return json(res, 200, { page });
}

const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    if (p === '/') return send(res, 200, indexPage(), { 'content-type': TYPES['.html'] });

    if (p === '/settings-demo' || p === '/pages-ui.js' || p === '/style.css') {
        const file = p === '/settings-demo' ? null : new URL(`../web${p}`, import.meta.url);
        if (!file) return send(res, 200, `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><body><section id="settings"><details class="chapter" id="settings-ch-pages" hidden open><summary><span class="chapter-title">${PAGE_NAME}</span><span class="chapter-about">Screens.</span></summary><div class="chapter-body" id="pages-ui"></div></details></section><script src="/pages-ui.js"></script>`, { 'content-type': TYPES['.html'] });
        return send(res, 200, await readFile(file), { 'content-type': p.endsWith('.css') ? TYPES['.css'] : TYPES['.js'] });
    }
    if (p.startsWith('/page-previews/') && /^[a-z0-9-]+\.jpg$/.test(p.slice(15))) return send(res, 200, await readFile(new URL(`../web${p}`, import.meta.url)), { 'content-type': 'image/jpeg' });
    if (p === '/api/conversations') return json(res, 200, [{ name: 'kitchen' }, { name: 'homework' }, { name: 'garage' }]);
    if (p === '/api/pages' || p.startsWith('/api/pages/')) return managerApi(req, res, p);
    const asset = /^\/c\/page\/_\/(.+)$/.exec(p);
    if (asset) {
        const file = normalize(join(ROOT, asset[1]));
        if (!file.startsWith(ROOT) || file.split(sep).includes('..') || !TYPES[extname(file)]) return send(res, 404, 'not found');
        try { return send(res, 200, await readFile(file), { 'content-type': TYPES[extname(file)] }); } catch { return send(res, 404, 'not found'); }
    }

    const m = /^\/c\/page\/([A-Za-z0-9_-]{1,64})(?:\/(open|state|event))?$/.exec(p);
    if (!m) return send(res, 404, 'not found');
    const [, id, verb] = m;

    if (!verb) {
        if (id === 'demo') {
            const t = TEMPLATES.includes(url.searchParams.get('template')) ? url.searchParams.get('template') : 'full';
            const s = STYLES.includes(url.searchParams.get('style')) ? url.searchParams.get('style') : 'sober';
            const a = ['account', 'code', 'none'].includes(url.searchParams.get('access')) ? `-${url.searchParams.get('access')}` : '';
            const g = ['info', 'attention', 'urgent', 'quiet'].includes(url.searchParams.get('signal')) ? `-${url.searchParams.get('signal')}` : '';
            return send(res, 302, '', { location: `/c/page/demo-${t}-${s}${a || (g ? '-account' : '')}${g}` });
        }
        const headers = { 'content-type': TYPES['.html'], 'x-robots-tag': 'noindex, nofollow' };
        if (csp) headers['content-security-policy'] = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'";
        return send(res, 200, await readFile(join(ROOT, 'index.html')), headers);
    }

    const state = stateOf(id);
    if (!state) return json(res, 404, { error: 'no such page' });
    if (state.t === 'closed') return json(res, 410, state);

    if (verb === 'open' && req.method === 'POST') {
        const body = await readBody(req);
        if (accessOf(id) === 'code') {
            const r = codeOk(req.socket.remoteAddress, String(body.code ?? ''));
            if (r === 'wait') return json(res, 429, { error: 'wait' });
            if (r === 'wrong') return json(res, 403, { error: 'code' });
        }
        return json(res, 200, { session: 'fake-session', access: accessOf(id) });
    }
    if (verb === 'state') {
        if (req.headers['x-page-session'] !== 'fake-session' && accessOf(id) !== 'none') return json(res, 401, { error: 'session' });
        if (Number(url.searchParams.get('since')) >= state.rev) return send(res, 204, '');
        return json(res, 200, { ...state, now: Date.now() });
    }
    if (verb === 'event' && req.method === 'POST') { console.log('event', id, await readBody(req)); return send(res, 204, ''); }
    return send(res, 405, 'method not allowed');
});

const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, socket, head) => {
    const m = /^\/c\/page\/([A-Za-z0-9_-]{1,64})\/ws$/.exec(new URL(req.url, 'http://x').pathname);
    const state = m && stateOf(m[1]);
    if (!m || m[1].startsWith('nosocket-')) { socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => {
        ws.on('message', (raw) => {
            let msg; try { msg = JSON.parse(String(raw)); } catch { return; }
            if (msg.t === 'hello') {
                if (accessOf(m[1]) !== 'none' && msg.session !== 'fake-session') { ws.close(4001, 'session'); return; }
                if (!state) { ws.close(1008, 'no such page'); return; }
                if (state.t === 'closed') { ws.send(JSON.stringify(state)); ws.close(4003, state.reason); return; }
                ws.send(JSON.stringify({ ...state, now: Date.now() }));
            } else if (msg.t === 'event') console.log('event', m[1], msg);
        });
    });
});

server.listen(port, host, () => console.log(`page fake server on http://${host}:${port}/`));
