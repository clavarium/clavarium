/* WHO MAY DO WHAT WITH WHAT: one table, for everything.
 *
 * Everything this server keeps is an ASSET with a type: a conversation, a
 * folder, a mailbox, a git repository, a secret. A right is one line:
 *
 *      subject            asset              rights
 *      conversation:a     folder:reports     rw      (what used to be "attached, write")
 *      pairing:<id>       conversation:a     x       (what used to be "shared by a code")
 *      pairing:<id>       conversation:b     rw      (its chat only: no terminal)
 *      pairing:<id>       folder:reports     r
 *      conversation:a     secret:MODEL_KEY   x
 *
 * Three rights, as on a file -- read, write, use -- and each type takes only
 * those that mean something for it:
 *
 *                     r                       w                        x
 *   conversation      read its chat           write in its chat        use its terminal
 *   folder            list, show, download    import, change           -
 *   mailbox           read the messages       (send, file: not built)  -
 *   git               see the files           change them              -
 *   secret            never                   -                        be handed to a conversation
 *   server            read its state          make rooms (API keys)    -
 *   room              read its thread         post in it               -
 *   box               read its state          make it say a text aloud -
 *
 * And a fourth letter, for an API key only (07-11): "m", to act on or manage
 * what it was given -- a conversation woken, put to sleep, its turn stopped;
 * a room renamed, its members and its host changed, removed. "m" brings "rw"
 * with it (it is Talk and more), and is never given to a device or a
 * conversation.
 *
 * Three kinds of subject: a CONVERSATION (what is attached to it reaches its
 * machine), a PAIRING (what a device was given by a code) and an API KEY
 * (what a program elsewhere may ask with it: apikeys.mjs). The owner is not
 * in the table: the owner may do everything, always.
 *
 * An API key is not a device and not a conversation: it is given only what
 * its scopes name -- "server:status" (read), "server:jobs" (read its jobs and their logs), "server:diagnostics"
 * (read the server's load, measure what holds it, read its logs, masked), "server:rooms"
 * (make rooms), and conversations one by one,
 * their chat to read ("r") or to talk in ("rw"), never their terminal ("x")
 * -- rooms one by one, their thread to read ("r") or to post in ("rw"), and
 * voice boxes one by one, their state ("r") or a short text said aloud
 * ("rw": never to listen, record, set or update it) -- never a secret nor a
 * folder in this version; nothing else is ever given "server:", "room:" or
 * "box:".
 * Its binder lists (07-11) are not lines here: Binder keeps who was given a
 * list on the list itself, for a key as for a conversation (apikeys.mjs).
 *
 * Groups of people are subjects too ("group:<name>", #431); an asset's OWNER and
 * ACCESS GROUP are kept in ownership.mjs, which also holds the one decision,
 * may(): the owner is never a line here. Rights only add: no deny line.
 * No inheritance. One rule sits on top, in the door: whoever was
 * given a conversation, its terminal or its chat, sees the files of that
 * conversation -- where its tool works, and what is attached to it (a file
 * the tool shows in its chat is opened from there).
 */
/* A CONVERSATION IS SHARED IN TWO PARTS, its terminal and its chat (where
 * it talks through the app, see talk.mjs), chosen one by one: a father given
 * the chat and not the terminal. The two parts are letters of the same line,
 * not a second store beside this table: "x" was already "use its terminal",
 * and a chat is read and written like a file -- "r", "w". One line per
 * device and conversation stays the whole truth of what it may do there,
 * and taking the conversation back is still one line taken away. The page
 * offers "Terminal" (x) and "Chat" (rw); a chat to read only (r) is a line
 * the door also honours.
 */
import { Refusal } from './conversations.mjs';

export const RIGHTS = Object.freeze({ conversation: 'rwxm', folder: 'rw', mailbox: 'r', git: 'rw', secret: 'x', server: 'rw', room: 'rwm', box: 'rw', access: 'x', machine: 'x', list: 'rw' });
/* What each of the server's own assets takes: its state and its jobs are read, rooms are made. */
const SERVER_RIGHTS = Object.freeze({ 'server:status': 'r', 'server:jobs': 'r', 'server:rooms': 'w', 'server:diagnostics': 'r' });
const SUBJECT = /^(conversation:[a-z]([a-z0-9-]{0,30}[a-z0-9])?|group:[a-z][a-z0-9-]{0,31}|(pairing|apikey):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|person:[a-z0-9._+-]{1,64}@([a-z0-9-]{1,63}\.)+[a-z]{2,24})$/;
const ASSET = /^(conversation|folder|mailbox|git):[a-z]([a-z0-9-]{0,30}[a-z0-9])?$|^secret:[A-Z][A-Z0-9_]{0,39}$|^server:(status|jobs|rooms|diagnostics)$|^(room|box):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$|^(access|list):[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?$|^machine:[a-z]([a-z0-9-]{0,30}[a-z0-9])?$/;

export const typeOf = (asset) => String(asset).split(':')[0];
export const nameOf = (asset) => String(asset).slice(String(asset).indexOf(':') + 1);
export const conversationSubject = (name) => `conversation:${name}`;
export const pairingSubject = (id) => `pairing:${id}`;
export const apiKeySubject = (id) => `apikey:${id}`;

/* The rights asked for, in the one order they are written, or a refusal:
   only letters this type of asset takes, at least one, none twice. */
export function readRights(asset, rights) {
    if (typeof asset !== 'string' || !ASSET.test(asset)) throw new Refusal(400, 'Not an asset: a type and a name, such as "folder:reports".');
    const allowed = RIGHTS[typeOf(asset)];
    const asked = [...new Set(String(rights ?? ''))];
    const takes = SERVER_RIGHTS[asset] ?? allowed;
    if (asked.length === 0 || asked.some((r) => !takes.includes(r))) {
        throw new Refusal(400, `A ${typeOf(asset)} takes these rights: ${[...takes].join(', ')}.`);
    }
    /* Acting, managing is talking and more: "m" brings "w" with it. */
    if (asked.includes('m') && !asked.includes('w')) asked.push('w');
    /* Writing without reading is not a thing here: "w" brings "r" with it. */
    if (asked.includes('w') && takes.includes('r') && !asked.includes('r')) asked.push('r');
    return [...'rwxm'].filter((r) => asked.includes(r)).join('');
}

/* A table kept in memory only: for tests, and for a part built without one. */
export class MemoryStore {
    #items = new Map();
    all() { return [...this.#items.values()].map((x) => ({ ...x })); }
    get(name) { const x = this.#items.get(name); return x ? { ...x } : undefined; }
    put(item) { this.#items.set(item.name, { ...item }); }
    remove(name) { this.#items.delete(name); }
}

export class Grants {
    #store;
    constructor(store = new MemoryStore()) { this.#store = store; }

    #key(subject, asset) { return `${subject}|${asset}`; }

    give(subject, asset, rights) {
        if (typeof subject !== 'string' || !SUBJECT.test(subject)) throw new Refusal(400, 'Not somebody a right can be given to.');
        const clean = readRights(asset, rights);
        /* A secret is handed to a conversation, never to a device: a device
           would be a way to read it. */
        if (typeOf(asset) === 'secret' && !/^(conversation|person|group):/.test(subject)) throw new Refusal(400, 'A secret is handed to a conversation (or given to a member or a group, to hand to their own), never shared with a device.');
        /* A MEMBER (person:, #419) or a GROUP of people (#431): no list of types of its own any more (08-12, the
           transverse access): what a type takes is said by the type (ownership.mjs, assettypes.mjs). What stays here
           are the rules of safety -- no secret to a device, "m" to an API key only, never "x" to an API key -- and
           the API key's own perimeter (the state of the server, rooms and boxes are an API key's only). */
        if (typeOf(asset) === 'conversation' && !subject.startsWith('pairing:') && !subject.startsWith('apikey:') && !subject.startsWith('person:') && !subject.startsWith('group:')) throw new Refusal(400, 'A conversation is shared with a device or an API key, not with another conversation.');
        /* The state of the server is given to an API key only; an API key is given only that, and
           conversations one by one -- their chat, to read or to write in, never their terminal. */
        if (typeOf(asset) === 'server' && !subject.startsWith('apikey:')) throw new Refusal(400, 'The state of the server is given to an API key only.');
        /* A voice box to a person or a group too (#431 step 2b: who may make it speak); a room to an API key only. */
        /* A room to a person or a group too (#431 step 4: its thread read, posted in); never to a device or a conversation. */
        if (typeOf(asset) === 'room' && !/^(apikey|person|group):/.test(subject)) throw new Refusal(400, 'A room or a voice box is given to an API key only.');
        if (typeOf(asset) === 'box' && !/^(apikey|person|group):/.test(subject)) throw new Refusal(400, 'A room or a voice box is given to an API key only.');
        /* A Tether access, a shared machine: to a member or a group only (who may give it, put a conversation on it). */
        if (['access', 'machine'].includes(typeOf(asset)) && !/^(person|group):/.test(subject)) throw new Refusal(400, 'An access or a shared machine is given here to a member or a group only.');
        /* A list: to a member or a group, and to a conversation or an API key (its lines kept by Binder too, #431). */
        if (typeOf(asset) === 'list' && !/^(person|group|conversation|apikey):/.test(subject)) throw new Refusal(400, 'A list is given to a member, a group, a conversation or an API key.');
        if (subject.startsWith('apikey:') && !['server', 'conversation', 'room', 'box', 'list'].includes(typeOf(asset))) throw new Refusal(400, 'An API key is given the state of the server, conversations, rooms, voice boxes and lists, nothing else.');
        if (clean.includes('m') && !subject.startsWith('apikey:')) throw new Refusal(400, 'Acting on a conversation, managing a room: given to an API key only.');
        if (subject.startsWith('apikey:') && clean.includes('x')) throw new Refusal(400, 'An API key reads a conversation or talks in it, never uses its terminal.');
        this.#store.put({ name: this.#key(subject, asset), subject, asset, rights: clean });
        return clean;
    }

    take(subject, asset) { this.#store.remove(this.#key(subject, asset)); }

    /* '' when there is no line. */
    rightsOf(subject, asset) { return this.#store.get(this.#key(subject, asset))?.rights ?? ''; }
    can(subject, asset, right) { return this.rightsOf(subject, asset).includes(right); }

    /* What one subject has: [{ asset, type, name, rights }]. */
    of(subject, type) {
        return this.#store.all().filter((g) => g.subject === subject && (type === undefined || typeOf(g.asset) === type))
            .map((g) => ({ asset: g.asset, type: typeOf(g.asset), name: nameOf(g.asset), rights: g.rights }));
    }

    /* Who has something on one asset: [{ subject, rights }]. */
    on(asset) { return this.#store.all().filter((g) => g.asset === asset).map((g) => ({ subject: g.subject, rights: g.rights })); }

    /* The subjects there are that start so ('person:'). */
    subjects(prefix) { return [...new Set(this.#store.all().map((g) => g.subject).filter((s) => s.startsWith(prefix)))]; }
    forgetSubject(subject) { for (const g of this.#store.all()) if (g.subject === subject) this.#store.remove(g.name); }
    forgetAsset(asset) { for (const g of this.#store.all()) if (g.asset === asset) this.#store.remove(g.name); }
    /* The assets of one type that have a line. */
    assets(type) { return [...new Set(this.#store.all().map((g) => g.asset).filter((a) => typeOf(a) === type))]; }
}
