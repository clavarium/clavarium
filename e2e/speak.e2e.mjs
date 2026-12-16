/* READ ALOUD (16-12): a speaker on each answer of the chat reads it in the boxes' voice, a second tap stops it; with
   "Read answers aloud" on (one setting: Settings > This device > Voice and the chat's dictation menu), a dictated
   message goes with `aloud` and the answer that comes is read by itself. The voice is a stand-in: the page's
   requests to /api/voice/speak are answered with a short WAV (the endpoint itself: test/voice-speak.test.mjs). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, readFileSync, appendFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';
import { toWav, RATE } from '../web/voice-core.js';

const at = (s) => new Date(Date.now() - 60_000 + s * 1000).toISOString();
const id = (x) => `${x}-0000-4000-8000-000000000000`.slice(0, 36);
const line = (x, s, rest) => `${JSON.stringify({ id: id(x), at: at(s), ...rest })}\n`;
/* Two seconds of a quiet tone: long enough to see it reading, and to stop it. */
const WAV = Buffer.from(toWav([Float32Array.from({ length: 2 * RATE }, (_, i) => 0.05 * Math.sin((2 * Math.PI * 440 * i) / RATE))]));

async function fakeVoice(page) {
    const asked = [];
    await page.route('**/api/voice/speak**', (route) => {
        const r = route.request();
        asked.push({ url: r.url(), text: JSON.parse(r.postData() ?? '{}').text });
        return route.fulfill({ status: 200, headers: { 'content-type': 'audio/wav', 'x-parts': '1' }, body: WAV });
    });
    return asked;
}

test('a speaker on an answer reads it, and a second tap stops it', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const me = await b.person();
    await me.create('aloud');
    assert.equal((await me.api('/api/conversations/aloud/talk', { on: true })).status, 200);
    writeFileSync(join(b.dir, 'data', 'work', 'aloud', '.parley', 'from-agent.jsonl'), line('a1', 0, { kind: 'say', text: 'Demain, il pleut. Prenez un parapluie.' }));
    const asked = await fakeVoice(me.page);
    await me.page.goto(`${b.origin}/?c=aloud`);
    const thread = me.page.locator('#simple-thread');
    await me.until('the answer', async () => (await thread.locator(`.parley-said[data-id="${id('a1')}"]`).count()) === 1);
    const speaker = thread.locator(`.parley-said[data-id="${id('a1')}"] .parley-speak`);
    await me.until('its speaker', async () => speaker.isVisible(), 20_000);
    assert.equal(await speaker.getAttribute('title'), 'Read aloud');
    await speaker.click();
    await me.until('reading', async () => (await speaker.getAttribute('data-speaking')) === 'true', 5_000);
    assert.deepEqual(asked.map((a) => a.text), ['Demain, il pleut. Prenez un parapluie.']);
    assert.match(asked[0].url, /[?&]part=0/); assert.match(asked[0].url, /[?&]c=aloud/);
    await speaker.click();
    await me.until('stopped', async () => (await speaker.getAttribute('data-speaking')) === 'false', 5_000);
    assert.equal(await speaker.getAttribute('title'), 'Read aloud');
    assert.deepEqual(me.errors, []);
});

test('read answers aloud: one setting in two places; on, a dictated message goes with aloud and its answer is read', { skip: SKIP }, async (t) => {
    const microphone = join(mkdtempSync(join(tmpdir(), 'clv-mic-')), 'say.wav');
    const voice = (s) => Float32Array.from({ length: Math.round(s * RATE) }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 220 * i) / RATE));
    writeFileSync(microphone, toWav([new Float32Array(RATE * 1.5), voice(1), new Float32Array(RATE * 20)]));
    const b = await bench(t, { microphone, hears: () => 'Quel temps demain' });
    const me = await b.person();
    await me.create('aloud2');
    assert.equal((await me.api('/api/conversations/aloud2/talk', { on: true })).status, 200);
    const asked = await fakeVoice(me.page);
    await me.page.goto(`${b.origin}/?c=aloud2`);
    const thread = me.page.locator('#simple-thread');
    await me.until('the chat has its microphone', async () => thread.locator('.parley-mic').isVisible(), 20_000);
    /* Off at first, in both places; ticked in the chat's menu, ticked in Settings. */
    await thread.locator('.parley-prefs-open').click();
    const sw = thread.locator('.parley-read-aloud');
    assert.equal(await sw.getAttribute('aria-checked'), 'false');
    await sw.click();
    assert.equal(await me.page.evaluate(() => localStorage.getItem('clavarium-read-aloud')), 'on');
    assert.equal(await me.page.locator('#read-aloud').isChecked(), true, 'Settings says the same');
    await me.page.keyboard.press('Escape');
    /* Dictated, then sent: with aloud. */
    await thread.locator('.parley-mic').click();
    await me.until('written in the box', async () => (await thread.locator('.parley-box').inputValue()).includes('Quel temps demain'), 30_000);
    await thread.locator('.parley-send').click();
    const work = join(b.dir, 'data', 'work', 'aloud2', '.parley');
    const sent = () => { try { return readFileSync(join(work, 'to-agent.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
    await me.until('sent', async () => sent().some((m) => /Quel temps demain/.test(m.text)), 15_000);
    const mine = sent().find((m) => /Quel temps demain/.test(m.text));
    assert.deepEqual([mine.via, mine.aloud], ['voice', true]);
    /* The answer comes: read by itself. */
    appendFileSync(join(work, 'from-agent.jsonl'), line('r1', 50, { kind: 'say', text: 'Demain, du soleil le matin.' }));
    await me.until('read by itself', async () => asked.some((a) => a.text === 'Demain, du soleil le matin.'), 20_000);
    const speaker = thread.locator(`.parley-said[data-id="${id('r1')}"] .parley-speak`);
    await me.until('its speaker says so', async () => (await speaker.getAttribute('data-speaking')) === 'true', 5_000);
    /* Turned off in Settings: off in the chat's menu too. */
    await me.nav('settings');
    await me.chapter('s-wake');
    await me.page.locator('#read-aloud').uncheck();
    assert.equal(await me.page.evaluate(() => localStorage.getItem('clavarium-read-aloud')), null);
    assert.equal(await sw.getAttribute('aria-checked'), 'false');
    assert.deepEqual(me.errors, []);
});
