import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

/* THE CHAT KEEPS ITS PLACE (#652, 19-12, the owner on a tablet upright): a file opened from the chat (a page, a picture,
   a PDF) or a list it offers, then closed: the chat is back exactly where it was read -- not at its very top -- and at
   its newest when it was there. On a tablet upright, a phone and a desktop. */
const at = (s) => new Date(Date.now() - 600_000 + s * 1000).toISOString();
const line = (id, s, rest) => `${JSON.stringify({ id: `${id}-0000-4000-8000-000000000000`.slice(0, 36), at: at(s), ...rest })}\n`;
function smallPdf() {
    const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 144] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>', null,
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
    const stream = 'BT /F1 18 Tf 20 100 Td (Hello from a tool) Tj ET';
    objects[3] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
    let out = '%PDF-1.4\n'; const offsets = [];
    objects.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const xref = out.length;
    out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}`;
    out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return Buffer.from(out, 'latin1');
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR4nGP8z8Dwn4GBgYGJAQoYQQwAHhYCAPmBfFgAAAAASUVORK5CYII=', 'base64');

test('a preview opened from the chat and closed: the chat where it was read, or at its newest; tablet upright, phone, desktop; page, picture, PDF, list', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const first = await b.person();
    await first.create('reader');
    assert.equal((await first.api('/api/conversations/reader/talk', { on: true })).status, 200);
    const made = (await first.api('/api/binder', { op: 'create-list', args: { template: 'batches' } })).body.data;
    await first.api('/api/binder', { op: 'grant', args: { list: made.id, to: 'conversation:reader', access: 'write' } });
    await first.api('/api/binder', { op: 'add', args: { list: made.id, title: 'A first card' } });
    const work = join(b.dir, 'data', 'work', 'reader');
    writeFileSync(join(work, 'page.html'), '<!doctype html><title>Page</title><h1>A page</h1><p>Made by its AI.</p>');
    writeFileSync(join(work, 'chart.png'), PNG);
    writeFileSync(join(work, 'summary.pdf'), smallPdf());
    const offer = (tag) => `${tag}: the page /work/page.html, the picture /work/chart.png, the PDF /work/summary.pdf, and [Batches](list:${made.id}).`;
    let jsonl = '';
    for (let i = 0; i < 90; i++) {
        const text = i === 45 ? offer('Middle') : i === 89 ? offer('Last') : `Message ${i}: ${'a few words of the conversation, '.repeat(3)}and its end.`;
        jsonl += line(`m${String(i).padStart(3, '0')}`, i, { kind: 'say', text });
    }
    writeFileSync(join(work, '.parley', 'from-agent.jsonl'), jsonl);

    const kinds = [['page', (m) => m.locator('.parley-pathlink', { hasText: '/work/page.html' })], ['picture', (m) => m.locator('.parley-pathlink', { hasText: '/work/chart.png' })],
        ['pdf', (m) => m.locator('.parley-pathlink', { hasText: '/work/summary.pdf' })], ['list', (m) => m.locator('.parley-refchip', { hasText: 'Batches' })]];
    const fails = [];
    for (const [device, viewport, touch] of [['tablet upright', { width: 820, height: 1180 }, true], ['phone', { width: 390, height: 800 }, true], ['desktop', { width: 1366, height: 800 }, false]]) {
        const context = await b.browser.newContext({ viewport, isMobile: touch, hasTouch: touch });
        const me = await b.person({ context, at: '/?c=reader' });
        const { page } = me;
        const chatTab = page.locator('#view-chat');
        if (await chatTab.isVisible().catch(() => false) && (await chatTab.getAttribute('aria-pressed')) !== 'true') await chatTab.click();
        const said = (tag) => page.locator('#simple-thread .parley-said[data-from=agent]', { hasText: `${tag}: the page` }).first();
        await me.until('the whole conversation', async () => (await said('Last').count()) === 1, 30_000);
        const where = () => page.locator('#simple-thread .parley-thread').evaluate((th) => ({ top: Math.round(th.scrollTop), gap: Math.round(th.scrollHeight - th.scrollTop - th.clientHeight), height: th.clientHeight }));
        const openClose = async (kind, link) => {
            await link.click();
            await me.until(`${device}: the ${kind} open, the chat with it`, async () => (await page.locator('#viewer').isVisible()) && (await page.evaluate(() => document.getElementById('simple-thread').parentElement.id)) === 'viewer-chat');
            await page.waitForTimeout(600);
            await page.locator('#preview-close').click();
            await me.until(`${device}: the ${kind} closed`, async () => !(await page.locator('#viewer').isVisible()));
            await page.waitForTimeout(600);
        };
        for (const [kind, linkOf] of kinds) {
            /* Read in the middle: its links in sight, the conversation above and below. */
            const middle = said('Middle');
            await middle.evaluate((m) => m.scrollIntoView({ block: 'center' }));
            await page.waitForTimeout(400);
            const before = await where();
            assert.ok(before.top > 200 && before.gap > 200, `${device}: in the middle (${JSON.stringify(before)})`);
            await openClose(kind, linkOf(middle));
            const after = await where();
            if (Math.abs(after.top - before.top) > 2) fails.push(`${device} ${kind} middle: ${before.top} -> ${after.top}`);
            /* At its newest. */
            await page.locator('#simple-thread .parley-thread').evaluate((th) => { th.scrollTop = th.scrollHeight; });
            await page.waitForTimeout(400);
            assert.ok((await where()).gap < 2, `${device}: at its newest`);
            await openClose(kind, linkOf(said('Last')));
            const end = await where();
            if (end.gap > 2) fails.push(`${device} ${kind} newest: ${end.gap} px above it (top ${end.top})`);
        }
        if (device === 'tablet upright' && process.env.PV652_SHOTS) {
            await said('Middle').evaluate((m) => m.scrollIntoView({ block: 'center' }));
            await page.waitForTimeout(400);
            await openClose('page', kinds[0][1](said('Middle')));
            await page.screenshot({ path: join(process.env.PV652_SHOTS, `tablet-upright-after-close-${process.env.PV652_TAG ?? 'run'}.png`) });
        }
        assert.deepEqual(me.errors, [], device);
        await context.close();
    }
    assert.deepEqual(fails, []);
});
