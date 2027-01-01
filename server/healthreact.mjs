/* WHAT A CONVERSATION DOES WHEN ITS MACHINE IS SHORT (health.mjs: its disk
 * almost full, its memory almost full), chosen by the owner for each one --
 * ON by default (29-12, the owner), until he unchecks it: `on` is false only
 * when it was saved false. The owner is told either way (talk.mjs, the alert);
 * this is what is done on top of that, once per problem (said again only
 * once it went away and came back):
 *
 *   an agent (Claude Code, OpenCode...)   is told, in a line the owner can
 *                                          change; {problem} is replaced by
 *                                          what health.mjs found
 *   a tool with no agent (a shell)         a command of the owner's is run in
 *                                          its machine, as its user, bounded
 *
 * What was said or run is in the conversation's chat (talk.mjs, an event), as a TRACE line (#710, 21-12: its AI settles it
 * in silence; no red block "Machine problem" for the person): a command that failed stays a call for the person.
 *
 *   settings(name)        { on, message, command } (message: the default when unset)
 *   set(name, body)       { on?, message?, command? }
 *   judged(name, record)  told each judgment by health.mjs
 */
import { Refusal } from './conversations.mjs';
import { say } from './linewords.mjs';

export const KINDS = ['disk', 'memory'];
export const DEFAULT_MESSAGE = 'Clavarium: {problem} Free some room without losing anything: caches, temporary files, old builds. Then say in one line what you removed.';
const MESSAGE_MAX = 500;
const COMMAND_MAX = 500;
const COMMAND_SECONDS = 120;

export class HealthReact {
    #store; #say; #exec; #isAgent; #event; #docketed;
    /* `say(name, line)`: typed to its agent (wakeups.mjs); `exec(name, argv, options)`: run in its
       machine; `isAgent(name)`: its tool has an agent; `docketed(name)`: its chat is on, its docket carries the alert; `event(name, line)`: said in its chat. */
    constructor({ store, say, exec, isAgent, event = () => {}, docketed = () => false }) {
        this.#docketed = docketed; this.#store = store; this.#say = say; this.#exec = exec; this.#isAgent = isAgent; this.#event = event;
    }
    settings(name) {
        const r = this.#store.get(name) ?? {};
        return { on: r.on !== false, message: r.message || DEFAULT_MESSAGE, command: r.command ?? '', agent: Boolean(this.#isAgent(name)) };
    }
    /* Checked on purpose (saved true): its agent is told by a line, never by its docket as well. */
    chosen(name) { return this.#store.get(name)?.on === true; }
    set(name, body = {}) {
        const r = { name, ...(this.#store.get(name) ?? {}) };
        if (body.on !== undefined) { if (typeof body.on !== 'boolean') throw new Refusal(400, 'Say true or false.'); r.on = body.on; }
        if (body.message !== undefined) {
            const m = String(body.message).trim();
            if (m.length > MESSAGE_MAX || /[\r\n\0]/.test(m)) throw new Refusal(400, `The message is one line, ${MESSAGE_MAX} characters at most.`);
            r.message = m || undefined;
        }
        if (body.command !== undefined) {
            const c = String(body.command).trim();
            if (c.length > COMMAND_MAX || /[\r\n\0]/.test(c)) throw new Refusal(400, `The command is one line, ${COMMAND_MAX} characters at most.`);
            r.command = c;
        }
        this.#store.put(r);
        return this.settings(name);
    }
    forget(name) { this.#store.remove?.(name); }

    async judged(name, record) {
        const r = this.#store.get(name) ?? { name };
        if (r.on === false || !record) return;
        /* Never touched (the default) and its agent already has its docket (healthdocket.mjs): told there, not twice. */
        if (r.on !== true && this.#docketed(name)) return;
        /* TWO LEVELS (19-12): at its AI's level (health.mjs `early`), not its person's -- the same keys, said once. */
        const short = [...(record.early ?? []), ...(record.problems ?? [])].filter((p) => KINDS.includes(p.kind) && (p.level === 'warn' || p.level === 'bad'))
            .filter((p, i, all) => all.findIndex((x) => (x.key ?? x.text) === (p.key ?? p.text)) === i);
        /* A machine not looked at inside: what was wrong is not known to be gone. */
        if (short.length === 0 && record.state !== 'Running') return;
        const keys = short.map((p) => p.key ?? p.text);
        const before = new Set(r.reacted ?? []);
        const fresh = short.filter((p) => !before.has(p.key ?? p.text));
        if (keys.join('|') !== (r.reacted ?? []).join('|')) this.#store.put({ ...r, reacted: keys });
        if (fresh.length === 0) return;
        const problem = fresh.map((p) => p.text).join(' ');
        if (this.#isAgent(name)) {
            const line = (r.message || DEFAULT_MESSAGE).replaceAll('{problem}', problem);
            const typed = await this.#say(name, line).catch(() => false);
            this.#event(name, { kind: 'machine-problem', level: 'trace', topic: 'Machine', tone: 'warn', text: typed ? say('line-react-said', { line }) : say('line-react-not', { line }) });
            return;
        }
        if (!r.command) return;
        const ran = await this.#exec(name, ['timeout', '-k', '10', String(COMMAND_SECONDS), 'sh', '-c', r.command], { timeoutMs: (COMMAND_SECONDS + 30) * 1000 }).catch((error) => ({ code: -1, stdout: '', stderr: String(error?.message ?? error) }));
        const out = `${ran.stdout ?? ''}${ran.stderr ?? ''}`.trim().split('\n').slice(-3).join(' ').slice(0, 300);
        this.#event(name, { kind: 'machine-problem', ...(ran.code === 0 ? { level: 'trace' } : {}), topic: 'Machine', tone: ran.code === 0 ? 'warn' : 'bad', text: out ? say('line-react-ran-out', { command: r.command, code: ran.code, out }) : say('line-react-ran', { command: r.command, code: ran.code }) });
    }
}
