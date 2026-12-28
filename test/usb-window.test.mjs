/* THE USB AUTHORIZATION WINDOW (27-12): the owner's rule « after an authorization, never ask again », kept to a time.
   Security first: outside a window (never opened, ended, stopped) the AI's call for the cable waits on its card as before;
   a member who does not own the conversation cannot say yes, window or not; « until stopped » is an administrator's. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { mkdtempSync, mkdirSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { keeper } from 'clavarium-tether/host';
import { handleApi } from '../server/api.mjs';
import { Tethers } from '../server/tethers.mjs';
import { memberRoute, gate } from '../server/access.mjs';
import { UsbWindow, WINDOW_VERBS } from '../server/usbwindow.mjs';

const OWNER = 'owner@example.com'; const KID = 'kid@example.com'; const AUNT = 'aunt@example.com';
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

test('the window: 15 minutes by default, 1 h, until stopped (administrators only); it ends by itself and when stopped', () => {
    let now = 1_000_000;
    const w = new UsbWindow({ now: () => now });
    assert.equal(w.covers(KID), false, 'never opened');
    assert.equal(w.start(KID, 15).active, true);
    assert.equal(w.state(KID).left, 900);
    now += 14 * 60_000;
    assert.equal(w.covers(KID), true);
    assert.equal(w.state(KID).left, 60);
    now += 61_000;
    assert.equal(w.covers(KID), false, 'ended by itself');
    assert.deepEqual(w.state(KID), { active: false });
    assert.equal(w.start(KID, 60).minutes, 60);
    w.stop(KID);
    assert.equal(w.covers(KID), false, 'stopped');
    assert.throws(() => w.start(KID, 0), /administrators/, 'until stopped: not a member\'s');
    assert.throws(() => w.start(KID, 5), /15 minutes or 1 hour/, 'only the offered durations');
    assert.equal(w.start(OWNER, 0, { admin: true }).untilStopped, true);
    now += 10 * 24 * 3600_000;
    assert.equal(w.covers(OWNER), true, 'until stopped: no end of its own');
    assert.equal(w.covers(AUNT), false, 'a window is one person\'s');
});

test('what was done in the window is journaled (who, what, box, program, image); outside the window nothing is recorded', (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'clv-usbw-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, 'usb-audit.jsonl');
    const w = new UsbWindow({ file });
    assert.throws(() => w.record(KID, { what: 'flash' }), (e) => e.status === 403, 'no window: refused');
    w.start(KID, 15);
    w.record(KID, { what: 'flash', box: 'Kitchen', program: 'Gambeli 0.1.54', sha: 'a11424d8' });
    w.record(KID, { what: 'log', box: 'Kitchen' });
    const mine = w.audit(KID);
    assert.deepEqual(mine.map((l) => l.what), ['log', 'flash', 'start'], 'newest first, the opening too');
    assert.equal(mine[1].sha, 'a11424d8');
    assert.deepEqual(w.audit(AUNT), [], 'another person\'s trace is not shown');
    assert.match(readFileSync(file, 'utf8'), /"what":"flash".*"box":"Kitchen"/, 'kept on disk');
    assert.deepEqual(new UsbWindow({ file }).audit(KID).map((l) => l.what), ['log', 'flash', 'start'], 'and read back');
});

/* ---------- through the API: who may say yes for whom ---------- */
const PEOPLE = {
    [KID]: { own: ['conversation:kid-own'], letters: { 'conversation:kid-own': 'rwx' } },
    [AUNT]: { own: [], letters: { 'conversation:kid-own': 'rw' } },
};
const decides = (email) => (t) => { const p = PEOPLE[email]; return t.letter === 'own' ? p.own.includes(t.asset) : String(p.letters[t.asset] ?? '').includes(t.letter); };

function rig(t) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-usbw-api-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const work = join(dir, 'work'); mkdirSync(work, { recursive: true });
    const resources = { workFolder: (name) => { const f = join(work, name); mkdirSync(f, { recursive: true }); return f; } };
    let k = null; const ran = [];
    let now = Date.parse('2026-12-27T10:00:00Z');
    const tethers = new Tethers({ dataDir: dir, resources, conversations: () => ['kid-own'], secrets: { reveal: () => null }, now: () => now,
        connectors: { device: { run: async (verb) => { ran.push(verb); return { text: 'done' }; } } }, make: (d, o) => (k = keeper(d, o)) });
    t.after(() => k?.close());
    tethers.act('level', { target: 'usb-device', agent: 'conversation:kid-own', level: 'propose' });
    const ask = (verb, args = {}) => k.act(verb, { target: 'usb-device', ...args }, { id: 'conversation:kid-own', kind: 'agent', name: 'kid-own' });
    const named = { conversations: { list: () => [] }, headers: {}, originOk: () => true, tethers, team: { ownership: { assetOf: (kind, id) => `${kind}:${id}` } } };
    const PARAMS = /handleApi\(([^)]*)\)/.exec(handleApi.toString())[1].split(',').map((p) => p.split('=')[0].trim());
    const call = async (who, method, path, body) => {
        let member;
        if (who !== OWNER) {
            const found = memberRoute(method, path);
            if (!found) return { status: 403 };
            const ctx = { approval: (id) => tethers.waiting(id), lease: (id) => tethers.lease(id), tetherAsset: (id) => `access:${id}` };
            const check = decides(who);
            const passed = gate(found.line[2](found.hit, body, ctx), check);
            if (!passed.ok) return { status: 403, body: { error: passed.why } };
            const may = (asset, letter) => gate([{ asset, letter }], check).ok;
            member = { email: who, may, mayRead: (a) => may(a, 'r'), still: () => true };
        }
        const request = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { method, url: path, headers: { 'content-type': 'application/json' }, ...(member ? { member, readFirst: body } : {}) });
        let status; let text = '';
        const response = { writeHead: (s) => { status = s; return { end: (x) => { text = x; } }; } };
        await handleApi(request, response, ...PARAMS.slice(2).map((p) => named[p]));
        return { status, body: text ? JSON.parse(text) : null };
    };
    return { tethers, ask, call, ran, tick: (ms) => { now += ms; } };
}
const waiting = async (b) => (await b.call(OWNER, 'GET', '/api/tether')).body.approvals;

test('SECURITY: outside a window, a call for the cable waits on its card; the window\'s decide refuses (never opened, ended, stopped)', async (t) => {
    const b = rig(t);
    const asked = b.ask('device.log', { seconds: 5 });
    await tick();
    const [q] = await waiting(b);
    assert.ok(q, 'the card waits');
    assert.equal(q.verb, 'device.log');
    /* never opened */
    let r = await b.call(OWNER, 'POST', '/api/usb-window/decide', { id: q.id });
    assert.equal(r.status, 403, 'no window: refused');
    assert.equal((await waiting(b)).length, 1, 'still waiting for a person');
    /* opened, then ended by itself */
    assert.equal((await b.call(OWNER, 'POST', '/api/usb-window', { minutes: 15 })).status, 200);
    b.tick(16 * 60_000);
    assert.equal((await b.call(OWNER, 'POST', '/api/usb-window/decide', { id: q.id })).status, 403, 'expired: refused');
    /* opened, then stopped */
    await b.call(OWNER, 'POST', '/api/usb-window', { minutes: 15 });
    assert.equal((await b.call(OWNER, 'POST', '/api/usb-window/stop', {})).status, 200);
    assert.equal((await b.call(OWNER, 'POST', '/api/usb-window/decide', { id: q.id })).status, 403, 'stopped: refused');
    assert.equal((await waiting(b)).length, 1, 'the card is still there, as before');
    await b.call(OWNER, 'POST', '/api/tether/decide', { id: q.id, decision: 'no' }); await asked.catch(() => {});
});

test('inside a window the page\'s yes is served with no card -- and only for the cable\'s verbs; the trace says who and what', async (t) => {
    const b = rig(t);
    await b.call(OWNER, 'POST', '/api/usb-window', { minutes: 15 });
    const asked = b.ask('device.log', { seconds: 5 });
    await tick();
    const [q] = await waiting(b);
    assert.equal((await b.call(OWNER, 'POST', '/api/usb-window/decide', { id: q.id })).status, 200);
    await asked.catch(() => {});
    await tick();
    assert.equal((await waiting(b)).length, 0, 'decided');
    const st = (await b.call(OWNER, 'GET', '/api/usb-window')).body;
    assert.equal(st.active, true);
    assert.ok(st.audit.some((l) => l.what === 'device.log' && l.conversation === 'kid-own'), 'journaled');
    assert.deepEqual([...WINDOW_VERBS].sort(), ['device.flash', 'device.log', 'device.restart', 'device.talk', 'device.wifi']);
});

test('SECURITY: a member who does not own the conversation cannot say yes through the window, nor open one for another; « until stopped » is an administrator\'s', async (t) => {
    const b = rig(t);
    await b.call(OWNER, 'POST', '/api/usb-window', { minutes: 15 });
    const asked = b.ask('device.talk', { lines: ['info'] });
    await tick();
    const [q] = await waiting(b);
    assert.equal((await b.call(AUNT, 'POST', '/api/usb-window/decide', { id: q.id })).status, 403, 'writing in the conversation is not owning it');
    assert.equal((await b.call(KID, 'POST', '/api/usb-window', { minutes: 0 })).status, 403, 'a member: not until stopped');
    assert.equal((await b.call(KID, 'POST', '/api/usb-window', { minutes: 15 })).status, 200, 'a member may open its own');
    /* its own window is its own: the administrator\'s does not cover it, and its own does not cover the administrator */
    assert.equal((await b.call(KID, 'POST', '/api/usb-window/decide', { id: q.id })).status, 200, 'the owner of the conversation, inside its own window');
    await asked.catch(() => {});
    assert.equal((await b.call(OWNER, 'POST', '/api/usb-window', { minutes: 0 })).status, 200, 'an administrator: until stopped');
});

test('SECURITY: a window never says yes to a verb that is not the cable\'s', async (t) => {
    const b = rig(t);
    await b.call(OWNER, 'POST', '/api/usb-window', { minutes: 15 });
    const asked = b.ask('device.format', {});
    await tick();
    const [q] = await waiting(b);
    if (q) {
        assert.equal((await b.call(OWNER, 'POST', '/api/usb-window/decide', { id: q.id })).status, 403, 'not a verb of the cable');
        await b.call(OWNER, 'POST', '/api/tether/decide', { id: q.id, decision: 'no' });
    }
    await asked.catch(() => {});
});
