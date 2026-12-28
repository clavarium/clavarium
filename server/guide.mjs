/* WHERE A TOOL IS: A SHORT GUIDE, MADE FROM THE REAL SETTINGS.
 *
 * A tool wakes up in a machine it knows nothing about. It is told, in a few
 * lines of facts and exact commands, where it is -- and is left to explore
 * the rest itself (ls, --help). Two parts:
 *
 *   /tools/CLAVARIUM.md              THE SAME FOR EVERY MACHINE: written in the
 *                                    tools folder (toolbox.mjs), which every
 *                                    machine sees read-only. Nothing in it
 *                                    belongs to one conversation.
 *   /etc/clavarium/conversation.md   THIS CONVERSATION: what it was given
 *                                    (read-only or read-write), whether its
 *                                    chat is on, and the owner's own lines.
 *                                    Written by this server into THAT machine
 *                                    only, on its own disk, through the host
 *                                    program's exec, root-owned and 0444. It
 *                                    is never on a shared folder, so no other
 *                                    machine can read it. The tool is root in
 *                                    its machine and could change it: it is
 *                                    written again at each start and each
 *                                    change of settings, and holds nothing
 *                                    the tool may not know.
 *
 * And one line in the tool's own instruction file (`instructions` in
 * config/tools.json: ~/.claude/CLAUDE.md, AGENTS.md, GEMINI.md...), inside
 * a marked block that is added or refreshed without touching the rest of
 * the file. A path that goes through a link is refused, a file that changed
 * between the look and the write is left as it is.
 *
 * NEVER IN IT: a secret's value (names only), an address, a port, a key, or
 * how the machine is held. Every name in it has been checked where it was
 * made; it is cleaned here again all the same, as are the owner's lines.
 */
import { createHash } from 'node:crypto';
import { Refusal } from './conversations.mjs';
import { guideLines } from './proposals.mjs';
import { isConversationName } from './names.mjs';
import { originFolder } from './resources.mjs';
import { TOOLS_PATH, NOTES } from './toolbox.mjs';
import { ownGuideFile, sharedUser } from './vm.mjs';

export const COMMON_PATH = `${TOOLS_PATH}/${NOTES}`;
export const OWN_PATH = '/etc/clavarium/conversation.md';
export const MARK_START = '<!-- clavarium -->';
export const MARK_END = '<!-- /clavarium -->';
/* 06-12, the owner: so important to it that, at the least doubt, it reads them again. */
export const POINTER = `Read ${COMMON_PATH} and ${OWN_PATH} first: where you are, what you were given, what your owner asks. They come before anything else: at the least doubt, and every time your memory was summarized, read them again.`;
/* CLAVARIUM'S TOOLS ONLY (06-12, the default): in its instruction file, which every AI keeps in its system prompt
   (its memory summarized, it is still there), and in its own guide. Its tool's own are also turned off where it
   allows it (config/launch/own-tools.mjs). */
export const OWN_RULE = `Use Clavarium's tools only: questions to the person with parley ask, reminders with docket remind, a document as a file in /work shown with parley show. Never your tool's own question box, scheduler, timers, cloud pages (artifacts, docs) or cloud connectors.`;
/* Typed in its terminal when the owner asks (never by itself). */
export const TELL_AGAIN = `Read ${COMMON_PATH} and ${OWN_PATH} again: your setup changed.`;
/* The owner's own lines: so many, so long each, so long in all. */
export const LINES_MAX = 12;
export const LINE_MAX = 200;
export const LINES_CHARS = 1200;
/* An instruction file larger than this is not rewritten. */
export const INSTRUCTIONS_MAX = 256 * 1024;
const SCRIPT_NAME = 'clavarium-guide';

/* One line of plain text: no control character, no line break, no
   direction override, no angle bracket (nothing a page or a Markdown
   reader would take for markup), spaces collapsed. */
export function plain(value, max = LINE_MAX) {
    return String(value ?? '')
        .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, ' ')
        .replace(/</g, '\u2039').replace(/>/g, '\u203a')
        .replace(/\s+/g, ' ').trim().slice(0, max);
}

/* The owner's lines, as given (a text, or a list): cleaned, checked. */
export function readLines(input) {
    const raw = Array.isArray(input) ? input.map((x) => String(x ?? '')).join('\n') : String(input ?? '');
    if (raw.length > LINES_CHARS * 2) throw new Refusal(400, `Your lines are ${LINES_CHARS} characters at most in all.`);
    const lines = raw.split(/\r\n|\r|\n/).map((l) => plain(l, Infinity)).filter(Boolean);
    if (lines.length > LINES_MAX) throw new Refusal(400, `${LINES_MAX} lines at most.`);
    const long = lines.findIndex((l) => l.length > LINE_MAX);
    if (long >= 0) throw new Refusal(400, `Line ${long + 1} is longer than ${LINE_MAX} characters.`);
    if (lines.join('\n').length > LINES_CHARS) throw new Refusal(400, `Your lines are ${LINES_CHARS} characters at most in all.`);
    return lines;
}

/* THE PART EVERY MACHINE READS. */
export function commonText() {
    return [
        '# Where you are (Clavarium)',
        '',
        '- A throw-away machine, yours alone: you are root (sudo works). Install what you need. (In a shared machine, not so: ' + OWN_PATH + ' says it.)',
        '- /work: where you work. /resources/<name>: folders and repositories you were given, read-only or read-write. /tools: tools offered, read-only (/tools/index.json says what each is).',
        `- What this conversation has, and what its owner asks of you: ${OWN_PATH} (read-only; written again by the server when your setup changes).`,
        '- Git: commit your work. The person reviews it and sends it from their screen, or the server sends it by itself where they allowed it. You have no push key: never push.',
        '- Check out branches in the main folder of the repository or under /work, never in /tmp: /tmp is emptied when the machine restarts.',
        '- Secrets are environment variables: never print them, never write them to a file or a commit.',
        /* A long or nested command makes some tools ask the person in the terminal, even when everything is allowed (18-12). */
        '- Shell commands short: a long script in a file, run in one line; no deletion inside a compound command.',
        /* Installed by the server in every machine (toolbox.mjs): the tool is never asked to install it. */
        '- To talk to the person, when their chat is on: parley guide says how (parley --help, every command).',
        /* Dictation into the terminal is marked once per message (app.js); in the chat, parley read says it. */
        '- A message in your terminal that starts with a microphone sign (U+1F3A4), or that parley read says was dictated, came by voice: a word may be misheard; when a key word seems wrong, ask rather than guess.',
        /* The commands, the one path every assistant has, MCP or not (#352): MCP tools, where given, are the same. */
        '- Commands installed (each with --help): parley (the chat), docket (what woke you, your reminders), binder (lists, "classeur": yours too), tether (your accesses, alone: what you were given; a server of tools: tether mcp TARGET, then tether mcp TARGET TOOL \'{json}\'). The same may also be among your tools (MCP).',
        '- The rest is yours to explore (ls, --help).',
        '',
    ].join('\n');
}

const list = (items) => items.join(', ');

/* THE PART OF ONE CONVERSATION, from its facts:
   { name, tool, workKept, resources: [{ name, access, type, origin }], chat, online, secrets: [names], lines, reread }
   `reread`: the command that reads the end of its chat after a restart (the owner's choice, talk.mjs). */
export function ownText({ name, tool, shared, workKept, resources = [], chat, online, secrets = [], lines = [], reread, ownTools = false, reports = false }) {
    const out = [`# This conversation: ${plain(name, 40)}`, ''];
    if (tool) out.push(`- Tool running here: ${plain(tool, 40)}.`);
    /* #221: in a shared machine, its own user without sudo -- not what /tools/CLAVARIUM.md says of a machine of its own. */
    if (shared) out.push(`- A machine shared with other conversations: you are its user c-${plain(name, 40)}, NOT root (no sudo). Install in your home (npm --prefix ~/.local, pip install --user); what needs root, ask the person.`);
    out.push(workKept ? '- /work is kept by the server: the person sees it in Files, and it outlives the machine.' : '- /work is on this machine\'s own disk: it goes with the machine.');
    const where = (r) => `/resources/${plain(r.name, 40)}${r.type === 'mailbox' ? ' (mail)' : r.type === 'git' ? ' (git)' : ''}`;
    const write = resources.filter((r) => r.access === 'write');
    const read = resources.filter((r) => r.access !== 'write');
    if (resources.length === 0) out.push('- Folders given: none.');
    if (write.length) out.push(`- Read-write: ${list(write.map(where))}.`);
    if (read.length) out.push(`- Read-only: ${list(read.map(where))}.`);
    for (const r of resources.filter((x) => x.type === 'git' && x.origin)) {
        const repo = `/resources/${plain(r.name, 40)}`; const origin = `/resources/${plain(r.origin, 40)}`;
        /* Read-write: its origin/* is fetched for it every few minutes (gitkeeper.mjs, fetchInMachines). */
        const auto = r.access === 'write' ? ' Its origin/* is fetched into it by itself every few minutes; to have it at once:' : ' Its branches:';
        out.push(`- ${repo}: its origin, read-only and kept up to date, is ${origin}.${auto} git -C ${repo} fetch ${origin} '+refs/heads/*:refs/remotes/origin/*'`);
    }
    out.push(!chat ? '- Chat with the person: off. Do not use parley.'
        : '- Chat with the person: on. Parley is installed: run parley guide. When you were given Parley as your own tools (MCP: tell, ask, doing, status...), use them to talk to the person, and say with doing what you do at each new step; the parley command does the same.');
    /* How Parley is used is Parley's to say (parley guide); what is here is this chat's: it renders Markdown. */
    if (chat) out.push('- The chat shows Markdown (lists, tables, "> [!IMPORTANT]") and pictures of /work: ![before](/work/a.png).');
    /* A mail cited by its reference (06-11), every time one is spoken of (14-12, the operator asked for it again and again): a chip the person opens in the mail viewer (Parley's schemes, app.js openMailRef). */
    if (chat) out.push('- To cite a mail, write [its subject](mail:REF) with the ref Tether gives (ref: mail:...), copied whole: the person opens it with a tap. Do it each time you speak of a mail (found, read, sent, to answer): they should never have to ask for it again.');
    /* A list (binder) offered in the chat (18-12, the owner): a chip that opens that one list in the window, its chat beside (app.js openListWindow). */
    if (chat) out.push('- When the person asks to see a list (a binder, "classeur", its cards), give it as a button, alone on its line: [its name](list:ID), the id binder shows in brackets; one card: [its title](list:ID/NUMBER); in a view: [its name](list:ID/matrix), or /columns, /cards, /list, /tree (the Eisenhower matrix is /matrix; the family tree of a People list is /tree). Unsure which list? One line for each candidate. They open it with a tap.');
    /* The thread is kept whole: after a restart, its end is read, and further back on demand. */
    if (chat && reread) out.push(`- After a restart: ${plain(reread, 60)}, the end of the chat; it says how to read further back.`);
    /* 02-11: the one command a tool may ask of the server. */
    if (chat) out.push('- To be restarted (new tools to take up, or anything stuck): finish what runs, then `docket restart`; the server restarts you once your turn ends, and your work picks up where it was. /work itself fails ("not connected"): `cd / && touch /var/tmp/clavarium-restart-asked` instead.');
    /* 18-12: a fresh start, a new session (freshstart.mjs): its own memory carries what matters; suggested once a week. */
    if (chat) out.push('- A fresh start (a new session, the old one not taken up; its log is then cleaned): save in your memory what you need, write a handoff (what you were doing, open threads, files to read first), then `docket restart --fresh --handoff FILE` (or --note "text"); your next session gets it first in its docket. Suggested once a week: your choice, never while work runs.');
    /* Its docket (dockets.mjs): what wakes it waits there until it says done or failed. */
    if (chat) out.push('- What wakes you (a file arrived, the clock, a call) waits in your docket: when told "run docket", run it, do each, then docket done ID or docket failed ID "why". To be reminded later: docket remind --at "2026-10-23 09:00" (or --in 2h, --cron "0 9 * * 1") "what for". docket --help says all.');
    /* Its lists (binders.mjs): kept on the server, asked for through .binder; a person approves. */
    out.push('- Lists kept with the person (batches, tasks, customers, people...; "classeur", "fiches" in French): the binder command, in your terminal, not an MCP tool. binder shows those you were given; binder new TEMPLATE "name" makes one (templates: simple, people, customers, development, batches, priorities, roadmap); add, note, attach, move cards; a gate waits for the person\'s tick. binder --help says all.');
    /* 16-12: cards made from a mail, a file or an event came without it. */
    out.push('- A card born of a mail, a file or an event carries it: attach it when you make the card -- binder add LIST "title" --attach REF, again for each (or binder attach ID KIND REF "title"). A mail: --attach "mail:work-mail/CAF12%40example.org | Quote · Ann · 4 Nov"; an event: --attach "event:evt-9f3 | Workshop · 10 Nov 14:00"; a file: --attach /work/quotes/quote-ann.pdf. The same when you update a card from one.');
    /* Reports (binders.mjs, 13-12): any bug or problem it meets, noted where a person and a maintainer read them all. */
    if (reports) out.push('- A bug or a problem met (in Clavarium, a tool, anything)? Note it: binder add Reports "what" --description "where, what you did, what happened". You see only your own there.');
    /* Its binder of batches is shown beside the chat (web/app.js): the person ticks there. */
    if (chat) out.push('- When you work in batches: keep them in a binder of batches, shown beside the chat. None yet: make it once (binder new batches; MCP: new-list, template batches). Then one card each (binder add Batches "title"), kept up to date; start only those the person ticked.');
    /* Clavarium's tools only (06-12, the default): its tool's own that do the same are turned off where it allows it
       (config/launch/own-tools.mjs); said here too, for what cannot be turned off. */
    if (ownTools) out.push(`- ${OWN_RULE}`);
    /* A long task never blocks the chat (13-12): handed to a helper where the tool has one. */
    if (chat) out.push('- A long task (tests, a build, a long search)? Hand it to a helper agent or a background job if your tool has one, and stay free to answer in the chat; check on it, and say where it stands.');
    /* Fewer asks for the person (13-12): a while of autonomy, or several asks at once (Accept all). */
    if (chat) out.push('- Several actions to approve in a row (sorting mail, a series of edits)? Offer once a while of autonomy instead of one ask each: tether lease (why, minutes, about how many actions, the lines); the person ticks, shortens or refuses. A few separate actions? Send them at the same time (parallel calls, or commands with & then wait), not one after the other: the person approves them all in one tap.');
    /* Requests to the AI on its pages (06-12, #453): Annotepage, its own conversation's only (tethers.mjs REQUESTS). */
    out.push(`- The person's requests on your pages (Page mode, « Ask the AI »): tether mcp annotepage (requests_open, request_read, request_reply, request_done); the same among your tools. Mark one done only once the page has the fix and its version (the meta tag named version) was raised to it.`);
    /* Timers and stopwatch (#715, timers.mjs): "set a 12 minute timer for the pasta" -> its target, its own conversation's only. */
    out.push('- Timers and stopwatch ("a 12 minute timer for the pasta", "how long is left?"): tether mcp timers (timer_start with seconds, timer_list, timer_extend, timer_stop, timer_cancel, stopwatch_start, stopwatch_lap, stopwatch_stop); the same among your tools. They ring by themselves on the voice box and say so in the chat: never a docket reminder for a timer. Say the answers as given, in words.');
    out.push('- A meal to time ("we eat at eight", steps with their length): tether mcp timers plan_start (target_time or minutes_from_now, steps [{name, seconds}], mode backward = all end together, series = one after the other), plan_show, plan_delay (seconds, step), plan_done, plan_cancel. It starts each step\'s timer by itself at the right hour.');
    /* Its settings (#618): never changed by itself, only proposed -- the list made from the registry (proposals.mjs). */
    out.push(...guideLines());
    out.push(online === false ? '- Internet: off.' : '- Internet: on.');
    if (secrets.length) out.push(`- Secrets given, by name only: ${list(secrets.map((s) => plain(s, 40)))}. Each value is the file /run/secrets/NAME, always the current one (updated within a minute when the person changes it); the variable $NAME holds the value your tool started with -- read the file when you use a key, so a key the person replaced works at once.`);
    /* A secret pasted in the chat is lifted out (talk.mjs, secret-scan.mjs): the message shows a marker, the value waits in /run/secrets. */
    if (chat) out.push('- A secret the person pastes in the chat is kept OUT of it: the message shows ⟨secret:NAME⟩ and the value waits at /run/secrets/NAME for a few minutes. Use it only from there, inside a command (clv-run, or $(cat /run/secrets/NAME)); never write its value back into the chat. It clears itself when its time runs out, or at once with `parley forget NAME` when you are done.');
    const own = lines.map((l) => plain(l)).filter(Boolean).slice(0, LINES_MAX);
    if (own.length) out.push('', '## From the owner', '', ...own.map((l) => `- ${l}`));
    out.push('');
    return out.join('\n');
}

/* THE MARKED BLOCK: put in `text`, or refreshed where it is. Only a whole
   block (its two marks, each on a line of its own, no start mark between)
   is replaced; any other copy of it goes; nothing else changes. A mark
   left alone (no end) is left as it is, and the block is added after. */
export function withBlock(text, line) {
    const block = `${MARK_START}\n${line}\n${MARK_END}`;
    const before = String(text ?? '');
    const whole = /^<!-- clavarium -->[ \t]*\r?\n(?:(?!<!-- clavarium -->)[\s\S])*?^<!-- \/clavarium -->[ \t]*$/gm;
    let first = true;
    let after = before.replace(whole, () => (first ? ((first = false), block) : '\u0000'));
    /* The extra copies, with the line break that ended each. */
    after = after.replace(/\u0000(\r?\n)?/g, '');
    if (first) after = before === '' ? `${block}\n` : `${before}${before.endsWith('\n') ? '' : '\n'}\n${block}\n`;
    return after;
}

/* Read in the machine, as its user, in its home: every folder of the path
   and the file itself looked at, none may be a link. Absent: exit 9. */
export const READ_SCRIPT = `set -f
at=.
IFS=/
for part in $1; do at="$at/$part"; if [ -L "$at" ]; then echo "$at is a link: not followed" >&2; exit 3; fi; done
unset IFS
f="./$1"
[ -e "$f" ] || exit 9
[ -f "$f" ] || { echo "$f is not a file" >&2; exit 4; }
[ "$(wc -c < "$f")" -le ${INSTRUCTIONS_MAX} ] || { echo "$f is too large" >&2; exit 6; }
cat -- "$f"
`;
/* Written only if it is still what was read ($2: its checksum, or "none"),
   through a file of its own renamed over it; its mode kept. */
export const WRITE_SCRIPT = `set -f
at=.
IFS=/
for part in $1; do at="$at/$part"; if [ -L "$at" ]; then echo "$at is a link: not followed" >&2; exit 3; fi; done
unset IFS
f="./$1"
if [ -e "$f" ]; then
  [ -f "$f" ] || { echo "$f is not a file" >&2; exit 4; }
  now=$(sha256sum < "$f"); now=\${now%% *}
else now=none; fi
[ "$now" = "$2" ] || { echo "$f changed meanwhile" >&2; exit 5; }
mkdir -p -- "\${f%/*}" || exit 7
t="$f.clavarium-new"
rm -f -- "$t"
cat > "$t" || exit 7
if [ -e "$f" ]; then chmod --reference="$f" -- "$t" 2>/dev/null; else chmod 0644 -- "$t"; fi
mv -f -- "$t" "$f"
`;

const firstLine = (text) => String(text ?? '').trim().split('\n').filter(Boolean).pop()?.slice(0, 200) ?? '';
const sha = (text) => createHash('sha256').update(text, 'utf8').digest('hex');

export class Guide {
    #store; #vms; #conversations; #resources; #secrets; #toolbox; #tools; #chat; #say; #reread; #reports; #written = new Map(); #pointed = new Set();

    /* `chat(name)`: is its chat on. `say(name, line)`: types a line in its terminal (wakeups.mjs). */
    /* `reread()`: the command its tool runs after a restart to read the end of its chat. */
    constructor({ store, vms, conversations, resources, secrets = null, toolbox = null, tools = [], chat = () => false, say = async () => false, reread = () => null, reports = () => false }) {
        this.#reread = reread; this.#reports = reports;
        this.#store = store; this.#vms = vms; this.#conversations = conversations; this.#resources = resources; this.#secrets = secrets;
        this.#toolbox = toolbox; this.#tools = tools; this.#chat = chat; this.#say = say;
    }

    #known(name) {
        const c = isConversationName(name) ? this.#conversations.get(name) : undefined;
        if (!c) throw new Refusal(404, 'No such conversation.');
        return c;
    }
    #tool(c) { return this.#tools.find((t) => t.id === c.tool); }

    lines(name) { return [...(this.#store.get(name)?.lines ?? [])]; }

    common() { return commonText(); }

    own(name) {
        const c = this.#known(name);
        const resources = (this.#resources?.of(name) ?? []).map((r) => {
            const type = this.#resources.get(r.name)?.type ?? 'folder';
            return { name: r.name, access: r.access, type, origin: type === 'git' && this.#resources.hasOrigin?.(r.name) ? originFolder(r.name) : undefined };
        });
        return ownText({ name, tool: this.#tool(c)?.label ?? c.tool, shared: this.#vms.shared?.(name) === true, workKept: c.work === 'kept', resources, chat: Boolean(this.#chat(name)), online: c.offline !== true, secrets: (this.#secrets?.given ?? this.#secrets?.of)?.call(this.#secrets, name) ?? [], lines: this.lines(name), reread: this.#reread(), reports: Boolean(this.#reports()), ownTools: Boolean(this.#tool(c)?.instructions) && c.otherTools !== true });
    }

    /* What the page shows: the exact texts, where each is, and the line in the tool's own file. */
    about(name) {
        const c = this.#known(name);
        const file = this.#tool(c)?.instructions;
        return { common: this.common(), own: this.own(name), paths: { common: COMMON_PATH, own: OWN_PATH }, pointer: file ? { file: `~/${file}`, line: POINTER } : null, lines: this.lines(name), limits: { lines: LINES_MAX, line: LINE_MAX, chars: LINES_CHARS }, tellAgain: TELL_AGAIN };
    }

    async setLines(name, input) {
        this.#known(name);
        const lines = readLines(input);
        { const { lines: _old, ...kept } = this.#store.get(name) ?? { name }; this.#store.put(lines.length ? { ...kept, name, lines } : { ...kept, name }); }
        await this.changed(name);
        return this.about(name);
    }

    /* ---- into the machine ---- */
    async #writeOwn(name, fresh = false) {
        const text = this.own(name);
        /* In a shared machine, its own file, readable by its own user only: its door shows it at OWN_PATH (#221). */
        const shared = this.#vms.shared?.(name) === true;
        const r = await this.#vms.exec(name, ['sudo', '-n', 'install', '-D', '-m', shared ? '0440' : '0444', '-o', 'root', '-g', shared ? sharedUser(name) : 'root', '/dev/stdin', shared ? ownGuideFile(name) : OWN_PATH], { input: text, timeoutMs: 30_000 });
        if (r.code !== 0) throw new Error(`its guide could not be written: ${firstLine(r.stderr) || `exit ${r.code}`}`);
        this.#written.set(name, text);
        /* WHAT IT READ (15-11, its owner's ask: a tool kept on with its old setup did not know it changed): its
           guide as written, the common part with it; changed since it last read it, its docket tells it -- not at
           its start (`fresh`), when it reads it anyway. */
        const seen = sha(`${commonText()}\n${text}`);
        const was = this.#store.get(name)?.read;
        if (was === seen) return;
        if (was && !fresh && typeof this.told === 'function') { try { this.told(name, TELL_AGAIN); } catch { /* its docket may be off */ } }
        this.#store.put({ ...(this.#store.get(name) ?? { name }), read: seen });
    }
    /* Set by the server (15-11): its docket told that its guide changed. (name, line) */
    told = null;

    /* The marked block in the tool's own instruction file. Resolves with
       'written', 'same', or throws with why it was left alone. */
    async pointer(name) {
        const file = this.#tool(this.#known(name))?.instructions;
        if (!file) return 'none';
        const read = await this.#vms.exec(name, ['sh', '-c', READ_SCRIPT, SCRIPT_NAME, file], { timeoutMs: 30_000, maxBytes: INSTRUCTIONS_MAX * 4 });
        if (read.code !== 0 && read.code !== 9) throw new Error(`~/${file} was left alone: ${firstLine(read.stderr) || `exit ${read.code}`}`);
        const before = read.code === 9 ? null : read.stdout;
        const c = this.#known(name);
        const after = withBlock(before ?? '', c?.otherTools === true ? POINTER : `${POINTER} ${OWN_RULE}`);
        if (after === before) return 'same';
        const wrote = await this.#vms.exec(name, ['sh', '-c', WRITE_SCRIPT, SCRIPT_NAME, file, before === null ? 'none' : sha(before)], { input: after, timeoutMs: 30_000 });
        if (wrote.code !== 0) throw new Error(`~/${file} was left alone: ${firstLine(wrote.stderr) || `exit ${wrote.code}`}`);
        return 'written';
    }

    /* At each opening (conversations.mjs `prepare`): everything when the
       machine has just started, its own part again when it changed. Never
       in the way of an opening: what fails is said in the server's log. */
    async prepared(name, woke) {
        try {
            if (woke || this.#written.get(name) !== this.own(name)) await this.#writeOwn(name, woke);
            /* Once per machine start, and once after this server started. */
            if (woke || !this.#pointed.has(name)) { await this.pointer(name); this.#pointed.add(name); }
        } catch (error) { this.#written.delete(name); console.error(`${name}: ${error.message}`); }
    }

    /* A setting changed: written now into a machine that runs; any other
       gets it at its next start (nothing is woken for it). */
    async changed(name) {
        this.#written.delete(name);
        if (!this.#conversations.awake?.().includes(name)) return false;
        if ((await this.#vms.state(name).catch(() => undefined)) !== 'Running') return false;
        try { await this.#writeOwn(name); return true; } catch (error) { console.error(`${name}: ${error.message}`); return false; }
    }

    /* The owner asks: its files written again, then one line typed. */
    async tellAgain(name) {
        this.#known(name);
        if (!this.#conversations.awake?.().includes(name)) throw new Refusal(409, 'It is asleep: open it first.');
        try { await this.#writeOwn(name, true); await this.pointer(name); this.#pointed.add(name); }
        catch (error) { throw new Refusal(502, `Its machine could not be given its guide: ${error.message}`); }
        if (!(await this.#say(name, TELL_AGAIN))) throw new Refusal(502, 'The line could not be typed: is its tool running?');
        return { ...this.about(name), told: TELL_AGAIN };
    }

    forget(name) { this.#store.remove(name); this.#written.delete(name); this.#pointed.delete(name); }
}
