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
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'annotepage-server';
import { SqliteStore } from 'annotepage-server/stores/sqlite';
import { keyFromText, derive } from 'annotepage-mcp/crypto';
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

/* A key as Annotepage writes it: 32 bytes, base64url, no padding (43 characters). */
const newKey = () => randomBytes(32).toString('base64url');

export class Annotations {
    #dir; #vault; #keys; #settings; #made = new Map(); #version;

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
