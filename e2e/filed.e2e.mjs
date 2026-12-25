import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';
import { retagKnown } from '../server/topics.mjs';
import { parleyVersion } from '../server/parley.mjs';

/* FILED BY THE AI (25-12): a message of the person written in « All » and put by the AI under a subject says so in one
   short line (« Filed by the AI ») with one touch to put it back in « All ». Its words never change; it stays seen in
   « All » AND in its subject; nothing disappears. A REALISTIC thread: the machine's own lines, messages, two declared
   subjects, one message filed by the AI, one the person put under a subject himself, one free.
   CLAVARIUM_SHOTS=dir: each screen is also photographed, light and dark. */
const SHOTS = process.env.CLAVARIUM_SHOTS;
const SCREENS = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };
const at = (s) => new Date(Date.now() - 600_000 + s * 1000).toISOString();
const id = (n, tail = '0000') => `${String(n).padStart(8, '0')}-0000-4000-8000-00000000${tail}`;
const row = (n, s, rest) => `${JSON.stringify({ id: id(n), at: at(s), ...rest })}\n`;
const lineOf = (n, s, event, level, topic, text, extra = {}) => ({ id: id(n, '00aa'), at: at(s), from: 'system', kind: 'system', choices: [], event, text, level, ...(topic ? { topic } : {}), actions: [], ...extra });
const SYSTEM_LINES = [
    lineOf(1, 4, 'sent', 'news', 'Sent', 'Sent: clavarium → next, 2 commits.', { brief: 'next' }),
    lineOf(2, 6, 'checking', 'trace', 'Checking', 'Not online yet: clavarium → next (abc1234) is being checked before it is sent.', { brief: 'next' }),
    lineOf(3, 13, 'restarted', 'news', 'Restarted', 'Its machine was restarted: the tool started again.'),
];
const FILED = 'The kitchen box does not answer since this morning';
const OWN = 'About the review of the threads, my own choice';
const FREE = 'A free word in All';
const shot = async (me, name, show = async () => {}) => {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    for (const theme of ['light', 'dark']) {
        await me.page.emulateMedia({ colorScheme: theme });
        await me.page.waitForTimeout(400);
        await show();
        await me.page.screenshot({ path: join(SHOTS, `${name}-${theme}.png`) });
    }
};

for (const device of ['desktop', 'phone']) {
    test(`filed by the AI: the mention in All and in its subject, « Put back » returns it to All, nothing disappears (${device})`, { skip: SKIP || (!retagKnown(parleyVersion()) && 'Parley does not know retag yet (0.17.129)') }, async (t) => {
        const b = await bench(t);
        const me = await b.person({ phone: device === 'phone' });
        if (device !== 'phone') await me.create('maison');
        await me.create('clavarium');
        assert.equal((await me.api('/api/conversations/clavarium/talk', { on: true })).status, 200);
        const bridge = join(b.dir, 'data', 'work', 'clavarium', '.parley');
        writeFileSync(join(bridge, 'topics.json'), JSON.stringify([{ name: 'boitier', mission: 'Le boitier de la cuisine.' }, { name: 'sujets', mission: 'La revue des fils.' }]));
        writeFileSync(join(bridge, 'from-agent.jsonl'),
            row(1, 0, { kind: 'say', text: 'A word with no subject.' })
            + row(2, 1, { kind: 'say', text: 'The box answers on the Wi-Fi.', topic: 'boitier' })
            + row(3, 2, { kind: 'say', text: 'The review of the threads.', topic: 'sujets' })
            + '');
        /* The person writes three messages the real way (the server writes them); the AI then files the first, by its event. */
        for (const [text, topic] of [[FILED], [OWN, 'sujets'], [FREE]]) assert.equal((await me.api('/api/conversations/clavarium/talk', { text, quick: true, ...(topic ? { topic } : {}) })).status, 201);
        const filedId = readFileSync(join(bridge, 'to-agent.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).find((m) => m.text === FILED).id;
        writeFileSync(join(bridge, 'from-agent.jsonl'), readFileSync(join(bridge, 'from-agent.jsonl'), 'utf8') + row(20, 590, { kind: 'retag', text: '', retag: filedId, topic: 'boitier', by: 'ai' }));
        const { page } = me;
        await page.route('**/api/conversations/clavarium/talk*', async (route) => {
            const response = await route.fetch();
            let json; try { json = await response.json(); } catch { await route.fulfill({ response }); return; }
            if (Array.isArray(json?.messages)) json.messages = [...json.messages, ...SYSTEM_LINES].sort((x, y) => String(x.at).localeCompare(String(y.at)));
            await route.fulfill({ response, json });
        });
        await page.setViewportSize(SCREENS[device]);
        await page.evaluate(() => { try { localStorage.setItem('clavarium-theme', 'system'); } catch { /* none */ } });
        await page.goto(`${b.origin}/?c=clavarium`);
        const thread = page.locator('#simple-thread');
        const bubble = (text) => thread.locator('.parley-said[data-from=person]', { hasText: text });
        await me.until('the three messages of the person', async () => (await thread.locator('.parley-said[data-from=person]').count()) === 3);
        /* « All »: only the one the AI filed carries the mention (not the one the person chose, not the free one). */
        assert.equal(await bubble(FILED).locator('.filed-note').count(), 1, 'the filed message says so');
        assert.equal(await bubble(OWN).locator('.filed-note').count(), 0, 'his own choice: no mention');
        assert.equal(await bubble(FREE).locator('.filed-note').count(), 0);
        assert.equal(await thread.locator('.filed-note').count(), 1);
        assert.match(await bubble(FILED).locator('.filed-note').innerText(), /Filed by the AI/);
        assert.match(await bubble(FILED).locator('.filed-undo').innerText(), /Put back/);
        assert.equal(await bubble(FILED).locator('.parley-topic-tag').count(), 1, 'the subject label is the usual one, nothing more');
        assert.equal(await thread.locator('.filed-note .parley-topic-tag').count(), 0);
        await shot(me, `rangement-${device}-tout`);
        /* Its subject: the message is there too, with the mention. */
        const pick = page.locator('#topic-pick');
        await pick.click();
        await page.locator('.topic-menu .topic-row', { hasText: 'boitier' }).click();
        await me.until('the subject shows it', async () => (await bubble(FILED).count()) === 1);
        assert.equal(await bubble(FILED).locator('.filed-note').count(), 1);
        assert.equal(await bubble(FREE).count(), 0, 'the free one is not in the subject');
        await shot(me, `rangement-${device}-sujet`);
        /* One touch: put back in « All ». */
        await bubble(FILED).locator('.filed-undo').click();
        await me.until('gone from the subject', async () => (await bubble(FILED).count()) === 0);
        const events = readFileSync(join(bridge, 'from-agent.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((e) => e.kind === 'retag');
        assert.deepEqual(events.at(-1) && { kind: events.at(-1).kind, retag: events.at(-1).retag, topic: events.at(-1).topic, by: events.at(-1).by }, { kind: 'retag', retag: filedId, topic: null, by: 'person' });
        assert.equal(readFileSync(join(bridge, 'to-agent.jsonl'), 'utf8').includes(FILED), true, 'its words are untouched');
        await pick.click();
        await page.locator('.topic-menu .topic-row', { hasText: /^All/ }).click();
        await me.until('in All, without the mention', async () => (await bubble(FILED).count()) === 1 && (await thread.locator('.filed-note').count()) === 0);
        assert.equal(await bubble(FILED).locator('.parley-topic-tag').count(), 0, 'no subject label any more');
        /* Nothing disappeared: the three of the person, the three of the AI, the machine's lines. */
        assert.equal(await thread.locator('.parley-said[data-from=person]').count(), 3);
        assert.equal(await thread.locator('.parley-said[data-from=agent]').count(), 3);
        await shot(me, `rangement-${device}-remis`);
        assert.deepEqual(me.errors, []);
    });
}
