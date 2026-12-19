/* THE REAL THING, when tmux is on the machine: a real PTY, a real tmux, a real
   program. Skipped where tmux is absent, and it says so. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawnSync } from 'node:child_process';
import WebSocket from 'ws';
import { start } from '../server/main.mjs';
import { killCommand, SOCKET } from '../server/tmux.mjs';

const hasTmux = spawnSync('tmux', ['-V']).status === 0;
const NAME = `selftest-${process.pid}`;

test('a real program in a real tmux: typed text reaches it, and a second screen finds the SAME session', { skip: !hasTmux && 'tmux is not installed' }, async (t) => {
    const server = await start({ port: 0, command: ['cat'], cwd: process.cwd() });
    t.after(() => { server.close(); const [p, ...a] = killCommand(NAME); spawnSync(p, a); });
    const host = `127.0.0.1:${server.address().port}`;
    const open = () => new WebSocket(`ws://${host}/terminal?c=${NAME}&cols=80&rows=24`, { headers: { origin: `http://${host}` } });
    const seen = (ws) => { let s = ''; ws.on('message', (d, binary) => { if (binary) s += d.toString(); }); return () => s; };
    const until = async (cond, what) => { for (let i = 0; i < 300 && !cond(); i++) await new Promise((r) => setTimeout(r, 20)); assert.ok(cond(), what); };

    const first = open();
    const firstSaw = seen(first);
    await once(first, 'open');
    await new Promise((r) => setTimeout(r, 400));
    first.send(Buffer.from('marker-one\r'));
    /* `cat` echoes the line back: twice on screen, once typed and once printed. */
    await until(() => firstSaw().split('marker-one').length >= 3, 'the program never answered');

    const second = open();
    const secondSaw = seen(second);
    await once(second, 'open');
    await until(() => secondSaw().includes('marker-one'), 'the second screen did not find the running session');
    const sessions = spawnSync('tmux', ['-L', SOCKET, 'list-sessions', '-F', '#{session_name}'], { encoding: 'utf8' }).stdout;
    assert.equal(sessions.split('\n').filter((s) => s === NAME).length, 1, 'one session, not two');
    second.close();
});

test('the line the server types and its Enter reach the program in two reads, in one tmux command, and a last ";" stays', { skip: !hasTmux && 'tmux is not installed' }, async (t) => {
    const { typeCommand } = await import('../server/talk.mjs');
    const { mkdtempSync, readFileSync, rmSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { tmpdir } = await import('node:os');
    const dir = mkdtempSync(join(tmpdir(), 'clv-type-'));
    const socket = `clvtype-${process.pid}`;
    t.after(() => { spawnSync('tmux', ['-L', socket, 'kill-server']); rmSync(dir, { recursive: true, force: true }); });
    /* A program that writes each read it gets on a line of its own, raw. */
    const program = `stty raw -echo; while true; do dd bs=4096 count=1 status=none | od -An -c | tr -s ' ' >> ${dir}/reads; done`;
    assert.equal(spawnSync('tmux', ['-L', socket, 'new-session', '-d', '-s', 'main', 'sh', '-c', program]).status, 0);
    await new Promise((r) => setTimeout(r, 300));
    const argv = typeCommand('Read it;').map((a) => (a === 'clavarium' ? socket : a));
    assert.equal(spawnSync(argv[0], argv.slice(1)).status, 0);
    let reads = '';
    for (let i = 0; i < 100 && !reads.includes('\\r'); i++) { await new Promise((r) => setTimeout(r, 20)); try { reads = readFileSync(join(dir, 'reads'), 'utf8'); } catch { /* not yet */ } }
    const lines = reads.trim().split('\n').map((l) => l.trim());
    assert.deepEqual(lines, ['R e a d i t ;', '\\r'], 'the line in one read, Enter in another, the ";" kept');
});

test('a pane left in copy mode (a screen scrolled back) still gets the line the server types: the mode is left first (17-11)', { skip: !hasTmux && 'tmux is not installed' }, async (t) => {
    const { typeCommand } = await import('../server/talk.mjs');
    const { mkdtempSync, readFileSync, rmSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { tmpdir } = await import('node:os');
    const dir = mkdtempSync(join(tmpdir(), 'clv-mode-'));
    const socket = `clvmode-${process.pid}`;
    t.after(() => { spawnSync('tmux', ['-L', socket, 'kill-server']); rmSync(dir, { recursive: true, force: true }); });
    assert.equal(spawnSync('tmux', ['-L', socket, 'new-session', '-d', '-s', 'main', 'sh', '-c', `cat > ${dir}/got`]).status, 0);
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(spawnSync('tmux', ['-L', socket, 'copy-mode', '-t', '=main:']).status, 0);
    const argv = typeCommand('You have a new message.').map((a) => (a === 'clavarium' ? socket : a));
    assert.equal(spawnSync(argv[0], argv.slice(1)).status, 0);
    let got = '';
    for (let i = 0; i < 100 && !got.includes('\n'); i++) { await new Promise((r) => setTimeout(r, 20)); try { got = readFileSync(join(dir, 'got'), 'utf8'); } catch { /* not yet */ } }
    assert.equal(got, 'You have a new message.\n');
    /* And a pane in no mode is left as it is: typed again, the same. */
    assert.equal(spawnSync(argv[0], argv.slice(1)).status, 0);
    for (let i = 0; i < 100 && got.split('\n').length < 3; i++) { await new Promise((r) => setTimeout(r, 20)); got = readFileSync(join(dir, 'got'), 'utf8'); }
    assert.equal(got, 'You have a new message.\nYou have a new message.\n');
});

test('a screen that comes alone to a pane left in copy mode has the mode left; one beside another screen leaves it (19-12, #646)', { skip: !hasTmux && 'tmux is not installed' }, async (t) => {
    const pty = (await import('node-pty')).default ?? await import('node-pty');
    const { attachCommand } = await import('../server/tmux.mjs');
    const socket = `clvleave-${process.pid}`;
    const terms = [];
    t.after(() => { for (const x of terms) { try { x.kill(); } catch { /* gone */ } } spawnSync('tmux', ['-L', socket, 'kill-server']); });
    const tmux = (...a) => spawnSync('tmux', ['-L', socket, ...a], { encoding: 'utf8' });
    const inMode = () => tmux('display-message', '-p', '-t', '=demo:', '#{pane_in_mode}').stdout.trim();
    const attached = () => tmux('display-message', '-p', '-t', '=demo:', '#{session_attached}').stdout.trim();
    const until = async (cond, what) => { for (let i = 0; i < 150 && !cond(); i++) await new Promise((r) => setTimeout(r, 20)); assert.ok(cond(), what); };
    /* A screen as the bridge opens one: the attach line, in a terminal of its own. */
    const screen = () => { const argv = attachCommand('demo', ['cat']).map((a) => (a === SOCKET ? socket : a)); const x = pty.spawn(argv[0], argv.slice(1), { cols: 80, rows: 24, env: { ...process.env, TMUX: '' } }); terms.push(x); return x; };
    assert.equal(tmux('new-session', '-d', '-s', 'demo', '-x', '80', '-y', '24', 'cat').status, 0);
    /* Left in copy mode by a screen gone (a double click, then the machine put to sleep). */
    assert.equal(tmux('copy-mode', '-t', '=demo:').status, 0);
    assert.equal(inMode(), '1');
    const first = screen();
    await until(() => attached() === '1', 'the screen is there');
    await until(() => inMode() === '0', 'alone there: the mode is left');
    /* A person scrolling back on that screen; a second one comes: the mode stays theirs. */
    assert.equal(tmux('copy-mode', '-t', '=demo:').status, 0);
    screen();
    await until(() => attached() === '2', 'the second screen is there');
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(inMode(), '1', 'beside another screen: the mode is left as it is');
    assert.ok(first);
});
