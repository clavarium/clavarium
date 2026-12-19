import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Tethers, USB_DEVICE } from '../server/tethers.mjs';

test('the USB device (19-12, the owner\'s word) is no longer given to every conversation: given on purpose only, an earlier grant kept, a copy carries it', async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'clv-tdev-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const work = join(dir, 'work'); mkdirSync(work);
    const names = ['alpha'];
    const resources = { workFolder: (name) => { const f = join(work, name); mkdirSync(f, { recursive: true }); return f; } };
    const make = () => new Tethers({ dataDir: dir, resources, conversations: () => names, secrets: { reveal: () => undefined } });
    let tethers = make();
    await tethers.act('state', {}, '');
    const level = (name) => tethers.store().target(USB_DEVICE).grants?.[`conversation:${name}`]?.level;
    assert.equal(tethers.store().target(USB_DEVICE).kind, 'device', 'the target is still there, to be given');
    assert.equal(level('alpha'), undefined, 'a new conversation is not given the USB device');
    /* given on purpose (Assets), as any asset: kept across a restart */
    tethers.store().grant(USB_DEVICE, 'conversation:alpha', 'propose');
    names.push('beta');
    tethers = make();
    await tethers.act('state', {}, '');
    assert.equal(level('alpha'), 'propose', 'a grant given (or one of before) stays');
    assert.equal(level('beta'), undefined, 'another new conversation: still not given');
    /* a copy of a conversation that has it carries it; a copy of one without, not */
    tethers.copyGrants('alpha', 'gamma');
    tethers.copyGrants('beta', 'delta');
    assert.equal(level('gamma'), 'propose');
    assert.equal(level('delta'), undefined);
    /* taken back by the person: gone */
    tethers.store().grant(USB_DEVICE, 'conversation:alpha', null);
    assert.equal(level('alpha'), undefined);
});

test('requests to the AI (06-12, #453): one target, given to every conversation at "free", never counted, copied or exported as an access', async (t) => {
    const { REQUESTS } = await import('../server/tethers.mjs');
    const dir = mkdtempSync(join(tmpdir(), 'clv-treq-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const work = join(dir, 'work'); mkdirSync(work);
    const names = ['alpha', 'beta'];
    const resources = { workFolder: (name) => { const f = join(work, name); mkdirSync(f, { recursive: true }); return f; } };
    const connector = { discover: async () => [{ name: 'requests_open', inputSchema: { type: 'object' } }], run: async () => ({ content: [] }), close() {}, shutdown() {} };
    const tethers = new Tethers({ dataDir: dir, resources, conversations: () => names, secrets: { reveal: () => undefined }, connectors: { [REQUESTS]: connector } });
    await tethers.offerRequests();
    await tethers.act('state', {}, '');
    assert.deepEqual((tethers.store().target(REQUESTS).catalog?.tools ?? []).map((x) => x.name), ['requests_open'], 'its tools listed at once: an AI sees them');
    /* a version that changes its tools: taken as they are at the next start, none held as "new" */
    connector.discover = async () => [{ name: 'requests_open', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } }, { name: 'request_reply', inputSchema: { type: 'object' }, annotations: { destructiveHint: false } }];
    await tethers.offerRequests();
    assert.deepEqual(tethers.store().target(REQUESTS).catalog.tools.map((x) => [x.name, Boolean(x.fresh)]), [['requests_open', false], ['request_reply', false]]);
    const target = tethers.store().target(REQUESTS);
    assert.equal(target.kind, 'mcp'); assert.equal(target.connector, REQUESTS);
    assert.deepEqual(names.map((n) => target.grants[`conversation:${n}`]?.level), ['free', 'free']);
    assert.deepEqual(tethers.given(), {}, 'not counted as an access given');
    assert.deepEqual(tethers.grantsOf('alpha'), [], 'not in an export');
    tethers.copyGrants('alpha', 'gamma');
    assert.equal(tethers.store().target(REQUESTS).grants['conversation:gamma'], undefined, 'not copied: a copy is offered its own at its first look');
});
