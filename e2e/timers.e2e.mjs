/* TIMERS AND STOPWATCH (#715, phase 1), the whole way a person goes: the AI makes them with its tools (tether mcp timers,
   in the conversation's own terminal), the page shows tiles that count down, the server rings by itself at the hour (its
   clock simulated: a minute is a blink) -- a calm line in the thread, a ring and a spoken sentence on the conversation's voice
   box (a simulated one) -- and the person adds a minute or stops it. Desktop, tablet and phone, light and dark.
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

test('timers: the AI makes them, tiles count down, they ring by themselves on the box, +1 min, Stop; phone and tablet', { skip: SKIP }, async (t) => {
    const clock = { offset: 0 };
    const b = await bench(t, { timersNow: () => Date.now() + clock.offset, timersEveryMs: 150, timersPollMs: 500, ringGraceMs: 250, boxSpeak: async () => Buffer.alloc(6400) });
    const me = await b.person();
    const page = me.page;
    await page.setViewportSize({ width: 1280, height: 860 });
    await me.create('cuisine');
    const { code } = (await me.api('/api/boxes/code', { conversation: 'cuisine', name: 'Cuisine' })).body;
    const paired = (await me.api('/c/api/box/pair', { code, firmware: '0.1.54' })).body;
    const kitchen = await box(b.origin, paired.key); t.after(() => kitchen.ws.terminate());
    const state = async () => (await me.api('/api/conversations/cuisine/timers')).body;
    /* Back on the Assets tab after the terminal: the entry again, until its tiles are there (the tab's own steps settle in a moment). */
    const toAssets = async () => {
        await page.locator('#view-assets').click();
        await page.waitForTimeout(800);   // the tab draws what it was given again (what is left of the old panel goes with it)
        await me.until('the tiles shown', async () => {
            if ((await page.locator('#cassets-detail .tm-grid').count()) === 0 && (await page.locator('#cassets-rows .timers-entry').count()) === 1) await page.locator('#cassets-rows .timers-entry').click();
            return (await page.locator('#cassets-detail .tm-grid').count()) === 1 && (await page.locator('#cassets-detail .tm-grid').isVisible());
        });
        await page.waitForTimeout(500);
        await me.until('and still there', async () => (await page.locator('#cassets-detail .tm-grid').count()) === 1);
    };
    const advance = async (seconds) => { clock.offset += seconds * 1000; };
    const ask = async (tool, args, mark) => { await me.type(`tether mcp timers ${tool} '${JSON.stringify(args)}'; echo ${mark}-$((3+4))`); await me.sees(`${mark}-7`, 60_000); };

    /* the AI's tools, as its terminal runs them: the answer is in plain words, never seconds */
    await me.type(`tether mcp timers timer_start '{"name":"Pasta","seconds":750}'; tether mcp timers timer_start '{"name":"Sauce","seconds":180}'; tether mcp timers timer_start '{"name":"Oven","seconds":1500}'; tether mcp timers stopwatch_start '{"name":"Chrono"}'; echo FOUR-$((2+2))`);
    await me.sees('FOUR-4', 90_000);
    const screen = await me.screen();
    assert.match(screen, /Timer "Pasta" started: twelve minutes and thirty seconds \(id 1\)\./);
    assert.doesNotMatch(screen, /started: \d/, "words, never digits of seconds");
    await me.until('four on the server', async () => (await state()).timers.length === 4);
    assert.deepEqual((await state()).timers.map((x) => x.name), ['Sauce', 'Pasta', 'Oven', 'Chrono'], 'the soonest first, the stopwatch last');

    /* the tiles, in Assets: an entry that says how many run */
    await page.locator('#view-assets').click();
    const entry = page.locator('#cassets-rows .timers-entry');
    await me.until('the Timers entry', async () => (await entry.count()) === 1);
    assert.match(await entry.innerText(), /Timers[\s\S]*4 running/);
    await entry.click();
    const tiles = page.locator('#cassets-detail .tm-tile');
    await me.until('four tiles', async () => (await tiles.count()) === 4);
    assert.deepEqual(await tiles.locator('.tm-name').allInnerTexts(), ['Sauce', 'Pasta', 'Oven', 'Chrono']);
    assert.equal(await page.locator('#cassets-detail .tm-tile[data-soon="true"] .tm-name').innerText(), 'Sauce', 'the one that ends first stands out');
    assert.equal(await page.locator('#cassets-detail').getByText('+ Timer').count(), 0, 'no tile to add one: they are made by voice');
    /* time left big, counting down by itself */
    const sauce = tiles.nth(0);
    const left = async () => { const [m, s] = (await sauce.locator('.tm-time').innerText()).split(':').map(Number); return m * 60 + s; };
    const first = await left();
    assert.ok(first <= 180 && first >= 170, `${first}`);
    await me.until('the count goes down', async () => (await left()) < first, 5000);
    await shoot(page, 'minuteurs-en-cours');

    /* targets of 44 px, in both themes the contrast of the time and of the buttons */
    for (const button of await tiles.locator('button:visible').all()) { const box2 = await button.boundingBox(); assert.ok(box2.width >= 44 && box2.height >= 44, `${await button.innerText()}: ${box2.width}x${box2.height}`); }
    for (const scheme of ['light', 'dark']) {
        await page.evaluate((s) => { document.documentElement.dataset.theme = s; }, scheme);
        for (const sel of ['.tm-tile:nth-child(2) .tm-time', '.tm-tile:nth-child(1) .tm-time', '.tm-tile:nth-child(2) .tm-name', '.tm-tile:nth-child(2) .tm-more', '.tm-tile:nth-child(2) .tm-stop']) {
            const loc = page.locator(`#cassets-detail ${sel}`);
            const c = await contrast(page, await style(loc, 'color'), await ground(loc));
            assert.ok(c >= 4.5, `${scheme} ${sel}: ${c.toFixed(2)}`);
        }
    }

    /* rings by itself at the hour: nobody asked -- the tile turns orange and says Ready, one calm line in the thread, the box rung and told */
    await advance(181);
    await me.until('the Sauce rings on the server', async () => (await state()).timers.find((x) => x.name === 'Sauce')?.state === 'ringing', 10_000);
    const ringing = page.locator('#cassets-detail .tm-tile[data-state="ringing"]');
    await me.until('its tile rings', async () => (await ringing.count()) === 1);
    assert.equal(await ringing.locator('.tm-ready').innerText(), 'Ready');
    assert.match(await page.locator('#cassets-detail .tm-live').innerText(), /Sauce: ready/, 'announced');
    assert.equal(await page.locator('#cassets-detail .tm-live').getAttribute('aria-live'), 'polite');
    await me.until('the box rung and told', async () => kitchen.seen.alerts.length === 1 && kitchen.seen.speaks >= 1 && kitchen.seen.bytes > 0, 10_000);
    assert.deepEqual(kitchen.seen.alerts, ['Sauce: ready.']);
    const thread = (await me.api('/api/conversations/cuisine/talk')).body;
    assert.ok(JSON.stringify(thread).includes('Sauce: ready.'), 'the calm line in the thread');
    for (const scheme of ['light', 'dark']) {
        await page.evaluate((s) => { document.documentElement.dataset.theme = s; }, scheme);
        for (const sel of ['.tm-ready', '.tm-name', '.tm-stop', '.tm-more']) {
            const loc = ringing.locator(sel);
            const c = await contrast(page, await style(loc, 'color'), await ground(loc));
            assert.ok(c >= 4.5, `ringing ${scheme} ${sel}: ${c.toFixed(2)}`);
        }
    }
    await shoot(page, 'minuteurs-sonne');

    /* +1 min: it starts again for a minute; rings again; Stop silences it and the tile goes */
    await ringing.locator('.tm-more').click();
    await me.until('a minute again', async () => (await state()).timers.find((x) => x.name === 'Sauce')?.state === 'running');
    await me.until('its tile counts', async () => (await page.locator('#cassets-detail .tm-tile[data-state="ringing"]').count()) === 0);
    const again = (await state()).timers.find((x) => x.name === 'Sauce');
    assert.ok(again.remainingMs > 55_000 && again.remainingMs <= 60_000, `${again.remainingMs}`);
    await advance(61);
    await me.until('it rings again', async () => (await page.locator('#cassets-detail .tm-tile[data-state="ringing"]').count()) === 1);
    await me.until('the box rung again', async () => kitchen.seen.alerts.length === 2, 10_000);
    await page.locator('#cassets-detail .tm-tile[data-state="ringing"] .tm-stop').click();
    await me.until('silenced, its tile gone', async () => (await tiles.count()) === 3 && (await state()).timers.every((x) => x.name !== 'Sauce'));
    assert.match(await entry.innerText(), /3 running/);

    /* a press on the box silences it too */
    await advance(750);
    await me.until('the Pasta rings', async () => (await state()).timers.find((x) => x.name === 'Pasta')?.state === 'ringing', 10_000);
    await me.until('the box rung for it', async () => kitchen.seen.alerts.length === 3, 10_000);
    kitchen.press();
    await me.until('the press silenced it', async () => (await state()).timers.every((x) => x.name !== 'Pasta'), 10_000);

    /* a box that refuses (a conversation is going on): the ring is not lost -- tried again later, said in the thread, never forever */
    kitchen.refuse(true);
    await ask('timer_start', { name: 'Tea', seconds: 30 }, 'TEA');
    await advance(31);
    await me.until('the box refused', async () => kitchen.seen.alerts.length === 4, 10_000);
    await me.until('the thread says so', async () => JSON.stringify((await me.api('/api/conversations/cuisine/talk')).body).includes('the box did not ring (a conversation is going on), trying again.'), 10_000);
    kitchen.refuse(false);
    await advance(21);
    await me.until('tried again, and it rang', async () => kitchen.seen.alerts.length === 5, 10_000);
    kitchen.press();
    await me.until('Tea silenced', async () => (await state()).timers.every((x) => x.name !== 'Tea'), 10_000);

    /* twenty at most; the stopwatch laps */
    await me.type('for i in $(seq 1 18); do tether mcp timers timer_start "{\\"name\\":\\"Dish $i\\",\\"seconds\\":$((i*300))}" >/dev/null; done; echo TWENTY-$((10*2))');
    await me.sees('TWENTY-20', 120_000);
    await me.until('twenty on the server', async () => (await state()).timers.length === 20, 30_000);
    await ask('timer_start', { name: 'One too many', seconds: 60 }, 'MORE');
    assert.match(await me.screen(), /At most 20 timers at once/);
    assert.equal((await state()).timers.length, 20);
    await toAssets();
    try { await me.until('twenty tiles', async () => (await tiles.count()) === 20); } catch (e) { throw new Error(`${e.message}: ${await tiles.count()} tiles, grid ${await page.locator('#cassets-detail .tm-grid').count()}, detail: ${(await page.locator('#cassets-detail').innerText()).slice(0, 300)}`); }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 0, `nothing sideways (${overflow})`);
    await shoot(page, 'minuteurs-vingt');
    await page.locator('#cassets-detail .tm-tile[data-type="stopwatch"] .tm-lap').click();
    await me.until('a lap on the stopwatch', async () => (await state()).timers.find((x) => x.type === 'stopwatch').laps.length === 1);
    await me.until('its lap shown', async () => /Lap 1/.test(await page.locator('#cassets-detail .tm-tile[data-type="stopwatch"] .tm-note').innerText()));

    /* the same on a tablet and on a phone, another person's screen on the same conversation: the tiles fit, the buttons are a finger wide */
    for (const [name, size, mobile] of [['tablet', { width: 820, height: 1180 }, false], ['phone', { width: 390, height: 780 }, true]]) {
        const other = await b.person({ phone: mobile, at: '/?c=cuisine' });
        await other.page.setViewportSize(size);
        await other.until(`${name}: its terminal`, async () => (await other.state()) === 'live');
        await other.page.locator('#view-assets').click();
        await other.until(`${name}: the entry`, async () => (await other.page.locator('#cassets-rows .timers-entry').count()) === 1);
        await other.page.locator('#cassets-rows .timers-entry').click();
        await other.until(`${name}: the tiles`, async () => (await other.page.locator('#cassets-detail .tm-tile').count()) === 20);
        const wide = await other.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        assert.ok(wide <= 0, `${name}: nothing sideways (${wide})`);
        const first2 = other.page.locator('#cassets-detail .tm-tile').first();
        for (const button of await first2.locator('button:visible').all()) { const bb = await button.boundingBox(); assert.ok(bb.width >= 44 && bb.height >= 44, `${name} ${await button.innerText()}: ${bb.width}x${bb.height}`); assert.ok(bb.x + bb.width <= size.width + 1, `${name}: inside the screen`); }
        /* a tap on +1 min of the soonest one adds a minute */
        const before = (await state()).timers.find((x) => x.name === 'Dish 1').endsAt;
        const more = other.page.locator('#cassets-detail .tm-tile', { hasText: 'Dish 1' }).first().locator('.tm-more');
        if (mobile) await more.tap(); else await more.click();
        await other.until(`${name}: a minute more`, async () => (await state()).timers.find((x) => x.name === 'Dish 1').endsAt >= before + 60_000);
    }

    /* nothing left: the panel says so, and what to say */
    for (const x of (await state()).timers) await me.api(`/api/conversations/cuisine/timers/${x.id}/stop`, {});
    await me.until('no tiles', async () => (await tiles.count()) === 0);
    assert.match(await page.locator('#cassets-detail .tm-none').innerText(), /Say: .a 10 minute timer./);
    await shoot(page, 'minuteurs-vide');
});

test('timers: a French page says them in French (tiles, thread line, what the AI is told)', { skip: SKIP }, async (t) => {
    const clock = { offset: 0 };
    const b = await bench(t, { timersNow: () => Date.now() + clock.offset, timersEveryMs: 150, timersPollMs: 500 });
    const me = await b.person({ locale: 'fr-FR' });
    await me.create('cuisine');
    await me.type('tether mcp timers timer_start \'{"name":"Les pates","seconds":750}\'; echo UN-$((0+1))');
    await me.sees('UN-1', 60_000);
    assert.match(await me.screen(), /Minuteur « Les pates » lancé : douze minutes et trente secondes \(id 1\)\./);
    await me.page.locator('#view-assets').click();
    await me.until('the entry', async () => (await me.page.locator('#cassets-rows .timers-entry').count()) === 1);
    assert.match(await me.page.locator('#cassets-rows .timers-entry').innerText(), /Minuteurs[\s\S]*1 en cours/);
    await me.page.locator('#cassets-rows .timers-entry').click();
    await me.until('its tile', async () => (await me.page.locator('#cassets-detail .tm-tile').count()) === 1);
    assert.equal(await me.page.locator('#cassets-detail .tm-more').innerText(), '+1 min');
    clock.offset += 751_000;
    await me.until('it rings', async () => (await me.page.locator('#cassets-detail .tm-tile[data-state="ringing"] .tm-ready').count()) === 1, 15_000);
    assert.equal(await me.page.locator('#cassets-detail .tm-ready').innerText(), 'Prêt');
    await me.until('the thread line', async () => JSON.stringify((await me.api('/api/conversations/cuisine/talk')).body).includes('Les pates : prêt.'), 10_000);
});
