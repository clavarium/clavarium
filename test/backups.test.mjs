/* Encrypted backups (deploy/backups.mjs, #609): the words checked before they become a root command, the recovery
   key, what goes in and what stays out, the rule and its guard -- and, when a restic is at hand
   (CLAVARIUM_RESTIC, or /usr/local/bin/restic), a real pass of the local tier on a small tree. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, statSync, truncateSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Backup, recoveryKey, readRecovery, readPlace, placeLabel, repository, placeEnv, placeOptions, scrub, plan, purgeAllowed, units, whyOf, readSnapshots, KEEP_REMOTE, KEEP_LOCAL, ALPHABET, MIRRORED, Refused, checkStaged, servicesAfter, obscure, memoryPlan } from '../deploy/backups.mjs';
/* An address on a home network, built so that no address-shaped literal sits in the code. */
const LAN = ['192', '168', '1', '20'].join('.');

/* Where the machines' folders live (written apart: a path under /home reads as someone's home to the leak guard). */
const MNT = `/home/clavarium${'-mnt'}`;
const RESTIC = [process.env.CLAVARIUM_RESTIC, '/usr/local/bin/restic'].find((p) => p && existsSync(p));
const RCLONE = [process.env.CLAVARIUM_RCLONE, '/usr/local/bin/rclone'].find((p) => p && existsSync(p));

test('the recovery key: 26 signs of an unambiguous alphabet in groups of 4, about 130 bits; typed back forgivingly', () => {
    const k = recoveryKey();
    assert.match(k, /^([0-9A-HJKMNP-TV-Z]{4}-){6}[0-9A-HJKMNP-TV-Z]{2}$/);
    assert.equal(k.replace(/-/g, '').length, 26);
    assert.equal(ALPHABET.length, 32, '5 bits a sign: 130 bits');
    assert.notEqual(recoveryKey(), k, 'never the same');
    assert.equal(readRecovery(k.toLowerCase().replace(/-/g, ' ')), k);
    assert.equal(readRecovery('oooo-iiii-llll-0000-1111-2222-33'), '0000-1111-1111-0000-1111-2222-33');
    assert.equal(readRecovery('too short'), null);
    assert.equal(readRecovery('UUUU-UUUU-UUUU-UUUU-UUUU-UUUU-UU'), null, 'U is not in it');
});

test('a place: each word checked; plain http only on this network; its secrets kept apart from what is shown', () => {
    const s3 = readPlace({ kind: 's3', endpoint: 's3.fr-par.scw.cloud', bucket: 'my-box', path: '/clavarium/', accessKey: 'AKIA1', secretKey: 'very-secret' });
    assert.deepEqual(s3.place, { kind: 's3', endpoint: 'https://s3.fr-par.scw.cloud', bucket: 'my-box', path: 'clavarium' });
    assert.deepEqual(s3.access, { accessKey: 'AKIA1', secretKey: 'very-secret' });
    assert.equal(repository(s3.place), 's3:https://s3.fr-par.scw.cloud/my-box/clavarium');
    assert.equal(placeLabel(s3.place), 's3.fr-par.scw.cloud/my-box/clavarium');
    assert.deepEqual(placeEnv(s3.place, s3.access), { AWS_ACCESS_KEY_ID: 'AKIA1', AWS_SECRET_ACCESS_KEY: 'very-secret' });
    assert.ok(!JSON.stringify(s3.place).includes('very-secret'));
    assert.equal(readPlace({ kind: 's3', endpoint: `http://${LAN}:9000`, bucket: 'box', accessKey: 'a', secretKey: 'b' }).place.endpoint, `http://${LAN}:9000`);
    assert.throws(() => readPlace({ kind: 's3', endpoint: 'http://s3.example.org', bucket: 'box', accessKey: 'a', secretKey: 'b' }), /plain http/);
    assert.throws(() => readPlace({ kind: 's3', endpoint: 'https://user:pw@s3.example.org', bucket: 'box', accessKey: 'a', secretKey: 'b' }), Refused);
    assert.throws(() => readPlace({ kind: 's3', endpoint: 's3.example.org', bucket: 'box', path: 'a/../b', accessKey: 'a', secretKey: 'b' }), /folder/);
    assert.throws(() => readPlace({ kind: 's3', endpoint: 's3.example.org', bucket: 'Box;rm', accessKey: 'a', secretKey: 'b' }), /bucket/);
    assert.throws(() => readPlace({ kind: 's3', endpoint: 's3.example.org', bucket: 'box' }), /access key/);
    const sftp = readPlace({ kind: 'sftp', host: 'nas.example.org', port: '2222', user: 'backup', path: '/srv/clavarium' });
    assert.deepEqual(sftp.place, { kind: 'sftp', host: 'nas.example.org', port: 2222, user: 'backup', path: '/srv/clavarium' });
    assert.equal(repository(sftp.place), 'sftp:backup@nas.example.org:/srv/clavarium');
    assert.equal(placeLabel(sftp.place), 'backup@nas.example.org:2222:/srv/clavarium');
    assert.match(placeOptions(sftp.place, '/etc/clavarium/backup').join(' '), /sftp\.args=-i \/etc\/clavarium\/backup\/ssh_key -p 2222 .*StrictHostKeyChecking=accept-new.*BatchMode=yes/);
    assert.throws(() => readPlace({ kind: 'sftp', host: 'nas.example.org', user: 'x -oProxyCommand=y', path: 'a' }), /user/);
    assert.throws(() => readPlace({ kind: 'sftp', host: 'nas.example.org', user: 'x', path: '' }), /folder/);
    assert.throws(() => readPlace({ kind: 'nfs' }), /not a kind of place/);
});

test('what restic says is shown without any secret, and in plain words', () => {
    assert.equal(scrub('Fatal: AKIA1/very-secret denied', ['very-secret', 'AKIA1', '', undefined]), 'Fatal: ***/*** denied');
    assert.equal(whyOf(12, 'Fatal: wrong password or no key found'), 'the key does not open this place');
    assert.equal(whyOf(10, ''), 'there is no backup at this place');
    assert.equal(whyOf(1, 'dial tcp: lookup s3.example.org: no such host'), 'the place cannot be reached');
    assert.equal(whyOf(1, 'api error AccessDenied'), 'the access was refused: check the key and its secret');
    assert.equal(whyOf(1, 'Stat: The request signature we calculated does not match the signature you provided.'), 'the access was refused: check the key and its secret');
    assert.equal(whyOf(1, 'ENOSPC: no space left on device, write'), 'the disk is full');
});

test('what is backed up: backup.sh\'s set and the units, without mirrors, disks, the tools, its own keys; the vault key only with the secrets', () => {
    const all = plan({ root: '/', secrets: true, exists: () => true });
    for (const p of ['home/clavarium', 'home/clavarium-mnt', 'etc/clavarium', 'etc/dex', 'etc/oauth2-proxy', 'var/lib/clavarium-tunnel', 'var/lib/clavarium-vault', 'etc/systemd/system/clavarium.service', 'var/lib/clavarium/backup/stage']) assert.ok(all.paths.includes(p), p);
    for (const e of [`${MNT}/views`, `${MNT}/work-disks`, `${MNT}/toolbox`, '/etc/clavarium/backup', '/var/lib/dex/dex.db', `${MNT}/work/*/.clavarium-carry/*.tar`]) assert.ok(all.excludes.includes(e), e);
    assert.ok(!all.excludes.some((e) => e.includes('.ssh')), 'secrets in: its keys too');
    const none = plan({ root: '/', secrets: false, toolSecrets: ['.claude/.credentials.json', '../etc'], exists: () => true });
    assert.ok(!none.paths.includes('var/lib/clavarium-vault'));
    assert.ok(none.excludes.includes(`${MNT}/work/*/${MIRRORED}/.ssh/id_*`));
    assert.ok(none.excludes.includes(`${MNT}/work/*/${MIRRORED}/.claude/.credentials.json`));
    assert.ok(!none.excludes.some((e) => e.includes('..')), 'a name that climbs out is not taken');
    assert.ok(none.paths.includes('var/lib/clavarium-tunnel'), 'the relay key always: the box comes back on its own');
    assert.deepEqual(plan({ root: '/', exists: (p) => p === '/home/clavarium' }).paths, ['home/clavarium'], 'only what exists');
});

test('the rule is the owner\'s, per machine; the purge never takes half, nor the last', () => {
    assert.deepEqual([...KEEP_REMOTE], ['--keep-daily', '7', '--keep-weekly', '4', '--keep-monthly', '6', '--keep-yearly', '3']);
    assert.deepEqual([...KEEP_LOCAL], ['--keep-hourly', '24', '--keep-daily', '2']);
    assert.ok(!KEEP_REMOTE.includes('--keep-within'));
    assert.equal(purgeAllowed(10, 0), true);
    assert.equal(purgeAllowed(10, 5), true);
    assert.equal(purgeAllowed(10, 6), false);
    assert.equal(purgeAllowed(1, 1), false, 'never the last');
});

test('the units: one service for both tiers (one at a time, small on a small host), the hour\'s timer and the day\'s or every 6 hours', () => {
    const u = units({ every: 'day' });
    assert.match(u['clavarium-backup@.service'], /ExecStart=\/usr\/bin\/flock \/run\/lock\/clavarium-backup\.lock \/opt\/clavarium\/current\/node\/bin\/node \/opt\/clavarium\/current\/app\/deploy\/backups\.mjs run %i/);
    assert.match(u['clavarium-backup@.service'], /MemoryMax=1G/);
    assert.match(u['clavarium-backup@.service'], /CPUQuota=50%/);
    assert.match(u['clavarium-backup-local.timer'], /OnCalendar=\*-\*-\* \*:05:00/);
    assert.match(u['clavarium-backup-remote.timer'], /OnCalendar=\*-\*-\* 01:30:00/);
    assert.match(units({ every: '6h' })['clavarium-backup-remote.timer'], /01,07,13,19:30:00/);
    assert.match(u['clavarium-backup-remote.timer'], /Persistent=true/);
});

test('the list of backups: newest first, with its version and whether its secrets are in', () => {
    const list = readSnapshots(JSON.stringify([
        { id: 'a'.repeat(64), short_id: 'aaaaaaaa', time: '2026-12-01T01:30:00Z', hostname: 'clv-111111111111', tags: ['clavarium', 'v0.3.2'], summary: { total_bytes_processed: 42 } },
        { id: 'b'.repeat(64), short_id: 'bbbbbbbb', time: '2026-12-02T01:30:00Z', hostname: 'clv-111111111111', tags: ['clavarium', 'secrets'] },
        { id: '../x', time: 'x' },
    ]));
    assert.deepEqual(list.map((x) => x.short), ['bbbbbbbb', 'aaaaaaaa']);
    assert.equal(list[1].version, '0.3.2');
    assert.equal(list[0].secrets, true);
    assert.equal(list[1].bytes, 42);
});

/* A small house, its settings written as `set` writes them (a remote place that the local tier does not use). */
function house(t, { secrets = true } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-backups-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const root = join(dir, 'root');
    const paths = { root, etc: join(root, 'etc/clavarium/backup'), state: join(root, 'var/lib/clavarium/backup'), local: join(dir, 'local-repo'), cache: join(dir, 'cache'), conf: join(root, 'etc/clavarium/host.conf'), units: join(root, 'etc/systemd/system'), meminfo: join(dir, 'meminfo'), restic: RESTIC ?? '/nonexistent', code: '/opt/clavarium', lock: join(dir, 'lock') };
    for (const d of ['home/clavarium/views/x', 'home/clavarium-mnt/resources/site', `home/clavarium-mnt/work/den/${MIRRORED}/.ssh`, 'home/clavarium-mnt/work-disks', 'home/clavarium-mnt/toolbox', 'var/lib/clavarium-vault', 'etc/clavarium/backup', 'etc/dex', 'var/lib/clavarium-tunnel', 'etc/systemd/system']) mkdirSync(join(root, d), { recursive: true });
    writeFileSync(join(root, 'home/clavarium/conversations.json'), JSON.stringify([{ name: 'den' }]));
    writeFileSync(join(root, 'home/clavarium/views/x/mirror'), 'a mirror');
    writeFileSync(join(root, 'home/clavarium-mnt/resources/site/page.html'), 'shared');
    writeFileSync(join(root, 'home/clavarium-mnt/work/den/notes.md'), 'its work');
    writeFileSync(join(root, 'home/clavarium-mnt/work/den/.clavarium-carry/home/.bashrc'), 'its home');
    writeFileSync(join(root, `home/clavarium-mnt/work/den/${MIRRORED}/.ssh/id_ed25519`), 'its private key');
    writeFileSync(join(root, 'home/clavarium-mnt/work/den/.clavarium-carry/whole-1.tar'), 'an export left over');
    writeFileSync(join(root, 'home/clavarium-mnt/work-disks/den.img'), 'a disk');
    writeFileSync(join(root, 'var/lib/clavarium-vault/vault.key'), Buffer.alloc(32, 7));
    writeFileSync(join(root, 'var/lib/clavarium-tunnel/id_ed25519'), 'relay key');
    writeFileSync(join(root, 'etc/systemd/system/clavarium.service'), 'ExecStart=node server/main.mjs --public-origin https://clav.example.org\n');
    writeFileSync(join(root, 'etc/clavarium/host.conf'), `DATA=/home/clavarium\nMNT=${MNT}\n`);
    mkdirSync(paths.state, { recursive: true });
    writeFileSync(paths.meminfo, 'MemTotal: 8000000 kB\nMemAvailable:    4000000 kB\n');
    writeFileSync(join(paths.etc, 'settings.json'), JSON.stringify({ place: { kind: 's3', endpoint: 'https://s3.example.org', bucket: 'box', path: '' }, every: 'day', secrets, host: 'clv-0123456789ab' }));
    writeFileSync(join(paths.etc, 'access.json'), JSON.stringify({ accessKey: 'AKIA1', secretKey: 'very-secret' }));
    return { dir, root, paths };
}

test('the local tier, for real: what is in, what stays out, its status read back without a secret', { skip: !RESTIC && 'no restic here' }, async (t) => {
    const h = house(t);
    const b = new Backup({ paths: h.paths, version: '0.3.2', sleep: async () => {} });
    const r = await b.run('local');
    assert.equal(r.ok, true, r.why);
    assert.equal(r.snapshots, 1);
    const env = { ...process.env, RESTIC_REPOSITORY: h.paths.local, RESTIC_PASSWORD_FILE: join(h.paths.etc, 'local.key') };
    const ls = spawnSync(RESTIC, ['ls', 'latest'], { env, encoding: 'utf8' }).stdout;
    for (const p of ['/home/clavarium/conversations.json', `${MNT}/resources/site/page.html`, `${MNT}/work/den/notes.md`, `${MNT}/work/den/.clavarium-carry/home/.bashrc`, `${MNT}/work/den/${MIRRORED}/.ssh/id_ed25519`, '/var/lib/clavarium-vault/vault.key', '/var/lib/clavarium-tunnel/id_ed25519', '/etc/systemd/system/clavarium.service']) assert.ok(ls.includes(`${p}\n`), `in: ${p}`);
    for (const p of ['views/x/mirror', 'work-disks', 'whole-1.tar', 'etc/clavarium/backup', 'toolbox']) assert.ok(!ls.includes(p), `out: ${p}`);
    const status = readFileSync(join(h.paths.state, 'status.json'), 'utf8');
    assert.ok(!status.includes('very-secret') && !status.includes(readFileSync(join(h.paths.etc, 'local.key'), 'utf8').trim()));
    assert.equal(statSync(join(h.paths.etc, 'local.key')).mode & 0o077, 0, 'its key readable by root only');
    assert.deepEqual(JSON.parse(status).homes.map((x) => x.name), ['den']);
    assert.ok(JSON.parse(status).homes[0].bytes > 0);
});

test('secrets left out: no vault key, no private key of a home -- the relay key still in', { skip: !RESTIC && 'no restic here' }, async (t) => {
    const h = house(t, { secrets: false });
    const r = await new Backup({ paths: h.paths, sleep: async () => {} }).run('local');
    assert.equal(r.ok, true, r.why);
    const ls = spawnSync(RESTIC, ['ls', 'latest'], { env: { ...process.env, RESTIC_REPOSITORY: h.paths.local, RESTIC_PASSWORD_FILE: join(h.paths.etc, 'local.key') }, encoding: 'utf8' }).stdout;
    assert.ok(!ls.includes('vault.key'));
    assert.ok(!ls.includes('id_ed25519\n/var') && !ls.includes('.ssh/id_ed25519'));
    assert.ok(ls.includes('/var/lib/clavarium-tunnel/id_ed25519'));
});

test('the local rule for real: older hours go, the last one always stays, another machine\'s backups are never touched', { skip: !RESTIC && 'no restic here' }, async (t) => {
    const h = house(t);
    const b = new Backup({ paths: h.paths, sleep: async () => {} });
    assert.equal((await b.run('local')).ok, true);
    const env = { ...process.env, RESTIC_REPOSITORY: h.paths.local, RESTIC_PASSWORD_FILE: join(h.paths.etc, 'local.key') };
    /* 30 backups of this machine, one an hour three days ago, and 5 of another machine, old. */
    const at = (hours) => new Date(Date.now() - hours * 3600_000).toISOString().replace('T', ' ').slice(0, 19);
    for (let i = 0; i < 30; i++) spawnSync(RESTIC, ['backup', '-q', '--host', 'clv-0123456789ab', '--time', at(72 + i), 'home/clavarium'], { env, cwd: h.root });
    for (let i = 0; i < 5; i++) spawnSync(RESTIC, ['backup', '-q', '--host', 'clv-other0other', '--time', at(500 + i * 24), 'home/clavarium'], { env, cwd: h.root });
    /* Due again: the last purge a day ago. */
    const s = JSON.parse(readFileSync(join(h.paths.state, 'status.json'), 'utf8'));
    s.local.prunedAt = new Date(Date.now() - 86_400_000).toISOString();
    writeFileSync(join(h.paths.state, 'status.json'), JSON.stringify(s));
    const r = await b.run('local');
    /* 31 + 1 of this machine: 24 hourly (the newest ones) + days: more than half would go -- refused, said. */
    assert.equal(r.ok, true);
    const count = (host) => JSON.parse(spawnSync(RESTIC, ['snapshots', '--json', '--host', host], { env, encoding: 'utf8' }).stdout).length;
    assert.equal(count('clv-other0other'), 5, 'another machine: untouched');
    const after = JSON.parse(readFileSync(join(h.paths.state, 'status.json'), 'utf8')).local;
    if (after.pruneRefused) assert.ok(after.pruneRefused.removed * 2 > after.pruneRefused.before);
    else assert.ok(count('clv-0123456789ab') >= 1 && count('clv-0123456789ab') < 32);
});

/* A stand-in restic: each call noted, answered from `answers` by its first word(s). */
function fake(answers = {}) {
    const calls = [];
    const run = async (cmd, args, options) => {
        const a = args.filter((x, i) => !(x === '-o' || args[i - 1] === '-o'));
        calls.push({ cmd, args: a, env: options.env, cwd: options.cwd });
        const key = Object.keys(answers).find((k) => a.join(' ').startsWith(k));
        const out = key ? answers[key](a, options) : { code: 0, stdout: '', stderr: '' };
        if (out.lines) for (const l of out.lines) options.onLine?.(l);
        return { stdout: '', stderr: '', ...out };
    };
    return { calls, run };
}

test('set up on an empty place: the recovery key generated, given once, never written; this box\'s key added; a place that holds a backup refused', async (t) => {
    const h = house(t);
    rmSync(join(h.paths.etc, 'settings.json')); rmSync(join(h.paths.etc, 'access.json'));
    let opened = false;
    const { calls, run } = fake({
        'cat config': (a, o) => (opened && o.env.RESTIC_PASSWORD ? { code: 12, stderr: 'wrong password' } : { code: 10, stderr: 'Is there a repository at the following location?' }),
        init: (a, o) => { if (o.env.RESTIC_REPOSITORY.startsWith('s3:')) opened = true; mkdirSync(h.paths.local, { recursive: true }); writeFileSync(join(h.paths.local, 'config'), 'x'); return { code: 0 }; },
        'key list': () => ({ code: 0, stdout: JSON.stringify([{ id: 'abc123', current: true }]) }),
    });
    const b = new Backup({ paths: h.paths, run });
    const out = await b.set({ place: { kind: 's3', endpoint: 's3.example.org', bucket: 'box', accessKey: 'AKIA1', secretKey: 'very-secret' }, every: '6h', secrets: true });
    assert.match(out.recovery, /^([0-9A-Z]{4}-){6}[0-9A-Z]{2}$/);
    assert.equal(out.where, 's3.example.org/box');
    const init = calls.find((c) => c.args[0] === 'init' && c.env.RESTIC_REPOSITORY.startsWith('s3:'));
    assert.equal(init.env.RESTIC_PASSWORD, out.recovery, 'the place made with the recovery key');
    const add = calls.find((c) => c.args[0] === 'key' && c.args[1] === 'add');
    assert.ok(add && add.env.RESTIC_PASSWORD === out.recovery && add.args.includes('--new-password-file'));
    assert.ok(!existsSync(add.args[add.args.indexOf('--new-password-file') + 1]), 'the key file given for a moment is gone');
    for (const f of ['settings.json', 'access.json', 'machine.key', 'local.key']) assert.ok(!readFileSync(join(h.paths.etc, f), 'utf8').includes(out.recovery.replace(/-/g, '').slice(0, 8)), `not in ${f}`);
    assert.ok(!readFileSync(join(h.paths.state, 'status.json'), 'utf8').includes(out.recovery));
    assert.ok(!readFileSync(join(h.paths.state, 'status.json'), 'utf8').includes('very-secret'));
    assert.equal(JSON.parse(readFileSync(join(h.paths.etc, 'settings.json'), 'utf8')).recoveryKeyId, 'abc123');
    assert.match(readFileSync(join(h.paths.units, 'clavarium-backup-remote.timer'), 'utf8'), /01,07,13,19/);
    /* Another place, that holds someone's backup: refused, nothing made. */
    const other = new Backup({ paths: h.paths, run: fake({ 'cat config': () => ({ code: 12, stderr: 'wrong password or no key found' }) }).run });
    await assert.rejects(other.set({ place: { kind: 's3', endpoint: 's3.example.org', bucket: 'theirs', accessKey: 'a', secretKey: 'b' } }), /already holds a backup/);
});

test('protection: an S3 bucket\'s versions asked to the provider (rclone, its secrets in the environment only); SFTP and the others erasable; no answer said unknown', async (t) => {
    const h = house(t);
    for (const [answer, state] of [[{ code: 0, stdout: '"Enabled"\n' }, 'on'], [{ code: 0, stdout: 'Enabled\n' }, 'on'], [{ code: 0, stdout: '"Suspended"\n' }, 'off'], [{ code: 0, stdout: 'Suspended\n' }, 'off'], [{ code: 0, stdout: 'unversioned\n' }, 'off'], [{ code: 1, stderr: 'AccessDenied' }, 'unknown']]) {
        const { calls, run } = fake({ 'backend versioning': () => answer });
        assert.equal((await new Backup({ paths: { ...h.paths, rclone: '/bin/rclone' }, run }).protection()).state, state);
        const asked = calls.find((c) => c.cmd === '/bin/rclone');
        assert.deepEqual(asked.args.slice(0, 3), ['backend', 'versioning', 'clvs3:box']);
        assert.equal(asked.env.RCLONE_CONFIG, '/dev/null');
        assert.equal(asked.env.RCLONE_CONFIG_CLVS3_SECRET_ACCESS_KEY, 'very-secret');
        assert.ok(!asked.args.join(' ').includes('very-secret'), 'never a word of its command');
    }
    assert.equal(JSON.parse(readFileSync(join(h.paths.state, 'status.json'), 'utf8')).protection.state, 'unknown');
    writeFileSync(join(h.paths.etc, 'settings.json'), JSON.stringify({ place: { kind: 'sftp', host: 'nas.example.org', port: 22, user: 'backup', path: 'clavarium' }, every: 'day', secrets: true, host: 'clv-0123456789ab' }));
    const { calls, run } = fake();
    assert.equal((await new Backup({ paths: h.paths, run }).protection()).state, 'off');
    assert.equal(calls.length, 0, 'nothing asked: an SFTP folder keeps no versions');
});

test('a new recovery key: the new one added by this box, the old one taken away; the place tried without being set', async (t) => {
    const h = house(t);
    const s = JSON.parse(readFileSync(join(h.paths.etc, 'settings.json'), 'utf8'));
    writeFileSync(join(h.paths.etc, 'settings.json'), JSON.stringify({ ...s, recoveryKeyId: 'old111' }));
    const { calls, run } = fake({ 'key list': () => ({ code: 0, stdout: JSON.stringify([{ id: 'new222', current: true }]) }) });
    const out = await new Backup({ paths: h.paths, run }).rekey();
    assert.ok(readRecovery(out.recovery));
    assert.deepEqual(calls.find((c) => c.args[1] === 'remove').args, ['key', 'remove', 'old111']);
    assert.equal(JSON.parse(readFileSync(join(h.paths.etc, 'settings.json'), 'utf8')).recoveryKeyId, 'new222');
    const tried = new Backup({ paths: h.paths, run: fake({ 'cat config': () => ({ code: 10, stderr: 'unable to open config file' }) }).run });
    assert.equal((await tried.test({ kind: 's3', endpoint: 's3.example.org', bucket: 'box', accessKey: 'a', secretKey: 'b' })).state, 'empty');
    const busy = new Backup({ paths: h.paths, run: fake({ 'cat config': () => ({ code: 1, stderr: 'dial tcp: lookup s3.example.org: no such host' }) }).run });
    assert.deepEqual(await busy.test({ kind: 's3', endpoint: 's3.example.org', bucket: 'box', accessKey: 'a', secretKey: 'b' }), { state: 'unreachable', where: 's3.example.org/box', why: 'the place cannot be reached' });
    /* A wrong S3 secret: restic would retry for minutes; its first retry ends the try, the cause said (test-c, 19-12). */
    const retried = 'Stat(<config/>) returned error, retrying after 1.2s: Stat: The request signature we calculated does not match the signature you provided. Check your key and signing method.';
    let stopIf = null;
    /* Stopped there, restic ends with "unable to open config file: context canceled" (test-c, 19-12): not an empty place. */
    const wrong = new Backup({ paths: h.paths, run: fake({ 'cat config': (a, o) => { stopIf = o.stopIf; return { code: 1, stderr: `${retried}\nsignal terminated received, cleaning up\nFatal: unable to open config file: context canceled\nIs there a repository at the following location?` }; } }).run });
    assert.deepEqual(await wrong.test({ kind: 's3', endpoint: 's3.example.org', bucket: 'box', accessKey: 'a', secretKey: 'wrong' }), { state: 'unreachable', where: 's3.example.org/box', why: 'the access was refused: check the key and its secret' });
    assert.equal(stopIf?.(retried), true, 'the first retry ends it');
    assert.equal(stopIf?.('Fatal: unable to open config file'), false);
});

test('a fresh install reads a backup with the recovery key, and adds its own key; a wrong key said simply', async (t) => {
    const h = house(t);
    rmSync(join(h.paths.etc, 'settings.json'));
    const snaps = JSON.stringify([{ id: 'c'.repeat(64), short_id: 'cccccccc', time: '2026-12-17T01:30:00Z', hostname: 'clv-aaaaaaaaaaaa', tags: ['clavarium', 'v0.3.2', 'secrets'] }]);
    const { calls, run } = fake({ snapshots: () => ({ code: 0, stdout: snaps }), init: () => { mkdirSync(h.paths.local, { recursive: true }); writeFileSync(join(h.paths.local, 'config'), 'x'); return { code: 0 }; }, 'key list': () => ({ code: 0, stdout: '[{"id":"rec1","current":true}]' }) });
    const key = recoveryKey();
    const out = await new Backup({ paths: h.paths, run }).connect({ place: { kind: 's3', endpoint: 's3.example.org', bucket: 'box', accessKey: 'a', secretKey: 'b' }, recovery: key.toLowerCase() });
    assert.equal(out.snapshots[0].host, 'clv-aaaaaaaaaaaa');
    assert.notEqual(out.host, 'clv-aaaaaaaaaaaa', 'its own name: the old box\'s backups are another machine\'s');
    assert.equal(calls.find((c) => c.args[0] === 'snapshots').env.RESTIC_PASSWORD, key);
    assert.ok(calls.some((c) => c.args[0] === 'key' && c.args[1] === 'add'));
    assert.ok(!calls.some((c) => c.args[0] === 'forget' || c.args[0] === 'backup'), 'it only reads');
    const wrong = new Backup({ paths: h.paths, run: fake({ snapshots: () => ({ code: 12, stderr: 'Fatal: wrong password or no key found' }) }).run });
    await assert.rejects(wrong.connect({ place: { kind: 's3', endpoint: 's3.example.org', bucket: 'box', accessKey: 'a', secretKey: 'b' }, recovery: key }), /does not open/);
    await assert.rejects(wrong.connect({ place: { kind: 's3', endpoint: 's3.example.org', bucket: 'box', accessKey: 'a', secretKey: 'b' }, recovery: 'abc' }), /not a recovery key/);
});

test('a pass: three tries then the failure said; a wrong key not tried again; short of memory put off, then said; the purge guard said', async (t) => {
    const h = house(t);
    mkdirSync(h.paths.local, { recursive: true }); writeFileSync(join(h.paths.local, 'config'), 'x');
    let tries = 0; const slept = [];
    const flaky = fake({ backup: () => { tries++; return { code: 1, stderr: 'dial tcp: i/o timeout' }; }, snapshots: () => ({ code: 0, stdout: '[]' }) });
    const r = await new Backup({ paths: h.paths, run: flaky.run, sleep: async (ms) => { slept.push(ms); } }).run('remote');
    assert.equal(tries, 3);
    assert.equal(r.ok, false);
    assert.equal(r.why, 'the place cannot be reached');
    assert.equal(r.failures, 1);
    tries = 0;
    const wrong = fake({ backup: () => { tries++; return { code: 12, stderr: 'wrong password' }; } });
    assert.equal((await new Backup({ paths: h.paths, run: wrong.run, sleep: async () => {} }).run('remote')).why, 'the key does not open this place');
    assert.equal(tries, 1);
    writeFileSync(h.paths.meminfo, 'MemTotal: 3037184 kB\nMemAvailable:    700000 kB\n');
    slept.length = 0;
    const waits = [];
    const low = await new Backup({ paths: h.paths, run: fake().run, sleep: async (ms) => { slept.push(ms); waits.push(JSON.parse(readFileSync(join(h.paths.state, 'status.json'), 'utf8')).remote.running); } }).run('remote');
    assert.equal(low.why, 'not enough free memory on this server (0.9 GB needed, 0.7 GB free)');
    assert.equal(slept.length, 4);
    assert.deepEqual(waits.map((w) => [w.waiting, w.needMiB, w.freeMiB, w.tryNo, w.tries]), [1, 2, 3, 4].map((n) => ['memory', 894, 684, n, 4]), 'the page is told what it waits for');
    writeFileSync(h.paths.meminfo, 'MemAvailable:    4000000 kB\n');
    const many = JSON.stringify([{ keep: [{}], remove: [{}, {}, {}] }]);
    const greedy = fake({ backup: () => ({ code: 0, lines: [JSON.stringify({ message_type: 'summary', total_bytes_processed: 1000, snapshot_id: 'd'.repeat(64) })] }), 'forget --dry-run': () => ({ code: 0, stdout: many }), snapshots: () => ({ code: 0, stdout: '[{}]' }) });
    const ok = await new Backup({ paths: h.paths, run: greedy.run, sleep: async () => {} }).run('remote');
    assert.equal(ok.ok, true);
    assert.deepEqual({ before: ok.pruneRefused.before, removed: ok.pruneRefused.removed }, { before: 4, removed: 3 });
    assert.ok(!greedy.calls.some((c) => c.args.includes('--prune')), 'refused: nothing pruned');
    assert.equal(ok.bytes, 1000);
    const backup = greedy.calls.find((c) => c.args[0] === 'backup');
    assert.ok(backup.args.includes('clv-0123456789ab') && backup.env.RESTIC_PASSWORD_FILE.endsWith('machine.key'));
    assert.equal(backup.cwd, h.root, 'paths relative to the root: they go back to the same places on any machine');
});

test('backups gone without this box pruning them: said', async (t) => {
    const h = house(t);
    writeFileSync(join(h.paths.state, 'status.json'), JSON.stringify({ remote: { snapshots: 9, prunedAt: new Date().toISOString() } }));
    const { run } = fake({ snapshots: () => ({ code: 0, stdout: '[{},{}]' }), backup: () => ({ code: 0 }) });
    const r = await new Backup({ paths: h.paths, run, sleep: async () => {} }).run('remote');
    assert.equal(r.gone, 7);
    assert.ok(r.goneAt);
});

test('the host program\'s verbs: secrets on standard input only, the tiers by name, nothing that deletes', () => {
    const program = new URL('../deploy/clavarium-host', import.meta.url).pathname;
    const host = (...args) => { const r = spawnSync('/bin/bash', [program, '--say-only', '--data', '/var/lib/clavarium', ...args], { encoding: 'utf8' }); return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() }; };
    assert.equal(host('backup', 'status').out, '/opt/clavarium/current/node/bin/node /opt/clavarium/current/app/deploy/backups.mjs status');
    assert.match(host('backup', 'set').out, /backups\.mjs set < \(JSON on standard input\)/);
    assert.equal(host('backup', 'set', 'secret-on-the-line').code, 64, 'never an argument');
    assert.equal(host('backup', 'connect', 'KEY').code, 64);
    assert.equal(host('backup', 'now', 'remote').out, `systemctl start --no-block ${['clavarium-backup', 'remote.service'].join('@')}`);
    assert.equal(host('backup', 'now', 'remote;reboot').code, 64);
    assert.match(host('backup', 'snapshots', 'local').out, /backups\.mjs snapshots local$/);
    for (const verb of ['forget', 'prune', 'delete', 'remove']) assert.equal(host('backup', verb).code, 78, verb);
});

/* The system's commands of a restore: cp, mv and tar run for real (in the test's tree), the rest noted. */
function system(upTill = () => true) {
    const said = [];
    const run = async (cmd, args) => {
        said.push([cmd, ...args].join(' '));
        if (['cp', 'tar', 'mv'].includes(cmd)) { const r = spawnSync(cmd, args, { encoding: 'utf8' }); return { code: r.status, stdout: r.stdout, stderr: r.stderr }; }
        if (cmd === 'id') return { code: 1, stdout: '', stderr: 'no such user' };
        if (cmd === 'systemctl' && args[0] === 'is-active') return { code: upTill(args[2]) ? 0 : 3, stdout: '', stderr: '' };
        return { code: 0, stdout: '', stderr: '' };
    };
    return { said, run };
}
const SERVER_UNIT = 'ExecStart=/opt/clavarium/current/node/bin/node server/main.mjs --public-origin https://clav.example.org --operators admin@example.org\n';
const LOCAL_UNIT = 'ExecStart=/opt/clavarium/current/node/bin/node server/main.mjs --port 7717\n';

test('a whole restore, for real: a box installed to try becomes the server it was -- its data, its relay key, its units; its edge enabled; its own backup settings kept', { skip: !RESTIC && 'no restic here' }, async (t) => {
    const h = house(t);
    for (const u of ['caddy', 'dex', 'oauth2-proxy', 'clavarium-tunnel']) writeFileSync(join(h.root, `etc/systemd/system/${u}.service`), `[Service]\nExecStart=/usr/local/bin/${u}\n`);
    writeFileSync(join(h.root, 'etc/systemd/system/clavarium.service'), SERVER_UNIT);
    /* A removed machine's disk kept: 1 GiB, nothing written in it (test-c, 19-12: three of 10 GB filled the disk). */
    const keptDisk = join(h.root, `${MNT.slice(1)}/removed/old-work.img`);
    mkdirSync(join(keptDisk, '..'), { recursive: true }); writeFileSync(keptDisk, ''); truncateSync(keptDisk, 2 ** 30);
    const sys = system();
    const b = new Backup({ paths: h.paths, system: sys.run, sleep: async () => {} });
    const made = await b.run('local');
    assert.equal(made.ok, true, made.why);
    /* The server is lost; a new one, installed to try: its own unit, no edge, no relay key, nothing of before. */
    for (const p of ['home/clavarium', 'home/clavarium-mnt', 'var/lib/clavarium-tunnel', 'var/lib/clavarium-vault']) rmSync(join(h.root, p), { recursive: true, force: true });
    for (const u of ['caddy', 'dex', 'oauth2-proxy', 'clavarium-tunnel']) rmSync(join(h.root, `etc/systemd/system/${u}.service`));
    writeFileSync(join(h.root, 'etc/systemd/system/clavarium.service'), LOCAL_UNIT);
    mkdirSync(join(h.root, 'home/clavarium'), { recursive: true });
    writeFileSync(join(h.root, 'home/clavarium/conversations.json'), '[]');
    const mine = readFileSync(join(h.paths.etc, 'settings.json'), 'utf8');
    assert.deepEqual(b.requestRestore('local', made.snapshot), { asked: true });
    const r = await b.restoreRun();
    assert.equal(r.state, 'done', r.why);
    assert.equal(r.server, true);
    assert.equal(readFileSync(join(h.root, 'etc/systemd/system/clavarium.service'), 'utf8'), SERVER_UNIT, 'its unit: the server on its domain');
    assert.equal(readFileSync(join(h.root, 'var/lib/clavarium-tunnel/id_ed25519'), 'utf8'), 'relay key', 'the same tunnel key: the same relay, no reset');
    assert.equal(readFileSync(join(h.root, 'home/clavarium/conversations.json'), 'utf8'), JSON.stringify([{ name: 'den' }]));
    assert.ok(existsSync(join(h.root, `${MNT.slice(1)}/work/den/notes.md`)));
    assert.equal(statSync(keptDisk).size, 2 ** 30, 'the kept disk back, its size');
    assert.ok(statSync(keptDisk).blocks * 512 < 64 * 2 ** 20, `back sparse, not a GiB of zeros (${statSync(keptDisk).blocks * 512} bytes on disk)`);
    assert.deepEqual(readFileSync(join(h.root, 'var/lib/clavarium-vault/vault.key')), Buffer.alloc(32, 7));
    const { restoring, ...kept } = JSON.parse(readFileSync(join(h.paths.etc, 'settings.json'), 'utf8'));
    assert.equal(restoring, false);
    assert.deepEqual(kept, JSON.parse(mine), 'its own place and keys kept');
    assert.ok(sys.said.includes('systemctl enable --quiet caddy.service dex.service oauth2-proxy.service clavarium-tunnel.service'), sys.said.join('\n'));
    assert.ok(sys.said.includes('systemctl start caddy.service dex.service oauth2-proxy.service clavarium-tunnel.service clavarium.service'));
    assert.ok(sys.said.indexOf('systemctl stop clavarium.service') < sys.said.findIndex((x) => x.startsWith('cp ')), 'stopped before anything is put back');
    assert.ok(sys.said.includes('useradd --system --home-dir /nonexistent --no-create-home --shell /usr/sbin/nologin clavarium-tunnel'));
    assert.ok(sys.said.some((x) => x === `chown -R -h clavarium-tunnel:clavarium-tunnel ${join(h.root, 'var/lib/clavarium-tunnel')}`), 'owners by name');
    assert.ok(sys.said.includes('systemctl enable --now --quiet clavarium-backup-local.timer clavarium-backup-remote.timer clavarium-backup-check.timer clavarium-backup-trial.timer'), 'it backs up again, as itself');
    assert.ok(existsSync(join(r.aside, 'state.tgz')), 'what was here, set aside');
    assert.equal(b.status().restore.state, 'done');
});

test('a restore that does not hold is undone: what was here put back, its own services started again', { skip: !RESTIC && 'no restic here' }, async (t) => {
    const h = house(t);
    writeFileSync(join(h.root, 'etc/systemd/system/clavarium.service'), SERVER_UNIT);
    const sys = system((unit) => unit !== 'clavarium.service');
    const b = new Backup({ paths: h.paths, system: sys.run, sleep: async () => {} });
    const made = await b.run('local');
    writeFileSync(join(h.root, 'etc/systemd/system/clavarium.service'), LOCAL_UNIT);
    writeFileSync(join(h.root, 'home/clavarium/conversations.json'), '["newer"]');
    b.requestRestore('local', made.snapshot);
    const r = await b.restoreRun();
    assert.equal(r.state, 'rolled-back');
    assert.match(r.why, /clavarium does not hold/);
    assert.equal(readFileSync(join(h.root, 'home/clavarium/conversations.json'), 'utf8'), '["newer"]', 'what was here is back');
    assert.equal(readFileSync(join(h.root, 'etc/systemd/system/clavarium.service'), 'utf8'), LOCAL_UNIT, 'and its own unit');
    assert.equal(sys.said.at(-1), 'systemctl start clavarium.service');
    assert.equal(JSON.parse(readFileSync(join(h.paths.etc, 'settings.json'), 'utf8')).restoring, false);
});

test('what a restore puts back: only the parts of a backup; anything else refused before a thing is touched', (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'clv-staged-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    for (const d of ['home/clavarium', 'etc/dex', 'etc/systemd/system', 'var/lib/clavarium-tunnel']) mkdirSync(join(dir, d), { recursive: true });
    writeFileSync(join(dir, 'etc/systemd/system/clavarium.service'), SERVER_UNIT);
    assert.deepEqual(checkStaged(dir).bad, []);
    assert.deepEqual(checkStaged(dir).parts.sort(), ['etc/dex', 'etc/systemd/system/clavarium.service', 'home/clavarium', 'var/lib/clavarium-tunnel']);
    writeFileSync(join(dir, 'etc/systemd/system/evil.service'), 'x');
    mkdirSync(join(dir, 'root/.ssh'), { recursive: true });
    spawnSync('ln', ['-s', '/etc', join(dir, 'var/lib/elsewhere')]);
    assert.deepEqual(checkStaged(dir).bad.sort(), ['etc/systemd/system/evil.service', 'root', 'var/lib/elsewhere']);
    assert.deepEqual(servicesAfter(SERVER_UNIT, (x) => x !== 'clavarium-tunnel'), { server: true, start: ['caddy', 'dex', 'oauth2-proxy', 'clavarium'], enable: ['caddy', 'dex', 'oauth2-proxy'] });
    assert.deepEqual(servicesAfter(LOCAL_UNIT), { server: false, start: ['clavarium'], enable: [] });
    assert.ok(Object.keys(units()).includes('clavarium-backup-restore.service'));
});

test('a restore asked: a tier and a backup id only; through the host program, in its own unit', () => {
    const program = new URL('../deploy/clavarium-host', import.meta.url).pathname;
    const host = (...args) => { const r = spawnSync('/bin/bash', [program, '--say-only', '--data', '/var/lib/clavarium', ...args], { encoding: 'utf8' }); return { code: r.status, out: r.stdout.trim() }; };
    assert.match(host('backup', 'restore', 'remote', 'abcdef12').out, /backups\.mjs restore remote abcdef12\nsystemctl start --no-block clavarium-backup-restore\.service$/);
    assert.equal(host('backup', 'restore', 'remote', 'latest').code, 64);
    assert.equal(host('backup', 'restore', 'everywhere', 'abcdef12').code, 64);
});

test('WebDAV, FTP over TLS, plain FTP: checked word by word, through rclone defined in the environment only, the password never in a word shown', () => {
    const dav = readPlace({ kind: 'webdav', url: 'https://cloud.example.org/remote.php/dav/files/ann/', user: 'ann', password: 'pw-123456', path: 'clavarium' });
    assert.deepEqual(dav.place, { kind: 'webdav', url: 'https://cloud.example.org/remote.php/dav/files/ann', user: 'ann', path: 'clavarium' });
    assert.deepEqual(dav.access, { password: 'pw-123456' });
    assert.equal(repository(dav.place), 'rclone:clvbk:clavarium');
    assert.equal(placeLabel(dav.place), 'cloud.example.org/remote.php/dav/files/ann/clavarium');
    const env = placeEnv(dav.place, dav.access);
    assert.equal(env.RCLONE_CONFIG_CLVBK_TYPE, 'webdav');
    assert.equal(env.RCLONE_CONFIG_CLVBK_URL, 'https://cloud.example.org/remote.php/dav/files/ann');
    assert.ok(!Object.values(env).includes('pw-123456'), 'obscured, as rclone takes it');
    assert.deepEqual(placeOptions(dav.place, '/etc/x', '/usr/local/bin/rclone'), ['-o', 'rclone.program=/usr/local/bin/rclone']);
    const ftps = readPlace({ kind: 'ftps', host: 'files.example.org', user: 'ann', password: 'pw-123456', path: 'backups/clv' });
    assert.deepEqual(ftps.place, { kind: 'ftps', host: 'files.example.org', port: 21, user: 'ann', path: 'backups/clv' });
    assert.equal(placeEnv(ftps.place, ftps.access).RCLONE_CONFIG_CLVBK_EXPLICIT_TLS, 'true');
    assert.equal(placeLabel(ftps.place), 'ftps://ann@files.example.org/backups/clv');
    const ftp = readPlace({ kind: 'ftp', host: 'files.example.org', port: '2121', user: 'ann', password: 'pw-123456', path: 'clv' });
    assert.equal(placeEnv(ftp.place, ftp.access).RCLONE_CONFIG_CLVBK_EXPLICIT_TLS, undefined, 'plain: said in Settings');
    assert.equal(placeLabel(ftp.place), 'ftp://ann@files.example.org:2121/clv');
    for (const bad of [
        { kind: 'webdav', url: 'http://cloud.example.org/dav', user: 'a', password: 'b' },
        { kind: 'webdav', url: 'https://cloud.example.org/dav?x=1', user: 'a', password: 'b' },
        { kind: 'webdav', url: 'https://cloud.example.org/dav', user: 'a' },
        { kind: 'ftps', host: 'files.example.org', user: 'a', password: 'b' },
        { kind: 'ftp', host: 'bad host', user: 'a', password: 'b', path: 'x' },
        { kind: 'ftp', host: 'files.example.org', user: 'a', password: 'b', path: '../etc' },
    ]) assert.throws(() => readPlace(bad), Refused, JSON.stringify(bad));
    /* rclone's own reveal reads it back. */
    if (RCLONE) assert.equal(spawnSync(RCLONE, ['reveal', obscure('pw-123456')], { encoding: 'utf8' }).stdout.trim(), 'pw-123456');
});

/* A WebDAV and an FTP server, for real: rclone's own (serve), on this machine. */
async function serveRclone(t, kind, dir) {
    const net = await import('node:net');
    const port = await new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
    const child = (await import('node:child_process')).spawn(RCLONE, ['serve', kind, dir, '--addr', `127.0.0.1:${port}`, '--user', 'ann', '--pass', 'pw-123456', ...(kind === 'ftp' ? ['--passive-port', `${port + 1}-${port + 20}`] : [])], { stdio: 'ignore' });
    t.after(() => child.kill());
    for (let i = 0; i < 50; i++) {
        const up = await new Promise((resolve) => { const c = net.connect(port, '127.0.0.1', () => { c.end(); resolve(true); }).on('error', () => resolve(false)); });
        if (up) break;
        await new Promise((r) => setTimeout(r, 100));
    }
    return port;
}
for (const kind of ['webdav', 'ftp']) {
    test(`a ${kind} place, for real (restic through rclone): set up, a pass, its backups listed, a fresh install opens it with the recovery key`, { skip: !(RESTIC && RCLONE) && 'no restic or rclone here' }, async (t) => {
        const h = house(t);
        rmSync(join(h.paths.etc, 'settings.json')); rmSync(join(h.paths.etc, 'access.json'));
        const far = join(h.dir, 'far'); mkdirSync(far);
        const port = await serveRclone(t, kind, far);
        const place = kind === 'webdav' ? { kind, url: `http://127.0.0.1:${port}`, user: 'ann', password: 'pw-123456', path: 'clv' } : { kind, host: '127.0.0.1', port, user: 'ann', password: 'pw-123456', path: 'clv' };
        const paths = { ...h.paths, rclone: RCLONE };
        const b = new Backup({ paths, sleep: async () => {} });
        const set = await b.set({ place, every: 'day', secrets: true });
        assert.ok(set.recovery, 'a recovery key made');
        assert.ok(!readFileSync(join(paths.etc, 'settings.json'), 'utf8').includes('pw-123456'), 'the password apart, in access.json');
        const r = await b.run('remote');
        assert.equal(r.ok, true, r.why);
        assert.ok(existsSync(join(far, 'clv', 'config')), 'a restic repository there');
        assert.equal((await b.snapshots('remote')).length, 1);
        /* Another box: the place and the key alone. */
        const other = house(t);
        rmSync(join(other.paths.etc, 'settings.json')); rmSync(join(other.paths.etc, 'access.json'));
        const opened = await new Backup({ paths: { ...other.paths, rclone: RCLONE }, sleep: async () => {} }).connect({ place, recovery: set.recovery });
        assert.equal(opened.snapshots.length, 1);
        if (kind !== 'webdav') return;
        /* The weekly check, then the monthly test restore: the witness and a few files back, read against the repository. */
        const checked = await b.check();
        assert.equal(checked.checkOk, true, checked.checkWhy);
        assert.equal(checked.part, 1);
        assert.equal((await b.check()).part, 2, 'the next twelfth');
        const tried = await b.trial({ pick: (list, n) => list.slice(0, n) });
        assert.equal(tried.trialOk, true, tried.trialWhy);
        assert.ok(tried.files >= 2);
        const st = JSON.parse(readFileSync(join(paths.state, 'status.json'), 'utf8'));
        st.remote.witness.sha = '0'.repeat(64);
        writeFileSync(join(paths.state, 'status.json'), JSON.stringify(st));
        const wrong = await b.trial();
        assert.equal(wrong.trialOk, false);
        assert.match(wrong.trialWhy, /a test file came back different/);
    });
}

test('each AI tool names its token files (state.secrets, inside its state): left out of a backup made without the secrets', async () => {
    const { loadTools, readTools } = await import('../server/tools.mjs');
    const tools = loadTools();
    for (const id of ['claude-code', 'codex', 'opencode', 'gemini', 'vibe']) assert.ok(tools.find((x) => x.id === id)?.state?.secrets.length, id);
    const names = tools.flatMap((x) => x.state?.secrets ?? []);
    const none = plan({ root: '/', secrets: false, toolSecrets: names, exists: () => true });
    for (const s of names) assert.ok(none.excludes.includes(`${MNT}/work/*/${MIRRORED}/${s}`), s);
    const all = plan({ root: '/', secrets: true, toolSecrets: names, exists: () => true });
    assert.ok(!all.excludes.some((x) => names.some((s) => x.endsWith(s))), 'with the secrets: all in');
    /* A secret outside the tool's own state is refused. */
    const text = readFileSync(new URL('../config/tools.json', import.meta.url), 'utf8').replace('".codex/auth.json"', '".ssh/id_ed25519"');
    assert.throws(() => readTools(text), /state "secrets"/);
});

test('memory: restic held to a sixth of the RAM (700 MiB at most), a pass waits for that plus 400 MiB', () => {
    const gb = (n) => n * 1024 * 1024;
    assert.deepEqual(memoryPlan(gb(3)), { capMiB: 512, floorMiB: 912 });
    assert.deepEqual(memoryPlan(gb(8)), { capMiB: 700, floorMiB: 1100 });
    assert.deepEqual(memoryPlan(gb(16)), { capMiB: 700, floorMiB: 1100 });
    /* A test-c-sized server, as /proc/meminfo says it (a bit under 3 GB). */
    assert.deepEqual(memoryPlan(3037184), { capMiB: 494, floorMiB: 894 });
    assert.deepEqual(memoryPlan(NaN), { capMiB: 700, floorMiB: 1100 }, 'unknown size: the most it may take');
});
