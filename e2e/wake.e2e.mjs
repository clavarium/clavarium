import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';
import { toWav, RATE } from '../web/voice-core.js';

/* "MÉSANGE" STARTS DICTATION (Settings > This device > Voice): off at first, nothing of it loaded; turned on, the
   word said into the microphone starts a dictation as the button does; stopped, it listens again for the next one.
   The "microphone" is a recording played in a loop: a second and a half of room, the word (a synthetic voice,
   test/fixtures/wake), then quiet. */
test('the wake word: off at first and nothing loaded; on, "Mésange" starts dictation, and again after it', { skip: SKIP }, async (t) => {
    const raw = readFileSync(new URL('../test/fixtures/wake/mesange.raw', import.meta.url));
    const word = Float32Array.from(new Int16Array(Uint8Array.from(raw).buffer), (v) => v / 32768);
    const quiet = (s) => new Float32Array(Math.round(s * RATE));
    const microphone = join(mkdtempSync(join(tmpdir(), 'clv-mic-')), 'wake.wav');
    writeFileSync(microphone, toWav([quiet(1.5), word, quiet(5)]));
    const b = await bench(t, { microphone });
    const me = await b.person();
    const asked = [];
    me.page.on('request', (r) => { if (/\/wake\/(mww|wake\.)/.test(new URL(r.url()).pathname)) asked.push(r.url()); });
    await me.create('hands-free');
    await me.until('dictation is offered', async () => me.page.locator('#mic').isVisible());

    /* Off at first: the box unticked, nothing of the detector asked for. */
    await me.nav('settings');
    await me.chapter('s-wake');
    const box = me.page.locator('#wake-on');
    assert.equal(await box.isChecked(), false);
    assert.deepEqual(asked, []);
    await box.check();
    assert.equal(await me.page.evaluate(() => localStorage.getItem('clavarium-wake')), 'on', 'kept by this browser');
    await me.until('the detector is loaded', async () => asked.some((u) => u.endsWith('/wake/mww.wasm')) && asked.some((u) => u.endsWith('/wake/wake.tflite')), 15_000);

    /* Back to the conversation: the word starts the terminal's dictation, the bench's engine types what it "hears". */
    await me.page.locator('#settings-close').click();
    await me.until('the word started dictation', async () => (await me.page.locator('#mic').innerText()) === 'Stop', 30_000);
    await me.sees('said out loud', 30_000);
    await me.page.locator('#mic').click();
    await me.until('stopped', async () => (await me.page.locator('#mic').innerText()) === 'Dictate');
    /* Listening again: the word, heard once more, starts it again. */
    await me.until('started again by the word', async () => (await me.page.locator('#mic').innerText()) === 'Stop', 30_000);
    await me.page.locator('#mic').click();

    /* Off: the box unticked, kept so. */
    await me.nav('settings');
    await me.chapter('s-wake');
    await box.uncheck();
    assert.equal(await me.page.evaluate(() => localStorage.getItem('clavarium-wake')), null);
    assert.deepEqual(me.errors, []);
});

/* ONE SETTING, TWO PLACES: the chat's view menu (Parley's switch, under Dictation) and Settings > This device >
   Voice. Ticked in one, ticked in the other; turned off by itself (a refused microphone), off in both. */
test('the wake word in the chat\'s menu and in Settings is one setting', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const me = await b.person();
    await me.create('both-places');
    await me.api('/api/conversations/both-places/talk', { on: true });
    await me.page.reload();
    const mic = me.page.locator('#simple-thread .parley-mic');
    await me.until('the chat has its microphone', async () => mic.isVisible(), 20_000);
    /* A silent microphone: what follows is about the setting, never about sound. */
    await me.page.evaluate(() => { navigator.mediaDevices.getUserMedia = async () => new AudioContext().createMediaStreamDestination().stream; });
    await me.page.locator('#simple-thread .parley-prefs-open').click();
    const sw = me.page.locator('#simple-thread .parley-wake');
    if ((await sw.count()) === 0) { t.skip('this Parley has no wake word switch yet'); return; }
    assert.equal(await sw.getAttribute('aria-checked'), 'false', 'off at first');
    await sw.click();
    assert.equal(await me.page.evaluate(() => localStorage.getItem('clavarium-wake')), 'on');
    assert.equal(await me.page.locator('#wake-on').isChecked(), true, 'ticked in Settings too');
    /* Unticked in Settings: off in the chat's menu. */
    await me.nav('settings');
    await me.chapter('s-wake');
    await me.page.locator('#wake-on').uncheck();
    assert.equal(await sw.getAttribute('aria-checked'), 'false', 'off in the chat\'s menu too');
    /* Ticked again in Settings, and the microphone refused: off in both, said once. */
    await me.page.evaluate(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError')); });
    await me.page.locator('#wake-on').click();   /* not check(): it is unticked again at once */
    await me.until('the message', async () => (await me.page.locator('#flash').innerText().catch(() => '')).includes('Microphone refused'), 15_000);
    assert.equal(await me.page.locator('#wake-on').isChecked(), false);
    assert.equal(await sw.getAttribute('aria-checked'), 'false');
    assert.equal(await me.page.evaluate(() => localStorage.getItem('clavarium-wake')), null);
    assert.deepEqual(me.errors, []);
});

/* A DICTATION THE WORD STARTED ENDS ON ITS OWN (the chat): its end word sends at once, without the word; with none,
   a long quiet (4 s) sends anyway. The "microphone": the word, half a second later a phrase, then a long quiet.
   16-12: only once the server heard the word again in its clip -- the engine's first request is that clip (it is
   asked as the dictation starts, long before a phrase ends): `heardWord` is what it makes of it. */
const word = (heardWord, said) => (n) => (n === 0 ? heardWord : said);
async function woken(t, hears, endWords = null) {
    const raw = readFileSync(new URL('../test/fixtures/wake/mesange.raw', import.meta.url));
    const word = Float32Array.from(new Int16Array(Uint8Array.from(raw).buffer), (v) => v / 32768);
    const quiet = (s) => new Float32Array(Math.round(s * RATE));
    const voice = (s) => { const x = new Float32Array(Math.round(s * RATE)); for (let i = 0; i < x.length; i++) x[i] = 0.5 * Math.sin((2 * Math.PI * 220 * i) / RATE); return x; };
    const microphone = join(mkdtempSync(join(tmpdir(), 'clv-mic-')), 'wake-end.wav');
    writeFileSync(microphone, toWav([quiet(1.5), word, quiet(0.6), voice(1), quiet(12)]));
    const b = await bench(t, { microphone, hears });
    const me = await b.person();
    await me.create('ends-alone');
    await me.api('/api/conversations/ends-alone/talk', { on: true });
    await me.page.evaluate((ends) => { localStorage.setItem('clavarium-wake', 'on'); if (ends !== null) localStorage.setItem('clavarium-wake-end', ends); }, endWords);
    await me.page.reload();
    const sent = async () => (await me.api('/api/conversations/ends-alone/talk')).body.messages.filter((m) => m.from === 'person');
    return { me, sent, mic: me.page.locator('#simple-thread .parley-mic') };
}

test('woken: "…, envoie." is sent at once, without the end word, and the microphone stops', { skip: SKIP }, async (t) => {
    /* This page speaks English ("send"): the end word chosen in its setting, a French one. */
    const { me, sent, mic } = await woken(t, word('Mésange.', 'Rappelle-moi demain, envoie.'), 'envoie, go');
    if ((await me.page.evaluate(async () => typeof (await import('/vendor/parley-ui.js')).endOf)) !== 'function') { t.skip('this Parley has no end word yet'); return; }
    await me.until('the end word sent it', async () => (await sent()).length >= 1, 30_000);
    const first = (await sent())[0];
    assert.equal(first.text, 'Rappelle-moi demain'); assert.equal(first.via, 'voice');
    await me.until('the dictation stopped', async () => (await mic.getAttribute('aria-pressed')) === 'false', 10_000);
    assert.equal(await me.page.locator('#simple-thread .parley-wake-end').textContent(), 'Say “envoie, go” to send', 'the chat\'s menu names the words chosen');
    assert.deepEqual(me.errors, []);
});

test('woken: a phrase without the end word is sent after the long quiet', { skip: SKIP }, async (t) => {
    const { me, sent, mic } = await woken(t, word('Mes anges.', 'said out loud'));
    if ((await me.page.evaluate(async () => typeof (await import('/vendor/parley-ui.js')).endOf)) !== 'function') { t.skip('this Parley has no end word yet'); return; }
    await me.until('dictating', async () => (await mic.getAttribute('aria-pressed')) === 'true', 30_000);
    await me.until('written in the box', async () => (await me.page.locator('#simple-thread .parley-box').inputValue()).includes('said out loud'), 20_000);
    const written = Date.now();
    await me.until('sent by the quiet', async () => (await sent()).length >= 1, 15_000);
    const waited = Date.now() - written;
    assert.ok(waited > 2500, `sent after ${waited} ms of quiet, not at once`);
    /* The rest of the word may be a phrase of its own: what was said, each time, and nothing ended it. */
    assert.match((await sent())[0].text, /^said out loud( said out loud)*$/);
    await me.until('the dictation stopped', async () => (await mic.getAttribute('aria-pressed')) === 'false', 10_000);
    assert.deepEqual(me.errors, []);
});

/* 16-12: a TV woke a page and its text was sent. The word not heard again in its clip: what was dictated stays in the
   box, not sent, the microphone off, and one short line says so. */
test('woken, the word not heard again: what was said stays in the box, not sent, and a line says why', { skip: SKIP }, async (t) => {
    const { me, sent, mic } = await woken(t, word('Le vol aggravé a été ouvert', 'said out loud'));
    if ((await me.page.evaluate(async () => typeof (await import('/vendor/parley-ui.js')).NOTE_MS)) !== 'number') { t.skip('this Parley does not check a woken dictation yet'); return; }
    await me.until('dictating', async () => (await mic.getAttribute('aria-pressed')) === 'true', 30_000);
    await me.until('written in the box', async () => (await me.page.locator('#simple-thread .parley-box').inputValue()).includes('said out loud'), 20_000);
    await me.until('the dictation stopped', async () => (await mic.getAttribute('aria-pressed')) === 'false', 15_000);
    await me.until('the line', async () => (await me.page.locator('#simple-thread .parley-voice-said').textContent()) === 'Not sent: the wake word was not heard', 5_000);
    assert.equal(await me.page.locator('#simple-thread .parley-voice').isVisible(), true);
    await new Promise((r) => setTimeout(r, 1500));
    assert.deepEqual(await sent(), [], 'nothing sent');
    assert.match(await me.page.locator('#simple-thread .parley-box').inputValue(), /^said out loud( said out loud)*$/, 'kept in the box');
    assert.deepEqual(me.errors, []);
});

test('the end word is a setting of this device: a list, the line under the switch says it, empty is none', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const me = await b.person();
    await me.create('end-word');
    await me.until('dictation is offered', async () => me.page.locator('#mic').isVisible());
    await me.nav('settings');
    await me.chapter('s-wake');
    const field = me.page.locator('#wake-end');
    assert.equal(await field.inputValue(), 'send', 'the page\'s language says it at first');
    assert.equal(await me.page.locator('#wake-end-said').innerText(), 'Say “send” to send');
    await field.fill('envoie, go'); await field.press('Enter'); await field.blur();
    await me.until('kept', async () => (await me.page.evaluate(() => localStorage.getItem('clavarium-wake-end'))) === 'envoie, go');
    assert.equal(await me.page.locator('#wake-end-said').innerText(), 'Say “envoie, go” to send');
    await field.fill(''); await field.blur();
    await me.until('none', async () => (await me.page.evaluate(() => localStorage.getItem('clavarium-wake-end'))) === '');
    assert.equal(await me.page.locator('#wake-end-said').isVisible(), false);
    assert.deepEqual(me.errors, []);
});
