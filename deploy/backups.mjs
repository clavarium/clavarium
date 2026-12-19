#!/usr/bin/env node
/* ---------------------------------------------------------------------------
 * ENCRYPTED BACKUPS (#609): what Clavarium remembers, copied every hour to a
 * place on this machine (LOCAL) and every day to a place elsewhere (REMOTE),
 * by restic -- encrypted here, incremental, deduplicated. Two independent
 * repositories, each with its own key: one damaged never damages the other.
 *
 * Runs as root, and ONLY through two doors: systemd (clavarium-backup@.service,
 * started by its timers, or asked by the host program) and the host program's
 * verbs (clavarium-host backup ...). The server never reads a key nor an access
 * to the remote place: it hands them over once, on standard input, and reads
 * back status.json, which holds neither.
 *
 *   /etc/clavarium/backup/            root's, 0700 -- NEVER in a backup itself:
 *       settings.json                 the place (without its secrets), how often, secrets in or not, this box's id
 *       access.json                   the place's secrets (S3 keys)
 *       machine.key  local.key        the keys this box opens its two repositories with
 *       ssh_key(.pub)  known_hosts    for an SFTP place: made here, only the public half is shown
 *   /var/lib/clavarium/backup/status.json   what happened, read by the server (no secret in it)
 *   /var/lib/clavarium-backup/local    the local repository
 *
 * THE RECOVERY KEY. A second key on the remote repository, GENERATED here (26
 * signs, ~130 bits, never chosen by a person), printed once for the owner's
 * sheet and never written anywhere. With the place and that key, a new machine
 * brings everything back; without the key, nothing can (no back door).
 *
 * NOTHING IS EVER DELETED BY HAND. Old backups go by one fixed rule only (KEEP_*,
 * per machine: a new box sharing the place never prunes the old one's), and the
 * rule is refused when it would take more than half of what there is.
 *
 * Exit codes: 0 done; 64 usage; 78 refused, with the reason; 1 failed.
 * --------------------------------------------------------------------------- */
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes, createCipheriv, createHash } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync, mkdirSync, rmSync, existsSync, readdirSync, statfsSync, chmodSync, realpathSync, lstatSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PATHS = Object.freeze({
    root: '/',
    etc: '/etc/clavarium/backup',
    state: '/var/lib/clavarium/backup',
    local: '/var/lib/clavarium-backup/local',
    cache: '/var/cache/clavarium-backup',
    conf: '/etc/clavarium/host.conf',
    units: '/etc/systemd/system',
    meminfo: '/proc/meminfo',
    restic: '/usr/local/bin/restic', rclone: '/usr/local/bin/rclone',
    code: '/opt/clavarium',
    lock: '/run/lock/clavarium-backup.lock',
});

export class Refused extends Error {}

/* THE RULE, fixed by the owner (not a setting): a backup kept per day for 7 days, per week for 4 weeks, per month for
   6 months, per year for 3 years. restic counts BACKUPS THAT EXIST, not the calendar: backups that stopped for two
   months leave the last ones in place. (Never --keep-within: that one counts time.) The newest is always kept. */
export const KEEP_REMOTE = Object.freeze(['--keep-daily', '7', '--keep-weekly', '4', '--keep-monthly', '6', '--keep-yearly', '3']);
/* Here: the last 24 hours, and one for each of the last 2 days -- it guards against a mistake, not a dead disk. */
export const KEEP_LOCAL = Object.freeze(['--keep-hourly', '24', '--keep-daily', '2']);
/* How often old backups go: the remote one weekly, the local one daily (pruning reads the whole index). */
export const PRUNE_EVERY_MS = { remote: 6.5 * 86_400_000, local: 20 * 3600_000 };
/* Three tries, spaced, then the failure is said: never a retry without end. */
export const TRY_SPACING_MS = [2 * 60_000, 10 * 60_000];
/* Short of memory: put off 15 minutes, 4 times at most, then said. */
/* MEMORY, from this server's own size: restic is held to a sixth of the RAM (700 MiB at most), and a pass waits until
   that much is free plus a margin for the rest of the server. A fixed 1.5 GB floor kept a 3 GB server from ever
   backing up (test-c, 19-12): 3 GB -> ~490 MiB cap, ~0.9 GB floor; 8 GB and more -> 700 MiB, 1.1 GB. */
export const RESTIC_CAP_MIB = 700;
export const MEMORY_MARGIN_MIB = 400;
export function memoryPlan(totalKb) {
    const totalMiB = Number(totalKb) / 1024;
    const capMiB = Number.isFinite(totalMiB) && totalMiB > 0 ? Math.min(RESTIC_CAP_MIB, Math.floor(totalMiB / 6)) : RESTIC_CAP_MIB;
    return { capMiB, floorMiB: capMiB + MEMORY_MARGIN_MIB };
}
export const MEMORY_WAITS = 4;
export const MEMORY_WAIT_MS = 15 * 60_000;
/* The remote rhythm: once a day before the update window (02:00-05:00), or every 6 hours (a setting). */
export const EVERY = Object.freeze({ day: '*-*-* 01:30:00', '6h': '*-*-* 01,07,13,19:30:00' });

/* THE RECOVERY KEY: 26 signs of Crockford's base 32 (no I, L, O, U: nothing to misread), 5 bits each = 130 bits,
   shown in groups of 4. Typed back, it forgives case, spaces, dashes, and O/I/L for 0/1. */
export const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const RECOVERY_SIGNS = 26;
export function recoveryKey(random = randomBytes) {
    const bytes = random(RECOVERY_SIGNS);
    const signs = Array.from(bytes.subarray(0, RECOVERY_SIGNS), (b) => ALPHABET[b & 31]).join('');
    return signs.match(/.{1,4}/g).join('-');
}
export function readRecovery(text) {
    const s = String(text ?? '').toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
    if (s.length !== RECOVERY_SIGNS || [...s].some((c) => !ALPHABET.includes(c))) return null;
    return s.match(/.{1,4}/g).join('-');
}

/* THE PLACE, as Settings sends it: checked word by word -- each becomes part of a command run as root. What is
   kept apart (`access`) is its secrets; `place` is what may be shown. */
const HOST = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$|^(\d{1,3}\.){3}\d{1,3}$/;
const PRIVATE = /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|[a-z0-9-]+\.(lan|local|internal|home\.arpa))$/;
const BUCKET = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
const SUBPATH = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/;
const USER = /^[a-z_][a-z0-9_.-]{0,31}$/;
const REGION = /^[a-z0-9-]{1,32}$/;
const PLAIN = /^[\x21-\x7e]{1,256}$/;
const nameOk = (p) => SUBPATH.test(p) && !p.split('/').some((x) => x === '.' || x === '..');
export const KINDS = ['s3', 'sftp', 'webdav', 'ftps', 'ftp'];
/* Through rclone (restic's rclone backend): WebDAV (a Nextcloud...), FTP over TLS, and plain FTP -- the data stays
   encrypted by restic, but plain FTP's password travels readable and its folder can be erased by whoever sees it. */
export const RCLONE_KINDS = ['webdav', 'ftps', 'ftp'];
export function readPlace(input) {
    const i = input && typeof input === 'object' ? input : {};
    const kind = String(i.kind ?? '');
    if (kind === 's3') {
        let url;
        try { url = new URL(String(i.endpoint ?? '').includes('://') ? String(i.endpoint) : `https://${i.endpoint}`); } catch { throw new Refused('not an address: the S3 endpoint'); }
        const host = url.hostname.toLowerCase();
        if (!HOST.test(host) || url.username || url.password || (url.pathname !== '/' && url.pathname !== '') || url.search || url.hash) throw new Refused('not an address: the S3 endpoint (a name, like s3.fr-par.scw.cloud)');
        /* Plain http only on this house's own network (a MinIO on the next machine): elsewhere the keys would travel readable. */
        if (url.protocol === 'http:' && !PRIVATE.test(host)) throw new Refused('plain http is only for a place on this network: use https');
        if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Refused('the S3 endpoint is https');
        const bucket = String(i.bucket ?? '');
        if (!BUCKET.test(bucket)) throw new Refused('not a bucket name');
        const path = String(i.path ?? '').replace(/^\/+|\/+$/g, '');
        if (path && !nameOk(path)) throw new Refused('not a folder in the bucket');
        const region = String(i.region ?? '');
        if (region && !REGION.test(region)) throw new Refused('not a region');
        if (!PLAIN.test(String(i.accessKey ?? '')) || !PLAIN.test(String(i.secretKey ?? ''))) throw new Refused('the access key and its secret are needed');
        return { place: { kind, endpoint: `${url.protocol}//${url.host}`, bucket, path, ...(region ? { region } : {}) }, access: { accessKey: String(i.accessKey), secretKey: String(i.secretKey) } };
    }
    if (kind === 'sftp') {
        const host = String(i.host ?? '').toLowerCase();
        if (!HOST.test(host)) throw new Refused('not a server name');
        const port = i.port === undefined || i.port === '' ? 22 : Number(i.port);
        if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Refused('not a port');
        const user = String(i.user ?? '');
        if (!USER.test(user)) throw new Refused('not a user name');
        const raw = String(i.path ?? '');
        const absolute = raw.startsWith('/');
        const path = raw.replace(/^\/+|\/+$/g, '');
        if (!path || !nameOk(path)) throw new Refused('not a folder on that server');
        return { place: { kind, host, port, user, path: absolute ? `/${path}` : path }, access: {} };
    }
    if (kind === 'webdav') {
        let url;
        try { url = new URL(String(i.url ?? '')); } catch { throw new Refused('not an address: the WebDAV address (https://...)'); }
        const host = url.hostname.toLowerCase();
        if (!HOST.test(host) || url.username || url.password || url.search || url.hash) throw new Refused('not an address: the WebDAV address (https://...)');
        if (url.protocol === 'http:' && !PRIVATE.test(host)) throw new Refused('plain http is only for a place on this network: use https');
        if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Refused('the WebDAV address is https');
        const base = url.pathname.replace(/\/+$/, '');
        if (base && !nameOk(base.replace(/^\//, ''))) throw new Refused('not an address: the WebDAV address (https://...)');
        const user = String(i.user ?? '');
        if (!PLAIN.test(user)) throw new Refused('the user name is needed');
        if (!PLAIN.test(String(i.password ?? ''))) throw new Refused('the password is needed');
        const path = String(i.path ?? '').replace(/^\/+|\/+$/g, '');
        if (path && !nameOk(path)) throw new Refused('not a folder there');
        return { place: { kind, url: `${url.protocol}//${url.host}${base}`, user, path }, access: { password: String(i.password) } };
    }
    if (kind === 'ftps' || kind === 'ftp') {
        const host = String(i.host ?? '').toLowerCase();
        if (!HOST.test(host)) throw new Refused('not a server name');
        const port = i.port === undefined || i.port === '' ? 21 : Number(i.port);
        if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Refused('not a port');
        const user = String(i.user ?? '');
        if (!PLAIN.test(user)) throw new Refused('the user name is needed');
        if (!PLAIN.test(String(i.password ?? ''))) throw new Refused('the password is needed');
        const path = String(i.path ?? '').replace(/^\/+|\/+$/g, '');
        if (!path || !nameOk(path)) throw new Refused('not a folder on that server');
        return { place: { kind, host, port, user, path }, access: { password: String(i.password) } };
    }
    throw new Refused(`not a kind of place: ${kind || 'none'} (${KINDS.join(', ')})`);
}
/* rclone's "obscure" (fs/config/obscure): its settings take a password only so -- AES-CTR under a key everyone knows,
   NOT a protection; what protects it is that it is given in the environment of restic's child, never written. */
const OBSCURE_KEY = Buffer.from('9c935b48730a554d6bfd7c63c886a92bd390198eb8128afbf4de162b8b95f638', 'hex');
export function obscure(text) {
    const iv = randomBytes(16); const c = createCipheriv('aes-256-ctr', OBSCURE_KEY, iv);
    return Buffer.concat([iv, c.update(String(text), 'utf8'), c.final()]).toString('base64url');
}
/* Where, in words, without any secret: what Settings shows. */
export function placeLabel(p) {
    if (!p) return '';
    if (p.kind === 's3') return `${new URL(p.endpoint).host}/${p.bucket}${p.path ? `/${p.path}` : ''}`;
    if (p.kind === 'sftp') return `${p.user}@${p.host}${p.port !== 22 ? `:${p.port}` : ''}:${p.path}`;
    if (p.kind === 'webdav') return `${new URL(p.url).host}${new URL(p.url).pathname.replace(/\/$/, '')}${p.path ? `/${p.path}` : ''}`;
    if (p.kind === 'ftps' || p.kind === 'ftp') return `${p.kind}://${p.user}@${p.host}${p.port !== 21 ? `:${p.port}` : ''}/${p.path}`;
    return '';
}
/* The repository as restic names it (no secret in it), its environment and its options. */
export function repository(p) {
    if (p.kind === 's3') return `s3:${p.endpoint}/${p.bucket}${p.path ? `/${p.path}` : ''}`;
    if (p.kind === 'sftp') return `sftp:${p.user}@${p.host}:${p.path}`;
    /* rclone's remote, defined in the environment only (placeEnv): no rclone.conf on disk. */
    if (RCLONE_KINDS.includes(p.kind)) return `rclone:clvbk:${p.path}`;
    throw new Refused('no place');
}
export function placeEnv(p, access = {}) {
    const r = (k, v) => [`RCLONE_CONFIG_CLVBK_${k}`, String(v)];
    /* No rclone.conf read nor written: the remote is these words alone. */
    if (p.kind === 'webdav') return Object.fromEntries([['RCLONE_CONFIG', '/dev/null'], r('TYPE', 'webdav'), r('URL', p.url), r('VENDOR', 'other'), r('USER', p.user), r('PASS', obscure(access.password ?? ''))]);
    if (p.kind === 'ftps' || p.kind === 'ftp') return Object.fromEntries([['RCLONE_CONFIG', '/dev/null'], r('TYPE', 'ftp'), r('HOST', p.host), r('PORT', p.port), r('USER', p.user), r('PASS', obscure(access.password ?? '')), ...(p.kind === 'ftps' ? [r('EXPLICIT_TLS', 'true')] : [])]);
    if (p.kind !== 's3') return {};
    return { AWS_ACCESS_KEY_ID: access.accessKey ?? '', AWS_SECRET_ACCESS_KEY: access.secretKey ?? '', ...(p.region ? { AWS_DEFAULT_REGION: p.region } : {}) };
}
export function placeOptions(p, etc, rclone = PATHS.rclone) {
    if (RCLONE_KINDS.includes(p.kind)) return ['-o', `rclone.program=${rclone}`];
    if (p.kind !== 'sftp') return [];
    /* Its own key, made here; the server's key learnt at first contact and held to after (accept-new); never a prompt. */
    return ['-o', `sftp.args=-i ${etc}/ssh_key -p ${p.port} -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile=${etc}/known_hosts -o BatchMode=yes -o ConnectTimeout=20`];
}

/* Whatever restic or ssh said, with every secret given put out of sight: it goes into status.json and the journal. */
export function scrub(text, secrets = []) {
    let out = String(text ?? '');
    for (const s of secrets) if (typeof s === 'string' && s.length >= 4) out = out.split(s).join('***');
    return out;
}

/* WHAT IS BACKED UP: backup.sh's set (relative to the root, so that a backup restores to the same places on any
   machine), and what it leaves out. With secrets (the default): the vault's key, so that the place and the recovery
   key alone bring everything back. Without: no vault key, no private SSH key of a home, nor the files each tool
   names as its secrets (state.secrets in config/tools.json) -- they come back by name, to be given again. */
export const SYSTEM_PARTS = ['etc/clavarium', 'etc/dex', 'etc/oauth2-proxy', 'etc/caddy', 'var/lib/caddy', 'var/lib/dex', 'var/lib/clavarium-tunnel'];
/* The services' own units: a box installed to try (local mode) becomes again the server it was, on its domain and its
   relay, when a backup of that server is put back (restore, below). */
export const UNIT_FILES = ['clavarium.service', 'clavarium-tunnel.service', 'caddy.service', 'dex.service', 'oauth2-proxy.service'];
export const VAULT = 'var/lib/clavarium-vault';
/* Where each home is mirrored in its work folder (server/carry.mjs, CARRY and MIRROR). */
export const MIRRORED = '.clavarium-carry/home';
export const STAGE = 'var/lib/clavarium/backup/stage';
export function plan({ root = '/', data = '/home/clavarium', mnt = '/home/clavarium-mnt', secrets = true, toolSecrets = [], exists = (p) => existsSync(p) } = {}) {
    const rel = (p) => p.replace(/^\/+/, '');
    const abs = (p) => join(root, p);
    const wanted = [rel(data), rel(mnt), ...SYSTEM_PARTS, ...UNIT_FILES.map((u) => `etc/systemd/system/${u}`), ...(secrets ? [VAULT] : []), STAGE];
    const paths = [...new Set(wanted)].filter((p) => exists(abs(p)));
    const left = [
        ...[data, mnt].flatMap((d) => ['views', 'work-disks', 'toolbox'].map((x) => abs(`${rel(d)}/${x}`))),
        abs('etc/clavarium/backup'),
        /* The identity provider's database is copied aside while it runs (STAGE), never read half written. */
        abs('var/lib/dex/dex.db'), abs('var/lib/dex/dex.db-*'),
        '*.tmp',
        /* What an export or an import left in a work folder: only the mirror of its home is kept there. */
        ...[data, mnt].flatMap((d) => [abs(`${rel(d)}/work/*/.clavarium-carry/*.tar`), abs(`${rel(d)}/work/*/.clavarium-carry/*.tgz`), abs(`${rel(d)}/work/*/.clavarium-carry/up-*`)]),
    ];
    if (!secrets) {
        for (const d of [data, mnt]) {
            left.push(abs(`${rel(d)}/work/*/${MIRRORED}/.ssh/id_*`));
            for (const s of toolSecrets) if (nameOk(s)) left.push(abs(`${rel(d)}/work/*/${MIRRORED}/${s}`));
        }
    }
    return { paths, excludes: [...new Set(left)] };
}

/* THE PURGE'S GUARD: never more than half of this machine's backups in one go (a clock gone wrong, a rule misread,
   an attacker's backups filling the place) -- said instead. And never the last one. */
export function purgeAllowed(before, removed) {
    if (removed <= 0) return true;
    if (removed >= before) return false;
    return removed * 2 <= before;
}

/* Every timer of the backups: enabled at set up, and after a restore. */
export const TIMERS = ['clavarium-backup-local.timer', 'clavarium-backup-remote.timer', 'clavarium-backup-check.timer', 'clavarium-backup-trial.timer'];
/* The units: one service for every task (so that two never run at once: one lock), a timer per rhythm. */
export function units({ code = PATHS.code, every = 'day', lock = PATHS.lock } = {}) {
    const node = `${code}/current/node/bin/node`; const app = `${code}/current/app/deploy/backups.mjs`;
    const service = `[Unit]
Description=Clavarium - backup (%i)
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
# One at a time: the hour's and the day's wait for each other.
ExecStart=/usr/bin/flock ${lock} ${node} ${app} run %i
# A small host stays usable while it runs.
Nice=19
IOSchedulingClass=idle
CPUQuota=50%
MemoryMax=1G
# restic's own cap (GOMEMLIMIT) is set on each run, from this server's RAM (memoryPlan).
TimeoutStartSec=12h
`;
    const timer = (what, when) => `[Unit]
Description=Clavarium - backup (${what})

[Timer]
OnCalendar=${when}
Persistent=true
RandomizedDelaySec=2min
Unit=clavarium-backup@${what}.service

[Install]
WantedBy=timers.target
`;
    /* A whole restore: a unit of its own, so that stopping the server (which it does) never stops it. */
    const restore = `[Unit]
Description=Clavarium - restore a backup

[Service]
Type=oneshot
ExecStart=/usr/bin/flock ${lock} ${node} ${app} restore-run
TimeoutStartSec=12h
`;
    return {
        'clavarium-backup@.service': service,
        'clavarium-backup-local.timer': timer('local', '*-*-* *:05:00'),
        'clavarium-backup-remote.timer': timer('remote', EVERY[every] ?? EVERY.day),
        /* The checks (3.11): weekly, monthly; outside the update window (02:00-05:00) and after the day's pass. */
        'clavarium-backup-check.timer': timer('check', 'Sun *-*-* 00:30:00'),
        'clavarium-backup-trial.timer': timer('trial', '*-*-01 00:45:00'),
        'clavarium-backup-restore.service': restore,
    };
}

/* WHAT A RESTORE MAY PUT BACK: the parts a backup is made of, and nothing else -- a file written by an AI is data,
   never a way to land in /etc. -> { parts: [relative paths found], bad: [what is not a part] } */
export function partsOf({ data = '/home/clavarium', mnt = '/home/clavarium-mnt' } = {}) {
    const rel = (p) => p.replace(/^\/+/, '');
    return [rel(data), rel(mnt), ...SYSTEM_PARTS, ...UNIT_FILES.map((u) => `etc/systemd/system/${u}`), VAULT, STAGE];
}
export function checkStaged(dir, places = {}) {
    const allowed = partsOf(places);
    const parts = []; const bad = [];
    const walk = (rel) => {
        if (allowed.includes(rel)) { parts.push(rel); return; }
        let st;
        try { st = lstatSync(join(dir, rel)); } catch { return; }
        /* Only the directories that lead to a part: a file or a link on the way is not one. */
        if (!st.isDirectory() || !allowed.some((a) => a.startsWith(`${rel}/`))) { bad.push(rel); return; }
        for (const e of readdirSync(join(dir, rel))) walk(rel ? `${rel}/${e}` : e);
    };
    for (const e of readdirSync(dir)) walk(e);
    return { parts, bad };
}
/* The edge's system accounts: [account, home, the part that needs it]. */
export const EDGE_ACCOUNTS = [['caddy', '/var/lib/caddy', 'var/lib/caddy'], ['dex', '/var/lib/dex', 'etc/dex'], ['oauth2-proxy', '/nonexistent', 'etc/oauth2-proxy'], ['clavarium-tunnel', '/nonexistent', 'var/lib/clavarium-tunnel']];
/* Owners by NAME (numbers differ between machines), as install.sh makes them; a work folder keeps its machine's. */
export function ownersOf({ data = '/home/clavarium' } = {}) {
    return [[data.replace(/^\/+/, ''), 'clavarium:clavarium'], [VAULT, 'clavarium:clavarium'], ['var/lib/caddy', 'caddy:caddy'], ['var/lib/dex', 'dex:dex'], ['etc/dex', 'root:dex'],
        ['var/lib/clavarium-tunnel', 'clavarium-tunnel:clavarium-tunnel'], ['etc/clavarium', 'root:root'], ['etc/caddy', 'root:root'], ['etc/oauth2-proxy', 'root:root'],
        ...UNIT_FILES.map((u) => [`etc/systemd/system/${u}`, 'root:root'])];
}
/* THE SERVICES AFTER A RESTORE, from the units put back: a backup of a server on its domain (its unit names a public
   origin) turns a box installed to try (local mode) into that server again -- its front, its sign-in, and its tunnel
   to the SAME relay with the same key, nothing to set up again. */
export function servicesAfter(unitText, present = () => true) {
    const server = /--public-origin[ =]https:\/\//.test(String(unitText ?? ''));
    const edge = server ? ['caddy', 'dex', 'oauth2-proxy', 'clavarium-tunnel'].filter((s) => present(s)) : [];
    return { server, start: [...edge, 'clavarium'], enable: edge };
}

/* A command run, its output gathered (a line at a time to `onLine` when asked); never through a shell.
   `stopIf(stderr)`: true ends it there (a place tried that restic would retry for minutes). */
function spawnRun(cmd, args, { env = {}, cwd, input, onLine, stopIf } = {}) {
    return new Promise((resolve) => {
        let stdout = ''; let stderr = ''; let pending = ''; let stopped = false;
        let child;
        try { child = spawn(cmd, args, { cwd, env: { PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin', HOME: '/root', ...env }, stdio: ['pipe', 'pipe', 'pipe'] }); } catch (error) { resolve({ code: 127, stdout: '', stderr: error.message }); return; }
        child.stdout.on('data', (d) => {
            const s = String(d);
            if (stdout.length < 4_000_000) stdout += s;
            if (onLine) { pending += s; const lines = pending.split('\n'); pending = lines.pop(); for (const l of lines) onLine(l); }
        });
        child.stderr.on('data', (d) => {
            stderr = (stderr + d).slice(-20_000);
            if (stopIf && !stopped && stopIf(stderr)) { stopped = true; child.kill('SIGTERM'); }
        });
        child.on('error', (error) => resolve({ code: 127, stdout, stderr: error.message }));
        child.on('close', (code) => { if (onLine && pending) onLine(pending); resolve({ code: code ?? 1, stdout, stderr }); });
        child.stdin.on('error', () => {});
        child.stdin.end(input ?? '');
    });
}

const readJson = (file, fallback) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return fallback; } };
function writeJson(file, value, mode = 0o600) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(`${file}.new`, `${JSON.stringify(value, null, 2)}\n`, { mode });
    chmodSync(`${file}.new`, mode);
    renameSync(`${file}.new`, file);
}
const lastLine = (text) => String(text ?? '').trim().split('\n').filter(Boolean).pop()?.replace(/^Fatal: /, '').slice(0, 300) ?? '';
const randomKey = () => randomBytes(32).toString('base64url');

/* restic's word for what went wrong, said simply. */
export function whyOf(code, said) {
    const s = String(said ?? '');
    if (code === 12 || /wrong password|no key found/i.test(s)) return 'the key does not open this place';
    if (code === 10 || /repository does not exist|unable to open config file|Is there a repository/i.test(s)) return 'there is no backup at this place';
    if (code === 11 || /unable to create lock|repository is already locked/i.test(s)) return 'the place is busy (another backup holds it)';
    if (/no space left|ENOSPC/i.test(s)) return 'the disk is full';
    if (/AccessDenied|Access Denied|Forbidden|403|SignatureDoesNotMatch|signature we calculated does not match|InvalidAccessKeyId|Access Key Id you provided does not exist/i.test(s)) return 'the access was refused: check the key and its secret';
    if (/NoSuchBucket/i.test(s)) return 'this bucket does not exist';
    if (/Permission denied|publickey/i.test(s)) return 'the server refused this box\'s key';
    if (/Host key verification failed|REMOTE HOST IDENTIFICATION HAS CHANGED/i.test(s)) return 'the server is not the one met before (its key changed)';
    if (/no such host|dial tcp|connection refused|timeout|i\/o timeout|Could not resolve|Connection timed out|Network is unreachable/i.test(s)) return 'the place cannot be reached';
    return lastLine(s) || `exit ${code}`;
}

export class Backup {
    #p; #run; #now; #sleep; #version; #tools; #sys;
    /* `paths`: PATHS, or a test's own; `run(cmd, args, options)`: spawnRun, or a stand-in -- for restic; `system`: the
       same for the system's own commands a restore runs (systemctl, chown, cp, tar). */
    constructor({ paths = PATHS, run = spawnRun, system = spawnRun, now = () => new Date(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), version = '', toolSecrets = [] } = {}) {
        this.#sys = system; this.#p = { ...PATHS, ...paths }; this.#run = run; this.#now = now; this.#sleep = sleep; this.#version = version; this.#tools = toolSecrets;
    }
    get paths() { return this.#p; }
    settings() { return readJson(join(this.#p.etc, 'settings.json'), null); }
    #access() { return readJson(join(this.#p.etc, 'access.json'), {}); }
    status() { return readJson(join(this.#p.state, 'status.json'), {}); }
    #conf() {
        const out = { DATA: '/home/clavarium', MNT: '/home/clavarium-mnt' };
        try { for (const line of readFileSync(this.#p.conf, 'utf8').split('\n')) { const m = /^(DATA|MNT)=(\/[A-Za-z0-9/._-]+)$/.exec(line.trim()); if (m && !m[2].includes('..')) out[m[1]] = m[2]; } } catch { /* the defaults */ }
        return out;
    }
    #record(change) {
        const now = this.status();
        const next = typeof change === 'function' ? change(now) : { ...now, ...change };
        writeJson(join(this.#p.state, 'status.json'), next, 0o644);
        return next;
    }
    #tier(tier, change) { return this.#record((s) => ({ ...s, [tier]: { ...(s[tier] ?? {}), ...change } })); }

    /* restic, for one tier (or an explicit repository and password). */
    #env(tier, { password } = {}) {
        const s = this.settings();
        const base = { RESTIC_CACHE_DIR: this.#p.cache, GOMEMLIMIT: `${memoryPlan(this.#memory().totalKb).capMiB}MiB`, RESTIC_PROGRESS_FPS: '0.2' };
        if (tier === 'local') return { ...base, RESTIC_REPOSITORY: this.#p.local, RESTIC_PASSWORD_FILE: join(this.#p.etc, 'local.key') };
        const place = s?.place;
        if (!place) throw new Refused('no place is set for the backups');
        return { ...base, RESTIC_REPOSITORY: repository(place), ...placeEnv(place, this.#access()), ...(password ? { RESTIC_PASSWORD: password } : { RESTIC_PASSWORD_FILE: join(this.#p.etc, 'machine.key') }) };
    }
    #secrets(extra = []) {
        const a = this.#access();
        const keys = ['machine.key', 'local.key'].map((f) => { try { return readFileSync(join(this.#p.etc, f), 'utf8').trim(); } catch { return ''; } });
        return [a.accessKey, a.secretKey, a.password, ...keys, ...extra];
    }
    async #restic(tier, args, { password, env = {}, onLine, place, stopIf } = {}) {
        /* `place`: one not set yet ({ place, access }), tried or opened with `password`. */
        const where = place?.place ?? (tier === 'remote' ? this.settings()?.place : null);
        const base = place ? { RESTIC_CACHE_DIR: this.#p.cache, RESTIC_REPOSITORY: repository(place.place), ...placeEnv(place.place, place.access), RESTIC_PASSWORD: password } : this.#env(tier, { password });
        const r = await this.#run(this.#p.restic, [...(where ? placeOptions(where, this.#p.etc, this.#p.rclone) : []), ...args], { env: { ...base, ...env }, cwd: this.#p.root, onLine, ...(stopIf ? { stopIf } : {}) });
        const hide = this.#secrets([password, place?.access?.accessKey, place?.access?.secretKey, place?.access?.password]);
        return { ...r, stderr: scrub(r.stderr, hide), stdout: scrub(r.stdout, hide) };
    }

    /* THE PLACE TRIED, before anything is set: { state: empty | backup | unreachable, why }. A wrong key on purpose:
       restic then says whether a repository is there (12: one is) or not (10), or that it cannot be reached. */
    async test(input) {
        const place = readPlace(input);
        if (place.place.kind === 'sftp') this.#sshKey();
        /* restic retries what fails for many minutes (a wrong S3 secret too: test-c, 19-12, 90 s then nothing said):
           the first retry ends the try, its cause said. */
        const r = await this.#restic('remote', ['cat', 'config', '--no-lock'], { place, password: randomKey(), stopIf: (e) => /retrying after/i.test(e) });
        /* Stopped at a retry, restic still says "unable to open config file": the retry's own cause is the answer, never "empty". */
        const retried = r.stderr.split('\n').filter((l) => /retrying after/i.test(l));
        if (retried.length) return { state: 'unreachable', where: placeLabel(place.place), why: whyOf(1, retried.join('\n')) };
        if (r.code === 12 || /wrong password|no key found/i.test(r.stderr)) return { state: 'backup', where: placeLabel(place.place) };
        if (r.code === 10 || /does not exist|unable to open config file|Is there a repository/i.test(r.stderr)) return { state: 'empty', where: placeLabel(place.place) };
        return { state: 'unreachable', where: placeLabel(place.place), why: whyOf(r.code, r.stderr) };
    }
    /* This box's SSH key for an SFTP place: made once; its public half printed. */
    #sshKey() {
        const key = join(this.#p.etc, 'ssh_key');
        mkdirSync(this.#p.etc, { recursive: true, mode: 0o700 });
        if (!existsSync(key)) {
            const out = spawnSyncKey(key);
            if (!out) throw new Refused('the SSH key could not be made');
        }
        return readFileSync(`${key}.pub`, 'utf8').trim();
    }
    sshKey() { return this.#sshKey(); }

    #hostId() {
        const s = this.settings();
        return s?.host && /^clv-[0-9a-f]{12}$/.test(s.host) ? s.host : `clv-${randomBytes(6).toString('hex')}`;
    }
    #ensureKey(name) {
        const file = join(this.#p.etc, name);
        if (!existsSync(file)) writeFileSync(file, `${randomKey()}\n`, { mode: 0o600 });
        return file;
    }
    #tempKey(value) {
        const file = join(this.#p.etc, `.new-${randomBytes(6).toString('hex')}`);
        writeFileSync(file, `${value}\n`, { mode: 0o600 });
        return file;
    }
    async #ensureLocal() {
        mkdirSync(this.#p.etc, { recursive: true, mode: 0o700 });
        this.#ensureKey('local.key');
        if (existsSync(join(this.#p.local, 'config'))) return;
        mkdirSync(dirname(this.#p.local), { recursive: true, mode: 0o700 });
        const r = await this.#restic('local', ['init']);
        if (r.code !== 0) throw new Refused(`the local place could not be made: ${whyOf(r.code, r.stderr)}`);
    }
    /* The id of the key restic opened the repository with (shown by `key list` as current). */
    async #currentKeyId(tier, opts) {
        const r = await this.#restic(tier, ['key', 'list', '--json'], opts);
        if (r.code !== 0) return null;
        try { return JSON.parse(r.stdout).find((k) => k.current)?.id ?? null; } catch { return null; }
    }

    /* SET UP (Settings, Backups): the place checked, the two repositories made, this box's keys and the recovery key
       added, the units written. -> { recovery, where, host } -- the recovery key in this answer only, never kept.
       The same place again (its access changed): opened with this box's key, no new recovery key. A place that holds
       another backup: refused (that is "Restore from a backup", which reads it). */
    async set(input) {
        const i = input && typeof input === 'object' ? input : {};
        const place = readPlace(i.place);
        const every = Object.hasOwn(EVERY, i.every) ? i.every : 'day';
        const secrets = i.secrets !== false;
        mkdirSync(this.#p.etc, { recursive: true, mode: 0o700 });
        chmodSync(this.#p.etc, 0o700);
        const before = this.settings();
        const host = this.#hostId();
        await this.#ensureLocal();
        const machine = this.#ensureKey('machine.key');
        const machineKey = readFileSync(machine, 'utf8').trim();
        if (place.place.kind === 'sftp') this.#sshKey();
        let recovery = null; let recoveryKeyId = before?.recoveryKeyId ?? null;
        const opened = await this.#restic('remote', ['cat', 'config', '--no-lock'], { place, password: machineKey });
        if (opened.code !== 0) {
            const tried = await this.#restic('remote', ['cat', 'config', '--no-lock'], { place, password: randomKey() });
            if (tried.code === 12 || /wrong password|no key found/i.test(tried.stderr)) throw new Refused('this place already holds a backup: to read it, use Restore from a backup; to back up here, choose another folder');
            if (!(tried.code === 10 || /does not exist|unable to open config file|Is there a repository/i.test(tried.stderr))) throw new Refused(`the place cannot be used: ${whyOf(tried.code, tried.stderr)}`);
            recovery = recoveryKey();
            const made = await this.#restic('remote', ['init'], { place, password: recovery });
            if (made.code !== 0) throw new Refused(`the place could not be prepared: ${whyOf(made.code, made.stderr)}`);
            recoveryKeyId = await this.#currentKeyId('remote', { place, password: recovery });
            const file = this.#tempKey(machineKey);
            try {
                const added = await this.#restic('remote', ['key', 'add', '--new-password-file', file, '--host', host, '--user', 'clavarium'], { place, password: recovery });
                if (added.code !== 0) throw new Refused(`this box's key could not be added: ${whyOf(added.code, added.stderr)}`);
            } finally { rmSync(file, { force: true }); }
        }
        writeJson(join(this.#p.etc, 'access.json'), place.access);
        writeJson(join(this.#p.etc, 'settings.json'), { place: place.place, every, secrets, host, recoveryKeyId, at: this.#now().toISOString() });
        this.#record((s) => ({ ...s, configured: true, where: placeLabel(place.place), kind: place.place.kind, every, secrets, host, ...(recovery ? { recoveryAt: this.#now().toISOString() } : {}) }));
        this.writeUnits();
        await this.protection().catch(() => null);
        return { recovery, where: placeLabel(place.place), host, kept: !recovery };
    }
    /* How often, and whether the secrets are in: changed without touching the place. */
    change({ every, secrets } = {}) {
        const s = this.settings();
        if (!s) throw new Refused('backups are not set up');
        const next = { ...s, ...(Object.hasOwn(EVERY, every) ? { every } : {}), ...(typeof secrets === 'boolean' ? { secrets } : {}) };
        writeJson(join(this.#p.etc, 'settings.json'), next);
        this.#record({ every: next.every, secrets: next.secrets });
        this.writeUnits();
        return { every: next.every, secrets: next.secrets };
    }
    /* A NEW RECOVERY KEY (the old one lost, the box alive): added with this box's key, the old one taken away. */
    async rekey() {
        const s = this.settings();
        if (!s?.place) throw new Refused('backups are not set up');
        const recovery = recoveryKey();
        const file = this.#tempKey(recovery);
        let id;
        try {
            const added = await this.#restic('remote', ['key', 'add', '--new-password-file', file, '--host', 'recovery', '--user', 'owner']);
            if (added.code !== 0) throw new Refused(`the new key could not be added: ${whyOf(added.code, added.stderr)}`);
            id = await this.#currentKeyId('remote', { place: { place: s.place, access: this.#access() }, password: recovery });
        } finally { rmSync(file, { force: true }); }
        if (s.recoveryKeyId && s.recoveryKeyId !== id) {
            const gone = await this.#restic('remote', ['key', 'remove', s.recoveryKeyId]);
            if (gone.code !== 0) throw new Refused(`the new key works, but the old one could not be taken away: ${whyOf(gone.code, gone.stderr)}`);
        }
        writeJson(join(this.#p.etc, 'settings.json'), { ...s, recoveryKeyId: id });
        this.#record({ recoveryAt: this.#now().toISOString() });
        return { recovery };
    }
    /* A FRESH INSTALL READS A BACKUP ("Restore from a backup"): the place opened with the recovery key, this box's own
       key added -- the old box's untouched (its backups are another host's: never pruned from here). Nothing is
       restored yet, no backup taken: the list of backups is the answer. */
    async connect(input) {
        const i = input && typeof input === 'object' ? input : {};
        const place = readPlace(i.place);
        const recovery = readRecovery(i.recovery);
        if (!recovery) throw new Refused('this is not a recovery key: 26 letters and digits');
        mkdirSync(this.#p.etc, { recursive: true, mode: 0o700 });
        if (place.place.kind === 'sftp') this.#sshKey();
        const list = await this.#restic('remote', ['snapshots', '--json', '--no-lock'], { place, password: recovery });
        if (list.code !== 0) throw new Refused(whyOf(list.code, list.stderr));
        const host = this.#hostId();
        await this.#ensureLocal();
        const machineKey = readFileSync(this.#ensureKey('machine.key'), 'utf8').trim();
        const file = this.#tempKey(machineKey);
        try {
            const added = await this.#restic('remote', ['key', 'add', '--new-password-file', file, '--host', host, '--user', 'clavarium'], { place, password: recovery });
            if (added.code !== 0) throw new Refused(`this box's key could not be added: ${whyOf(added.code, added.stderr)}`);
        } finally { rmSync(file, { force: true }); }
        const recoveryKeyId = await this.#currentKeyId('remote', { place, password: recovery });
        writeJson(join(this.#p.etc, 'access.json'), place.access);
        writeJson(join(this.#p.etc, 'settings.json'), { place: place.place, every: 'day', secrets: true, host, recoveryKeyId, at: this.#now().toISOString(), connected: true });
        this.#record((s) => ({ ...s, configured: true, where: placeLabel(place.place), kind: place.place.kind, every: 'day', secrets: true, host }));
        /* Its units written (the restore's among them); its timers wait for the restore (clavarium-host). */
        this.writeUnits();
        return { where: placeLabel(place.place), host, snapshots: readSnapshots(list.stdout) };
    }
    /* The backups at a place, newest first: { id, time, host, version, mine }. */
    async snapshots(tier) {
        const r = await this.#restic(tier, ['snapshots', '--json', '--no-lock']);
        if (r.code !== 0) throw new Refused(whyOf(r.code, r.stderr));
        const host = this.settings()?.host;
        return readSnapshots(r.stdout).map((x) => ({ ...x, mine: x.host === host }));
    }

    writeUnits() {
        const s = this.settings();
        for (const [name, text] of Object.entries(units({ code: this.#p.code, every: s?.every ?? 'day', lock: this.#p.lock }))) {
            mkdirSync(this.#p.units, { recursive: true });
            writeFileSync(join(this.#p.units, name), text, { mode: 0o644 });
        }
        return Object.keys(units());
    }

    #memory() {
        let text = '';
        try { text = readFileSync(this.#p.meminfo, 'utf8'); } catch { /* unknown: NaN */ }
        const kb = (name) => Number(new RegExp(`^${name}:\\s+(\\d+) kB$`, 'm').exec(text)?.[1]);
        return { availableKb: kb('MemAvailable'), totalKb: kb('MemTotal') };
    }
    /* The local disk: not below 10 % free, nor below twice what the last pass added. */
    #diskOk() {
        try {
            mkdirSync(this.#p.local, { recursive: true, mode: 0o700 });
            const f = statfsSync(this.#p.local);
            const free = f.bavail * f.bsize; const total = f.blocks * f.bsize;
            const last = Number(this.status().local?.added ?? 0);
            if (free < total * 0.1) return 'less than 10 % of the disk is free';
            if (free < 2 * last) return 'not enough free room for the next backup';
            return '';
        } catch { return ''; }
    }
    /* Under 20 % free: the share left (a whole number), for Settings to warn before the passes stop at 10 %; else null. */
    #spaceLow() {
        try {
            const f = statfsSync(this.#p.local);
            const share = (f.bavail * f.bsize) / (f.blocks * f.bsize);
            return share < 0.2 ? Math.max(1, Math.floor(share * 100)) : null;
        } catch { return null; }
    }
    /* The identity provider's database, copied as one consistent file while it runs (SQLite's own backup). */
    async #stageDex() {
        const stage = join(this.#p.root, STAGE);
        rmSync(stage, { recursive: true, force: true });
        mkdirSync(stage, { recursive: true, mode: 0o700 });
        const db = join(this.#p.root, 'var/lib/dex/dex.db');
        if (!existsSync(db)) return;
        const r = await this.#run('python3', ['-c', 'import sqlite3,sys; s=sqlite3.connect("file:"+sys.argv[1]+"?mode=ro", uri=True); d=sqlite3.connect(sys.argv[2]); s.backup(d); d.close(); s.close()', db, join(stage, 'dex.db')], {});
        if (r.code !== 0) throw new Error(`the sign-in database could not be copied: ${lastLine(r.stderr)}`);
    }
    /* THE WITNESS: a file made for each pass, its print kept -- the monthly test restore reads it back and compares. */
    #witness() {
        const text = JSON.stringify({ at: this.#now().toISOString(), nonce: randomBytes(16).toString('hex') });
        writeFileSync(join(this.#p.root, STAGE, 'witness.json'), text, { mode: 0o600 });
        return createHash('sha256').update(text).digest('hex');
    }
    /* Each conversation's home, mirrored into its work folder (server/conversations.mjs, mirrorHome): its size. */
    homes() {
        const { MNT } = this.#conf();
        const work = join(this.#p.root, MNT.replace(/^\/+/, ''), 'work');
        let names = [];
        try { names = readdirSync(work); } catch { return []; }
        const out = [];
        for (const name of names) {
            if (!/^[a-z][a-z0-9-]{0,31}$/.test(name)) continue;
            const home = join(work, name, '.clavarium-carry', 'home');
            try { if (!lstatSync(home).isDirectory()) continue; } catch { continue; }
            out.push({ name, bytes: duBytes(home) });
        }
        return out;
    }

    /* ONE PASS of a tier: its guards, the backup (three tries), its rule applied when due. -> its record. */
    async run(tier) {
        if (tier !== 'local' && tier !== 'remote') throw new Refused(`not a tier: ${tier}`);
        const s = this.settings();
        if (!s) throw new Refused('backups are not set up');
        if (s.restoring) throw new Refused('a restore is under way');
        const started = this.#now();
        this.#tier(tier, { running: { since: started.toISOString(), percent: 0 } });
        const fail = (why) => {
            const rec = this.#tier(tier, { running: null, lastAt: this.#now().toISOString(), ok: false, why: String(why).slice(0, 300), failures: Number(this.status()[tier]?.failures ?? 0) + 1 });
            return rec[tier];
        };
        try {
            for (let i = 0; ; i++) {
                const m = this.#memory();
                const { floorMiB } = memoryPlan(m.totalKb);
                if (!(m.availableKb < floorMiB * 1024)) break;
                if (i >= MEMORY_WAITS) return fail(`not enough free memory on this server (${(floorMiB / 1024).toFixed(1)} GB needed, ${(m.availableKb / 1024 / 1024).toFixed(1)} GB free)`);
                /* What the page says while it waits: how much it needs, how much is free, which try. */
                this.#tier(tier, { running: { since: started.toISOString(), percent: 0, waiting: 'memory', needMiB: floorMiB, freeMiB: Math.round(m.availableKb / 1024), tryNo: i + 1, tries: MEMORY_WAITS } });
                await this.#sleep(MEMORY_WAIT_MS);
            }
            if (tier === 'local') { const why = this.#diskOk(); if (why) return fail(why); await this.#ensureLocal(); }
            await this.#stageDex();
            const witness = this.#witness();
            const { DATA, MNT } = this.#conf();
            const { paths, excludes } = plan({ root: this.#p.root, data: DATA, mnt: MNT, secrets: s.secrets !== false, toolSecrets: this.#tools });
            const homes = this.homes();
            /* Backups gone without this box pruning them: counted before, compared with what was left last time. */
            const before = await this.#count(tier, s.host);
            const known = this.status()[tier]?.snapshots;
            const gone = Number.isInteger(before) && Number.isInteger(known) && before < known;
            const args = ['backup', '--json', '--host', s.host, '--tag', 'clavarium', ...(this.#version ? ['--tag', `v${this.#version}`] : []), ...(s.secrets !== false ? ['--tag', 'secrets'] : []),
                ...excludes.flatMap((e) => ['--exclude', e]), ...paths];
            let last; let summary = null;
            for (let attempt = 0; attempt < 3; attempt++) {
                if (attempt > 0) await this.#sleep(TRY_SPACING_MS[attempt - 1] ?? TRY_SPACING_MS.at(-1));
                let seen = 0;
                last = await this.#restic(tier, args, { onLine: (line) => {
                    let m; try { m = JSON.parse(line); } catch { return; }
                    if (m.message_type === 'summary') summary = m;
                    else if (m.message_type === 'status' && Date.now() - seen > 4000) { seen = Date.now(); this.#tier(tier, { running: { since: started.toISOString(), percent: Math.max(0, Math.min(100, Math.round(Number(m.percent_done ?? 0) * 100))) } }); }
                } });
                /* 3: some files could not be read (one that went while it was read): the backup is made all the same. */
                if (last.code === 0 || last.code === 3) break;
                /* A key or a missing place is not cured by waiting. */
                if ([10, 12].includes(last.code)) break;
            }
            if (last.code !== 0 && last.code !== 3) return fail(whyOf(last.code, last.stderr));
            const record = { running: null, lastAt: this.#now().toISOString(), ok: true, why: last.code === 3 ? 'some files could not be read' : null, lastOkAt: this.#now().toISOString(), failures: 0,
                bytes: Number(summary?.total_bytes_processed ?? 0), files: Number(summary?.total_files_processed ?? 0), added: Number(summary?.data_added_packed ?? summary?.data_added ?? 0),
                seconds: Math.round(Number(summary?.total_duration ?? (this.#now() - started) / 1000)), snapshot: summary?.snapshot_id?.slice(0, 8) ?? null, witness: summary?.snapshot_id ? { snapshot: summary.snapshot_id, sha: witness } : null, ...(gone ? { goneAt: this.#now().toISOString(), gone: known - before } : {}), ...(tier === 'local' ? { spaceLow: this.#spaceLow() } : {}) };
            this.#tier(tier, record);
            this.#record({ homes, homesAt: this.#now().toISOString() });
            await this.#purge(tier, s.host);
            this.#tier(tier, { snapshots: await this.#count(tier, s.host) });
            return this.status()[tier];
        } catch (error) {
            return fail(error instanceof Refused ? error.message : whyOf(1, error.message));
        }
    }
    /* PROTECTION (3.4): could the copies off-site be erased by whoever takes this server? An S3 bucket that keeps old
       versions: no -- asked to the provider (rclone's own `backend versioning`, its remote in the environment only);
       SFTP, WebDAV, FTP: yes. Not known (the provider does not say): said so. Asked at set up and with each check. */
    async protection() {
        const p = this.settings()?.place;
        if (!p) return null;
        let state = 'off';
        if (p.kind === 's3') {
            const a = this.#access();
            const r = (k, v) => [`RCLONE_CONFIG_CLVS3_${k}`, String(v)];
            const env = Object.fromEntries([['RCLONE_CONFIG', '/dev/null'], r('TYPE', 's3'), r('PROVIDER', 'Other'), r('ENDPOINT', p.endpoint), r('ACCESS_KEY_ID', a.accessKey ?? ''), r('SECRET_ACCESS_KEY', a.secretKey ?? ''), ...(p.region ? [r('REGION', p.region)] : [])]);
            const out = await this.#run(this.#p.rclone, ['backend', 'versioning', `clvs3:${p.bucket}`, '--contimeout', '20s', '--timeout', '30s', '--retries', '1', '--low-level-retries', '1'], { env, cwd: this.#p.root }).catch(() => ({ code: 1, stdout: '' }));
            /* rclone prints its answer as JSON: "Enabled" with its quotes (1.76.1, test-c 19-12). */
            const word = out.code === 0 ? String(out.stdout ?? '').trim().split('\n').pop().trim().replace(/^"(.*)"$/, '$1') : '';
            state = /^enabled$/i.test(word) ? 'on' : /^(suspended|unversioned)$/i.test(word) ? 'off' : 'unknown';
        }
        this.#record((x) => ({ ...x, protection: { state, kind: p.kind, at: this.#now().toISOString() } }));
        return this.status().protection;
    }
    /* THE WEEKLY CHECK (3.11): the remote repository's structure, and a twelfth of its data read back -- a different
       twelfth each week, so that all of it is read in twelve weeks. */
    async check() {
        const s = this.settings();
        if (!s?.place) throw new Refused('backups are not set up');
        if (s.restoring) throw new Refused('a restore is under way');
        const was = this.status().verify ?? {};
        const part = (Number(was.part ?? 0) % 12) + 1;
        this.#record((x) => ({ ...x, verify: { ...(x.verify ?? {}), checking: this.#now().toISOString() } }));
        const r = await this.#restic('remote', ['check', `--read-data-subset=${part}/12`]);
        const ok = r.code === 0;
        this.#record((x) => ({ ...x, verify: { ...(x.verify ?? {}), checking: null, checkedAt: this.#now().toISOString(), checkOk: ok, checkWhy: ok ? null : whyOf(r.code, r.stderr), part } }));
        await this.protection().catch(() => null);
        return this.status().verify;
    }
    /* THE MONTHLY TEST RESTORE (3.11): from the last backup elsewhere, the witness and a few files at random restored
       into a folder apart, each read back against the repository (--verify); the witness compared with its print. */
    async trial({ pick = (list, n) => list.sort(() => Math.random() - 0.5).slice(0, n) } = {}) {
        const s = this.settings();
        if (!s?.place) throw new Refused('backups are not set up');
        if (s.restoring) throw new Refused('a restore is under way');
        const w = this.status().remote?.witness;
        const done = (ok, why, more = {}) => { this.#record((x) => ({ ...x, verify: { ...(x.verify ?? {}), trying: null, triedAt: this.#now().toISOString(), trialOk: ok, trialWhy: why, ...more } })); return this.status().verify; };
        if (!w?.snapshot) return done(false, 'no backup elsewhere to try yet');
        this.#record((x) => ({ ...x, verify: { ...(x.verify ?? {}), trying: this.#now().toISOString() } }));
        const ls = await this.#restic('remote', ['ls', '--json', '--no-lock', w.snapshot]);
        if (ls.code !== 0) return done(false, whyOf(ls.code, ls.stderr));
        const files = [];
        for (const line of ls.stdout.split('\n')) { let m; try { m = JSON.parse(line); } catch { continue; } if (m.type === 'file' && m.size > 0 && m.size < 20_000_000 && !m.path.includes(`/${STAGE}/`)) files.push(m.path); }
        const chosen = [`/${STAGE}/witness.json`, ...pick(files, 5)];
        const dir = join(dirname(this.#p.local), `trial-${randomBytes(4).toString('hex')}`);
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        try {
            const r = await this.#restic('remote', ['restore', w.snapshot, '--target', dir, '--verify', ...chosen.flatMap((f) => ['--include', f])]);
            if (r.code !== 0) return done(false, whyOf(r.code, r.stderr));
            for (const f of chosen) if (!existsSync(join(dir, f))) return done(false, `a file did not come back: ${f.split('/').pop()}`);
            const sha = createHash('sha256').update(readFileSync(join(dir, STAGE, 'witness.json'))).digest('hex');
            if (sha !== w.sha) return done(false, 'a test file came back different');
            return done(true, null, { files: chosen.length });
        } finally { rmSync(dir, { recursive: true, force: true }); }
    }
    async #count(tier, host) {
        const r = await this.#restic(tier, ['snapshots', '--json', '--no-lock', '--host', host]);
        if (r.code !== 0) return null;
        try { return JSON.parse(r.stdout).length; } catch { return null; }
    }
    /* THE RULE, when due, after a backup that worked: looked at first (dry run), refused past half. */
    async #purge(tier, host) {
        const last = Date.parse(this.status()[tier]?.prunedAt ?? '');
        if (Number.isFinite(last) && this.#now().getTime() - last < PRUNE_EVERY_MS[tier]) return;
        const keep = tier === 'remote' ? KEEP_REMOTE : KEEP_LOCAL;
        const look = await this.#restic(tier, ['forget', '--dry-run', '--json', '--host', host, '--group-by', 'host', ...keep]);
        if (look.code !== 0) { this.#tier(tier, { pruneWhy: whyOf(look.code, look.stderr) }); return; }
        let before = 0; let removed = 0;
        try { for (const g of JSON.parse(look.stdout)) { before += (g.keep?.length ?? 0) + (g.remove?.length ?? 0); removed += g.remove?.length ?? 0; } } catch { this.#tier(tier, { pruneWhy: 'the rule could not be read' }); return; }
        if (!purgeAllowed(before, removed)) { this.#tier(tier, { pruneRefused: { at: this.#now().toISOString(), before, removed } }); return; }
        const r = await this.#restic(tier, ['forget', '--prune', '--host', host, '--group-by', 'host', ...keep]);
        if (r.code !== 0) { this.#tier(tier, { pruneWhy: whyOf(r.code, r.stderr) }); return; }
        this.#tier(tier, { prunedAt: this.#now().toISOString(), pruned: removed, pruneWhy: null, pruneRefused: null });
    }

    /* A WHOLE RESTORE ASKED (the host program's "backup restore"): written down, then run by its own unit -- it stops
       the server, which must not be the one waiting for it. */
    requestRestore(tier, id) {
        if (tier !== 'local' && tier !== 'remote') throw new Refused(`not a tier: ${tier}`);
        if (!/^[0-9a-f]{8,64}$/.test(String(id ?? ''))) throw new Refused('not a backup id');
        if (!this.settings()) throw new Refused('backups are not set up');
        writeJson(join(this.#p.state, 'restore-request.json'), { tier, id, at: this.#now().toISOString() });
        this.#record({ restore: { state: 'asked', tier, snapshot: id.slice(0, 8), at: this.#now().toISOString() } });
        return { asked: true };
    }
    #step(step, more = {}) { this.#record((s) => ({ ...s, restore: { ...(s.restore ?? {}), state: 'running', step, stepAt: this.#now().toISOString(), ...more } })); }
    async #system(cmd, args) {
        const r = await this.#sys(cmd, args, {});
        if (r.code !== 0) throw new Error(`${cmd} ${args[0] ?? ''}: ${lastLine(r.stderr) || `exit ${r.code}`}`);
        return r;
    }

    /* THE RESTORE ITSELF, as restore.sh does it, from a backup: (1) read into a folder apart and checked -- only the
       parts of a backup, nothing else; (2) what is here now set aside; (3) the services stopped, the files put in place
       with their owners by name, the units with them (a box installed to try becomes the server it was); (4) the
       services started and watched: one that does not hold, and what was set aside is put back. Its own place and keys
       (/etc/clavarium/backup) are never in a backup: this box keeps its own, and goes on backing up. */
    async restoreRun() {
        const ask = readJson(join(this.#p.state, 'restore-request.json'), null);
        if (!ask) throw new Refused('no restore was asked');
        rmSync(join(this.#p.state, 'restore-request.json'), { force: true });
        const s = this.settings();
        if (!s) throw new Refused('backups are not set up');
        writeJson(join(this.#p.etc, 'settings.json'), { ...s, restoring: true });
        const started = this.#now().toISOString();
        const stamp = started.replace(/[-:]/g, '').replace(/\..*$/, 'Z');
        const stage = join(dirname(this.#p.local), `restore-${stamp}`);
        const aside = join(this.#p.root, 'var/backups', `clavarium-before-restore-${stamp}`);
        const { DATA, MNT } = this.#conf();
        const places = { data: DATA, mnt: MNT };
        const root = this.#p.root;
        let services = []; let put = false; let parts = []; let unitsBefore = []; const moved = [];
        const isLink = (x) => { try { return lstatSync(x).isSymbolicLink(); } catch { return false; } };
        const end = (state, why = null, more = {}) => {
            writeJson(join(this.#p.etc, 'settings.json'), { ...this.settings(), restoring: false });
            /* The step it ended at kept: the page shows where it stopped. */
            this.#record((x) => ({ ...x, restore: { state, why, step: x.restore?.step ?? null, tier: ask.tier, snapshot: ask.id.slice(0, 8), at: started, endedAt: this.#now().toISOString(), aside, ...more } }));
            return this.status().restore;
        };
        try {
            this.#step('Reading the backup', { tier: ask.tier, snapshot: ask.id.slice(0, 8), at: started });
            mkdirSync(stage, { recursive: true, mode: 0o700 });
            /* --sparse: a machine's disk kept (10 GB, a few hundred MB used) comes back as it was, not 10 GB of zeros
               (test-c, 19-12: ENOSPC without it). */
            const got = await this.#restic(ask.tier, ['restore', ask.id, '--target', stage, '--sparse']);
            if (got.code !== 0) return end('failed', `the backup could not be read: ${whyOf(got.code, got.stderr)}`);
            this.#step('Checking it');
            const checked = checkStaged(stage, places);
            if (checked.bad.length) return end('failed', `this backup holds what is not part of a backup: ${checked.bad.slice(0, 3).join(', ')}`);
            if (!checked.parts.includes(DATA.replace(/^\/+/, ''))) return end('failed', 'this backup holds no Clavarium data');
            parts = checked.parts;
            /* The system's parts are small: kept in one archive. The data (it may be hundreds of GB) is not copied: each
               of its folders the backup has is moved aside next to it, the same disk, at once -- and the one restored is
               exactly the backup's, nothing of a fresh install mixed in. What the backup leaves out (the machines'
               mirrors, their disks, the toolbox) stays where it is. */
            this.#step('Setting aside what is here');
            mkdirSync(aside, { recursive: true, mode: 0o700 });
            const big = [DATA, MNT].map((d) => d.replace(/^\/+/, ''));
            const present = [...new Set([...partsOf(places), ...UNIT_FILES.map((u) => `etc/systemd/system/${u}`)])].filter((p) => p !== STAGE && !big.includes(p) && existsSync(join(root, p)));
            if (present.length) {
                const r = await this.#sys('tar', ['-czpf', join(aside, 'state.tgz'), '-C', root, ...present], {});
                if (r.code > 1) return end('failed', `what is here could not be set aside: ${lastLine(r.stderr)}`);
            }
            unitsBefore = UNIT_FILES.filter((u) => existsSync(join(this.#p.units, u)));
            /* (3) The services stopped -- those of this box now; then the files in place. */
            const unitHere = join(this.#p.units, 'clavarium.service');
            const exists = (svc) => existsSync(join(this.#p.units, `${svc}.service`));
            services = ['clavarium', 'clavarium-tunnel', 'oauth2-proxy', 'dex', 'caddy'].filter(exists);
            this.#step('Stopping the services');
            if (services.length) await this.#sys('systemctl', ['stop', ...services.map((x) => `${x}.service`)], {});
            this.#step('Putting the files back');
            put = true;
            for (const part of parts.filter((x) => big.includes(x))) {
                const was = join(root, `${part}.before-restore-${stamp}`);
                for (const child of readdirSync(join(stage, part))) {
                    const to = join(root, part, child);
                    mkdirSync(join(root, part), { recursive: true });
                    if (existsSync(to) || isLink(to)) { mkdirSync(was, { recursive: true, mode: 0o700 }); renameSync(to, join(was, child)); }
                    moved.push([part, child, was]);
                    await this.#system('mv', [join(stage, part, child), to]);
                }
            }
            for (const part of parts) {
                if (part === STAGE || big.includes(part)) continue;
                const from = join(stage, part); const to = join(root, part);
                mkdirSync(dirname(to), { recursive: true });
                if (lstatSync(from).isDirectory()) { mkdirSync(to, { recursive: true }); await this.#system('cp', ['-a', '--remove-destination', `${from}/.`, `${to}/`]); }
                else await this.#system('cp', ['-a', '--remove-destination', from, to]);
            }
            /* The identity provider's database: the consistent copy taken while it ran. */
            const dex = join(stage, STAGE, 'dex.db');
            if (existsSync(dex)) { mkdirSync(join(root, 'var/lib/dex'), { recursive: true }); await this.#system('cp', ['--remove-destination', dex, join(root, 'var/lib/dex/dex.db')]); }
            /* Owners by name. The edge's accounts exist only on a server that went online (a box installed to try has
               its programs, not its accounts): made as install.sh and online.mjs make them. */
            for (const [account, home, part] of EDGE_ACCOUNTS) {
                if (!parts.includes(part) && !(part === 'var/lib/dex' && existsSync(dex))) continue;
                if ((await this.#sys('id', [account], {})).code !== 0) await this.#system('useradd', ['--system', '--home-dir', home, '--no-create-home', '--shell', '/usr/sbin/nologin', account]);
            }
            for (const [part, owner] of ownersOf(places)) if (parts.includes(part) || (part === 'var/lib/dex' && existsSync(dex))) await this.#system('chown', ['-R', '-h', owner, join(root, part)]);
            /* What the machines are given: root's chain from / down, whatever the backup said (clavarium-host). */
            const mnt = join(root, MNT.replace(/^\/+/, ''));
            for (const d of ['', 'resources', 'views', 'removed', 'work', 'work-disks']) { mkdirSync(join(mnt, d), { recursive: true }); chmodSync(join(mnt, d), 0o755); await this.#system('chown', ['root:root', join(mnt, d)]); }
            /* Its host settings must say where that is, as install.sh says it. */
            const conf = join(root, 'etc/clavarium/host.conf');
            if (existsSync(conf) && !/^MNT=/m.test(readFileSync(conf, 'utf8'))) writeFileSync(conf, `${readFileSync(conf, 'utf8').replace(/\n?$/, '\n')}MNT=${MNT}\n`);
            /* (4) The services, as the units put back say: the server on its domain, or a box to try. */
            this.#step('Starting the services');
            let unitText = '';
            try { unitText = readFileSync(unitHere, 'utf8'); } catch { /* none */ }
            const after = servicesAfter(unitText, exists);
            services = after.start;
            await this.#system('systemctl', ['daemon-reload']);
            if (after.enable.length) await this.#system('systemctl', ['enable', '--quiet', ...after.enable.map((x) => `${x}.service`)]);
            await this.#system('systemctl', ['start', ...services.map((x) => `${x}.service`)]);
            const held = await this.#hold(services);
            if (held) throw new Error(`${held} does not hold`);
            rmSync(stage, { recursive: true, force: true });
            /* This box backs up again, as itself (a fresh install's timers waited for this). */
            await this.#sys('systemctl', ['enable', '--now', '--quiet', ...TIMERS], {});
            return end('done', null, { server: after.server, services });
        } catch (error) {
            /* Back as it was: what was set aside put in place again, the units with it, the services started. */
            let back = 'not needed';
            if (put) {
                back = 'done';
                try {
                    await this.#sys('systemctl', ['stop', ...services.map((x) => `${x}.service`)], {});
                    /* The data's folders back from beside it; the units the backup brought, gone again. */
                    for (const [part, child, was] of moved.reverse()) {
                        rmSync(join(root, part, child), { recursive: true, force: true });
                        if (existsSync(join(was, child)) || isLink(join(was, child))) renameSync(join(was, child), join(root, part, child));
                    }
                    for (const u of UNIT_FILES.filter((x) => !unitsBefore.includes(x))) {
                        await this.#sys('systemctl', ['disable', '--quiet', u], {});
                        rmSync(join(this.#p.units, u), { force: true });
                    }
                    if (existsSync(join(aside, 'state.tgz'))) await this.#system('tar', ['-xzpf', join(aside, 'state.tgz'), '-C', root]);
                    await this.#sys('systemctl', ['daemon-reload'], {});
                    const before = ['clavarium', 'clavarium-tunnel', 'oauth2-proxy', 'dex', 'caddy'].filter((x) => existsSync(join(this.#p.units, `${x}.service`)));
                    const was = servicesAfter((() => { try { return readFileSync(join(this.#p.units, 'clavarium.service'), 'utf8'); } catch { return ''; } })(), (x) => before.includes(x));
                    await this.#sys('systemctl', ['reset-failed', ...was.start.map((x) => `${x}.service`)], {});
                    await this.#sys('systemctl', ['start', ...was.start.map((x) => `${x}.service`)], {});
                } catch (e) { back = `failed: ${e.message}`; }
            }
            rmSync(stage, { recursive: true, force: true });
            return end(put ? 'rolled-back' : 'failed', /ENOSPC|no space left/i.test(error.message) ? 'the disk is full' : scrub(error.message, this.#secrets()), { back });
        }
    }
    /* Every service up within 30 s, and holding 12 s more (one that starts, dies on its settings and is started again
       looks alive at any one glance: seen on a real machine). -> the first that does not, or ''. */
    async #hold(services) {
        const up = async (x) => (await this.#sys('systemctl', ['is-active', '--quiet', `${x}.service`], {})).code === 0;
        for (let i = 0; i < 15; i++) { if ((await Promise.all(services.map(up))).every(Boolean)) break; await this.#sleep(2000); }
        for (let i = 0; i < 6; i++) {
            await this.#sleep(2000);
            for (const x of services) if (!(await up(x))) return x;
        }
        return '';
    }
}

export function readSnapshots(text) {
    let all = [];
    try { all = JSON.parse(text); } catch { return []; }
    if (!Array.isArray(all)) return [];
    return all.map((x) => ({ id: String(x.id ?? '').slice(0, 64), short: String(x.short_id ?? x.id ?? '').slice(0, 8), time: x.time, host: x.hostname, version: (x.tags ?? []).find((t) => /^v\d/.test(t))?.slice(1) ?? null, secrets: (x.tags ?? []).includes('secrets'), bytes: Number(x.summary?.total_bytes_processed ?? 0) || null }))
        .filter((x) => /^[0-9a-f]{8,64}$/.test(x.id)).sort((a, b) => String(b.time).localeCompare(String(a.time)));
}

function duBytes(dir) {
    const r = spawnSyncSimple('du', ['-sb', '--', dir]);
    const n = Number(/^(\d+)/.exec(r)?.[1]);
    return Number.isFinite(n) ? n : null;
}
function spawnSyncSimple(cmd, args) { const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 120_000 }); return r.status === 0 ? r.stdout : ''; }
function spawnSyncKey(file) {
    const r = spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'clavarium-backup', '-f', file], { encoding: 'utf8' });
    return r.status === 0;
}

/* THE DOOR: the host program's verbs and the units. A secret only ever comes on standard input. */
async function readInput() {
    let text = '';
    for await (const piece of process.stdin) { text += piece; if (text.length > 64_000) throw new Refused('too long'); }
    try { return text ? JSON.parse(text) : {}; } catch { throw new Refused('not JSON'); }
}
function versionHere() {
    try { return JSON.parse(readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8')).version ?? ''; } catch { return ''; }
}
/* The files each tool names as its secrets (config/tools.json, state.secrets): left out when the secrets are not in. */
function toolSecretsHere() {
    try { return JSON.parse(readFileSync(fileURLToPath(new URL('../config/tools.json', import.meta.url)), 'utf8')).flatMap((t) => t?.state?.secrets ?? []).filter((x) => typeof x === 'string'); } catch { return []; }
}

async function main(argv) {
    const [verb, arg] = argv;
    const b = new Backup({ version: versionHere(), toolSecrets: toolSecretsHere() });
    const say = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);
    switch (verb) {
        case 'status': say({ ...b.status(), configured: Boolean(b.settings()) }); return;
        case 'test': say(await b.test(await readInput())); return;
        case 'ssh-key': say({ publicKey: b.sshKey() }); return;
        case 'set': say(await b.set(await readInput())); return;
        case 'change': say(b.change(await readInput())); return;
        case 'rekey': say(await b.rekey()); return;
        case 'connect': say(await b.connect(await readInput())); return;
        case 'snapshots': say(await b.snapshots(arg)); return;
        case 'units': say(b.writeUnits()); return;
        case 'restore': say(b.requestRestore(arg, argv[2])); return;
        case 'restore-run': { const r = await b.restoreRun(); say(r); if (r?.state !== 'done') process.exitCode = 1; return; }
        case 'run': {
            if (arg === 'check' || arg === 'trial') { const v = arg === 'check' ? await b.check() : await b.trial(); say(v); if (v[arg === 'check' ? 'checkOk' : 'trialOk'] === false) process.exitCode = 1; return; }
            const r = await b.run(arg);
            say(r);
            if (!r?.ok) process.exitCode = 1;
            return;
        }
        default: throw Object.assign(new Refused(`not a verb: ${verb ?? ''}`), { usage: true });
    }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main(process.argv.slice(2)).catch((error) => { console.error(`backups: ${error instanceof Refused ? 'REFUSED: ' : ''}${error.message}`); process.exitCode = error?.usage ? 64 : error instanceof Refused ? 78 : 1; });
}
