/* Settings, Backups (server/backups.mjs, #609): what the root side wrote, read and said; the secrets handed over on
   standard input only, the recovery key in one answer and kept nowhere; alerts told once; the homes mirrored one
   machine at a time, a sleeping one never woken; and no route that deletes a backup. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { Backups, handleBackup, alertsOf, summaryOf } from '../server/backups.mjs';
import { MEMBER_ROUTES, memberRoute, gate } from '../server/access.mjs';
import { Store } from '../server/store.mjs';

const HOUR = 3600_000;
const NOW = Date.parse('2026-12-18T12:00:00Z');

function bench(t, status = {}, answers = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-backups-api-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const statusFile = join(dir, 'status.json');
    writeFileSync(statusFile, JSON.stringify(status));
    const asked = [];
    const host = async (argv, options = {}) => {
        asked.push({ argv, input: options.input });
        const key = argv.slice(1).join(' ');
        return answers[key] ? answers[key](options) : { code: 0, stdout: '{}', stderr: '' };
    };
    const list = [{ name: 'den', work: 'kept', title: 'Den' }, { name: 'lab', work: 'disk' }, { name: 'nap', work: 'kept' }];
    const mirrored = [];
    const conversations = { list: () => list, mirrorHome: async (name) => { mirrored.push(name); return name === 'nap' ? { skipped: 'asleep' } : { mirrored: true }; } };
    const said = []; const alerts = [];
    const store = new Store(join(dir, 'backups.json'));
    const b = new Backups({ host, conversations, statusFile, store, said: (x) => said.push(x), alert: (p) => { alerts.push(p); }, now: () => NOW });
    return { dir, b, asked, said, alerts, mirrored, statusFile, store };
}

test('alerts: a failure, a tier late, backups gone, the rule refused -- each with its own key', () => {
    const s = { configured: true, every: 'day',
        local: { ok: true, lastOkAt: new Date(NOW - 4 * HOUR).toISOString() },
        remote: { ok: false, lastAt: new Date(NOW - HOUR).toISOString(), why: 'the place cannot be reached', lastOkAt: new Date(NOW - 30 * HOUR).toISOString(), goneAt: '2026-12-18T01:30:00Z', gone: 3, pruneRefused: { at: '2026-12-18T01:31:00Z', before: 4, removed: 3 } } };
    const keys = alertsOf(s, NOW).map((a) => a.key.split(':')[0] + ':' + a.key.split(':')[1]);
    assert.deepEqual(keys.sort(), ['fail:remote', 'gone:remote', 'late:local', 'late:remote', 'prune:remote']);
    assert.deepEqual(alertsOf({ configured: false, remote: { ok: false, lastAt: 'x' } }, NOW), [], 'nothing set up: nothing said');
    assert.equal(alertsOf({ configured: true, every: '6h', local: { lastOkAt: new Date(NOW - HOUR).toISOString() }, remote: { lastOkAt: new Date(NOW - 8 * HOUR).toISOString() } }, NOW).length, 1, 'every 6 hours: late after 7');
    /* Late by days said in days; the disk nearly full told once a day, the copies still OK. */
    const fresh = new Date(NOW).toISOString();
    assert.deepEqual(alertsOf({ configured: true, local: { lastOkAt: fresh }, remote: { lastOkAt: new Date(NOW - 80 * HOUR).toISOString() } }, NOW).map((a) => a.title), ['No backup off-site for 3 days']);
    const low = alertsOf({ configured: true, local: { ok: true, lastOkAt: fresh, spaceLow: 14 }, remote: { lastOkAt: fresh } }, NOW);
    assert.deepEqual(low.map((a) => [a.key.split(':')[0], a.title]), [['space', 'This server\'s disk is nearly full']]);
    assert.equal(summaryOf({ configured: true, local: { ok: true, lastOkAt: fresh, spaceLow: 14 }, remote: { lastOkAt: fresh } }, NOW), 'ok');
    assert.equal(summaryOf(s, NOW), 'failed');
    assert.equal(summaryOf({ configured: true, local: { lastOkAt: new Date(NOW).toISOString() }, remote: { lastOkAt: new Date(NOW).toISOString() } }, NOW), 'ok');
    assert.equal(summaryOf({}, NOW), 'off');
});

test('set up: the place on standard input, never an argument; the recovery key in the answer only, nowhere on this side', async (t) => {
    const key = 'ABCD-EFGH-JKMN-PQRS-TVWX-YZ01-23';
    const { b, asked, said, dir } = bench(t, { configured: true }, { set: () => ({ code: 0, stdout: JSON.stringify({ recovery: key, where: 's3.example.org/box', host: 'clv-0123456789ab' }), stderr: '' }) });
    const place = { kind: 's3', endpoint: 's3.example.org', bucket: 'box', accessKey: 'AKIA1', secretKey: 'very-secret' };
    const out = await b.setup({ place, every: 'day', secrets: true });
    assert.equal(out.recovery, key);
    const set = asked.find((a) => a.argv[1] === 'set');
    assert.deepEqual(set.argv, ['backup', 'set']);
    assert.deepEqual(JSON.parse(set.input), { place, every: 'day', secrets: true });
    assert.ok(!said.join(' ').includes(key) && !said.join(' ').includes('very-secret'));
    assert.ok(!existsSync(join(dir, 'backups.json')) || !readFileSync(join(dir, 'backups.json'), 'utf8').includes(key));
    await assert.rejects(b.setup({ place, every: 'hourly' }), /Every day/);
    const refused = bench(t, {}, { set: () => ({ code: 78, stdout: '', stderr: 'backups: REFUSED: this place already holds a backup: to read it, use Restore from a backup' }) });
    await assert.rejects(refused.b.setup({ place }), (e) => e.status === 409 && /^Not set up: this place already holds a backup/.test(e.message));
});

test('what Settings shows: the two tiers, what is not in a backup, each home\'s size', async (t) => {
    const { b } = bench(t, { configured: true, where: 's3.example.org/box', kind: 's3', every: 'day', secrets: true, homes: [{ name: 'den', bytes: 4096 }], local: { ok: true, lastOkAt: new Date(NOW).toISOString() }, remote: { ok: true, lastOkAt: new Date(NOW - HOUR).toISOString(), bytes: 42 } });
    const a = b.about();
    assert.equal(a.summary, 'ok');
    assert.deepEqual(a.notSaved, [{ name: 'lab', title: null, moved: null }]);
    assert.deepEqual(a.homes, [{ name: 'den', title: 'Den', bytes: 4096 }, { name: 'nap', title: null, bytes: null }]);
    assert.equal(a.where, 's3.example.org/box');
});

test('the homes mirrored one at a time, a sleeping one not woken; before a pass elsewhere; due every 6 hours and before the night\'s', async (t) => {
    const { b, mirrored, asked, store } = bench(t, { configured: true });
    assert.equal((await b.now('remote')).started, true, 'answered at once');
    for (let i = 0; i < 100 && asked.at(-1)?.argv[1] !== 'now'; i++) await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(mirrored, ['den', 'nap'], 'only those kept here');
    assert.deepEqual(asked.at(-1).argv, ['backup', 'now', 'remote']);
    assert.equal(b.mirrorDue(NOW + HOUR), false);
    assert.equal(b.mirrorDue(NOW + 7 * HOUR), true);
    store.put({ name: 'mirrored', at: new Date(2026, 11, 18, 0, 0).toISOString() });
    assert.equal(b.mirrorDue(new Date(2026, 11, 18, 1, 10).getTime()), true, 'just before the night\'s pass');
    await assert.rejects(b.now('everywhere'), /Here or elsewhere/);
});

test('alerts told once, in What happened and on the devices', async (t) => {
    const { b, alerts, said } = bench(t, { configured: true, every: 'day', local: { ok: false, lastAt: '2026-12-18T11:05:00Z', why: 'the disk is full', lastOkAt: new Date(NOW - HOUR).toISOString() }, remote: { lastOkAt: new Date(NOW - HOUR).toISOString() } });
    await b.look(); await b.look();
    assert.equal(alerts.length, 1);
    assert.equal(alerts[0].title, 'Backup on this server failed');
    assert.equal(alerts[0].url, '/?open=settings&at=backup');
    assert.ok(said.some((x) => x.includes('the disk is full')));
});

/* One request through the handler: { status, body }. */
async function call(backups, method, path, body, { origin = true } = {}) {
    const request = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { method, url: path, headers: { 'content-type': 'application/json' } });
    let status; let text = ''; let head = {};
    const response = { writeHead: (s, h) => { status = s; head = h; return { end: (x) => { text = x; } }; } };
    await handleBackup(request, response, backups, () => origin, {});
    return { status, body: JSON.parse(text), head };
}

test('the routes: this site only for a change, never cached; no route deletes a backup; a member never reaches one', async (t) => {
    const { b, asked } = bench(t, { configured: true }, { rekey: () => ({ code: 0, stdout: '{"recovery":"ABCD-EFGH-JKMN-PQRS-TVWX-YZ01-23"}', stderr: '' }) });
    assert.equal((await call(b, 'GET', '/api/backup')).body.configured, true);
    const n = asked.length;
    assert.equal((await call(b, 'POST', '/api/backup/rekey', {}, { origin: false })).status, 403);
    assert.equal(asked.length, n, 'another site is not heard');
    const re = await call(b, 'POST', '/api/backup/rekey', {});
    assert.equal(re.body.recovery, 'ABCD-EFGH-JKMN-PQRS-TVWX-YZ01-23');
    assert.equal(re.head['cache-control'], 'no-store');
    for (const p of ['/api/backup/delete', '/api/backup/forget', '/api/backup/prune', '/api/backup/remove']) assert.equal((await call(b, 'POST', p, {})).status, 404, p);
    assert.equal((await call(b, 'DELETE', '/api/backup', {})).status, 405);
    const source = readFileSync(new URL('../server/backups.mjs', import.meta.url), 'utf8');
    assert.ok(!/\['(forget|prune|delete|remove)'/.test(source), 'no verb that deletes is ever asked of the host');
    for (const [method, path] of [['GET', '/api/backup'], ['GET', '/api/backup/snapshots'], ['POST', '/api/backup/setup'], ['POST', '/api/backup/restore'], ['POST', '/api/backup/connect']]) {
        const found = memberRoute(method, path);
        assert.ok(found, `${method} ${path}: declared`);
        assert.equal(gate(found.line[2](found.hit, {}, {}), () => true).ok, false, `${method} ${path}: an administrator's`);
    }
    assert.ok(MEMBER_ROUTES.every(([, r]) => !r.test('/api/backup/delete')));
    assert.equal((await call(null, 'GET', '/api/backup')).status, 404, 'not installed: said');
});

test('a weekly check or a monthly test restore that fails is an alert; the timers of both are written and enabled', async () => {
    const at = '2026-12-20T00:30:00.000Z';
    const s = { configured: true, every: 'day', local: { lastOkAt: at }, remote: { lastOkAt: at }, verify: { checkedAt: at, checkOk: false, checkWhy: 'pack 1a2b: wrong data', triedAt: at, trialOk: false, trialWhy: 'the witness file came back different' } };
    assert.deepEqual(alertsOf(s, Date.parse(at)).map((a) => a.title), ['The backup check failed', 'The test restore failed']);
    assert.deepEqual(alertsOf({ ...s, verify: { checkedAt: at, checkOk: true } }, Date.parse(at)), []);
    const { units, TIMERS } = await import('../deploy/backups.mjs');
    const u = units();
    for (const t of TIMERS) assert.ok(u[t], t);
    assert.match(u['clavarium-backup-check.timer'], /OnCalendar=Sun \*-\*-\* 00:30:00\nPersistent=true[^]*Unit=clavarium-backup@check\.service/);
    assert.match(u['clavarium-backup-trial.timer'], /OnCalendar=\*-\*-01 00:45:00[^]*Unit=clavarium-backup@trial\.service/);
});

test('« Reconstruire » after a restore: each machine gone built again ONE AT A TIME, its home put back; what cannot come back by itself listed with why; started once by itself; no mirror meanwhile', async (t) => {
    const at = '2026-12-19T10:00:00.000Z';
    const k = bench(t, { configured: true, restore: { state: 'done', endedAt: at } });
    const list = [{ name: 'den', work: 'kept', title: 'Den', phase: 'ready' }, { name: 'lab', work: 'disk', phase: 'ready' }, { name: 'box', work: 'kept', phase: 'ready' }, { name: 'up', work: 'kept', phase: 'ready' }];
    let building = 0; let most = 0; const order = []; let release;
    const gate = new Promise((r) => { release = r; });
    const conv = {
        list: () => list,
        machineMissing: async (name) => name !== 'up',
        rebuild: async (name) => {
            order.push(name);
            building += 1; most = Math.max(most, building);
            conv.built = (async () => { if (name === 'den') await gate; await new Promise((r) => setTimeout(r, 5)); building -= 1; if (name === 'box') list.find((x) => x.name === 'box').phase = 'failed'; })();
            return {};
        },
        built: null,
        restoreHome: async (name) => (name === 'lab' ? { skipped: 'disk' } : { restored: true }),
        mirrorHome: async () => { throw new Error('no mirror while machines are built again'); },
    };
    list.find((x) => x.name === 'box').error = 'not enough memory';
    const b = new Backups({ host: async () => ({ code: 0, stdout: '{}', stderr: '' }), conversations: conv, statusFile: k.statusFile, store: k.store, said: (x) => k.said.push(x), alert: () => {}, now: () => Date.parse(at) + 60_000 });
    await b.look();
    const first = b.about().rebuild;
    assert.equal(first.total, 3);
    assert.equal(first.forRestore, at);
    assert.deepEqual((await b.mirrorHomes()).mirrored, [], 'no mirror while building');
    await b.look();
    assert.equal(b.about().rebuild.startedAt, first.startedAt, 'started once');
    release();
    for (let i = 0; i < 200 && !b.about().rebuild.endedAt; i++) await new Promise((r) => setTimeout(r, 10));
    const done = b.about().rebuild;
    assert.equal(most, 1, 'one machine at a time');
    assert.deepEqual(order, ['den', 'lab', 'box']);
    assert.deepEqual(done.items.map((x) => [x.name, x.state]), [['den', 'ready'], ['lab', 'reconnect'], ['box', 'failed']]);
    assert.match(done.items[1].why, /on its machine/);
    assert.equal(done.items[2].why, 'not enough memory');
    assert.equal(done.done, 3);
    assert.match(k.said.at(-1), /1 conversations ready, 2 to reconnect/);
    await b.look();
    assert.equal(b.about().rebuild.startedAt, first.startedAt, 'not again for the same restore');
    /* Built again from its line: a machine there and ready (its home is what failed) only gets its home back. */
    list.find((x) => x.name === 'box').phase = 'ready'; conv.machineMissing = async () => false; order.length = 0;
    await b.rebuildOne('box');
    for (let i = 0; i < 200 && !b.about().rebuild.endedAt; i++) await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(order, [], 'not built again');
    assert.equal(b.about().rebuild.items.find((x) => x.name === 'box').state, 'ready');
    await assert.rejects(b.rebuildOne('den'), /not one to build again/);
});

test('programs: "Try again" asks the root side, and the page reads its outcome even when it failed', async (t) => {
    const missing = { programs: { ok: false, at: '2026-12-18T11:00:00Z', restic: 'failed', why: 'restic could not be downloaded (ENOTFOUND)' } };
    const { b, asked, statusFile } = bench(t, missing, { programs: () => ({ code: 1, stdout: '', stderr: 'backup-programs: restic 0.20.0 not installed' }) });
    assert.deepEqual(b.about().programs, { ok: false, why: 'restic could not be downloaded (ENOTFOUND)', at: '2026-12-18T11:00:00Z' });
    const again = await b.programs();
    assert.deepEqual(asked.at(-1).argv, ['backup', 'programs']);
    assert.equal(again.programs.ok, false, 'a failure is an answer, not an error');
    writeFileSync(statusFile, JSON.stringify({ programs: { ok: true, at: '2026-12-18T12:00:00Z', why: null } }));
    assert.deepEqual(b.about().programs, { ok: true, why: null, at: '2026-12-18T12:00:00Z' });
    writeFileSync(statusFile, '{}');
    assert.equal(b.about().programs, null, 'not looked at yet');
});
