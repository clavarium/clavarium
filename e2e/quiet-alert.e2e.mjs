/* THE MACHINE SHORT, SAID QUIETLY (#710, 21-12, the owner): at its AI's first level (81 % of the disk) its person's thread
   shows nothing -- its AI is told in its docket and settles it; settled, ONE calm line with both numbers. An alert that
   LASTS an hour (the clock of the machines' health is made to pass), or from 90 %, shows as « Machine », short, in the
   reader's words; a severe one (the machine does not answer) is there at once.
   CLAVARIUM_SHOTS: its pictures (phone 390, tablet 820, desktop 1280; light and dark), CLAVARIUM_SHOT_TAG their ending. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

const SHOTS = process.env.CLAVARIUM_SHOTS ?? '';
const TAG = process.env.CLAVARIUM_SHOT_TAG ?? '';
const SIZES = [['phone', { width: 390, height: 844 }], ['tablet', { width: 820, height: 1180 }], ['desktop', { width: 1280, height: 860 }]];
const vmHome = (b, name) => join(b.dir, 'vms', `clv-${name}`);
/* Its disk, this % used (8000 MB: the probe of the stand-in). */
const disk = (b, name, percent, more = {}) => writeFileSync(join(vmHome(b, name), 'health.json'), JSON.stringify({ diskLeftMb: Math.round(8000 * (100 - percent) / 100), ...more }));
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
    await page.emulateMedia({ colorScheme: 'dark' });
};

test('the machine short, quietly: its AI only at 81 %, one calm line once settled; « Machine » once it lasts an hour; a severe one at once', { skip: SKIP }, async (t) => {
    let offset = 0;
    const b = await bench(t, { healthNow: () => Date.now() + offset });
    const me = await b.person();
    await me.page.context().addInitScript(() => { try { localStorage.setItem('clavarium-theme', 'system'); } catch { /* */ } });
    await me.page.emulateMedia({ colorScheme: 'dark' });
    await me.page.reload();
    const look = async (name) => { await me.api(`/api/conversations/${name}/health`, {}); await me.api(`/api/conversations/${name}/health`, {}); };
    const lines = async (name) => (await me.api(`/api/conversations/${name}/talk`)).body.messages.filter((m) => m.from === 'system' && m.topic === 'Machine');
    const docket = async (name) => (await me.api(`/api/conversations/${name}/docket`)).body.events.filter((e) => e.kind === 'machine-health').map((e) => e.text);
    const chat = async () => { if (await me.page.locator('#view-chat').isVisible()) await me.page.locator('#view-chat').click(); await me.page.waitForTimeout(600); };

    /* 1. At 81 %: its AI is told; its person's thread says nothing of it. */
    await me.create('quiet');
    await me.api('/api/conversations/quiet/talk', { on: true });
    disk(b, 'quiet', 81);
    await look('quiet');
    await me.until('its AI has it in its docket', async () => (await docket('quiet')).some((x) => /^Disk of your machine at 81%/.test(x)));
    assert.deepEqual((await lines('quiet')).filter((l) => l.level === 'needs-you'), [], 'nothing for the person');
    assert.equal(await me.page.locator('#health-strip').isVisible(), false, 'no strip');
    await chat();
    assert.equal(await me.page.locator('#simple-thread .parley-issue').count(), 0, 'no red block in the thread');
    await shoot(me.page, 'alerte-active-81');

    /* 2. Back to 70 %: one calm line, both numbers, once. */
    disk(b, 'quiet', 70);
    await look('quiet');
    await me.until('one calm line', async () => (await lines('quiet')).some((l) => l.event === 'machine-ok'));
    await look('quiet');
    const done = (await lines('quiet')).filter((l) => l.event === 'machine-ok');
    assert.equal(done.length, 1, 'once');
    assert.deepEqual(done[0].text, { k: 'health-done-disk', v: { from: 81, to: 70 }, t: 'Done: disk freed (81% → 70%).' });
    await chat();
    await me.until('said in the thread', async () => /Done: disk freed \(81% → 70%\)\./.test(await me.page.locator('#simple-thread').innerText()));
    await shoot(me.page, 'alerte-retombee');

    /* 3. At 82 % for more than an hour: « Machine », short, with Make it larger. */
    await me.create('lasting');
    await me.api('/api/conversations/lasting/talk', { on: true });
    disk(b, 'lasting', 82);
    await look('lasting');
    assert.deepEqual((await lines('lasting')).filter((l) => l.level === 'needs-you'), [], 'at first: nothing');
    offset = 61 * 60_000;
    await look('lasting');
    await me.until('it lasts: said', async () => (await lines('lasting')).some((l) => l.event === 'machine-problem' && l.level === 'needs-you'));
    const long = (await lines('lasting')).find((l) => l.event === 'machine-problem');
    assert.deepEqual([long.text, long.brief], [{ k: 'health-disk-high', v: { pct: 82 }, t: 'Disk at 82%.' }, { k: 'health-title', t: 'Machine' }]);
    await chat();
    await me.until('the block says Machine', async () => /Machine/.test(await me.page.locator('#simple-thread .parley-issue').first().innerText().catch(() => '')));
    assert.doesNotMatch(await me.page.locator('#simple-thread').innerText(), /Said to its agent|Souci|trouble/i);
    await shoot(me.page, 'alerte-longue-1h');

    /* 4. A severe one, at once: the machine does not answer. */
    await me.create('severe');
    await me.api('/api/conversations/severe/talk', { on: true });
    writeFileSync(join(vmHome(b, 'severe'), 'health.json'), JSON.stringify({ silent: true }));
    await me.api('/api/conversations/severe/health', {});
    await me.until('said at once', async () => (await lines('severe')).some((l) => l.tone === 'bad' && l.level === 'needs-you'));
    await chat();
    await shoot(me.page, 'alerte-grave');
    assert.deepEqual(me.errors, []);
});
