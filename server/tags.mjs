/* TAGS (26-12, lot 2 of the sorting that is optional, Binder card 767): a message may carry one to five short names, its
   tags, made on the fly -- Parley's host hands them as `tags` (and the first also as `topic`, for a screen that only knows
   topics); an older line has only `topic`, which reads as one tag. Nothing is rewritten: this file only READS what the host
   hands over and what tags.json says (written by `parley tags on|off`): is the sorting on (off unless it says so).
   There is no list to declare, no mission, nothing open or closed: the tags in use are those the messages carry.
   A name is plain words in any language (accents kept, written in its composed form), never a machine line's group. */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { Refusal } from './conversations.mjs';

export const SORTING_FILE = 'tags.json';
export const TAGS_MAX = 5;
export const TAG_MAX_LENGTH = 40;
const NAME = new RegExp(`^[\\p{L}\\p{N}][\\p{L}\\p{N}\\p{M}._-]{0,${TAG_MAX_LENGTH - 1}}$`, 'u');
const normal = (v) => (typeof v === 'string' ? v.normalize('NFC') : '');
const isTag = (v) => NAME.test(normal(v));

/* A tag as the page or an API asks for it: its composed spelling, or a refusal. */
export function tagName(value) {
    if (typeof value !== 'string' || !isTag(value)) throw new Refusal(400, `A tag is a short name: letters, digits, . _ - (${TAG_MAX_LENGTH} characters at most, no spaces).`);
    return normal(value);
}

/* The tags of a message: its `tags`, else its old `topic` as one; none for a line of this server's own (its `topic` is a group
   of lines: Sent, Machine, Timer...). Five at most, no doubles, each a good name. */
export function tagsOf(message) {
    if (!message || typeof message !== 'object' || message.from === 'system') return [];
    const named = (Array.isArray(message.tags) ? message.tags : []).filter(isTag).map(normal);
    const list = named.length ? named : isTag(message.topic) ? [normal(message.topic)] : [];
    return [...new Set(list)].slice(0, TAGS_MAX);
}

/* The thread with `tags` on every message that has some; a message without is the very same object. */
export const withTags = (messages) => messages.map((m) => { const tags = tagsOf(m); return tags.length ? { ...m, tags } : m; });

/* Is the sorting on? tags.json in the chat's folder, {"on": true|false, "at"}: none, broken or anything else is off. */
export function sortingOf(dir) {
    try {
        const v = JSON.parse(readFileSync(join(dir, SORTING_FILE), 'utf8'));
        if (!v || typeof v !== 'object' || Array.isArray(v) || typeof v.on !== 'boolean') return { on: false };
        return { on: v.on, ...(typeof v.at === 'string' && Number.isFinite(Date.parse(v.at)) ? { at: v.at } : {}) };
    } catch { return { on: false }; }
}

/* The owner turns the sorting on or off: the same file, in the same shape, as `parley tags on|off` writes (the tool and the page see one). */
export function setSorting(dir, on, now = Date.now()) {
    if (typeof on !== 'boolean') throw new Refusal(400, 'Say on: true or on: false.');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, SORTING_FILE), JSON.stringify({ on, at: new Date(now).toISOString() }));
    return sortingOf(dir);
}

/* The whole set of tags the owner puts on a message of the person: [] none, five at most, each a good name, composed, no doubles. */
export function tagSet(value) {
    if (!Array.isArray(value)) throw new Refusal(400, 'Say the tags (tags: [...]).');
    const names = [...new Set(value.map(tagName))];
    if (names.length > TAGS_MAX) throw new Refusal(400, `${TAGS_MAX} tags at most.`);
    return names;
}

/* The tags asked in a request: `tag` once or again, or several in one separated by commas (no name has one); the same
   for an object. At most TAGS_MAX; each a good name; none: []. `match=all` asks for the messages with every one of them. */
export function tagsAsked(query) {
    if (!query || typeof query !== 'object') return { names: [], all: false };
    const given = typeof query.getAll === 'function' ? query.getAll('tag') : [query.tag].flat().filter((x) => x !== undefined && x !== null);
    const match = typeof query.get === 'function' ? query.get('match') : query.match;
    const names = [...new Set(given.flatMap((x) => String(x).split(',')).map((x) => x.trim()).filter(Boolean).map(tagName))];
    if (names.length > TAGS_MAX) throw new Refusal(400, `${TAGS_MAX} tags at most.`);
    return { names, all: match === 'all' };
}

/* The messages under some tags: those that carry one of them (or each, with `mode` 'all'), and what the person wrote to
   answer a card of one or to reply to one of its messages -- as Parley's `read --tag` gives them. In the order of the thread. */
export function byTags(messages, names, mode = 'any') {
    if (!names.length) return messages;
    const wanted = names.map(normal);
    const fits = (own) => (mode === 'all' ? wanted.every((n) => own.includes(n)) : wanted.some((n) => own.includes(n)));
    const own = new Map(messages.filter((m) => typeof m?.id === 'string').map((m) => [m.id, tagsOf(m)]));
    return messages.filter((m) => fits(own.get(m.id) ?? tagsOf(m)) || [m.answers, m.re].some((id) => typeof id === 'string' && own.has(id) && fits(own.get(id))));
}

/* The tags in use: each with how many messages carry it and when one did last; the most recent first, then by name. */
export function tagList(messages) {
    const seen = new Map();
    for (const m of messages) for (const name of tagsOf(m)) {
        const one = seen.get(name) ?? { name, count: 0, lastAt: '' };
        one.count += 1;
        if (String(m.at ?? '') > one.lastAt) one.lastAt = String(m.at ?? '');
        seen.set(name, one);
    }
    return [...seen.values()].sort((a, b) => b.lastAt.localeCompare(a.lastAt) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}
