import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bench, SKIP } from './bench.mjs';

/* THE WORD THAT STARTS DICTATION, CHOSEN FROM A LIST (19-12, #540): Settings > This device > Voice offers « Mésange »
   (by default) and the well-known words; the line under the switch and the chat's menu name the word chosen; turned
   on, only that word's model is fetched; another chosen, its model is fetched in its place. Kept by this browser. */
test('the wake word chosen from a list: named where the switch is, its model alone fetched, kept by this browser', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const me = await b.person();
    const asked = [];
    me.page.on('request', (r) => { const p = new URL(r.url()).pathname; if (p.endsWith('.tflite')) asked.push(p); });
    await me.create('words');
    await me.api('/api/conversations/words/talk', { on: true });
    await me.page.reload();
    await me.until('dictation is offered', async () => me.page.locator('#simple-thread .parley-mic').isVisible(), 20_000);
    /* A silent microphone, on this load and the next ones: this is about the setting, not about sound. */
    const silent = () => { navigator.mediaDevices.getUserMedia = async () => new AudioContext().createMediaStreamDestination().stream; };
    await me.page.addInitScript(silent);
    await me.page.evaluate(silent);

    await me.nav('settings');
    await me.chapter('s-wake');
    const pick = me.page.locator('#wake-word');
    const hint = me.page.locator('#wake-hint');
    assert.deepEqual(await pick.locator('option').allInnerTexts(), ['Mésange', 'Okay Nabu', 'Alexa', 'Hey Jarvis', 'Hey Mycroft']);
    assert.equal(await pick.inputValue(), 'mesange', 'Mésange at first');
    assert.equal(await hint.innerText(), 'Wake word: “Mésange” · this device only');
    assert.deepEqual(asked, [], 'nothing fetched while it is off');

    await pick.selectOption('hey_jarvis');
    assert.equal(await me.page.evaluate(() => localStorage.getItem('clavarium-wake-word')), 'hey_jarvis');
    assert.equal(await hint.innerText(), 'Wake word: “Hey Jarvis” · this device only');
    assert.deepEqual(asked, [], 'chosen while off: still nothing fetched');

    await me.page.locator('#wake-on').check();
    await me.until('its model fetched', async () => asked.includes('/wake/hey_jarvis.tflite'), 15_000);
    assert.equal(asked.includes('/wake/wake.tflite'), false, 'not Mésange\'s');
    await pick.selectOption('alexa');
    await me.until('the new one fetched', async () => asked.includes('/wake/alexa.tflite'), 15_000);

    /* Kept by this browser: the page opened again shows it, the chat's menu names it. */
    await me.page.reload();
    await me.until('the chat is there', async () => me.page.locator('#simple-thread .parley-mic').isVisible(), 20_000);
    /* The page opens again where it was: Settings closed first. */
    if (await me.page.locator('#settings').isVisible()) await me.page.locator('#settings-close').click();
    await me.page.locator('#simple-thread .parley-prefs-open').click();
    const sub = me.page.locator('#simple-thread .parley-wake .parley-switch-sub:not(.parley-wake-end)');
    if ((await sub.count()) > 0) assert.equal(await sub.innerText(), 'Wake word: “Alexa” · this device only', 'the chat\'s menu names it');
    await me.page.keyboard.press('Escape');
    if (!(await me.page.locator('#settings').isVisible())) await me.nav('settings');
    await me.chapter('s-wake');
    assert.equal(await pick.inputValue(), 'alexa');
    assert.equal(await me.page.locator('#wake-on').isChecked(), true);

    /* Back to Mésange: the default, nothing kept for it. */
    await pick.selectOption('mesange');
    assert.equal(await me.page.evaluate(() => localStorage.getItem('clavarium-wake-word')), null);
    assert.equal(await hint.innerText(), 'Wake word: “Mésange” · this device only');
    await me.until('Mésange\'s model fetched', async () => asked.includes('/wake/wake.tflite'), 15_000);
    await me.page.locator('#wake-on').uncheck();
    assert.deepEqual(me.errors, []);
});
