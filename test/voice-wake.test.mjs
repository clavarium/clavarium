/* THE PAGE'S WAKE WORD HEARD AGAIN (16-12): POST /api/voice/wake takes the page's 1.6 s clip, dictates it as a voice
   box's clip is (hearBox), and judges it by the boxes' own rule (server/wakecheck.mjs) -- one rule, not a copy.
   A fake engine answers what the clip "says". */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startHome } from '../server/main.mjs';
import * as boxes from '../server/boxes.mjs';
import * as shared from '../server/wakecheck.mjs';

const OWNER = 'owner@example.com'; const KID = 'kid@example.com';
const ORIGIN = 'https://clav.example.com';
const wavOf = (seconds) => { const pcm = Buffer.alloc(Math.round(seconds * 32_000)); return Buffer.concat([boxes.wavOf(pcm).subarray(0, 44), pcm]); };

async function bench(t, says) {
    let asked = 0;
    const engine = createServer((request, response) => { request.resume(); request.on('end', () => { asked++; response.end(JSON.stringify({ text: says() })); }); });
    await new Promise((ready) => engine.listen(0, '127.0.0.1', ready));
    const dir = mkdtempSync(join(tmpdir(), 'clv-voice-wake-'));
    writeFileSync(join(dir, 'conversations.json'), JSON.stringify([{ name: 'family', tool: 'shell', memoryMb: 768, phase: 'ready', work: 'kept' }]));
    writeFileSync(join(dir, 'people.json'), JSON.stringify({ admins: [OWNER], members: [KID] }));
    const env = { ...process.env, CLAVARIUM_TRANSCRIPTION_URL: `http://127.0.0.1:${engine.address().port}/v1/audio/transcriptions` };
    const server = await startHome({ port: 0, host: ['true'], dataDir: dir, env, operators: [OWNER, KID], publicOrigin: ORIGIN });
    t.after(() => { server.close(); engine.close(); rmSync(dir, { recursive: true, force: true }); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const clip = (body, { who = OWNER, q = '?c=family', origin = ORIGIN, type = 'audio/wav' } = {}) => fetch(`${base}/api/voice/wake${q}`, { method: 'POST',
        headers: { 'x-forwarded-email': who, origin, 'content-type': type }, body });
    return { clip, asked: () => asked, as: (who, path, body) => fetch(base + path, { method: 'POST', headers: { 'x-forwarded-email': who, origin: ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify(body) }) };
}

test('one rule: the boxes\' rule is the shared module\'s, the box exports it unchanged', () => {
    for (const name of ['WAKE_HEARD', 'wakeHeard', 'wakeBySoundOnly', 'WAKE_FAINT']) assert.equal(boxes[name], shared[name], name);
    /* dropsWake: the same function, given the box's own WAKE_DROP (read as it loads). */
    assert.equal(boxes.WAKE_DROP, shared.WAKE_DROP);
    for (const args of [[false, NaN, '', 'x'], [false, 300, '', 'x'], [false, 900, 'timeout', 'x'], [true, 100, 'timeout', ''], [false, 900, '', '']]) assert.equal(boxes.dropsWake(...args), shared.dropsWake(...args), JSON.stringify(args));
});

test('the page\'s verdict: the word, or what a dictation makes of it, is sent; anything else, or nothing, is not', () => {
    for (const heard of ['Mésange.', 'Mes anges.', 'Mise en jeu.', 'Les ongles.', 'Mes doigts.']) assert.equal(shared.pageVerdict(heard).send, true, heard);
    for (const heard of ['Le vol aggravé a été ouvert', 'Ok Google', '', '   ']) assert.equal(shared.pageVerdict(heard).send, false, heard);
    /* Lot 2 will take "message" back; until then it counts, as on a box. */
    assert.equal(shared.pageVerdict('Un message du président').send, true);
});

test('POST /api/voice/wake: the clip heard again -- the word, sent; a TV, not; too short, not asked', async (t) => {
    let says = 'Mésange.';
    const b = await bench(t, () => says);
    const yes = await b.clip(wavOf(1.6));
    assert.equal(yes.status, 200);
    assert.deepEqual(await yes.json(), { heard: 'Mésange.', ok: true, send: true });
    says = 'Le vol aggravé a été ouvert mais aucun suspect';
    assert.deepEqual(await (await b.clip(wavOf(1.6))).json(), { heard: says, ok: false, send: false });
    const before = b.asked();
    assert.deepEqual(await (await b.clip(wavOf(0.2))).json(), { heard: '', ok: false, send: false }, 'no word fits in it');
    assert.equal(b.asked(), before, 'the engine not even asked');
    assert.equal((await b.clip(wavOf(3.5))).status, 413, 'a clip, not a sentence');
});

test('POST /api/voice/wake: this site only, a WAV only, and a member as for a phrase -- where it may write', async (t) => {
    const b = await bench(t, () => 'Mésange.');
    assert.equal((await b.clip(wavOf(1.6), { origin: 'https://elsewhere.example.com' })).status, 403);
    assert.equal((await b.clip(wavOf(1.6), { type: 'application/json' })).status, 403);
    assert.equal((await b.clip(wavOf(1.6), { who: KID })).status, 403, 'not given');
    await b.as(OWNER, `/api/operators/${encodeURIComponent(KID)}/give`, { conversation: 'family', chat: 'write' });
    const kid = await b.clip(wavOf(1.6), { who: KID });
    assert.equal(kid.status, 200, await kid.clone().text());
    assert.equal((await kid.json()).send, true);
    assert.equal((await b.clip(wavOf(1.6), { who: KID, q: '' })).status, 403, 'none named');
});

/* THE WORD CHOSEN (#540): the page names the word it woke on; the clip is read for that one. */
test('POST /api/voice/wake?word=: the clip read for the word the page woke on; unsaid, Mésange', async (t) => {
    let says = 'Hey Jarvis.';
    const b = await bench(t, () => says);
    assert.deepEqual(await (await b.clip(wavOf(1.6), { q: '?c=family&word=hey_jarvis' })).json(), { heard: 'Hey Jarvis.', ok: true, send: true });
    assert.equal((await (await b.clip(wavOf(1.6))).json()).send, false, 'unsaid: Mésange is looked for');
    says = 'Mésange.';
    assert.equal((await (await b.clip(wavOf(1.6), { q: '?c=family&word=hey_jarvis' })).json()).send, false, 'not the word it woke on');
    assert.equal((await (await b.clip(wavOf(1.6), { q: '?c=family&word=nothing' })).json()).send, true, 'a word not offered: Mésange');
});
