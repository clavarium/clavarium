/* A MEMBER, #515: its page in the language it chose (kept with its account, before its device's); dictation in a
   room it may post in; the Stop of an autonomy in its conversation, by the owner of what it uses -- refused, said. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';
import { RATE, toWav } from '../web/voice-core.js';

const OWNER = 'owner@example.com'; const DAD = 'dad@example.com';
const MAILBOX = { id: 'dad-mail', title: 'Dad mailbox', kind: 'mail', connector: 'mail', config: { user: 'dad@example.org', host: 'mail.example.org', port: 993, smtpHost: 'mail.example.org', smtpPort: 587 } };
const put = (page, path, body) => page.evaluate(async ([p, b]) => (await fetch(p, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })).status, [path, body]);

test('his page in his language: chosen on his own page, kept with his account; shown to the administrator in Accounts', { skip: SKIP }, async (t) => {
    const b = await bench(t, { operators: [OWNER, DAD], members: [DAD] });
    const dad = await b.person({ as: DAD, phone: true, at: '/?open=settings' });
    const pick = dad.page.locator('#me-lang');
    await dad.page.locator('#settings-ch-screen > summary').click();
    await dad.until('his language, on his own page', async () => pick.isVisible(), 20_000);
    assert.equal(await pick.inputValue(), '', 'the server\'s, until he chooses');
    await Promise.all([dad.page.waitForEvent('load'), pick.selectOption('fr')]);
    await dad.until('his page in French', async () => (await dad.page.locator('#me-lang-row .set-what span').innerText()) === 'Langue de ma page', 20_000);
    /* Another device of his, an English one: French too. */
    const again = await b.person({ as: DAD, at: '/?open=settings', locale: 'en-US' });
    await again.until('French on his other device', async () => (await again.page.locator('#me-lang-row .set-what span').textContent().catch(() => '')) === 'Langue de ma page', 20_000);
    /* The administrator sees it in Accounts, and may change it there. */
    const me = await b.person({ as: OWNER, at: '/?open=settings&at=operators' });
    const his = me.page.locator(`#operators-rows [data-email="${DAD}"] select.op-lang`);
    await me.until('his language in Accounts', async () => (await his.count()) === 1 && (await his.inputValue()) === 'fr', 20_000);
    await his.selectOption('device');
    await me.until('changed', async () => (await me.api('/api/operators')).body.operators.find((o) => o.email === DAD).lang === 'device');
    assert.deepEqual([...dad.errors, ...me.errors], []);
});

test('dictation in a room he may post in; the Stop of an autonomy by the owner of what it uses -- refused, said', { skip: SKIP }, async (t) => {
    const second = (level) => { const x = new Float32Array(RATE); for (let i = 0; i < RATE; i++) x[i] = level * Math.sin((2 * Math.PI * 220 * i) / RATE); return x; };
    const microphone = join(mkdtempSync(join(tmpdir(), 'clv-mic-')), 'voice.wav');
    writeFileSync(microphone, toWav([second(0.004), second(0.004), second(0.5), ...Array.from({ length: 7 }, () => second(0.004))]));
    const b = await bench(t, { operators: [OWNER, DAD], members: [DAD], microphone, tetherTargets: [MAILBOX] });
    const me = await b.person({ as: OWNER });
    await me.create('main-dad');
    await me.api('/api/conversations/main-dad/talk', { on: true });
    await me.api('/api/operators/dad%40example.com/give', { conversation: 'main-dad', chat: 'write', terminal: true });
    /* A room he may post in: his microphone there, his phrase for it. */
    const room = (await me.api('/api/rooms', { name: 'Hall', conversations: ['main-dad'], host: 'main-dad' })).body;
    assert.equal(await put(me.page, `/api/assets/room/${room.id}/access`, { subject: `person:${DAD}`, level: 'post' }), 200);
    const dad = await b.person({ as: DAD, at: `/?open=salon&room=${room.id}` });
    const mic = dad.page.locator('#salon .parley-mic');
    const box = dad.page.locator('#salon .parley-box');
    await dad.until('the room has his microphone', async () => mic.isVisible(), 20_000);
    await mic.click();
    await dad.until('what he said fills the room\'s box', async () => (await box.inputValue()).includes('said out loud'), 25_000);
    await mic.click();
    /* An autonomy in his conversation, using his mailbox: its Stop, his. */
    assert.equal(await put(me.page, '/api/assets/access/dad-mail/owner', { owner: DAD }), 200);
    assert.equal((await me.api('/api/tether/level', { target: 'dad-mail', agent: 'conversation:main-dad', level: 'propose' })).status, 200);
    const side = join(b.dir, 'kept-work', 'main-dad', 'work', '.tether');
    mkdirSync(side, { recursive: true });
    const askLease = (id) => appendFileSync(join(side, 'asks.jsonl'), `${JSON.stringify({ id, op: 'lease', args: { lines: [{ target: 'dad-mail', actions: ['mail.send'] }], minutes: 30, estimate: 3, why: 'the minutes' }, at: new Date().toISOString() })}\n`);
    const tether = async () => (await me.api('/api/tether')).body;
    const grantLease = async () => {
        await me.until('the autonomy asked', async () => ((await tether()).approvals ?? []).some((q) => q.verb === 'lease'), 30_000);
        const q = (await tether()).approvals.find((x) => x.verb === 'lease');
        assert.equal((await me.api('/api/tether/decide', { id: q.id, decision: 'yes', args: { lines: [0], minutes: 30 } })).status, 200);
        await me.until('it runs', async () => ((await tether()).leases ?? []).length === 1, 15_000);
    };
    askLease('l1'); await grantLease();
    await dad.page.goto(`${b.origin}/?c=main-dad`);
    const stop = dad.page.locator('#simple-thread .parley-lease-stop');
    await dad.until('its banner, with Stop', async () => stop.isVisible(), 30_000);
    await stop.click();
    await dad.until('stopped by him', async () => ((await tether()).leases ?? []).length === 0, 15_000);
    /* The mailbox the administrators' again, the conversation not his: his Stop refused, and said. */
    assert.equal(await put(me.page, '/api/assets/access/dad-mail/owner', { owner: '' }), 200);
    askLease('l2'); await grantLease();
    await dad.page.reload();
    await dad.until('its banner again', async () => stop.isVisible(), 30_000);
    await stop.click();
    await dad.until('the refusal said', async () => /owner of this conversation/.test(await dad.page.locator('#flash').innerText().catch(() => '')), 15_000);
    assert.equal(((await tether()).leases ?? []).length, 1, 'still running');
    assert.deepEqual(dad.errors, []);
});
