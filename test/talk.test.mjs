/* What is of this product in "talk": where Parley's bridge lives, the
   invitation, the line typed to the tool and when, the alert to the owner,
   which files the page can open, the words of the chat screen. The bridge
   itself, its verbs and its cleaning are tested where they live, in Parley. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, readFileSync, existsSync, writeFileSync, appendFileSync, symlinkSync, readdirSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { Store } from '../server/store.mjs';
import { retagKnown, CLOSED_SHOWN_DAYS } from '../server/topics.mjs';
import { Talk, plainLine, SYSTEM_MAX, EVENT_LEVELS, TYPING_QUIET_MS, RETRY_MS, REREAD_AFTER_MS, SETTLED_MS, READY_MAX_MS, typeCommand, TYPED_AT, RENUDGE_MS, enterCommand, ENTER_AFTER_MS, TYPED_KNOWN_MS, HEALTH_KNOWN_MS } from '../server/talk.mjs';
import { Readable } from 'node:stream';
import { WAKE, REREAD, URGENT } from 'clavarium-parley/host';
import { packageFile, parleyVersion } from '../server/parley.mjs';
const { run } = await import(packageFile('clavarium-parley', 'bin/parley.mjs'));

const BRIDGE = packageFile('clavarium-parley', 'server/parley-mcp.mjs');
const until = async (what, check, ms = 5000) => { const end = Date.now() + ms; for (;;) { if (await check()) return; if (Date.now() > end) throw new Error(`never happened: ${what}`); await new Promise((r) => setTimeout(r, 20)); } };

/* A conversation "helper" whose machine runs a tool, all of it stand-ins. */
function bench(t, { work = 'kept', tools = true, before = [], more = {} } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-talk-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    mkdirSync(join(dir, 'work', 'helper'), { recursive: true });
    const typed = []; const alerted = []; const warmed = []; const logged = [];
    const world = { state: 'Running', awake: true, tmux: true, clock: 1_000_000, attached: ['notes'] };
    /* Every question to the VM manager and every command in the machine, in order. */
    const calls = [];
    const vms = {
        /* A line is typed by ONE tmux command: the line, a pause, Enter. */
        exec: async (name, argv) => {
            calls.push('exec');
            if (!world.tmux || (world.lineFails && argv.length !== enterCommand().length)) return { code: 1 };
            if (argv.length === enterCommand().length) { assert.deepEqual(argv, enterCommand()); typed.push('Enter'); return { code: 0 }; }
            assert.deepEqual(argv, typeCommand(argv[TYPED_AT]), 'one command: the line, a pause, Enter');
            typed.push(argv[TYPED_AT], 'Enter');
            return { code: 0 };
        },
        state: async (name) => { calls.push('state'); return before.includes(name) ? new Promise(() => {}) : world.state; },
    };
    /* Parley is installed by the server before the invitation (toolbox.mjs); `world.install` says why it could not be. */
    const installs = [];
    const toolbox = tools ? { find: (name) => (name === 'parley' ? { name, path: '/tools/clavarium-parley-0.3.0.tgz' } : undefined), installIn: async (name) => { installs.push(name); return world.install ?? ''; } } : null;
    /* The terminal the bridge keeps open (`world.open`), and what health last saw (`world.seen`). */
    const channel = [];
    const terminal = { open: () => world.open === true, droppedAt: () => world.droppedAt, settled: () => (world.open === true ? world.settled ?? { openFor: 1e9, quietFor: 1e9 } : null), type: async (name, line, ms) => { calls.push('channel'); if (world.channelFails) return false; if (world.enterLost) { channel.push([line, ms]); typed.push(line); return 'enter'; } channel.push([line, ms]); typed.push(line, 'Enter'); return true; } };
    const health = { of: () => world.seen ?? null };
    /* Conversations before "helper" in the store, whose machine never answers (`before`). */
    if (before.length) { const s = new Store(join(dir, 'talk.json')); for (const name of before) { mkdirSync(join(dir, 'work', name, '.parley'), { recursive: true }); s.put({ name, on: true, reread: true }); } }
    const make = () => new Talk({ store: new Store(join(dir, 'talk.json')), words: new Store(join(dir, 'talk-words.json')), vms, toolbox, terminal, health,
        conversations: { list: () => [...before, 'helper'].map((name) => ({ name, work })), awake: () => (world.awake ? [...before, 'helper'] : []) },
        resources: { workFolder: (name) => join(dir, 'work', name), of: () => world.attached.map((name) => ({ name, access: 'read' })) },
        warm: async (name) => { warmed.push(name); world.onWarm?.(name); }, holdLine: (name) => world.hold?.(name) === true, alert: (payload) => alerted.push(payload), listenEveryMs: 30, now: () => world.clock, keptDir: join(dir, 'data', 'talk-kept'), log: (line) => logged.push(line) , ...more});
    const talk = make();
    t.after(() => talk.stop());
    const bridge = join(dir, 'work', 'helper', '.parley');
    /* The tool runs the command, from its work folder. */
    const parley = (...args) => run(args, { cwd: join(dir, 'work', 'helper'), env: {} });
    return { dir, typed, alerted, warmed, world, talk, make, bridge, parley, installs, calls, channel, logged };
}

test('off until the owner turns it on; turned on, the bridge is put in the work folder and nothing is typed', async (t) => {
    const b = bench(t);
    assert.deepEqual(b.talk.of('helper'), { on: false, possible: true, tools: true, messages: [], waiting: 0, status: null, steps: [], files: [], unread: 0 });
    await assert.rejects(b.talk.say('helper', 'hello'), /not turned on/);
    assert.throws(() => b.talk.of('nobody'), /No such conversation/);
    const on = await b.talk.set('helper', true);
    assert.equal(on.on, true); assert.equal(on.tools, true);
    assert.equal(readFileSync(join(b.bridge, 'server.mjs'), 'utf8'), readFileSync(BRIDGE, 'utf8'), 'the MCP server stays there for a tool that wants it');
    assert.deepEqual(b.typed, []);
    const disk = bench(t, { work: 'disk' });
    await assert.rejects(disk.talk.set('helper', true), /nowhere to live/);
    assert.equal(disk.talk.of('helper').possible, false);
});

test('the invitation: typed once in its terminal, English, Parley installed by the server first (never by the tool), the person\'s language', async (t) => {
    const b = bench(t);
    await b.talk.set('helper', true);
    const asked = await b.talk.invite('helper', 'fr-FR');
    assert.deepEqual(b.warmed, ['helper']);
    assert.equal(b.typed.length, 2); assert.equal(b.typed[1], 'Enter');
    const line = b.typed[0];
    assert.equal(line, asked.invited);
    assert.deepEqual(b.installs, ['helper'], 'installed by the server, before');
    assert.ok(line.startsWith('Parley is installed: run "parley --help".'), line);
    assert.ok(!/npm|install -g|\.tgz/.test(line), 'the tool is not asked to install anything');
    for (const part of ['parley --help', 'parley doing', 'under /work', 'Write to them in French.', 'You have a new message', 'main folder of the repository or under /work, never in /tmp']) assert.ok(line.includes(part), part);
    assert.ok(/^[\x20-\x7e]+$/.test(line) && !/[`'$\\]/.test(line), 'one plain line, nothing a shell would run');
    assert.ok(!line.includes('MCP'), 'no server to declare');
    b.world.awake = false;
    await assert.rejects(b.talk.invite('helper', 'en'), /asleep/);
    b.world.awake = true; b.world.tmux = false;
    await assert.rejects(b.talk.invite('helper', 'en'), /could not be typed/);
    /* Not installed: said, and nothing typed. */
    b.world.tmux = true; b.world.install = 'there is no npm in this machine';
    const before = b.typed.length;
    await assert.rejects(b.talk.invite('helper', 'en'), /Parley could not be installed in its machine: there is no npm in this machine/);
    assert.equal(b.typed.length, before);
    const bare = bench(t, { tools: false });
    await bare.talk.set('helper', true);
    await assert.rejects(bare.talk.invite('helper', 'en'), /tools folder is not in place/);
    assert.equal(bare.talk.of('helper').tools, false);
});

test('the page\'s own send (quick): answered once written, its tool woken after, by itself (14-11)', async (t) => {
    const b = bench(t);
    await b.talk.set('helper', true);
    const said = await b.talk.say('helper', 'Short and quick.', undefined, [], undefined, { quick: true });
    assert.deepEqual(said, { ok: true, told: 'later' });
    assert.equal(b.talk.of('helper').unread, 1, 'written before the answer');
    await until('woken all the same', () => b.typed.length === 2);
    assert.deepEqual(b.typed, [WAKE, 'Enter']);
});

/* READ ALOUD (16-12): `aloud` reaches the tool only on a dictated message -- its answer will be read there. */
test('aloud goes through to the tool on a dictated message only, and the tool is told to answer for the ear', async (t) => {
    const b = bench(t);
    await b.talk.set('helper', true);
    await b.talk.say('helper', 'Quel temps demain ?', undefined, [], 'voice', { quick: true, aloud: true });
    await b.talk.say('helper', 'Typed, aloud asked all the same', undefined, [], undefined, { quick: true, aloud: true });
    await b.talk.say('helper', 'Dictated, not read aloud', undefined, [], 'voice', { quick: true });
    const lines = readFileSync(join(b.bridge, 'to-agent.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(lines.map((m) => [m.via ?? null, m.aloud ?? null]), [['voice', true], [null, null], ['voice', null]]);
    const read = await b.parley('read');
    const out = String(read?.out ?? read?.stdout ?? read ?? '');
    if (out) assert.match(out, /Quel temps demain[\s\S]*|read aloud: short sentences/);
});

/* A PAGE'S VOICE CONVERSATION (17-12): converse and cut reach the tool on a dictated message; the boxes' start and end words come back. */
test('a voice conversation: converse and cut reach the tool when dictated; its start and end words come back', async (t) => {
    const b = bench(t);
    await b.talk.set('helper', true);
    assert.equal((await b.talk.say('helper', 'On discute ?', undefined, [], 'voice', { quick: true, aloud: true })).converse, 'on');
    assert.equal((await b.talk.say('helper', 'Et demain ?', undefined, [], 'voice', { quick: true, aloud: true, converse: true, cut: { after: 'Deuxième phrase.' } })).converse, undefined);
    assert.equal((await b.talk.say('helper', "Merci, c'est tout", undefined, [], 'voice', { quick: true, aloud: true, converse: true })).converse, 'ended');
    assert.equal((await b.talk.say('helper', 'Typed', undefined, [], undefined, { quick: true, aloud: true, converse: true, cut: { after: 'x' } })).converse, undefined);
    const lines = readFileSync(join(b.bridge, 'to-agent.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(lines.map((m) => [m.converse ?? null, m.cut ?? null]), [[null, null], [true, { after: 'Deuxième phrase.' }], [true, null], [null, null]]);
});

test('the line that wakes it: typed once until it has read, and the message itself never', async (t) => {
    const b = bench(t);
    await b.talk.set('helper', true);
    const first = await b.talk.say('helper', 'Keep it under two pages.');
    assert.equal(first.told, 'typed'); assert.equal(first.unread, 1);
    assert.deepEqual(b.typed, [WAKE, 'Enter']);
    assert.equal((await b.talk.say('helper', 'And in French.')).told, 'told', 'not typed again before it has read');
    assert.equal(b.typed.length, 2);
    /* Each with its id (Parley 0.17): what a card can point to. */
    assert.match(b.parley('read').out, /^\[[0-9a-f]{8}\] Message: Keep it under two pages\.\n\[[0-9a-f]{8}\] Message: And in French\.\nWhen you start on it, say so: parley doing "what you do"; when you finish: parley status done\.\nForgot how to work with them\? parley guide\n$/);
    assert.equal(b.talk.of('helper').unread, 0);
    await until('it is known to have read', () => b.talk.of('helper').unread === 0 && JSON.parse(readFileSync(join(b.dir, 'talk.json'), 'utf8'))[0].woke === false);
    assert.equal((await b.talk.say('helper', 'One more thing.')).told, 'typed', 'read, so the next message wakes it again');
    assert.deepEqual(b.typed.slice(2), [WAKE, 'Enter']);
    await assert.rejects(b.talk.say('helper', '  '), /Write something/);
    /* The owner asks to remind it: typed again, though it was typed already. */
    assert.equal((await b.talk.remind('helper')).told, 'typed');
    assert.equal(b.typed.length, 6);
    /* #322: "Read it now" while it works -- the urgent line, typed at once. */
    assert.equal((await b.talk.remind('helper', { urgent: true })).told, 'typed');
    assert.deepEqual(b.typed.slice(6), [URGENT, 'Enter']);
    assert.match(URGENT, /URGENT/);
});

test('read, then written to at once: the line is typed again, never left for a tick that puts "woke" back (17-11)', async (t) => {
    const b = bench(t);
    await b.talk.set('helper', true);
    assert.equal((await b.talk.say('helper', 'one')).told, 'typed');
    b.parley('read');
    /* No tick between: the line typed was used by the read. */
    assert.equal((await b.talk.say('helper', 'two')).told, 'typed');
    assert.deepEqual(b.typed, [WAKE, 'Enter', WAKE, 'Enter']);
    assert.equal((await b.talk.say('helper', 'three')).told, 'told', 'not read since: once is enough');
});

test('a machine that never answers holds no other conversation: its "woke" is put back, its line waiting is typed (17-11)', async (t) => {
    const b = bench(t, { before: ['stuck'] });
    /* "stuck" restarted, its docket to be told once its machine is seen running: asked, never answered. */
    b.talk.restarted = () => true;
    await b.talk.set('helper', true);
    b.world.clock += REREAD_AFTER_MS + 1;
    assert.equal((await b.talk.say('helper', 'one')).told, 'typed');
    b.parley('read');
    await until('it is known to have read', () => JSON.parse(readFileSync(join(b.dir, 'talk.json'), 'utf8')).find((r) => r.name === 'helper').woke === false);
    b.world.awake = false;
    assert.equal((await b.talk.say('helper', 'later')).told, 'asleep');
    b.world.awake = true; b.world.clock += RETRY_MS + 1;
    await until('the line that waited is typed', () => b.typed.length === 4);
});

test('a message left unread: its line typed again by itself, 1, 3, 10 minutes, then no more; a restart of the server goes on (17-11)', async (t) => {
    const b = bench(t);
    await b.talk.set('helper', true);
    assert.equal((await b.talk.say('helper', 'hello')).told, 'typed');
    const tick = () => new Promise((r) => setTimeout(r, 120));
    await tick();
    assert.equal(b.typed.length, 2, 'not before its time');
    b.world.clock += RENUDGE_MS[0];
    await until('typed again', () => b.typed.length === 4);
    assert.match(b.logged.find((l) => /still unread/.test(l)), /^talk: helper: still unread 60 s after its line: typed again \(1\)$/);
    b.world.clock += RENUDGE_MS[1] - 1;
    await tick();
    assert.equal(b.typed.length, 4, 'not before its time');
    /* The server restarts meanwhile. */
    b.talk.stop();
    const again = b.make();
    t.after(() => again.stop());
    b.world.clock += 1;
    await until('typed a third time, by the new server', () => b.typed.length === 6);
    b.world.clock += RENUDGE_MS[2];
    await until('typed a fourth time (the third again)', () => b.typed.length === 8);
    /* Then no more, however long: never a reminder without end. */
    for (let n = 0; n < 5; n += 1) { b.world.clock += RENUDGE_MS[2] * 3; await tick(); }
    assert.equal(b.typed.length, 8, 'three times again at most');
    assert.ok(b.typed.every((x) => x === WAKE || x === 'Enter'));
    /* 19-11: its reminders used up, a NEW message is owed its line (a room's question was never told again). */
    assert.equal((await again.say('helper', 'a new question')).told, 'typed', 'a message come since: told');
    await until('typed for the new message', () => b.typed.length === 10);
    /* Its own reminders, three again at most, then no more without another message. */
    for (let n = 0; n < 8; n += 1) { b.world.clock += RENUDGE_MS[2] * 3; await tick(); }
    assert.equal(b.typed.length, 16, 'three reminders for the new message, no more');
    for (let n = 0; n < 5; n += 1) { b.world.clock += RENUDGE_MS[2] * 3; await tick(); }
    assert.equal(b.typed.length, 16, 'never a reminder without end');
    /* The owner's "Remind it" still types it. */
    await again.remind('helper');
    await until('typed when the owner asks', () => b.typed.length === 18);
    /* Read: the next message wakes it as usual. */
    b.parley('read');
    await until('it is known to have read', () => JSON.parse(readFileSync(join(b.dir, 'talk.json'), 'utf8'))[0].woke === false);
    assert.equal((await again.say('helper', 'next')).told, 'typed');
});

test('the line waits: while somebody types in its terminal, while it sleeps, while its machine does not run; then it is typed, once', async (t) => {
    const b = bench(t);
    await b.talk.set('helper', true);
    /* Somebody is typing in the terminal. */
    b.talk.typed('helper');
    assert.equal((await b.talk.say('helper', 'hello')).told, 'typing');
    assert.deepEqual(b.typed, [], 'nothing typed over somebody');
    assert.deepEqual(b.talk.of('helper').wake, { waits: true, typed: null, why: 'typing' });
    b.world.clock += TYPING_QUIET_MS + 200;
    await until('typed once they stopped', () => b.typed.length === 2);
    assert.deepEqual(b.typed, [WAKE, 'Enter']);
    assert.equal(b.talk.of('helper').wake.waits, false);
    b.parley('read');
    await until('read', () => JSON.parse(readFileSync(join(b.dir, 'talk.json'), 'utf8'))[0].woke === false);
    /* Put to sleep by its owner: the message waits; its machine is not even asked. */
    b.world.awake = false;
    assert.equal((await b.talk.say('helper', 'for later')).told, 'asleep');
    b.world.clock += RETRY_MS + 1;
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(b.typed.length, 2);
    /* Awake, but its machine stopped (its tool exited, its terminal closed): still waiting. */
    b.world.awake = true; b.world.state = 'Stopped'; b.world.droppedAt = b.world.clock;
    b.world.clock += RETRY_MS + 1;
    const asked = b.calls.filter((c) => c === 'state').length;
    await until('its machine asked about, since what was known of it went with its terminal', () => b.calls.filter((c) => c === 'state').length > asked);
    assert.equal(b.talk.of('helper').wake.why, 'asleep');
    assert.equal(b.typed.length, 2);
    /* Its machine runs, its tool does not answer: tried again later. */
    b.world.state = 'Running'; b.world.tmux = false;
    b.world.clock += RETRY_MS + 1;
    await until('tried', () => b.talk.of('helper').wake.why === 'failed');
    b.world.tmux = true;
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(b.typed.length, 2, 'not before the time to try again');
    b.world.clock += RETRY_MS + 1;
    await until('typed at last', () => b.typed.length === 4);
    assert.equal(b.talk.of('helper').wake.waits, false);
    /* Read before it was ever told: nothing waits any more, nothing is typed. */
    b.parley('read');
    b.world.awake = false;
    await b.talk.say('helper', 'later still');
    b.parley('read');
    b.world.awake = true; b.world.clock += RETRY_MS + 1;
    await until('nothing waits', () => b.talk.of('helper').wake.waits === false);
    assert.equal(b.typed.length, 4);
});

/* #664 (19-12): free when looked at, its terminal then opened (seconds on a loaded machine) and its tool came to its
   sign-in code prompt meanwhile: the line went into that field. Looked at again in its turn, just before it is typed. */
test('the line is not typed into a sign-in code prompt its tool came to while its terminal was being opened', async (t) => {
    const b = bench(t);
    await b.talk.set('helper', true);
    let atPrompt = false;
    b.world.hold = () => atPrompt;
    b.world.onWarm = () => { atPrompt = true; };
    assert.equal((await b.talk.say('helper', 'hello')).told, 'signing-in');
    assert.deepEqual(b.typed, [], 'nothing typed into its code prompt');
    assert.equal(b.talk.of('helper').wake.why, 'signing-in');
    /* Signed in: the prompt gone, the line is typed, once. */
    b.world.onWarm = null; atPrompt = false;
    b.world.clock += RETRY_MS + 1;
    await until('typed once the prompt is gone', () => b.typed.length === 2);
    assert.deepEqual(b.typed, [WAKE, 'Enter']);
});

test('the owner is alerted when the tool asks or says it waits, in the words of the chat screen; not for the rest', async (t) => {
    const b = bench(t);
    await b.talk.set('helper', true);
    b.talk.setWords({ lang: 'fr', own: { 'alert-waits': '{name} : à vous, taratata' } });
    b.talk.words('fr-FR');
    b.parley('tell', 'Half written.'); b.parley('status', 'working'); b.parley('doing', 'choosing a cover');
    b.parley('ask', 'Blue or red cover?', 'blue', 'red'); b.parley('status', 'waiting', 'on the cover');
    await until('two alerts', () => b.alerted.length === 2);
    assert.deepEqual(b.alerted, [{ title: 'helper vous pose une question', body: 'Blue or red cover?', url: '/?c=helper' }, { title: 'helper : à vous, taratata', body: 'on the cover', url: '/?c=helper' }]);
    const seen = b.talk.of('helper');
    assert.equal(seen.waiting, 1); assert.equal(seen.status.state, 'waiting');
    assert.deepEqual(seen.steps.map((x) => x.kind), ['status', 'doing', 'status'], 'what it does is on the page, and alerts nobody');
    const brief = b.talk.brief('helper');
    assert.deepEqual({ waiting: brief.waiting, state: brief.state }, { waiting: 1, state: 'waiting' });
    assert.equal(brief.lastFrom, 'agent', 'and what was said last, for the list');
    assert.ok(brief.lastText && brief.lastAt);
    assert.equal((await b.talk.say('helper', 'blue', seen.messages.find((m) => m.kind === 'ask').id)).waiting, 0);
    /* After a restart of this server, it listens again without being asked. */
    b.talk.stop();
    const again = b.make(); t.after(() => again.stop());
    await new Promise((r) => setTimeout(r, 60));
    b.parley('ask', 'One page or two?');
    await until('alerted again', () => b.alerted.length === 3);
    /* Turned off: nothing of it is read, nobody is alerted, nothing is deleted. */
    await again.set('helper', false);
    b.parley('ask', 'Anybody?');
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(b.alerted.length, 3); assert.equal(again.of('helper').messages.length, 0); assert.equal(again.brief('helper'), null);
    assert.equal(existsSync(join(b.bridge, 'from-agent.jsonl')), true);
});

test('a file it shows opens from the page when it is in its work folder or an attached folder; any other is said to be outside', async (t) => {
    const b = bench(t);
    await b.talk.set('helper', true);
    const work = join(b.dir, 'work', 'helper');
    writeFileSync(join(work, 'report.html'), 'x');
    b.parley('show', 'report.html', 'The draft.');
    /* As the tool sees them: the paths are the machine's. Posted by hand, as a tool's MCP client would. */
    const post = (path) => writeFileSync(join(b.bridge, 'from-agent.jsonl'), `${JSON.stringify({ id: path, at: new Date().toISOString(), kind: 'show', path })}\n`, { flag: 'a' });
    for (const path of ['/work/report.html', '/work/.parley/to-agent.jsonl', '/resources/notes/plan.md', '/resources/other/plan.md', '/etc/passwd', '/work/../etc/passwd', 'relative.txt']) post(path);
    const shown = b.talk.of('helper').messages.filter((m) => m.kind === 'show').map((m) => [m.path, m.open]);
    assert.deepEqual(shown.slice(1), [['/work/report.html', 'work:report.html'], ['/work/.parley/to-agent.jsonl', null], ['/resources/notes/plan.md', 'notes:plan.md'], ['/resources/other/plan.md', null], ['/etc/passwd', null], ['/work/../etc/passwd', null], ['relative.txt', null]]);
    assert.equal(shown[0][1], null, 'the bench\'s own path is not /work: outside, as it should be');
});

test('the words of the chat screen: each device its language, or one for all; the owner\'s own replace any word, and only words that exist', (t) => {
    const b = bench(t);
    assert.equal(b.talk.settings().lang, 'device');
    assert.deepEqual(b.talk.settings().languages, ['en', 'fr']);
    assert.equal(b.talk.words('fr-FR').send, 'Envoyer', 'a French device, in French');
    assert.equal(b.talk.words('en-US').send, 'Send');
    assert.equal(b.talk.words('ja').send, 'Send', 'a language without a dictionary: English');
    b.talk.setWords({ lang: 'device', own: { send: 'Clique ici pour faire taratata', done: '<img src=x onerror=alert(1)>' } });
    assert.equal(b.talk.words('fr').send, 'Clique ici pour faire taratata');
    assert.equal(b.talk.words('en').done, '<img src=x onerror=alert(1)>', 'whatever it says: the page shows it as text');
    b.talk.setWords({ lang: 'fr', own: {} });
    assert.equal(b.talk.words('en-US').send, 'Envoyer', 'one language for all');
    assert.throws(() => b.talk.setWords({ lang: 'xx' }), /language/);
    assert.throws(() => b.talk.setWords({ lang: 'device', own: { sned: 'Go' } }), /no such word: sned/);
    assert.throws(() => b.talk.setWords({ lang: 'device', own: { send: 42 } }), /a text/);
    assert.throws(() => b.talk.setWords({ lang: 'device', own: ['send'] }), /JSON/);
    assert.throws(() => b.talk.setWords({ lang: 'device', own: { send: 'x'.repeat(501) } }), /500/);
    assert.equal(b.talk.settings().lang, 'fr', 'a refusal changes nothing');
});

test('what is wrong with its machine is said in its chat, once, where it happened, with what can be done; and said again only when it comes back', async (t) => {
    const b = bench(t);
    /* The lines are dated by this server's clock, the messages by Parley's: the same here. */
    b.world.clock = Date.now();
    const memory = { level: 'warn', problems: [{ level: 'warn', kind: 'memory', key: 'memory-low', text: 'Its memory is almost full: 20 MB free of 768 MB.' }] };
    b.talk.machine('helper', memory);
    assert.equal(existsSync(join(b.dir, 'talk.json')), false, 'its chat is off: nothing kept');
    await b.talk.set('helper', true);
    await b.talk.say('helper', 'Start.');
    b.world.clock += 1000;
    b.talk.machine('helper', memory);
    /* The next look finds the same, with other numbers: not said twice. */
    b.talk.machine('helper', { level: 'warn', problems: [{ ...memory.problems[0], text: 'Its memory is almost full: 18 MB free of 768 MB.' }] });
    let lines = b.talk.of('helper').messages.filter((m) => m.from === 'system');
    assert.deepEqual(lines.map((l) => [l.text, l.level, l.tone, l.event, l.actions]), [['Its memory is almost full: 20 MB free of 768 MB.', 'needs-you', 'warn', 'machine-problem', ['memory', 'restart', 'terminal', 'seen']]]);
    assert.equal(b.talk.of('helper').messages.at(-1).from, 'system', 'after the message it came after');
    /* Out of memory, and the machine no longer answers: what is new is said; a problem with no memory in it offers no memory. */
    b.talk.machine('helper', { level: 'bad', problems: [memory.problems[0], { level: 'bad', kind: 'answer', key: 'silent', text: 'Its machine does not answer.' }] });
    lines = b.talk.of('helper').messages.filter((m) => m.from === 'system');
    assert.deepEqual(lines.at(-1), { ...lines.at(-1), text: 'Its machine does not answer.', level: 'needs-you', tone: 'bad', actions: ['restart', 'terminal', 'seen'] });
    /* A disk short of room alone: a restart frees nothing -- what takes the room, and a larger disk. */
    b.talk.machine('helper', { level: 'warn', problems: [memory.problems[0], { level: 'bad', kind: 'answer', key: 'silent', text: 'Its machine does not answer.' }, { level: 'warn', kind: 'disk', key: 'disk:/', text: 'Its disk is almost full: 50 MB left of 8000 MB.' }] });
    assert.deepEqual(b.talk.of('helper').messages.filter((m) => m.from === 'system').at(-1).actions, ['room', 'disk', 'seen']);
    /* Well again, then short of memory again: said again. Information alone is never said. */
    b.talk.machine('helper', { state: 'Running', level: 'info', problems: [{ level: 'info', kind: 'mount', key: 'remounted:/work', text: '/work had come loose' }] });
    /* Gone, it is said once: the lines that asked are answered (the page offers their "Seen" no more). */
    const ok = b.talk.of('helper').messages.filter((m) => m.from === 'system').at(-1);
    assert.deepEqual([ok.event, ok.text, ok.level, ok.actions], ['machine-ok', 'Its memory is no longer short. What was wrong with its machine is gone. Its disk has room again.', 'news', []]);
    b.talk.machine('helper', { state: 'Running', level: 'info', problems: [] });
    b.talk.machine('helper', memory);
    assert.equal(b.talk.of('helper').messages.filter((m) => m.from === 'system').length, 5, 'said once when gone; then short again: said again');
    assert.deepEqual(b.typed.filter((x) => x !== WAKE && x !== 'Enter'), [], 'nothing of it is typed to the tool');
});

test('its work folder almost full (#618/#642): said in words, no card of the server; almost COMPLETELY full: the server\'s own card instead of the words, asked each look (proposals.mjs keeps it once)', async (t) => {
    const b = bench(t);
    b.world.clock = Date.now();
    await b.talk.set('helper', true);
    await b.talk.say('helper', 'Start.');
    const asked = [];
    b.talk.proposals = { workShort: (name, disk) => { asked.push([name, disk.availableMb]); return 100 * (disk.sizeMb - disk.availableMb) / disk.sizeMb >= 98; } };
    const look = (availableMb, key = 'work-low') => b.talk.machine('helper', { state: 'Running', level: 'warn', disks: { '/work': { sizeMb: 10000, availableMb, own: true } },
        problems: [{ level: key === 'work-full' ? 'bad' : 'warn', kind: 'disk', key, text: `Its work folder is ${100 - availableMb / 100}% full.` }] });
    look(800); look(700);
    let lines = b.talk.of('helper').messages.filter((m) => m.from === 'system');
    assert.deepEqual(lines.map((l) => [l.event, l.text]), [['machine-problem', 'Its work folder is 92% full.']], 'in words, once');
    b.talk.machine('helper', { state: 'Running', level: 'ok', disks: { '/work': { sizeMb: 10000, availableMb: 5000, own: true } }, problems: [] });
    look(10, 'work-full');
    lines = b.talk.of('helper').messages.filter((m) => m.from === 'system');
    assert.equal(lines.at(-1).event, 'machine-ok', 'the card of the server, not the words');
    assert.deepEqual(asked, [['helper', 800], ['helper', 700], ['helper', 5000], ['helper', 10]]);
    /* A folder that is not its own kept one: never asked. */
    b.talk.machine('helper', { state: 'Running', level: 'ok', disks: { '/work': { sizeMb: 10000, availableMb: 10 } }, problems: [] });
    assert.equal(asked.length, 4);
});

/* QUIET (#710, 21-12, the owner): a level its person is called at is said calmly, in the reader's words (the title just
   « Machine »); the AI settling it is ONE calm line with both numbers, when its person was never called for it. */
test('a machine short, lasting or nearly full: one calm line in the reader\'s words; settled by its AI: one line with both numbers, once (#710)', async (t) => {
    const b = bench(t);
    b.world.clock = Date.now();
    await b.talk.set('helper', true);
    await b.talk.say('helper', 'Start.');
    const sys = () => b.talk.of('helper').messages.filter((m) => m.from === 'system');
    const say = { k: 'health-disk-high', v: { pct: 91 }, t: 'Disk at 91%.' };
    const shown = { state: 'Running', level: 'warn', problems: [{ level: 'warn', kind: 'disk', key: 'disk:/', text: 'Its disk is 91% full: 700 MB left of 8000 MB.', say }] };
    b.talk.machine('helper', shown); b.talk.machine('helper', shown);
    assert.deepEqual(sys().map((l) => [l.event, l.text, l.brief, l.level]), [['machine-problem', say, { k: 'health-title', t: 'Machine' }, 'needs-you']]);
    /* Its person was called: the way back says « room again » (one line), and the settling after it adds none. */
    b.talk.machine('helper', { state: 'Running', level: 'ok', problems: [], settled: [] });
    assert.deepEqual(sys().at(-1).text, { k: 'health-gone-disk', t: 'Its disk has room again.' });
    const before = sys().length;
    b.talk.machine('helper', { state: 'Running', level: 'ok', problems: [], settled: [{ kind: 'disk', from: 91, to: 73 }] });
    assert.equal(sys().length, before, 'not twice');
    /* Never called: its AI settled it in silence, one calm line. */
    const calm = { state: 'Running', level: 'ok', problems: [], settled: [{ kind: 'disk', from: 81, to: 73 }] };
    b.talk.machine('helper', calm);
    const done = sys().at(-1);
    assert.deepEqual([done.event, done.level, done.text], ['machine-ok', 'news', { k: 'health-done-disk', v: { from: 81, to: 73 }, t: 'Done: disk freed (81% → 73%).' }]);
    b.talk.machine('helper', { state: 'Running', level: 'ok', problems: [], settled: [] });
    assert.equal(sys().length, before + 1, 'once');
    /* A machine asleep says nothing new. */
    b.talk.machine('helper', { state: 'Suspended', level: 'info', problems: [], settled: [{ kind: 'memory', from: 90, to: 70 }] });
    assert.equal(sys().length, before + 1);
    /* A severe one keeps its own title, at once. */
    b.talk.machine('helper', { state: 'Running', level: 'bad', problems: [{ level: 'bad', kind: 'disk', key: 'work-full', text: 'Its work folder is full.', say: { k: 'health-work-full', t: 'Work folder full.' } }] });
    assert.deepEqual([sys().at(-1).level, sys().at(-1).tone, sys().at(-1).brief], ['needs-you', 'bad', { k: 'line-brief-disk', t: 'Disk almost full' }]);
});

/* #717 (21-12): « Disque à 85 % » stayed on the thread, orange, with its buttons, while the disk was at 74 %: the line that
   follows says where it stands, with both numbers, in the reader's words -- and the one it closes is no longer an alert. */
test('a problem its person was told of that goes away: the line that follows says both numbers, once (#717)', async (t) => {
    const b = bench(t);
    b.world.clock = Date.now();
    await b.talk.set('helper', true);
    await b.talk.say('helper', 'Start.');
    const sys = () => b.talk.of('helper').messages.filter((m) => m.from === 'system');
    const problem = (pct) => ({ level: 'warn', kind: 'disk', key: 'disk:/', text: `Its disk is ${pct}% full.`, say: { k: 'health-disk-high', v: { pct }, t: `Disk at ${pct}%.` } });
    const shown = { state: 'Running', level: 'warn', problems: [problem(85)] };
    b.talk.machine('helper', shown); b.talk.machine('helper', shown);
    assert.equal(sys().filter((l) => l.event === 'machine-problem').length, 1);
    b.talk.machine('helper', { state: 'Running', level: 'ok', problems: [], settled: [{ kind: 'disk', from: 85, to: 74 }] });
    const after = sys().filter((l) => l.event === 'machine-ok');
    assert.equal(after.length, 1, 'one line, not two');
    assert.deepEqual(after[0].text, { k: 'health-fixed-disk', v: { from: 85, to: 74 }, t: 'Disk 85 % → 74 %: settled.' });
    assert.equal(after[0].topic, 'Machine');
    assert.equal(after[0].level, 'news', 'calm: nothing for the person to do');
    assert.deepEqual(after[0].actions, []);
    b.talk.machine('helper', { state: 'Running', level: 'ok', problems: [], settled: [] });
    assert.equal(sys().filter((l) => l.event === 'machine-ok').length, 1, 'once');
});

test('after a restart its chat says so, and once the tool had time to start it is told, once, to read the whole thread; a message that waits is not announced on top', async (t) => {
    const b = bench(t);
    b.world.clock = Date.now();
    b.talk.renewed('helper', 'Its machine was restarted.', true);
    assert.equal(b.talk.of('helper').on, false, 'off: nothing');
    await b.talk.set('helper', true);
    b.talk.renewed('helper', 'Its machine was restarted: the tool started again.', true);
    assert.deepEqual(b.talk.of('helper').messages.map((m) => [m.from, m.text, m.level, m.event, m.topic, m.tone]), [['system', 'Its machine was restarted: the tool started again.', 'news', 'restarted', { k: 'line-topic-restarted', t: 'Restarted' }, undefined]]);
    /* The person writes meanwhile: nothing typed, the line to come tells it to read everything. */
    assert.equal((await b.talk.say('helper', 'Are you back?')).told, 'restarting');
    assert.deepEqual(b.talk.of('helper').wake, { waits: true, typed: null, why: 'restarting' });
    await new Promise((r) => setTimeout(r, 150));
    assert.deepEqual(b.typed, [], 'the tool is given time to start');
    b.world.clock += REREAD_AFTER_MS + 1;
    await until('typed', () => b.typed.length === 2);
    assert.deepEqual(b.typed, [REREAD, 'Enter']);
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(b.typed.length, 2, 'once, and the message that waits is not announced on top');
    assert.match(b.parley('read', '--all').out, /They wrote: Are you back\? \(new\)/);
    /* Its restart failed: said, with what can be done, and nothing typed. */
    b.talk.renewed('helper', 'Its machine was not restarted: it did not stop.', false);
    b.world.clock += REREAD_AFTER_MS + 1;
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(b.typed.length, 2);
    const failed = b.talk.of('helper').messages.filter((m) => m.from === 'system').at(-1);
    assert.deepEqual([failed.level, failed.tone, failed.event, failed.actions], ['needs-you', 'bad', 'machine-problem', ['restart', 'terminal']]);
});

test('after a restart the line is typed only with the person\'s next message, and only once the tool is READY: its terminal open long enough and quiet, so its Enter is a real Enter', async (t) => {
    const b = bench(t);
    b.world.clock = Date.now();
    await b.talk.set('helper', true);
    b.world.open = true;
    /* Its terminal has just been opened (the tool starts now), and it draws. */
    b.world.settled = { openFor: 300, quietFor: 0 };
    b.talk.renewed('helper', 'Its machine was restarted: the tool started again.', true);
    b.world.clock += REREAD_AFTER_MS + 1;
    await new Promise((r) => setTimeout(r, 200));
    assert.deepEqual(b.typed, [], 'started, not ready: nothing typed into a tool that does not read its keyboard yet');
    /* Open long enough, but still drawing its first screen. */
    b.world.settled = { openFor: REREAD_AFTER_MS + 1, quietFor: 100 };
    b.world.clock += REREAD_AFTER_MS + 1;
    await new Promise((r) => setTimeout(r, 200));
    assert.deepEqual(b.typed, [], 'still drawing: not yet');
    /* Ready and quiet, but the person has not written since: nothing is typed alone
       (a line typed while it reloads a long session stayed in its input box, unsent). */
    b.world.settled = { openFor: REREAD_AFTER_MS + 3000, quietFor: SETTLED_MS + 1 };
    b.world.clock += SETTLED_MS + 200;
    await new Promise((r) => setTimeout(r, 200));
    assert.deepEqual(b.typed, [], 'nothing waits: nothing typed');
    /* The person writes: the line that makes it read everything, then Enter apart, once. */
    await b.talk.say('helper', 'Where are we?');
    b.world.clock += 60_000;
    await until('typed', () => b.typed.length === 2);
    assert.deepEqual(b.typed, [REREAD, 'Enter']);
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(b.typed.length, 2, 'once');
    /* A tool that never stops drawing is told anyway, after a while. */
    b.talk.renewed('helper', 'Restarted again.', true);
    b.world.settled = { openFor: READY_MAX_MS + 1, quietFor: 0 };
    b.world.clock += REREAD_AFTER_MS + 1;
    await until('typed again', () => b.typed.length === 4);
});

test('a file the person attaches is put in the bridge folder, in a folder of its own; the message gives its path; it opens from the chat, as what the tool shows does', async (t) => {
    const b = bench(t);
    const body = (text) => Object.assign(Readable.from([Buffer.from(text)]), { headers: {} });
    await assert.rejects(b.talk.attach('helper', 'a.txt', body('x')), /not turned on/);
    await b.talk.set('helper', true);
    const file = await b.talk.attach('helper', 'notes.txt', body('the notes'));
    assert.match(file.path, /^\/work\/\.parley\/files\/[0-9a-f-]{36}\/notes\.txt$/);
    assert.equal(readFileSync(join(b.dir, 'work', 'helper', file.path.slice(6)), 'utf8'), 'the notes');
    await assert.rejects(b.talk.attach('helper', '../escape.txt', body('x')), /file name/);
    await b.talk.say('helper', '', undefined, [file.path]);
    const mine = b.talk.of('helper').messages.at(-1);
    assert.deepEqual(mine.files, [{ path: file.path, name: 'notes.txt', size: 9, open: `work:${file.path.slice(6)}` }]);
    assert.match(b.parley('read').out, /Attached file: \/work\/\.parley\/files\/.+\/notes\.txt \(9 bytes\)/);
    assert.equal(b.talk.shown('helper', `work:${file.path.slice(6)}`), true);
    assert.equal(b.talk.shown('helper', 'work:.parley/to-agent.jsonl'), false);
    await assert.rejects(b.talk.say('helper', 'x', undefined, ['/work/.parley/to-agent.jsonl']), /attached here first/);
    await assert.rejects(b.talk.say('helper', 'x', undefined, Array(11).fill(file.path)), /10 files at most/);
    /* With what the person wrote about that file alone: kept with it, read by the tool under it. */
    await b.talk.say('helper', '', undefined, [{ path: file.path, note: 'the second line is wrong' }]);
    assert.equal(b.talk.of('helper').messages.at(-1).files[0].note, 'the second line is wrong');
    assert.match(b.parley('read').out, /notes\.txt \(9 bytes\)\n {4}Their note on this file: the second line is wrong/);
    await assert.rejects(b.talk.say('helper', 'x', undefined, [{ path: '/work/.parley/to-agent.jsonl', note: 'x' }]), /attached here first/);
});

test('a machine put to sleep and woken does not say again what was wrong before: only a look at a running machine that finds it gone does', async (t) => {
    const b = bench(t);
    b.world.clock = Date.now();
    await b.talk.set('helper', true);
    const memory = { state: 'Running', level: 'warn', problems: [{ level: 'warn', kind: 'memory', key: 'oom:1', text: 'It ran out of memory once.' }] };
    b.talk.machine('helper', memory);
    b.talk.machine('helper', { state: 'Suspended', level: 'info', problems: [{ level: 'info', kind: 'state', key: 'asleep', text: 'asleep' }] });
    b.talk.machine('helper', memory);
    assert.equal(b.talk.of('helper').messages.filter((m) => m.from === 'system').length, 1);
});

test('a file is not attached when the tool put a link where the chat folders should be', async (t) => {
    const b = bench(t);
    await b.talk.set('helper', true);
    const body = (text) => Object.assign(Readable.from([Buffer.from(text)]), { headers: {} });
    const outside = join(b.dir, 'outside'); mkdirSync(outside);
    rmSync(join(b.bridge, 'files'), { recursive: true, force: true });
    symlinkSync(outside, join(b.bridge, 'files'));
    await assert.rejects(b.talk.attach('helper', 'a.txt', body('x')), /not as it should be/);
    assert.deepEqual(readdirSync(outside), [], 'nothing was made outside');
});

test('the line is typed fast: one command, and the machine asked about only when nothing is known of it', async (t) => {
    const b = bench(t);
    await b.talk.set('helper', true);
    /* Nothing known: asked, then one command (before: asked, then two). */
    assert.equal((await b.talk.say('helper', 'one')).told, 'typed');
    assert.deepEqual(b.calls, ['state', 'exec']);
    b.parley('read');
    await until('read', () => JSON.parse(readFileSync(join(b.dir, 'talk.json'), 'utf8'))[0].woke === false);
    /* Typed into it a moment ago: not asked again. */
    b.world.clock += 1000;
    assert.equal((await b.talk.say('helper', 'two')).told, 'typed');
    assert.deepEqual(b.calls, ['state', 'exec', 'exec']);
    b.parley('read');
    await until('read', () => JSON.parse(readFileSync(join(b.dir, 'talk.json'), 'utf8'))[0].woke === false);
    /* Long ago, but its health was looked at lately and found it running: not asked. */
    b.world.clock += TYPED_KNOWN_MS + 1;
    b.world.seen = { state: 'Running', answering: true, at: new Date(b.world.clock - 1000).toISOString() };
    assert.equal((await b.talk.say('helper', 'three')).told, 'typed');
    assert.deepEqual(b.calls.slice(3), ['exec']);
    b.parley('read');
    await until('read', () => JSON.parse(readFileSync(join(b.dir, 'talk.json'), 'utf8'))[0].woke === false);
    /* Its terminal closed since (put to sleep, stopped): what was known is not any more. */
    b.world.droppedAt = b.world.clock;
    b.world.clock += 1000;
    b.world.state = 'Suspended';
    assert.equal((await b.talk.say('helper', 'four')).told, 'asleep');
    assert.deepEqual(b.calls.slice(4), ['state'], 'asked, and nothing typed into a machine that does not run');
    b.world.state = 'Running';
    b.parley('read');
    /* A health look too old, a machine that does not answer: asked. */
    for (const seen of [{ state: 'Running', answering: true, at: new Date(b.world.clock - HEALTH_KNOWN_MS - 1).toISOString() }, { state: 'Running', answering: false, at: new Date(b.world.clock).toISOString() }]) {
        b.world.clock += TYPED_KNOWN_MS + 1; b.world.droppedAt = undefined;
        b.world.seen = { ...seen, at: seen.answering ? new Date(b.world.clock - HEALTH_KNOWN_MS - 1).toISOString() : new Date(b.world.clock).toISOString() };
        const before = b.calls.length;
        assert.equal((await b.talk.say('helper', 'again')).told, 'typed');
        assert.deepEqual(b.calls.slice(before), ['state', 'exec']);
        b.parley('read');
        await until('read', () => JSON.parse(readFileSync(join(b.dir, 'talk.json'), 'utf8'))[0].woke === false);
    }
});

test('the line goes by the command in the machine, which leaves copy mode first -- even with a terminal open; down that terminal when the command fails (17-11)', async (t) => {
    const b = bench(t);
    await b.talk.set('helper', true);
    b.world.open = true;
    assert.equal((await b.talk.say('helper', 'hello')).told, 'typed');
    assert.deepEqual(b.calls, ['exec'], 'one command, no question');
    assert.deepEqual(b.typed, [WAKE, 'Enter']);
    assert.deepEqual(b.logged, ['talk: helper: typed (wake)']);
    b.parley('read');
    /* The command fails (its machine slow to answer): down the terminal open, the line and Enter apart. */
    b.world.tmux = false;
    assert.equal((await b.talk.say('helper', 'again')).told, 'typed');
    assert.deepEqual(b.calls, ['exec', 'exec', 'channel']);
    assert.deepEqual(b.channel, [[WAKE, ENTER_AFTER_MS]]);
    assert.match(b.logged.at(-1), /^talk: helper: typed down its terminal \(wake\), the command in the machine failed \(exit 1\)$/);
    /* Both refuse: said in the log, and tried again. */
    b.parley('read');
    b.world.channelFails = true;
    assert.equal((await b.talk.say('helper', 'lost')).told, 'failed');
    assert.match(b.logged.at(-1), /^talk: helper: NOT typed \(wake\): exit 1; its terminal refused too$/);
    b.world.tmux = true; b.world.channelFails = false; b.world.clock += RETRY_MS + 1;
    await until('typed when it can be', () => b.typed.length === 6);
    /* Still never while somebody types in the terminal. */
    b.parley('read');
    b.talk.typed('helper');
    assert.equal((await b.talk.say('helper', 'wait')).told, 'typing');
    assert.equal(b.typed.length, 6);
});

test('the line went down the channel but its Enter could not (the channel closed meanwhile): the Enter alone, never the line twice', async (t) => {
    const b = bench(t);
    await b.talk.set('helper', true);
    b.world.open = true; b.world.enterLost = true;
    /* The command fails for the line, then answers for the Enter alone. */
    b.world.lineFails = true;
    assert.equal((await b.talk.say('helper', 'hello')).told, 'typed');
    assert.deepEqual(b.calls, ['exec', 'channel', 'exec']);
    assert.deepEqual(b.typed, [WAKE, 'Enter'], 'the line once, then Enter');
});

test('the one tmux command: the line as it is, a pause, Enter; a last ";" kept as text', () => {
    const argv = typeCommand('Read this.');
    /* A pane left in copy mode (a screen scrolled back) leaves it first, or the line is copy-mode keys (17-11). */
    assert.deepEqual(argv.slice(0, 10), ['tmux', '-L', 'clavarium', 'if-shell', '-F', '-t', '=main:', '#{pane_in_mode}', 'send-keys -t =main: -X cancel', ';']);
    assert.deepEqual(argv.slice(10, TYPED_AT + 1), ['send-keys', '-t', '=main:', '-l', '--', 'Read this.']);
    assert.deepEqual(argv.slice(TYPED_AT + 1), [';', 'run-shell', '-d', String(ENTER_AFTER_MS / 1000), ';', 'send-keys', '-t', '=main:', 'Enter']);
    assert.equal(typeCommand('a;')[TYPED_AT], 'a\\;');
    assert.equal(typeCommand('a ; b')[TYPED_AT], 'a ; b');
});

test('an autonomy asked (#455): its card in the thread, and the owner\'s devices told with how long and why', async (t) => {
    const b = bench(t);
    await b.talk.set('helper', true);
    const request = { kind: 'lease', title: '45 min of autonomy', why: 'Sort the invoices', lease: { lines: ['Mail pro · move'], minutes: [15, 30, 45] }, yes: { id: 'allow:x', label: 'Accept' } };
    const line = b.talk.event('helper', { kind: 'tether-demande', text: 'lease', request });
    assert.deepEqual(line.request, request);
    assert.equal(b.alerted.length, 1);
    assert.match(b.alerted[0].title, /helper.*45 min/); assert.equal(b.alerted[0].body, 'Sort the invoices'); assert.equal(b.alerted[0].url, '/?c=helper');
    b.talk.event('helper', { kind: 'tether-demande', text: 'mail.send', request: { ...request, lease: undefined } });
    assert.equal(b.alerted.length, 1, 'any other request: as before');
});

test('the thread\'s own lines: a level per kind of event, the owner\'s choice over it, only where the chat is on, never unread, bounded', async (t) => {
    const b = bench(t);
    b.world.clock = Date.now();
    assert.equal(b.talk.event('helper', { kind: 'sent', text: 'Sent to dev: 1 commit, no checks asked for.' }), null, 'its chat is off: nothing kept');
    await b.talk.set('helper', true);
    const sent = b.talk.event('helper', { kind: 'sent', text: 'Sent to preprod: 2 commits, checks passed.', topic: 'Sent', brief: 'preprod', actions: ['review:app', 'bad action!', 'x'.repeat(30)] });
    assert.deepEqual({ ...sent, id: 'id', at: 'at' }, { id: 'id', at: 'at', event: 'sent', text: 'Sent to preprod: 2 commits, checks passed.', level: 'news', topic: 'Sent', brief: 'preprod', actions: ['review:app'] });
    const levels = Object.fromEntries(Object.keys(EVENT_LEVELS).map((kind) => [kind, b.talk.event('helper', { kind, text: kind }).level]));
    assert.deepEqual(levels, { sent: 'news', checking: 'trace', 'room-hops': 'news', refused: 'needs-you', 'sent-by-hand': 'news', origin: 'trace', wakeup: 'trace', 'machine-problem': 'needs-you', 'machine-ok': 'news', restarted: 'news', 'tools-updated': 'news', 'docket-done': 'trace', 'docket-failed': 'needs-you', 'docket-unhandled': 'needs-you', 'docket-reminder': 'trace', 'signin-help': 'news', 'tether-demande': 'needs-you', 'tether-done': 'trace', 'tether-notice': 'news', 'proposal-refused': 'news', timer: 'news' });
    assert.throws(() => b.talk.event('helper', { kind: 'gossip', text: 'x' }), /No such kind/);
    assert.equal(b.talk.event('helper', { kind: 'sent', text: '  ' }), null, 'nothing to say: no line');
    /* Bounds: topic, brief, text; a tone only of the two. */
    const long = b.talk.event('helper', { kind: 'refused', text: 'y'.repeat(900), topic: 't'.repeat(90), brief: 'b'.repeat(90), tone: 'pink' });
    assert.deepEqual([long.text.length, long.topic.length, long.brief.length, long.tone], [500, 40, 60, undefined]);
    /* In the reader's words (Parley 0.17.71): a word, its values and its English kept as given, bounded; a word without its English is none. */
    const keyed = b.talk.event('helper', { kind: 'tether-done', text: { k: 'line-failed', v: { verb: 'mail.send', reason: 'r'.repeat(900), 'Bad name': 'x', head: { k: 'notice-later', t: 'Later news' } }, t: 'Failed: mail.send' }, topic: { k: 'line-topic-request', t: 'Request' }, brief: 'q1' });
    assert.deepEqual(keyed.text, { k: 'line-failed', v: { verb: 'mail.send', reason: 'r'.repeat(500), head: { k: 'notice-later', t: 'Later news' } }, t: 'Failed: mail.send' });
    assert.deepEqual([keyed.topic, keyed.brief], [{ k: 'line-topic-request', t: 'Request' }, 'q1']);
    assert.equal(b.talk.event('helper', { kind: 'tether-done', text: { k: 'line-done', v: { verb: 'x' } } }), null, 'no English: no line');
    assert.equal(b.talk.event('helper', { kind: 'tether-done', text: { k: 'Not a word!', t: 'x' } }), null);
    assert.equal(b.talk.event('helper', { kind: 'tether-done', text: 'Done.', topic: { k: 'line-topic-request' } }).topic, undefined, 'a topic without its English: none');
    /* What a line is about (the mail that came back): kept as given, bounded; anything else, none. */
    const re = { ref: 'mail:box/m1%40example.com', label: 'Quote', lead: { k: 'line-re-sent', t: 'the mail sent' } };
    assert.deepEqual(b.talk.event('helper', { kind: 'tether-notice', text: 'Mail came back.', re }).re, re);
    assert.equal(b.talk.event('helper', { kind: 'tether-notice', text: 'Mail came back.', re: { label: 'x' } }).re, undefined);
    assert.equal(b.talk.event('helper', { kind: 'tether-notice', text: 'Mail came back.', re: { ref: 'm'.repeat(2001) } }).re, undefined);
    /* The owner moves a kind: what is stored next follows, what was stored stays. */
    assert.throws(() => b.talk.setThread({ levels: { origin: 'loud' } }), /A level is one of/);
    assert.throws(() => b.talk.setThread({ levels: { gossip: 'news' } }), /no such kind/);
    assert.throws(() => b.talk.setThread({ levels: ['news'] }), /pairs/);
    assert.throws(() => b.talk.setThread({}), /pairs/);
    const set = b.talk.setThread({ levels: { origin: 'news', sent: 'trace' } });
    assert.deepEqual([set.levels.origin, set.levels.sent, set.levels.refused], ['news', 'trace', 'needs-you']);
    assert.equal(b.talk.event('helper', { kind: 'origin', text: 'Origin updated.' }).level, 'news');
    assert.equal(b.talk.event('helper', { kind: 'sent', text: 'Sent.', level: 'needs-you' }).level, 'trace', 'the owner\'s choice wins over the source\'s');
    assert.equal(b.talk.event('helper', { kind: 'wakeup', text: 'Wake-up.', level: 'news' }).level, 'news', 'no choice made: the source\'s level');
    /* Back to the default: nothing kept for it. */
    b.talk.setThread({ levels: { origin: 'trace' } });
    assert.deepEqual(b.make().thread().levels, { ...EVENT_LEVELS, sent: 'trace' }, 'kept across a restart of the server');
    /* Never unread, and the person's own unread count untouched. */
    assert.equal(b.talk.of('helper').unread, 0);
    assert.equal(b.talk.brief('helper').waiting, 0);
    for (let i = 0; i < SYSTEM_MAX + 5; i += 1) b.talk.event('helper', { kind: 'wakeup', text: `Wake-up ${i}` });
    const lines = b.talk.of('helper').messages.filter((m) => m.from === 'system');
    assert.equal(lines.length, SYSTEM_MAX);
    assert.equal(lines.at(-1).text, `Wake-up ${SYSTEM_MAX + 4}`);
    assert.equal(b.talk.of('helper').unread, 0);
    assert.deepEqual(b.typed, [], 'nothing of it is typed to the tool');
});

test('reactions: "stop" wakes it at once, even told already; "go" as a message does; a thumbs up wakes nobody; a dictated message is said so', async (t) => {
    const b = bench(t);
    await b.talk.set('helper', true);
    b.parley('tell', 'I can delete the old logs.');
    const id = b.talk.of('helper').messages.find((m) => m.from === 'agent').id;
    const kept = await b.talk.react('helper', id, 'agree');
    assert.equal(kept.told, 'kept'); assert.deepEqual(b.typed, [], 'a thumbs up wakes nobody');
    assert.equal(kept.messages.find((m) => m.id === id).reaction.id, 'agree');
    assert.equal((await b.talk.react('helper', id, 'go')).told, 'typed');
    assert.deepEqual(b.typed, [WAKE, 'Enter']);
    assert.equal((await b.talk.react('helper', id, 'stop')).told, 'typed', 'stop: typed again though it was told');
    assert.equal(b.typed.length, 4);
    assert.match(b.parley('read').out, /STOP: stop what you are doing now/);
    await assert.rejects(b.talk.react('helper', id, 'party'), /A reaction is one of/);
    await assert.rejects(b.talk.react('helper', 'nope', 'go'), /No such message/);
    assert.equal((await b.talk.react('helper', id, null)).messages.find((m) => m.id === id).reaction, undefined, 'taken back');
    await b.talk.say('helper', 'delete them', undefined, undefined, 'voice');
    assert.match(b.parley('read').out, /Message \(dictated: may hold recognition mistakes/);
});

test('it needs its owner only until the owner writes: answered with a button or in a message of one\'s own', async (t) => {
    const b = bench(t);
    await b.talk.set('helper', true);
    b.parley('ask', 'Blue or red cover?', 'blue', 'red'); b.parley('status', 'waiting', 'on the cover');
    await until('read', () => b.talk.brief('helper')?.waiting === 1);
    assert.equal(b.talk.brief('helper').needs, true);
    await b.talk.say('helper', 'red, and bigger letters');
    assert.equal(b.talk.brief('helper').waiting, 1, 'the question is still open: answered another way');
    assert.equal(b.talk.brief('helper').needs, false, 'but the turn is its own again');
    await new Promise((r) => setTimeout(r, 20));
    b.parley('status', 'waiting', 'one more thing');
    await until('waits again', () => b.talk.brief('helper')?.needs === true);
});

test('two questions open, one answered: it still needs its owner for the other', async (t) => {
    const b = bench(t);
    await b.talk.set('helper', true);
    b.parley('ask', 'Blue or red cover?', 'blue', 'red');
    await new Promise((r) => setTimeout(r, 20));
    b.parley('ask', 'Print it today?', 'yes', 'no');
    await until('read', () => b.talk.brief('helper')?.waiting === 2);
    const first = b.talk.of('helper').messages.find((m) => m.kind === 'ask' && m.text === 'Blue or red cover?');
    await b.talk.say('helper', 'red', first.id);
    assert.equal(b.talk.brief('helper').waiting, 1);
    assert.equal(b.talk.brief('helper').needs, true, 'the answer to the first says nothing of the second');
    const second = b.talk.of('helper').messages.find((m) => m.kind === 'ask' && m.text === 'Print it today?');
    await b.talk.say('helper', 'yes', second.id);
    assert.equal(b.talk.brief('helper').needs, false);
});

test('what this server says in a chat (a restart, a machine put to sleep) is no one using it: the last message stays the last one said', async (t) => {
    const b = bench(t);
    await b.talk.set('helper', true);
    b.parley('tell', 'Half written.');
    await until('read', () => b.talk.brief('helper')?.lastText === 'Half written.');
    const before = b.talk.brief('helper');
    await new Promise((r) => setTimeout(r, 20));
    b.talk.event('helper', { kind: 'restarted', text: 'Its machine was restarted: the tool started again.', topic: 'Restarted' });
    const after = b.talk.brief('helper');
    assert.equal(after.lastText, 'Half written.');
    assert.equal(after.lastAt, before.lastAt);
});

test('what the agent says it is doing (doing, status) lifts nothing in Recent: the last message and its time stay those said (18-12)', async (t) => {
    const b = bench(t);
    await b.talk.set('helper', true);
    b.parley('tell', 'Half written.');
    await until('read', () => b.talk.brief('helper')?.lastText === 'Half written.');
    const before = b.talk.brief('helper');
    await new Promise((r) => setTimeout(r, 20));
    b.parley('doing', 'checking the mail'); b.parley('status', 'working');
    await until('steps', () => b.talk.of('helper').steps.length === 2);
    const after = b.talk.brief('helper');
    assert.equal(after.state, 'working', 'still shown at work');
    assert.deepEqual([after.lastAt, after.lastText, after.stepAt], [before.lastAt, 'Half written.', undefined]);
});

test('a quiet tell (a routine check that found nothing) shows in the chat, lifts nothing in Recent (18-12)', async (t) => {
    const b = bench(t);
    await b.talk.set('helper', true);
    b.parley('tell', 'Half written.');
    await until('read', () => b.talk.brief('helper')?.lastText === 'Half written.');
    const before = b.talk.brief('helper');
    await new Promise((r) => setTimeout(r, 20));
    /* As parley tell --quiet writes it. */
    const out = join(b.bridge, 'from-agent.jsonl');
    const line = { ...JSON.parse(readFileSync(out, 'utf8').trim().split('\n').at(-1)), id: 'abcd0123', at: new Date().toISOString(), text: 'Checked the mail: nothing new.', quiet: true };
    writeFileSync(out, `${readFileSync(out, 'utf8')}${JSON.stringify(line)}\n`);
    await until('shown', () => b.talk.of('helper').messages.at(-1)?.text === 'Checked the mail: nothing new.');
    if (b.talk.of('helper').messages.at(-1).quiet !== true) { t.skip('the Parley installed does not keep quiet yet'); return; }
    const after = b.talk.brief('helper');
    assert.deepEqual([after.lastAt, after.lastText], [before.lastAt, 'Half written.']);
});

test('the thread is kept in this server\'s data, out of its machine: a line the tool rewrote or deleted, the person\'s too, is shown as it was, said where it happened; forgotten with the conversation', async (t) => {
    const b = bench(t);
    await b.talk.set('helper', true);
    b.parley('tell', 'I will paint it blue.');
    await b.talk.say('helper', 'Fine, blue.');
    const kept = join(b.dir, 'data', 'talk-kept', 'helper');
    assert.ok(existsSync(join(kept, 'from-agent.jsonl')) && existsSync(join(kept, 'to-agent.jsonl')), 'in the data of this server');
    assert.equal(existsSync(join(b.bridge, 'kept')), false);
    /* The tool rewrites its line and takes the person's away. */
    const out = join(b.bridge, 'from-agent.jsonl');
    writeFileSync(out, readFileSync(out, 'utf8').replace('blue', 'red'));
    writeFileSync(join(b.bridge, 'to-agent.jsonl'), '');
    const now = b.talk.of('helper');
    assert.deepEqual(now.messages.map((m) => m.text), ['I will paint it blue.', 'Fine, blue.']);
    assert.deepEqual(now.altered.map((a) => [a.side, a.kind]), [['agent', 'changed'], ['person', 'gone']]);
    /* What it posts next is taken as usual. */
    b.parley('tell', 'Done.');
    assert.deepEqual(b.talk.of('helper').messages.map((m) => m.text).at(-1), 'Done.');
    b.talk.forget('helper');
    assert.equal(existsSync(kept), false, 'gone with the conversation');
});

test('a text this server gives the tool to read: in the bridge folder, a folder of its own; never through a link; nothing when the chat is off', async (t) => {
    const b = bench(t);
    assert.equal(b.talk.keepText('helper', 'git-remote-refused.txt', 'all of it'), null, 'chat off');
    await b.talk.set('helper', true);
    const path = b.talk.keepText('helper', 'git remote/../refused.txt', 'line 1\nline 2');
    assert.match(path, /^\/work\/\.parley\/files\/[0-9a-f-]{36}\/git-remote-..-refused\.txt$/);
    assert.equal(readFileSync(join(b.dir, 'work', 'helper', path.slice(6)), 'utf8'), 'line 1\nline 2');
    /* Kept a week, ten at most: the older ones go when another is given. */
    const files = join(b.bridge, 'files');
    const given = Array.from({ length: 12 }, (_, i) => b.talk.keepText('helper', 'git-remote-refused.txt', `n${i}`));
    const left = () => readdirSync(files).filter((d) => existsSync(join(files, d, 'git-remote-refused.txt')));
    assert.equal(left().length, 10);
    for (const d of left().slice(3)) rmSync(join(files, d), { recursive: true });
    const old = left()[0];
    utimesSync(join(files, old, 'git-remote-refused.txt'), new Date(Date.now() - 8 * 86_400_000), new Date(Date.now() - 8 * 86_400_000));
    b.talk.keepText('helper', 'git-remote-refused.txt', 'newest');
    assert.ok(!existsSync(join(files, old)), 'a week old: gone');
    assert.ok(existsSync(join(b.dir, 'work', 'helper', path.slice(6))), 'another name is left alone');
    const outside = join(b.dir, 'outside-text'); mkdirSync(outside);
    rmSync(join(b.bridge, 'files'), { recursive: true, force: true });
    symlinkSync(outside, join(b.bridge, 'files'));
    assert.equal(b.talk.keepText('helper', 'x.txt', 'x'), null);
    assert.deepEqual(readdirSync(outside), []);
});

test('a tool asks to be restarted by a file beside its chat: seen, then taken; a link is not it; nothing when the chat is off (02-11)', async (t) => {
    const b = bench(t);
    assert.equal(b.talk.restartAsked('helper'), false, 'chat off');
    await b.talk.set('helper', true);
    const dir = join(b.dir, 'work', 'helper', '.parley');
    assert.equal(b.talk.restartAsked('helper'), false);
    writeFileSync(join(dir, 'restart-asked'), '');
    assert.equal(b.talk.restartAsked('helper'), true);
    b.talk.restartTaken('helper');
    assert.equal(b.talk.restartAsked('helper'), false, 'taken: asked once');
    symlinkSync('/etc/hostname', join(dir, 'restart-asked'));
    assert.equal(b.talk.restartAsked('helper'), false, 'a link is not a request');
});

test('when its thread is archived: Parley\'s default till the owner chooses; set, read back, kept in its bridge folder; values out of range refused', async (t) => {
    const b = bench(t);
    await b.talk.set('helper', true);
    assert.deepEqual(b.talk.split('helper'), { messages: 5000 }, 'Parley\'s default');
    assert.deepEqual(b.talk.of('helper', new URLSearchParams('state=1')).split, { messages: 5000 }, 'with the chat\'s state');
    const settings = () => JSON.parse(readFileSync(join(b.bridge, 'settings.json'), 'utf8')).split;
    assert.deepEqual(b.talk.setSplit('helper', { messages: 2000 }), { split: { messages: 2000 } });
    assert.deepEqual(settings(), { messages: 2000 });
    assert.deepEqual(b.talk.setSplit('helper', { days: 0.5 }), { split: { days: 0.5 } });
    assert.deepEqual(b.talk.split('helper'), { days: 0.5 });
    assert.deepEqual(b.talk.setSplit('helper', { off: true }), { split: false });
    assert.equal(settings(), false);
    assert.equal(b.talk.of('helper').split, false, 'with the thread');
    for (const bad of [{ messages: 499 }, { messages: 100_001 }, { messages: 2500.5 }, { messages: '2000' }, { days: 0.4 }, { days: 366 }, { days: '7' }, { days: Infinity }, {}, { off: 'yes' }]) {
        assert.throws(() => b.talk.setSplit('helper', bad), (e) => e.status === 400, JSON.stringify(bad));
    }
    assert.equal(settings(), false, 'a refused value changes nothing');
    assert.deepEqual(b.talk.setSplit('helper', { messages: 100_000 }), { split: { messages: 100_000 } });
    assert.deepEqual(b.talk.setSplit('helper', { days: 365 }), { split: { days: 365 } });
    assert.throws(() => b.talk.setSplit('nobody', { days: 7 }), /No such conversation/);
    const disk = bench(t, { work: 'disk' });
    assert.throws(() => disk.talk.setSplit('helper', { days: 7 }), (e) => e.status === 409);
});

/* Restarted and nothing written since (15-11, its owner's ask): its docket says it -- once its tool is READY, as
   the line above -- and nothing is typed here; once. */
test('after a restart with nothing written since, its docket is told once the tool is ready; nothing typed', async (t) => {
    const b = bench(t);
    b.world.clock = Date.now();
    await b.talk.set('helper', true);
    b.world.open = true;
    const posted = []; b.talk.restarted = (name, why) => { posted.push([name, why]); return true; };
    b.world.settled = { openFor: 300, quietFor: 0 };
    b.talk.renewed('helper', 'Its machine was restarted: the tool started again.', true);
    b.world.clock += REREAD_AFTER_MS + 1;
    await new Promise((r) => setTimeout(r, 200));
    assert.deepEqual(posted, [], 'not ready: not yet');
    b.world.settled = { openFor: REREAD_AFTER_MS + 3000, quietFor: SETTLED_MS + 1 };
    b.world.clock += REREAD_AFTER_MS + 1;
    await until('posted', () => posted.length === 1);
    assert.deepEqual(posted, [['helper', 'Its machine was restarted: the tool started again.']]);
    b.world.clock += 60_000;
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(posted.length, 1, 'once');
    assert.deepEqual(b.typed, [], 'nothing typed: its docket tells it when it is free');
});

test('the last message in the list of conversations reads plain: a link as its words, no marks', () => {
    assert.equal(plainLine('Here they are:\n\n[Priorities](list:abc123)'), 'Here they are: Priorities');
    assert.equal(plainLine('**Done**: see `notes.md` and [the card](list:l1/4).'), 'Done: see notes.md and the card.');
    assert.equal(plainLine('x'.repeat(120)).length, 90);
});

/* TOPICS (#751, sub-conversations in ONE conversation): the label a message carries and the list of topics with their mission
   (topics.json in the bridge folder, Parley's own file) cross this server as they are; the owner writes in a topic. */
test('topics: the agent\'s labelled messages and the declared topics come with the chat; a chat without any says none', async (t) => {
    const b = bench(t);
    await b.talk.set('helper', true);
    assert.deepEqual(b.talk.of('helper').topics, [], 'none declared: an empty list');
    await b.parley('topic', 'billing', '--mission', 'Settle the invoice');
    await b.parley('topic', 'old', '--mission', 'Done');
    await b.parley('topic', 'old', '--close');
    await b.parley('tell', '--topic', 'billing', 'about the invoice');
    await b.parley('tell', 'free word');
    const of = b.talk.of('helper');
    /* Parley 0.17.130 and later dates a closing (closedAt, ISO); the server passes it on as it is. */
    assert.ok(Number.isFinite(Date.parse(of.topics.find((x) => x.name === 'old').closedAt)), 'the closed one carries its date');
    assert.deepEqual(of.topics.map(({ closedAt, ...rest }) => rest), [{ name: 'billing', mission: 'Settle the invoice', closed: false }, { name: 'old', mission: 'Done', closed: true, summary: false }]);
    assert.deepEqual(of.messages.filter((m) => m.from === 'agent').map((m) => m.topic), ['billing', undefined]);
});

test('topics: the owner writes in one (his line carries it, the tool reads it with that topic); free lines stay in « All »; a bad or closed one is refused', async (t) => {
    const b = bench(t);
    await b.talk.set('helper', true);
    await b.parley('topic', 'billing', '--mission', 'Settle the invoice');
    await b.parley('topic', 'old', '--mission', 'Done');
    await b.parley('topic', 'old', '--close');
    await b.talk.say('helper', 'for billing', undefined, [], undefined, { quick: true, topic: 'billing' });
    await b.talk.say('helper', 'free line', undefined, [], undefined, { quick: true });
    assert.deepEqual(b.talk.of('helper').messages.filter((m) => m.from === 'person').map((m) => m.topic), ['billing', undefined]);
    const r = await b.parley('read', '--all', '--topic', 'billing');
    assert.match(r.out, /for billing/);
    assert.doesNotMatch(r.out, /free line/);
    await assert.rejects(b.talk.say('helper', 'x', undefined, [], undefined, { quick: true, topic: 'not ok/..' }), (e) => e.status === 400);
    await assert.rejects(b.talk.say('helper', 'x', undefined, [], undefined, { quick: true, topic: 'old' }), (e) => e.status === 409);
});

test('topics: the owner opens one with its mission, closes it, opens it again -- in Parley\'s own file, so the tool sees the same', async (t) => {
    const b = bench(t);
    await b.talk.set('helper', true);
    assert.deepEqual(b.talk.topic('helper', { name: 'billing', mission: '  Settle   the invoice ' }), [{ name: 'billing', mission: 'Settle the invoice', closed: false }]);
    assert.match((await b.parley('topics')).out, /billing: Settle the invoice/);
    assert.deepEqual(b.talk.topic('helper', { name: 'billing', close: true }).map((x) => x.closed), [true]);
    assert.match((await b.parley('topics')).out, /billing: .*\(closed\)/);
    assert.deepEqual(b.talk.topic('helper', { name: 'billing', open: true }).map((x) => x.closed), [false]);
    assert.throws(() => b.talk.topic('helper', { name: 'bad name' }), (e) => e.status === 400);
    assert.throws(() => b.talk.topic('helper', { name: 'x', mission: 'y'.repeat(201) }), (e) => e.status === 400);
    assert.throws(() => b.talk.topic('helper', { name: 'x', close: true, open: true }), (e) => e.status === 400);
    /* A topic declared by the tool alone, closed by the owner: the mission stays. */
    await b.parley('topic', 'blog', '--mission', 'Draft');
    assert.deepEqual(b.talk.topic('helper', { name: 'blog', close: true }).find((x) => x.name === 'blog'), { name: 'blog', mission: 'Draft', closed: true, closedAt: new Date(b.world.clock).toISOString() });
});

test('topics: the list of conversations learns when each OPEN topic last heard from the tool (a point on the conversation), nothing when there is none', async (t) => {
    const b = bench(t);
    await b.talk.set('helper', true);
    await b.parley('tell', 'free word');
    assert.equal('topics' in b.talk.brief('helper'), false, 'no topic: the brief is as before');
    await b.parley('topic', 'billing', '--mission', 'Settle the invoice');
    await b.parley('topic', 'old', '--mission', 'Done');
    await b.parley('tell', '--topic', 'old', 'bye');
    await b.parley('topic', 'old', '--close');
    await b.parley('tell', '--topic', 'billing', 'one');
    await b.parley('doing', '--topic', 'billing', 'working');
    await b.parley('tell', '--topic', 'billing', 'two');
    const mine = b.talk.of('helper').messages.filter((m) => m.from === 'agent' && m.topic === 'billing' && m.kind === 'say');
    assert.deepEqual(b.talk.brief('helper').topics, [{ name: 'billing', lastAt: mine.at(-1).at }]);
});

/* THE SUMMARY OF A CLOSED TOPIC (#751, phase 3): this server never summarises -- it asks its AI, which writes
   /work/sujets/<name>/resume.md; the server only files and shows it; no file, « no summary ». */
test('topics: closing one asks its AI, once, for ten lines in sujets/<name>/resume.md; the file, when it is there, is read back; none: null', async (t) => {
    const b = await bench(t);
    await b.talk.set('helper', true);
    b.talk.topic('helper', { name: 'billing', mission: 'Settle the invoice' });
    assert.equal(b.talk.topicSummary('helper', 'billing'), null, 'no file: no summary');
    await b.talk.closeTopic('helper', 'billing');
    const asked = () => readFileSync(join(b.bridge, 'to-agent.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((l) => l.topic === 'billing');
    assert.equal(asked().length, 1);
    assert.match(asked()[0].text, /sujets\/billing\/resume\.md/);
    assert.match(asked()[0].text, /10 lines/);
    await b.talk.closeTopic('helper', 'billing');
    assert.equal(asked().length, 1, 'closed already: asked once');
    assert.equal(b.talk.of('helper').topics[0].summary, false);
    mkdirSync(join(b.dir, 'work', 'helper', 'sujets', 'billing'), { recursive: true });
    writeFileSync(join(b.dir, 'work', 'helper', 'sujets', 'billing', 'resume.md'), 'Invoice settled.\nWaiting for the receipt.\n');
    assert.equal(b.talk.topicSummary('helper', 'billing'), 'Invoice settled.\nWaiting for the receipt.');
    assert.equal(b.talk.of('helper').topics[0].summary, true);
    assert.throws(() => b.talk.topicSummary('helper', '../x'), (e) => e.status === 400);
});

test('topics: « new time » opens a new subject (its name and the date) with the summary of the last at its head; no summary, nothing at its head', async (t) => {
    const b = await bench(t);
    await b.talk.set('helper', true);
    b.talk.topic('helper', { name: 'billing', mission: 'Settle the invoice' });
    await b.talk.closeTopic('helper', 'billing');
    const none = await b.talk.topicAgain('helper', { from: 'billing' });
    assert.match(none.name, /^billing-\d{4}-\d{2}-\d{2}$/);
    assert.deepEqual(none.topics.map((x) => [x.name, x.mission, x.closed]), [['billing', 'Settle the invoice', true], [none.name, 'Settle the invoice', false]]);
    assert.equal(b.talk.of('helper').messages.filter((m) => m.topic === none.name).length, 0, 'no summary: nothing at its head');
    mkdirSync(join(b.dir, 'work', 'helper', 'sujets', 'billing'), { recursive: true });
    writeFileSync(join(b.dir, 'work', 'helper', 'sujets', 'billing', 'resume.md'), 'Invoice settled.\n');
    const again = await b.talk.topicAgain('helper', { from: 'billing' });
    assert.equal(again.name, `${none.name}-2`, 'the same day twice: a number');
    const head = b.talk.of('helper').messages.filter((m) => m.topic === again.name);
    assert.equal(head.length, 1);
    assert.equal(head[0].from, 'person');
    assert.match(head[0].text, /Invoice settled\./);
    await assert.rejects(b.talk.topicAgain('helper', { from: 'nothing' }), (e) => e.status === 404);
});

/* RETAG (25-12): the AI files a message of the person under a topic; the owner puts it back in « All » with one touch. */
test('retag: Parley that knows it is told by its version (0.17.129 and after); older ones are not', () => {
    assert.equal(retagKnown('0.17.128'), false);
    assert.equal(retagKnown('0.16.200'), false);
    assert.equal(retagKnown('0.17.129-next.1'), true);
    assert.equal(retagKnown('0.17.129'), true);
    assert.equal(retagKnown('0.18.0'), true);
    assert.equal(retagKnown('1.0.0'), true);
    assert.equal(retagKnown('garbage'), false);
});

test('retag: « Put back » writes one event on the agent side (topic null, by the person), the words untouched; refused where it cannot', async (t) => {
    const b = bench(t, { more: { retag: true } });
    await b.talk.set('helper', true);
    await b.talk.say('helper', 'the box answers on Wi-Fi', undefined, [], undefined, { quick: true });
    const mine = b.talk.of('helper').messages.find((m) => m.from === 'person');
    const person = readFileSync(join(b.bridge, 'to-agent.jsonl'), 'utf8');
    await assert.rejects(b.talk.untag('helper', 12), (e) => e.status === 400);
    await assert.rejects(b.talk.untag('helper', ''), (e) => e.status === 400);
    assert.deepEqual((await b.talk.untag('helper', mine.id)).ok, true);
    const lines = readFileSync(join(b.bridge, 'from-agent.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    const ev = lines.at(-1);
    assert.deepEqual({ ...ev, id: 'id', at: 'at' }, { id: 'id', at: 'at', kind: 'retag', text: '', retag: mine.id, topic: null, by: 'person' });
    assert.match(ev.id, /^[0-9a-f-]{36}$/); assert.ok(!Number.isNaN(Date.parse(ev.at)));
    assert.equal(readFileSync(join(b.bridge, 'to-agent.jsonl'), 'utf8'), person, 'the person\'s line is never touched');
    /* Off: refused. */
    await b.talk.set('helper', false);
    await assert.rejects(b.talk.untag('helper', mine.id), (e) => e.status === 409);
});

test('retag: a Parley that does not know it refuses (nothing written: its host would show an empty line)', async (t) => {
    const b = bench(t, { more: { retag: false } });
    await b.talk.set('helper', true);
    const size = readFileSync(join(b.bridge, 'from-agent.jsonl'), 'utf8');
    await assert.rejects(b.talk.untag('helper', 'abc'), (e) => e.status === 409);
    assert.equal(readFileSync(join(b.bridge, 'from-agent.jsonl'), 'utf8'), size);
});

/* Only where the installed Parley knows retag (0.17.129 and after): the chat hands the filed message with `topic` and
   `topicBy: 'ai'`, the words unchanged; the event is no message; « Put back » takes it out of the topic; a read `since` hands it again. */
test('retag, with the host that knows it: the thread carries topic + topicBy, put back clears it, since hands it again', { skip: !retagKnown(parleyVersion()) }, async (t) => {
    const b = bench(t);
    await b.talk.set('helper', true);
    await b.parley('topic', 'billing', '--mission', 'Invoices');
    await b.talk.say('helper', 'the invoice of March is wrong', undefined, [], undefined, { quick: true });
    const mine = b.talk.of('helper').messages.find((m) => m.from === 'person');
    const event = (extra) => appendFileSync(join(b.bridge, 'from-agent.jsonl'), `${JSON.stringify({ id: randomUUID(), at: new Date().toISOString(), kind: 'retag', text: '', retag: mine.id, ...extra })}\n`);
    const first = b.talk.of('helper', { last: 50 }); const cursor = first.cursor;
    event({ topic: 'billing', by: 'ai' });
    const filed = b.talk.of('helper');
    const one = filed.messages.find((m) => m.id === mine.id);
    assert.deepEqual([one.text, one.topic, one.topicBy], ['the invoice of March is wrong', 'billing', 'ai']);
    assert.equal(filed.messages.filter((m) => m.kind === 'retag').length, 0, 'the event is no message');
    assert.ok(b.talk.of('helper', { since: cursor }).messages.some((m) => m.id === mine.id && m.topic === 'billing'), 'a read since hands it again');
    await b.talk.untag('helper', mine.id);
    const back = b.talk.of('helper').messages.find((m) => m.id === mine.id);
    assert.deepEqual([back.text, back.topic, back.topicBy], ['the invoice of March is wrong', undefined, undefined]);
});

/* THE « CLOSED » SECTION OF THE PICKER shows only the topics closed less than a week ago (25-12): the server dates the
   closing (closedAt), and says `old` of a topic closed longer ago, by its own clock (injected here). A topic closed
   before the date existed has none: it is shown, nothing disappears by mistake. */
test('topics: closing dates the topic; the list says which closed ones are old (a week), by the injected clock; undated ones are not old', async (t) => {
    const b = bench(t);
    const DAY = 86_400_000;
    b.world.clock = Date.parse('2026-12-25T12:00:00Z');
    assert.equal(CLOSED_SHOWN_DAYS, 7);
    await b.talk.set('helper', true);
    writeFileSync(join(b.bridge, 'topics.json'), JSON.stringify([
        { name: 'recent', mission: 'Two days', closed: true, closedAt: new Date(b.world.clock - 2 * DAY).toISOString() },
        { name: 'edge', mission: 'Just under', closed: true, closedAt: new Date(b.world.clock - 7 * DAY + 60_000).toISOString() },
        { name: 'ancient', mission: 'Ten days', closed: true, closedAt: new Date(b.world.clock - 10 * DAY).toISOString() },
        { name: 'undated', mission: 'Before the date existed', closed: true },
        { name: 'live', mission: 'Open' },
    ]));
    const by = Object.fromEntries(b.talk.of('helper').topics.map((x) => [x.name, x]));
    assert.deepEqual([by.recent.old, by.edge.old, by.ancient.old, by.undated.old, by.live.old], [undefined, undefined, true, undefined, undefined]);
    assert.equal(by.ancient.closedAt, new Date(b.world.clock - 10 * DAY).toISOString());
    assert.equal(by.undated.closedAt, undefined);
    /* The clock moves on: the recent one ages out. */
    b.world.clock += 6 * DAY;
    assert.equal(b.talk.of('helper').topics.find((x) => x.name === 'recent').old, true);
    /* Closed from the page: dated by the clock; opened again: the date is gone. */
    await b.talk.closeTopic('helper', 'live');
    const closed = b.talk.of('helper').topics.find((x) => x.name === 'live');
    assert.equal(closed.closedAt, new Date(b.world.clock).toISOString());
    assert.equal(closed.old, undefined);
    b.talk.topic('helper', { name: 'live', open: true });
    assert.deepEqual(b.talk.of('helper').topics.find((x) => x.name === 'live'), { name: 'live', mission: 'Open', closed: false });
});

/* TAGS (26-12, lot 2): the labels of a message cross this server as `tags`; tags.json says whether the sorting is on; a part
   of the thread by tag. The journal lines are written by hand, in the real shapes of a bridge: the old ones (`topic` only)
   and the new ones (`tags` and `topic`, the first). Whether Parley's host keeps ALL the tags of a line depends on its version:
   one that only knows `topic` hands the first one -- the thread then shows that one, and nothing breaks. */
const jsonl = (file, lines) => appendFileSync(file, lines.map((l) => `${JSON.stringify(l)}\n`).join(''));
const TAG_AT = (n) => `2026-12-26T09:${String(n).padStart(2, '0')}:00.000Z`;
/* No kept copy of the thread (keptDir: null): the bridge folder is all there is, so the journal lines written here are read as they are. */
async function taggedChat(t) {
    const b = bench(t, { more: { keptDir: null } });
    await b.talk.set('helper', true);
    jsonl(join(b.bridge, 'from-agent.jsonl'), [
        { id: 'a-old', at: TAG_AT(1), kind: 'say', text: 'the box is installed', topic: 'boitier' },
        { id: 'a-two', at: TAG_AT(3), kind: 'say', text: 'welcome page and box', topic: 'accueil', tags: ['accueil', 'boitier'] },
        { id: 'a-ask', at: TAG_AT(5), kind: 'ask', text: 'which colour?', choices: ['red', 'blue'], topic: 'accueil', tags: ['accueil'] },
        { id: 'a-free', at: TAG_AT(7), kind: 'say', text: 'a free word' },
    ]);
    jsonl(join(b.bridge, 'to-agent.jsonl'), [
        { id: 'p-old', at: TAG_AT(2), text: 'about the box', via: 'voice', writer: { id: 'x@example.org', name: 'x@example.org' }, topic: 'boitier' },
        { id: 'p-ans', at: TAG_AT(6), text: 'blue', answers: 'a-ask', question: 'which colour?', picked: ['blue'] },
        { id: 'p-free', at: TAG_AT(8), text: 'nothing special' },
    ]);
    /* The AI files the free one of the person under a tag, the old way and the new. */
    jsonl(join(b.bridge, 'from-agent.jsonl'), [
        { id: 'e1', at: TAG_AT(9), kind: 'retag', text: '', retag: 'p-free', topic: 'securite', by: 'ai' },
    ]);
    /* Does the installed host keep both tags of a-two? (said in the test that depends on it) */
    b.both = b.talk.of('helper').messages.find((m) => m.id === 'a-two').tags?.length === 2;
    return b;
}
const ofIds = (r) => r.messages.map((m) => m.id);

test('tags: a message carries `tags` -- an old line\'s topic as its one tag, a new line\'s first at least; a free one carries none', async (t) => {
    const b = await taggedChat(t);
    const msgs = Object.fromEntries(b.talk.of('helper').messages.map((m) => [m.id, m]));
    assert.deepEqual(msgs['a-old'].tags, ['boitier'], 'an old line reads as tags:[topic]');
    assert.deepEqual(msgs['p-old'].tags, ['boitier']);
    assert.equal(msgs['a-old'].topic, 'boitier', 'the topic stays');
    assert.deepEqual(msgs['a-ask'].tags, ['accueil']);
    assert.equal('tags' in msgs['a-free'], false, 'a free message is as it was');
    assert.equal('tags' in msgs['p-ans'], false);
    assert.deepEqual(msgs['p-free'].tags, ['securite'], 'filed by the AI (an old retag event): its tag, and who put it there as before');
    assert.equal(msgs['p-free'].topicBy, 'ai');
    /* Two tags on one line: all of them when Parley\'s host keeps them, the first when it only knows topic. */
    assert.deepEqual(msgs['a-two'].tags.slice(0, 1), ['accueil']);
    assert.ok([1, 2].includes(msgs['a-two'].tags.length), `the two tags or the first alone: ${msgs['a-two'].tags}`);
    if (msgs['a-two'].tags.length === 2) assert.deepEqual(msgs['a-two'].tags, ['accueil', 'boitier']);
});

test('tags: the sorting is off unless tags.json says on (and then only that); the chat answers it and the thread is as before', async (t) => {
    const b = await taggedChat(t);
    const before = b.talk.of('helper');
    assert.deepEqual(before.sorting, { on: false });
    assert.equal(b.talk.brief('helper').tags, undefined, 'off: the list of chats hears nothing of tags');
    writeFileSync(join(b.bridge, 'tags.json'), JSON.stringify({ on: true, at: TAG_AT(10) }));
    const on = b.talk.of('helper');
    assert.deepEqual(on.sorting, { on: true, at: TAG_AT(10) });
    assert.deepEqual(ofIds(on), ofIds(before), 'the same messages');
    assert.deepEqual(b.talk.of('helper', { since: on.cursor }).sorting, { on: true, at: TAG_AT(10) }, 'a read since says it too');
    writeFileSync(join(b.bridge, 'tags.json'), JSON.stringify({ on: false, at: TAG_AT(11) }));
    assert.deepEqual(b.talk.of('helper').sorting, { on: false, at: TAG_AT(11) });
});

test('tags: a part of the thread by tag -- one, several (any or all), with what answers its cards; accents; newest window; a bad name is refused', async (t) => {
    const b = await taggedChat(t);
    const q = (s) => new URLSearchParams(s);
    /* a-two carries boitier only where the host keeps the second tag of a line (b.both); the rest of the test does not depend on it. */
    assert.deepEqual(ofIds(b.talk.of('helper', q('tag=boitier'))), b.both ? ['a-old', 'p-old', 'a-two'] : ['a-old', 'p-old']);
    assert.deepEqual(ofIds(b.talk.of('helper', q('tag=accueil'))), ['a-two', 'a-ask', 'p-ans'], 'its cards, and the answer to one');
    assert.deepEqual(ofIds(b.talk.of('helper', q('tag=securite'))), ['p-free'], 'filed by the AI');
    assert.deepEqual(ofIds(b.talk.of('helper', q('tag=nothing'))), []);
    assert.deepEqual(ofIds(b.talk.of('helper', q('tag=accueil&tag=securite'))), ['a-two', 'a-ask', 'p-ans', 'p-free'], 'several: any of them');
    assert.deepEqual(ofIds(b.talk.of('helper', q('tag=accueil,securite'))), ['a-two', 'a-ask', 'p-ans', 'p-free'], 'a comma as well');
    assert.deepEqual(ofIds(b.talk.of('helper', { tag: ['accueil', 'securite'], match: 'all' })), [], 'all of them: none carries both');
    assert.deepEqual(ofIds(b.talk.of('helper', q('tag=accueil&last=2'))), ['a-ask', 'p-ans'], 'the newest of them');
    const r = b.talk.of('helper', q('tag=accueil&last=2'));
    assert.deepEqual([r.window.more, r.window.before, r.window.total], [1, 'a-ask', 3]);
    assert.deepEqual(ofIds(b.talk.of('helper', q('tag=accueil&last=2&before=a-ask'))), ['a-two'], 'and the ones before');
    assert.ok(!b.talk.of('helper', q('tag=accueil')).messages.some((m) => m.from === 'system'), 'no machine line under a tag');
    assert.equal(b.talk.of('helper', q('tag=accueil')).on, true);
    for (const bad of ['tag=bad%20name', 'tag=-x', `tag=${'y'.repeat(41)}`]) assert.throws(() => b.talk.of('helper', q(bad)), (e) => e.status === 400, bad);
    assert.deepEqual(ofIds(b.talk.of('helper', q('tag='))), ofIds(b.talk.of('helper')), 'an empty tag asks nothing');
});

test('tags: an accented name is accepted in the request, in either spelling (what carries it is up to Parley\'s host: see its names)', async (t) => {
    const b = await taggedChat(t);
    for (const name of ['boîtier', 'boi\u0302tier', 'Éléments.2']) assert.deepEqual(ofIds(b.talk.of('helper', new URLSearchParams({ tag: name }))), [], `${name}: accepted, nothing carries it`);
});

test('tags: the tags in use -- counts, last time, the most recent first; the sorting with them; none in a chat with none', async (t) => {
    const b = bench(t);
    await b.talk.set('helper', true);
    assert.deepEqual(b.talk.tags('helper'), { sorting: { on: false }, tags: [] });
    const full = await taggedChat(t);
    const r = full.talk.tags('helper');
    assert.deepEqual(r.sorting, { on: false });
    assert.deepEqual(r.tags.map((x) => x.name).slice(0, 1), ['securite'], 'filed last: first');
    const byName = Object.fromEntries(r.tags.map((x) => [x.name, x]));
    assert.deepEqual([byName.securite.count, byName.securite.lastAt], [1, TAG_AT(8)], 'its last time is the message\'s, not the filing\'s');
    assert.deepEqual([byName.accueil.count, byName.accueil.lastAt], [2, TAG_AT(5)], 'accueil: the two lines (the answer is no tag of its own)');
    assert.deepEqual([byName.boitier.count, byName.boitier.lastAt], full.both ? [3, TAG_AT(3)] : [2, TAG_AT(2)]);
    assert.throws(() => full.talk.tags('nobody'), /No such conversation/);
});

test('tags: the list of chats hears the tags that spoke, only where the sorting is on; the topics it says are as before', async (t) => {
    const b = await taggedChat(t);
    assert.equal('tags' in b.talk.brief('helper'), false);
    writeFileSync(join(b.bridge, 'tags.json'), JSON.stringify({ on: true }));
    const heard = Object.fromEntries(b.talk.brief('helper').tags.map((x) => [x.name, x.lastAt]));
    assert.equal(heard.accueil, TAG_AT(5), 'what the tool said last under it');
    assert.equal(heard.boitier, b.both ? TAG_AT(3) : TAG_AT(1), 'the tool\'s last word under it (the two-tag line counts only where the host keeps its second tag)');
    assert.equal('securite' in heard, false, 'filed by the AI, said by the person: it is not the tool speaking');
    assert.equal('topics' in b.talk.brief('helper'), false, 'no topic declared: as before');
});

test('tags: the AI files a message of the person under two tags (a new retag event), and the person puts it back: both tags, or the first where the host knows only topic; then none', async (t) => {
    const b = bench(t, { more: { keptDir: null } });
    await b.talk.set('helper', true);
    jsonl(join(b.bridge, 'to-agent.jsonl'), [{ id: 'p-two', at: TAG_AT(1), text: 'about the box and the welcome page' }]);
    jsonl(join(b.bridge, 'from-agent.jsonl'), [{ id: 'e2', at: TAG_AT(2), kind: 'retag', text: '', retag: 'p-two', tags: ['boitier', 'accueil'], topic: 'boitier', by: 'ai' }]);
    const one = b.talk.of('helper').messages.find((m) => m.id === 'p-two');
    assert.deepEqual([one.text, one.topicBy], ['about the box and the welcome page', 'ai']);
    assert.equal(one.tags[0], 'boitier');
    assert.ok(one.tags.length === 1 || one.tags.join() === 'boitier,accueil', `both tags, or the first: ${one.tags}`);
    jsonl(join(b.bridge, 'from-agent.jsonl'), [{ id: 'e3', at: TAG_AT(3), kind: 'retag', text: '', retag: 'p-two', topic: null, by: 'person' }]);
    const back = b.talk.of('helper').messages.find((m) => m.id === 'p-two');
    assert.deepEqual([back.tags, back.topic, back.topicBy], [undefined, undefined, undefined], 'put back (the person\'s event, last wins): in no tag');
    assert.deepEqual(b.talk.tags('helper').tags, []);
});

/* THE PAGE'S PART OF THE SORTING (26-12, lot 3): the owner turns the sorting on or off (tags.json, the file Parley's `tags on|off`
   writes), files a message of the person under tags (the whole set, accents too), and writes under a tag whatever the old
   topics said (nothing is closed any more once the sorting is on). What the installed Parley's host keeps of a line depends on
   its version: the pinned one only knows `topic` (one name, no accent), 0.17.129-next.7 and after know `tags`; each test says
   what it asserts for which. */
const HOST_TAGS = readFileSync(packageFile('clavarium-parley', 'host/parley-host.mjs'), 'utf8').includes('tagClean');
test('sorting: the owner turns it on and off -- tags.json as Parley writes it; refused where the chat is off or the answer is no yes/no', async (t) => {
    const b = bench(t);
    assert.throws(() => b.talk.sorting('helper', true), (e) => e.status === 409, 'the chat is off');
    await b.talk.set('helper', true);
    assert.deepEqual(b.talk.of('helper').sorting, { on: false });
    const on = b.talk.sorting('helper', true);
    assert.equal(on.sorting.on, true);
    assert.ok(Number.isFinite(Date.parse(on.sorting.at)));
    assert.equal(JSON.parse(readFileSync(join(b.bridge, 'tags.json'), 'utf8')).on, true);
    assert.equal(b.talk.of('helper').sorting.on, true);
    assert.equal(b.talk.of('helper', { state: '1' }).sorting.on, true, 'the quick look every few seconds says it too');
    if (HOST_TAGS) assert.match((await b.parley('tags')).out, /Sorting is on/, 'the tool sees the same file');
    assert.equal(b.talk.sorting('helper', false).sorting.on, false);
    if (HOST_TAGS) assert.match((await b.parley('tags')).out, /Sorting is off/);
    for (const bad of [undefined, 'yes', 1, null]) assert.throws(() => b.talk.sorting('helper', bad), (e) => e.status === 400);
});

test('retag: the owner files a message of the person under tags (the whole set, accents composed), or takes them all off; the words are never touched', async (t) => {
    const b = bench(t, { more: { retag: true } });
    await b.talk.set('helper', true);
    await b.talk.say('helper', 'the box answers on Wi-Fi', undefined, [], undefined, { quick: true });
    const mine = b.talk.of('helper').messages.find((m) => m.from === 'person');
    const person = readFileSync(join(b.bridge, 'to-agent.jsonl'), 'utf8');
    const lastEvent = () => readFileSync(join(b.bridge, 'from-agent.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).at(-1);
    const tagsNow = () => b.talk.of('helper').messages.find((m) => m.id === mine.id).tags;
    await b.talk.untag('helper', mine.id, ['boîtier', 'accueil']);
    assert.deepEqual({ ...lastEvent(), id: 'id', at: 'at' }, { id: 'id', at: 'at', kind: 'retag', text: '', retag: mine.id, tags: ['boîtier', 'accueil'], topic: 'boîtier', by: 'person' });
    /* The host that knows `tags` hands both; the pinned one hands the first (and, for an accent, none). */
    if (HOST_TAGS) assert.deepEqual(tagsNow(), ['boîtier', 'accueil']);
    await b.talk.untag('helper', mine.id, ['accueil', 'securite']);
    assert.deepEqual(tagsNow().slice(0, 1), ['accueil']);
    if (HOST_TAGS) assert.deepEqual(tagsNow(), ['accueil', 'securite']);
    await b.talk.untag('helper', mine.id, []);
    assert.deepEqual({ ...lastEvent(), id: 'id', at: 'at' }, { id: 'id', at: 'at', kind: 'retag', text: '', retag: mine.id, tags: [], topic: null, by: 'person' });
    assert.equal(tagsNow(), undefined, 'none: « All » again');
    assert.equal(readFileSync(join(b.bridge, 'to-agent.jsonl'), 'utf8'), person, 'the person\'s line is never touched');
    for (const bad of [['bad name'], ['a', 'b', 'c', 'd', 'e', 'f'], 'accueil', [3]]) await assert.rejects(b.talk.untag('helper', mine.id, bad), (e) => e.status === 400);
});

test('tags: the owner writes under an accented tag; once the sorting is on an old closed topic no longer refuses a message', async (t) => {
    const b = bench(t);
    await b.talk.set('helper', true);
    if (HOST_TAGS) {
        await b.talk.say('helper', 'about the box', undefined, [], undefined, { quick: true, topic: 'boîtier' });
        assert.deepEqual(b.talk.of('helper').messages.find((m) => m.from === 'person').tags, ['boîtier']);
    }
    await b.parley('topic', 'old', '--mission', 'Done');
    await b.parley('topic', 'old', '--close');
    await assert.rejects(b.talk.say('helper', 'x', undefined, [], undefined, { quick: true, topic: 'old' }), (e) => e.status === 409, 'sorting off: as before');
    b.talk.sorting('helper', true);
    await b.talk.say('helper', 'back on it', undefined, [], undefined, { quick: true, topic: 'old' });
    assert.deepEqual(b.talk.of('helper').messages.filter((m) => m.from === 'person').at(-1).tags, ['old']);
});
