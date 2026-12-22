/* THE MACHINE LINE SAYS WHERE IT STANDS, in the person's language (#717, 21-12, the owner on a French phone): « Disque à 85 % »
   stayed orange with « See what takes room » and « Give it more disk... » (English) while the disk was at 74 %.
   Here, on a French phone: the alert is in French (the buttons too); the disk back under, the line that follows says
   « Disque 85 % → 70 % : réglé. », the alert is folded and has none of its buttons, nothing is orange.
   An alert whose line never came (the thread has none, the machine looks well) is a calm trace, no longer asked for.
   CLAVARIUM_SHOTS: its pictures (phone 390, tablet 820, desktop 1280; light and dark), CLAVARIUM_SHOT_TAG their ending. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

const SHOTS = process.env.CLAVARIUM_SHOTS ?? '';
const TAG = process.env.CLAVARIUM_SHOT_TAG ?? '';
const SIZES = [['telephone', { width: 390, height: 844 }], ['tablette', { width: 820, height: 1180 }], ['ordinateur', { width: 1280, height: 860 }]];
const vmHome = (b, name) => join(b.dir, 'vms', `clv-${name}`);
const disk = (b, name, percent) => writeFileSync(join(vmHome(b, name), 'health.json'), JSON.stringify({ diskLeftMb: Math.round(8000 * (100 - percent) / 100) }));
const shoot = async (page, name) => {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    const was = page.viewportSize();
    for (const [screen, size] of SIZES) {
        await page.setViewportSize(size);
        for (const scheme of ['light', 'dark']) {
            await page.emulateMedia({ colorScheme: scheme });
            await page.waitForTimeout(250);
            await page.screenshot({ path: join(SHOTS, `${name}-${screen}-${scheme}${TAG}.png`), fullPage: true });
        }
    }
    await page.setViewportSize(was);
};
const ENGLISH = /See what takes room|Give it more disk|More memory|Restart\.\.\.|✓ Seen|Seen \d|came loose|Disk at|Disk \d+ %/;

test('a French phone: the alert in French, then the line that says it is settled; a stale alert is a calm trace (#717)', { skip: SKIP }, async (t) => {
    let offset = 0;
    const b = await bench(t, { healthNow: () => Date.now() + offset });
    const me = await b.person({ phone: true, locale: 'fr-FR' });
    await me.page.context().addInitScript(() => { try { localStorage.setItem('clavarium-theme', 'system'); } catch { /* */ } });
    await me.page.reload();
    const look = async (name) => { await me.api(`/api/conversations/${name}/health`, {}); await me.api(`/api/conversations/${name}/health`, {}); };
    const lines = async (name) => (await me.api(`/api/conversations/${name}/talk`)).body.messages.filter((m) => m.from === 'system' && m.topic === 'Machine');
    const chat = async () => { if (await me.page.locator('#view-chat').isVisible()) await me.page.locator('#view-chat').click(); await me.page.waitForTimeout(700); };
    const thread = async () => (await me.page.locator('#simple-thread').innerText());

    await me.create('disque');
    await me.api('/api/conversations/disque/talk', { on: true });
    disk(b, 'disque', 85);
    await look('disque');
    offset = 61 * 60_000;
    await look('disque');
    await me.until('the alert is said', async () => (await lines('disque')).some((l) => l.event === 'machine-problem' && l.level === 'needs-you'));
    await chat();
    await me.until('the Machine block', async () => /Machine/.test(await me.page.locator('#simple-thread .parley-issue').first().innerText().catch(() => '')));
    await me.page.locator('#simple-thread .parley-issue-more').first().click();
    const open = await thread();
    assert.match(open, /Disque à 85 %/, 'the alert in French');
    assert.match(open, /Voir ce qui prend de la place/, 'its button in French');
    assert.doesNotMatch(open, ENGLISH, 'no English in a French screen');
    assert.doesNotMatch(await me.page.locator('#health-strip').innerText(), /See the terminal|Seen|Restart|More memory|Give it/, 'the strip too');
    await shoot(me.page, 'alerte-fr');

    /* The thread has not the line that follows (as when it was missed), and the machine looks well: a calm trace. */
    let hide = false;
    await me.page.route('**/api/conversations/disque/talk*', async (route) => {
        if (!hide) { await route.continue(); return; }
        const response = await route.fetch();
        let json; try { json = await response.json(); } catch { await route.fulfill({ response }); return; }
        if (Array.isArray(json?.messages)) json.messages = json.messages.filter((m) => !(m.from === 'system' && m.event === 'machine-ok'));
        await route.fulfill({ response, json });
    });
    disk(b, 'disque', 70);
    await look('disque');
    await me.until('the line that follows is made, with both numbers', async () => (await lines('disque')).some((l) => l.event === 'machine-ok'));
    const fixed = (await lines('disque')).find((l) => l.event === 'machine-ok');
    assert.deepEqual(fixed.text, { k: 'health-fixed-disk', v: { from: 85, to: 70 }, t: 'Disk 85 % → 70 %: settled.' });
    hide = true;
    await me.page.reload(); await chat();
    await me.until('the stale alert has no buttons', async () => !/Voir ce qui prend de la place|Plus de disque/.test(await me.page.locator('#simple-thread').innerText()));
    assert.equal(await me.page.locator('#simple-thread .parley-issue[data-tone="warn"], #simple-thread .parley-issue[data-tone="bad"]').count(), 0, 'nothing orange');
    assert.doesNotMatch(await thread(), ENGLISH);
    hide = false;

    /* The line that follows, as the server says it: the alert folded, « réglé », nothing orange, none of its buttons. */
    await me.page.reload(); await chat();
    await me.page.locator('#simple-thread .parley-issue-more').first().click();
    await me.until('settled, in French', async () => /Disque 85 % → 70 % : réglé\./.test(await thread()));
    assert.equal(await me.page.locator('#simple-thread .parley-issue[data-tone="warn"], #simple-thread .parley-issue[data-tone="bad"]').count(), 0, 'nothing orange');
    assert.doesNotMatch(await thread(), /Voir ce qui prend de la place|Plus de disque/, 'its buttons gone');
    assert.doesNotMatch(await thread(), ENGLISH);
    await shoot(me.page, 'regle-fr');
    assert.deepEqual(me.errors, []);
});
