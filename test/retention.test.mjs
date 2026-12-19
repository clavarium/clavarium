/* THE AI TOOL'S OWN WORKING LOG, ARCHIVED THEN DELETED (18-12): the person's choices kept by the server and handed to
   each tool's tidy (server/retention.mjs); the tool-agnostic engine of the tidies (config/launch/history-tidy.mjs) run
   for real on homes of files and on a SQLite database with real cascades; each tool's tidy and its own setting; the one
   gate (its owner's). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, utimesSync, existsSync, readdirSync, statSync } from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { KEEP_DEFAULT, ARCHIVE_DEFAULT, fits, keepOf, archiveOf, historyEnv, readReport } from '../server/retention.mjs';
import { run as tidy, readArgs, olderThan } from '../config/launch/history-tidy.mjs';
import { Conversations } from '../server/conversations.mjs';
import { Store } from '../server/store.mjs';
import { Vms } from '../server/vm.mjs';
import { readTools, loadTools } from '../server/tools.mjs';
import { startHome } from '../server/main.mjs';
import { MEMBER_ROUTES } from '../server/access.mjs';

const LAUNCH = join(dirname(fileURLToPath(import.meta.url)), '..', 'config', 'launch');
const DAY = 86_400_000;
const days = (archive, remove) => ({ CLAVARIUM_HISTORY_ARCHIVE_DAYS: String(archive), CLAVARIUM_HISTORY_DELETE_DAYS: String(remove) });
const tempHome = (t) => { const h = mkdtempSync(join(tmpdir(), 'clv-history-')); t.after(() => rmSync(h, { recursive: true, force: true })); return h; };
const put = (file, text, ageDays) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); const at = new Date(Date.now() - ageDays * DAY); utimesSync(file, at, at); };

/* ---- the server's side: the choices only ---- */
test('the defaults, on for every conversation: archived after a week, deleted after 3 months', () => {
    assert.equal(ARCHIVE_DEFAULT, '1w'); assert.equal(KEEP_DEFAULT, '3m');
    assert.equal(keepOf({}), '3m'); assert.equal(archiveOf({ historyArchive: 'bogus' }), '1w');
    assert.deepEqual(historyEnv({}), ['CLAVARIUM_HISTORY_ARCHIVE_DAYS=7', 'CLAVARIUM_HISTORY_DELETE_DAYS=91']);
    assert.deepEqual(historyEnv({ historyArchive: 'never', historyKeep: 'never' }), ['CLAVARIUM_HISTORY_ARCHIVE_DAYS=0', 'CLAVARIUM_HISTORY_DELETE_DAYS=0']);
});

test('deleting never comes before archiving', () => {
    assert.ok(fits('1m', '3m')); assert.ok(fits('3m', '3m')); assert.ok(fits('never', '3m')); assert.ok(fits('3m', 'never'));
    assert.equal(fits('3m', '1m'), false); assert.equal(fits('1y', '6m'), false);
});

test("a tidy's report: its last JSON line, numbers whole, words short; anything else is no report", () => {
    assert.deepEqual(readReport('noise\n{"bytes": 10.4, "archivedBytes": 3, "removed": 2, "note": "OpenCode: deleted only", "busy": true}\n'),
        { bytes: 10, archivedBytes: 3, sessions: 0, archived: 0, removed: 2, restored: 0, busy: true, note: 'OpenCode: deleted only' });
    assert.equal(readReport('not json'), null); assert.equal(readReport('[1]'), null); assert.equal(readReport(''), null);
    assert.equal(readReport(`{"bytes": -5, "error": "${'x'.repeat(500)}"}`).error.length, 200);
});

test('each tool declares its tidy, a script beside its launcher; Guichet and the shell have none', () => {
    const tools = loadTools();
    const tidyOf = Object.fromEntries(tools.map((t) => [t.id, t.tidy]));
    assert.deepEqual(tidyOf, { 'claude-code': 'claude-code-tidy.sh', opencode: 'opencode-tidy.sh', guichet: undefined, codex: 'codex-tidy.sh', vibe: 'vibe-tidy.sh', gemini: 'gemini-tidy.sh', shell: undefined });
    for (const t of tools.filter((x) => x.tidy)) assert.ok(existsSync(join(LAUNCH, t.tidy)), t.tidy);
    assert.throws(() => readTools(JSON.stringify([{ id: 't', label: 'T', command: ['t'], memoryMb: 512, install: [], tidy: '../x.sh' }])), /tidy/);
});

/* ---- the engine, for real ---- */
function claudeHome(t) {
    const h = tempHome(t); const p = join(h, '.claude/projects/-work');
    put(join(p, 'old.jsonl'), 'x'.repeat(1000), 400); put(join(p, 'old/subagents/a.jsonl'), 'y'.repeat(500), 400);
    put(join(p, 'mid.jsonl'), 'q'.repeat(5000), 60); put(join(p, 'mid/subagents/b.jsonl'), 'r'.repeat(5000), 60);
    put(join(p, 'used.jsonl'), 'u', 500); put(join(p, 'new.jsonl'), 'z', 0); put(join(p, 'memory/MEMORY.md'), 'm', 900);
    return { h, p };
}
const CLAUDE = ['--files', '.claude/projects/*/*.jsonl', '--with', '{dir}/{id}'];

test('for real: the old session goes with its sub-agents; the one in use, the newest and memory stay; the middle one archived', async (t) => {
    const { h, p } = claudeHome(t);
    const holder = spawn('sh', ['-c', 'exec 3<"$1"; sleep 30', 'hold', join(p, 'used.jsonl')], { stdio: 'ignore' });
    t.after(() => holder.kill());
    await new Promise((r) => setTimeout(r, 300));
    const r = await tidy(['tidy', ...CLAUDE], days(30, 365), h);
    assert.deepEqual([r.removed, r.archived], [1, 1]);
    assert.ok(!existsSync(join(p, 'old.jsonl')) && !existsSync(join(p, 'old')));
    for (const f of ['used.jsonl', 'new.jsonl', 'memory/MEMORY.md', 'mid.jsonl.gz', 'mid/subagents/b.jsonl.gz']) assert.ok(existsSync(join(p, f)), f);
    assert.ok(r.archivedBytes > 0 && r.archivedBytes < 1000, 'smaller once archived');
});

test('for real: Never keeps every file, archived or not', async (t) => {
    const { h, p } = claudeHome(t);
    const r = await tidy(['tidy', ...CLAUDE], days(0, 0), h);
    assert.deepEqual([r.removed, r.archived], [0, 0]);
    assert.deepEqual(readdirSync(p).sort(), ['memory', 'mid', 'mid.jsonl', 'new.jsonl', 'old', 'old.jsonl', 'used.jsonl']);
});

test('for real: archived without loss, its date kept; restored plain, dated today', async (t) => {
    const { h, p } = claudeHome(t);
    const before = statSync(join(p, 'mid.jsonl')).mtimeMs;
    await tidy(['tidy', ...CLAUDE], days(30, 0), h);
    assert.equal(statSync(join(p, 'mid.jsonl.gz')).mtimeMs, before);
    assert.equal(execFileSync('gzip', ['-dc', join(p, 'mid.jsonl.gz')], { encoding: 'utf8' }), 'q'.repeat(5000));
    const r = await tidy(['restore', ...CLAUDE], days(30, 0), h);
    assert.equal(r.restored, 3);
    assert.equal(readFileSync(join(p, 'mid/subagents/b.jsonl'), 'utf8'), 'r'.repeat(5000));
    assert.ok(Date.now() - statSync(join(p, 'mid.jsonl')).mtimeMs < 60_000);
    assert.equal(r.archivedBytes, 0);
});

test('the newest is never taken, whatever its age; an open one neither', () => {
    const s = (path, ageDays, open = false) => ({ path, at: Date.now() - ageDays * DAY, open });
    const all = [s('a', 900), s('b', 800, true), s('c', 700)];
    assert.deepEqual(olderThan(all, 30).map((x) => x.path), ['a']);
    assert.deepEqual(olderThan(all, 0), []);
});

test('for real, Codex: compressed by itself (.zst) -- never gzipped here, deleted when old, plain or not', async (t) => {
    const h = tempHome(t); const s = join(h, '.codex/sessions/2026');
    put(join(s, '01/02/rollout-a.jsonl.zst'), 'zst', 300); put(join(s, '09/01/rollout-b.jsonl'), 'b', 20); put(join(s, '12/18/rollout-c.jsonl'), 'c', 0);
    const r = await tidy(['tidy', '--files', '.codex/sessions/*/*/*/*.jsonl', '--files', '.codex/sessions/*/*/*/*.jsonl.zst', '--archive', 'none'], days(7, 91), h);
    assert.deepEqual([r.removed, r.archived], [1, 0]);
    assert.ok(!existsSync(join(s, '01/02/rollout-a.jsonl.zst')) && existsSync(join(s, '09/01/rollout-b.jsonl')) && existsSync(join(s, '12/18/rollout-c.jsonl')));
});

test('for real, Vibe: a session is a folder, deleted whole when old, its newest file its age', async (t) => {
    const h = tempHome(t); const s = join(h, '.vibe/logs/session');
    put(join(s, 'session_old/messages.jsonl'), 'o', 200); put(join(s, 'session_old/meta.json'), '{}', 200);
    put(join(s, 'session_mixed/messages.jsonl'), 'm', 200); put(join(s, 'session_mixed/meta.json'), '{}', 1);
    put(join(s, 'session_new/messages.jsonl'), 'n', 0); put(join(s, '.session_index.json'), '{}', 300);
    const r = await tidy(['tidy', '--dirs', '.vibe/logs/session/session_*'], days(7, 91), h);
    assert.equal(r.removed, 1);
    assert.deepEqual(readdirSync(s).sort(), ['.session_index.json', 'session_mixed', 'session_new']);
});

/* A database as OpenCode's: sessions, their messages, their messages' parts, each cascading. */
function openCodeDb(h) {
    const file = join(h, '.local/share/opencode/opencode.db'); mkdirSync(dirname(file), { recursive: true });
    const d = new DatabaseSync(file);
    d.exec(`PRAGMA journal_mode = WAL;
        CREATE TABLE session_v2 (id TEXT PRIMARY KEY, time_updated INTEGER NOT NULL);
        CREATE TABLE session_message (id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES session_v2(id) ON DELETE CASCADE, body TEXT);
        CREATE TABLE session_part (id TEXT PRIMARY KEY, message_id TEXT NOT NULL REFERENCES session_message(id) ON DELETE CASCADE, session_id TEXT NOT NULL REFERENCES session_v2(id) ON DELETE CASCADE, body TEXT);`);
    const now = Date.now();
    for (const [id, age] of [['old', 200], ['recent', 10], ['newest', 0]]) {
        d.prepare('INSERT INTO session_v2 VALUES (?, ?)').run(id, now - age * DAY);
        for (let m = 0; m < 3; m++) { d.prepare('INSERT INTO session_message VALUES (?, ?, ?)').run(`${id}-m${m}`, id, 'x'.repeat(2000)); d.prepare('INSERT INTO session_part VALUES (?, ?, ?, ?)').run(`${id}-p${m}`, `${id}-m${m}`, id, 'y'.repeat(2000)); }
    }
    d.close();
    return file;
}
const OPENCODE = ['--sqlite', '.local/share/opencode/opencode.db', '--table', 'session_v2', '--id', 'id', '--updated', 'time_updated', '--unit', 'ms', '--label', 'OpenCode'];
const rows = (file, table, where = '') => { const d = new DatabaseSync(file, { readOnly: true }); try { return d.prepare(`SELECT id FROM ${table} ${where} ORDER BY id`).all().map((r) => r.id); } finally { d.close(); } };

test('for real, OpenCode: the old session goes with its messages and parts (the cascade); the recent one is whole; a copy kept; sound after', async (t) => {
    const h = tempHome(t); const file = openCodeDb(h);
    const r = await tidy(['tidy', ...OPENCODE], days(7, 91), h);
    assert.equal(r.removed, 1); assert.equal(r.error, undefined); assert.equal(r.busy, false);
    assert.match(r.note, /OpenCode: deleted only, never archived/);
    assert.deepEqual(rows(file, 'session_v2'), ['newest', 'recent']);
    assert.deepEqual(rows(file, 'session_message', "WHERE session_id = 'old'"), []);
    assert.deepEqual(rows(file, 'session_part', "WHERE session_id = 'old'"), []);
    assert.equal(rows(file, 'session_message', "WHERE session_id = 'recent'").length, 3);
    assert.equal(rows(file, 'session_part', "WHERE session_id = 'recent'").length, 3);
    /* Its copy, made before the deletion, holds the old session still. */
    assert.deepEqual(rows(`${file}.bak`, 'session_v2'), ['newest', 'old', 'recent']);
    /* Measured, never changed: */
    assert.equal((await tidy(['measure', ...OPENCODE], days(7, 91), h)).sessions, 2);
});

test('for real, OpenCode busy: another program has its database open -- nothing deleted, said', async (t) => {
    const h = tempHome(t); const file = openCodeDb(h);
    const holder = spawn(process.execPath, ['-e', `const { DatabaseSync } = require('node:sqlite'); const d = new DatabaseSync(${JSON.stringify(file)}); d.prepare('SELECT 1').get(); setTimeout(() => {}, 30000);`], { stdio: 'ignore' });
    t.after(() => holder.kill());
    await new Promise((r) => setTimeout(r, 500));
    const r = await tidy(['tidy', ...OPENCODE], days(7, 91), h);
    assert.equal(r.busy, true); assert.equal(r.removed, 0);
    assert.equal(r.note, 'OpenCode was busy, tried again tomorrow');
    assert.deepEqual(rows(file, 'session_v2'), ['newest', 'old', 'recent']);
    assert.ok(!existsSync(`${file}.bak`));
});

test('the engine refuses a layout that leaves the home, and a deletion before the archive', async (t) => {
    assert.throws(() => readArgs(['tidy', '--files', '../etc/*']), /relative/);
    assert.throws(() => readArgs(['tidy', '--files', '/etc/*']), /relative/);
    assert.throws(() => readArgs(['tidy', '--sqlite', 'x.db', '--table', 'a;drop', '--id', 'id', '--updated', 'u']), /--sqlite/);
    assert.throws(() => readArgs(['wipe', '--files', 'a/*']), /mode/);
    await assert.rejects(tidy(['tidy', '--files', 'a/*.jsonl'], days(91, 30), tempHome(t)), /before archiving/);
});

/* ---- each tool's tidy, as its machine runs it ---- */
const runTidy = (h, script, mode, env) => JSON.parse(execFileSync('sh', [join(LAUNCH, script), mode], { env: { ...process.env, ...env, HOME: h }, encoding: 'utf8' }).trim().split('\n').pop());

test("Claude Code's tidy tells its own cleanup the same delay (Never: a hundred years, never 0); its settings kept", (t) => {
    const { h, p } = claudeHome(t);
    put(join(h, '.claude/settings.json'), '{"theme": "dark-ansi"}', 0);
    const r = runTidy(h, 'claude-code-tidy.sh', 'tidy', days(7, 91));
    assert.equal(r.removed, 2);
    assert.deepEqual(JSON.parse(readFileSync(join(h, '.claude/settings.json'), 'utf8')), { theme: 'dark-ansi', cleanupPeriodDays: 91 });
    runTidy(h, 'claude-code-tidy.sh', 'tidy', days(0, 0));
    assert.equal(JSON.parse(readFileSync(join(h, '.claude/settings.json'), 'utf8')).cleanupPeriodDays, 36500);
    /* Measuring changes nothing. */
    writeFileSync(join(h, '.claude/settings.json'), '{}');
    runTidy(h, 'claude-code-tidy.sh', 'measure', days(7, 91));
    assert.equal(readFileSync(join(h, '.claude/settings.json'), 'utf8'), '{}');
    assert.ok(existsSync(join(p, 'new.jsonl')));
});

test("Gemini CLI's tidy turns its own session retention to the same delay; Never turns it off", (t) => {
    const h = tempHome(t);
    put(join(h, '.gemini/tmp/abc/chats/session-old.json'), '{}', 200); put(join(h, '.gemini/tmp/abc/chats/session-new.json'), '{}', 0);
    const r = runTidy(h, 'gemini-tidy.sh', 'tidy', days(7, 91));
    assert.equal(r.removed, 1);
    assert.deepEqual(JSON.parse(readFileSync(join(h, '.gemini/settings.json'), 'utf8')).general.sessionRetention, { enabled: true, maxAge: '91d' });
    runTidy(h, 'gemini-tidy.sh', 'tidy', days(0, 0));
    assert.equal(JSON.parse(readFileSync(join(h, '.gemini/settings.json'), 'utf8')).general.sessionRetention.enabled, false);
});

test("OpenCode's and Vibe's tidies: their layout, nothing else", (t) => {
    const h = tempHome(t); const file = openCodeDb(h);
    assert.equal(runTidy(h, 'opencode-tidy.sh', 'tidy', days(7, 91)).removed, 1);
    assert.deepEqual(rows(file, 'session_v2'), ['newest', 'recent']);
    put(join(h, '.vibe/logs/session/session_a/messages.jsonl'), 'a', 400); put(join(h, '.vibe/logs/session/session_b/messages.jsonl'), 'b', 0);
    assert.equal(runTidy(h, 'vibe-tidy.sh', 'tidy', days(7, 91)).removed, 1);
});

/* ---- the server: the choices kept, the tidies run in its machine ---- */
const TOOLS = readTools(JSON.stringify([
    { id: 'tool', label: 'Tool', instructions: '.t/RULES.md', command: ['tool'], launch: 'tool.sh', tidy: 'tool-tidy.sh', memoryMb: 1024, install: [] },
    { id: 'plain', label: 'Plain AI', instructions: '.p/RULES.md', command: ['plain'], memoryMb: 1024, install: [] },
    { id: 'shell', label: 'Shell', command: ['bash'], memoryMb: 512, install: [] },
]));
function bench(t, { state = 'Running', report = '{"bytes": 3000, "archivedBytes": 1000, "archived": 1, "removed": 2}' } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-history-c-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const calls = []; const now = { state, report };
    const run = async (argv) => {
        if (argv[0] === 'vm' && argv[1] === 'info') return { code: 0, stdout: JSON.stringify({ info: { [argv[2]]: { state: now.state } } }), stderr: '' };
        if (argv[0] === 'vm' && argv[1] === 'states') return { code: 0, stdout: JSON.stringify({ list: [{ name: 'clv-demo', state: now.state }] }), stderr: '' };
        if (argv[0] === 'vm' && argv[1] === 'exec') { calls.push(argv.slice(argv.indexOf('--') + 1)); return { code: 0, stdout: now.report, stderr: '' }; }
        return { code: 0, stdout: '', stderr: '' };
    };
    const store = new Store(join(dir, 'conversations.json'));
    store.put({ name: 'demo', tool: 'tool', memoryMb: 1024, phase: 'ready', work: 'kept' });
    const all = new Conversations({ store, vms: new Vms(run, ['vmm'], { freshMs: 0 }), tools: TOOLS });
    return { all, calls, store, now };
}

test('its choices: kept with it, the defaults not written, a bad one refused', (t) => {
    const b = bench(t);
    assert.deepEqual([b.all.setHistory('demo', { keep: '2y' }).keep, b.store.get('demo').historyKeep], ['2y', '2y']);
    assert.equal(b.all.setHistory('demo', { keep: '3m' }).keep, '3m');
    assert.equal(b.store.get('demo').historyKeep, undefined);
    assert.equal(b.all.setHistory('demo', { archive: '3m', keep: '3m' }).archive, '3m');
    for (const bad of [{ keep: 'bogus' }, { archive: '1y' }, { keep: '1m' }, {}]) assert.throws(() => b.all.setHistory('demo', bad), (e) => e.status === 400, JSON.stringify(bad));
    assert.throws(() => b.all.setHistory('ghost', { keep: '1y' }), (e) => e.status === 404);
});

test('its pass: its tool\'s tidy run in its machine with the two choices; its report kept; once a day', async (t) => {
    const b = bench(t);
    const r = await b.all.pruneHistory('demo', Date.now());
    assert.deepEqual([r.archived, r.removed], [1, 2]);
    assert.deepEqual(b.calls[0], ['env', 'CLAVARIUM_HISTORY_ARCHIVE_DAYS=7', 'CLAVARIUM_HISTORY_DELETE_DAYS=91', 'sh', '/tools/launch/tool-tidy.sh', 'tidy']);
    assert.deepEqual([b.store.get('demo').historySeen.bytes, b.store.get('demo').historySeen.archivedBytes], [3000, 1000]);
    b.calls.length = 0;
    await b.all.pruneHistoryAll(() => {}, Date.now() + 60 * 60_000);
    assert.equal(b.calls.length, 0);
    await b.all.pruneHistoryAll(() => {}, Date.now() + 25 * 60 * 60_000);
    assert.equal(b.calls.length, 1);
});

test("a tidy's fault is said, and alerted; a tool with no tidy is said not managed yet, never silently", async (t) => {
    const b = bench(t, { report: '{"removed": 1, "error": "OpenCode: its database is not sound"}' });
    const said = [];
    await b.all.pruneHistoryAll((line, bad) => said.push([line, bad === true]));
    assert.deepEqual(said.filter((x) => x[1]).map((x) => x[0]), ['demo: OpenCode: its database is not sound']);
    assert.deepEqual(b.all.setHistory('demo', { keep: '6m' }).notes, ['OpenCode: its database is not sound']);
    b.store.patch('demo', { tool: 'plain', toolsStarted: { shell: true } });
    const w = await b.all.historyOf('demo');
    assert.deepEqual([w.possible, w.unmanaged], [false, ['Plain AI']]);
});

test('asleep, it is never woken for it; Restore runs its tidy\'s restore', async (t) => {
    const b = bench(t, { state: 'Suspended' });
    assert.deepEqual(await b.all.pruneHistory('demo'), { skipped: 'asleep' });
    await assert.rejects(b.all.restoreHistory('demo'), (e) => e.status === 409);
    assert.equal(b.calls.length, 0);
    b.now.state = 'Running'; b.now.report = '{"restored": 4, "bytes": 9000, "archivedBytes": 0}';
    const r = await b.all.restoreHistory('demo');
    assert.equal(r.restored, 4); assert.equal(r.archivedBytes, 0);
    assert.equal(b.calls.at(-1).at(-1), 'restore');
});

/* ---- the one gate: GET a reader's, POST its owner's (an administrator's too); anybody else is refused ---- */
test('the routes are in the member table: read by a reader, changed by its owner only', () => {
    const path = '/api/conversations/demo/history';
    const lines = MEMBER_ROUTES.filter((l) => l[1].test(path));
    const of = (method) => { const l = lines.find((x) => x[0] === method); return l[2](l[1].exec(path), {}, {}); };
    assert.deepEqual(of('GET'), [{ asset: 'conversation:demo', letter: 'r' }]);
    assert.deepEqual(of('POST'), [{ asset: 'conversation:demo', letter: 'own' }]);
});

const OWNER = 'owner@example.com'; const KID = 'kid@example.com'; const AUNT = 'aunt@example.com';
const ORIGIN = 'https://clav.example.com';
test('through the API: an administrator changes it, a member without rights can neither change nor read it', async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'clv-history-api-'));
    const fake = join(dir, 'fake-host.mjs');
    writeFileSync(fake, `const [area, verb, name] = process.argv.slice(2);
if (area === 'vm' && verb === 'states') { console.log(JSON.stringify({ list: [{ name: 'clv-family', state: 'Stopped' }] })); process.exit(0); }
if (area === 'vm' && verb === 'info') { console.log(JSON.stringify({ info: { [name]: { state: 'Stopped' } } })); process.exit(0); }
process.exit(0);
`);
    writeFileSync(join(dir, 'conversations.json'), JSON.stringify([{ name: 'family', tool: 'claude-code', memoryMb: 2048, phase: 'ready', work: 'kept' }]));
    writeFileSync(join(dir, 'people.json'), JSON.stringify({ admins: [OWNER], members: [KID, AUNT] }));
    const server = await startHome({ port: 0, host: [process.execPath, fake], dataDir: dir, operators: [OWNER, KID, AUNT], publicOrigin: ORIGIN });
    t.after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const as = (who, body) => fetch(`${base}/api/conversations/family/history`, { method: body === undefined ? 'GET' : 'POST', headers: { 'x-forwarded-email': who, origin: ORIGIN, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const read = await as(OWNER);
    assert.equal(read.status, 200, await read.clone().text());
    const r = await read.json();
    assert.deepEqual([r.archive, r.keep, r.possible, r.mayChange], ['1w', '3m', true, true]);
    const changed = await as(OWNER, { keep: '2y' });
    assert.equal(changed.status, 200, await changed.clone().text());
    assert.equal((await changed.json()).keep, '2y');
    assert.equal((await as(OWNER, { keep: 'forever' })).status, 400);
    for (const who of [KID, AUNT]) {
        assert.equal((await as(who, { keep: 'never' })).status, 403);
        assert.equal((await as(who, { restore: true })).status, 403);
        assert.equal((await as(who)).status, 403);
    }
    assert.equal((await (await as(OWNER)).json()).keep, '2y');
});
