/* A TAP THAT MOVED A LITTLE (16-12, the owner: « le doigt bouge un peu pendant le tap, le micro ne démarre pas »): on
   a phone, a finger down on the chat's mic, send, attach, then up 10 to 15 px further (and 20) -- each starts, once
   (Parley's kit, tapTolerant, installed by kit.js); a finger that scrolls the thread clicks nothing. Real touch
   events (Chromium's own, CDP), not clicks. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bench, SKIP } from './bench.mjs';

test('a phone: the mic, send and attach pressed by a finger that slid 10 to 20 px -- each once', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const me = await b.person({ phone: true });
    await me.create('taps');
    assert.equal((await me.api('/api/conversations/taps/talk', { on: true })).status, 200);
    /* The microphone asked for (never given here: only counted); the file picker opened; what is sent. */
    await me.page.addInitScript(() => {
        window.micAsked = 0;
        const md = navigator.mediaDevices ?? {};
        md.getUserMedia = () => { window.micAsked += 1; return new Promise(() => {}); };
        try { Object.defineProperty(navigator, 'mediaDevices', { value: md, configurable: true }); } catch { /* as it is */ }
    });
    let chooser = 0; me.page.on('filechooser', () => { chooser += 1; });
    const sent = []; me.page.on('request', (r) => { if (r.method() === 'POST' && /\/api\/conversations\/taps\/talk$/.test(new URL(r.url()).pathname)) sent.push(r.postData()); });
    await me.page.goto(`${b.origin}/?c=taps`);
    const thread = me.page.locator('#simple-thread');
    await me.until('the chat\'s bar', async () => (await thread.locator('.parley-mic').isVisible()) && (await thread.locator('.parley-attach').isVisible()), 20_000);
    const cdp = await me.page.context().newCDPSession(me.page);
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
    /* Down at its middle, a few steps to (dx, dy), up there. */
    const slide = async (locator, dx, dy) => {
        const r = await locator.boundingBox(); const x = r.x + r.width / 2; const y = r.y + r.height / 2;
        await touch('touchStart', x, y);
        for (let i = 1; i <= 3; i += 1) await touch('touchMove', x + (dx * i) / 3, y + (dy * i) / 3);
        await touch('touchEnd', x + dx, y + dy);
        await me.page.waitForTimeout(500);
    };
    await slide(thread.locator('.parley-mic'), 12, -8);
    await me.until('the mic started', async () => (await me.page.evaluate(() => window.micAsked)) >= 1, 5_000);
    assert.equal(await me.page.evaluate(() => window.micAsked), 1, 'once');
    await me.page.reload();
    await me.until('the chat\'s bar again', async () => thread.locator('.parley-attach').isVisible(), 20_000);
    await slide(thread.locator('.parley-attach'), -10, 11);
    assert.equal(chooser, 1, 'the file picker, once');
    await slide(thread.locator('.parley-attach'), 20, 0);
    assert.equal(chooser, 2, 'and at 20 px');
    await thread.locator('.parley-box').fill('hello by a slid finger');
    await slide(thread.locator('.parley-send'), 14, 4);
    await me.until('sent', async () => sent.length >= 1, 10_000);
    await me.page.waitForTimeout(800);
    assert.equal(sent.length, 1, 'sent once');
    assert.match(sent[0], /hello by a slid finger/);
    assert.deepEqual(me.errors, []);
});
