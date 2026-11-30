/* The launchers of /tools/launch, run as a machine runs them: a home of
   their own, the command they start replaced by one that says what it got. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync, readdirSync, statSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadTools, readTools } from '../server/tools.mjs';

const LAUNCH = fileURLToPath(new URL('../config/launch', import.meta.url));
function home(t) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-launch-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}
const jsonSet = (dir, ...args) => spawnSync(process.execPath, [join(LAUNCH, 'json-set.mjs'), ...args], { env: { ...process.env, HOME: dir }, encoding: 'utf8' });
const settings = (dir) => JSON.parse(readFileSync(join(dir, '.claude', 'settings.json'), 'utf8'));

test('json-set: keys set and taken out, every other key kept; a file that is not JSON is never overwritten', (t) => {
    const dir = home(t);
    assert.equal(jsonSet(dir, '.claude/settings.json', '{"a": true}').status, 0);
    assert.deepEqual(settings(dir), { a: true }, 'made when missing');
    assert.equal(statSync(join(dir, '.claude', 'settings.json')).mode & 0o777, 0o600);
    writeFileSync(join(dir, '.claude', 'settings.json'), JSON.stringify({ theme: 'dark-ansi', permissions: { allow: ['Bash(parley:*)'] } }));
    jsonSet(dir, '.claude/settings.json', '{"skipDangerousModePermissionPrompt": true}');
    assert.deepEqual(settings(dir), { theme: 'dark-ansi', permissions: { allow: ['Bash(parley:*)'] }, skipDangerousModePermissionPrompt: true });
    jsonSet(dir, '.claude/settings.json', '{"skipDangerousModePermissionPrompt": null}');
    assert.deepEqual(settings(dir), { theme: 'dark-ansi', permissions: { allow: ['Bash(parley:*)'] } }, 'null takes it out');
    writeFileSync(join(dir, '.claude', 'settings.json'), 'not json {');
    assert.equal(jsonSet(dir, '.claude/settings.json', '{"a": 1}').status, 3);
    assert.equal(readFileSync(join(dir, '.claude', 'settings.json'), 'utf8'), 'not json {', 'left as it is');
    for (const bad of [['/etc/passwd', '{}'], ['../x', '{}'], ['a/../../b', '{}'], ['x.json', '[1]'], ['x.json', 'nope'], ['x.json']]) assert.equal(jsonSet(dir, ...bad).status, 64, bad.join(' '));
    assert.ok(!existsSync(join(dir, 'x.json')));
});

test('the launcher of Claude Code: its settings file says the rights chosen, then the command runs as it was given', (t) => {
    const dir = home(t);
    mkdirSync(join(dir, '.claude'));
    writeFileSync(join(dir, '.claude', 'settings.json'), JSON.stringify({ theme: 'dark-ansi' }));
    /* No chat: this test is about the rights alone (where it runs may have a chat of its own). */
    const run = (...args) => spawnSync('sh', [join(LAUNCH, 'claude-code.sh'), ...args], { env: { ...process.env, HOME: dir, PARLEY_DIR: join(dir, 'no-chat') }, encoding: 'utf8' });
    const full = run('full', 'sh', '-c', 'echo "ran: $*"', 'x', '--dangerously-skip-permissions', 'a b');
    assert.equal(full.status, 0, full.stderr);
    assert.equal(full.stdout, 'ran: --dangerously-skip-permissions a b\n', 'its arguments, untouched');
    assert.deepEqual(settings(dir), { theme: 'dark-ansi', skipDangerousModePermissionPrompt: true });
    assert.equal(run('ask', 'true').status, 0);
    assert.deepEqual(settings(dir), { theme: 'dark-ansi' }, 'asked first: taken out');
    /* The exit of the tool is the exit of the launcher. */
    assert.equal(run('full', 'sh', '-c', 'exit 7').status, 7);
    assert.equal(run('maybe', 'true').status, 64);
    assert.equal(run('full').status, 64);
    /* A settings file that cannot be changed is said, and the tool still starts (it then asks first). */
    writeFileSync(join(dir, '.claude', 'settings.json'), 'broken');
    const said = run('full', 'echo', 'started');
    assert.equal(said.stdout, 'started\n');
    assert.match(said.stderr, /were not changed: it may ask before acting/);
});

test('the launcher of Claude Code gives it its tools through the relay (MCP), once, by Claude Code itself; an old declaration replaced; none without a chat; never in the way (02-11)', (t) => {
    const dir = home(t);
    const chat = join(dir, 'work', '.parley'); mkdirSync(chat, { recursive: true });
    const bin = join(dir, 'bin'); mkdirSync(bin);
    const asked = join(dir, 'asked.txt');
    const relay = join(LAUNCH, 'mcp-sock.sh');
    /* A Claude Code that notes what it is asked, and records a server added as the real one does. */
    const fake = `#!/bin/sh\necho "$*" >> "${asked}"\nnode -e '
const fs=require("fs"),f=process.env.HOME+"/.claude.json";let d={};try{d=JSON.parse(fs.readFileSync(f,"utf8"))}catch{}d.mcpServers??={};
const a=process.argv.slice(1);if(a[0]==="mcp"&&a[1]==="remove")delete d.mcpServers[a[4]];
if(a[0]==="mcp"&&a[1]==="add"){const i=a.indexOf("--");d.mcpServers[a[4]]={command:a[i+1],args:a.slice(i+2)}}fs.writeFileSync(f,JSON.stringify(d));' "$@"\n`;
    writeFileSync(join(bin, 'claude'), fake, { mode: 0o755 });
    const nodeDir = join(dir, 'node'); mkdirSync(nodeDir); symlinkSync(process.execPath, join(nodeDir, 'node'));
    const PATH = `${bin}:${nodeDir}:/usr/bin:/bin`;
    const run = (env = {}) => spawnSync('sh', [join(LAUNCH, 'claude-code.sh'), 'full', 'true'], { env: { ...process.env, HOME: dir, PATH, PARLEY_DIR: chat, ...env }, encoding: 'utf8' });
    const lines = () => (existsSync(asked) ? readFileSync(asked, 'utf8').split('\n').filter(Boolean) : []);
    assert.equal(run().status, 0);
    assert.deepEqual(lines(), [], 'no chat (no server in its folder): nothing asked');
    writeFileSync(join(chat, 'server.mjs'), '');
    assert.equal(run().status, 0);
    assert.equal(lines().at(-1), `mcp add --scope user parley -- sh ${relay} node ${chat}/server.mjs --dir ${chat}`, 'Parley, through the relay');
    const n = lines().length;
    assert.equal(run().status, 0);
    assert.equal(lines().length, n, 'declared already: Claude Code not asked again');
    /* An older declaration, without the shared host: replaced. */
    writeFileSync(join(dir, '.claude.json'), JSON.stringify({ mcpServers: { parley: { command: 'node', args: [`${chat}/server.mjs`, '--dir', chat] } } }));
    assert.equal(run().status, 0);
    assert.deepEqual(lines().slice(-2), ['mcp remove --scope user parley', `mcp add --scope user parley -- sh ${relay} node ${chat}/server.mjs --dir ${chat}`]);
    /* Parley and Docket installed on the machine: their own commands, through the relay. */
    writeFileSync(join(bin, 'parley-mcp'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    writeFileSync(join(bin, 'docket-mcp'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    assert.equal(run().status, 0);
    assert.ok(lines().includes(`mcp add --scope user docket -- sh ${relay} docket-mcp --dir /work/.docket`), lines().join('\n'));
    assert.ok(lines().includes(`mcp add --scope user parley -- sh ${relay} parley-mcp --dir ${chat}`), 'the copy beside the chat replaced by the version installed');
    /* Claude Code refusing: said, and the tool starts all the same. */
    rmSync(join(dir, '.claude.json')); writeFileSync(join(bin, 'claude'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    const refused = run();
    assert.equal(refused.status, 0);
    assert.match(refused.stderr, /parley was not given to Claude Code as tools: the command parley still works/);
});

test('the launcher of Claude Code gives the chat its pulse: hooks of Claude Code, the others kept, written once; none without a chat; never in the way', (t) => {
    const dir = home(t);
    const chat = join(dir, 'work', '.parley'); mkdirSync(chat, { recursive: true });
    const bin = join(dir, 'bin'); mkdirSync(bin);
    writeFileSync(join(bin, 'claude'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    mkdirSync(join(dir, '.claude'));
    const theirs = { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] }], Notification: [{ hooks: [{ type: 'command', command: 'notify' }] }] };
    writeFileSync(join(dir, '.claude', 'settings.json'), JSON.stringify({ theme: 'dark-ansi', hooks: theirs }));
    const run = () => spawnSync('sh', [join(LAUNCH, 'claude-code.sh'), 'full', 'true'], { env: { ...process.env, HOME: dir, PATH: `${bin}:${process.env.PATH}`, PARLEY_DIR: chat }, encoding: 'utf8' });
    assert.equal(run().status, 0);
    assert.deepEqual(settings(dir).hooks, theirs, 'no chat (no server in its folder): nothing added');
    writeFileSync(join(chat, 'server.mjs'), '');
    assert.equal(run().status, 0);
    const pulse = (end) => [{ type: 'command', command: `parley pulse${end ? ' --end' : ''} --dir ${chat} >/dev/null 2>&1 || true` }];
    const wanted = {
        PreToolUse: [theirs.PreToolUse[0], { matcher: '*', hooks: pulse(false) }],
        Notification: [theirs.Notification[0], { hooks: pulse(true) }],
        UserPromptSubmit: [{ hooks: pulse(false) }],
        Stop: [{ hooks: [{ type: 'command', command: `parley pulse --end --stop-check --dir ${chat} 2>/dev/null || true` }] }],
    };
    assert.deepEqual(settings(dir).hooks, wanted, 'theirs kept, ours after them');
    assert.equal(settings(dir).theme, 'dark-ansi');
    const once = readFileSync(join(dir, '.claude', 'settings.json'), 'utf8');
    assert.equal(run().status, 0);
    assert.equal(readFileSync(join(dir, '.claude', 'settings.json'), 'utf8'), once, 'started again: the same, not added twice');
    /* Ours, from an older start with another folder: replaced, not doubled. */
    const old = settings(dir); old.hooks.Stop = [{ hooks: [{ type: 'command', command: 'parley pulse --end --dir /old >/dev/null 2>&1 || true' }] }];
    writeFileSync(join(dir, '.claude', 'settings.json'), JSON.stringify(old));
    assert.equal(run().status, 0);
    assert.deepEqual(settings(dir).hooks.Stop, wanted.Stop);
    /* Hooks that are not an object: left as they are, said, and the tool starts. */
    writeFileSync(join(dir, '.claude', 'settings.json'), JSON.stringify({ hooks: [] }));
    const refused = spawnSync('sh', [join(LAUNCH, 'claude-code.sh'), 'full', 'echo', 'started'], { env: { ...process.env, HOME: dir, PATH: `${bin}:${process.env.PATH}`, PARLEY_DIR: chat }, encoding: 'utf8' });
    assert.equal(refused.stdout, 'started\n');
    assert.match(refused.stderr, /will not say when Claude Code works without a word/);
    assert.deepEqual(settings(dir).hooks, []);
});

test('a launcher named in the configuration is a script of config/launch; every launcher there parses', () => {
    for (const t of loadTools()) if (t.launch) assert.ok(existsSync(join(LAUNCH, t.launch)), `${t.id}: ${t.launch} is in config/launch`);
    for (const f of readdirSync(LAUNCH)) {
        if (f.endsWith('.sh')) assert.equal(spawnSync('sh', ['-n', join(LAUNCH, f)]).status, 0, f);
        if (f.endsWith('.mjs')) assert.equal(spawnSync(process.execPath, ['--check', join(LAUNCH, f)]).status, 0, f);
    }
    const one = (launch) => readTools(JSON.stringify([{ id: 'x', label: 'X', command: ['x'], memoryMb: 768, install: [], launch }]));
    for (const bad of ['../x.sh', '/tools/x.sh', 'x', 'x.sh;id', 'X.sh', '']) assert.throws(() => one(bad), /launch/, bad);
    assert.equal(one('x.sh')[0].launch, 'x.sh');
});

test('json-set merges inside objects: the other keys and projects kept (02-11)', (t) => {
    const dir = home(t);
    writeFileSync(join(dir, '.claude.json'), JSON.stringify({ mcpServers: { a: 1 }, projects: { '/other': { x: 1 }, '/work': { allowedTools: ['y'] } } }));
    assert.equal(jsonSet(dir, '.claude.json', '{"hasCompletedOnboarding": true, "projects": {"/work": {"hasTrustDialogAccepted": true}}}').status, 0);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, '.claude.json'), 'utf8')), { mcpServers: { a: 1 }, hasCompletedOnboarding: true, projects: { '/other': { x: 1 }, '/work': { allowedTools: ['y'], hasTrustDialogAccepted: true } } });
});

test('screen-watch: the rules a launcher gives, acted on once, on the bottom of the screen only (02-11)', async () => {
    const { rulesOf, actionsOn } = await import('../config/launch/screen-watch.mjs');
    const rules = rulesOf(['link:https://claude\\.ai/\\S*oauth\\S*', 'notice:(update|installed)[^\\n]{0,80}restart=Restart when it suits you.', 'keys:trust this folder\\?=Enter', 'keys:rm -rf=rm', 'nope:x']);
    assert.deepEqual(rules.map((r) => r.kind), ['link', 'notice', 'keys'], 'a key not in the closed list, or an unknown kind: no rule');
    const seen = new Set();
    const screen = (bottom) => `${'work line\n'.repeat(40)}${bottom}`;
    assert.deepEqual(actionsOn(screen('Open https://claude.ai/oauth/authorize?code=abc to sign in'), rules, seen).map((a) => [a.kind, a.match]), [['link', 'https://claude.ai/oauth/authorize?code=abc']]);
    assert.deepEqual(actionsOn(screen('Open https://claude.ai/oauth/authorize?code=abc to sign in'), rules, seen), [], 'once per link');
    assert.deepEqual(actionsOn(screen('✓ Update installed · Restart to apply'), rules, seen).map((a) => [a.kind, a.value]), [['notice', 'Restart when it suits you.']], 'told to the agent, which decides');
    assert.deepEqual(actionsOn(screen('Do you trust this folder?'), rules, seen).map((a) => [a.kind, a.value]), [['keys', ['Enter']]]);
    assert.deepEqual(actionsOn(`Update installed, restart now\n${'later line\n'.repeat(20)}`, rules, new Set()), [], 'above the bottom: never');
});

test('toml-block keeps its own block, every other line as it was; codex.sh and vibe.sh give their tools through the relay (02-11)', (t) => {
    const dir = home(t);
    const run = (...args) => spawnSync(process.execPath, [join(LAUNCH, 'toml-block.mjs'), ...args], { env: { ...process.env, HOME: dir }, encoding: 'utf8' });
    mkdirSync(join(dir, '.codex'));
    writeFileSync(join(dir, '.codex', 'config.toml'), 'model = "gpt-5"\n\n[mine]\na = 1\n');
    assert.equal(run('.codex/config.toml', 'tools', '[x]\nb = 2').status, 0);
    assert.equal(run('.codex/config.toml', 'tools', '[x]\nb = 3').status, 0);
    assert.equal(readFileSync(join(dir, '.codex', 'config.toml'), 'utf8'), 'model = "gpt-5"\n\n[mine]\na = 1\n\n# >>> clavarium tools\n[x]\nb = 3\n# <<< clavarium tools\n');
    assert.equal(run('.codex/config.toml', 'tools').status, 0);
    assert.equal(readFileSync(join(dir, '.codex', 'config.toml'), 'utf8'), 'model = "gpt-5"\n\n[mine]\na = 1\n', 'no text: the block taken out');
    assert.equal(run('/etc/passwd', 'tools', 'x').status, 64);
    /* The launchers themselves, with a Tether on the way. */
    const bin = join(dir, 'bin'); mkdirSync(bin);
    writeFileSync(join(bin, 'tether-mcp'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    const nodeDir = join(dir, 'node'); mkdirSync(nodeDir); symlinkSync(process.execPath, join(nodeDir, 'node'));
    const PATH = `${bin}:${nodeDir}:/usr/bin:/bin`;
    for (const [launcher, file] of [['codex.sh', '.codex/config.toml'], ['vibe.sh', '.vibe/config.toml'], ['gemini.sh', '.gemini/settings.json']]) {
        const r = spawnSync('sh', [join(LAUNCH, launcher), 'full', 'true'], { env: { ...process.env, HOME: dir, PATH, PARLEY_DIR: join(dir, 'nochat') }, encoding: 'utf8' });
        assert.equal(r.status, 0, r.stderr);
        const text = readFileSync(join(dir, file), 'utf8');
        assert.ok(text.includes(`command = "sh"\nargs = ["${join(LAUNCH, 'mcp-sock.sh')}", "tether-mcp"`) || text.includes(`"command": "sh",\n      "args": [\n        "${join(LAUNCH, 'mcp-sock.sh')}",\n        "tether-mcp"`), `${launcher}: Tether through the shared host\n${text}`);
        assert.doesNotMatch(text, /parley-mcp/, `${launcher}: no chat, no Parley`);
    }
    assert.match(readFileSync(join(dir, '.codex', 'config.toml'), 'utf8'), /\[projects\."\/work"\]\ntrust_level = "trusted"/);
});

test('screen-watch: a long link broken over full lines is put back in one; type and code rules (02-11)', async () => {
    const { rulesOf, actionsOn } = await import('../config/launch/screen-watch.mjs');
    const rules = rulesOf(['type:Not logged in · Run /login=/login', 'keys:Select login method:=Enter', 'link:https://claude\\.com/\\S*oauth\\S*', 'code:Paste code here', 'type:x=']);
    assert.deepEqual(rules.map((r) => r.kind), ['type', 'keys', 'link', 'code'], 'a type rule with nothing to type: none');
    const w = 40; const url = `https://claude.com/cai/oauth/authorize?code=true&${'x'.repeat(70)}`;
    const screen = ['  Login', '  Browser did not open? Use the url below', url.slice(0, w), url.slice(w, 2 * w), url.slice(2 * w), '  Paste code here if prompted >', `${'-'.repeat(w)}`].join('\n');
    const got = actionsOn(screen, rules, new Set());
    assert.deepEqual(got.map((a) => a.kind), ['link', 'code']);
    assert.equal(got[0].match, url, 'the whole link');
    assert.deepEqual(actionsOn('… Not logged in · Run /login', rules, new Set()).map((a) => [a.kind, a.value]), [['type', '/login']]);
});

test('where a tool keeps its state (#351): paths in its home, without "..", its cache inside them; every assistant says it', () => {
    const one = (state) => readTools(JSON.stringify([{ id: 'x', label: 'X', command: ['x'], memoryMb: 768, install: [], state }]));
    assert.deepEqual(one({ keep: ['.x', '.x.json'], skip: ['.x/cache'] })[0].state, { keep: ['.x', '.x.json'], skip: ['.x/cache'] });
    assert.deepEqual(one({ keep: ['.x'] })[0].state, { keep: ['.x'], skip: [] });
    for (const bad of [{}, { keep: [] }, { keep: ['/etc'] }, { keep: ['../x'] }, { keep: ['.'] }, { keep: ['.x'], skip: ['.y/cache'] }, { keep: ['a b'] }]) assert.throws(() => one(bad), /state/, JSON.stringify(bad));
    const tools = loadTools();
    for (const id of ['claude-code', 'opencode', 'codex', 'vibe', 'gemini']) assert.ok(tools.find((t) => t.id === id)?.state?.keep.length, `${id} says where its state is`);
});

/* Signed out on the way (15-11, the owner's screen): « Login expired · Please run /login » starts its sign-in too. */
test('claude code: signed out on the way, its sign-in started as at its start', async () => {
    const { rulesOf, actionsOn } = await import('../config/launch/screen-watch.mjs');
    const line = readFileSync(new URL('../config/launch/claude-code.sh', import.meta.url), 'utf8').match(/'(type:[^']*\/login=\/login)'/)[1];
    const rules = rulesOf([line]);
    for (const said of ['Not logged in · Run /login', '⎿ Login expired · Please run /login', 'OAuth token has expired · Please run /login', 'Invalid API key · Please run /login']) {
        assert.deepEqual(actionsOn(said, rules, new Set()).map((a) => [a.kind, a.value]), [['type', '/login']], said);
    }
    assert.deepEqual(actionsOn('I ran /login yesterday', rules, new Set()), [], 'its words only');
    /* Any reason Claude Code gives, on a line of its own that ends with it (23-11: « Login reached its time limit »). */
    for (const said of ['\u25cf Login reached its time limit \u00b7 Please run /login', 'work\n  \u23bf  Some new reason \u00b7 Please run /login  \nmore']) {
        assert.deepEqual(actionsOn(said, rules, new Set()).map((a) => a.kind), ['type'], said);
    }
    for (const quoted of ['It says \u00ab Session over \u00b7 Please run /login \u00bb on that screen', 'Please run /login when you can', 'Then \u00b7 Please run /login to go on']) {
        assert.deepEqual(actionsOn(quoted, rules, new Set()), [], quoted);
    }
});

test('opencode.sh gives its tools through the relay, its own settings kept; a tool gone is taken out (29-11)', (t) => {
    const dir = home(t);
    mkdirSync(join(dir, '.config', 'opencode'), { recursive: true });
    writeFileSync(join(dir, '.config', 'opencode', 'opencode.json'), JSON.stringify({ model: 'mine/model', mcp: { theirs: { type: 'remote', url: 'https://example.com/mcp' } } }));
    const bin = join(dir, 'bin'); mkdirSync(bin);
    writeFileSync(join(bin, 'tether-mcp'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    const nodeDir = join(dir, 'node'); mkdirSync(nodeDir); symlinkSync(process.execPath, join(nodeDir, 'node'));
    const PATH = `${bin}:${nodeDir}:/usr/bin:/bin`;
    const run = () => spawnSync('sh', [join(LAUNCH, 'opencode.sh'), 'full', 'echo', 'started'], { env: { ...process.env, HOME: dir, PATH, PARLEY_DIR: join(dir, 'nochat') }, encoding: 'utf8' });
    let r = run();
    assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /started/);
    let got = JSON.parse(readFileSync(join(dir, '.config', 'opencode', 'opencode.json'), 'utf8'));
    assert.equal(got.model, 'mine/model', 'its own settings kept');
    assert.deepEqual(got.mcp.theirs, { type: 'remote', url: 'https://example.com/mcp' }, 'a server of the person kept');
    assert.deepEqual(got.mcp.tether, { type: 'local', enabled: true, command: ['sh', join(LAUNCH, 'mcp-sock.sh'), 'tether-mcp', '--dir', '/work/.tether'] });
    assert.equal(got.mcp.parley, undefined, 'no chat, no Parley');
    rmSync(join(bin, 'tether-mcp'));
    r = run(); assert.equal(r.status, 0, r.stderr);
    got = JSON.parse(readFileSync(join(dir, '.config', 'opencode', 'opencode.json'), 'utf8'));
    assert.equal(got.mcp.tether, undefined, 'a tool gone: taken out');
});

test('every AI of config/tools.json has its launcher, and each gives its tools through the relay (29-11: OpenCode had none)', () => {
    const tools = loadTools();
    /* The Guichet is not an agent: a fixed program whose model has no tool at all, on purpose (guichet.mjs). */
    const agents = tools.filter((x) => x.instructions && x.id !== 'guichet');
    assert.ok(agents.length >= 4, agents.map((x) => x.id).join(','));
    for (const x of agents) {
        assert.ok(x.launch, `${x.id}: no launcher -- its tools would not be given to it, nor taken up without a restart`);
        const text = readFileSync(join(LAUNCH, x.launch), 'utf8');
        assert.match(text, /^[^#]*\. "\$here\/mcp-tools\.sh"/m, `${x.id}: not the common list of tools`);
        /* The list is in ONE place (30-11): no launcher names a tool's command itself. */
        for (const line of text.split('\n').filter((l) => !l.trim().startsWith('#'))) assert.doesNotMatch(line, /(parley|docket|tether)-mcp/, `${x.id}: names a tool itself`);
    }
    const list = readFileSync(join(LAUNCH, 'mcp-tools.sh'), 'utf8');
    for (const tool of ['parley-mcp', 'docket-mcp', 'tether-mcp']) assert.ok(list.includes(tool), tool);
});

test('the list of tools missing: every agent starts all the same (30-11)', (t) => {
    const dir = home(t); const alone = join(dir, 'launch'); mkdirSync(alone);
    for (const f of readdirSync(LAUNCH)) if (f !== 'mcp-tools.sh') writeFileSync(join(alone, f), readFileSync(join(LAUNCH, f)), { mode: 0o755 });
    for (const f of ['claude-code.sh', 'codex.sh', 'vibe.sh', 'opencode.sh', 'gemini.sh']) {
        const r = spawnSync('sh', [join(alone, f), 'full', 'echo', 'started'], { env: { ...process.env, HOME: dir, PARLEY_DIR: join(dir, 'nochat') }, encoding: 'utf8' });
        assert.match(r.stdout, /started/, `${f}: ${r.stderr}`);
    }
});

test('json-set never writes a null, even in an object not there yet (30-11: OpenCode and Gemini refuse to start on one)', (t) => {
    const dir = home(t);
    assert.equal(jsonSet(dir, 'new.json', '{"mcp": {"a": null, "b": {"c": null, "d": 1}}}').status, 0);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'new.json'), 'utf8')), { mcp: { b: { d: 1 } } });
    /* The launchers on a home with nothing in it and no tool installed: no null either. */
    const nodeDir = join(dir, 'node'); mkdirSync(nodeDir); symlinkSync(process.execPath, join(nodeDir, 'node'));
    for (const [f, file] of [['opencode.sh', '.config/opencode/opencode.json'], ['gemini.sh', '.gemini/settings.json']]) {
        assert.equal(spawnSync('sh', [join(LAUNCH, f), 'full', 'true'], { env: { HOME: dir, PATH: `${nodeDir}:/usr/bin:/bin`, PARLEY_DIR: join(dir, 'nochat') } }).status, 0);
        assert.doesNotMatch(readFileSync(join(dir, file), 'utf8'), /null/, f);
    }
});

test('a tool missing: the agent starts, and is told once in its docket, again only when what is missing changes; a broken list too never stops it (30-11)', async (t) => {
    const dir = home(t); const bin = join(dir, 'bin'); mkdirSync(bin); const nodeDir = join(dir, 'node'); mkdirSync(nodeDir); symlinkSync(process.execPath, join(nodeDir, 'node'));
    const said = join(dir, 'said.txt'); const docket = join(dir, '.docket'); mkdirSync(docket);
    const put = (n, body = 'exit 0') => writeFileSync(join(bin, n), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    put('docket', `echo "$*" >> "${said}"`); put('claude');
    const run = async (f, at = LAUNCH) => {
        const r = spawnSync('sh', [join(at, f), 'full', 'echo', 'started'], { env: { HOME: dir, PATH: `${bin}:${nodeDir}:/usr/bin:/bin`, PARLEY_DIR: join(dir, 'nochat'), DOCKET_DIR: docket }, encoding: 'utf8' });
        assert.match(r.stdout, /started/, `${f}: ${r.stderr}`); await new Promise((ok) => setTimeout(ok, 300)); return r;
    };
    const told = () => (existsSync(said) ? readFileSync(said, 'utf8').split('\n').filter(Boolean) : []);
    for (const f of ['claude-code.sh', 'codex.sh', 'vibe.sh', 'opencode.sh', 'gemini.sh']) {
        rmSync(said, { force: true }); rmSync(join(dir, '.clavarium-tools-missing'), { force: true }); rmSync(join(bin, 'tether-mcp'), { force: true });
        assert.match((await run(f)).stderr, /starts without: tether/, f);
        await run(f);
        assert.equal(told().length, 1, `${f}: once`); assert.match(told()[0], /missing at your start: tether\./, f);
        put('tether-mcp'); await run(f); assert.equal(told().length, 1, `${f}: back, nothing to say`);
        rmSync(join(bin, 'tether-mcp')); await run(f); assert.equal(told().length, 2, `${f}: missing again, said again`);
    }
    const broken = join(dir, 'launch'); mkdirSync(broken);
    for (const f of readdirSync(LAUNCH)) writeFileSync(join(broken, f), f === 'mcp-tools.sh' ? 'each_tool() { if [' : readFileSync(join(LAUNCH, f)), { mode: 0o755 });
    for (const f of ['claude-code.sh', 'codex.sh', 'vibe.sh', 'opencode.sh', 'gemini.sh']) assert.match((await run(f, broken)).stderr, /starts without them/, f);
});
