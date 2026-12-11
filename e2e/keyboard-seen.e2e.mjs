/* A KEYBOARD ON A TABLET (01-12): whatever part of the screen it takes -- all of it laid over the page, or its row of
   suggestions alone, said late or not said by an event -- the bar stays in sight and the field whole above the keys.
   What is seen (visualViewport) is made up: a real keyboard is the tablet's only. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bench, SKIP } from './bench.mjs';

test('the field stays whole above a keyboard: laid over the page, its suggestions only, said or not; given back after', { skip: SKIP }, async (t) => {
    const b = await bench(t); const me = await b.person();
    await me.create('notes'); await me.api('/api/conversations/notes/talk', { on: true });
    const context = await me.page.context().browser().newContext({ viewport: { width: 660, height: 720 }, hasTouch: true, isMobile: true });
    t.after(() => context.close());
    await context.addCookies(await me.page.context().cookies());
    const page = await context.newPage(); const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    await page.setExtraHTTPHeaders(me.headers ?? {});
    await page.addInitScript(() => {
        const vv = new EventTarget(); Object.assign(vv, { scale: 1, offsetTop: 0, offsetLeft: 0, width: innerWidth, height: innerHeight });
        Object.defineProperty(window, 'visualViewport', { value: vv, configurable: true });
        window.seen = (height, offsetTop = 0, say = true) => { vv.height = height; vv.offsetTop = offsetTop; if (say) vv.dispatchEvent(new Event('resize')); };
    });
    await page.goto(`${b.origin}/?c=notes`);
    const field = page.locator('#simple-thread textarea:visible').last();
    await field.waitFor({ state: 'visible', timeout: 30_000 });
    const H = await page.evaluate(() => innerHeight);
    /* The made-up view was measured before the page was laid out: its true height now (a taller one than the screen is never followed). */
    await page.evaluate((h) => window.seen(h), H);
    const at = () => page.evaluate(() => { const f = [...document.querySelectorAll('#simple-thread textarea')].filter((x) => x.offsetParent).pop().getBoundingClientRect(); const h = document.querySelector('#room > header').getBoundingClientRect(); const a = document.activeElement; return { active: a?.tagName + '.' + a?.className, coarse: matchMedia('(pointer: coarse)').matches, seen: document.documentElement.style.cssText, vv: visualViewport.height, field: Math.round(f.bottom), top: Math.round(h.top), app: Math.round(document.getElementById('app').getBoundingClientRect().bottom) }; });
    await field.tap();
    for (const [name, height, top, say] of [['suggestions only', H - 33, 0, true], ['laid over', 380, 0, true], ['slid', 380, 120, true], ['suggestions, not said', 347, 0, false]]) {
        if (!say) await field.blur();
        await page.evaluate(([h, o, s]) => window.seen(h, o, s), [height, top, say]);
        if (!say) await field.tap();
        await page.waitForTimeout(2100);
        const r = await at();
        assert.ok(r.field <= height + top + 1, `${name}: the field ends at ${r.field}, seen to ${height + top} ${JSON.stringify(r)}`);
        assert.ok(r.top >= top - 1, `${name}: the bar at ${r.top}, seen from ${top}`);
        assert.ok(Math.abs(r.app - (height + top)) <= 1, `${name}: nothing blank under it (${r.app})`);
    }
    /* A LONG MESSAGE (03-12): the box grows while written in -- no event of what is seen -- and its form, send key
       included, still ends above the keys; a hold gone wrong (a height the keyboard no longer leaves) is set right. */
    const formAt = () => page.evaluate(() => { const f = [...document.querySelectorAll('#simple-thread .parley-form')].filter((x) => x.offsetParent).pop(); const s = f.querySelector('.parley-send, button[type=submit]'); return { form: Math.round(f.getBoundingClientRect().bottom), send: Math.round((s ?? f).getBoundingClientRect().bottom), seen: visualViewport.offsetTop + visualViewport.height }; });
    await page.evaluate((h) => window.seen(h - 33), H); await page.waitForTimeout(400);
    for (const n of [3, 8, 15]) {
        await field.fill(Array.from({ length: n }, (_, i) => `line ${i + 1} of a long message`).join('\n'));
        await field.press('End'); await page.keyboard.type(' x'); await page.waitForTimeout(300);
        const r = await formAt();
        assert.ok(r.form <= r.seen + 1 && r.send <= r.seen + 1, `${n} lines: the form ends at ${r.form}, its send key at ${r.send}, seen to ${r.seen}`);
    }
    await page.evaluate((h) => document.documentElement.style.setProperty('--seen-h', `${h + 60}px`), H - 33);
    await page.keyboard.type(' y'); await page.waitForTimeout(300);
    const drift = await formAt();
    assert.ok(drift.form <= drift.seen + 1, `a hold gone wrong is set right: the form ends at ${drift.form}, seen to ${drift.seen}`);
    await field.fill(''); await page.evaluate(() => window.seen(347)); await page.waitForTimeout(2100);   /* back to the keyboard the next part starts from */
    /* The window says the same height as what is seen, the page's own unit late: held, and never let go and taken again. */
    await field.blur();
    await page.evaluate(() => { window.seen(347); window.own = Object.getOwnPropertyDescriptor(window, 'innerHeight'); Object.defineProperty(window, 'innerHeight', { configurable: true, get: () => 347 }); window.flips = []; new MutationObserver(() => window.flips.push(document.documentElement.style.getPropertyValue('--seen-h'))).observe(document.documentElement, { attributes: true, attributeFilter: ['style'] }); });
    await field.tap(); await page.waitForTimeout(2300);
    const r = await at(); assert.ok(r.field <= 348, `the page's unit late: the field ends at ${r.field}`);
    assert.ok(!(await page.evaluate(() => window.flips)).includes(''), 'not let go while the field is written in');
    await page.evaluate(() => { Object.defineProperty(window, 'innerHeight', window.own); });
    /* #507 (a Samsung tablet, split keyboard): the keyboard still there, the browser says at times there is none -- the
       whole height -- or leaves its row of tools out: while the same field is written in, neither is believed. */
    await field.tap(); await page.evaluate(() => window.seen(380)); await page.waitForTimeout(600);
    for (const [name, height] of [['its row of tools left out', 420], ['no keyboard said, one there', H]]) {
        await page.evaluate((h) => window.seen(h), height); await page.waitForTimeout(600);
        await field.press('End'); await page.keyboard.type(' z'); await page.waitForTimeout(300);
        const r = await at();
        assert.ok(r.field <= 381, `${name}: the field ends at ${r.field}, the keyboard from 380`);
    }
    await field.blur(); await page.evaluate((h) => window.seen(h), H); await page.waitForTimeout(2100);
    assert.equal((await at()).app, H, 'the keyboard gone: the whole screen again');
    assert.deepEqual(errors, []);
});
