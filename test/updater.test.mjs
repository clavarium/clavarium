/* THE UPDATER (deploy/updater.mjs) against a stand-in registry (fake-registry.mjs):
   real npm installs, real checks of integrity and provenance, real releases
   and links in a folder of the test. What only a real machine has -- npm's
   signature check, systemd, the backup, the privileged programs, Node.js
   downloads -- is stood in for, and recorded. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, realpathSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname, basename } from 'node:path';
import { createHash } from 'node:crypto';
import { fakeRegistry } from './fake-registry.mjs';
import { Updater, Refused, compareVersions, inWindow, readConf, writeConf, DROP_IN_TEXT, ensureProxySettings, PROXY_LINES, NOTICE_MS, ensureQuietSudo, quietLine, sudoSeen, FETCH_AGAIN_MS, FETCH_TRIES, RELEASE_SETTLE_MS, FetchFailed, redact, npmLogTail, runCommand } from '../deploy/updater.mjs';

const PARLEY_REPO = 'https://github.com/clavarium/clavarium-parley';
const DOCKET_REPO = 'https://github.com/clavarium/clavarium-docket';
const BINDER_REPO = 'https://github.com/clavarium/clavarium-binder';
const TETHER_REPO = 'https://github.com/clavarium/clavarium-tether';
const FOLIO_REPO = 'https://github.com/clavarium/clavarium-folio';

async function setup(t, extra = {}) {
    const reg = await fakeRegistry();
    const root = mkdtempSync(join(tmpdir(), 'clv-update-'));
    t.after(() => { reg.close(); rmSync(root, { recursive: true, force: true }); });
    const parley = reg.publish('clavarium-parley', '0.9.0', { 'bin/parley.mjs': 'console.log("0.9.0")\n' }, { repo: PARLEY_REPO });
    const docket = reg.publish('clavarium-docket', '0.1.0', { 'bin/docket.mjs': 'console.log("0.1.0")\n' }, { repo: DOCKET_REPO });
    const binder = reg.publish('clavarium-binder', '0.1.0', { 'bin/binder.mjs': 'console.log("0.1.0")\n' }, { repo: BINDER_REPO });
    const tether = reg.publish('clavarium-tether', '0.1.0', { 'bin/cli.mjs': 'console.log("0.1.0")\n' }, { repo: TETHER_REPO });
    const folio = reg.publish('clavarium-folio', '0.1.0', { 'bin/folio.mjs': 'console.log("0.1.0")\n' }, { repo: FOLIO_REPO });
    const shrink = (version) => JSON.stringify({ name: 'clavarium', version, lockfileVersion: 3, requires: true, packages: { '': { name: 'clavarium', version, dependencies: { 'clavarium-parley': '0.9.0', 'clavarium-docket': '0.1.0', 'clavarium-binder': '0.1.0', 'clavarium-tether': '0.1.0', 'clavarium-folio': '0.1.0' } },
        'node_modules/clavarium-parley': { version: '0.9.0', resolved: parley.tarball, integrity: parley.integrity }, 'node_modules/clavarium-docket': { version: '0.1.0', resolved: docket.tarball, integrity: docket.integrity }, 'node_modules/clavarium-binder': { version: '0.1.0', resolved: binder.tarball, integrity: binder.integrity }, 'node_modules/clavarium-tether': { version: '0.1.0', resolved: tether.tarball, integrity: tether.integrity }, 'node_modules/clavarium-folio': { version: '0.1.0', resolved: folio.tarball, integrity: folio.integrity } } });
    /* A Clavarium as small as can be: its smoke test passes, or fails on purpose. */
    const publish = (version, { smoke = true, dataFormat = 1, repo, attest, tag, ref, time } = {}) => reg.publish('clavarium', version, {
        'npm-shrinkwrap.json': shrink(version),
        'server/smoke.mjs': smoke ? 'console.log("smoke: ok")\n' : 'console.error("broken on purpose"); process.exit(1);\n',
        'server/tools.mjs': "export const NODE_VERSION = 'v24.20.0';\n",
        'deploy/clavarium-host': '#!/bin/bash\n',
    }, { packageJson: { clavarium: { dataFormat }, dependencies: { 'clavarium-parley': '0.9.0', 'clavarium-docket': '0.1.0', 'clavarium-binder': '0.1.0', 'clavarium-tether': '0.1.0', 'clavarium-folio': '0.1.0' } }, repo, attest, ...(tag === undefined ? {} : { tag }), ...(ref === undefined ? {} : { ref }), time });
    const dirs = { code: join(root, 'opt'), conf: join(root, 'etc', 'update.conf'), stateDir: join(root, 'state'), data: join(root, 'data') };
    mkdirSync(dirs.data, { recursive: true });
    const calls = []; const broken = new Set();
    let clock = new Date(2026, 9, 18, 12, 0);
    /* What systemd says of the server, and whether it answers: up, unless a test says otherwise. */
    const service = { state: 'active', answers: true, restarts: 0 };
    /* Waits take no time here; a test that wants to see one sets its own. */
    const hooks = { sleep: async () => {} };
    const u = new Updater({
        ...dirs, registry: reg.origin, log: () => {}, now: () => clock, minFreeMb: 1,
        verifySignatures: async (dir) => { calls.push(`signatures ${basename(dir)}`); return { code: 0 }; },
        restart: async () => { calls.push('restart'); return { code: 0 }; },
        health: async (release) => { calls.push(`health ${release.version}`); return broken.has(release.version) ? 'it did not answer' : ''; },
        backup: async () => { calls.push('backup'); return join(root, 'backup.tgz'); },
        restoreData: async () => { calls.push('restore'); return { code: 0 }; },
        installPrivileged: async (app) => { calls.push(`privileged ${realpathSync(app).split('/releases/')[1].split('/')[0]}`); },
        /* The Node.js of this test, for every release. */
        ensureNode: async () => dirname(dirname(process.execPath)),
        diagnose: async () => 'journal: it said why',
        dropIn: join(root, 'systemd', 'clavarium.service.d', 'restart.conf'),
        serviceState: async () => service.state,
        answers: async () => service.answers,
        restarts: async () => service.restarts,
        sleep: (ms) => hooks.sleep(ms),
        /* Installed at the first turn that sees it, unless a test waits as a real server does (RELEASE_SETTLE_MS). */
        releaseSettleMs: 0,
        ...extra,
    });
    return { reg, u, dirs, calls, broken, publish, parley, docket, binder, tether, folio, service, hooks, at: (d) => { clock = d; }, current: () => basename(realpathSync(join(dirs.code, 'current'))) };
}

/* The first installation, as install.sh makes it: a release, then the link. */
async function installed(s, version = '1.0.0') {
    s.publish(version);
    const r = await s.u.prepare({ version });
    s.u.switchTo(r.id);
    s.calls.length = 0;
    return r;
}

test('versions compare as npm does; a window may pass midnight; settings keep their shapes', () => {
    assert.equal(compareVersions('0.1.0-next.2', '0.1.0-next.10'), -1);
    assert.equal(compareVersions('0.1.0', '0.1.0-next.3'), 1);
    assert.equal(compareVersions('1.2.3', '1.2.3'), 0);
    assert.equal(compareVersions('1.10.0', '1.9.9'), 1);
    assert.equal(inWindow('02:00-05:00', new Date(2026, 0, 1, 3, 0)), true);
    assert.equal(inWindow('02:00-05:00', new Date(2026, 0, 1, 5, 0)), false);
    assert.equal(inWindow('23:00-01:00', new Date(2026, 0, 1, 0, 30)), true);
    const dir = mkdtempSync(join(tmpdir(), 'clv-conf-'));
    try {
        const file = join(dir, 'update.conf');
        assert.deepEqual(readConf(file), { MODE: 'auto', CHANNEL: 'latest', WINDOW: '02:00-05:00', PORT: '7717' });
        writeConf(file, 'mode', 'asap'); writeConf(file, 'window', '01:30-04:00');
        assert.deepEqual(readConf(file), { MODE: 'asap', CHANNEL: 'latest', WINDOW: '01:30-04:00', PORT: '7717' });
        for (const [k, v] of [['mode', 'sometimes'], ['channel', 'alpha'], ['window', '02:00-02:00'], ['window', '2:00-5:00'], ['registry', 'http://x']]) assert.throws(() => writeConf(file, k, v), Refused, `${k} ${v}`);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a release: an exact version from the registry, checked before any of its code runs, built, tried; Parley for the machines from the lock', async (t) => {
    const s = await setup(t);
    s.publish('1.0.0');
    const r = await s.u.prepare({ version: '1.0.0' });
    assert.equal(r.id, '1.0.0');
    assert.equal(JSON.parse(readFileSync(join(r.app, 'package.json'), 'utf8')).version, '1.0.0');
    assert.deepEqual(s.calls, ['signatures .1.0.0.partial'], 'npm audit signatures, on the release as npm installed it');
    const archive = join(r.app, 'toolbox', 'clavarium-parley-0.9.0.tgz');
    assert.equal(`sha512-${createHash('sha512').update(readFileSync(archive)).digest('base64')}`, s.parley.integrity, 'the archive the registry serves, as the lock records it');
    const docketArchive = join(r.app, 'toolbox', 'clavarium-docket-0.1.0.tgz');
    assert.equal(`sha512-${createHash('sha512').update(readFileSync(docketArchive)).digest('base64')}`, s.docket.integrity, 'each machine tool\'s');
    assert.equal(JSON.parse(readFileSync(join(r.dir, 'release.json'), 'utf8')).source, 'npm');
    assert.equal(existsSync(join(s.dirs.stateDir, 'npm-cache')), false, "npm's cache does not stay");
    s.u.switchTo(r.id);
    assert.equal(s.current(), '1.0.0');
    assert.equal(s.u.about().version, '1.0.0');
});

test('Tether and Folio are checked like the other tools: one built from another repository is refused', async (t) => {
    const s = await setup(t);
    for (const name of ['clavarium-tether', 'clavarium-folio']) {
        const fork = s.reg.publish(name, '0.1.1', { 'bin/x.mjs': '\n' }, { repo: 'https://github.com/someone/fork' });
        await assert.rejects(s.u.provenance(name, '0.1.1', fork.integrity), new RegExp(`${name}@0\\.1\\.1 was built from https://github\\.com/someone/fork`));
    }
    await s.u.provenance('clavarium-tether', '0.1.0', s.tether.integrity);
    await s.u.provenance('clavarium-folio', '0.1.0', s.folio.integrity);
});

test('refused before anything changes: built elsewhere, no provenance, a smoke test that fails', async (t) => {
    const s = await setup(t);
    await installed(s);
    s.publish('1.1.0', { repo: 'https://github.com/someone/fork' });
    await assert.rejects(s.u.apply('1.1.0'), /was built from https:\/\/github\.com\/someone\/fork, not https:\/\/github\.com\/clavarium\/clavarium/);
    s.publish('1.1.1', { attest: false });
    await assert.rejects(s.u.apply('1.1.1'), /has no provenance/);
    /* A version for everybody comes from main only; one to try, from next (or main). */
    s.publish('1.1.4', { ref: 'refs/heads/next' });
    await assert.rejects(s.u.apply('1.1.4'), /was built from refs\/heads\/next: a version for everybody comes from refs\/heads\/main/);
    s.publish('1.1.5-next.1', { ref: 'refs/heads/feature' });
    await assert.rejects(s.u.apply('1.1.5-next.1'), /was built from refs\/heads\/feature: a version to try comes from refs\/heads\/next or refs\/heads\/main/);
    /* A beta version comes from the beta branch, not next. */
    s.publish('1.1.6-beta.1', { ref: 'refs/heads/next' });
    await assert.rejects(s.u.apply('1.1.6-beta.1'), /was built from refs\/heads\/next: a version to try comes from refs\/heads\/beta or refs\/heads\/main/);
    s.publish('1.1.2', { smoke: false });
    await assert.rejects(s.u.apply('1.1.2'), /smoke test failed: broken on purpose/);
    assert.equal(s.current(), '1.0.0');
    assert.deepEqual(s.calls.filter((c) => !c.startsWith('signatures')), [], 'no backup, no restart');
    assert.deepEqual(readdirSync(join(s.dirs.code, 'releases')), ['1.0.0'], 'nothing half made is left');
    assert.deepEqual(s.u.about().history.map((h) => `${h.to} ${h.result}`), ['1.1.2 failed', '1.1.6-beta.1 failed', '1.1.5-next.1 failed', '1.1.4 failed', '1.1.1 failed', '1.1.0 failed']);
    /* Not newer, not a version: refused by name. */
    await assert.rejects(s.u.apply('0.9.0'), /not newer than 1\.0\.0/);
    await assert.rejects(s.u.apply('1.0.0; id'), Refused);
});

test('check: what is out on the channel; "next" also sees a newer stable version', async (t) => {
    const s = await setup(t);
    await installed(s);
    assert.equal(await s.u.check(), null, 'up to date');
    s.publish('1.0.1-next.1');
    assert.equal(await s.u.check(), null, 'latest does not see a pre-release');
    s.u.set('channel', 'next');
    assert.equal(await s.u.check(), '1.0.1-next.1');
    s.publish('1.0.1');
    assert.equal(await s.u.check(), '1.0.1', 'the stable one is newer than the pre-release');
    assert.equal(s.u.about().available, '1.0.1');
    assert.ok(s.u.about().checkedAt);
});

test('an update: made beside, backed up, switched, restarted, healthy; the last two releases are kept', async (t) => {
    const s = await setup(t);
    await installed(s);
    s.publish('1.0.1');
    await s.u.apply('1.0.1');
    assert.equal(s.current(), '1.0.1');
    assert.deepEqual(s.calls, ['signatures .1.0.1.partial', 'backup', 'privileged 1.0.1', 'restart', 'health 1.0.1']);
    s.publish('1.0.2');
    await s.u.apply('1.0.2');
    assert.deepEqual(readdirSync(join(s.dirs.code, 'releases')).sort(), ['1.0.1', '1.0.2'], 'the oldest one went');
    const about = s.u.about();
    assert.deepEqual(about.history.map((h) => `${h.from}->${h.to} ${h.result}`), ['1.0.1->1.0.2 done', '1.0.0->1.0.1 done']);
    assert.equal(about.running, null);
    assert.deepEqual(about.releases.map((r) => `${r.id}${r.current ? '*' : ''}`), ['1.0.2*', '1.0.1']);
});

test('an update that does not come up: back to what ran, by itself, and said; not tried again by itself', async (t) => {
    const s = await setup(t);
    await installed(s);
    s.publish('1.0.1');
    s.broken.add('1.0.1');
    await s.u.apply('1.0.1');
    assert.equal(s.current(), '1.0.0');
    assert.deepEqual(s.calls, ['signatures .1.0.1.partial', 'backup', 'privileged 1.0.1', 'restart', 'health 1.0.1', 'privileged 1.0.0', 'restart', 'health 1.0.0']);
    const [last] = s.u.about().history;
    assert.equal(last.result, 'rolled-back'); assert.equal(last.why, 'it did not answer');
    assert.match(last.log, /1\.0\.1 did not come up: it did not answer\njournal: it said why/, 'what was seen is kept, for "See the log"');
    assert.deepEqual(readdirSync(join(s.dirs.code, 'releases')), ['1.0.0'], 'the release that failed is removed');
    /* The timer sees it again: not tried by itself. */
    s.u.set('mode', 'asap');
    assert.equal(await s.u.tick(), '1.0.1 failed here before: not tried again by itself');
    /* The data moved in the meantime (its format): the backup is put back. */
    s.calls.length = 0;
    s.publish('1.0.2', { dataFormat: 2 });
    s.broken.add('1.0.2');
    writeFileSync(join(s.dirs.data, 'data-format.json'), '{"format":1}');
    const was = s.u.health;
    s.u.health = async (r) => { if (r.version === '1.0.2') writeFileSync(join(s.dirs.data, 'data-format.json'), '{"format":2}'); return was(r); };
    await s.u.apply('1.0.2');
    assert.ok(s.calls.includes('restore'), JSON.stringify(s.calls));
});

test('never while a machine is being built, moved or restarted', async (t) => {
    const s = await setup(t);
    await installed(s);
    s.publish('1.0.1');
    writeFileSync(join(s.dirs.data, 'conversations.json'), JSON.stringify([{ name: 'alpha', phase: 'ready' }, { name: 'beta', phase: 'building' }]));
    await assert.rejects(s.u.apply('1.0.1'), /a machine is being built or restarted \(beta\): the update waits/);
    s.u.set('mode', 'asap');
    assert.match(await s.u.tick(), /being built/);
    assert.equal(s.current(), '1.0.0');
    writeFileSync(join(s.dirs.data, 'conversations.json'), JSON.stringify([{ name: 'beta', phase: 'ready' }]));
    assert.equal(await s.u.tick(), 'updated to 1.0.1');
});

test('the timer does what the mode says: off, a window, as soon as out, ask; a request from the host program comes first', async (t) => {
    const s = await setup(t);
    await installed(s);
    s.publish('1.0.1');
    s.u.set('mode', 'off');
    assert.equal(await s.u.tick(), 'off');
    s.u.set('mode', 'auto');
    s.at(new Date(2026, 9, 18, 12, 0));
    assert.equal(await s.u.tick(), 'outside the window');
    s.u.set('mode', 'ask');
    assert.equal(await s.u.tick(), '1.0.1 is out: waiting for the owner');
    assert.equal(await s.u.tick(), 'checked lately');
    assert.equal(s.current(), '1.0.0');
    s.u.set('mode', 'auto');
    s.at(new Date(2026, 9, 19, 3, 0));
    assert.equal(await s.u.tick(), 'updated to 1.0.1');
    /* "Go back to 1.0.0", asked through the host program. */
    writeFileSync(join(s.dirs.stateDir, 'request'), 'rollback 1.0.0\n');
    await s.u.runOnce();
    assert.equal(s.current(), '1.0.0');
    assert.equal(existsSync(join(s.dirs.stateDir, 'request')), false);
    assert.equal(s.u.about().history[0].action, 'back');
    /* After what the administrator asked, the registry is asked once more: back on 1.0.0, 1.0.1 is offered again. */
    assert.equal(s.u.about().available, '1.0.1');
    /* An update asked through the interface: once it runs, it is not offered again. */
    writeFileSync(join(s.dirs.stateDir, 'request'), 'apply 1.0.1\n');
    await s.u.runOnce();
    assert.equal(s.current(), '1.0.1');
    assert.equal(s.u.about().available, null, 'the version that runs is not offered');
    /* And a newer one out meanwhile is offered at once, without waiting for the timer. */
    s.publish('1.0.2');
    writeFileSync(join(s.dirs.stateDir, 'request'), 'apply 1.0.1\n');
    await s.u.runOnce();
    assert.equal(s.u.about().available, '1.0.2');
});

test('going back: only to a release that is kept, and that can read the data', async (t) => {
    const s = await setup(t);
    await installed(s);
    s.publish('1.0.1', { dataFormat: 2 });
    await s.u.apply('1.0.1');
    await assert.rejects(s.u.rollback('0.9.0'), /not kept here/);
    await assert.rejects(s.u.rollback('1.0.1'), /the release that runs/);
    writeFileSync(join(s.dirs.data, 'data-format.json'), '{"format":2}');
    await assert.rejects(s.u.rollback('1.0.0'), /1\.0\.0 cannot read the data of this version \(format 2; it reads 1\)/);
    writeFileSync(join(s.dirs.data, 'data-format.json'), '{"format":1}');
    /* It does not come up: back again on what ran. */
    s.broken.add('1.0.0');
    await s.u.rollback('1.0.0');
    assert.equal(s.current(), '1.0.1');
    assert.equal(s.u.about().history[0].result, 'failed');
    s.broken.delete('1.0.0');
    await s.u.rollback('1.0.0');
    assert.equal(s.current(), '1.0.0');
});

test('for development, a release from a working tree: copied, installed from its lock file, tried; not checked against the registry', async (t) => {
    const s = await setup(t);
    const tree = join(s.dirs.data, '..', 'tree');
    mkdirSync(join(tree, 'server'), { recursive: true });
    writeFileSync(join(tree, 'server', 'smoke.mjs'), 'console.log("smoke: ok")\n');
    writeFileSync(join(tree, 'server', 'tools.mjs'), "export const NODE_VERSION = 'v24.20.0';\n");
    const deps = { 'clavarium-parley': '0.9.0', 'clavarium-docket': '0.1.0', 'clavarium-binder': '0.1.0', 'clavarium-tether': '0.1.0', 'clavarium-folio': '0.1.0' };
    writeFileSync(join(tree, 'package.json'), JSON.stringify({ name: 'clavarium', version: '1.1.0-dev', clavarium: { dataFormat: 1 }, dependencies: deps }));
    writeFileSync(join(tree, 'package-lock.json'), JSON.stringify({ name: 'clavarium', version: '1.1.0-dev', lockfileVersion: 3, requires: true, packages: { '': { name: 'clavarium', version: '1.1.0-dev', dependencies: deps },
        'node_modules/clavarium-parley': { version: '0.9.0', resolved: s.parley.tarball, integrity: s.parley.integrity }, 'node_modules/clavarium-docket': { version: '0.1.0', resolved: s.docket.tarball, integrity: s.docket.integrity }, 'node_modules/clavarium-binder': { version: '0.1.0', resolved: s.binder.tarball, integrity: s.binder.integrity }, 'node_modules/clavarium-tether': { version: '0.1.0', resolved: s.tether.tarball, integrity: s.tether.integrity }, 'node_modules/clavarium-folio': { version: '0.1.0', resolved: s.folio.tarball, integrity: s.folio.integrity } } }));
    const r = await s.u.prepare({ fromDir: tree });
    assert.match(r.id, /^local-\d{8}-\d{6}$/);
    assert.equal(r.version, '1.1.0-dev'); assert.equal(r.source, 'local');
    assert.ok(existsSync(join(r.app, 'node_modules', 'clavarium-parley', 'package.json')));
    assert.ok(existsSync(join(r.app, 'toolbox', 'clavarium-parley-0.9.0.tgz')));
    assert.ok(existsSync(join(r.app, 'toolbox', 'clavarium-docket-0.1.0.tgz')));
    assert.deepEqual(s.calls, [], 'no signature check: it is not from the registry');
});

test('a busy phase holds an update back only while the server runs, and only for 30 minutes', async (t) => {
    const s = await setup(t);
    await installed(s);
    s.publish('1.0.1');
    s.u.set('mode', 'asap');
    const at = (min) => new Date(new Date(2026, 9, 18, 12, 0).getTime() - min * 60_000).toISOString();
    writeFileSync(join(s.dirs.data, 'conversations.json'), JSON.stringify([{ name: 'beta', phase: 'restarting', restartingSince: at(5) }, { name: 'gamma', phase: 'building', buildingSince: at(45) }]));
    assert.match(await s.u.busy(), /\(beta\): the update waits/, 'a phase of 45 minutes is not waited for');
    /* The server is down: what its file says is not going on. */
    s.service.state = 'failed';
    assert.equal(await s.u.busy(), '');
    s.service.state = 'activating';
    assert.equal(await s.u.busy(), '');
    s.service.state = 'active';
    writeFileSync(join(s.dirs.data, 'conversations.json'), JSON.stringify([{ name: 'gamma', phase: 'building', buildingSince: at(45) }]));
    assert.equal(await s.u.tick(), 'updated to 1.0.1');
});

test('the watchdog: a server that did not stay up after an update, nor came back after a restart, goes back by itself, once; otherwise one restart an hour', async (t) => {
    const s = await setup(t);
    await installed(s);
    s.publish('1.0.1');
    s.u.set('mode', 'asap');
    assert.equal(await s.u.runOnce(), 'updated to 1.0.1');
    s.calls.length = 0;
    /* Up: nothing. */
    assert.equal(await s.u.runOnce(), 'up to date');
    assert.deepEqual(s.calls, []);
    /* It died after the update looked well (its service failed), and a restart does not bring it
       back: back to 1.0.0, by itself. */
    s.at(new Date(2026, 9, 18, 13, 0));
    s.service.state = 'failed';
    s.broken.add('1.0.1');
    assert.match(await s.u.runOnce(), /^1\.0\.1 did not stay up \(its service was failed\) nor came back after a restart \(.+\): back to 1\.0\.0$/);
    assert.equal(s.current(), '1.0.0');
    assert.deepEqual(s.calls, ['restart', 'health 1.0.1', 'privileged 1.0.0', 'restart', 'health 1.0.0']);
    const [last] = s.u.about().history;
    assert.equal(last.result, 'rolled-back'); assert.equal(last.by, 'watchdog'); assert.equal(last.from, '1.0.0'); assert.equal(last.to, '1.0.1');
    /* Up again on 1.0.0: 1.0.1 is not tried again by itself. */
    s.service.state = 'active';
    s.at(new Date(2026, 9, 18, 13, 15));
    assert.equal(await s.u.runOnce(), '1.0.1 failed here before: not tried again by itself');
    /* Down again within the hour: nothing more by itself (it never loops). */
    s.calls.length = 0;
    s.service.state = 'inactive';
    s.at(new Date(2026, 9, 18, 13, 30));
    await s.u.runOnce();
    assert.deepEqual(s.calls.filter((c) => c === 'restart'), []);
    /* An hour later, no recent update to suspect: one restart, said. */
    s.at(new Date(2026, 9, 18, 14, 5));
    assert.match(await s.u.runOnce(), /^the server was down \(inactive\): restarted by itself$/);
    assert.deepEqual(s.calls, ['restart', 'health 1.0.0']);
    assert.equal(s.u.about().history[0].action, 'restart');
    /* Active but not answering: only on the third turn in a row. */
    s.calls.length = 0;
    s.service.state = 'active'; s.service.answers = false;
    s.at(new Date(2026, 9, 18, 15, 10));
    assert.match((await s.u.watchdog()).said, /turn 1 of 3/);
    assert.match((await s.u.watchdog()).said, /turn 2 of 3/);
    s.service.answers = true;
    assert.equal((await s.u.watchdog()).said, 'up', 'the count starts again');
    s.service.answers = false;
    await s.u.watchdog(); await s.u.watchdog();
    const third = await s.u.watchdog();
    assert.equal(third.acted, true); assert.match(third.said, /no answer/);
    assert.deepEqual(s.calls, ['restart', 'health 1.0.0']);
});

test('the watchdog restarts the release that runs first: what blocked the old server is cleared by the restart, the new version is kept', async (t) => {
    const s = await setup(t);
    await installed(s);
    s.publish('1.0.1');
    await s.u.apply('1.0.1');
    s.calls.length = 0;
    /* Started again and again by systemd (a port held, a view broken): acted on at the first turn. */
    s.service.state = 'activating';
    s.at(new Date(2026, 9, 18, 13, 0));
    const r = await s.u.watchdog();
    assert.equal(r.acted, true);
    assert.match(r.said, /^the server was down \(starting again and again\): restarted by itself$/);
    assert.equal(s.current(), '1.0.1', 'not sent back: the version was not the cause');
    assert.deepEqual(s.calls, ['restart', 'health 1.0.1']);
    assert.equal(s.u.about().history[0].action, 'restart');
    assert.equal(s.u.about().history[0].result, 'done');
    /* Seen "active" for the second before it dies again: its restarts by systemd say it loops. */
    s.calls.length = 0;
    s.service.state = 'active'; s.service.answers = false; s.service.restarts = 7;
    s.at(new Date(2026, 9, 18, 14, 30));
    assert.match((await s.u.watchdog()).said, /^the server was down \(starting again and again\): restarted by itself$/);
    assert.deepEqual(s.calls, ['restart', 'health 1.0.1']);
});

test('the watchdog does not go back to a release that cannot read the data, nor after a day', async (t) => {
    const s = await setup(t);
    await installed(s);
    s.publish('1.0.1', { dataFormat: 2 });
    await s.u.apply('1.0.1');
    writeFileSync(join(s.dirs.data, 'data-format.json'), '{"format":2}');
    s.calls.length = 0;
    s.service.state = 'failed';
    s.at(new Date(2026, 9, 18, 13, 0));
    assert.match((await s.u.watchdog()).said, /restarted by itself/);
    assert.equal(s.current(), '1.0.1');
    rmSync(join(s.dirs.data, 'data-format.json'));
    s.at(new Date(2026, 9, 20, 13, 0));
    assert.match((await s.u.watchdog()).said, /restarted by itself/, 'an update of two days ago is not suspected');
    assert.equal(s.current(), '1.0.1');
});

test('a lock left by a process that is gone is taken over', async (t) => {
    const s = await setup(t);
    await installed(s);
    s.publish('1.0.1');
    const gone = spawnSync(process.execPath, ['-e', '']).pid;
    mkdirSync(s.dirs.stateDir, { recursive: true });
    writeFileSync(join(s.dirs.stateDir, 'lock'), String(gone));
    await s.u.apply('1.0.1');
    assert.equal(s.current(), '1.0.1');
    writeFileSync(join(s.dirs.stateDir, 'lock'), String(process.pid));
    s.publish('1.0.2');
    await assert.rejects(s.u.apply('1.0.2'), /running already/, 'a lock of a living process is not');
    rmSync(join(s.dirs.stateDir, 'lock'));
});

test('health after a switch: it must stay up two minutes; one restart by systemd is forgiven if it answers at the end', async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'clv-health-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const release = { dir: join(root, 'r') }; mkdirSync(release.dir);
    /* A story in seconds: what systemd says (pid; 0 = down) at each moment. */
    const run = async (story, answersAtEnd = true, opts) => {
        let ms = 0;
        const at = () => story.filter(([sec]) => sec * 1000 <= ms).at(-1)[1];
        const u = new Updater({
            code: join(root, 'opt'), conf: join(root, 'conf'), stateDir: join(root, 'st'), data: root, log: () => {},
            restart: async () => ({ code: 0 }),
            clock: () => ms, sleep: async (d) => { ms += d; },
            serviceState: async () => (at() ? 'active' : 'activating'),
            answers: async () => !!at() && (answersAtEnd || ms < 120_000),
            mainPid: async () => String(at()),
            pidCwd: () => release.dir,
        });
        return u.health(release, opts);
    };
    assert.equal(await run([[0, 0], [3, 100]]), '');
    /* The moment it answers (the maintenance page gives way) is told once, so the final wait is "Confirming". */
    let ups = 0;
    assert.equal(await run([[0, 0], [3, 100]], true, { onUp: () => { ups += 1; } }), '');
    assert.equal(ups, 1, 'onUp fires once, when the server first answers');
    ups = 0;
    await run([[0, 0]], true, { onUp: () => { ups += 1; } });
    assert.equal(ups, 0, 'onUp does not fire when the server never answers');
    assert.equal(await run([[0, 0], [3, 100], [40, 0], [44, 101]]), '', 'one restart, answering at the end');
    assert.match(await run([[0, 0], [3, 100], [40, 0], [44, 101], [80, 0], [84, 102]]), /more than once/);
    assert.match(await run([[0, 0], [3, 100], [100, 0]]), /stopped soon after it started/);
    assert.match(await run([[0, 0]]), /did not answer|stopped/);
    assert.match(await run([[0, 0], [3, 100]], false), /stopped soon after/);
});

test('the drop-in beside the server unit: a crash loop never locks it out; written once', async (t) => {
    const s = await setup(t);
    assert.equal(await s.u.ensureDropIn(), true);
    assert.equal(await s.u.ensureDropIn(), false);
    const text = readFileSync(join(dirname(s.dirs.code), 'systemd', 'clavarium.service.d', 'restart.conf'), 'utf8');
    assert.equal(text, DROP_IN_TEXT);
    assert.match(text, /StartLimitIntervalSec=0/); assert.match(text, /RestartSec=3/);
});

test('the sign-in proxy: one CSRF cookie per sign-in, added once to a file that lacks it; nothing else of it touched', async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'clv-proxy-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, 'oauth2-proxy.cfg');
    const before = 'provider = "oidc"\ncookie_secret = "kept"\nupstreams = ["http://127.0.0.1:7717/"]\n';
    writeFileSync(file, before);
    const ran = [];
    const run = async (argv) => { ran.push(argv.join(' ')); return { code: 0 }; };
    assert.equal(await ensureProxySettings({ file, run }), true);
    const after = readFileSync(file, 'utf8');
    assert.ok(after.startsWith(before), 'what was there, as it was');
    for (const line of PROXY_LINES) assert.ok(after.includes(`\n${line}\n`), line);
    assert.equal(await ensureProxySettings({ file, run }), false, 'once');
    assert.equal(readFileSync(file, 'utf8'), after);
    assert.equal(await ensureProxySettings({ file: join(dir, 'none.cfg'), run }), false, 'no proxy here: nothing');
    /* Written by install.sh already: nothing to add. */
    writeFileSync(file, `${before}cookie_csrf_per_request = true\ncookie_csrf_expire = "30m"\n`);
    assert.equal(await ensureProxySettings({ file, run }), false);
    assert.ok(readFileSync(new URL('../deploy/install.sh', import.meta.url), 'utf8').includes(PROXY_LINES.join('\n')), 'install.sh writes the same lines');
});

test('the pages told before the server stops: "Switching" said in state.json, with its time, then a pause, then the switch and the restart', async (t) => {
    const s = await setup(t);
    await installed(s);
    s.publish('1.0.1');
    const seen = [];
    s.hooks.sleep = async (ms) => { seen.push({ ms, running: s.u.about().running, current: s.current(), calls: [...s.calls] }); };
    await s.u.apply('1.0.1');
    assert.equal(seen.length, 1, 'one pause');
    assert.equal(seen[0].ms, NOTICE_MS);
    assert.ok(NOTICE_MS > 10_000, 'longer than the slowest question of a page (every 10 seconds, app.js)');
    assert.equal(seen[0].running.step, 'Switching');
    assert.equal(seen[0].running.version, '1.0.1');
    assert.equal(seen[0].running.action, 'update');
    assert.ok(Date.parse(seen[0].running.at) > 0, 'the time of the step, for the server to ignore an old one');
    assert.equal(seen[0].current, '1.0.0', 'not switched yet');
    assert.ok(!seen[0].calls.includes('restart'), 'not restarted yet');
    assert.equal(s.current(), '1.0.1');
    assert.equal(s.u.about().running, null, 'nothing announced once done');
});

test('check: the beta channel sees beta versions and a newer stable, never the dev (next) one', async (t) => {
    const s = await setup(t);
    await installed(s);
    s.u.set('channel', 'beta');
    s.publish('1.0.1-next.1');                        // dev: goes to the "next" tag
    assert.equal(await s.u.check(), null, 'beta ignores a dev (next) version');
    s.publish('1.0.1-beta.1', { tag: 'beta' });
    assert.equal(await s.u.check(), '1.0.1-beta.1', 'beta sees the beta version');
    s.publish('1.0.1', { tag: 'latest' });
    assert.equal(await s.u.check(), '1.0.1', 'beta jumps forward to the newer stable');
});

test('sudo is told not to log the host program\'s probes: with what its version takes, checked by visudo, never a file it complains about', async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'sudoers-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, 'clavarium');
    const before = '# Clavarium: the server account may run ONE program as root, and nothing else.\nclavarium ALL=(root) NOPASSWD: /usr/local/sbin/clavarium-host\n';
    const fresh = () => { rmSync(file, { force: true }); writeFileSync(file, before); };
    const ok = async () => ({ code: 0, stdout: '', stderr: '' });
    fresh();
    assert.equal(await ensureQuietSudo({ file, run: ok }), true);
    assert.ok(readFileSync(file, 'utf8').endsWith(`${quietLine('clavarium')}\n`));
    assert.equal(await ensureQuietSudo({ file, run: ok }), false, 'once');
    /* A sudo that does not know syslog (it says so, exit 0): the next setting, and a line it complained of replaced. */
    const noSyslog = async (argv) => { const text = readFileSync(argv[2], 'utf8'); return { code: 0, stdout: '', stderr: /!syslog/.test(text) ? "unknown setting: 'syslog'" : '' }; };
    assert.equal(await ensureQuietSudo({ file, run: noSyslog }), true);
    const after = readFileSync(file, 'utf8');
    assert.ok(after.endsWith('Defaults:clavarium !pam_session\n') && !after.includes('!syslog'), after);
    assert.equal((after.match(/Defaults:/g) ?? []).length, 1);
    /* sudo-rs (18-11, the owner's server): pam_session is refused (exit 1), !syslog alone taken. */
    fresh();
    const sudoRs = async (argv) => (/pam_session/.test(readFileSync(argv[2], 'utf8')) ? { code: 1, stdout: '', stderr: 'visudo: invalid sudoers file' } : { code: 0, stdout: '', stderr: '' });
    assert.equal(await ensureQuietSudo({ file, run: sudoRs }), true);
    assert.ok(readFileSync(file, 'utf8').endsWith('Defaults:clavarium !syslog\n'), readFileSync(file, 'utf8'));
    /* Nothing taken: the rule left alone, never a broken file. */
    fresh();
    assert.equal(await ensureQuietSudo({ file, run: async () => ({ code: 1, stdout: '', stderr: 'parse error' }) }), false);
    assert.equal(readFileSync(file, 'utf8'), before);
    assert.equal(await ensureQuietSudo({ file: join(dir, 'none'), run: ok }), false);
});

test('what sudo quiet came to is told each turn: the setting in place, or why none (17-11)', async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'sudoers-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, 'clavarium');
    /* The line install.sh writes, exactly (deploy/install.sh, "the one privileged program"). */
    const rule = '# Clavarium: the server account may run ONE program as root, and nothing else.\nclavarium ALL=(root) NOPASSWD: /usr/local/sbin/clavarium-host\n';
    const ok = async () => ({ code: 0, stdout: '', stderr: '' });
    let told;
    const quiet = (run, f = file) => ensureQuietSudo({ file: f, run, told: (o) => { told = o; } });
    writeFileSync(file, rule);
    await quiet(ok);
    assert.deepEqual(told, { on: true, setting: '!syslog, !pam_session', account: 'clavarium' });
    await quiet(ok);
    assert.deepEqual(told, { on: true, setting: '!syslog, !pam_session', account: 'clavarium' }, 'already in place: said all the same');
    await quiet(async () => ({ code: 0, stdout: '', stderr: "unknown setting: 'syslog'" }));
    assert.equal(told.on, false);
    assert.match(told.why, /^visudo refused !syslog, !pam_session: unknown setting: 'syslog'; !pam_session: unknown setting/);
    await quiet(ok, join(dir, 'none'));
    assert.equal(told.on, false); assert.match(told.why, /not readable \(ENOENT\)/);
    rmSync(file, { force: true }); writeFileSync(file, '%clavarium ALL=(ALL) NOPASSWD: ALL\n');
    await quiet(ok);
    assert.equal(told.on, false); assert.match(told.why, /no "<account> ALL=\(root\) NOPASSWD:" line/);
    /* An account the regex takes as install.sh may write it: a tab, a dash, more spaces. */
    for (const line of ['clavarium\tALL=(root) NOPASSWD: /x', 'clv-srv   ALL=(root)  NOPASSWD:/x']) {
        rmSync(file, { force: true }); writeFileSync(file, `${line}\n`);
        await quiet(ok);
        assert.equal(told.on, true, line);
    }
});

test('which sudo, and how many sudo lines the journal got in ten minutes, read by its indexed field', async () => {
    const asked = [];
    const run = async (argv) => { asked.push(argv.join(' ')); return argv[0] === 'sudo' ? { code: 0, stdout: 'Sudo version 1.9.15p5\nSudoers policy plugin version 1.9.15p5\n' } : { code: 0, stdout: 'a\nb\n\nc\n' }; };
    assert.deepEqual(await sudoSeen({ run }), { sudo: 'Sudo version 1.9.15p5', lines10m: 3 });
    assert.ok(asked.some((a) => a.startsWith('journalctl SYSLOG_IDENTIFIER=sudo --since -10min')), asked.join('\n'));
    assert.deepEqual(await sudoSeen({ run: async () => ({ code: 1, stdout: '' }) }), { sudo: null, lines10m: null });
});

test('a version said out but not served yet (npm could not fetch it): nothing switched, tried again by itself later, a few times at most (16-11)', async (t) => {
    const s = await setup(t);
    await installed(s);
    s.u.set('mode', 'asap');
    s.publish('1.0.1');
    const back = s.reg.hold('clavarium', '1.0.1');
    await assert.rejects(s.u.apply('1.0.1'), /npm could not install/);
    assert.equal(s.current(), '1.0.0');
    assert.equal(s.u.about().history[0].fetch, true);
    /* Too soon: not yet. */
    assert.equal(await s.u.tick(), '1.0.1 could not be fetched: tried again later');
    /* Later, and served by then: installed by itself. */
    back();
    s.at(new Date(2026, 9, 18, 12, 0, 0, 0 + FETCH_AGAIN_MS + 1000));
    assert.equal(await s.u.tick(), 'updated to 1.0.1');
    assert.equal(s.current(), '1.0.1');
    assert.ok(FETCH_TRIES >= 2);
});

test('any failure of npm\'s install is a fetch failure: not there at all, its archive not served; tried again by itself, never "failed here" (17-11)', async (t) => {
    const s = await setup(t);
    await installed(s);
    s.u.set('mode', 'asap');
    /* Not in the registry at all (npm: ETARGET). */
    await assert.rejects(s.u.apply('1.0.5'), (e) => e instanceof FetchFailed && /npm could not install clavarium@1\.0\.5: code ETARGET/.test(e.message));
    const h = s.u.about().history[0];
    assert.equal(h.fetch, true);
    assert.doesNotMatch(h.why, /A complete log of this run/, 'the why says why, not where a log was');
    /* What npm said, and the end of its own debug log, kept for "See the log" (its cache, with the log in it, is gone). */
    assert.match(h.log, /-- what npm said\n[\s\S]*ETARGET/);
    assert.match(h.log, /-- the end of npm's debug log\n[\s\S]*verbose/);
    assert.doesNotMatch(h.log, /\d+ silly |A complete log of this run/);
    assert.equal(existsSync(join(s.dirs.stateDir, 'npm-cache')), false);
    /* Its archive not served (a mirror behind): the same, and the timer says it waits, not that it failed. */
    s.publish('1.0.1');
    const back = s.reg.hold('clavarium', '1.0.1');
    await assert.rejects(s.u.apply('1.0.1'), FetchFailed);
    assert.equal(s.u.about().history[0].fetch, true);
    assert.match(s.u.about().history[0].log, /404/);
    assert.equal(await s.u.tick(), '1.0.1 could not be fetched: tried again later');
    back();
    s.at(new Date(2026, 9, 18, 12, 0, 0, FETCH_AGAIN_MS + 1000));
    assert.equal(await s.u.tick(), 'updated to 1.0.1');
});

test('a registry that does not answer about the version while it is checked is a fetch failure too; a release that is not what the registry lists is not', async (t) => {
    const s = await setup(t);
    await installed(s);
    s.publish('1.0.1');
    let down = false;
    const real = s.u.provenance.bind(s.u);
    s.u.provenance = async (...a) => { if (down) throw new FetchFailed('the registry answered 503 for the attestations'); return real(...a); };
    down = true;
    await assert.rejects(s.u.apply('1.0.1'), FetchFailed);
    assert.equal(s.u.about().history[0].fetch, true);
    /* No provenance at all: a refusal of the release, not tried again by itself. */
    down = false;
    s.publish('1.0.2', { attest: false });
    await assert.rejects(s.u.apply('1.0.2'), /has no provenance/);
    assert.equal(s.u.about().history[0].fetch, undefined);
    s.u.set('mode', 'asap');
    assert.equal(await s.u.tick(), '1.0.2 failed here before: not tried again by itself');
});

test('npm\'s log kept for the owner never shows a credential: tokens, Authorization headers, passwords in URLs', async (t) => {
    const secret = 'npm_abcdefghijklmnopqrstuvwxyz0123456789';
    const lines = [
        `0 verbose cli /usr/bin/node /usr/bin/npm`,
        `1 silly config //registry.example.com/:_authToken=${secret}`,
        `2 verbose config //registry.example.com/:_authToken=${secret}`,
        `3 http fetch GET 404 https://registry.example.com/clavarium/-/clavarium-1.0.1.tgz 120ms`,
        `4 verbose headers {"authorization":"Bearer abc.def.ghi-123","user-agent":"npm/11"}`,
        `5 verbose proxy https://someone:hunter2pass@example.com:3128/`,
        `6 error code E404`,
        `7 error 404 Not Found - GET https://registry.example.com/clavarium/-/clavarium-1.0.1.tgz`,
    ];
    const clean = redact(lines.join('\n'));
    for (const bad of [secret, 'abc.def.ghi-123', 'hunter2pass']) assert.ok(!clean.includes(bad), `${bad} is taken out`);
    assert.match(clean, /_authToken=\*\*\*/);
    assert.match(clean, /"authorization":"Bearer \*\*\*"/);
    assert.match(clean, /https:\/\/\*\*\*@example\.com:3128/);
    assert.equal(redact('Authorization: Bearer xyz123456'), 'Authorization: Bearer ***');
    assert.equal(redact('token: ghp_abcdefghijklmnopqrstuvwx'), 'token: ***');

    /* Through the updater, with a stand-in for npm whose install fails and leaves such a debug log. */
    const s = await setup(t);
    await installed(s);
    s.publish('1.0.1');
    const fake = new Updater({
        code: s.dirs.code, conf: s.dirs.conf, stateDir: s.dirs.stateDir, data: s.dirs.data, registry: s.reg.origin, log: () => {}, minFreeMb: 1,
        run: async (argv, o) => {
            if (!argv.includes('install')) return runCommand(argv, o);
            const cache = argv[argv.indexOf('--cache') + 1];
            mkdirSync(join(cache, '_logs'), { recursive: true });
            writeFileSync(join(cache, '_logs', '2026-11-17T19_04_15_198Z-debug-0.log'), `${lines.join('\n')}\n`);
            return { code: 1, stdout: '', stderr: `npm error code E404\nnpm error 404 Not Found - GET https://registry.example.com/clavarium/-/clavarium-1.0.1.tgz\nnpm error A complete log of this run can be found in: ${cache}/_logs/2026-11-17T19_04_15_198Z-debug-0.log\n` };
        },
    });
    await assert.rejects(fake.apply('1.0.1'), FetchFailed);
    const h = fake.about().history[0];
    assert.equal(h.fetch, true);
    assert.equal(h.why, 'npm could not install clavarium@1.0.1: code E404: 404 Not Found - GET https://registry.example.com/clavarium/-/clavarium-1.0.1.tgz');
    assert.match(h.log, /3 http fetch GET 404/);
    assert.match(h.log, /7 error 404 Not Found/);
    for (const bad of [secret, 'abc.def.ghi-123', 'hunter2pass']) assert.ok(!h.log.includes(bad));
    assert.doesNotMatch(h.log, /1 silly/);
    assert.equal(npmLogTail(join(s.dirs.stateDir, 'nothing')), '');
});

test('a version just out is installed by itself only once it has settled: since the registry\'s time for it, else since first seen; asked by the owner, at once (17-11)', async (t) => {
    const s = await setup(t, { releaseSettleMs: RELEASE_SETTLE_MS });
    await installed(s);
    s.u.set('mode', 'asap');
    const t0 = new Date(2026, 9, 18, 12, 0).getTime();
    /* No time in the registry: from the first turn that saw it. */
    s.publish('1.0.1');
    assert.match(await s.u.tick(), /^1\.0\.1 is just out: installed by itself from /);
    s.at(new Date(t0 + RELEASE_SETTLE_MS - 60_000));
    assert.match(await s.u.tick(), /is just out/, 'first seen is kept, not moved by each turn');
    assert.equal(s.current(), '1.0.0');
    s.at(new Date(t0 + RELEASE_SETTLE_MS));
    assert.equal(await s.u.tick(), 'updated to 1.0.1');
    /* Published long before it was seen here (its tag moved to it later): at once. */
    const t1 = t0 + RELEASE_SETTLE_MS;
    s.publish('1.0.2', { time: new Date(t1 - 3600_000).toISOString() });
    assert.equal(await s.u.tick(), 'updated to 1.0.2');
    /* Published two minutes ago: eight more. */
    s.publish('1.0.3', { time: new Date(t1 - 120_000).toISOString() });
    assert.match(await s.u.tick(), /is just out/);
    s.at(new Date(t1 + RELEASE_SETTLE_MS - 120_000));
    assert.equal(await s.u.tick(), 'updated to 1.0.3');
    /* Asked by the owner (Update, Try again): not held back. */
    s.publish('1.0.4');
    assert.match(await s.u.tick(), /is just out/);
    writeFileSync(join(s.dirs.stateDir, 'request'), 'apply 1.0.4\n');
    await s.u.runOnce();
    assert.equal(s.current(), '1.0.4');
});

/* 25-11, on a test machine: frozen in the middle of an update, started again. */
test('an update cut by the machine stopping: no longer "under way" at the next turn, written down as cut; a lock of an earlier start is not held, even if its number is taken', async (t) => {
    let boot = 'boot-1';
    const s = await setup(t, { bootId: () => boot });
    await installed(s);
    /* The state as it was left: under way, and a lock of that start with a number alive now (this test's). */
    const state = JSON.parse(readFileSync(join(s.dirs.stateDir, 'state.json'), 'utf8'));
    writeFileSync(join(s.dirs.stateDir, 'state.json'), JSON.stringify({ ...state, running: { action: 'prepare', version: '1.0.1', step: 'Fetching', since: '2026-11-25T07:19:01Z' } }));
    writeFileSync(join(s.dirs.stateDir, 'lock'), `${process.pid} boot-0`);
    assert.equal(s.u.about().running?.step, 'Fetching');
    assert.equal(s.u.clearCut(), true);
    assert.equal(s.u.about().running, null);
    assert.match(s.u.about().history[0].why, /cut at "Fetching": the machine stopped/);
    /* A lock of this start, alive: really under way, kept. */
    writeFileSync(join(s.dirs.stateDir, 'state.json'), JSON.stringify({ ...JSON.parse(readFileSync(join(s.dirs.stateDir, 'state.json'), 'utf8')), running: { action: 'update', version: '1.0.1', step: 'Backing up' } }));
    writeFileSync(join(s.dirs.stateDir, 'lock'), `${process.pid} boot-1`);
    assert.equal(s.u.clearCut(), false);
    assert.equal(s.u.about().running?.step, 'Backing up');
    rmSync(join(s.dirs.stateDir, 'lock'));
});

/* #419: a release from before accounts takes every account for an administrator. */
test('going back to a release from before accounts: as before with no member; refused once members were made, by hand and by the watchdog', async (t) => {
    const s = await setup(t);
    await installed(s, '1.0.0');
    s.publish('1.1.0');
    const r = await s.u.prepare({ version: '1.1.0' });
    writeFileSync(join(s.dirs.code, 'releases', r.id, 'app', 'server', 'people.mjs'), 'export const PEOPLE_LISTS = 1;\n');
    s.u.switchTo(r.id);
    await s.u.rollback('1.0.0');
    assert.equal(s.current(), '1.0.0', 'no member: as before');
    await s.u.rollback('1.1.0');
    writeFileSync(join(s.dirs.data, 'people.json'), JSON.stringify({ admins: ['owner@example.com'], members: ['kid@example.com'] }));
    await assert.rejects(s.u.rollback('1.0.0'), /1\.0\.0 does not know these members/);
    assert.equal(s.current(), '1.1.0');
    /* Its last good copy alone counts too. */
    rmSync(join(s.dirs.data, 'people.json')); writeFileSync(join(s.dirs.data, 'people.json.bak'), '{}');
    await assert.rejects(s.u.rollback('1.0.0'), /does not know these members/);
});

test('the watchdog does not go back to a release from before accounts once members were made: it restarts, as for one that cannot read the data', async (t) => {
    const s = await setup(t);
    await installed(s);
    s.publish('1.0.1');
    await s.u.apply('1.0.1');
    writeFileSync(join(s.dirs.data, 'people.json'), JSON.stringify({ admins: ['owner@example.com'], members: ['kid@example.com'] }));
    s.service.state = 'failed'; s.broken.add('1.0.1');
    s.at(new Date(2026, 9, 18, 13, 0));
    assert.match((await s.u.watchdog()).said, /restarted by itself/);
    assert.equal(s.current(), '1.0.1');
    /* The control: with no member, it goes back. */
    rmSync(join(s.dirs.data, 'people.json'));
    s.at(new Date(2026, 9, 18, 15, 0));
    assert.match((await s.u.watchdog()).said, /back to 1\.0\.0/);
});

test('audit 11: a newer number that would not read the members is not installed once members exist', async (t) => {
    const s = await setup(t);
    await installed(s, '1.0.0');
    writeFileSync(join(s.dirs.code, 'current', 'app', 'server', 'people.mjs'), 'export const PEOPLE_LISTS = 1;\n');
    writeFileSync(join(s.dirs.data, 'people.json'), JSON.stringify({ admins: ['owner@example.com'], members: ['kid@example.com'] }));
    s.publish('1.0.1');
    await assert.rejects(s.u.apply('1.0.1'), /does not know these members/);
    assert.equal(s.current(), '1.0.0');
    assert.equal(s.u.about().history[0].result, 'failed');
});
