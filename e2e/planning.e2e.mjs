/* THE MEAL PLANNING (#715, phase 2), the whole way a person goes: « on dîne à 20 h » -- the AI makes the planning with its
   tools (tether mcp timers plan_start, in the conversation's own terminal), the page shows its steps with their hours and what
   is left, the server starts each step's timer by itself at its hour (its clock simulated: a minute is a blink), the box rings
   and says « Maintenant : ... » (a simulated one), a delay moves the next ones and the hour of the meal, « Fait » ends a step,
   « Annuler » forgets it. Desktop, tablet and phone, light and dark.
   CLAVARIUM_SHOTS: its pictures (phone 390, tablet 820, desktop 1280; light and dark), CLAVARIUM_SHOT_TAG their ending. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import WebSocket from 'ws';
import { bench, SKIP } from './bench.mjs';

const SHOTS = process.env.CLAVARIUM_SHOTS ?? '';
const TAG = process.env.CLAVARIUM_SHOT_TAG ?? '';
const SIZES = [['tel', { width: 390, height: 844 }], ['tablette', { width: 820, height: 1180 }], ['ordi', { width: 1280, height: 860 }]];

/* A voice box that only listens: what it was told to ring and say is kept; its button is pressed by the test. */
async function box(origin, key) {
    const seen = { alerts: [], speaks: 0, bytes: 0 };
    let pending = null; let refuse = false;
    const ws = new WebSocket(`${origin.replace('http', 'ws')}/c/api/box/ws`, { headers: { authorization: `Bearer ${key}` } });
    await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
    ws.on('message', (data, binary) => {
        if (binary) return;
        const m = JSON.parse(String(data));
        if (m.t === 'alert') {
            seen.alerts.push(m.text);
            if (refuse) ws.send(JSON.stringify({ t: 'ack', id: m.id, ok: false, detail: 'busy: a conversation is going on' }));
            else pending = m.id;
        } else if (m.t === 'speak.start') seen.speaks++;
        else if (m.id) ws.send(JSON.stringify({ t: 'ack', id: m.id, ok: true }));
    });
    ws.on('message', (data, binary) => { if (binary) seen.bytes += data.length; });
    ws.send(JSON.stringify({ t: 'hello', firmware: '0.1.54', capabilities: [], rssi: -50, volume: 60, muted: false, cutoff: 0.94, model: 'builtin' }));
    return { seen, ws, refuse: (on) => { refuse = on; }, press: () => { ws.send(JSON.stringify({ t: 'event', name: 'button', alert: pending })); ws.send(JSON.stringify({ t: 'ack', id: pending, ok: true })); pending = null; } };
}
const contrast = (page, a, b) => page.evaluate(([x, y]) => {
    const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const rgb = (v) => { c.clearRect(0, 0, 1, 1); c.fillStyle = '#000'; c.fillStyle = v; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3); };
    const lum = (v) => { const [r, g, bl] = rgb(v).map((n) => { const s = n / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * bl; };
    const [l1, l2] = [lum(x), lum(y)].sort((m, n) => n - m);
    return (l1 + 0.05) / (l2 + 0.05);
}, [a, b]);
const ground = (loc) => loc.evaluate((e) => { for (let n = e; n; n = n.parentElement) { const bg = getComputedStyle(n).backgroundColor; if (bg && !/rgba\(.*,\s*0\)$|transparent/.test(bg)) return bg; } return getComputedStyle(document.body).backgroundColor; });
const style = (loc, prop) => loc.evaluate((e, p) => getComputedStyle(e)[p], prop);
const shoot = async (page, name) => {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    const was = page.viewportSize();
    for (const [screen, size] of SIZES) {
        await page.setViewportSize(size);
        for (const [scheme, word] of [['light', 'clair'], ['dark', 'sombre']]) {
            await page.emulateMedia({ colorScheme: scheme });
            await page.evaluate((s) => { document.documentElement.dataset.theme = s; }, scheme);
            await page.waitForTimeout(250);
            await page.screenshot({ path: join(SHOTS, `${name}-${screen}-${word}${TAG}.png`), fullPage: false });
        }
    }
    await page.setViewportSize(was);
};


const DINNER = '[{"name":"Prepare","seconds":600},{"name":"Sauce","seconds":1200},{"name":"Oven","seconds":1800},{"name":"Pasta","seconds":720}]';

test('planning: the AI plans a dinner for 20:00, the steps start by themselves, a delay moves the rest, Done, Cancel; phone and tablet', { skip: SKIP }, async (t) => {
    /* The clock is this afternoon at 18:00 (local), running at its own pace, moved by the test. */
    const base = new Date(); base.setHours(18, 0, 0, 0);
    const real0 = Date.now(); const clock = { offset: 0 };
    const nowAt = () => base.getTime() + (Date.now() - real0) + clock.offset;
    const goTo = (hh, mm) => { const want = new Date(base); want.setHours(hh, mm, 5, 0); clock.offset += want.getTime() - nowAt(); };
    const b = await bench(t, { timersNow: nowAt, timersEveryMs: 150, timersPollMs: 500, ringGraceMs: 250, boxSpeak: async () => Buffer.alloc(6400) });
    const me = await b.person();
    const page = me.page;
    await page.setViewportSize({ width: 1280, height: 860 });
    await me.create('cuisine');
    const { code } = (await me.api('/api/boxes/code', { conversation: 'cuisine', name: 'Cuisine' })).body;
    const paired = (await me.api('/c/api/box/pair', { code, firmware: '0.1.54' })).body;
    const kitchen = await box(b.origin, paired.key); t.after(() => kitchen.ws.terminate());
    const state = async () => (await me.api('/api/conversations/cuisine/timers')).body;
    const ask = async (tool, args, mark) => { await me.type(`tether mcp timers ${tool} '${typeof args === 'string' ? args : JSON.stringify(args)}'; echo ${mark}-$((3+4))`); await me.sees(`${mark}-7`, 60_000); };
    const rows = page.locator('#cassets-detail .pl-step');
    const states = async () => rows.evaluateAll((els) => els.map((e) => e.dataset.state));
    /* Back on the Assets tab after the terminal: the entry again, until its panel is there. */
    const toAssets = async () => {
        await page.locator('#view-assets').click();
        await page.waitForTimeout(800);
        await me.until('the planning shown', async () => {
            if ((await page.locator('#cassets-detail .pl').count()) === 0 && (await page.locator('#cassets-rows .timers-entry').count()) === 1) await page.locator('#cassets-rows .timers-entry').click();
            return (await page.locator('#cassets-detail .pl-step').count()) > 0;
        });
    };
    /* The pictures resize the window: the page draws its panel again a moment after (its layout changes with its width) -- wait for it. */
    const shot = async (name) => {
        if (!SHOTS) return;
        await shoot(page, name);
        await page.waitForTimeout(1500);
        await me.until('the panel is back', async () => (await rows.count()) > 0 || (await page.locator('#cassets-detail .tm-none:visible').count()) > 0, 10_000);
    };
    const names = async () => page.locator('#cassets-detail .pl-label').allInnerTexts();

    /* the AI's tool, as its terminal runs it: plain words, hours said, never seconds */
    await ask('plan_start', `{"name":"Dinner","target_time":"20:00","steps":${DINNER}}`, 'PLAN');
    const screen = await me.screen();
    assert.match(screen, /Dinner at 8 pm: everything ends together\./);
    assert.match(screen, /Pasta: starts at 7:48 pm, twelve minutes\./);
    assert.match(screen, /Oven: starts at 7:30 pm, thirty minutes\./);
    assert.doesNotMatch(screen, /starts at [^.]*\d{3,} /, 'words, never seconds');
    await me.until('the plan on the server', async () => (await state()).plan?.steps.length === 4);
    assert.equal((await state()).timers.length, 0, 'nothing starts before its hour');

    /* the page: one entry that says the dinner and its hour, then its steps in the order they start */
    await page.locator('#view-assets').click();
    const entry = page.locator('#cassets-rows .timers-entry');
    await me.until('the Timers entry', async () => (await entry.count()) === 1);
    assert.match(await entry.innerText(), /Timers[\s\S]*Dinner 20:00/);
    await entry.click();
    await me.until('four steps', async () => (await rows.count()) === 4);
    assert.deepEqual(await names(), ['Oven', 'Sauce', 'Pasta', 'Prepare']);
    assert.deepEqual(await page.locator('#cassets-detail .pl-at').allInnerTexts(), ['19:30', '19:40', '19:48', '19:50']);
    assert.equal(await page.locator('#cassets-detail .pl-title').innerText().then((x) => x.replace(/\s+/g, ' ').trim()), 'Dinner 20:00');
    assert.deepEqual(await page.locator('#cassets-detail .pl-left').allInnerTexts(), ['30 min', '20 min', '12 min', '10 min']);
    assert.deepEqual(await states(), ['waiting', 'waiting', 'waiting', 'waiting']);
    assert.equal(await page.locator('#cassets-detail .pl-fait:visible').count(), 0, 'Done only on a step that runs');
    assert.equal(await page.locator('#cassets-detail .tm-none:visible').count(), 0, 'nothing about a timer to say: the planning is there');
    await shot('planning-attente');

    /* 19:31: the oven starts BY ITSELF -- a timer for it, a calm line, said on the box; no tile (the step is the timer) */
    goTo(19, 31);
    await me.until('the oven runs', async () => (await state()).plan?.steps.find((s) => s.name === 'Oven')?.state === 'running', 15_000);
    assert.deepEqual((await state()).timers.map((x) => [x.name, x.step]), [['Oven', '3']]);
    await me.until('its row is boxed', async () => (await states()).includes('running'), 10_000);
    assert.deepEqual(await states(), ['running', 'waiting', 'waiting', 'waiting']);
    assert.equal(await page.locator('#cassets-detail .tm-tile').count(), 0);
    assert.match(await page.locator('#cassets-detail .pl-step[data-state="running"] .pl-left').innerText(), /^28:\d\d$|^29:\d\d$/);
    assert.equal(await page.locator('#cassets-detail .pl-live').first().getAttribute('aria-live'), 'polite');
    await me.until('the box told', async () => kitchen.seen.speaks >= 1 && kitchen.seen.bytes > 0, 10_000);
    assert.ok(JSON.stringify((await me.api('/api/conversations/cuisine/talk')).body).includes('Now: oven.'), 'the calm line in the thread');
    await shot('planning-en-cours');

    /* 19:49: the sauce and the pasta started on their own: three at once (side by side) */
    goTo(19, 49);
    await me.until('three run', async () => (await states()).filter((x) => x === 'running').length === 3, 15_000);
    assert.deepEqual(await states(), ['running', 'running', 'running', 'waiting']);
    assert.equal((await state()).timers.length, 3);
    await shot('planning-parallele');

    /* the person: +5 min -- everything not done moves, the meal is at 20:05, the old hour struck, the hours that moved coloured */
    await page.locator('#cassets-detail .pl-delay').click();
    await me.until('the meal at 20:05', async () => (await state()).plan.delayMs === 300_000, 10_000);
    await me.until('the title says it', async () => /20:05/.test(await page.locator('#cassets-detail .pl-time').innerText()));
    assert.equal(await page.locator('#cassets-detail .pl-was').innerText(), '20:00');
    assert.deepEqual(await page.locator('#cassets-detail .pl-at').allInnerTexts(), ['19:30', '19:40', '19:48', '19:55']);
    assert.deepEqual(await states(), ['running', 'running', 'running', 'late']);
    assert.equal(await page.locator('#cassets-detail .pl-step[data-state="late"] .pl-shift').innerText(), '+5');
    const endOven = (await state()).timers.find((x) => x.name === 'Oven').endsAt;
    assert.equal(new Date(endOven).getHours() * 60 + new Date(endOven).getMinutes(), 20 * 60 + 5, 'the running timer moved with it');
    await shot('planning-retard');

    /* the AI: a step lengthened, in words */
    await ask('plan_delay', { seconds: 120, step: 'oven' }, 'LATE');
    assert.match(await me.screen(), /Oven: extended by two minutes, meal at 8:07 pm\./);
    await toAssets();
    await me.until('the title follows', async () => /20:07/.test(await page.locator('#cassets-detail .pl-time').innerText()), 10_000);

    /* the contrast of what is read, both themes */
    for (const scheme of ['light', 'dark']) {
        await page.evaluate((s) => { document.documentElement.dataset.theme = s; }, scheme);
        for (const sel of ['.pl-time', '.pl-was', '.pl-step[data-state="running"] .pl-left', '.pl-step[data-state="running"] .pl-label', '.pl-step[data-state="late"] .pl-at', '.pl-step[data-state="late"] .pl-left', '.pl-step[data-state="late"] .pl-label', '.pl-delay', '.pl-fait:visible', '.pl-cancel']) {
            const loc = page.locator(`#cassets-detail ${sel}`).first();
            const [fg, bg] = [await style(loc, 'color'), await ground(loc)];
            const c = await contrast(page, fg, bg);
            assert.ok(c >= 4.5, `${scheme} ${sel}: ${c.toFixed(2)} (${fg} on ${bg})`);
        }
    }
    for (const button of await page.locator('#cassets-detail .pl button:visible').all()) { const bb = await button.boundingBox(); assert.ok(bb.width >= 44 && bb.height >= 44, `${await button.innerText()}: ${bb.width}x${bb.height}`); }

    /* Done on the sauce: its timer stops without ringing, the step has its check */
    await page.locator('#cassets-detail .pl-step', { hasText: 'Sauce' }).locator('.pl-fait').click();
    await me.until('the sauce is done', async () => (await state()).plan.steps.find((s) => s.name === 'Sauce').state === 'done', 10_000);
    assert.equal((await state()).timers.some((x) => x.name === 'Sauce'), false);
    await me.until('a check in its row', async () => (await page.locator('#cassets-detail .pl-step[data-state="done"] .pl-check').count()) === 1);
    assert.equal(kitchen.seen.alerts.length, 0, 'nothing rang');

    /* the hours go by: the pasta, the oven ring on the box (as any timer), the steps are done, the dinner is ready */
    goTo(20, 8);
    await me.until('the box rings', async () => kitchen.seen.alerts.length >= 2, 15_000);
    assert.ok(kitchen.seen.alerts.includes('Pasta: ready.') && kitchen.seen.alerts.includes('Oven: ready.'), kitchen.seen.alerts.join());
    await me.until('the dinner is ready', async () => (await state()).plan?.state === 'done', 15_000);
    await me.until('the page says Ready', async () => /Ready/.test(await page.locator('#cassets-detail .pl-ready').innerText()), 10_000);
    assert.deepEqual(await states(), ['done', 'done', 'done', 'done']);
    kitchen.press();

    /* Cancel: it is forgotten, the panel says what to say */
    await page.locator('#cassets-detail .pl-cancel').click();
    await me.until('no plan', async () => !(await state()).plan, 10_000);
    await me.until('the steps go', async () => (await rows.count()) === 0);
    for (const x of (await state()).timers) await me.api(`/api/conversations/cuisine/timers/${x.id}/stop`, {});
    await me.until('the empty panel', async () => (await page.locator('#cassets-detail .tm-none:visible').count()) === 1);
    await shot('planning-vide');

    /* the planning again, in a row, by minutes from now; then a tablet and a phone on the same conversation */
    await ask('plan_start', '{"name":"Lunch","minutes_from_now":40,"mode":"series","steps":[{"name":"Prepare","seconds":600},{"name":"Rice","seconds":900},{"name":"Fish","seconds":600}]}', 'ROW');
    assert.match(await me.screen(), /Lunch at \d+(:\d\d)? [ap]m: the steps follow one another\./);
    await me.until('the plan', async () => (await state()).plan?.mode === 'series');
    await ask('plan_start', '{"steps":[{"name":"x","seconds":60}],"minutes_from_now":5}', 'TWO');
    assert.match(await me.screen(), /A planning "Lunch" is already running: plan_cancel first\./);
    for (const [name, size, mobile] of [['tablet', { width: 820, height: 1180 }, false], ['phone', { width: 390, height: 780 }, true]]) {
        const other = await b.person({ phone: mobile, at: '/?c=cuisine' });
        await other.page.setViewportSize(size);
        await other.until(`${name}: its terminal`, async () => (await other.state()) === 'live');
        await other.page.locator('#view-assets').click();
        await other.until(`${name}: the entry`, async () => (await other.page.locator('#cassets-rows .timers-entry').count()) === 1);
        await other.page.locator('#cassets-rows .timers-entry').click();
        await other.until(`${name}: the steps`, async () => (await other.page.locator('#cassets-detail .pl-step').count()) === 3);
        const wide = await other.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        assert.ok(wide <= 0, `${name}: nothing sideways (${wide})`);
        for (const button of await other.page.locator('#cassets-detail .pl button:visible').all()) { const bb = await button.boundingBox(); assert.ok(bb.width >= 44 && bb.height >= 44, `${name} ${await button.innerText()}: ${bb.width}x${bb.height}`); assert.ok(bb.x + bb.width <= size.width + 1, `${name}: inside the screen`); }
        const before = (await state()).plan.delayMs;
        const delay = other.page.locator('#cassets-detail .pl-delay');
        if (mobile) await delay.tap(); else await delay.click();
        await other.until(`${name}: five minutes later`, async () => (await state()).plan.delayMs >= before + 300_000);
    }
});

test('planning: a French page says it in French (title, buttons, thread line, what the AI is told)', { skip: SKIP }, async (t) => {
    const clock = { offset: 0 };
    const b = await bench(t, { timersNow: () => Date.now() + clock.offset, timersEveryMs: 150, timersPollMs: 500 });
    const me = await b.person({ locale: 'fr-FR' });
    await me.create('cuisine');
    await me.type('tether mcp timers plan_start \'{"name":"Dîner","minutes_from_now":30,"steps":[{"name":"Les pâtes","seconds":720},{"name":"Four","seconds":1500}]}\'; echo UN-$((0+1))');
    await me.sees('UN-1', 60_000);
    assert.match(await me.screen(), /Dîner à \d+ h(?: \d\d)? : tout finit ensemble\./);
    assert.match(await me.screen(), /Les pâtes : démarre à \d+ h(?: \d\d)?, douze minutes\./);
    await me.page.locator('#view-assets').click();
    await me.until('the entry', async () => (await me.page.locator('#cassets-rows .timers-entry').count()) === 1);
    assert.match(await me.page.locator('#cassets-rows .timers-entry').innerText(), /Minuteurs[\s\S]*Dîner \d\d:\d\d/);
    await me.page.locator('#cassets-rows .timers-entry').click();
    await me.until('its steps', async () => (await me.page.locator('#cassets-detail .pl-step').count()) === 2);
    assert.equal(await me.page.locator('#cassets-detail .pl-delay').innerText(), '+5 min');
    clock.offset += 6 * 60_000;
    await me.until('the oven runs', async () => (await me.page.locator('#cassets-detail .pl-step[data-state="running"] .pl-fait').count()) === 1, 15_000);
    assert.equal(await me.page.locator('#cassets-detail .pl-fait:visible').innerText(), 'Fait');
    assert.equal(await me.page.locator('#cassets-detail .pl-cancel').innerText(), 'Annuler');
    await me.until('the thread line', async () => JSON.stringify((await me.api('/api/conversations/cuisine/talk')).body).includes('Maintenant : four.'), 10_000);
});
