/* A VOICE BOX'S LOG (#707): the `log` messages of the firmware kept in memory (a ring of 400 lines per box, nothing
   twice, nothing on disk), made safe again here (masked, bounded, no control characters), asked of the box when the
   owner opens the tab or presses Refresh, and read by its AI through the same target as the box's other verbs. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { readdirSync, readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Boxes, handleBoxes, voiceboxConnector } from '../server/boxes.mjs';
import { cleanLine, BoxJournals, LOG_LINES, LOG_LINE_MAX } from '../server/boxjournal.mjs';
import { SETTINGS_WORDS_FR } from '../server/settingswords.mjs';

class MemoryFile { #v; constructor(v) { this.#v = v; } get() { return structuredClone(this.#v); } set(v) { this.#v = structuredClone(v); } }
class FakeSocket extends EventEmitter {
    readyState = 1; sent = []; answer = null;
    send(data) { const m = typeof data === 'string' ? JSON.parse(data) : null; this.sent.push(m); if (m && this.answer) setImmediate(() => this.answer(m)); }
    close() { this.readyState = 3; this.emit('close'); }
    box(o) { this.emit('message', Buffer.from(JSON.stringify(o)), false); }
}
const make = (over = {}) => new Boxes({ file: new MemoryFile([]), exists: () => true, hear: async () => '', say: async () => {}, speak: async () => Buffer.alloc(16), ...over });
const online = async (boxes, name = 'Salon') => {
    const b = boxes.pair({ code: boxes.code('home', name).code, firmware: '0.1.54' });
    const s = new FakeSocket(); boxes.accept(s, boxes.byKey(b.key));
    s.box({ t: 'hello', firmware: '0.1.54', volume: 50, muted: false });
    await new Promise((r) => setImmediate(r));
    return { b, s };
};
const call = async (boxes, path, body = {}) => {
    const request = Object.assign(Readable.from([JSON.stringify(body)]), { method: 'POST', url: path, headers: {} });
    let status; let out = '';
    await handleBoxes(request, { writeHead(s) { status = s; return this; }, end(x) { out = x; } }, boxes, () => true);
    return { status, body: JSON.parse(out) };
};

test('a line is made safe: control characters neutralised, 300 characters at most, the value after a secret word hidden again', () => {
    assert.equal(cleanLine('a\u0000b\u001b[31mc\r\nd\u0085e'), 'a b [31mc d e');
    assert.equal(cleanLine('x'.repeat(1000)).length, LOG_LINE_MAX);
    assert.equal(cleanLine(42), '');
    for (const word of ['password', 'pass', 'pwd', 'psk', 'key', 'token', 'secret', 'code', 'jeton', 'clé', 'Password', 'KEY']) {
        assert.equal(cleanLine(`join ${word}=hunter22 ok`), `join ${word}=*** ok`, word);
        assert.equal(cleanLine(`${word}: hunter22`), `${word}: ***`, word);
    }
    assert.equal(cleanLine('password="my long pass" next'), 'password=*** next');
    assert.equal(cleanLine('Authorization Bearer abc.def.ghi'), 'Authorization Bearer ***');
    assert.equal(cleanLine('[  12.3s] « Maison » -52 dBm c6 2,4G'), '[  12.3s] « Maison » -52 dBm c6 2,4G', 'a network name and its strength stay');
    assert.equal(cleanLine('keyboard=azerty passage'), 'keyboard=azerty passage', 'a word that only starts like a secret word stays');
    assert.ok(!cleanLine('x'.repeat(400) + ' password=hunter22').includes('hunter22'));
});

test('the ring keeps the last 400 lines, nothing twice, whatever the box sends again', () => {
    const j = new BoxJournals(() => Date.parse('2026-12-21T10:00:00Z'));
    assert.deepEqual(j.read('a'), { lines: [], at: null });
    assert.equal(j.add('a', ['[ 1.0s] one', '[ 2.0s] two', '']), 2);
    assert.equal(j.add('a', ['[ 1.0s] one', '[ 2.0s] two', '[ 3.0s] three']), 1, 'after a restart the box sends its ring again: the new line only');
    assert.deepEqual(j.read('a').lines, ['[ 1.0s] one', '[ 2.0s] two', '[ 3.0s] three']);
    assert.equal(j.read('a').at, '2026-12-21T10:00:00.000Z');
    for (let i = 0; i < 3; i++) j.add('b', Array.from({ length: 30 }, (_, k) => `[${i * 30 + k}] line ${i * 30 + k}`));
    for (let i = 3; i < 20; i++) j.add('b', Array.from({ length: 30 }, (_, k) => `[${i * 30 + k}] line ${i * 30 + k}`));
    const b = j.read('b').lines;
    assert.equal(b.length, LOG_LINES);
    assert.equal(b.at(-1), '[599] line 599');
    assert.equal(b[0], '[200] line 200', 'the oldest go first');
    assert.equal(j.add('b', ['[199] line 199']), 1, 'a line that left the ring is new again');
    assert.equal(j.add('a', 'not a list'), 0);
    assert.equal(j.add('a', [{}, null, 3]), 0);
    assert.equal(j.add('a', Array.from({ length: 500 }, (_, k) => `big ${k}`)), 100, 'one message is read up to 100 lines');
    assert.deepEqual(j.read('c').lines, [], 'another box has its own');
    j.forget('a');
    assert.deepEqual(j.read('a').lines, []);
});

test('a log message of a box is kept, masked; an unknown message type breaks nothing', async () => {
    const boxes = make();
    const { b, s } = await online(boxes);
    s.box({ t: 'log', lines: ['[  1.0s] hears « Maison » -52 dBm', '[  2.0s] join failed password=hunter22'] });
    s.box({ t: 'who.knows', lines: ['x'], id: 'zz' });
    s.box({ t: 'log' });
    s.box({ t: 'log', lines: 'nope' });
    s.box({ t: 'log', lines: ['[  3.0s] button'] });
    const j = await boxes.journal(b.id);
    assert.deepEqual(j.lines, ['[  1.0s] hears « Maison » -52 dBm', '[  2.0s] join failed password=***', '[  3.0s] button']);
    assert.deepEqual([j.online, j.asked], [true, false]);
    assert.ok(!JSON.stringify(j).includes('hunter22'));
    assert.equal(s.readyState, 1, 'still connected');
    assert.equal(boxes.all().length, 1);
    await assert.rejects(boxes.journal('00000000-0000-4000-8000-000000000000'), { status: 404 });
});

test('Refresh asks the box (t: log) and shows what it sends before its ack; a box that does not know it, or is offline, keeps what it had', async () => {
    const boxes = make();
    const { b, s } = await online(boxes);
    s.box({ t: 'log', lines: ['[  1.0s] old'] });
    s.answer = (m) => { if (m.t === 'log') { s.box({ t: 'log', id: m.id, lines: ['[  1.0s] old', '[  9.0s] new'] }); s.box({ t: 'ack', id: m.id, ok: true }); } };
    const r = await call(boxes, `/api/boxes/${b.id}/journal`, { refresh: true });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.lines, ['[  1.0s] old', '[  9.0s] new']);
    assert.equal(r.body.asked, true);
    assert.equal(s.sent.filter((m) => m?.t === 'log').length, 1);
    /* Without refresh: read from memory, the box not asked. */
    const again = await call(boxes, `/api/boxes/${b.id}/journal`, {});
    assert.equal(again.body.lines.length, 2);
    assert.equal(s.sent.filter((m) => m?.t === 'log').length, 1);
    /* An older firmware: ack unknown. */
    s.answer = (m) => s.box({ t: 'ack', id: m.id, ok: false, detail: 'unknown' });
    const old = await call(boxes, `/api/boxes/${b.id}/journal`, { refresh: true });
    assert.deepEqual([old.status, old.body.asked, old.body.lines.length], [200, false, 2]);
    /* Offline: what was received stays readable; nothing is asked. */
    s.close();
    const off = await call(boxes, `/api/boxes/${b.id}/journal`, { refresh: true });
    assert.deepEqual([off.status, off.body.online, off.body.asked, off.body.lines.length], [200, false, false, 2]);
});

test('nothing of the log is written to disk; a box withdrawn takes its lines with it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'clv-journal-'));
    try {
        const saved = [];
        const file = { get: () => saved.at(-1) ?? [], set: (v) => saved.push(structuredClone(v)) };
        const boxes = make({ file });
        const { b, s } = await online(boxes);
        s.box({ t: 'log', lines: ['[  1.0s] hears « Maison-secrete »'] });
        assert.ok(!JSON.stringify(saved).includes('Maison-secrete'), 'not in what the box list keeps');
        assert.deepEqual(readdirSync(dir), []);
        boxes.revoke(b.id);
        await assert.rejects(boxes.journal(b.id), { status: 404 });
    } finally { rmSync(dir, { recursive: true, force: true }); }
    const src = readFileSync(new URL('../server/boxjournal.mjs', import.meta.url), 'utf8');
    assert.doesNotMatch(src, /node:fs|writeFile|appendFile|createWriteStream/, 'the module never touches the disk');
});

test('its AI reads it through the voice box target (voicebox.log), asked of the box first', async () => {
    const boxes = make();
    const { b, s } = await online(boxes);
    const t = { config: { box: b.id } };
    const run = voiceboxConnector(boxes);
    assert.match((await run.run('voicebox.log', t, {})).text, /Nothing received/);
    s.answer = (m) => { if (m.t === 'log') { s.box({ t: 'log', lines: ['[  1.0s] a', '[  2.0s] b password=zzz', '[  3.0s] c'] }); s.box({ t: 'ack', id: m.id, ok: true }); } };
    const r = await run.run('voicebox.log', t, { lines: 2 });
    assert.match(r.text, /last 2 lines/);
    assert.ok(r.text.includes('[  2.0s] b password=***\n[  3.0s] c') && !r.text.includes('zzz') && !r.text.includes('] a'));
});

test('the words: French, one short line each, asked for by the page', () => {
    const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
    for (const k of ['bj-tab', 'bj-refresh', 'bj-copy', 'bj-copied', 'bj-copy-no', 'bj-empty', 'bj-note']) {
        assert.ok(k in SETTINGS_WORDS_FR && SETTINGS_WORDS_FR[k].length <= 48, k);
        assert.ok(app.includes(`'${k}'`), `${k} is asked for by the page`);
    }
    assert.equal(SETTINGS_WORDS_FR['bj-tab'], 'Journal');
    assert.equal(SETTINGS_WORDS_FR['bj-empty'], 'Rien reçu : boîtier à jour et connecté ?');
});
