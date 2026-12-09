/* WHAT A MEMBER MAY CALL (#431, 29-11): the same routes as an administrator, filtered by the server -- never a
 * second API to keep in step. One table, here, says which routes a member reaches at all; every other one is
 * refused, so a route added one day stays closed to members until it is put here on purpose.
 *
 * Each line: a method, the route, and what it needs:
 *   'any'     -- nothing of anyone's: the same answer for every account (the tools that can be chosen);
 *   'list'    -- answered with what this member may see only (the handler filters, by `request.member`);
 *   'create'  -- a conversation of its own, under the room an administrator gave it;
 *   'own'     -- what is kept per person (its desk), read and written under its own name only;
 *   'owner'   -- a route of one conversation it owns (it made it, or it was made its own);
 *   'manage'  -- a route of one conversation it owns or may write in (#431 step 4): its settings -- not its size, its
 *                machine's life nor its deletion, which stay its owner's;
 *   'asset-owner' -- a route of one asset it owns (its own folder);
 *   'key-owner' -- a route of one key it owns;
 *   'thing-owner' -- the "Who has access" of one asset it owns (#431 step 4): its access group (one of its own
 *                groups) and the people or groups besides -- never its owner;
 *   'room-r' / 'room-w' -- a room's thread read or posted in, by its right on that room;
 *   'files'   -- the files of a folder: which folder it may reach is decided where it is chosen (api.mjs, attached);
 *   'r' / 'w' / 'x' -- a route of one conversation (its name is the route's first part): that right on it,
 *                read from the one table of who may do what (grants.mjs), at each request.
 * Administrators are not looked at here: they reach everything, as before. */

const NAME = '([a-z][a-z0-9-]{0,31})';
export const MEMBER_ROUTES = Object.freeze([
    ['GET', /^\/api\/conversations$/, 'list'],
    ['POST', /^\/api\/conversations$/, 'create'],
    ['GET', /^\/api\/tools$/, 'any'],
    /* Its own desk, the home page (desktop.mjs keeps one per person, by the name the sign-in gives). */
    ['GET', /^\/api\/desktop$/, 'own'],
    ['PUT', /^\/api\/desktop$/, 'own'],
    /* The chat's words in the reader's language: the same for everybody. */
    ['GET', /^\/api\/talk\/words$/, 'any'],
    ['GET', new RegExp(`^/api/conversations/${NAME}/talk$`), 'r'],
    ['GET', new RegExp(`^/api/conversations/${NAME}/talk/search$`), 'r'],
    ['POST', new RegExp(`^/api/conversations/${NAME}/talk$`), 'w'],
    ['POST', new RegExp(`^/api/conversations/${NAME}/talk/remind$`), 'w'],
    ['POST', new RegExp(`^/api/conversations/${NAME}/talk/file$`), 'w'],
    ['GET', new RegExp(`^/api/conversations/${NAME}/health$`), 'r'],
    /* Its OWN conversations (it is their owner): their settings and their machine's life -- a name, sleep,
       wake, restart, delete. Not those it was only given. */
    /* Its SETTINGS (#431 step 4): for one it may write in too, not only its own. */
    ['POST', new RegExp(`^/api/conversations/${NAME}/title$`), 'manage'],
    ['POST', new RegExp(`^/api/conversations/${NAME}/chat-name$`), 'manage'],
    ['POST', new RegExp(`^/api/conversations/${NAME}/health/seen$`), 'manage'],
    ['POST', new RegExp(`^/api/conversations/${NAME}/sleep$`), 'owner'],
    ['POST', new RegExp(`^/api/conversations/${NAME}/resume$`), 'owner'],
    ['POST', new RegExp(`^/api/conversations/${NAME}/restart$`), 'owner'],
    ['POST', new RegExp(`^/api/conversations/${NAME}/erase$`), 'owner'],
    ['POST', new RegExp(`^/api/conversations/${NAME}/machine$`), 'owner'],
    /* ITS OWN ASSETS (#431 step 2): its folders -- listed, made, removed, given to its own conversations. */
    ['GET', /^\/api\/resources$/, 'list'],
    ['POST', /^\/api\/resources$/, 'create'],
    ['POST', new RegExp(`^/api/resources/${NAME}/remove$`), 'asset-owner'],
    /* Its assets (#431 step 4): given to a conversation it manages, as far as it has them itself (api.mjs checks). */
    ['POST', new RegExp(`^/api/conversations/${NAME}/resources$`), 'manage'],
    /* Its own keys: listed (names only), made under a new name, replaced, removed, given to its own conversations. */
    ['GET', /^\/api\/secrets$/, 'list'],
    ['POST', /^\/api\/secrets$/, 'create'],
    ['POST', /^\/api\/secrets\/([A-Z][A-Z0-9_]{0,39})\/(replace|remove)$/, 'key-owner'],
    ['POST', new RegExp(`^/api/conversations/${NAME}/secrets$`), 'manage'],
    /* WHO HAS ACCESS TO WHAT IT OWNS (#431 step 4): read, its access group, its entries (api.mjs: mayChgrp, mayEdit). */
    ['GET', /^\/api\/assets\/([a-z]{2,16})\/([^/]{1,64})\/access$/, 'thing-owner'],
    /* ROOMS AND LISTS GIVEN TO IT (#431 step 4, the owner's word): the same routes, filtered -- the rooms it may read,
       a room's thread read (r) or posted in (w); the lists, by Binder's own route, each op checked (api.mjs). */
    ['GET', /^\/api\/rooms$/, 'list'],
    ['GET', /^\/api\/rooms\/([0-9a-f-]{36})\/talk$/, 'room-r'],
    ['GET', /^\/api\/rooms\/([0-9a-f-]{36})\/file$/, 'room-r'],
    ['POST', /^\/api\/rooms\/([0-9a-f-]{36})\/talk$/, 'room-w'],
    ['POST', /^\/api\/binder$/, 'list'],
    ['PUT', /^\/api\/assets\/([a-z]{2,16})\/([^/]{1,64})\/(group|access)$/, 'thing-owner'],
    /* The files of its own folders and of its conversations' work (checked where the folder is chosen: api.mjs). */
    ['GET', /^\/api\/files$/, 'files'],
    ['GET', /^\/api\/files\/(download|page|thumb|text)$/, 'files'],
    ['POST', /^\/api\/files\/(import|make|move|remove|rename|save|taken)$/, 'files'],
]);

/* { ok: false } or { ok: true, need, conversation? }. `rightsOn(name)`: the member's rights on that conversation. */
export function memberMay(method, pathname, rightsOn, owns = () => false, ownsAsset = () => false, ownsKey = () => false, ownsThing = () => false, mayRoom = () => false) {
    for (const [m, route, need] of MEMBER_ROUTES) {
        if (m !== method) continue;
        const hit = route.exec(pathname);
        if (!hit) continue;
        if (need === 'any' || need === 'list' || need === 'create' || need === 'own' || need === 'files') return { ok: true, need };
        const conversation = hit[1];
        if (need === 'thing-owner') return ownsThing(hit[1], hit[2]) ? { ok: true, need, thing: [hit[1], hit[2]] } : { ok: false, why: 'Only its owner does that.' };
        if (need === 'room-r' || need === 'room-w') return mayRoom(hit[1], need.slice(5)) ? { ok: true, need, room: hit[1] } : { ok: false, why: 'This room is not shared with you for that.' };
        if (need === 'key-owner') return ownsKey(hit[1]) ? { ok: true, need, key: hit[1] } : { ok: false, why: 'Only its owner does that.' };
        if (need === 'asset-owner') return ownsAsset(conversation) ? { ok: true, need, asset: conversation } : { ok: false, why: 'Only its owner does that.' };
        if (need === 'owner') return owns(conversation) ? { ok: true, need, conversation } : { ok: false, why: 'Only its owner does that.' };
        if (need === 'manage') return owns(conversation) || String(rightsOn(conversation) ?? '').includes('w') ? { ok: true, need, conversation } : { ok: false, why: 'Only those who may write in it change its settings.' };
        return String(rightsOn(conversation) ?? '').includes(need) ? { ok: true, need, conversation } : { ok: false, why: 'This conversation is not shared with you for that.' };
    }
    return { ok: false, why: 'This is for administrators.' };
}

/* What of a conversation a member's list shows: what the list draws, never what is the server's (its keys, its
   folders, its machine's user, its wake-ups, its answerer). */
export const MEMBER_FIELDS = Object.freeze(['name', 'title', 'chatName', 'group', 'tool', 'toolLabel', 'phase', 'step', 'progress', 'error', 'asleep', 'stopped', 'owner', 'memoryMb', 'cpus', 'diskGb', 'voiceMark', 'hidden']);
export function memberView(c, rights, email) {
    return {
        ...Object.fromEntries(MEMBER_FIELDS.filter((k) => c[k] !== undefined).map((k) => [k, c[k]])),
        mine: c.owner === email,
        /* Its settings for one it owns or may write in (#431 step 4). */
        manage: c.owner === email || rights.includes('w'),
        parts: { terminal: rights.includes('x'), chat: rights.includes('r') ? (rights.includes('w') ? 'write' : 'read') : null },
    };
}
