/* (Kept with its snapshots: test/characterization/before.json is the code of next 129e33f, after.json this branch; before-after.md the rows that differ.) */
/* CHARACTERIZATION MATRIX: every API route (from the headers of api.mjs and apikeys.mjs) x every actor -> status and
   the shape of the answer. Run once against the code before, once after; compare.js says the differences.
   node run.mjs <codeDir> <routes.json> <out.json> */
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [codeDir, routesFile, outFile] = process.argv.slice(2);
process.on('uncaughtException', () => {}); process.on('unhandledRejection', () => {});
const { startHome } = await import(join(codeDir, 'server/main.mjs'));
const ADMIN = 'admin@example.com', OWNER = 'owner@example.com', READER = 'reader@example.com', WRITER = 'writer@example.com', NONE = 'none@example.com';
const ORIGIN = 'https://clav.example.com';
const ACTORS = { admin: ADMIN, owner: OWNER, reader: READER, writer: WRITER, nothing: NONE };
const routes = JSON.parse(readFileSync(routesFile, 'utf8'));
const DANGER = /update|vm-manager\/restart|server\/restart|reboot|shutdown|certificate|relay|wifi|meshcentral|network|platform/;

const BOXID = 'cccccccc-dddd-4eee-8fff-000000000000';
const BODY = { target: 'slack', agent: 'conversation:family', name: 'x', label: 'x', title: 'Renamed', text: 'hello', resource: 'photos', access: 'read', secret: 'KEY_A', attached: true, conversation: 'family', chat: 'read', terminal: false, level: 'read', subject: `person:${READER}`, group: 'fam', on: true, op: 'lists', args: {}, to: [], people: [READER] };

async function bench() {
    const dir = mkdtempSync(join(tmpdir(), 'clv-char-'));
    writeFileSync(join(dir, 'conversations.json'), JSON.stringify([
        { name: 'family', title: 'Family', tool: 'shell', memoryMb: 768, phase: 'ready', work: 'kept', createdAt: '2026-11-01T10:00:00.000Z' },
        { name: 'mine', title: 'Mine', tool: 'shell', memoryMb: 768, phase: 'ready', work: 'kept', owner: OWNER, createdAt: '2026-11-01T10:00:00.000Z' }]));
    for (const f of ['photos', 'notes']) mkdirSync(join(dir, 'resources', f), { recursive: true });
    writeFileSync(join(dir, 'resources', 'photos', 'a.txt'), 'a');
    writeFileSync(join(dir, 'resources.json'), JSON.stringify([{ name: 'photos', type: 'folder', attachments: { family: 'read' } }, { name: 'notes', type: 'folder', owner: OWNER, attachments: { mine: 'write' } }]));
    writeFileSync(join(dir, 'boxes.json'), JSON.stringify([{ id: BOXID, name: 'Kitchen', conversation: null, keyHash: '00', createdAt: '2026-11-01T10:00:00.000Z' }]));
    mkdirSync(join(dir, 'tether'), { recursive: true });
    writeFileSync(join(dir, 'tether', 'state.json'), JSON.stringify({ v: 1, targets: { slack: { id: 'slack', title: 'Slack', kind: 'mcp', connector: 'mcp', config: { url: 'https://mcp.example.com' }, grants: {}, createdAt: '2026-11-01T10:00:00.000Z' } } }));
    writeFileSync(join(dir, 'people.json'), JSON.stringify({ admins: [ADMIN], members: [OWNER, READER, WRITER, NONE], groups: { fam: [READER, WRITER] }, quotas: { [OWNER]: { mb: 4096, diskGb: 40, cpus: 4 } } }));
    const server = await startHome({ port: 0, host: ['true'], dataDir: dir, operators: [ADMIN, OWNER, READER, WRITER, NONE], publicOrigin: ORIGIN });
    const base = `http://127.0.0.1:${server.address().port}`;
    const call = async (who, method, path, { body, bearer } = {}) => {
        const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 6000);
        try {
            const r = await fetch(base + path, { method, redirect: 'manual', signal: ac.signal, headers: { ...(who ? { 'x-forwarded-email': who } : {}), ...(bearer ? { authorization: `Bearer ${bearer}` } : {}), origin: ORIGIN, 'content-type': 'application/json' }, body: method === 'GET' || method === 'HEAD' ? undefined : JSON.stringify(body ?? BODY) });
            const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = undefined; }
            return { status: r.status, json };
        } catch { return { status: 'timeout' }; } finally { clearTimeout(t); }
    };
    /* Who was given what, as an administrator gives it. */
    await call(ADMIN, 'POST', `/api/operators/${encodeURIComponent(READER)}/give`, { body: { conversation: 'family', chat: 'read' } });
    await call(ADMIN, 'POST', `/api/operators/${encodeURIComponent(WRITER)}/give`, { body: { conversation: 'family', chat: 'write' } });
    await call(ADMIN, 'POST', `/api/operators/${encodeURIComponent(OWNER)}/give`, { body: { conversation: 'mine', chat: 'write', terminal: true, confirm: true } });
    await call(ADMIN, 'POST', '/api/resources/photos/person', { body: { email: READER, access: 'read' } });
    await call(ADMIN, 'POST', '/api/resources/photos/person', { body: { email: WRITER, access: 'write' } });
    /* The owner member owns the voice box and the Tether access. */
    await call(ADMIN, 'PUT', `/api/assets/box/${BOXID}/owner`, { body: { owner: OWNER } });
    await call(ADMIN, 'PUT', '/api/assets/access/slack/owner', { body: { owner: OWNER } });
    /* What the routes name: a key, a room, an API key, a list. */
    await call(ADMIN, 'POST', '/api/secrets', { body: { name: 'KEY_A', value: 'v' } });
    await call(ADMIN, 'POST', '/api/secrets/KEY_A/person', { body: { email: WRITER, use: true } });
    const room = (await call(ADMIN, 'POST', '/api/rooms', { body: { name: 'Hall', conversations: ['family'] } })).json;
    const list = (await call(ADMIN, 'POST', '/api/binder', { body: { op: 'create-list', args: { template: 'simple', title: 'Todo' } } })).json;
    const listId = list?.data?.id ?? list?.id ?? 'todo';
    const key = (await call(ADMIN, 'POST', '/api/apikeys', { body: { label: 'bot', scopes: ['status'], conversations: { family: 'talk' }, ...(room?.id ? { rooms: { [room.id]: 'talk' } } : {}), binders: { [listId]: 'read' } } })).json;
    return { dir, server, call, ids: { room: room?.id ?? '00000000-0000-4000-8000-000000000000', key: key?.key?.id ?? '00000000-0000-4000-8000-000000000000', secret: key?.secret, list: listId } };
}
const shape = (r) => {
    if (r.status === 'timeout') return 'timeout';
    const j = r.json;
    const sh = j === undefined ? 'text' : Array.isArray(j) ? `array:${j.length}` : j && typeof j === 'object' ? Object.keys(j).sort().map((k) => (Array.isArray(j[k]) ? `${k}[${j[k].length}]` : k)).join(',') : typeof j;
    const ok = j && typeof j === 'object' && 'ok' in j ? ` ok=${j.ok}` : '';
    return `${r.status} ${sh}${ok}`;
};
const fill = (tpl, target, ids) => tpl.replace(/\[[^\]]*\]/g, '').replace(/<name>/g, target ?? 'family').replace(/<list>/g, ids.list)
    .replace(/<id>/g, tpl.includes('/rooms/') ? ids.room : tpl.includes('/apikeys/') ? ids.key : tpl.includes('/boxes/') ? BOXID : '00000000-0000-4000-8000-000000000000')
    .replace(/<type>/g, 'folder').replace(/<[A-Z_]*key[A-Z_]*>|<secret>|<K>/gi, 'KEY_A').replace(/<[^>]+>/g, 'photos')
    .replace(/\/([a-z-]+)\|[a-z|-]+/g, '/$1');
const out = {};
for (const { method, path } of routes) {
    const targets = path.includes('<name>') ? ['family', 'mine'] : [null];
    for (const target of targets) {
        const b = await bench();
        const p = fill(path, target, b.ids);
        const row = `${method} ${path}${target ? ` @${target}` : ''}`;
        if (path.startsWith('/api/ext/')) {
            out[`${row} | apikey`] = shape(await b.call(null, method, p, { bearer: b.ids.secret }));
            out[`${row} | anonymous`] = shape(await b.call(null, method, p));
        } else {
            for (const actor of ['nothing', 'reader', 'writer', 'owner']) out[`${row} | ${actor}`] = shape(await b.call(ACTORS[actor], method, p));
            /* The administrator on a bench of its own: never after a member's act changed what is there. */
            if (DANGER.test(path)) out[`${row} | admin`] = 'skipped';
            else { const a = await bench(); out[`${row} | admin`] = shape(await a.call(ADMIN, method, fill(path, target, a.ids))); a.server.close(); await new Promise((r) => setTimeout(r, 30)); rmSync(a.dir, { recursive: true, force: true }); }
        }
        b.server.close(); await new Promise((r) => setTimeout(r, 30)); rmSync(b.dir, { recursive: true, force: true });
    }
}
writeFileSync(outFile, `${JSON.stringify(out, null, 1)}\n`);
console.log(`rows: ${Object.keys(out).length}`);
process.exit(0);
