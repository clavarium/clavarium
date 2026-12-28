/* A VOICE BOX OVER ITS CABLE (#673): the page's side of Improv with the box's own commands, against a box played
   here byte for byte (gambeli PROTOCOL.md « Over the USB cable »), its log lines between the packets. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { packageFile } from '../server/parley.mjs';
import { cableLink, cableWay, CABLE, CableRefusal } from '../web/boxcable.js';

/* Tether's own Improv, as the page loads it (/vendor/tether/improv.js). */
const improv = await import(pathToFileURL(packageFile('clavarium-tether', 'ui/improv.js')).href);
const { packet, reader, result, TYPE, STATE } = improv;
const enc = new TextEncoder();
const resultOf = (cmd, strings) => { const body = []; for (const s of strings) { const b = enc.encode(s); body.push(b.length, ...b); } return packet(TYPE.RESULT, Uint8Array.from([cmd, body.length, ...body])); };

/* The box: what it knows, and what it answers to each command. */
function fakeBox() {
    const known = [['Livebox', 'works', ''], ['Maison-Papa', 'refused', ''], ['Gite', 'untried', '']];
    const got = [];
    let push;
    const readable = new ReadableStream({ start(c) { push = (bytes) => c.enqueue(bytes); } });
    const read = reader();
    const say = (bytes) => { push(enc.encode('I (123) wifi: a log line\n')); push(bytes); };
    const writable = new WritableStream({ write(bytes) {
        for (const p of read.push(bytes)) {
            const { cmd, strings } = result(p.data);   // an RPC reads as a result: its command, its strings
            got.push({ cmd, strings });
            if (cmd === CABLE.WHO) say(resultOf(cmd, ['box-1', '0.1.54', 'Salon', 'no network']));
            if (cmd === CABLE.LIST) { for (const k of known) say(resultOf(cmd, k)); say(resultOf(cmd, [])); }
            if (cmd === CABLE.ADD) { if ((strings[1] ?? '').length && strings[1].length < 8) say(packet(TYPE.ERROR, Uint8Array.from([1]))); else { known.unshift([strings[0], 'untried', '']); say(resultOf(cmd, ['added', 'Gite'])); } }
            if (cmd === CABLE.FORGET) say(strings[0] === 'Nowhere' ? packet(TYPE.ERROR, Uint8Array.from([0x82])) : resultOf(cmd, ['forgotten']));
            if (cmd === CABLE.SCAN) { say(resultOf(cmd, ['Livebox', '-50', 'YES'])); say(resultOf(cmd, ['Cafe', '-80', 'NO'])); say(resultOf(cmd, [])); }
            if (cmd === CABLE.APP) say(resultOf(cmd, []));
            if (cmd === 2) say(packet(TYPE.STATE, Uint8Array.from([STATE.READY])));
            if (cmd === CABLE.RESTART) { say(packet(TYPE.ERROR, Uint8Array.from([0]))); say(resultOf(cmd, ['restarting'])); }
            if (cmd === CABLE.JOURNAL) { for (const l of [['boot: ok', '1'], ['wifi: up', '2']].slice(strings[0] ? Number(strings[0]) : 0)) say(resultOf(cmd, l)); say(resultOf(cmd, [])); }
            if (cmd === CABLE.JOIN) { say(packet(TYPE.STATE, Uint8Array.from([STATE.PROVISIONING]))); say(packet(TYPE.STATE, Uint8Array.from([STATE.PROVISIONED]))); }
        }
    } });
    return { port: { readable, writable }, got };
}

test('over the cable: who it is, its networks with their state, never a password back', async () => {
    const box = fakeBox();
    const link = cableLink(box.port, improv);
    assert.deepEqual(await link.who(), { id: 'box-1', firmware: '0.1.54', room: 'Salon', wifi: 'no network' });
    assert.deepEqual(await link.list(), { known: [{ ssid: 'Livebox', state: 'works' }, { ssid: 'Maison-Papa', state: 'refused' }, { ssid: 'Gite', state: 'untried' }], current: '' });
    await link.close();
});

test('over the cable: added for later (the one it replaced said), a bad password refused, forgotten, an unknown one refused', async () => {
    const box = fakeBox();
    const link = cableLink(box.port, improv);
    assert.deepEqual(await link.add('Maison-Papa', 'motdepasse12'), { replaced: 'Gite' });
    await assert.rejects(link.add('X', 'short'), (e) => e instanceof CableRefusal && e.why === 'invalid');
    assert.deepEqual(await link.forget('Gite'), { ok: true });
    await assert.rejects(link.forget('Nowhere'), (e) => e.why === 'unknown network');
    assert.deepEqual(box.got.find((g) => g.cmd === CABLE.ADD).strings, ['Maison-Papa', 'motdepasse12']);
    await link.close();
});

test('over the cable: the networks it hears; paired and joined (0xC0 then 1), in that order', async () => {
    const box = fakeBox();
    const link = cableLink(box.port, improv);
    assert.deepEqual(await link.scan(), [{ ssid: 'Livebox', rssi: -50, secure: true }, { ssid: 'Cafe', rssi: -80, secure: false }]);
    await link.app('https://clav.example.org', 'Salon', 'K7Q2-M9PX');
    assert.deepEqual(await link.join('Livebox', 'motdepasse12'), { ok: true });
    assert.deepEqual(box.got.map((g) => g.cmd), [CABLE.SCAN, CABLE.APP, CABLE.JOIN]);
    assert.deepEqual(box.got[1].strings, ['https://clav.example.org', 'Salon', 'K7Q2-M9PX']);
    await link.close();
});

test('a box that does not answer: said, not waited for ever', async () => {
    const port = { readable: new ReadableStream({ start() {} }), writable: new WritableStream({ write() {} }) };
    const link = cableLink(port, improv, { ms: 50 });
    await assert.rejects(link.who(), /did not answer/);
    await link.close();
});

test('which browsers reach a cable: Chrome and Edge (serial), Android (WebUSB); not Safari on an iPhone or iPad', () => {
    assert.equal(cableWay({ serial: {} }), 'serial');
    assert.equal(cableWay({ usb: {}, serial: {}, userAgent: 'Mozilla/5.0 (Linux; Android 14)' }), 'usb');
    assert.equal(cableWay({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' }), '');
    assert.equal(cableWay({ userAgent: 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)' }), '');
    assert.equal(cableWay(undefined), '');
});

test('a join nothing answers for its whole minute is told apart from a box that refused (a password) and from one silent at once', async () => {
    const port = { readable: new ReadableStream({ start() {} }), writable: new WritableStream({ write() {} }) };
    const link = cableLink(port, improv, { ms: 50, joinMs: 50 });
    await assert.rejects(link.join('Livebox', 'motdepasse12'), (e) => e.why === 'silent-join' && /did not answer/.test(e.message));
    await assert.rejects(link.who(), (e) => e.why === undefined && /did not answer/.test(e.message));
    await link.close();
});

test('a box that restarts after the join (its cable drops) is a join done, not an error', async () => {
    let end;
    const read = reader();
    const readable = new ReadableStream({ start(c) { end = () => c.close(); } });
    const writable = new WritableStream({ write(bytes) { for (const p of read.push(bytes)) if (result(p.data).cmd === CABLE.JOIN) end(); } });
    const link = cableLink({ readable, writable }, improv, { ms: 50, joinMs: 400 });
    assert.deepEqual(await link.join('Livebox', 'motdepasse12'), { ok: true, restarted: true });
    await link.close();
});

test('a join that ends with the state "provisioned" is not said to be a restart', async () => {
    const box = fakeBox();
    const link = cableLink(box.port, improv);
    assert.deepEqual(await link.join('Livebox', 'motdepasse12'), { ok: true });
    await link.close();
});

/* A port that is opened stays opened until someone closes it: what cannot be put on a link is closed again (26-12). */
test('a link that cannot be made closes the port it was given (the next try never meets « already open »)', async () => {
    const { linkPort } = await import('../web/boxcable.js');
    const { portProblem } = await import('../web/boxone.js');
    let closed = 0;
    const locked = { readable: { getReader() { throw new TypeError('locked to a reader'); } }, writable: new WritableStream(), async close() { closed++; } };
    await assert.rejects(linkPort(locked, async () => improv), /locked/);
    assert.equal(closed, 1, 'the port was closed');
    const noHelper = { readable: new ReadableStream({ start() {} }), writable: new WritableStream(), async close() { closed++; } };
    await assert.rejects(linkPort(noHelper, async () => { throw new Error('no improv'); }), /no improv/);
    assert.equal(closed, 2, 'the port was closed when the helper did not load');
    const ok = { readable: new ReadableStream({ start() {} }), writable: new WritableStream(), async close() { closed++; } };
    const made = await linkPort(ok, async () => improv);
    assert.equal(closed, 2, 'a link made keeps its port open');
    await made.link.close();
    assert.equal(portProblem(Object.assign(new Error('x'), { name: 'InvalidStateError' })), 'busy');
    assert.equal(portProblem(new Error('Failed to open serial port.')), 'busy');
    assert.equal(portProblem(new Error('no device was chosen')), 'none');
    assert.equal(portProblem(Object.assign(new Error('x'), { name: 'NotFoundError' })), 'none');
    assert.equal(portProblem(new Error('the box did not answer')), 'silent');
    assert.equal(portProblem(new Error('whatever')), '');
});

test('a writer that cannot be had lets the reader go (the port can be closed afterwards)', async () => {
    const readable = new ReadableStream({ start() {} });
    const port = { readable, writable: { getWriter() { throw new TypeError('locked to a writer'); } } };
    assert.throws(() => cableLink(port, improv), /locked to a writer/);
    assert.equal(readable.locked, false, 'the reader lock was released');
});

test('a join nothing answers is let go by abandon(): the next try is not queued behind its minute', async () => {
    const port = { readable: new ReadableStream({ start() {} }), writable: new WritableStream({ write() {} }) };
    const link = cableLink(port, improv, { ms: 80, joinMs: 5000 });
    const first = link.join('Livebox', 'motdepasse12');
    const seen = first.then(() => 'ok', (e) => e.message);
    await new Promise((r) => setTimeout(r, 20));
    link.abandon();
    assert.match(await seen, /did not answer/, 'the waiting join ends at once');
    const t0 = Date.now();
    await assert.rejects(link.who(), /did not answer/);
    assert.ok(Date.now() - t0 < 1000, 'the next exchange runs (and times out on its own 80 ms), not after the 5 s of the first');
    await link.close();
});

/* THE BOX'S OWN RESTART AND LOG, AND ITS STATE FIRST (27-12, study of the Wi-Fi norm, gaps 1, 3, 6): the page never sent 0xC6 nor 0xC5
   nor asked 0x02 -- « could not restart it » was the page lacking the command. */
test('over the cable: the box is restarted by its own command (0xC6), the answer said, the cable dropping after it is no error', async () => {
    const box = fakeBox();
    const link = cableLink(box.port, improv);
    assert.deepEqual(await link.restart(), { ok: true });
    assert.deepEqual(box.got.map((g) => g.cmd), [CABLE.RESTART]);
    await link.close();
    /* the cable that drops at once after asking */
    let end; const read = reader();
    const readable = new ReadableStream({ start(c) { end = () => c.close(); } });
    const writable = new WritableStream({ write(bytes) { for (const p of read.push(bytes)) if (result(p.data).cmd === CABLE.RESTART) end(); } });
    const gone = cableLink({ readable, writable }, improv, { ms: 100 });
    assert.deepEqual(await gone.restart(), { ok: true });
    await gone.close();
});

test('over the cable: its log is read (0xC5), the whole or from a line; its state is asked (0x02)', async () => {
    const box = fakeBox();
    const link = cableLink(box.port, improv);
    assert.deepEqual(await link.journal(), [{ line: 'boot: ok', n: 1 }, { line: 'wifi: up', n: 2 }]);
    assert.deepEqual(await link.journal(1), [{ line: 'wifi: up', n: 2 }]);
    assert.equal(await link.state(), STATE.READY);
    await link.close();
});

test('over the cable: a link that is only opened asks the state first (0x02), without waiting for it', async () => {
    const box = fakeBox();
    const link = cableLink(box.port, improv);
    link.kick();
    assert.deepEqual(await link.who(), { id: 'box-1', firmware: '0.1.54', room: 'Salon', wifi: 'no network' });
    assert.deepEqual(box.got.map((g) => g.cmd), [2, CABLE.WHO], 'the state asked, then who');
    await link.close();
});
