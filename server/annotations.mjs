/* REQUESTS TO THE AI ON A PAGE, BY ANNOTEPAGE (06-12, #453): in Page mode, « ✨ Ask the AI » points at an element of
 * the page and writes what to change; the AI answers, and marks it done in a version of the page.
 *
 * Annotepage (annotepage-client, annotepage-server: npm, MIT) does the work; this module only gives it a home:
 *
 *   - ONE PROJECT PER CONVERSATION. Its own key (32 random bytes, sealed by the vault in annotepage/keys.json) and its
 *     own SQLite file (annotepage/<conversation>.sqlite), where the notes are kept encrypted with that key (the client
 *     encrypts; the server stores what it cannot read). Its own Annotepage instance, which declares that project ONLY:
 *     asked for any other project, it answers "Project unknown to this server" -- a key of another conversation is of
 *     no use at this one's address.
 *   - BEHIND THE SIGN-IN, through the conversation: /api/conversations/<name>/annotepage/<Annotepage's own path>. The
 *     caller (api.mjs) has already said who may use that conversation; nothing here reads who asks.
 *   - ITS ANONYMOUS STATISTICS (Annotepage's own, on by default as it ships them): once a day a random id, the version
 *     and three totals (projects, notes, pages) to annotepage.com, nothing else. The owner turns them off in Settings
 *     (annotepage.json: { statistics: false }); every instance is then made again with them off.
 *
 * A conversation removed: its key and its file go with it (forget).
 *
 * ITS AI AND THE KEY (06-12, the owner's note). As a rule, a key is never handed to an AI unless the owner asks for
 * it explicitly. Here the AI of the conversation may work WITH its conversation's key, and this is why that is
 * acceptable in this one case:
 *   - the key opens one thing only: the requests of ITS OWN conversation, about pages of its own work folder --
 *     what the AI already reads and writes. Another conversation's requests are another project, another key,
 *     another instance that does not even know this one's project (tested: test/annotations.test.mjs);
 *   - Annotepage encrypts every request with that key (the server stores what it cannot read): the key adds no
 *     reach beyond those requests, no account, no other data;
 *   - it stays transparent to the AI: the server keeps it (sealed by the vault) and runs the AI's four commands
 *     with it (open, read, reply, mark done); the AI never has to store it or type it.
 */
import { randomBytes } from 'node:crypto';
import { createServer as httpServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'annotepage-server';
import { SqliteStore } from 'annotepage-server/stores/sqlite';
import { keyFromText, derive } from 'annotepage-mcp/crypto';
import { retrieve, findNote, isOpen, reply, markResolved, reopen } from 'annotepage-mcp';
import { JsonFile } from './store.mjs';
import { isConversationName } from './names.mjs';
import { packageFile } from './parley.mjs';

/* The client (the host page) and the frame script (inside the page shown), as the package ships them; read once. */
const SCRIPTS = new Map();
export function annotateScript(which) {
    if (!SCRIPTS.has(which)) SCRIPTS.set(which, readFileSync(packageFile('annotepage-client', which === 'frame' ? 'dist/annotepage-frame.js' : 'dist/annotepage.js')));
    return SCRIPTS.get(which);
}
/* Its French words, as the package ships them (labels/fr.json). */
const annotateLabels = (lang) => (lang === 'fr' ? JSON.parse(readFileSync(packageFile('annotepage-client', 'labels/fr.json'), 'utf8')) : {});
/* Clavarium's words over them: here a note is a request to the AI (short, as the rest of the page). */
const OURS = {
    en: { 'panel.title': 'Requests to the AI', 'panel.instructions': 'Tap an element of the page to ask the AI to change it.', 'form.title': 'Your request', 'form.text_placeholder': 'What should the AI change?' },
    fr: { 'panel.title': "Demandes à l'IA", 'panel.instructions': "Touche un élément de la page pour demander un changement à l'IA.", 'form.title': 'Ta demande', 'form.text_placeholder': "Que doit changer l'IA ?" },
};
export const annotateWords = (lang) => { const l = String(lang).slice(0, 2).toLowerCase() === 'fr' ? 'fr' : 'en'; return { ...annotateLabels(l), ...OURS[l] }; };

/* ITS AI'S FOUR COMMANDS, as tools of an MCP server (Tether lists them: tethers.mjs). */
export const TOOL_OPEN = 'requests_open';
export const TOOL_READ = 'request_read';
export const TOOL_REPLY = 'request_reply';
export const TOOL_DONE = 'request_done';
const ID = { type: 'integer', description: 'The number of the request.' };
export const ANNOTATE_TOOLS = [
    { name: TOOL_OPEN, description: "The person's requests to you still open, on the pages of your work folder (Page mode, « Ask the AI »): each with its number, its page, the element it points at (a CSS selector), its words and its replies.", inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true, openWorldHint: false } },
    { name: TOOL_READ, description: 'One request and its replies, by its number.', inputSchema: { type: 'object', properties: { id: ID }, required: ['id'] }, annotations: { readOnlyHint: true, openWorldHint: false } },
    { name: TOOL_REPLY, description: 'Reply to a request (a question, or what you did); the person reads it beside the page.', inputSchema: { type: 'object', properties: { id: ID, text: { type: 'string' } }, required: ['id', 'text'] }, annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false } },
    { name: TOOL_DONE, description: 'Mark a request done in a version of the page: first raise <meta name="version"> in the page to that number. done: false opens it again.', inputSchema: { type: 'object', properties: { id: ID, version: { type: 'string', description: 'The version of the page that has the fix.' }, done: { type: 'boolean' } }, required: ['id'] }, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } },
];
/* Its replies and its « done » add to its own conversation's requests and erase nothing (Annotepage keeps every
   line): writes, never destructive -- at the level "free" they go without asking the person (test-c 06-12). */
/* A request as its AI reads it: plain lines. */
const noteText = (n) => [
    `Request ${n.id}${n.resolved_at ? ` (done in version ${n.resolved_version || '?'})` : ''} on ${n.page || '?'}${n.selector ? `, element ${n.selector}` : ''}${n.author ? `, by ${n.author}` : ''}, ${n.created_at}:`,
    `  ${String(n.text ?? '').replace(/\n/g, '\n  ')}`,
    ...(n.replies ?? []).map((r) => `  Reply ${r.id}${r.author ? ` by ${r.author}` : ''}: ${String(r.text ?? '').replace(/\n/g, ' ')}`),
].join('\n');

/* THE CONNECTOR TETHER IS GIVEN (main.mjs, target "annotepage" of tethers.mjs): its tools listed as an MCP server's,
   each call run for the conversation that asks -- said by its folder (ctx.agent "conversation:<name>"), never by the
   call. Rights were applied by the keeper before. */
export function annotateConnector(annotations) {
    return {
        name: 'annotepage',
        verbs: ['mcp.call'],
        async discover() { return ANNOTATE_TOOLS; },
        async run(verb, target, a, ctx) {
            if (verb !== 'mcp.call') throw new Error(`${verb} is not for the requests to the AI`);
            const agent = String(ctx?.agent ?? '');
            if (!agent.startsWith('conversation:')) throw new Error('only a conversation reads its own requests');
            const text = await annotations.tool(agent.slice('conversation:'.length), a.tool, a.arguments ?? {});
            return { content: [{ type: 'text', text }] };
        },
        close() {},
        shutdown() {},
    };
}

/* A key as Annotepage writes it: 32 bytes, base64url, no padding (43 characters). */
const newKey = () => randomBytes(32).toString('base64url');

export class Annotations {
    #dir; #vault; #keys; #settings; #made = new Map(); #version; #loop = null;

    constructor({ dir, vault, version = 'unknown' }) {
        this.#dir = dir;
        this.#vault = vault;
        this.#version = version;
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        this.#keys = new JsonFile(join(dir, 'keys.json'), {});
        this.#settings = new JsonFile(join(dir, 'settings.json'), {});
    }

    /* The owner's choice: anonymous statistics sent (true unless turned off). */
    statistics() { return this.#settings.get().statistics !== false; }
    setStatistics(on) {
        this.#settings.set({ ...this.#settings.get(), statistics: on === true });
        this.#made.clear();   // made again, with the new choice, at their next request
        return { statistics: this.statistics() };
    }

    /* The key of a conversation's project, made the first time it is asked. */
    key(conversation) {
        if (!isConversationName(conversation)) throw new Error('not a conversation name');
        const keys = this.#keys.get();
        if (keys[conversation]) return this.#vault.open(keys[conversation]);
        const key = newKey();
        this.#keys.set({ ...keys, [conversation]: this.#vault.seal(key) });
        return key;
    }

    async #instance(conversation) {
        let made = this.#made.get(conversation);
        if (made) return made;
        made = (async () => {
            const { id } = await derive(keyFromText(this.key(conversation)));
            return createServer({
                store: new SqliteStore({ file: join(this.#dir, `${conversation}.sqlite`) }),
                projects: { [id]: { mode: 'encrypted' } },
                reportStatistics: this.statistics(),
                diagnostic: 'off',
                version: this.#version,
            });
        })();
        this.#made.set(conversation, made);
        try { return await made; } catch (error) { this.#made.delete(conversation); throw error; }
    }

    /* One request of the page's Annotepage client, for that conversation: `rest` is its path after
       /annotepage/ (Annotepage's own api), `search` its query. Answered with a fetch Response. */
    async fetch(conversation, request, { rest = '', search = '', body } = {}) {
        const api = await this.#instance(conversation);
        const url = `http://annotepage.local/${rest}${search}`;
        return api.fetch(new Request(url, { method: request.method, headers: { 'content-type': request.headers['content-type'] ?? 'application/json' }, body: request.method === 'POST' ? body : undefined }));
    }

    /* ITS AI'S FOUR COMMANDS (06-12): run here with its conversation's key, the conversation said by who asks (its
       folder, through Tether: tethers.mjs), never by the call. Annotepage's own library (annotepage-mcp) reads and
       writes, as its MCP server would; it speaks HTTP, so it is given this server's instances on a port of the
       loopback alone, one path per conversation. */
    async #api() {
        this.#loop ??= new Promise((done, fail) => {
            const server = httpServer(async (request, response) => {
                try {
                    const m = /^\/c\/([^/?]+)\/?(\?.*)?$/.exec(request.url ?? '');
                    const name = m ? decodeURIComponent(m[1]) : '';
                    if (!m || !isConversationName(name)) { response.writeHead(404); response.end(); return; }
                    const parts = []; let size = 0;
                    for await (const chunk of request) { size += chunk.length; if (size > 256 * 1024) { response.writeHead(413); response.end(); return; } parts.push(chunk); }
                    const answer = await this.fetch(name, request, { search: m[2] ?? '', body: request.method === 'POST' ? Buffer.concat(parts) : undefined });
                    response.writeHead(answer.status, { 'content-type': answer.headers.get('content-type') ?? 'text/plain' });
                    response.end(Buffer.from(await answer.arrayBuffer()));
                } catch { response.writeHead(500); response.end(); }
            });
            server.on('error', fail);
            server.listen(0, '127.0.0.1', () => { server.unref(); done(`http://127.0.0.1:${server.address().port}`); });
        });
        return this.#loop;
    }
    /* Its project, as Annotepage's library takes it: replies signed with the name its chat gives its AI. */
    async project(conversation, author = 'AI') {
        const keys = await derive(keyFromText(this.key(conversation)));
        return { name: conversation, api: `${await this.#api()}/c/${encodeURIComponent(conversation)}/`, id: keys.id, mode: 'encrypted', keys, author: String(author || 'AI').slice(0, 60), read_only: false, inline: true };
    }
    /* A count per conversation of what its AI changed in its requests (a reply, done, opened again): the page asks it
       while its panel is open, and reads the requests again when it moved. Kept in memory: a restart shows them anew. */
    #seq = new Map();
    seq(conversation) { return this.#seq.get(conversation) ?? 0; }
    async tool(conversation, name, args = {}, author) {
        const project = await this.project(conversation, author);
        const state = await retrieve(project);
        const one = () => { const f = findNote(state, args.id); if (!f) throw new Error(`No request ${args.id} in this conversation.`); return f.parent ?? f.note; };
        if (name === TOOL_OPEN) {
            const open = state.notes.filter(isOpen);
            return open.length ? open.map(noteText).join('\n\n') : 'No open request.';
        }
        if (name === TOOL_READ) return noteText(one());
        if (name === TOOL_REPLY) { await reply(project, state, one().id, args.text); this.#seq.set(conversation, this.seq(conversation) + 1); return `Replied to request ${args.id}.`; }
        if (name === TOOL_DONE) {
            if (args.done === false) { await reopen(project, state, one().id); this.#seq.set(conversation, this.seq(conversation) + 1); return `Request ${args.id} opened again.`; }
            await markResolved(project, state, one().id, String(args.version ?? '')); this.#seq.set(conversation, this.seq(conversation) + 1);
            return `Request ${args.id} marked done in version ${args.version ?? '(none)'}.`;
        }
        throw new Error(`No command ${name}.`);
    }

    /* A conversation removed: its project with it. */
    forget(conversation) {
        if (!isConversationName(conversation)) return;
        this.#made.delete(conversation);
        const { [conversation]: _gone, ...rest } = this.#keys.get();
        this.#keys.set(rest);
        for (const end of ['.sqlite', '.sqlite-wal', '.sqlite-shm']) {
            const file = join(this.#dir, `${conversation}${end}`);
            if (existsSync(file)) rmSync(file, { force: true });
        }
    }
}
