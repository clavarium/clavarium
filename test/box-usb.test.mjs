/* THE ONE CABLE (26-12, design 25-12, steps 1-4): the box's port is held by one object for the whole page. Played over a
   fake port that counts what is opened and closed, refuses to open twice (InvalidStateError) and answers « who are you »
   byte for byte as the box does. What this proves: one use at a time with a plain « busy » (never « box not found »), a
   second try of the same owner takes over and leaves nothing open, a port that is not a box is let go, code that opens
   its own port (Tether's writing, journal, talk) goes through the same lock, the page's snapshot says what the indicator draws. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { packageFile } from '../server/parley.mjs';
import { createUsb, UsbBusy, UsbCancelled } from '../web/boxusb.js';
import { CABLE } from '../web/boxcable.js';

const improv = await import(pathToFileURL(packageFile('clavarium-tether', 'ui/improv.js')).href);
const { packet, reader, result, TYPE } = improv;
const enc = new TextEncoder();
const resultOf = (cmd, strings) => { const body = []; for (const s of strings) { const b = enc.encode(s); body.push(b.length, ...b); } return packet(TYPE.RESULT, Uint8Array.from([cmd, body.length, ...body])); };
const later = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/* A port: the box on it (`silent`: a serial device that is no box), counting opens and closes, one opening at a time. */
function fakePort({ silent = false, room = 'Salon', openDelay = 0, takenBy = '' } = {}) {
    const io = { opened: 0, closed: 0, invalid: 0, isOpen: false, cmds: [] };
    let push;
    const read = reader();
    const port = {
        io,
        readable: null,
        writable: new WritableStream({ write(bytes) {
            if (silent) return;
            for (const p of read.push(bytes)) { const { cmd } = result(p.data); io.cmds.push(cmd); if (cmd === CABLE.WHO) push(resultOf(cmd, ['box-1', '0.1.60', room, 'online'])); }
        } }),
        async open() {
            if (takenBy) throw Object.assign(new Error('Failed to execute open on SerialPort: Failed to open serial port.'), { name: 'NetworkError' });
            if (io.isOpen) { io.invalid++; throw Object.assign(new Error('The port is already open.'), { name: 'InvalidStateError' }); }
            if (openDelay) await later(openDelay);
            io.opened++; io.isOpen = true;
            port.readable = new ReadableStream({ start(c) { push = (b) => c.enqueue(b); } });
        },
        async close() { if (port.readable?.locked || port.writable.locked) throw new TypeError('a stream is locked'); io.closed++; io.isOpen = false; },
    };
    return port;
}
const rig = ({ ports = [], chosen = null, kept = null } = {}) => {
    const store = new Map();
    const serial = { getPorts: async () => ports, requestPort: async () => { if (!chosen) throw Object.assign(new Error('No port selected by the user.'), { name: 'NotFoundError' }); return chosen; } };
    const usb = createUsb({ nav: { serial }, loadImprov: async () => improv, storage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) }, whoMs: 150, linkOpts: { ms: 150 } });
    return { usb, store, serial };
};

test('(a) a box is connected by a tap: the session says who it is, the snapshot says connected', async () => {
    const port = fakePort();
    const { usb } = rig({ chosen: port });
    assert.equal(usb.snapshot().state, 'off');
    const lease = usb.begin('wifi', { owner: 'page' });
    assert.equal(usb.snapshot().state, 'busy');
    const s = await lease.connect({ click: true });
    assert.equal(s.who.room, 'Salon');
    await lease.end();
    assert.deepEqual({ ...usb.snapshot() }, { state: 'ready', connected: true, who: { id: 'box-1', firmware: '0.1.60', room: 'Salon', wifi: 'online' }, reason: '', error: '', known: true });
    await usb.release();
    assert.equal(usb.snapshot().state, 'off');
    assert.equal(port.io.closed, 1);
    assert.equal(port.io.isOpen, false);
});

test('(b) a second use is refused at once as « busy » with what holds it, not as « box not found »', async () => {
    const { usb } = rig({ chosen: fakePort() });
    const first = usb.begin('install', { owner: 'sheet' });
    await first.connect({ click: true });
    assert.throws(() => usb.begin('journal', { owner: 'ai' }), (e) => e instanceof UsbBusy && e.kind === 'busy' && e.reason === 'install');
    await first.end({ release: true });
    const later_ = usb.begin('journal', { owner: 'ai' });
    assert.ok(later_, 'free again once the first let go');
    await later_.end();
});

test('(c) the same owner asking again takes over: the first use is ended, nothing is opened twice, no port is left open', async () => {
    const port = fakePort({ openDelay: 40 });
    const { usb } = rig({ chosen: port });
    const one = usb.begin('wifi', { owner: 'sheet' });
    const pending = one.connect({ click: true }).then(() => 'opened', (e) => e);
    await later(5);
    const two = usb.begin('wifi', { owner: 'sheet' });
    const second = await two.connect({ click: true });
    assert.ok(second, 'the second use has the box');
    const first = await pending;
    assert.ok(first instanceof UsbCancelled, 'the first one learns it was taken over');
    assert.equal(port.io.invalid, 0, 'the browser never saw a second opening of an open port');
    await two.end({ release: true });
    assert.equal(port.io.isOpen, false, 'nothing is left open');
    assert.equal(port.io.opened, port.io.closed);
});

test('(d) ended or let go late, a stale use does not take the box from the new one', async () => {
    const port = fakePort();
    const { usb } = rig({ chosen: port });
    const one = usb.begin('wifi', { owner: 'sheet' });
    await one.connect({ click: true });
    const two = usb.begin('wifi', { owner: 'sheet' });
    await two.connect({ click: true });
    await one.end({ release: true });
    assert.throws(() => usb.begin('journal', { owner: 'ai' }), UsbBusy, 'the new use still holds the lock');
    assert.equal(usb.snapshot().connected, true, 'and its box');
    await two.end({ release: true });
    assert.equal(usb.snapshot().connected, false);
});

test('(e) kept ports tried without a tap: the one that is no box is let go, the box is kept', async () => {
    const stranger = fakePort({ silent: true });
    const box = fakePort();
    const { usb } = rig({ ports: [stranger, box] });
    const lease = usb.begin('wifi');
    const s = await lease.connect({ click: false });
    assert.equal(s.port, box);
    assert.equal(stranger.io.isOpen, false, 'the other device is closed again, not kept');
    assert.equal(stranger.io.opened, stranger.io.closed);
    await lease.end({ release: true });
});

test('(f) no kept port: null, and nothing was asked of the person', async () => {
    const { usb } = rig({ ports: [] });
    const lease = usb.begin('wifi');
    assert.equal(await lease.connect({ click: false }), null);
    await lease.end({ release: true });
});

test('(g) a port taken by another tab or program is « busy », and the snapshot says error busy', async () => {
    const { usb } = rig({ chosen: fakePort({ takenBy: 'other tab' }) });
    const lease = usb.begin('wifi');
    await assert.rejects(lease.connect({ click: true }), (e) => e instanceof UsbBusy && e.reason === '');
    assert.equal(usb.snapshot().error, 'busy');
    await lease.end({ release: true });
});

test('(h) nothing chosen is « absent », not busy', async () => {
    const { usb } = rig({ chosen: null });
    const lease = usb.begin('wifi');
    await assert.rejects(lease.connect({ click: true }), (e) => e.name === 'NotFoundError');
    assert.equal(usb.snapshot().error, 'absent');
    await lease.end({ release: true });
});

test('(i) code that opens its own port (writing, journal, talk) goes through the same lock, our port closed before it', async () => {
    const port = fakePort();
    const { usb } = rig({ chosen: port });
    const lease = usb.begin('wifi', { owner: 'page' });
    await lease.connect({ click: true });
    await lease.end();
    assert.equal(usb.snapshot().connected, true);
    let during = null;
    const out = await usb.lend('install', async () => {
        during = { ...usb.snapshot(), isOpen: port.io.isOpen };
        assert.throws(() => usb.begin('journal', { owner: 'ai' }), (e) => e instanceof UsbBusy && e.reason === 'install', 'the AI is refused while it writes');
        return 'flashed';
    });
    assert.equal(out, 'flashed');
    assert.equal(during.state, 'busy');
    assert.equal(during.reason, 'install');
    assert.equal(during.isOpen, false, 'our port was let go for it');
    assert.equal(usb.snapshot().state, 'off');
    assert.equal(usb.snapshot().known, true, 'the box stays known');
});

test('(j) a lend that fails still lets the lock go', async () => {
    const { usb } = rig();
    await assert.rejects(usb.lend('journal', async () => { throw new Error('boom'); }), /boom/);
    assert.equal(usb.snapshot().state, 'off');
    assert.ok(usb.begin('wifi'));
});

test('(k) the page is told of each change; the indicator is for a box once known only (kept between visits)', async () => {
    const port = fakePort();
    const { usb, store } = rig({ chosen: port });
    assert.equal(usb.snapshot().known, false, 'no box ever: nothing to draw');
    const seen = [];
    const off = usb.subscribe((s) => seen.push(s.state));
    const lease = usb.begin('wifi');
    await lease.connect({ click: true });
    await lease.end({ release: true });
    off();
    assert.deepEqual([...new Set(seen)], ['busy', 'ready', 'off']);
    assert.equal(store.get('clavarium-usb-box'), '1');
    const again = createUsb({ nav: {}, storage: { getItem: (k) => store.get(k) ?? null, setItem() {} } });
    assert.equal(again.snapshot().known, true, 'a later visit knows it already');
    assert.equal(again.snapshot().connected, false);
});

test('(l) the cable unplugged: the session goes, the lock is not stuck', async () => {
    const port = fakePort();
    const handlers = {};
    const serial = { getPorts: async () => [], requestPort: async () => port, addEventListener: (type, fn) => { handlers[type] = fn; } };
    const usb = createUsb({ nav: { serial }, loadImprov: async () => improv, storage: null, whoMs: 100, linkOpts: { ms: 100 } });
    const lease = usb.begin('wifi');
    await lease.connect({ click: true });
    await lease.end();
    handlers.disconnect({ target: port });
    assert.equal(usb.snapshot().connected, false);
    assert.equal(usb.snapshot().state, 'off');
});

test('(m) a client that only keeps the box connected leaves it « ready »; work shows « busy »', async () => {
    const { usb } = rig({ chosen: fakePort() });
    const keep = usb.begin('wifi', { owner: 'page' });
    assert.equal(usb.snapshot().state, 'busy', 'opening is work');
    await keep.connect({ click: true });
    assert.equal(usb.snapshot().state, 'ready', 'connected and only kept');
    assert.throws(() => usb.begin('journal', { owner: 'ai' }), UsbBusy, 'but the AI is still refused');
    await keep.end();
    const work = usb.begin('scan', { owner: 'page', work: true });
    assert.equal(usb.snapshot().state, 'busy');
    assert.equal(usb.snapshot().reason, 'scan');
    await work.end({ release: true });
});

/* THE AI'S JOURNAL / TALK / FLASH WITH THE LENT PORT (26-12, Tether 0.1.12-next.2: run(args, { port, expect })). The code that
   opens its own port is given the box's port, closed, by the one cable: no list to choose from, one gesture only. */
test('(l) a lend hands the code the connected box\'s port, closed; the box is connected again after, with no tap', async () => {
    const port = fakePort();
    const { usb } = rig({ chosen: port, ports: [port] });
    const lease = usb.begin('plug', { owner: 'pill' });
    await lease.connect({ click: true });
    await lease.end();
    let given = null; let wasOpen = null;
    await usb.lend('log', async ({ port: lent }) => { given = await lent(); wasOpen = port.io.isOpen; }, { owner: 'job:1', keep: true });
    assert.equal(given, port, 'the same port, the one the person plugged');
    assert.equal(wasOpen, false, 'handed closed (Tether opens it itself)');
    assert.equal(port.io.isOpen, false, 'and left closed by us after');
    await later(50);
    assert.equal(usb.snapshot().connected, true, 'connected again without a tap');
});

test('(m) a lend with no box connected takes a port the browser kept (no tap); none kept: no port is given', async () => {
    const port = fakePort();
    const { usb } = rig({ ports: [port] });
    let got = null;
    await usb.lend('log', async ({ port: lent }) => { got = await lent(); }, { owner: 'job:2' });
    assert.equal(got, port, 'the kept port, found silently');
    const none = rig();
    let nothing = 'unset';
    await none.usb.lend('log', async ({ port: lent }) => { nothing = await lent(); }, { owner: 'job:3' });
    assert.equal(nothing, null, 'no box: null, which Tether says as « absent »');
});

test('(n) the cable that dropped (transferIn) is told apart from a port in use', async () => {
  const { cableDropped } = await import('../web/boxusb.js');
  assert.equal(cableDropped('NetworkError: transferIn on USBDevice: A transfer error has occurred.'), true);
  assert.equal(cableDropped('Failed to execute read on SerialPort: A transfer error has occurred.'), true);
  assert.equal(cableDropped('busy: the port is already open: something else uses it'), false);
  assert.equal(cableDropped(''), false);
});

/* ONE AUTHORIZATION, THEN IT FINISHES (27-12, rule 10): a port the browser already granted is never asked again. */
const askRig = ({ ports = [], chosen = null } = {}) => {
    const asked = { n: 0 };
    const serial = { getPorts: async () => ports, requestPort: async () => { asked.n++; if (!chosen) throw Object.assign(new Error('No port selected by the user.'), { name: 'NotFoundError' }); return chosen; } };
    const usb = createUsb({ nav: { serial }, loadImprov: async () => improv, storage: null, whoMs: 150, linkOpts: { ms: 150 } });
    return { usb, asked };
};

test('(o) a tap with a port already granted opens it: the browser\'s list is not shown again', async () => {
    const kept = fakePort();
    const { usb, asked } = askRig({ ports: [kept], chosen: fakePort() });
    const lease = usb.begin('plug', { owner: 'pill' });
    const s = await lease.connect({ click: true });
    assert.equal(s.port, kept, 'the granted port');
    assert.equal(asked.n, 0, 'no list');
    await lease.end({ release: true });
});

test('(p) a granted port that is no box (silent): the list is shown, once, and the stranger is closed', async () => {
    const stranger = fakePort({ silent: true });
    const box = fakePort();
    const { usb, asked } = askRig({ ports: [stranger], chosen: box });
    const lease = usb.begin('plug', { owner: 'pill' });
    const s = await lease.connect({ click: true });
    assert.equal(s.port, box);
    assert.equal(asked.n, 1);
    assert.equal(stranger.io.isOpen, false);
    await lease.end({ release: true });
});

test('(q) a lend with click and nothing granted shows the list once and gives that port; with a granted port, no list', async () => {
    const chosen = fakePort();
    const a = askRig({ chosen });
    let got = null;
    await a.usb.lend('install', async ({ port }) => { got = await port(); }, { owner: 'sheet', click: true });
    assert.equal(got, chosen);
    assert.equal(a.asked.n, 1);
    const kept = fakePort();
    const b = askRig({ ports: [kept], chosen: fakePort() });
    await b.usb.lend('install', async ({ port }) => { got = await port(); }, { owner: 'sheet', click: true });
    assert.equal(got, kept);
    assert.equal(b.asked.n, 0, 'the granted port, no list');
    const c = askRig({ chosen: fakePort() });
    await c.usb.lend('log', async ({ port }) => { got = await port(); }, { owner: 'job' });
    assert.equal(got, null, 'no tap: never a list');
    assert.equal(c.asked.n, 0);
});

test('(r) the use that connects at the approval tap is waited for: the job does not meet it as « busy »', async () => {
    const { usb } = askRig({ ports: [fakePort()] });
    const lease = usb.begin('request', { owner: 'request' });
    let free = false;
    const waiting = usb.whenFree('request', 2000).then(() => { free = true; });
    await later(20);
    assert.equal(free, false, 'still held');
    await lease.connect({ click: false }); await lease.end();
    await waiting;
    assert.equal(free, true);
    const other = usb.begin('install', { owner: 'sheet' });
    const t0 = Date.now();
    await usb.whenFree('request', 2000);
    assert.ok(Date.now() - t0 < 200, 'another holder is not waited for: its « busy » is told at once');
    await other.end({ release: true });
});

test('(s) a port opened asks the box its state first (0x02, not waited for), then who it is', async () => {
    const port = fakePort();
    const { usb } = askRig({ ports: [port] });
    const lease = usb.begin('plug', { owner: 'pill' });
    await lease.connect({ click: false });
    assert.deepEqual(port.io.cmds.slice(0, 2), [2, CABLE.WHO]);
    await lease.end({ release: true });
});

test('(t) silentOk: a kept port that does not answer yet (a box still starting) is kept as the session, who unknown; without it, let go', async () => {
    const quiet = fakePort({ silent: true });
    const a = askRig({ ports: [quiet] });
    const lease = a.usb.begin('verify', { owner: 'sheet' });
    const s = await lease.connect({ click: false, silentOk: true });
    assert.equal(s.port, quiet);
    assert.equal(s.who, null);
    await lease.end({ release: true });
    const other = fakePort({ silent: true });
    const b = askRig({ ports: [other] });
    const l2 = b.usb.begin('verify', { owner: 'sheet' });
    assert.equal(await l2.connect({ click: false }), null);
    assert.equal(other.io.isOpen, false);
    await l2.end({ release: true });
});
