/* A VOICE CONVERSATION (17-12): one rule for the boxes and the page (server/converse.mjs) -- its start and end words,
   what a page's dictated message does to its conversation, and, for a box cut short by its word or its button, the
   sentence it was saying, estimated from when each part was sent and how long it plays. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { CHAT_IN, CHAT_OUT, conversed, queued, cutAfter, PCM_BYTES_MS } from '../server/converse.mjs';
import { Boxes, CHAT_IN as BOX_IN, CHAT_OUT as BOX_OUT } from '../server/boxes.mjs';

test('one rule: the boxes use the same words', () => {
    assert.equal(BOX_IN, CHAT_IN); assert.equal(BOX_OUT, CHAT_OUT);
});

test('a page\'s message: its end words end its conversation, its start words start one (read aloud, not yet in one)', () => {
    assert.equal(conversed("merci, c'est tout", { converse: true, aloud: true }), 'ended');
    assert.equal(conversed('fin de la conversation', { converse: true, aloud: true }), 'ended');
    assert.equal(conversed('et demain ?', { converse: true, aloud: true }), undefined);
    assert.equal(conversed('on discute', { aloud: true }), 'on');
    assert.equal(conversed('on discute', {}), undefined, 'not read aloud: no conversation');
    assert.equal(conversed('on discute', { converse: true, aloud: true }), undefined, 'already in one');
    assert.equal(conversed("merci, c'est tout", { aloud: true }), undefined, 'not in one: nothing to end');
});

test('where it was cut: the last part started by then, each part after the one before', () => {
    let parts = [];
    parts = queued(parts, 'Un.', 1000, 0);
    parts = queued(parts, 'Deux.', 1000, 10);     /* sent while the first plays: it starts when the first ends */
    parts = queued(parts, 'Trois.', 1000, 20);
    assert.deepEqual(parts.map((p) => [p.start, p.end]), [[0, 1000], [1000, 2000], [2000, 3000]]);
    assert.equal(cutAfter(parts, 500), 'Un.');
    assert.equal(cutAfter(parts, 1500), 'Deux.');
    assert.equal(cutAfter(parts, 9000), 'Trois.', 'late: the last one');
    assert.equal(cutAfter([], 10), '');
    assert.equal(PCM_BYTES_MS, 32, '16 kHz, 16 bits');
});

class MemoryFile { #v; constructor(v) { this.#v = v; } get() { return structuredClone(this.#v); } set(v) { this.#v = structuredClone(v); } }
class FakeSocket extends EventEmitter {
    readyState = 1; sent = [];
    send(data) { this.sent.push(typeof data === 'string' ? JSON.parse(data) : { bytes: data.length }); }
    close() { this.readyState = 3; this.emit('close'); }
    box(o) { this.emit('message', Buffer.from(JSON.stringify(o)), false); }
}
const tick = () => new Promise((r) => setImmediate(r));

test('a box cut by its word or its button: what it says next goes with the sentence it was saying; never otherwise', async () => {
    let clock = 1_000_000;
    const said = [];
    const boxes = new Boxes({
        file: new MemoryFile([]), exists: (c) => c === 'kitchen-help', now: () => clock,
        hear: async () => 'attends, et demain ?',
        say: async (c, text, by, more) => { said.push({ text, more }); },
        /* One second of voice a part. */
        speak: async () => Buffer.alloc(PCM_BYTES_MS * 1000, 1),
    });
    const box = boxes.pair({ code: boxes.code('kitchen-help', 'Salon').code });
    const s = new FakeSocket();
    boxes.accept(s, boxes.byKey(box.key));
    const sentence = async (start) => { s.box(start); for (let i = 0; i < 40; i++) s.emit('message', Buffer.alloc(640, 9), true); s.box({ t: 'listen.end', reason: 'silence' }); for (let k = 0; k < 8; k++) await tick(); };
    const answer = 'Première phrase, assez longue pour rester seule ici. Deuxième phrase, elle aussi assez longue pour rester seule. Troisième phrase, la dernière de cette réponse-là.';
    await boxes.agentSaid('kitchen-help', answer, [box.id]);
    assert.equal(s.sent.filter((m) => m.t === 'speak.start').length, 3);
    /* 1.5 s later: in the second. Its word cuts it. */
    clock += 1500;
    await sentence({ t: 'listen.start', reason: 'wake', cut: 'its own speech' });
    assert.deepEqual(said.at(-1), { text: 'attends, et demain ?', more: { cut: { after: 'Deuxième phrase, elle aussi assez longue pour rester seule.' } } });
    /* Said once: the next sentence is a plain one. */
    clock += 10_000;
    await sentence({ t: 'listen.start', reason: 'button' });
    assert.equal(said.at(-1).more, undefined);
    /* Its button, during an answer: cut too. */
    await boxes.agentSaid('kitchen-help', answer, [box.id]);
    clock += 200;
    await sentence({ t: 'listen.start', reason: 'button', cut: 'its own speech' });
    assert.equal(said.at(-1).more?.cut?.after, 'Première phrase, assez longue pour rester seule ici.');
    /* Listened again after an answer (« follow »), or a stream cut: never a cut answer. */
    await boxes.agentSaid('kitchen-help', answer, [box.id]);
    await sentence({ t: 'listen.start', reason: 'follow', cut: 'its own speech' });
    assert.equal(said.at(-1).more, undefined);
    await sentence({ t: 'listen.start', reason: 'wake', cut: 'a sound' });
    assert.equal(said.at(-1).more, undefined);
});
