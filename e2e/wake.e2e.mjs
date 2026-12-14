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
