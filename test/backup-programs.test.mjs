/* The backups' programs (deploy/backup-programs.mjs): fetched when missing, left alone when there, a failure kept
   with why and changing nothing; one place for the pins (install.sh and the updater both use it). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, copyFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { ensureBackupPrograms, recordPrograms, PROGRAMS } from '../deploy/backup-programs.mjs';

const sha = (text) => createHash('sha256').update(text).digest('hex');
/* A program here is a text file "name version": its "version" answer reads it; unpacking copies the archive. */
const fakeRun = (calls) => async (argv) => {
    calls.push(argv);
    if (argv[1] === 'version') return existsSync(argv[0]) ? { code: 0, stdout: `${readFileSync(argv[0], 'utf8')}\n`, stderr: '' } : { code: 127, stdout: '', stderr: 'not found' };
    if (argv[0] === 'python3') { copyFileSync(argv[3], argv[4]); return { code: 0, stdout: '', stderr: '' }; }
    return { code: 1, stdout: '', stderr: 'unexpected' };
};
const program = (name, version) => ({ name, version, url: `https://example.org/${name}.bz2`, sha256: sha(`${name} ${version}`), unpack: 'bz2', versionOf: (out) => out.split('\n')[0].split(' ')[1] ?? '' });
const fetcher = (fetched, bodies) => async (url) => { fetched.push(url); const body = bodies[url]; if (body instanceof Error) throw body; return { ok: true, status: 200, arrayBuffer: async () => new TextEncoder().encode(body).buffer }; };

function place(t) {
    const dir = mkdtempSync(join(tmpdir(), 'bk-programs-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    return { bin: join(dir, 'bin'), work: dir };
}

test('missing programs are fetched, checked, put in place; a second run fetches nothing', async (t) => {
    const { bin, work } = place(t);
    const programs = [program('restic', '0.20.0'), program('rclone', 'v1.76.1')];
    const calls = []; const fetched = []; const logged = [];
    const bodies = { 'https://example.org/restic.bz2': 'restic 0.20.0', 'https://example.org/rclone.bz2': 'rclone v1.76.1' };
    const got = await ensureBackupPrograms({ programs, bin, work, run: fakeRun(calls), fetcher: fetcher(fetched, bodies), log: (l) => logged.push(l), arch: 'x64' });
    assert.equal(got.ok, true); assert.equal(got.restic, 'installed'); assert.equal(got.rclone, 'installed'); assert.equal(got.why, null);
    assert.equal(readFileSync(join(bin, 'restic'), 'utf8'), 'restic 0.20.0');
    assert.equal(statSync(join(bin, 'restic')).mode & 0o777, 0o755);
    assert.deepEqual(logged, ['restic 0.20.0 installed', 'rclone v1.76.1 installed']);
    fetched.length = 0;
    const again = await ensureBackupPrograms({ programs, bin, work, run: fakeRun(calls), fetcher: fetcher(fetched, bodies), arch: 'x64' });
    assert.deepEqual([again.ok, again.restic, again.rclone], [true, 'present', 'present']);
    assert.deepEqual(fetched, [], 'nothing fetched when both are there');
});

test('an older release is replaced; a wrong checksum or no network changes nothing and says why', async (t) => {
    const { bin, work } = place(t);
    const programs = [program('restic', '0.20.0'), program('rclone', 'v1.76.1')];
    const calls = [];
    mkdirSync(bin, { recursive: true }); writeFileSync(join(bin, 'restic'), 'restic 0.17.0');
    const bad = await ensureBackupPrograms({ programs, bin, work, run: fakeRun(calls), arch: 'x64', fetcher: fetcher([], { 'https://example.org/restic.bz2': 'restic 0.20.0 TAMPERED', 'https://example.org/rclone.bz2': Object.assign(new Error('fetch failed'), { cause: { code: 'ENOTFOUND' } }) }) });
    assert.equal(bad.ok, false); assert.equal(bad.restic, 'failed'); assert.equal(bad.rclone, 'failed');
    assert.equal(bad.why, 'restic the download is not the expected file (checksum)', 'the first failure, in words');
    assert.equal(readFileSync(join(bin, 'restic'), 'utf8'), 'restic 0.17.0', 'the old one left as it was');
    assert.equal(existsSync(join(bin, 'rclone')), false);
    const good = await ensureBackupPrograms({ programs, bin, work, run: fakeRun(calls), arch: 'x64', fetcher: fetcher([], { 'https://example.org/restic.bz2': 'restic 0.20.0', 'https://example.org/rclone.bz2': 'rclone v1.76.1' }) });
    assert.deepEqual([good.ok, good.restic, good.rclone], [true, 'installed', 'installed']);
    const arm = await ensureBackupPrograms({ programs: [program('restic', '0.21.0')], bin, work, run: fakeRun(calls), arch: 'arm64', fetcher: fetcher([], {}) });
    assert.equal(arm.why, 'restic no pinned build for this processor (arm64)');
});

test('the outcome is kept in the status beside what the passes wrote', async (t) => {
    const { work } = place(t);
    const file = join(work, 'state', 'status.json');
    recordPrograms({ ok: false, why: 'restic could not be downloaded (ENOTFOUND)' }, file);
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), configured: true }));
    recordPrograms({ ok: true, why: null }, file);
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { programs: { ok: true, why: null }, configured: true });
});

test('one place for the pins: install.sh runs the helper and holds no release of its own; the updater runs it each turn', () => {
    const install = readFileSync(new URL('../deploy/install.sh', import.meta.url), 'utf8');
    assert.match(install, /deploy\/backup-programs\.mjs" ensure/);
    assert.doesNotMatch(install, /RESTIC_VERSION|RCLONE_SHA256|restic_.*_linux_amd64/);
    const updater = readFileSync(new URL('../deploy/updater.mjs', import.meta.url), 'utf8');
    assert.match(updater, /import\('\.\/backup-programs\.mjs'\)[^]*ensureBackupPrograms[^]*recordPrograms\(got\)/);
    const host = readFileSync(new URL('../deploy/clavarium-host', import.meta.url), 'utf8');
    assert.match(host, /"backup programs"\)[^]*deploy\/backup-programs\.mjs" ensure/);
    for (const p of PROGRAMS) { assert.match(p.sha256, /^[0-9a-f]{64}$/); assert.ok(p.url.includes(p.version)); }
});
