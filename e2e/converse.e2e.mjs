/* A VOICE CONVERSATION IN THE PAGE (17-12): a long press on the chat's microphone, or « Voice conversation » in its
   dictation menu; a turn is dictated (the fake microphone), ends after its quiet and goes with `converse`; the answer
   is read; a tap while it reads cuts it, and the next turn goes with `cut: { after }` -- the words of the part that
   played (x-part-text). The voice is a stand-in (as in speak.e2e.mjs). With CLAVARIUM_E2E_SHOTS=<folder>: the
   conversation on desktop, tablet and phone, light and dark, its menu line, the offer to go on. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, readFileSync, appendFileSync, mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bench, SKIP, wait } from './bench.mjs';
import { toWav, RATE } from '../web/voice-core.js';

const at = (s) => new Date(Date.now() - 120_000 + s * 1000).toISOString();
const id = (x) => `${x}-0000-4000-8000-000000000000`.slice(0, 36);
const line = (x, s, rest) => `${JSON.stringify({ id: id(x), at: at(s), ...rest })}\n`;
/* Three seconds a part: long enough to tap while it reads. */
const WAV = Buffer.from(toWav([Float32Array.from({ length: 3 * RATE }, (_, i) => 0.05 * Math.sin((2 * Math.PI * 440 * i) / RATE))]));
/* The fake microphone: a little quiet, one second of "voice", then quiet -- played again and again. */
function microphone() {
    const file = join(mkdtempSync(join(tmpdir(), 'clv-mic-')), 'say.wav');
    const voice = (s) => Float32Array.from({ length: Math.round(s * RATE) }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 220 * i) / RATE));
    writeFileSync(file, toWav([new Float32Array(RATE * 1.5), voice(1), new Float32Array(RATE * 3)]));
    return file;
}
async function fakeVoice(page) {
    const asked = [];
    await page.route('**/api/voice/speak**', (route) => {
        const r = route.request();
        const part = Number(new URL(r.url()).searchParams.get('part') ?? 0);
        asked.push({ part, text: JSON.parse(r.postData() ?? '{}').text });
        return route.fulfill({ status: 200, headers: { 'content-type': 'audio/wav', 'x-parts': '3', 'x-part-text': encodeURIComponent(`Partie ${part}.`) }, body: WAV });
    });
    return asked;
}
const sentOf = (work) => { try { return readFileSync(join(work, 'to-agent.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };

test('a voice conversation: a long press, a turn sent with converse, the answer read, a tap cuts it, the next turn says where', { skip: SKIP }, async (t) => {
    let heard = 0;
    const b = await bench(t, { microphone: microphone(), hears: () => (++heard === 1 ? 'Raconte-moi ma journée' : 'Attends, et demain') });
    const me = await b.person();
    await me.create('converse');
    assert.equal((await me.api('/api/conversations/converse/talk', { on: true })).status, 200);
    const asked = await fakeVoice(me.page);
    await me.page.goto(`${b.origin}/?c=converse`);
    const thread = me.page.locator('#simple-thread');
    const mic = thread.locator('.parley-mic');
    await me.until('the chat has its microphone', async () => mic.isVisible(), 20_000);
    /* A long press: in conversation, one line, listening. */
    await mic.hover(); await me.page.mouse.down(); await wait(800); await me.page.mouse.up();
    const row = thread.locator('.parley-converse');
    await me.until('in conversation', async () => row.isVisible(), 5_000);
    assert.match(await row.innerText(), /In conversation\s*·\s*End/);
    assert.equal(await mic.getAttribute('data-converse'), 'on');
    const work = join(b.dir, 'data', 'work', 'converse', '.parley');
    await me.until('a turn sent by itself, after its quiet', async () => sentOf(work).length === 1, 30_000);
    const first = sentOf(work)[0];
    assert.deepEqual([first.text, first.via, first.aloud, first.converse, first.cut], ['Raconte-moi ma journée', 'voice', true, true, undefined]);
    /* The answer: read by itself. */
    appendFileSync(join(work, 'from-agent.jsonl'), line('r1', 100, { kind: 'say', text: 'Trois points. Un : ta réunion. Deux : le dentiste. Trois : les courses.' }));
    const speaker = thread.locator(`.parley-said[data-id="${id('r1')}"] .parley-speak`);
    await me.until('read by itself', async () => (await speaker.getAttribute('data-speaking')) === 'true', 20_000);
    await me.until('a part playing', async () => asked.length >= 1, 5_000);
    await wait(500);
    /* A tap cuts it: the voice stops, it listens, the next turn says where it was cut. */
    await mic.click();
    await me.until('stopped', async () => (await speaker.getAttribute('data-speaking')) === 'false', 5_000);
    await me.until('the next turn sent', async () => sentOf(work).length === 2, 30_000);
    const second = sentOf(work)[1];
    assert.equal(second.text, 'Attends, et demain');
    assert.equal(second.converse, true);
    assert.match(second.cut?.after ?? '', /^Partie [0-2]\.$/);
    /* End: the line goes, the microphone too. */
    await thread.locator('.parley-converse-end').click();
    await me.until('ended', async () => !(await row.isVisible()), 5_000);
    assert.equal(await mic.getAttribute('aria-pressed'), 'false');
    assert.deepEqual(me.errors, []);
});

const SHOTS = process.env.CLAVARIUM_E2E_SHOTS;
const SCREENS = [
    { name: 'ordinateur', viewport: { width: 1280, height: 800 } },
    { name: 'tablette', viewport: { width: 820, height: 1180 }, isMobile: true, hasTouch: true },
    { name: 'telephone', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
];
test('shots: the conversation on three screens, light and dark; its menu line; the offer to go on', { skip: SKIP || (SHOTS ? false : 'CLAVARIUM_E2E_SHOTS not set') }, async (t) => {
    mkdirSync(SHOTS, { recursive: true });
    const b = await bench(t, { microphone: microphone(), hears: () => '' });
    const me = await b.person();
    await me.create('parler');
    assert.equal((await me.api('/api/conversations/parler/talk', { on: true })).status, 200);
    const work = join(b.dir, 'data', 'work', 'parler', '.parley');
    /* The person's turns through the real talk API, as the page sends them; the AI's answers written by its side. */
    const now = (x, rest) => `${JSON.stringify({ id: id(x), at: new Date().toISOString(), ...rest })}\n`;
    assert.equal((await me.api('/api/conversations/parler/talk', { text: 'Raconte-moi ma journée', via: 'voice', aloud: true, converse: true })).status, 201);
    await wait(50);
    appendFileSync(join(work, 'from-agent.jsonl'), now('a1', { kind: 'say', text: 'Trois points. Un : ta réunion à 10 h. Deux : le dentiste à 15 h. Trois : les courses.' }));
    await wait(50);
    assert.equal((await me.api('/api/conversations/parler/talk', { text: 'Attends, et demain, il fait beau ?', via: 'voice', aloud: true, converse: true, cut: { after: 'Deux : le dentiste à 15 h.' } })).status, 201);
    const told = sentOf(work).at(-1);
    assert.deepEqual([told.converse, told.cut], [true, { after: 'Deux : le dentiste à 15 h.' }], 'the cut reaches the AI');
    await wait(50);
    appendFileSync(join(work, 'from-agent.jsonl'), now('a2', { kind: 'say', text: 'Demain, du soleil toute la journée. Je reprends la suite ?' }));
    await me.page.close();
    for (const screen of SCREENS) {
        for (const theme of ['light', 'dark']) {
            const context = await b.browser.newContext({ viewport: screen.viewport, isMobile: screen.isMobile ?? false, hasTouch: screen.hasTouch ?? false, colorScheme: theme, locale: 'fr-FR', permissions: ['microphone'] });
            await context.addInitScript((th) => { try { localStorage.setItem('clavarium-theme', th); } catch { /* none */ } }, theme);
            const page = await context.newPage();
            const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
            await fakeVoice(page);
            await page.goto(`${b.origin}/?c=parler`);
            const thread = page.locator('#simple-thread');
            await thread.locator('.parley-mic').waitFor({ state: 'visible', timeout: 20_000 });
            await thread.locator(`.parley-said[data-id="${id('a2')}"]`).waitFor({ timeout: 20_000 });
            /* Its menu line, once per screen in light. */
            if (theme === 'light') {
                await thread.locator('.parley-prefs-open').click();
                const sw = thread.locator('.parley-converse-switch');
                await sw.waitFor({ state: 'visible', timeout: 5_000 });
                assert.match(await sw.innerText(), /Conversation à voix haute/);
                await page.screenshot({ path: join(SHOTS, `conv-1712-menu-${screen.name}.png`) });
                await sw.click();
                /* The menu closed by its own button, as a person does. */
                await thread.locator('.parley-prefs-open').click();
                await sw.waitFor({ state: 'hidden', timeout: 5_000 });
            } else {
                /* A long press, as a finger or a mouse does it. */
                const mic = thread.locator('.parley-mic');
                await mic.hover(); await page.mouse.down(); await wait(800); await page.mouse.up();
            }
            const row = thread.locator('.parley-converse');
            await row.waitFor({ state: 'visible', timeout: 5_000 });
            assert.match(await row.innerText(), /En conversation\s*·\s*Terminer/);
            await wait(600);
            await page.screenshot({ path: join(SHOTS, `conv-1712-${screen.name}-${theme === 'light' ? 'clair' : 'sombre'}.png`) });
            await thread.locator('.parley-converse-end').click();
            await row.waitFor({ state: 'hidden', timeout: 5_000 });
            assert.deepEqual(errors, []);
            await context.close();
        }
    }
});
