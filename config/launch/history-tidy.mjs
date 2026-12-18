/* history-tidy MODE LAYOUT...: THE AI TOOL'S OWN WORKING LOG (not the chat), archived then deleted as the person chose
 * (18-12). Run in its machine, as its user, by a tool's own tidy script (config/launch/<tool>-tidy.sh), which alone
 * knows its tool's layout and says it here; nothing of any tool is known in this file.
 *
 *   MODE      tidy (archive, then delete, then measure) | measure | restore (every archived session plain again)
 *   LAYOUT    --files PATTERN... [--with TEMPLATE...] [--archive gzip|none]   a session is a file (a star: any one name)
 *                                     and its companions ({dir}: its folder, {id}: its name without its extension)
 *             --dirs PATTERN... a session is a folder
 *             --sqlite DB --table T --id C --updated C [--unit ms|s] [--label NAME]
 *                                     a session is a row: deleted only, the database's own cascade does the rest
 *   The person's choice, from the environment: CLAVARIUM_HISTORY_ARCHIVE_DAYS, CLAVARIUM_HISTORY_DELETE_DAYS (0: never).
 *
 * Says one JSON line: { bytes, archivedBytes, sessions, archived, removed, restored, busy?, note?, error? }.
 * Never touched: the newest session (the one its tool takes up), one a program has open, anything changed within the
 * delay. A file is never cut: a session is archived, restored or removed whole. Archived = gzip, file by file, its date
 * kept: lossless, read with zcat. A database: only when no program has it open; a copy (.bak) before, kept 7 days; one
 * transaction with its foreign keys on; its integrity checked after (not "ok": said, exit 3, no VACUUM).
 */
import { readdirSync, statSync, lstatSync, readlinkSync, rmSync, renameSync, utimesSync, existsSync, createReadStream, createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { createGzip, createGunzip } from 'node:zlib';
import { join, dirname, basename } from 'node:path';
import { homedir } from 'node:os';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const DAY = 86_400_000;
export const BAK_DAYS = 7;

/* ITS ARGUMENTS: the mode, then one layout. */
export function readArgs(argv) {
    const [mode, ...rest] = argv;
    if (!['tidy', 'measure', 'restore'].includes(mode)) throw new Error('the mode is tidy, measure or restore');
    const l = { kind: '', patterns: [], with: [], archive: '', unit: 'ms' };
    const plain = (p) => typeof p === 'string' && /^[A-Za-z0-9._/*{}-]+$/.test(p) && !p.startsWith('/') && !p.split('/').some((x) => x === '..' || x === '' || x === '.');
    for (let i = 0; i < rest.length; i++) {
        const k = rest[i]; const v = rest[i + 1];
        if (k === '--files' || k === '--dirs') { l.kind = k.slice(2); l.patterns.push(v); i++; }
        else if (k === '--with') { l.with.push(v); i++; }
        else if (k === '--archive') { l.archive = v; i++; }
        else if (k === '--sqlite') { l.kind = 'sqlite'; l.db = v; i++; }
        else if (['--table', '--id', '--updated', '--unit', '--label'].includes(k)) { l[k.slice(2)] = v; i++; }
        else throw new Error(`not understood: ${k}`);
    }
    if (l.kind === 'files' || l.kind === 'dirs') {
        if (!l.patterns.length || !l.patterns.every(plain) || !l.with.every((t) => plain(t) && !t.includes('*'))) throw new Error('patterns relative to the home, without ".."');
        l.archive ||= l.kind === 'files' ? 'gzip' : 'none';
        if (!['gzip', 'none'].includes(l.archive) || (l.kind === 'dirs' && l.archive === 'gzip')) throw new Error('--archive is gzip (files) or none');
    } else if (l.kind === 'sqlite') {
        const name = (n) => typeof n === 'string' && /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(n);
        if (!plain(l.db) || l.db.includes('*') || !name(l.table) || !name(l.id) || !name(l.updated) || !['ms', 's'].includes(l.unit)) throw new Error('--sqlite DB --table T --id C --updated C [--unit ms|s]');
        l.archive = 'none';
    } else throw new Error('a layout: --files, --dirs or --sqlite');
    return { mode, layout: l };
}
export function daysOf(env) {
    const n = (v) => { const x = Number(v ?? ''); return Number.isFinite(x) && x > 0 ? x : 0; };
    return { archive: n(env.CLAVARIUM_HISTORY_ARCHIVE_DAYS), remove: n(env.CLAVARIUM_HISTORY_DELETE_DAYS) };
}

/* A pattern's matches under the home: a star is any one name (never a hidden one), as the shell's. */
function expand(home, pattern) {
    let found = [''];
    for (const part of pattern.split('/')) {
        const next = [];
        if (!part.includes('*')) { for (const f of found) next.push(f ? `${f}/${part}` : part); }
        else {
            const re = new RegExp(`^${part.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')}$`);
            for (const f of found) { let names = []; try { names = readdirSync(join(home, f)); } catch { continue; } for (const n of names.sort()) if (!n.startsWith('.') && re.test(n)) next.push(f ? `${f}/${n}` : n); }
        }
        found = next;
    }
    return found.filter((f) => existsSync(join(home, f)));
}
/* Every file under some paths: [{ path, at, bytes }] (a link is never followed). */
function filesUnder(home, paths) {
    const out = [];
    const walk = (rel) => {
        let st; try { st = lstatSync(join(home, rel)); } catch { return; }
        if (st.isDirectory()) { for (const n of readdirSync(join(home, rel))) walk(`${rel}/${n}`); }
        else if (st.isFile()) out.push({ path: rel, at: st.mtimeMs, bytes: st.size });
    };
    for (const p of paths) walk(p);
    return out;
}
/* What its programs have open (its own processes: what it may see), as absolute paths. */
export function openFiles(except = process.pid) {
    const seen = new Set();
    let pids = []; try { pids = readdirSync('/proc').filter((p) => /^\d+$/.test(p) && Number(p) !== except); } catch { return seen; }
    for (const p of pids) { let fds = []; try { fds = readdirSync(`/proc/${p}/fd`); } catch { continue; } for (const f of fds) { try { seen.add(readlinkSync(`/proc/${p}/fd/${f}`)); } catch { /* gone */ } } }
    return seen;
}

/* THE SESSIONS of a files or dirs layout: [{ path, parts, at, bytes, archived, open }]. */
export function sessionsOf(home, layout, open = openFiles()) {
    const globs = layout.kind === 'files' && layout.archive === 'gzip' ? layout.patterns.flatMap((p) => [p, `${p}.gz`]) : layout.patterns;
    const out = [];
    for (const path of [...new Set(globs.flatMap((p) => expand(home, p)))]) {
        let st; try { st = lstatSync(join(home, path)); } catch { continue; }
        if (layout.kind === 'files' ? !st.isFile() : !st.isDirectory()) continue;
        const plain = path.endsWith('.gz') ? path.slice(0, -3) : path;
        const id = basename(plain).replace(/\.[^.]*$/, '');
        const parts = [path, ...layout.with.map((t) => t.replaceAll('{dir}', dirname(plain)).replaceAll('{id}', id)).filter((p) => p !== path && existsSync(join(home, p)))];
        const files = filesUnder(home, parts);
        const opened = files.some((f) => open.has(join(home, f.path)) || open.has(join(home, f.path.replace(/\.gz$/, ''))));
        out.push({ path, parts, at: files.length ? files.reduce((m, f) => Math.max(m, f.at), 0) : st.mtimeMs, bytes: files.reduce((n, f) => n + f.bytes, 0), archived: path.endsWith('.gz'), open: opened });
    }
    return out;
}
/* Older than `days`, never the newest nor an open one. */
export function olderThan(sessions, days, now = Date.now()) {
    if (!days) return [];
    const newest = sessions.reduce((a, s) => (!a || s.at > a.at ? s : a), null);
    return sessions.filter((s) => s.at < now - days * DAY && !s.open && s !== newest);
}

async function gzipOne(file) {
    const at = statSync(file).mtime;
    await pipeline(createReadStream(file), createGzip(), createWriteStream(`${file}.gz.tidy`, { mode: statSync(file).mode & 0o777 }));
    utimesSync(`${file}.gz.tidy`, at, at);
    renameSync(`${file}.gz.tidy`, `${file}.gz`);
    rmSync(file);
}
async function gunzipOne(file, now) {
    const to = file.slice(0, -3);
    await pipeline(createReadStream(file), createGunzip(), createWriteStream(`${to}.tidy`, { mode: statSync(file).mode & 0o777 }));
    utimesSync(`${to}.tidy`, now, now);
    renameSync(`${to}.tidy`, to);
    rmSync(file);
}
/* Nothing of it changed since it was listed (a moment ago): else left alone. */
const still = (home, s, days, now) => filesUnder(home, s.parts).every((f) => f.at < now - days * DAY);

export async function tidyFiles(home, layout, mode, days, now = Date.now(), open = openFiles()) {
    const said = { archived: 0, removed: 0, restored: 0 };
    let sessions = sessionsOf(home, layout, open);
    if (mode === 'restore') {
        for (const s of sessions.filter((x) => x.archived)) {
            for (const f of filesUnder(home, s.parts).filter((x) => x.path.endsWith('.gz'))) await gunzipOne(join(home, f.path), new Date(now)).catch(() => {});
            if (existsSync(join(home, s.path.slice(0, -3)))) said.restored++;
        }
    }
    if (mode === 'tidy') {
        for (const s of olderThan(sessions, days.remove, now)) {
            if (!still(home, s, days.remove, now)) continue;
            for (const p of s.parts) rmSync(join(home, p), { recursive: true, force: true });
            said.removed++;
        }
        if (layout.archive === 'gzip') {
            sessions = sessionsOf(home, layout, open);
            for (const s of olderThan(sessions, days.archive, now).filter((x) => !x.archived)) {
                if (!still(home, s, days.archive, now)) continue;
                try { for (const f of filesUnder(home, s.parts).filter((x) => !x.path.endsWith('.gz'))) await gzipOne(join(home, f.path)); said.archived++; } catch { /* a disk too full: left as it was, tried tomorrow */ }
            }
        }
    }
    sessions = sessionsOf(home, layout, open);
    return { ...said, busy: false, sessions: sessions.length, bytes: sessions.reduce((n, s) => n + s.bytes, 0), archivedBytes: sessions.filter((s) => s.archived).reduce((n, s) => n + s.bytes, 0) };
}

/* A DATABASE: its rows past the delay deleted, only with it idle. */
export async function tidySqlite(home, layout, mode, days, now = Date.now(), open = openFiles()) {
    const { DatabaseSync } = await import('node:sqlite');
    const db = join(home, layout.db);
    const size = () => ['', '-wal', '-shm'].reduce((n, s) => { try { return n + statSync(db + s).size; } catch { return n; } }, 0);
    const busy = () => [db, `${db}-wal`, `${db}-shm`].some((f) => open.has(f));
    const label = layout.label || basename(layout.db);
    const q = (n) => `"${n}"`;
    const bak = `${db}.bak`;
    try { if (now - statSync(bak).mtimeMs > BAK_DAYS * DAY) rmSync(bak, { force: true }); } catch { /* none */ }
    const base = { archived: 0, restored: 0, archivedBytes: 0, busy: false, note: `${label}: deleted only, never archived` };
    if (!existsSync(db)) return { ...base, removed: 0, sessions: 0, bytes: 0 };
    const count = () => { const d = new DatabaseSync(db, { readOnly: true }); try { d.exec('PRAGMA busy_timeout = 5000'); return Number(d.prepare(`SELECT count(*) AS n FROM ${q(layout.table)}`).get().n); } finally { d.close(); } };
    if (mode !== 'tidy' || !days.remove) return { ...base, removed: 0, sessions: count(), bytes: size() };
    if (busy()) return { ...base, removed: 0, sessions: count(), bytes: size(), busy: true, note: `${label} was busy, tried again tomorrow` };
    const before = (now - days.remove * DAY) / (layout.unit === 's' ? 1000 : 1);
    const d = new DatabaseSync(db);
    try {
        d.exec('PRAGMA busy_timeout = 10000');
        d.exec('PRAGMA foreign_keys = ON');
        const newest = d.prepare(`SELECT ${q(layout.id)} AS id FROM ${q(layout.table)} ORDER BY ${q(layout.updated)} DESC LIMIT 1`).get()?.id ?? null;
        const ids = d.prepare(`SELECT ${q(layout.id)} AS id FROM ${q(layout.table)} WHERE ${q(layout.updated)} < ? AND ${q(layout.id)} IS NOT ?`).all(before, newest).map((r) => r.id);
        if (ids.length === 0) return { ...base, removed: 0, sessions: Number(d.prepare(`SELECT count(*) AS n FROM ${q(layout.table)}`).get().n), bytes: size() };
        if (!existsSync(bak)) d.exec(`VACUUM INTO '${bak.replaceAll("'", "''")}'`);
        const gone = d.prepare(`DELETE FROM ${q(layout.table)} WHERE ${q(layout.id)} = ?`);
        d.exec('BEGIN IMMEDIATE');
        try { for (const id of ids) gone.run(id); d.exec('COMMIT'); } catch (error) { d.exec('ROLLBACK'); throw error; }
        const check = d.prepare('PRAGMA integrity_check').all().map((r) => Object.values(r)[0]).join('; ');
        const sessions = Number(d.prepare(`SELECT count(*) AS n FROM ${q(layout.table)}`).get().n);
        if (check !== 'ok') return { ...base, removed: ids.length, sessions, bytes: size(), error: `${label}: its database is not sound after the deletion (${check.slice(0, 200)}); its copy is ${layout.db}.bak` };
        if (![db, `${db}-wal`, `${db}-shm`].some((f) => openFiles().has(f))) d.exec('VACUUM');
        return { ...base, removed: ids.length, sessions, bytes: size() };
    } finally { d.close(); }
}

export async function run(argv, env = process.env, home = homedir()) {
    const { mode, layout } = readArgs(argv);
    const days = daysOf(env);
    if (mode === 'tidy' && days.archive && days.remove && days.remove < days.archive) throw new Error('deleting before archiving: refused');
    return layout.kind === 'sqlite' ? tidySqlite(home, layout, mode, days) : tidyFiles(home, layout, mode, days);
}

/* Run as a program (its folder may be reached through a link: its real path compared). */
const itself = () => { try { return realpathSync(process.argv[1] ?? '') === fileURLToPath(import.meta.url); } catch { return false; } };
if (itself()) {
    try {
        const r = await run(process.argv.slice(2));
        process.stdout.write(`${JSON.stringify(r)}\n`);
        process.exitCode = r.error ? 3 : 0;
    } catch (error) { process.stdout.write(`${JSON.stringify({ error: error.message })}\n`); process.exitCode = 2; }
}
