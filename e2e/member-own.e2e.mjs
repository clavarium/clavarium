/* A MEMBER USES WHAT IS ITS OWN (#510, the owner's father on his phone): in a conversation it may write in, its Assets
   tab, to give it its own mailbox; the Send of a mail its AI wrote, decided by it (the owner of the mailbox) -- and,
   refused, said rather than nothing; its chat's dictation, as anybody's. Every request through the one gate. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';
import { RATE, toWav } from '../web/voice-core.js';

const OWNER = 'owner@example.com'; const DAD = 'dad@example.com';
const MAILBOX = { id: 'dad-mail', title: 'Dad mailbox', kind: 'mail', connector: 'mail', config: { user: 'dad@example.org', host: 'mail.example.org', port: 993, smtpHost: 'mail.example.org', smtpPort: 587 } };
const SHOTS = process.env.SHOTS ?? '';
const put = (page, path, body) => page.evaluate(async ([p, b]) => (await fetch(p, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })).status, [path, body]);

test('a member, in a conversation it may write in: its own mailbox given there from its Assets tab; the Send of a mail decided by it; refused, said', { skip: SKIP }, async (t) => {
    const b = await bench(t, { operators: [OWNER, DAD], members: [DAD], tetherTargets: [MAILBOX] });
    const me = await b.person({ as: OWNER });
    await me.create('main-dad');
    assert.equal((await me.api('/api/conversations/main-dad/talk', { on: true })).status, 200);
    assert.equal((await me.api('/api/operators/dad%40example.com/give', { conversation: 'main-dad', chat: 'write', terminal: true })).status, 200);
    /* Given, not owned: the conversation stays the administrators'; the mailbox is his. */
    assert.equal((await me.api('/api/assets/conversation/main-dad/access')).body.owner ?? null, null);
    assert.equal(await put(me.page, '/api/assets/access/dad-mail/owner', { owner: DAD }), 200);
    const dad = await b.person({ as: DAD, phone: true, at: '/?c=main-dad' });
    const page = dad.page;
    await dad.until('its chat', async () => page.locator('#simple-thread .parley-box').isVisible(), 20_000);
    /* A: its Assets tab, there; its mailbox given from it. */
    const tab = page.locator('#view-assets');
    assert.equal(await tab.isVisible(), true, 'its Assets tab');
    await tab.click();
    if (SHOTS) await page.screenshot({ path: join(SHOTS, 'member-assets-1.png') });
    await page.locator('#cassets-attach').click();
    await page.locator('#cassets-detail').getByText('Dad mailbox').click();
    await page.locator('#cassets-detail button', { hasText: 'Propose' }).click();
    await page.locator('#cassets-detail button', { hasText: /^Give$/ }).click();
    const levelOf = async () => ((await me.api('/api/tether')).body.targets ?? []).find((x) => x.id === 'dad-mail')?.grants?.['conversation:main-dad']?.level;
    await dad.until('its mailbox given to it', async () => (await levelOf()) === 'propose');
    if (SHOTS) await page.screenshot({ path: join(SHOTS, 'member-assets-given.png') });
    /* B: its AI asks to send a mail; the card in its chat; Send, by him: Tether is told, the AI has its answer. */
    const side = join(b.dir, 'kept-work', 'main-dad', 'work', '.tether');
    mkdirSync(side, { recursive: true });
    const ask = (id, args) => appendFileSync(join(side, 'asks.jsonl'), `${JSON.stringify({ id, op: 'mail.send', args: { target: 'dad-mail', ...args }, at: new Date().toISOString() })}\n`);
    const answers = join(side, 'answers.jsonl');
    const answerOf = (id) => (existsSync(answers) ? readFileSync(answers, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((a) => a.ask === id && a.held !== true) : undefined);
    const waiting = async () => (((await me.api('/api/tether')).body.approvals ?? []).length);
    ask('q1', { to: 'team@example.org', subject: 'Minutes', body: 'Here are the minutes.' });
    await page.locator('#view-chat').click();
    const card = page.locator('#simple-thread .parley-request:not([data-state])');
    await dad.until('the card in his chat', async () => (await card.count()) === 1, 30_000);
    await card.locator('.parley-request-yes').click();
    await dad.until('Tether is told it was accepted', async () => (await waiting()) === 0, 20_000);
    await dad.until('the AI has its answer', async () => Boolean(answerOf('q1')), 15_000);
    assert.doesNotMatch(answerOf('q1').text, /refused/i, 'accepted: the mailbox was tried');
    /* Refused for him (the mailbox the administrators' again, the conversation not his): said, not nothing. */
    assert.equal(await put(me.page, '/api/assets/access/dad-mail/owner', { owner: '' }), 200);
    ask('q2', { to: 'team@example.org', subject: 'Again', body: 'Once more.' });
    await dad.until('the second card', async () => (await card.count()) === 1, 30_000);
    await card.locator('.parley-request-yes').click();
    await dad.until('said on his screen', async () => /owner of this conversation/.test(await page.locator('#flash').innerText().catch(() => '')), 15_000);
    if (SHOTS) await page.screenshot({ path: join(SHOTS, 'member-send-refused.png') });
    assert.equal(await waiting(), 1, 'still waiting for whoever may decide it');
    assert.deepEqual(dad.errors, []);
});

test('a member dictates in its chat, as anybody: its button there; the phrase for the conversation it writes in', { skip: SKIP }, async (t) => {
    const second = (level) => { const x = new Float32Array(RATE); for (let i = 0; i < RATE; i++) x[i] = level * Math.sin((2 * Math.PI * 220 * i) / RATE); return x; };
    const microphone = join(mkdtempSync(join(tmpdir(), 'clv-mic-')), 'voice.wav');
    writeFileSync(microphone, toWav([second(0.004), second(0.004), second(0.5), ...Array.from({ length: 7 }, () => second(0.004))]));
    const b = await bench(t, { operators: [OWNER, DAD], members: [DAD], microphone });
    const me = await b.person({ as: OWNER });
    await me.create('main-dad');
    await me.api('/api/conversations/main-dad/talk', { on: true });
    await me.api('/api/operators/dad%40example.com/give', { conversation: 'main-dad', chat: 'write', terminal: true });
    const dad = await b.person({ as: DAD, at: '/?c=main-dad' });
    const mic = dad.page.locator('#simple-thread .parley-mic');
    const box = dad.page.locator('#simple-thread .parley-box');
    await dad.until('his chat has its microphone', async () => mic.isVisible(), 20_000);
    await mic.click();
    await dad.until('what he said fills the box', async () => (await box.inputValue()).includes('said out loud'), 25_000);
    if (SHOTS) await dad.page.screenshot({ path: join(SHOTS, 'member-dictation.png') });
    assert.deepEqual(dad.errors, []);
});
