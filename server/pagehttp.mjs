/* INTERACTIVE DISPLAYS, THE TRANSPORT: what carries pages.mjs to a screen and to the person who manages them.
 *
 *   The screen's door, /c/page/ (no sign-in in front of it: /c/ is let through, each path checks its own right):
 *     GET  /c/page/<id>              the shell, the same for everybody (web/page/index.html, else a bare one)
 *     GET  /c/page/_/<file>          the shell's own files (web/page/)
 *     POST /c/page/<id>/open {code?} -> { session }; 401 { need } when a code or a sign-in is missing
 *     GET  /c/page/<id>/state        the whole last state (header x-page-session): the fallback of a screen without socket
 *     POST /c/page/<id>/event        a touch, the same as on the socket (the fallback)
 *     WS   /c/page/<id>/ws           hello { session, rev } -> state; then every change; ping -> pong
 *
 *   The manager's door, /api/pages (behind the one gate: access.mjs for a member, who sees and changes its own and those
 *   it was given; an administrator all; the proxy signs the person in on /api/ only):
 *     GET /api/pages, POST {title,template,style,access}
 *     GET|PUT|DELETE /api/pages/<id>                (PUT: title, style, access, share)
 *     POST /api/pages/<id>/attach|detach|revoke|open
 * */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { readBody } from './api.mjs';
import { addressOf } from './browsers.mjs';
import { TEMPLATES, KITS, STYLES, ACCESS_IDS, LOOK_LIMITS } from './pagetemplates.mjs';
import { PAGE_NAME } from './pages.mjs';
import { Refusal } from './conversations.mjs';

const ASSET_TYPE = 'page';
const WEB_DIR = fileURLToPath(new URL('../web/page/', import.meta.url));
/* Sockets that said a valid hello, per page; and sockets of any kind (hello or not yet) per address. */
const SOCKETS_PER_PAGE = 30;
export const SOCKETS_PER_ADDRESS = 8;
const HELLO_MS = 10_000;
const SOCKET_MESSAGE_MAX = 8 * 1024;
const SESSION_HEADER = 'x-page-session';
/* The shell's own policy: a frame in `srcdoc` inherits it, and the frame's own meta narrows it again, so inline script and
   style are allowed here; the frame itself is sandboxed without allow-same-origin and cannot reach the network. */
export const SHELL_CSP = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; frame-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json; charset=utf-8' };
const BARE_SHELL = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${PAGE_NAME}</title></head><body><p>${PAGE_NAME}</p></body></html>`;

const json = (response, headers, status, body, extra = {}) => response.writeHead(status, { ...headers, ...extra, 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(body));
const failure = (response, headers, error, extra) => {
    if (error?.status) return json(response, headers, error.status, { error: error.message, ...(error.need ? { need: error.need } : {}) }, extra);
    console.error(`pagehttp: ${error?.message ?? error}`);
    return json(response, headers, 500, { error: 'Something went wrong.' }, extra);
};

/* ---- the screen's door ---- */
/* The build of the screen's own files: a short hash of what web/page/ holds now. A new template, a new theme or a new engine is a new
   build even on the same version number; the server's own (main.mjs) adds the version in front. Read at each shell served (a few
   small files), so a test can change a file. */
export function pageBuild(dir = WEB_DIR) {
    const hash = createHash('sha256');
    const walk = (d) => { for (const name of readdirSync(d).sort()) { const f = join(d, name); if (statSync(f).isDirectory()) walk(f); else hash.update(name).update(readFileSync(f)); } };
    try { walk(dir); } catch { /* no folder: the bare shell */ }
    return hash.digest('hex').slice(0, 12);
}

export async function handlePage(request, response, pages, { headers = {}, dir = WEB_DIR, build = '' } = {}) {
    const { pathname } = new URL(request.url ?? '/', 'http://local');
    const hit = /^\/c\/page\/([a-z0-9]{1,64})(?:\/(open|state|event|shot))?$/.exec(pathname);
    const asset = /^\/c\/page\/_\/((?:styles\/)?[a-z0-9][a-z0-9._-]{0,63})$/.exec(pathname);
    if (!hit && !asset) return false;
    const hide = { 'x-robots-tag': 'noindex, nofollow' };
    const gone = () => { response.writeHead(404, { ...headers, ...hide }).end(); return true; };
    if (asset) {
        if (request.method !== 'GET' && request.method !== 'HEAD') return gone();
        const file = join(dir, asset[1]);
        const ext = file.slice(file.lastIndexOf('.'));
        if (!TYPES[ext] || !existsSync(file) || !statSync(file).isFile()) return gone();
        response.writeHead(200, { ...headers, ...hide, 'cache-control': 'no-cache', 'content-type': TYPES[ext] }).end(readFileSync(file));
        return true;
    }
    const [, id, action] = hit;
    if (!pages.has(id)) return gone();
    const open = pages.accessOf(id) === 'none';
    if (!action) {
        if (request.method !== 'GET' && request.method !== 'HEAD') return gone();
        /* The name shown is PAGE_NAME alone (pages.mjs): the shell's title is filled here, never written in the file. */
        let html = (existsSync(join(dir, 'index.html')) ? readFileSync(join(dir, 'index.html'), 'utf8') : BARE_SHELL).replace(/<title>[^<]*<\/title>/i, `<title>${PAGE_NAME}</title>`);
        if (open && !/name=["']robots["']/i.test(html)) html = html.replace(/<head([^>]*)>/i, '<head$1><meta name="robots" content="noindex">');
        /* The build this shell comes from, so that the screen can tell when the server says another one (page.js). */
        html = html.replace(/<head([^>]*)>/i, `<head$1><meta name="clavarium-build" content="${build || pages.build || pageBuild(dir)}">`);
        response.writeHead(200, { ...headers, ...hide, 'cache-control': 'no-cache', 'content-security-policy': SHELL_CSP, 'content-type': 'text/html; charset=utf-8' }).end(html);
        return true;
    }
    try {
        if (action === 'open') {
            if (request.method !== 'POST') return gone();
            const body = await readBody(request, 1024);
            json(response, headers, 200, pages.open(id, { code: typeof body.code === 'string' ? body.code : undefined, address: addressOf(request), request }), hide);
            return true;
        }
        const session = request.headers[SESSION_HEADER];
        if (!pages.sessionOk(id, session)) { json(response, headers, 401, { error: 'Open it first.', need: open ? undefined : pages.accessOf(id) }, hide); return true; }
        if (action === 'state' && request.method === 'GET') {
            json(response, headers, 200, pages.state(id, session), hide);
            return true;
        }
        /* The picture a screen draws when the AI asked for it: base64 in JSON, up to the picture limit and a little over. */
        if (action === 'shot' && request.method === 'POST') {
            const body = await readBody(request, Math.ceil(LOOK_LIMITS.bytes * 4 / 3) + 1024);
            json(response, headers, 200, pages.shot(id, session, body), hide);
            return true;
        }
        if (action === 'event' && request.method === 'POST') {
            const body = await readBody(request, SOCKET_MESSAGE_MAX);
            json(response, headers, 200, pages.screenEvent(id, body, session), hide);
            return true;
        }
        return gone();
    } catch (error) { failure(response, headers, error, hide); return true; }
}

/* ---- the socket ---- */
export function attachPages(server, pages, WebSocketServer) {
    const wss = new WebSocketServer({ noServer: true, maxPayload: SOCKET_MESSAGE_MAX * 2 });
    const byAddress = new Map(); const joined = new Map();
    const bump = (map, key, by) => { const n = Math.max(0, (map.get(key) ?? 0) + by); if (n) map.set(key, n); else map.delete(key); };
    server.on('upgrade', (request, socket, head) => {
        const { pathname } = new URL(request.url ?? '/', 'http://local');
        const hit = /^\/c\/page\/([a-z0-9]{1,64})\/ws$/.exec(pathname);
        if (!hit) return;
        const id = hit[1];
        const address = addressOf(request);
        if (!pages.has(id) || (byAddress.get(address) ?? 0) >= SOCKETS_PER_ADDRESS) { socket.end('HTTP/1.1 404 Not Found\r\nconnection: close\r\n\r\n'); return; }
        wss.handleUpgrade(request, socket, head, (ws) => {
            bump(byAddress, address, +1);
            let counted = false;
            serveSocket(ws, id, pages, {
                /* The page's own ceiling counts only sockets that said a valid hello: idle ones never take its places. */
                admit: () => { if ((joined.get(id) ?? 0) >= SOCKETS_PER_PAGE) return false; bump(joined, id, +1); counted = true; return true; },
                release: () => { bump(byAddress, address, -1); if (counted) bump(joined, id, -1); },
            });
        });
    });
    return wss;
}

function serveSocket(ws, id, pages, { admit, release }) {
    let joined = false; let unsub = null; let session; const stamps = [];
    const send = (m) => { if (ws.readyState === 1) ws.send(JSON.stringify(m)); };
    const hello = setTimeout(() => ws.close(4001, 'hello'), HELLO_MS);
    hello.unref?.();
    ws.on('message', (data, binary) => {
        const now = Date.now();
        stamps.push(now);
        while (stamps.length && now - stamps[0] > 10_000) stamps.shift();
        if (binary || stamps.length > 100 || data.length > SOCKET_MESSAGE_MAX) { ws.close(1008, 'too much'); return; }
        let m;
        try { m = JSON.parse(String(data)); } catch { return; }
        if (m === null || typeof m !== 'object') return;
        /* A session that is no longer good (revoked, expired, the member's right gone) is cut at its next message. */
        if (joined && !pages.sessionOk(id, session)) { send({ t: 'closed', reason: 'revoked' }); ws.close(4003, 'revoked'); return; }
        if (m.t === 'ping') { send({ t: 'pong' }); return; }
        if (m.t === 'hello') {
            if (joined) return;
            if (!pages.has(id) || !pages.sessionOk(id, m.session)) { send({ t: 'closed', reason: 'denied' }); ws.close(4001, 'denied'); return; }
            session = m.session;
            if (!admit()) { send({ t: 'closed', reason: 'busy' }); ws.close(1013, 'busy'); return; }
            joined = true; clearTimeout(hello);
            pages.connected(id, +1);
            unsub = pages.subscribe(id, (msg) => {
                send(msg);
                if (msg.t === 'closed') ws.close(msg.reason === 'revoked' ? 4003 : 4004, msg.reason);
            }, m.session);
            /* Whatever rev the screen holds, it is given the whole last state. */
            send(pages.state(id, m.session));
            return;
        }
        if (!joined) return;
        /* A touch carrying a number is answered with it (ack): the screen's button comes back from "sent" on it. */
        if (m.t === 'event' && pages.has(id)) {
            try {
                const r = pages.screenEvent(id, m, session);
                if (Number.isInteger(m.n)) send({ t: 'ack', n: m.n, status: r.status, reason: r.reason });
            } catch { /* the page went */ }
        }
    });
    ws.on('close', () => {
        clearTimeout(hello); unsub?.(); release();
        if (joined && pages.has(id)) pages.connected(id, -1);
    });
    ws.on('error', () => {});
}

/* ---- the manager's door ---- */
/* `member`: who asks when it is a member (request.member of the one gate: may, mayRead, email), none for an
   administrator (`admin`: its address, when the gate knows one: its screens end when it is no longer one); `ownerOf(id)`: the page's owner; `adopt(id, email)`: a page just made by a member is its own. */
/* A code or no sign-in at all shows what the AI sends here to whoever has it: the person confirms first (`share`), here
   and not in the core, which the AI never reaches for this. Account: nothing to confirm. */
const opens = (access) => access === 'code' || access === 'none';
const SHARE_ASK = 'Sharing with a code or with everybody needs a confirmation (share).';
export async function handlePagesApi(request, response, pages, { headers = {}, originOk = () => true, qr = null, member = null, admin = '', ownerOf = () => null, adopt = () => {} } = {}) {
    const { pathname } = new URL(request.url ?? '/', 'http://local');
    if (pathname !== '/api/pages' && !pathname.startsWith('/api/pages/')) return false;
    const method = request.method;
    /* What one sees of a page: for a member, the conversations it may read, whether the page is its own, and its rights. */
    const shown = (v) => ({ ...v, owner: ownerOf(v.id),
        ...(member ? { mine: ownerOf(v.id) === String(member.email).toLowerCase(), write: member.may(`${ASSET_TYPE}:${v.id}`, 'w'), frames: v.frames.filter((f) => member.mayRead(`conversation:${f.conversation}`)) } : { write: true }) });
    if (method !== 'GET' && !originOk(request.headers)) { json(response, headers, 403, { error: 'This request does not come from this site.' }); return true; }
    try {
        if (pathname === '/api/pages') {
            if (method === 'GET') {
                json(response, headers, 200, { name: PAGE_NAME, pages: pages.list().filter((p) => !member || member.mayRead(`${ASSET_TYPE}:${p.id}`)).map(shown), templates: KITS.map((k) => ({ id: k.id, name: k.name, layout: k.layout, style: k.style, about: k.about, preview: k.preview })), layouts: Object.values(TEMPLATES).map((t) => ({ id: t.id, title: t.title, about: t.about, frames: t.frames })), styles: Object.entries(STYLES).map(([id, about]) => ({ id, about })), accesses: ACCESS_IDS });
                return true;
            }
            if (method === 'POST') {
                const body = await readBody(request);
                if (opens(body.access) && body.share !== true) throw new Refusal(409, SHARE_ASK);
                const made = pages.create(body);
                if (member) adopt(made.page.id, member.email);
                json(response, headers, 200, { ...made, page: shown(made.page) });
                return true;
            }
        }
        const hit = /^\/api\/pages\/([a-z0-9]{1,64})(?:\/(attach|detach|revoke|open|qr))?$/.exec(pathname);
        if (hit) {
            const [, id, action] = hit;
            if (!action && method === 'GET') { json(response, headers, 200, { page: shown(pages.view(id)) }); return true; }
            if (!action && method === 'PUT') {
                const body = await readBody(request);
                if (opens(body.access) && body.access !== pages.view(id).access) {
                    if (body.share !== true) throw new Refusal(409, SHARE_ASK);
                    /* Opening a screen shows every frame on it to whoever has the code: a member does it only over conversations it may write in. */
                    if (member && pages.view(id).frames.some((f) => !member.may(`conversation:${f.conversation}`, 'w'))) throw new Refusal(403, 'Some conversation on it is not yours to show to others.');
                }
                const r = pages.update(id, body);
                json(response, headers, 200, { ...r, page: shown(r.page) });
                return true;
            }
            if (!action && method === 'DELETE') { pages.remove(id); json(response, headers, 200, { ok: true }); return true; }
            /* The address of the screen as a QR code: the origin the person is on and the path of the Open link, nothing else (never the
               code, never a session). Drawn by the server's one QR maker; nothing leaves the machine. */
            if (action === 'qr' && method === 'GET' && qr) {
                const origin = new URL(request.url, 'http://local').searchParams.get('origin') ?? '';
                const port = /^https?:\/\/[A-Za-z0-9.-]{1,200}(?::(\d{1,5}))?$/.exec(origin);
                if (!port || Number(port[1] ?? 0) > 65535) throw new Refusal(400, 'Origin: the address of this site.');
                pages.view(id);
                if (member && !member.mayRead(`${ASSET_TYPE}:${id}`)) throw new Refusal(404, 'Not found.');
                const url = `${origin}/c/page/${id}`;
                json(response, headers, 200, { url, qr: await qr(url) });
                return true;
            }
            if (action && method === 'POST') {
                const body = await readBody(request);
                if (action === 'attach') json(response, headers, 200, { page: shown(pages.attach(id, body.conversation, { share: body.share === true })) });
                else if (action === 'detach') json(response, headers, 200, { page: shown(pages.detach(id, String(body.conversation ?? ''))) });
                else if (action === 'revoke') json(response, headers, 200, pages.revoke(id));
                else json(response, headers, 200, pages.open(id, { code: body.code, address: addressOf(request), ...(member ? { who: { email: member.email } } : admin ? { who: { admin: true, email: admin } } : { signedIn: true }) }));
                return true;
            }
        }
        json(response, headers, 404, { error: 'Not found.' });
        return true;
    } catch (error) { failure(response, headers, error); return true; }
}
