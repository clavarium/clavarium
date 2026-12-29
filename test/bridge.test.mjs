import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import WebSocket from 'ws';
import { attachBridge, sameOrigin, CLOSE_ENDED, CLOSE_REVOKED, CLOSE_ASLEEP, CLOSE_AGAIN } from '../server/bridge.mjs';

/* The next piece of terminal output a screen receives (the bridge's own
   words, such as "ready", are text frames and are skipped). */
const nextOutput = (ws) => new Promise((resolve) => {
    const listen = (data, binary) => { if (binary) { ws.off('message', listen); resolve(data.toString()); } };
    ws.on('message', listen);
});

/* A PTY that records what it is told and says what the test wants. */
function fakeTerminals() {
    const made = [];
    const spawn = (name, cols, rows) => {
        const t = { name, cols, rows, written: [], sizes: [], killed: 0, data: () => {}, exit: () => {} };
        made.push(t);
        return {
            write: (x) => t.written.push(x), resize: (c, r) => t.sizes.push([c, r]), kill: () => { t.killed++; },
            onData: (f) => { t.data = f; }, onExit: (f) => { t.exit = f; },
        };
    };
    return { made, spawn };
}

async function bench(t, hooks = {}) {
    const terminals = fakeTerminals();
    const server = createServer();
    const bridge = attachBridge(server, { ...terminals, ...hooks });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const host = `127.0.0.1:${server.address().port}`;
    const open = (query, origin = `http://${host}`, more = {}) => new WebSocket(`ws://${host}/terminal?${query}`, { headers: { origin }, ...more });
    t.after(() => server.close());
    const until = async (cond) => { for (let i = 0; i < 200 && !cond(); i++) await new Promise((r) => setTimeout(r, 10)); assert.ok(cond(), 'condition never became true'); };
    return { terminals, host, open, until, bridge };
}

test('keystrokes go in as they are, output comes out as it is, a resize is obeyed within bounds', async (t) => {
    const b = await bench(t);
    const ws = b.open('c=demo&cols=120&rows=40');
    await once(ws, 'open');
    const term = b.terminals.made[0];
    assert.deepEqual([term.name, term.cols, term.rows], ['demo', 120, 40]);

    ws.send(Buffer.from('ls\r'));
    ws.send(JSON.stringify({ type: 'resize', cols: 90, rows: 30 }));
    ws.send(JSON.stringify({ type: 'resize', cols: 9000, rows: 30 }));
    ws.send('not json');
    await b.until(() => term.sizes.length === 1);
    assert.deepEqual([term.written, term.sizes], [['ls\r'], [[90, 30]]]);

    const received = nextOutput(ws);
    term.data('\x1b[32mhello\x1b[0m');
    assert.equal(await received, '\x1b[32mhello\x1b[0m');

    /* The screen leaves: the terminal stays open for the next one. */
    ws.close();
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(term.killed, 0);
});

test('a screen that comes back finds the terminal as it was, at once, and the tool is asked to redraw', async (t) => {
    const b = await bench(t);
    const first = b.open('c=demo&cols=100&rows=30');
    await once(first, 'open');
    first.close();
    await once(first, 'close');
    const second = b.open('c=demo&cols=90&rows=20');
    /* Listening from the very first frame: "ready" is said at once. */
    const got = [];
    second.on('message', (d, binary) => got.push(binary ? d.toString() : JSON.parse(d.toString()).type));
    await once(second, 'open');
    const term = b.terminals.made[0];
    await b.until(() => term.sizes.length === 2);
    assert.equal(b.terminals.made.length, 1, 'no second terminal was opened');
    assert.deepEqual(term.sizes, [[90, 19], [90, 20]], 'a line short, then right, a moment apart: a full redraw');
    term.data('still here');
    await b.until(() => got.includes('still here'));
    assert.ok(got.includes('ready'), 'the screen is told in words that its terminal is attached');
    second.send(Buffer.from('x'));
    await b.until(() => term.written.includes('x'));
    second.close();
});

test('a channel that drops while the tool still runs is reopened by itself; when the tool has exited, it is not', async (t) => {
    let running = true;
    const b = await bench(t, { onEnded: async () => running });
    const ws = b.open('c=demo');
    await once(ws, 'open');
    b.terminals.made[0].exit();                      /* the channel dropped */
    await b.until(() => b.terminals.made.length === 2);
    assert.equal(ws.readyState, 1, 'the screen was not closed');
    const received = nextOutput(ws);
    b.terminals.made[1].data('back');
    assert.equal(await received, 'back');
    running = false;
    const closed = once(ws, 'close');
    b.terminals.made[1].exit();                      /* the tool exited */
    assert.equal((await closed)[0], CLOSE_ENDED);
    assert.equal(b.terminals.made.length, 2);
});

test('a machine known to run has its terminal opened before any screen asks; a dropped one is closed at once', async (t) => {
    const b = await bench(t);
    await b.bridge.warm('demo');
    assert.equal(b.terminals.made.length, 1);
    const ws = b.open('c=demo');
    await once(ws, 'open');
    await b.until(() => b.terminals.made[0].sizes.length === 2);
    assert.equal(b.terminals.made.length, 1, 'the screen took the one already open');
    b.bridge.drop('demo');
    assert.equal(b.terminals.made[0].killed, 1);
    ws.close();
});

test('a terminal opened before any screen answers tmux\'s start-up questions itself, so tmux does not redraw later under the person; with a screen, the screen answers', async (t) => {
    const b = await bench(t);
    await b.bridge.warm('demo');
    const made = b.terminals.made[0];
    /* What tmux 3.4 asks a terminal when it starts. */
    made.data('\x1b[c\x1b[>c\x1b[>q\x1b]10;?\x1b\\');
    assert.deepEqual(made.written, ['\x1b[?1;2c\x1b[>0;276;0c'], 'answered as xterm.js answers');
    made.data('plain output, no question');
    assert.equal(made.written.length, 1);
    /* A screen is there: it receives the questions and answers for itself.
       Listened to from the very first frame. */
    const ws = b.open('c=demo');
    const got = [];
    ws.on('message', (d, binary) => { if (binary) got.push(d.toString()); });
    await once(ws, 'open');
    await b.until(() => made.sizes.length === 2);
    /* What tmux told the terminal at its start, lost with nobody there, is told to the screen: report your focus. */
    assert.deepEqual(got, ['\x1b[?1004h']);
    made.data('\x1b[c');
    await b.until(() => got.length === 2);
    assert.equal(got[1], '\x1b[c');
    assert.equal(made.written.length, 1, 'the bridge did not answer in its place');
    ws.close();
});

/* Two screens at one terminal, both attached: listened to from the first frame, past the redraw. */
async function two(b) {
    const phone = b.open('c=demo&cols=40&rows=20');
    const phoneGot = [];
    phone.on('message', (d, binary) => { phoneGot.push(binary ? d.toString() : JSON.parse(d.toString())); });
    await once(phone, 'open');
    await b.until(() => phoneGot.some((x) => x?.type === 'ready'));
    const tablet = b.open('c=demo&cols=120&rows=40');
    const tabletGot = [];
    tablet.on('message', (d, binary) => { tabletGot.push(binary ? d.toString() : JSON.parse(d.toString())); });
    await once(tablet, 'open');
    const term = b.terminals.made[0];
    await b.until(() => term.sizes.length === 2);
    return { phone, tablet, phoneGot, tabletGot, term };
}

test('two screens at once (16-12): no take-over, both receive the output, what either types goes in, a newcomer redraws without taking the size', async (t) => {
    const b = await bench(t);
    const { phone, tablet, phoneGot, tabletGot, term } = await two(b);
    assert.equal(b.terminals.made.length, 1, 'one terminal, shared');
    assert.equal(phone.readyState, 1, 'the first screen stays');
    assert.ok(![...phoneGot, ...tabletGot].some((x) => x?.type === 'taken'), 'never told taken');
    assert.ok(tabletGot.some((x) => x?.type === 'ready'));
    assert.deepEqual(term.sizes, [[40, 19], [40, 20]], 'the newcomer only watches: a redraw at the phone\'s size');
    term.data('hello both');
    await b.until(() => phoneGot.includes('hello both') && tabletGot.includes('hello both'));
    phone.send(Buffer.from('a'));
    await b.until(() => term.written.includes('a'));
    tablet.send(Buffer.from('b'));
    await b.until(() => term.written.includes('b'));
    phone.close(); tablet.close();
});

test('the size is the one of the screen that typed last, with a full redraw; a screen\'s own answers are taken from the active one only', async (t) => {
    const b = await bench(t);
    const { phone, tablet, term } = await two(b);
    tablet.send(Buffer.from('x'));
    await b.until(() => term.sizes.length === 4);
    assert.deepEqual(term.sizes.slice(2), [[120, 39], [120, 40]], 'the tablet typed: its size, apart');
    /* The phone answers the terminal's question too: only the active screen's answer goes in. */
    phone.send(Buffer.from('\x1b[?1;2c'));
    tablet.send(Buffer.from('\x1b[?1;2c'));
    await b.until(() => term.written.filter((x) => x === '\x1b[?1;2c').length === 1);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(term.written.filter((x) => x === '\x1b[?1;2c').length, 1);
    phone.send(Buffer.from('y'));
    await b.until(() => term.sizes.length === 6);
    assert.deepEqual(term.sizes.slice(4), [[40, 19], [40, 20]], 'back to the phone\'s');
    /* Typing again on the same screen: no new redraw. A resize is obeyed and makes it the active one. */
    phone.send(Buffer.from('z'));
    tablet.send(JSON.stringify({ type: 'resize', cols: 100, rows: 30 }));
    await b.until(() => term.sizes.length === 7);
    assert.deepEqual(term.sizes[6], [100, 30]);
    phone.close(); tablet.close();
});

test('a screen saying again the size it has takes nothing from the one that typed; a size that changes does (19-12)', async (t) => {
    const b = await bench(t);
    const { phone, tablet, term } = await two(b);
    t.after(() => { phone.close(); tablet.close(); });
    tablet.send(Buffer.from('x'));
    await b.until(() => term.sizes.length === 4);
    /* The phone's page tells its size again (told ready, then a moment later): the tablet keeps the terminal. */
    phone.send(JSON.stringify({ type: 'resize', cols: 40, rows: 20 }));
    phone.send(Buffer.from('\x1b[?6c'));
    tablet.send(Buffer.from('\x1b[?1;2c'));
    await b.until(() => term.written.includes('\x1b[?1;2c'));
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(term.sizes.slice(4), [], 'no resize to the phone\'s size');
    assert.ok(!term.written.includes('\x1b[?6c'), 'the tablet is still the active one: the phone\'s answer is not taken');
    /* Its window really changed (turned on its side): that one takes it. */
    phone.send(JSON.stringify({ type: 'resize', cols: 60, rows: 15 }));
    await b.until(() => term.sizes.length === 5);
    assert.deepEqual(term.sizes[4], [60, 15]);
    /* The active screen saying its own size again: obeyed, as ever. */
    phone.send(JSON.stringify({ type: 'resize', cols: 60, rows: 15 }));
    await b.until(() => term.sizes.length === 6);
});

test('one screen leaving takes only itself away; onLeft is said when the last one leaves', async (t) => {
    const left = [];
    const rejoined = [];
    const b = await bench(t, { onLeft: (name) => left.push(name), onRejoin: (name) => rejoined.push(name) });
    const { phone, tablet, tabletGot, term } = await two(b);
    assert.deepEqual(rejoined, [], 'the second screen is not a new watcher of the machine: it was counted by the first');
    phone.close();
    await once(phone, 'close');
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(left, [], 'the tablet is still there');
    term.data('for the tablet');
    await b.until(() => tabletGot.includes('for the tablet'));
    tablet.send(Buffer.from('q'));
    await b.until(() => term.written.includes('q'));
    tablet.close();
    await b.until(() => left.length === 1);
    assert.deepEqual(left, ['demo']);
    assert.equal(term.killed, 0, 'the terminal stays open');
});

test('a screen whose right is taken back is put out alone; the other one goes on', async (t) => {
    const allowed = new Set(['phone', 'tablet']);
    const b = await bench(t, { gate: (headers) => (allowed.has(headers['x-who']) ? 'someone' : undefined) });
    const at = (who, query) => new WebSocket(`ws://${b.host}/terminal?${query}`, { headers: { origin: `http://${b.host}`, 'x-who': who } });
    const phone = at('phone', 'c=demo&cols=40&rows=20');
    await once(phone, 'open');
    await b.until(() => b.terminals.made.length === 1);
    const tablet = at('tablet', 'c=demo&cols=120&rows=40');
    const tabletGot = [];
    tablet.on('message', (d, binary) => { if (binary) tabletGot.push(d.toString()); });
    await once(tablet, 'open');
    const term = b.terminals.made[0];
    await b.until(() => term.sizes.length === 2);
    allowed.delete('phone');
    const closed = once(phone, 'close');
    b.bridge.recheck();
    assert.equal((await closed)[0], CLOSE_REVOKED);
    assert.equal(tablet.readyState, 1, 'the tablet is not touched');
    tablet.send(Buffer.from('ok'));
    await b.until(() => term.written.includes('ok'));
    term.data('still');
    await b.until(() => tabletGot.includes('still'));
    tablet.close();
});

test('a channel reopened by itself takes every screen along: both still receive, both still type into the new one', async (t) => {
    const b = await bench(t, { onEnded: async () => true });
    const { phone, tablet, phoneGot, tabletGot } = await two(b);
    b.terminals.made[0].exit();
    await b.until(() => b.terminals.made.length === 2);
    const again = b.terminals.made[1];
    again.data('back');
    await b.until(() => phoneGot.includes('back') && tabletGot.includes('back'));
    phone.send(Buffer.from('1')); tablet.send(Buffer.from('2'));
    await b.until(() => again.written.includes('1') && again.written.includes('2'));
    phone.close(); tablet.close();
});

/* THE SCREENS OF A CHANNEL CLOSED (16-12, the owner's tablet: "This is for administrators", too often with two
   screens or a network that blinks): its screens were dropped without a word. */
test('a terminal repaired for one screen (closed, opened again) takes every screen along: both told ready, both receive, both type', async (t) => {
    const b = await bench(t);
    const { phone, tablet, phoneGot, tabletGot } = await two(b);
    const readies = (got) => got.filter((x) => x?.type === 'ready').length;
    const before = [readies(phoneGot), readies(tabletGot)];
    /* What the repair does (main.mjs): its channel dropped, then opened again by the server. */
    b.bridge.drop('demo');
    await b.bridge.warm('demo');
    assert.equal(b.terminals.made.length, 2);
    const again = b.terminals.made[1];
    await b.until(() => readies(phoneGot) > before[0] && readies(tabletGot) > before[1]);
    await b.until(() => again.sizes.length >= 1);
    again.data('repaired');
    await b.until(() => phoneGot.includes('repaired') && tabletGot.includes('repaired'));
    phone.send(Buffer.from('p')); tablet.send(Buffer.from('t'));
    await b.until(() => again.written.includes('p') && again.written.includes('t'));
    assert.equal(phone.readyState, 1); assert.equal(tablet.readyState, 1);
    phone.close(); tablet.close();
});

test('typed while its terminal is being opened again: kept, and written into the new one', async (t) => {
    const b = await bench(t);
    const { phone, tablet } = await two(b);
    b.bridge.drop('demo');
    phone.send(Buffer.from('kept-meanwhile'));
    await new Promise((r) => setTimeout(r, 50));
    await b.bridge.warm('demo');
    await b.until(() => b.terminals.made[1].written.includes('kept-meanwhile'));
    phone.close(); tablet.close();
});

test('two openings at once, the newest kept: the screens of the other are carried to it, never left without a byte', async (t) => {
    const b = await bench(t);
    const { phone, tablet, phoneGot, tabletGot } = await two(b);
    /* Another opening replaces the one there (the newest wins): its screens come along. */
    b.bridge.drop('demo');
    const first = b.bridge.warm('demo'); const second = b.bridge.warm('demo');
    await Promise.all([first, second]);
    const now = b.terminals.made.at(-1);
    now.data('newest');
    await b.until(() => phoneGot.includes('newest') && tabletGot.includes('newest'));
    phone.close(); tablet.close();
});

test('a channel closed and not opened again in time: its screens are closed, to come back by themselves', async (t) => {
    const b = await bench(t, { carryMs: 80 });
    const ws = b.open('c=demo');
    await once(ws, 'open');
    await b.until(() => b.terminals.made.length === 1);
    const closed = once(ws, 'close');
    b.bridge.drop('demo');
    const [code] = await closed;
    assert.equal(code, CLOSE_AGAIN);
});

test('a screen gone without a word (no answer to its ping) is let go alone; the other goes on, and its answers are the ones taken', async (t) => {
    const b = await bench(t, { pingMs: 60 });
    const phone = b.open('c=demo&cols=40&rows=20', undefined, { autoPong: false });
    const phoneGot = []; phone.on('message', (d, binary) => { phoneGot.push(binary ? d.toString() : JSON.parse(d.toString())); });
    await once(phone, 'open');
    await b.until(() => phoneGot.some((x) => x?.type === 'ready'));
    const tablet = b.open('c=demo&cols=120&rows=40');
    const tabletGot = []; tablet.on('message', (d, binary) => { tabletGot.push(binary ? d.toString() : JSON.parse(d.toString())); });
    await once(tablet, 'open');
    await b.until(() => phone.readyState === 3);
    const term = b.terminals.made[0];
    term.data('still here');
    await b.until(() => tabletGot.includes('still here'));
    assert.equal(tablet.readyState, 1, 'the other one goes on');
    /* A terminal's own answer (not typed by hand) from the one still there: taken. */
    tablet.send(Buffer.from('\x1b[I'));
    await b.until(() => term.written.includes('\x1b[I'));
    tablet.close();
});

test('a screen cut for want of a pong is told to onCut, one call each; a screen that answers is not', async (t) => {
    const cut = [];
    const b = await bench(t, { pingMs: 60, onCut: (name) => cut.push(name) });
    const phone = b.open('c=demo&cols=40&rows=20', undefined, { autoPong: false });
    await once(phone, 'open');
    const tablet = b.open('c=demo&cols=120&rows=40');
    await once(tablet, 'open');
    await b.until(() => phone.readyState === 3);
    assert.deepEqual(cut, ['demo']);
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(tablet.readyState, 1);
    assert.deepEqual(cut, ['demo'], 'only the one without a pong');
    tablet.close();
});

test('when the tool exits, the screen is told the session is over', async (t) => {
    const b = await bench(t);
    const ws = b.open('c=demo');
    await once(ws, 'open');
    const closed = once(ws, 'close');
    b.terminals.made[0].exit();
    assert.equal((await closed)[0], CLOSE_ENDED);
});

test('another site, a bad name or another path never reaches a terminal', async (t) => {
    const b = await bench(t);
    for (const [query, origin] of [['c=demo', 'http://evil.example'], ['c=Bad;name', undefined], ['c=', undefined]]) {
        const ws = origin ? b.open(query, origin) : b.open(query);
        /* A refused upgrade ends as an error, a close, or both: either is a refusal. */
        await new Promise((done) => { ws.on('error', done); ws.on('close', done); });
    }
    assert.equal(b.terminals.made.length, 0);
    assert.equal(sameOrigin({ origin: 'https://host.example', host: 'host.example' }), true);
    assert.equal(sameOrigin({ origin: 'https://host.example.evil.example', host: 'host.example' }), false);
    assert.equal(sameOrigin({ host: 'host.example' }), false, 'no Origin header is not a browser we know');
});

test('a line of the server goes down the terminal kept open, Enter apart; not after a screen pressed tmux\'s prefix; and when the terminal closed for its machine\'s sake, it is said when', async (t) => {
    const b = await bench(t);
    assert.equal(await b.bridge.type('demo', 'hello', 0), false, 'no terminal open: the caller uses its other way');
    await b.bridge.warm('demo');
    const started = Date.now();
    assert.equal(await b.bridge.type('demo', 'Read your messages.', 80), true);
    assert.ok(Date.now() - started >= 70, 'Enter waited for');
    assert.deepEqual(b.terminals.made[0].written, ['Read your messages.', '\r'], 'the line, then Enter, apart');
    /* A screen pressed Ctrl-B: what follows may be a tmux command. */
    const ws = b.open('c=demo');
    await once(ws, 'open');
    await b.until(() => b.terminals.made[0].sizes.length === 2);
    ws.send(Buffer.from('\x02'));
    await b.until(() => b.terminals.made[0].written.includes('\x02'));
    assert.equal(await b.bridge.type('demo', 'later', 0), false);
    assert.equal(b.bridge.droppedAt('demo'), undefined);
    b.bridge.drop('demo');
    assert.ok(b.bridge.droppedAt('demo') >= started);
    assert.equal(await b.bridge.type('demo', 'gone', 0), false);
    ws.close();
});

test('one opening at a time: the server\'s warm, a line to type and a screen asked meanwhile all get the SAME terminal; a line\'s Enter goes down whichever is open by then', async (t) => {
    const terminals = fakeTerminals();
    let release;
    const slow = (...args) => new Promise((done) => { release = () => done(terminals.spawn(...args)); });
    const b = await bench(t, { spawn: slow });
    const first = b.bridge.warm('demo');
    const second = b.bridge.warm('demo');
    const ws = b.open('c=demo');
    await once(ws, 'open');
    await new Promise((r) => setTimeout(r, 50));
    release();
    await Promise.all([first, second]);
    await b.until(() => terminals.made[0]?.sizes.length >= 1);
    assert.equal(terminals.made.length, 1, 'opened once, never one closing the other');
    assert.equal(terminals.made[0].killed, 0);
    /* The terminal is replaced while a line waits for its Enter: the Enter goes down the new one, the line is not typed again. */
    const typing = b.bridge.type('demo', 'Read everything.', 60);
    ws.close();
    b.bridge.drop('demo');
    const again = b.bridge.warm('demo');
    release(); await again;
    assert.equal(await typing, true);
    assert.deepEqual([terminals.made[0].written.filter((x) => x !== '\x1b[?1004h'), terminals.made[1].written], [['Read everything.'], ['\r']]);
    /* None open by then: said, for the caller to send the Enter alone. */
    const lost = b.bridge.type('demo', 'One more.', 40);
    b.bridge.drop('demo');
    assert.equal(await lost, 'enter');
});

test('a member at a terminal is put out as soon as its right is taken back: nothing it types after goes in, and it does not wait for its next connection', async (t) => {
    let given = true;
    const b = await bench(t, { gate: () => undefined, memberName: (headers, wanted) => (given && wanted === 'demo' ? 'demo' : undefined) });
    const ws = b.open('c=demo');
    await once(ws, 'open');
    await b.until(() => b.terminals.made.length === 1);
    const term = b.terminals.made[0];
    ws.send(Buffer.from('id\r'));
    await b.until(() => term.written.length === 1);
    /* The owner takes it back: on the next look, out. */
    given = false;
    const closed = once(ws, 'close');
    b.bridge.recheck();
    const [code] = await closed;
    assert.equal(code, CLOSE_REVOKED);
    assert.deepEqual(term.written, ['id\r'], 'nothing more typed');
    /* Taken back, and what it sends before the look is not typed either. */
    given = true;
    const ws2 = b.open('c=demo');
    await once(ws2, 'open');
    await new Promise((r) => setTimeout(r, 50));
    given = false;
    const closed2 = once(ws2, 'close');
    ws2.send(Buffer.from('rm -rf /\r'));
    assert.equal((await closed2)[0], CLOSE_REVOKED);
    assert.ok(!term.written.includes('rm -rf /\r'));
});

test('a page that comes back by itself to a machine put to sleep does not wake it; a person opening it does (16-11)', async (t) => {
    const asleep = new Set(['dozy']);
    const { terminals, open } = await bench(t, { asleep: (name) => asleep.has(name) });
    const back = open('c=dozy&cols=80&rows=24&resume=1');
    const [code] = await once(back, 'close');
    assert.equal(code, CLOSE_ASLEEP);
    assert.equal(terminals.made.length, 0, 'nothing was opened');
    /* A machine that runs: a page coming back takes its terminal as usual. */
    const awake = open('c=busy&cols=80&rows=24&resume=1');
    await once(awake, 'open');
    for (let i = 0; i < 100 && terminals.made.length === 0; i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(terminals.made.length, 1);
    awake.close();
    /* The person asks (no resume): it is opened, which wakes it. */
    const asked = open('c=dozy&cols=80&rows=24');
    await once(asked, 'open');
    for (let i = 0; i < 100 && terminals.made.length < 2; i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(terminals.made.length, 2);
    asked.close();
});

test('an administrator made a member or disabled is put out of its open administrator terminal at once (#419)', async (t) => {
    let admin = true;
    const b = await bench(t, { gate: () => (admin ? 'aunt@example.com' : undefined) });
    const ws = new WebSocket(`ws://${b.host}/terminal?c=demo`, { headers: { origin: `http://${b.host}` } });
    await once(ws, 'open');
    await b.until(() => b.terminals.made.length === 1);
    admin = false;
    const closed = once(ws, 'close');
    b.bridge.recheck();
    assert.equal((await closed)[0], CLOSE_REVOKED);
});
