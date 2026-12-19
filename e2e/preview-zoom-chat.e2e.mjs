import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

/* THE ZOOM IN ITS CORNER (#658, 19-12, the owner on a phone and a tablet upright): a page open with the chat under it,
   − 140 % + floated over the chat's box and hid its send button. It sits in the bottom right corner of the file, never
   over the chat, its thread folded or shown; on a desktop, in the window's top bar as before. */
const said = (id, text) => `${JSON.stringify({ id: `${id}-0000-4000-8000-000000000000`.slice(0, 36), at: new Date().toISOString(), kind: 'say', text })}\n`;
const box = (page, sel) => page.locator(sel).first().evaluate((e) => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; });
const meets = (a, b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
const inside = (a, b) => a.l >= b.l - 1 && a.r <= b.r + 1 && a.t >= b.t - 1 && a.b <= b.b + 1;

test('a page open with its chat: the zoom in the corner of the file, never over the chat; phone and tablet upright; desktop as before', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const first = await b.person();
    await first.create('reader');
    assert.equal((await first.api('/api/conversations/reader/talk', { on: true })).status, 200);
    const work = join(b.dir, 'data', 'work', 'reader');
    writeFileSync(join(work, 'page.html'), `<!doctype html><title>Page</title><h1>A page</h1>${'<p>Made by its AI, to be read and zoomed.</p>'.repeat(60)}`);
    writeFileSync(join(work, '.parley', 'from-agent.jsonl'), said('z1', 'The page is /work/page.html.'));
    const fails = [];
    for (const [device, viewport, touch] of [['phone', { width: 390, height: 800 }, true], ['tablet upright', { width: 820, height: 1180 }, true], ['desktop', { width: 1366, height: 800 }, false]]) {
        const context = await b.browser.newContext({ viewport, isMobile: touch, hasTouch: touch });
        const me = await b.person({ context, at: '/?c=reader' });
        const { page } = me;
        const chatTab = page.locator('#view-chat');
        if (await chatTab.isVisible().catch(() => false) && (await chatTab.getAttribute('aria-pressed')) !== 'true') await chatTab.click();
        const link = page.locator('#simple-thread .parley-pathlink', { hasText: '/work/page.html' }).first();
        await me.until(`${device}: its message`, async () => (await link.count()) === 1, 30_000);
        await page.locator('#simple-thread textarea.parley-box').fill('A long question about the page, written while it is read, on more than one line to fill the box.');
        await link.click();
        await me.until(`${device}: the page, its zoom, the chat with it`, async () => (await page.locator('#preview-zoom').isVisible()) && (await page.evaluate(() => document.getElementById('simple-thread').parentElement.id)) === 'viewer-chat');
        await page.locator('#preview-zoom-in').click();
        await page.waitForTimeout(500);
        if (process.env.PV658_SHOTS) await page.screenshot({ path: join(process.env.PV658_SHOTS, `zoom-${device.replace(' ', '-')}-${process.env.PV658_TAG ?? 'run'}.png`) });
        if (device === 'desktop') {
            assert.equal(await page.locator('#preview-zoom').evaluate((z) => getComputedStyle(z).position), 'static', 'desktop: in the top bar, as before');
            assert.ok(inside(await box(page, '#preview-zoom'), await box(page, '#viewer-card > .row')), 'desktop: in the top bar');
        } else {
            for (const thread of ['folded', 'shown']) {
                if (thread === 'shown') { await page.locator('#viewer-last').click(); await page.waitForTimeout(500); }
                const zoom = await box(page, '#preview-zoom');
                for (const sel of ['#viewer-chat .parley-composer', '#viewer-chat .parley-send', '#viewer-chat textarea.parley-box', '#viewer-chat']) {
                    if (meets(zoom, await box(page, sel))) fails.push(`${device}, thread ${thread}: the zoom over ${sel} (${JSON.stringify(zoom)})`);
                }
                const body = await box(page, '#preview-body');
                if (!inside(zoom, body) || body.r - zoom.r > 30 || body.b - zoom.b > 30) fails.push(`${device}, thread ${thread}: not in the bottom right corner of the file (${JSON.stringify({ zoom, body })})`);
            }
            await page.locator('#viewer-last').click();
            await page.waitForTimeout(300);
            /* Still at hand: + works. */
            const before = await page.locator('#preview-zoom-now').innerText();
            await page.locator('#preview-zoom-in').click();
            assert.notEqual(await page.locator('#preview-zoom-now').innerText(), before, `${device}: + works`);
        }
        /* PAGE MODE (the pencil): its bar at the foot of the file -- « Ask the AI », Save... -- never under the zoom. */
        await page.locator('#preview-edit').click();
        await me.until(`${device}: page mode, its bar`, async () => page.locator('#edit-annot').isVisible(), 20_000);
        await page.waitForTimeout(800);
        if (process.env.PV658_SHOTS) await page.screenshot({ path: join(process.env.PV658_SHOTS, `pagemode-${device.replace(' ', '-')}-${process.env.PV658_TAG ?? 'run'}.png`) });
        if (await page.locator('#preview-zoom').isVisible()) {
            const zoom = await box(page, '#preview-zoom');
            const controls = await page.locator('#viewer #preview-body button, #viewer-chat button, #viewer-chat textarea').evaluateAll((all) => all.filter((c) => c.getClientRects().length).map((c) => { const r = c.getBoundingClientRect(); return { id: c.id || c.className || c.tagName, l: r.left, t: r.top, r: r.right, b: r.bottom }; }));
            for (const c of controls) if (meets(zoom, c)) fails.push(`${device}, page mode: the zoom over ${c.id} (${JSON.stringify(zoom)})`);
        }
        await page.locator('#edit-annot').click({ timeout: 5000 }).catch((e) => fails.push(`${device}, page mode: « Ask the AI » not reached (${String(e).split('\n')[0]})`));
        assert.deepEqual(me.errors.filter((e) => !/favicon/.test(e)), [], device);
        await context.close();
    }
    assert.deepEqual(fails, []);
});
