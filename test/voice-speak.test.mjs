/* READ ALOUD IN THE PAGE (16-12): what is read (server/aloud.mjs: the boxes' text for the ear, in sentences, 1 500
   characters and the rest said to be on the screen, no code), and POST /api/voice/speak -- this site only, the
   dictation's rule for a member, a limit a minute, one part a WAV. The voice is a stand-in (startHome's `speak`). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startHome } from '../server/main.mjs';
import { aloudParts, ALOUD_MAX, ALOUD_REST, SPEAK_PER_MINUTE, speakLimiter } from '../server/aloud.mjs';
import { forSpeech } from '../server/boxes.mjs';

const OWNER = 'owner@example.com'; const KID = 'kid@example.com';
const ORIGIN = 'https://clav.example.com';

test('what is read: sentences, no code, no links; past 1 500 characters it stops at a sentence and says the rest is on the screen', () => {
    const plan = aloudParts('Voici le plan. D\'abord **le matin**, puis le soir.');
    assert.equal(plan.length, 1, 'a tiny sentence joins the next, as on a box');
    assert.match(plan[0], /^Voici le plan\. D'abord le matin ?, puis le soir\.$/, 'no markdown read');
    const code = aloudParts('Lance ceci :\n```sh\nrm -rf /tmp/x\n```\nC\'est tout. Voir https://example.com/doc pour la suite.');
    assert.ok(!code.join(' ').includes('rm -rf'), 'a code block is not read');
    assert.ok(!code.join(' ').includes('example.com'), 'nor a link');
    const long = 'Une phrase de longueur moyenne, assez pour compter. '.repeat(60);
    const parts = aloudParts(long);
    assert.equal(parts.at(-1), ALOUD_REST);
    const said = parts.slice(0, -1).join(' ');
    assert.ok(said.length <= ALOUD_MAX && said.endsWith('.'), `cut at a sentence (${said.length})`);
    assert.deepEqual(aloudParts('   '), []);
    assert.deepEqual(aloudParts('```js\nconst a = 1;\n```'), [], 'code alone: nothing to read');
    /* The boxes' own cut stays: 1 500 characters. */
    assert.equal(forSpeech(long).length, 1500);
});

test('the limit: a person\'s parts a minute, each person apart, free again a minute later', () => {
    let now = 0;
    const allowed = speakLimiter({ now: () => now, perMinute: 3 });
    assert.deepEqual([1, 2, 3, 4].map(() => allowed('a')), [true, true, true, false]);
    assert.equal(allowed('b'), true, 'another person');
    now = 60_001;
    assert.equal(allowed('a'), true);
    assert.equal(SPEAK_PER_MINUTE, 60);
});

async function bench(t) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-voice-speak-'));
    writeFileSync(join(dir, 'conversations.json'), JSON.stringify([{ name: 'family', tool: 'shell', memoryMb: 768, phase: 'ready', work: 'kept' }]));
    writeFileSync(join(dir, 'people.json'), JSON.stringify({ admins: [OWNER], members: [KID] }));
    const spoken = [];
    /* A tenth of a second of 16-bit sound for each sentence. */
    const speak = async (text) => { spoken.push(text); return Buffer.alloc(3200, 1); };
    const server = await startHome({ port: 0, host: ['true'], dataDir: dir, operators: [OWNER, KID], publicOrigin: ORIGIN, speak });
    t.after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const read = (body, { who = OWNER, q = '?c=family', part = 0, origin = ORIGIN } = {}) => fetch(`${base}/api/voice/speak${q}${q ? '&' : '?'}part=${part}`, { method: 'POST',
        headers: { 'x-forwarded-email': who, origin, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const as = (who, path, body) => fetch(base + path, { method: 'POST', headers: { 'x-forwarded-email': who, origin: ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { read, as, spoken };
}

test('POST /api/voice/speak: a WAV of the part asked, how many parts in x-parts; nothing to read or no such part, refused', async (t) => {
    const b = await bench(t);
    const text = 'Première phrase assez longue pour rester seule. Deuxième phrase, elle aussi assez longue.';
    const first = await b.read({ text });
    assert.equal(first.status, 200, await first.clone().text());
    assert.equal(first.headers.get('content-type'), 'audio/wav');
    assert.equal(first.headers.get('x-parts'), '2');
    assert.equal(decodeURIComponent(first.headers.get('x-part-text')), 'Première phrase assez longue pour rester seule.', 'its words: where a cut answer stopped (17-12)');
    const wav = Buffer.from(await first.arrayBuffer());
    assert.equal(wav.subarray(0, 4).toString(), 'RIFF'); assert.equal(wav.length, 44 + 3200);
    assert.equal((await b.read({ text }, { part: 1 })).status, 200);
    assert.deepEqual(b.spoken, ['Première phrase assez longue pour rester seule.', 'Deuxième phrase, elle aussi assez longue.']);
    assert.equal((await b.read({ text }, { part: 2 })).status, 400);
    assert.equal((await b.read({ text: '```\ncode\n```' })).status, 400);
    assert.equal((await b.read({ text }, { origin: 'https://elsewhere.example.com' })).status, 403);
});

test('POST /api/voice/speak: a member as for dictation -- where it may write; and a limit a minute', async (t) => {
    const b = await bench(t);
    const text = 'Une réponse courte.';
    assert.equal((await b.read({ text }, { who: KID })).status, 403, 'not given');
    await b.as(OWNER, `/api/operators/${encodeURIComponent(KID)}/give`, { conversation: 'family', chat: 'read' });
    assert.equal((await b.read({ text }, { who: KID })).status, 403, 'read only, as for dictation');
    await b.as(OWNER, `/api/operators/${encodeURIComponent(KID)}/give`, { conversation: 'family', chat: 'write' });
    assert.equal((await b.read({ text }, { who: KID })).status, 200);
    assert.equal((await b.read({ text }, { who: KID, q: '' })).status, 403, 'none named');
    /* The limit: the kid's own, the owner not held by it. */
    let last = 200;
    for (let i = 1; i < SPEAK_PER_MINUTE + 1 && last === 200; i++) last = (await b.read({ text }, { who: KID })).status;
    assert.equal(last, 429);
    assert.equal((await b.read({ text })).status, 200, 'another person');
});
