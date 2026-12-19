/*
 * THE BACKUPS' PROGRAMS (#609): restic, and rclone for the places restic does not reach itself (WebDAV, FTP).
 *
 * One place for their exact releases and checksums, used by install.sh (a fresh install) AND by the updater at each
 * of its runs: a server installed before backups existed gets them through an update, never through install.sh again
 * (found on test-c, 18-12: an updated server had no restic, and Settings, Backups could do nothing).
 *
 * Idempotent: a program already there at its pinned release is left alone. A failure (no network, a checksum that
 * does not match) changes nothing on the machine, is written in the backups' status for Settings (with why), and is
 * tried again at the next run or by the page's "Try again" (the host program's "backup programs").
 *
 *   node backup-programs.mjs ensure     as root: fetched and put in place when missing; the outcome as JSON
 */
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync, mkdirSync, rmSync, chmodSync, realpathSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

export const BIN = '/usr/local/bin';
/* The backups' status file (deploy/backups.mjs PATHS.state): the page reads it through the server. */
export const STATUS_FILE = '/var/lib/clavarium/backup/status.json';

/* Exact releases, exact checksums of what is downloaded (the archive, as the project publishes it). */
export const PROGRAMS = Object.freeze([
    Object.freeze({
        name: 'restic', version: '0.20.0',
        url: 'https://github.com/restic/restic/releases/download/v0.20.0/restic_0.20.0_linux_amd64.bz2',
        sha256: '0ccd9fa7885074a24603b051e01bf9bd8b5e45d6a1791e9d9887e9e9372107f7',
        unpack: 'bz2',
        /* "restic 0.20.0 compiled with go1.25 on linux/amd64" */
        versionOf: (out) => String(out).split('\n')[0].split(' ')[1] ?? '',
    }),
    Object.freeze({
        name: 'rclone', version: 'v1.76.1',
        url: 'https://github.com/rclone/rclone/releases/download/v1.76.1/rclone-v1.76.1-linux-amd64.zip',
        sha256: '76e009a1d5d9325eeec3f9e0f6140c48f7b06a8cc66cec4d8ce8f1024ffa6c31',
        unpack: 'zip', member: 'rclone-v1.76.1-linux-amd64/rclone',
        /* "rclone v1.76.1" then more lines */
        versionOf: (out) => String(out).split('\n')[0].split(' ')[1] ?? '',
    }),
]);

function runArgv(argv, { timeoutMs = 120_000 } = {}) {
    return new Promise((resolve) => {
        let stdout = ''; let stderr = ''; let child;
        try { child = spawn(argv[0], argv.slice(1), { env: { PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin', HOME: '/root' }, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (error) { resolve({ code: 127, stdout: '', stderr: error.message }); return; }
        const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
        child.stdout.on('data', (d) => { if (stdout.length < 100_000) stdout += d; });
        child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-4000); });
        child.on('error', (error) => { clearTimeout(timer); resolve({ code: 127, stdout, stderr: error.message }); });
        child.on('close', (code) => { clearTimeout(timer); resolve({ code: code ?? 1, stdout, stderr }); });
    });
}

/* bzip2 and unzip are not on every server; python3 is (install.sh uses it the same way). */
const UNPACK = {
    bz2: (from, to) => ['python3', '-c', 'import bz2,shutil,sys; shutil.copyfileobj(bz2.open(sys.argv[1]), open(sys.argv[2], "wb"))', from, to],
    zip: (from, to, member) => ['python3', '-c', 'import zipfile,shutil,sys; shutil.copyfileobj(zipfile.ZipFile(sys.argv[1]).open(sys.argv[3]), open(sys.argv[2], "wb"))', from, to, member],
};

/* The version of a program as it answers, or '' when it is not there (or does not run). */
export async function versionHere(p, { bin = BIN, run = runArgv } = {}) {
    const r = await run([join(bin, p.name), 'version'], { timeoutMs: 20_000 });
    return r.code === 0 ? p.versionOf(r.stdout) : '';
}

/* EACH PROGRAM AT ITS PINNED RELEASE. -> { ok, at, restic, rclone, why } where each program is 'present', 'installed'
   or 'failed'; `why`: the first failure, in a few words (shown in Settings, Backups). Never throws. */
export async function ensureBackupPrograms({ programs = PROGRAMS, bin = BIN, run = runArgv, fetcher = fetch, log = () => {}, now = () => new Date(), arch = process.arch, work = tmpdir() } = {}) {
    const out = { ok: true, at: now().toISOString(), why: null };
    for (const p of programs) {
        if (await versionHere(p, { bin, run }) === p.version) { out[p.name] = 'present'; continue; }
        try {
            /* Only the amd64 builds are pinned: another processor is said, not guessed. */
            if (arch !== 'x64') throw new Error(`no pinned build for this processor (${arch})`);
            let answer;
            try { answer = await fetcher(p.url, { signal: AbortSignal.timeout(300_000) }); } catch (error) { throw new Error(`could not be downloaded (${error.cause?.code ?? error.message})`); }
            if (!answer.ok) throw new Error(`could not be downloaded (HTTP ${answer.status})`);
            const bytes = Buffer.from(await answer.arrayBuffer());
            if (createHash('sha256').update(bytes).digest('hex') !== p.sha256) throw new Error('the download is not the expected file (checksum)');
            const dir = join(work, `clv-programs-${randomBytes(4).toString('hex')}`);
            mkdirSync(dir, { recursive: true, mode: 0o700 });
            try {
                writeFileSync(join(dir, 'archive'), bytes);
                const unpacked = await run(UNPACK[p.unpack](join(dir, 'archive'), join(dir, p.name), p.member), { timeoutMs: 120_000 });
                if (unpacked.code !== 0) throw new Error(`could not be unpacked (${String(unpacked.stderr).trim().split('\n').pop()?.slice(0, 120) || `exit ${unpacked.code}`})`);
                /* Put in place at once: written next to it, then renamed (a backup running meanwhile keeps the old one). */
                mkdirSync(bin, { recursive: true });
                const next = join(bin, `.${p.name}.new`);
                writeFileSync(next, readFileSync(join(dir, p.name)));
                chmodSync(next, 0o755);
                renameSync(next, join(bin, p.name));
            } finally { rmSync(dir, { recursive: true, force: true }); }
            const v = await versionHere(p, { bin, run });
            if (v !== p.version) throw new Error(`does not run after its install (${v || 'no answer'})`);
            out[p.name] = 'installed';
            log(`${p.name} ${p.version} installed`);
        } catch (error) {
            out[p.name] = 'failed'; out.ok = false;
            out.why ??= `${p.name} ${error.message}`;
            log(`${p.name} ${p.version} not installed: ${error.message}`);
        }
    }
    return out;
}

/* The outcome kept in the backups' status, beside what the passes wrote (read, merged, renamed in place). */
export function recordPrograms(outcome, file = STATUS_FILE) {
    let now = {};
    try { now = JSON.parse(readFileSync(file, 'utf8')); } catch { /* first */ }
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.${randomBytes(4).toString('hex')}.new`;
    writeFileSync(tmp, `${JSON.stringify({ ...now, programs: outcome }, null, 2)}\n`, { mode: 0o644 });
    renameSync(tmp, file);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
    if (process.argv[2] !== 'ensure') { console.error('usage: backup-programs.mjs ensure'); process.exit(64); }
    if (process.getuid?.() !== 0) { console.error('backup-programs: REFUSED: run it as root'); process.exit(78); }
    const outcome = await ensureBackupPrograms({ log: (line) => console.error(`backup-programs: ${line}`) });
    try { recordPrograms(outcome); } catch (error) { console.error(`backup-programs: the outcome could not be kept: ${error.message}`); }
    console.log(JSON.stringify(outcome));
    if (!outcome.ok) process.exitCode = 1;
}
