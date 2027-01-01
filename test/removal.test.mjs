/* STANDALONE DEVICES REMOVED (15-12): what proves it, on a running server and in the files.
   - every address of the old feature answers nothing (404), signed in as an administrator or not;
   - the members' older page (/m/) sends to the page; its API and terminal answer nothing;
   - a device's cookie, made up, opens nothing;
   - at start, the table's device rights are taken out, a copy kept beside it, the devices' file put aside;
   - what stays under /c/ still answers as before: a voice box pairing and its link, a home joining the relay;
   - the page has no Share sheet, no QR code to pair, no Devices rows; Access shows the voice boxes;
   - the files of the feature do not come back, nor its modes in the page. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { startHome } from '../server/main.mjs';
import { SETTINGS_WORDS_FR } from '../server/settingswords.mjs';

const OWNER = 'owner@example.com'; const KID = 'kid@example.com';
const ORIGIN = 'https://clav.example.com';
const PAIRING = 'pairing:0f1e2d3c-4b5a-4968-8776-655443322110';
const ROOT = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, ROOT), 'utf8');

async function bench(t, { grants, devices } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-removal-'));
    writeFileSync(join(dir, 'conversations.json'), JSON.stringify([{ name: 'family', tool: 'shell', memoryMb: 768, phase: 'ready', work: 'kept' }]));
    mkdirSync(join(dir, 'resources', 'photos'), { recursive: true });
    writeFileSync(join(dir, 'resources.json'), JSON.stringify([{ name: 'photos', type: 'folder', attachments: { family: 'write' } }]));
    writeFileSync(join(dir, 'people.json'), JSON.stringify({ admins: [OWNER], members: [KID] }));
    if (grants) writeFileSync(join(dir, 'grants.json'), JSON.stringify(grants));
    if (devices) writeFileSync(join(dir, 'devices.json'), JSON.stringify(devices));
    const said = [];
    const log = console.log; console.log = (...a) => { said.push(a.join(' ')); };
    let server;
    try { server = await startHome({ port: 0, host: ['true'], dataDir: dir, operators: [OWNER, KID], publicOrigin: ORIGIN }); } finally { console.log = log; }
    t.after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const as = (who, path, { body, method, headers = {} } = {}) => fetch(base + path, { method: method ?? (body === undefined ? 'GET' : 'POST'), redirect: 'manual',
        headers: { ...(who ? { 'x-forwarded-email': who } : {}), origin: ORIGIN, 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    /* A WebSocket: 'opened', or not (refused, or no answer in a while). */
    const socket = (path, headers = {}) => new Promise((done) => {
        const ws = new WebSocket(`${base.replace('http', 'ws')}${path}`, { headers: { origin: ORIGIN, ...headers } });
        const timer = setTimeout(() => { ws.terminate(); done('no answer'); }, 1500);
        ws.on('open', () => { clearTimeout(timer); ws.close(); done('opened'); });
        ws.on('unexpected-response', (_q, r) => { clearTimeout(timer); ws.terminate(); done(r.statusCode); });
        ws.on('error', () => { clearTimeout(timer); done('refused'); });
    });
    return { dir, base, as, socket, said };
}

/* Every address of the old feature, each verb it had. */
const GONE = [
    ['GET', '/api/devices'], ['POST', '/api/devices'], ['POST', '/api/devices/0f1e2d3c/rename'], ['POST', '/api/devices/0f1e2d3c/revoke'], ['DELETE', '/api/devices/0f1e2d3c'],
    ['GET', '/api/shares'], ['POST', '/api/shares'], ['PUT', '/api/shares/abc'], ['DELETE', '/api/shares/abc'], ['POST', '/api/shares/abc/revoke'], ['POST', '/api/shares/abc/grants'],
    ['POST', '/c/api/pair'], ['GET', '/c/api/challenge'], ['POST', '/c/api/challenge'], ['POST', '/c/api/session'], ['GET', '/c/api/session'],
    ['GET', '/c/terminal'], ['GET', '/c/'], ['GET', '/c/device.html'], ['GET', '/c/device.js'], ['GET', '/c/manifest.webmanifest?name=Kitchen'], ['GET', '/c/anything/at/all'],
    ['GET', `/c/api/${PAIRING.slice(8)}/me`], ['GET', `/c/api/${PAIRING.slice(8)}/files?r=work&p=`],
    ['GET', '/m/api'], ['GET', '/m/api/me?c=family'], ['GET', '/m/api/conversations'], ['POST', '/m/api/conversations/family/talk'], ['GET', '/m/api/files?c=family&r=work&p='], ['GET', '/m/terminal'],
    ['GET', '/device.html'], ['GET', '/device.js'], ['GET', '/member.js'],
];

test('every address of the removed feature answers nothing: signed in as an administrator, as a member, or not at all', async (t) => {
    const b = await bench(t);
    for (const who of [OWNER, KID, undefined]) {
        for (const [method, path] of GONE) {
            const r = await b.as(who, path, { method, body: method === 'GET' || method === 'DELETE' ? undefined : {} });
            const body = await r.text();
            /* Under /c/ and /m/: 404 for anyone. Elsewhere: what an address that never was answers, the same verb, the same
               person (404; 405 for a verb /api/ takes nowhere; the gate's 401/403 with no sign-in). */
            const never = path.replace(/^\/(api|device|member)[^?]*/, (m, top) => `/${top === 'api' ? 'api' : ''}/never-was-here${top === 'api' ? '' : '.js'}`.replace('//', '/'));
            const control = path.startsWith('/c/') || path.startsWith('/m/') ? 404 : (await (await b.as(who, never, { method, body: method === 'GET' || method === 'DELETE' ? undefined : {} })).status);
            assert.ok([401, 403, 404, 405, 410].includes(r.status), `${who ?? 'nobody'} ${method} ${path}: ${r.status} ${body.slice(0, 80)}`);
            assert.equal(r.status, control, `${who ?? 'nobody'} ${method} ${path}: as an address that never was (${never})`);
            assert.doesNotMatch(body, /pairing|"devices"|"shares"/i, `${method} ${path}`);
        }
    }
});

test('the old terminal doors open nothing: /c/terminal and /m/terminal, with or without a sign-in', async (t) => {
    const b = await bench(t);
    for (const path of ['/c/terminal?c=family', '/m/terminal?c=family']) {
        for (const who of [OWNER, KID, undefined]) assert.notEqual(await b.socket(path, who ? { 'x-forwarded-email': who } : {}), 'opened', `${who ?? 'nobody'} ${path}`);
    }
    /* The terminal kept: an administrator's opens, as before (the door above is not a broken bridge). */
    assert.equal(await b.socket('/terminal?c=family', { 'x-forwarded-email': OWNER }), 'opened');
});

test('the members\' older page goes to the page: /m/ and anything under it, for anyone', async (t) => {
    const b = await bench(t);
    for (const who of [OWNER, KID, undefined]) {
        for (const path of ['/m', '/m/', '/m/anything', '/m/index.html', '/m/files?x=1']) {
            const r = await b.as(who, path);
            assert.equal(r.status, 302, `${who ?? 'nobody'} ${path}`);
            assert.equal(r.headers.get('location'), '/', `${who ?? 'nobody'} ${path}`);
        }
    }
});

test('a device\'s cookie, made up, grants nothing: no page, no API, no file, no terminal', async (t) => {
    const b = await bench(t, { grants: [{ name: `${PAIRING}|conversation:family`, subject: PAIRING, asset: 'conversation:family', rights: 'rwx' }] });
    const cookie = `clv_device_${PAIRING.slice(8)}=${'a'.repeat(64)}; clv_device=${PAIRING.slice(8)}`;
    for (const path of ['/api/conversations', '/api/files?c=family&r=work&p=', '/api/me', '/']) {
        const r = await b.as(undefined, path, { headers: { cookie } });
        assert.ok([401, 403, 404].includes(r.status), `${path}: ${r.status}`);
    }
    for (const path of ['/c/', '/c/api/session', `/c/api/${PAIRING.slice(8)}/me`, `/c/api/${PAIRING.slice(8)}/files?r=work&p=`]) {
        assert.equal((await b.as(undefined, path, { headers: { cookie } })).status, 404, path);
    }
    for (const path of ['/c/terminal?c=family', '/terminal?c=family']) assert.notEqual(await b.socket(path, { cookie }), 'opened', path);
});

test('at start, the device rights are taken out of the table, a copy kept beside it, said in the log; the devices\' file put aside; the rest untouched', async (t) => {
    const rows = [
        { name: `${PAIRING}|conversation:family`, subject: PAIRING, asset: 'conversation:family', rights: 'rw' },
        { name: `${PAIRING}|folder:photos`, subject: PAIRING, asset: 'folder:photos', rights: 'r' },
        { name: `person:${KID}|folder:photos`, subject: `person:${KID}`, asset: 'folder:photos', rights: 'r' },
    ];
    const devices = [{ id: PAIRING.slice(8), label: 'Kitchen tablet' }];
    const b = await bench(t, { grants: rows, devices });
    const table = JSON.parse(readFileSync(join(b.dir, 'grants.json'), 'utf8'));
    assert.deepEqual(table.filter((g) => String(g.subject).startsWith('pairing:')), [], 'no pairing: row left');
    assert.ok(table.some((g) => g.name === `person:${KID}|folder:photos` && g.rights === 'r'), 'a member\'s right kept');
    const backup = join(b.dir, 'grants.json.before-devices-removed');
    assert.ok(existsSync(backup), 'the copy of the table');
    assert.deepEqual(JSON.parse(readFileSync(backup, 'utf8')), rows, 'the copy is the table as it was');
    assert.equal(existsSync(join(b.dir, 'devices.json')), false);
    assert.deepEqual(JSON.parse(readFileSync(join(b.dir, 'devices.json.before-devices-removed'), 'utf8')), devices, 'the devices\' file put aside, whole');
    assert.ok(b.said.some((l) => /devices: 1 paired device removed, 2 rights taken out of the table/.test(l)), b.said.join('\n'));
    /* The page sees no device among those given a folder. */
    const access = await (await b.as(OWNER, '/api/assets/folder/photos/access')).json();
    assert.doesNotMatch(JSON.stringify(access), /pairing:/);
    /* And no device can be given one again. */
    const put = await b.as(OWNER, '/api/assets/folder/photos/access', { method: 'PUT', body: { subject: PAIRING, level: 'read' } });
    assert.ok([400, 403, 404].includes(put.status), String(put.status));
    assert.doesNotMatch(readFileSync(join(b.dir, 'grants.json'), 'utf8'), /pairing:/);
});

test('a start with no device in the table: nothing copied, nothing said', async (t) => {
    const b = await bench(t, { grants: [{ name: `person:${KID}|folder:photos`, subject: `person:${KID}`, asset: 'folder:photos', rights: 'r' }] });
    assert.equal(existsSync(join(b.dir, 'grants.json.before-devices-removed')), false);
    assert.equal(existsSync(join(b.dir, 'devices.json.before-devices-removed')), false);
    assert.equal(b.said.some((l) => /^devices:/.test(l)), false);
});

test('what stays under /c/ answers as before, with no sign-in: a voice box\'s pairing and link, a home joining the relay', async (t) => {
    const b = await bench(t);
    /* A voice box pairs with a code: POST only, JSON, an unknown code refused by name. */
    assert.equal((await b.as(undefined, '/c/api/box/pair')).status, 405);
    const bad = await b.as(undefined, '/c/api/box/pair', { body: { code: '123456', id: 'cccccccc-dddd-4eee-8fff-000000000000' } });
    assert.ok([400, 403].includes(bad.status), String(bad.status));
    assert.match((await bad.json()).error, /code|Send|expected/i);
    const notJson = await fetch(`${b.base}/c/api/box/pair`, { method: 'POST', body: '{nope' });
    assert.equal(notJson.status, 400);
    assert.deepEqual(await notJson.json(), { error: 'Not JSON.' });
    /* Its link: a WebSocket with its key; without one, 401 (never the page, never a 404). */
    assert.equal(await b.socket('/c/api/box/ws'), 401);
    assert.equal(await b.socket('/c/api/box/ws', { authorization: 'Bearer not-a-key' }), 401);
    /* Another home joins the relay: 400 for a body not of its shape, 403 for a code not valid. */
    const shape = await fetch(`${b.base}/c/relay-join`, { method: 'POST', body: JSON.stringify({ hello: 1 }) });
    assert.equal(shape.status, 400);
    const code = await fetch(`${b.base}/c/relay-join`, { method: 'POST', body: JSON.stringify({ code: 'not a code!', key: `ssh-ed25519 ${'A'.repeat(68)}` }) });
    assert.equal(code.status, 403);
    assert.match((await code.json()).error, /not valid/);
});

/* ---------- The page ---------- */

test('the page: no Share sheet, no QR code to pair a device, no Devices rows; Access shows the voice boxes', () => {
    const html = read('web/index.html');
    const app = read('web/app.js');
    for (const id of ['share', 'sharing', 'share-compose', 'share-basket', 'share-add', 'share-manage', 'sharing-qr', 'sharing-new', 'sharing-label', 'sharing-close', 'sharing-summary',
        'chapter-sharing', 'tab-devices', 'devices', 'map-all-devices', 'map-new-device', 'share-new-device', 'device-panel']) {
        assert.doesNotMatch(html, new RegExp(`id="${id}"`), id);
        assert.doesNotMatch(app, new RegExp(`\\$\\('${id}'\\)`), id);
    }
    assert.doesNotMatch(html, /data-add="device"|data-col="devices"|data-tab="devices"/);
    assert.doesNotMatch(app, /\/api\/shares|\/api\/devices|\/c\/api\/pair|\/m\/api|sharing-qr|QRCode|qrcode/);
    /* The QR codes left: a voice box's (its own pairing, by its code) and the backups' recovery sheet (its key, on paper). */
    assert.deepEqual([...html.matchAll(/id="([^"]*qr[^"]*)"/gi)].map((m) => m[1]), [...html.matchAll(/id="((?:box|bk)-qr[^"]*)"/g)].map((m) => m[1]));
    /* Access › Voice boxes: its pane, its list, its way in from the map. */
    assert.match(html, /id="voice-boxes"[^>]*>[^]*?id="boxes-page"[^]*?id="boxes"/);
    assert.match(html, /id="map-boxes"/);
    assert.match(app, /const TABS = \['map', 'boxes'\]/);
    assert.match(app, /\$\('voice-boxes'\)\.hidden = accessTab !== 'boxes'/);
    assert.match(app, /\$\('map-boxes'\)\.addEventListener\('click', \(\) => \{ void openAccessPage\('boxes'\); \}\)/);
    assert.equal(SETTINGS_WORDS_FR['set-ab-boxes'], 'Boîtiers vocaux');
});

/* Words a person reads: none of the device's sharing left. Kept on purpose, each said why (planned, 15-12). */
const KEPT = {
    'set-na-step-pair': 'a voice box is paired (« L\'appairer »), by its own code',
    'bx-plug-title': 'the wizard\'s step 3 (20-12, the report\'s own words): the box is plugged into the device in hand, not a paired device',
    'bx-no-cable': 'the same step: no cable from the device in hand',
    'set-tab-device': '« Cet appareil »: the browser in hand (its own settings), not a paired device',
    'set-cx-device': 'a Tether USB device (a kind of access), not a paired device',
    'set-bk-scan': 'the recovery sheet\'s QR read by the camera (backups, #609), not a device paired',
    'set-pg-qr': 'the QR of an Interactive display\'s address, to open the screen elsewhere: not a paired device',
    'set-bk-scan-hint': 'the same: the recovery sheet\'s QR',
    'set-bk-scan-other': 'the same: a QR shown that is not the sheet\'s',
};
const KEPT_RX = /^set-(lang|wake)-/;  // the language and wake-word hints speak of "this device" (the browser)

test('the words: no pairing of a device, no « Share with a device », no QR, no « appareil » -- but those kept on purpose', () => {
    const odd = /appair|pairing|appareil|share with a device|partager avec un appareil|\bQR\b/i;
    const found = Object.entries(SETTINGS_WORDS_FR).filter(([k, v]) => odd.test(v) && !(k in KEPT) && !KEPT_RX.test(k)).map(([k, v]) => `${k}: ${v}`);
    assert.deepEqual(found, []);
    for (const k of Object.keys(KEPT)) assert.ok(k in SETTINGS_WORDS_FR, `${k} (kept: ${KEPT[k]})`);
    /* The English of the page (index.html, and the texts app.js writes), the same. */
    const html = read('web/index.html').replace(/<!--[^]*?-->/g, '');
    const texts = [...html.matchAll(/>([^<>]+)</g)].map((m) => m[1].trim()).filter(Boolean);
    assert.deepEqual(texts.filter((s) => /pair (a|this|the) device|paired device|share with a device|scan (the|this) QR|\bdevices?\b.*\bshar/i.test(s)), []);
    const app = read('web/app.js');
    assert.doesNotMatch(app, /'(Share with a device|Pair a device|New device|Paired devices?|No device yet)[^']*'/i);
});

/* ---------- The files: the feature does not come back ---------- */

test('the feature\'s files are gone and stay gone; the page has no device or member mode', () => {
    for (const f of ['server/devices.mjs', 'server/door.mjs', 'web/device.html', 'web/device.js', 'web/member.js']) assert.equal(existsSync(new URL(f, ROOT)), false, f);
    /* (Its code, comments taken out: "A MEMBER'S PARTS" in a comment is not a mode.) */
    const app = read('web/app.js').replace(/\/\*[^]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    assert.doesNotMatch(app, /\bDEVICE\b/, 'no DEVICE mode');
    assert.doesNotMatch(app, /\bMEMBER\b/, 'no MEMBER mode (a member is MEMBER_PAGE, the same page)');
    assert.doesNotMatch(app, /dataset\.door/, 'no door to tell the pages apart');
    /* Nothing of the server imports them, nor serves them. */
    for (const f of readdirSync(new URL('server/', ROOT)).filter((n) => n.endsWith('.mjs'))) {
        const code = read(`server/${f}`);
        assert.doesNotMatch(code, /from '\.\/(devices|door)\.mjs'|import\('\.\/(devices|door)\.mjs'\)/, f);
        assert.doesNotMatch(code, /'web\/(device\.html|device\.js|member\.js)'/, f);
    }
});

/* What the device's door did for a phone given the chat alone, a member given the chat alone has now (15-12): the
   files its chat holds -- shown by the AI -- open; nothing else of the work folder, nor its list. */
/* (16-12, the owner's rule: a conversation's assets are its people's) Its work folder, as it has the conversation: the
   chat (write) reads and writes it whole; read only, reads it; never by another way, never to one not given it. */
test('a member given the chat opens its conversation\'s work folder, as it has the conversation; a reader reads; never by another way', async (t) => {
    const b = await bench(t);
    assert.equal((await b.as(OWNER, '/api/conversations/family/talk', { body: { on: true } })).status, 200);
    assert.equal((await b.as(OWNER, '/api/assets/conversation/family/access', { method: 'PUT', body: { subject: `person:${KID}`, level: 'chat' } })).status, 200);
    const work = join(b.dir, 'work', 'family');
    writeFileSync(join(work, 'report.txt'), 'shown words');
    writeFileSync(join(work, 'private.txt'), 'private words');
    writeFileSync(join(work, '.parley', 'from-agent.jsonl'), `${JSON.stringify({ id: 'a-1', at: new Date().toISOString(), kind: 'show', path: '/work/report.txt', text: 'The report.' })}\n`);
    const shown = async () => ((await (await b.as(OWNER, '/api/conversations/family/talk')).json()).messages ?? []).some((m) => m.open === 'work:report.txt');
    for (let i = 0; i < 50 && !(await shown()); i += 1) await new Promise((r) => setTimeout(r, 100));
    assert.ok(await shown(), 'the AI showed it');
    for (const route of ['download', 'text']) {
        const r = await b.as(KID, `/api/files/${route}?c=family&r=work&p=report.txt`);
        assert.equal(r.status, 200, route);
        assert.match(await r.text(), /shown words/);
        assert.equal((await b.as(KID, `/api/files/${route}?c=family&r=work&p=private.txt`)).status, 200, `${route}: the whole folder`);
        /* (Out of its folder: never -- another conversation's beside it.) */
        mkdirSync(join(b.dir, 'work', 'work'), { recursive: true }); writeFileSync(join(b.dir, 'work', 'work', 'secret.txt'), 'other words');
        const out = await b.as(KID, `/api/files/${route}?c=family&r=work&p=../work/secret.txt`);
        assert.ok(out.status >= 400 && !/other words/.test(await out.text()), `${route}: not out of its folder (${out.status})`);
    }
    assert.equal((await b.as(KID, '/api/files?c=family&r=work&p=')).status, 200, 'its list');
    const write = (who) => b.as(who, '/api/files/import?c=family&r=work&p=&name=x.txt', { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: 'x' });
    assert.notEqual((await write(KID)).status, 403, 'written: it writes in the conversation');
    /* Read only: read, nothing written. */
    assert.equal((await b.as(OWNER, '/api/assets/conversation/family/access', { method: 'PUT', body: { subject: `person:${KID}`, level: 'read' } })).status, 200);
    assert.equal((await b.as(KID, '/api/files/download?c=family&r=work&p=private.txt')).status, 200, 'a reader reads');
    assert.equal((await write(KID)).status, 403, 'a reader writes nothing');
    /* Somebody not given the chat: not even those. */
    assert.equal((await b.as('stranger@example.com', '/api/files/download?c=family&r=work&p=report.txt')).status, 403);
});
