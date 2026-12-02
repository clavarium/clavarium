/* THE REAL AGENTS, TRIED WITH OUR LAUNCHERS (30-11): each program as its maker ships it, in a home and a terminal of
 * its own, nobody signed in, its tools made up. Does it START -- with every tool, with one missing, with one that
 * crashes, with one that never answers, with settings already broken? A format it no longer takes shows here.
 *
 *   node tools/try-agents.mjs BIN_DIR[:BIN_DIR...] [agent...]
 *
 * The programs are looked for in BIN_DIR (installed beforehand, for this only). Not part of `npm run check`: it needs
 * them, and tmux. Run before a beta that touches config/launch, and every week. It sees the start and the settings, not
 * a conversation: some ask to sign in, or to trust the folder, BEFORE they start their tools -- a tool that crashes is
 * then not really met. Each line says what was seen, no more. Exit 1 when one does not start. */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readFileSync, symlinkSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const LAUNCH = join(dirname(fileURLToPath(import.meta.url)), '..', 'config', 'launch');
const AGENTS = {
    'claude-code': { bin: 'claude', settings: '.claude.json' },
    codex: { bin: 'codex', settings: '.codex/config.toml' },
    vibe: { bin: 'vibe', settings: '.vibe/config.toml' },
    opencode: { bin: 'opencode', settings: '.config/opencode/opencode.json' },
    gemini: { bin: 'gemini', settings: '.gemini/settings.json' },
};
const CASES = ['all', 'missing', 'crashes', 'silent', 'broken'];
const SECONDS = 25;
/* A tool (MCP) made up: it says hello, and one tool. */
const TOOL = `#!/usr/bin/env node
require('readline').createInterface({ input: process.stdin }).on('line', (l) => { let m; try { m = JSON.parse(l); } catch { return; }
if (m.id === undefined) return; const r = m.method === 'initialize' ? { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'made-up', version: '1' } } : m.method === 'tools/list' ? { tools: [{ name: 'hello', description: 'hello', inputSchema: { type: 'object', properties: {} } }] } : {};
process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: r }) + '\\n'); });
`;
const [dirs, ...only] = process.argv.slice(2);
if (!dirs) { console.error('usage: node tools/try-agents.mjs BIN_DIR[:BIN_DIR...] [agent...]'); process.exit(64); }
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
let bad = 0;
for (const [id, agent] of Object.entries(AGENTS)) {
    if (only.length && !only.includes(id)) continue;
    const found = dirs.split(':').map((d) => join(d, agent.bin)).find((f) => existsSync(f));
    if (!found) { console.log(`${id}: not here, NOT TRIED`); bad += 1; continue; }
    const said = spawnSync(found, ['--version'], { encoding: 'utf8', timeout: 30_000, env: { PATH: process.env.PATH, HOME: tmpdir() } });
    console.log(`${id} ${String(said.stdout).trim().split('\n')[0]}`);
    for (const name of CASES) {
        const dir = mkdtempSync(join(tmpdir(), 'ta-')); const sock = `try-${basename(dir)}`;
        const home = join(dir, 'h'); const bin = join(dir, 'b'); const work = join(dir, 'w'); const chat = join(dir, 'c'); const run = join(dir, 'r');
        for (const d of [home, bin, work, chat, run]) mkdirSync(d, { mode: 0o700 });
        try {
            /* The chat's folder without its server: no chat, so nothing of it is started; Tether is the tool tried. */
            symlinkSync(process.execPath, join(bin, 'node')); symlinkSync(found, join(bin, agent.bin));
            const body = { all: TOOL, broken: TOOL, crashes: '#!/bin/sh\nexit 1\n', silent: '#!/bin/sh\nsleep 600\n' }[name];
            if (body) writeFileSync(join(bin, 'tether-mcp'), body, { mode: 0o755 });
            if (name === 'broken') { mkdirSync(dirname(join(home, agent.settings)), { recursive: true }); writeFileSync(join(home, agent.settings), '{ "half": [ = \n'); }
            const env = { HOME: home, PATH: `${bin}:/usr/bin:/bin`, TERM: 'xterm-256color', LANG: 'C.UTF-8', PARLEY_DIR: chat, DOCKET_DIR: join(dir, 'no'), XDG_RUNTIME_DIR: run, SCREEN_WATCH_SOCKET: sock, TMPDIR: dir };
            const tmux = (...a) => spawnSync('tmux', ['-L', sock, ...a], { encoding: 'utf8', env, timeout: 10_000 });
            tmux('-f', '/dev/null', 'new-session', '-d', '-s', 'main', '-x', '120', '-y', '40', '-c', work, `sh "${LAUNCH}/${id}.sh" ask ${agent.bin} 2>"${dir}/err"; echo "ENDED $?" > "${dir}/ended"; sleep 60`);
            for (let i = 0; i < SECONDS && !existsSync(join(dir, 'ended')); i += 1) await wait(1000);
            /* Nothing on its screen yet: some lay out their own files at a first start (Codex, 20 s and more after a start refused). */
            for (let i = 0; i < 45 && !existsSync(join(dir, 'ended')) && !String(tmux('capture-pane', '-p', '-t', 'main').stdout ?? '').trim(); i += 1) await wait(1000);
            const screen = String(tmux('capture-pane', '-p', '-t', 'main').stdout ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
            const ended = existsSync(join(dir, 'ended')) ? readFileSync(join(dir, 'ended'), 'utf8').trim() : '';
            /* Up, but only to say that its settings cannot be read (Claude Code, Vibe): not started. */
            const stuck = screen.find((l) => /configuration error|failed to initialize|invalid configuration|isn't valid JSON/i.test(l)) ?? '';
            const started = !ended && screen.length > 0 && !stuck;
            if (!started) bad += 1;
            const file = join(home, agent.settings);
            const given = existsSync(file) && readFileSync(file, 'utf8').includes('tether-mcp');
            console.log(`  ${name.padEnd(8)} ${started ? 'starts' : `DOES NOT START (${ended || stuck.slice(0, 70) || 'nothing on its screen'})`}${given ? ', tool in its settings' : ''}`);
            if (!started || process.env.TRY_SHOW) console.log(screen.slice(0, 6).map((l) => `           | ${l.slice(0, 110)}`).join('\n'));
        } finally {
            spawnSync('tmux', ['-L', sock, 'kill-server'], { timeout: 10_000 });
            /* Nothing of it stays: its tools' host, its watch -- known by this trial's own folder, never by name. */
            for (const p of spawnSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' }).stdout.split('\n')) { const m = /^\s*(\d+) (.*)$/.exec(p); if (m && m[2].includes(dir) && Number(m[1]) !== process.pid) try { process.kill(Number(m[1])); } catch { /* gone */ } }
            await wait(500); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
        }
    }
}
process.exit(bad ? 1 : 0);
