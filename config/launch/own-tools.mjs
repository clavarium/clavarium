/* own-tools TOOL on|off: CLAVARIUM'S TOOLS ONLY (06-12, the owner's ask, the default of every conversation).
 *
 * An AI tool brings tools of its own that do what Clavarium's do, and used them instead: its question box
 * (instead of parley ask), its scheduler and timers (instead of docket), its pages in its maker's cloud and
 * its cloud connectors (instead of a file in /work shown with parley show). `on`: they are turned off in its
 * settings, by the means each tool gives; `off` (the owner gave them back): what this wrote is taken out.
 * The rule itself is said in its instruction file and in /etc/clavarium/conversation.md (server/guide.mjs);
 * here, only what can be switched. Every AI of config/tools.json, in the same way, at each of its starts.
 *
 * What each tool allows (read in its published package, 06-12):
 *   claude-code  permissions.deny (held even when it acts without asking), its cloud connectors, cron and
 *                artifacts off by its environment; and its rules read again after its memory is summarized
 *                (hook SessionStart "compact": what it prints is given to it).
 *   opencode     permission.question "deny", share "disabled". Its instruction file is sent with every
 *                request: nothing lost when it summarizes.
 *   codex        its question to the user off ([features]). No tool of time, no cloud page in the CLI.
 *   vibe         disabled_tools, enable_connectors = false (keys of the top of its config.toml). Its
 *                instruction file is in its system prompt.
 *   gemini       a policy file that denies ask_user. Its instruction file is in its system prompt.
 *
 * The tool is root in its machine and could undo it: it is a frame for its behaviour, written again at each
 * start, not a barrier. Never in the way: what cannot be written is said, and the tool starts all the same.
 */
import { readFileSync, writeFileSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';

const RULES = ['/tools/CLAVARIUM.md', '/etc/clavarium/conversation.md'];
/* Claude Code: its own tools that do what Clavarium's do. */
const CLAUDE_DENY = ['AskUserQuestion', 'CronCreate', 'CronDelete', 'CronList', 'ScheduleWakeup', 'RemoteTrigger', 'PushNotification',
    'Artifact', 'ArtifactComments', 'ArtifactData', 'ArtifactCheck', 'ClaudeDesign', 'Projects', 'SendUserMessage', 'SendUserFile'];
const CLAUDE_ENV = { ENABLE_CLAUDEAI_MCP_SERVERS: 'false', CLAUDE_CODE_DISABLE_CRON: '1', CLAUDE_CODE_DISABLE_ARTIFACT: '1' };
const RECALL = `cat ${RULES.join(' ')} 2>/dev/null || true`;
const isRecall = (h) => typeof h?.command === 'string' && h.command === RECALL;
const VIBE_KEYS = 'disabled_tools = ["ask_user_question"]\nenable_connectors = false';
const GEMINI_POLICY = '[[rule]]\ntoolName = "ask_user"\ndecision = "deny"\npriority = 999\n';
const CODEX_FEATURES = '[features]\ndefault_mode_request_user_input = false';

const home = homedir();
const at = (file) => join(home, file);
function write(file, text) {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(`${file}.new`, text, { mode: 0o600 });
    renameSync(`${file}.new`, file);
}
function readText(file) { try { return readFileSync(file, 'utf8'); } catch (error) { if (error.code === 'ENOENT') return null; throw error; } }
function readObject(file) {
    const text = readText(file);
    if (text === null) return { data: {}, was: null };
    const data = JSON.parse(text);   // not JSON: thrown, the file left as it is
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('not a JSON object');
    return { data, was: text };
}
const asJson = (data) => `${JSON.stringify(data, null, 2)}\n`;
const plainObject = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

function claude(on) {
    const file = at('.claude/settings.json');
    const { data, was } = readObject(file);
    const permissions = { ...plainObject(data.permissions) };
    const deny = (Array.isArray(permissions.deny) ? permissions.deny : []).filter((d) => !CLAUDE_DENY.includes(d));
    permissions.deny = on ? [...deny, ...CLAUDE_DENY] : deny;
    if (!permissions.deny.length) delete permissions.deny;
    if (Object.keys(permissions).length) data.permissions = permissions; else delete data.permissions;
    const env = { ...plainObject(data.env) };
    for (const [k, v] of Object.entries(CLAUDE_ENV)) { if (on) env[k] = v; else if (env[k] === v) delete env[k]; }
    if (Object.keys(env).length) data.env = env; else delete data.env;
    if (on) data.disableClaudeAiConnectors = true; else if (data.disableClaudeAiConnectors === true) delete data.disableClaudeAiConnectors;
    /* Hooks that are not an object (the person's, or broken): left as they are. */
    if (data.hooks !== undefined && (!data.hooks || typeof data.hooks !== 'object' || Array.isArray(data.hooks))) { if (asJson(data) !== was) write(file, asJson(data)); return; }
    const hooks = { ...plainObject(data.hooks) };
    const groups = (Array.isArray(hooks.SessionStart) ? hooks.SessionStart : [])
        .map((g) => (g && Array.isArray(g.hooks) ? { ...g, hooks: g.hooks.filter((h) => !isRecall(h)) } : g))
        .filter((g) => !(g && Array.isArray(g.hooks) && g.hooks.length === 0));
    if (on) groups.push({ matcher: 'compact', hooks: [{ type: 'command', command: RECALL }] });
    if (groups.length) hooks.SessionStart = groups; else delete hooks.SessionStart;
    if (Object.keys(hooks).length) data.hooks = hooks; else delete data.hooks;
    if (asJson(data) !== was) write(file, asJson(data));
}

function opencode(on) {
    const file = at('.config/opencode/opencode.json');
    const { data, was } = readObject(file);
    const permission = typeof data.permission === 'string' ? null : { ...plainObject(data.permission) };
    if (permission) {
        if (on) permission.question = 'deny'; else if (permission.question === 'deny') delete permission.question;
        if (Object.keys(permission).length) data.permission = permission; else delete data.permission;
    }
    if (on) data.share = 'disabled'; else if (data.share === 'disabled') delete data.share;
    if (asJson(data) !== was && (was !== null || on)) write(file, asJson(data));
}

/* A marked block of TOML: at the TOP of the file for keys (before any table), at its end for a table. Written only
   when it changes. A key or table the person wrote themselves is never doubled (TOML refuses it): `clash` says so. */
function tomlBlock(file, name, text, { top, clash }) {
    const was = readText(file) ?? '';
    const open = `# >>> clavarium ${name}`; const close = `# <<< clavarium ${name}`;
    const kept = []; let inside = false;
    for (const l of was.split('\n')) { if (l === open) { inside = true; continue; } if (l === close) { inside = false; continue; } if (!inside) kept.push(l); }
    let rest = kept.join('\n').replace(/^\n+/, '').replace(/\n+$/, '');
    if (text && clash.test(rest)) throw new Error(`its ${file.slice(home.length + 1)} sets it itself: left as the person chose`);
    if (text) {
        const block = `${open}\n${text}\n${close}`;
        rest = top ? `${block}${rest ? `\n\n${rest}` : ''}` : `${rest ? `${rest}\n\n` : ''}${block}`;
    }
    const out = rest ? `${rest}\n` : '';
    if (out !== was) write(file, out);
}

function codex(on) {
    tomlBlock(at('.codex/config.toml'), 'own-tools', on ? CODEX_FEATURES : '', { top: false, clash: /^\s*\[features\]\s*$/m });
}

function vibe(on) {
    tomlBlock(at('.vibe/config.toml'), 'own-tools', on ? VIBE_KEYS : '', { top: true, clash: /^\s*(disabled_tools|enable_connectors)\s*=/m });
}

function gemini(on) {
    const file = at('.gemini/policies/clavarium.toml');
    if (on) { if (readText(file) !== GEMINI_POLICY) write(file, GEMINI_POLICY); } else rmSync(file, { force: true });
}

const BY_TOOL = { 'claude-code': claude, opencode, codex, vibe, gemini };

const [tool, state] = process.argv.slice(2);
if (!Object.hasOwn(BY_TOOL, tool) || !['on', 'off'].includes(state)) { console.error(`usage: own-tools <${Object.keys(BY_TOOL).join('|')}> <on|off>`); process.exit(64); }
try { BY_TOOL[tool](state === 'on'); } catch (error) { console.error(`own-tools: ${error.message}`); process.exit(3); }
