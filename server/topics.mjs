/* THE TOPICS OF A CONVERSATION (#751): several subjects in ONE conversation, each a short label on the messages and,
 * apart, a mission in one sentence -- Parley's own file, topics.json in the bridge folder: [{ name, mission, closed? }].
 * This server reads it as it is and writes it as the tool's `parley topic` does (so the tool and the page see the same);
 * nothing else is added: no process, no second copy. Who may read or write it is decided where the chat is (the one
 * check of the conversation). */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { Refusal } from './conversations.mjs';

export const TOPICS_FILE = 'topics.json';
/* Parley's rule for a name and a mission, the same here. */
export const TOPIC_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;
export const MISSION_MAX = 200;

const declared = (dir) => {
    try {
        const v = JSON.parse(readFileSync(join(dir, TOPICS_FILE), 'utf8'));
        return Array.isArray(v) ? v.filter((x) => x && typeof x.name === 'string' && typeof x.mission === 'string') : [];
    } catch { return []; }
};

/* The list for the page: each with its mission and whether it is closed. */
export const topicsOf = (dir) => declared(dir).filter((x) => TOPIC_NAME.test(x.name)).map((x) => ({ name: x.name, mission: x.mission, closed: x.closed === true }));

/* Is this name a closed topic? */
export const isClosed = (dir, name) => declared(dir).some((x) => x.name === name && x.closed === true);

/* The name of a message's topic: none (undefined) or a short plain one; anything else is refused. */
export function topicName(value) {
    if (value === undefined || value === null || value === '') return undefined;
    if (typeof value !== 'string' || !TOPIC_NAME.test(value)) throw new Refusal(400, 'A topic is a short name: letters, digits, . _ - (40 characters at most, no spaces).');
    return value;
}

/* Open one (its name, a mission), change its mission, close it or open it again; returns the list. */
export function changeTopic(dir, { name, mission, close = false, open = false } = {}) {
    const label = topicName(name);
    if (!label) throw new Refusal(400, 'Give the topic\'s name.');
    if (close === true && open === true) throw new Refusal(400, 'Close or open, not both.');
    const one = mission === undefined || mission === null ? undefined : String(mission).replace(/\s+/g, ' ').trim();
    if (one !== undefined && one.length > MISSION_MAX) throw new Refusal(400, `A mission is one sentence, ${MISSION_MAX} characters at most.`);
    const list = declared(dir);
    const known = list.find((x) => x.name === label);
    const closed = close === true ? true : open === true ? false : known?.closed === true;
    const entry = { name: label, mission: one ?? known?.mission ?? '', ...(closed ? { closed: true } : {}) };
    const next = known ? list.map((x) => (x.name === label ? entry : x)) : [...list, entry];
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, TOPICS_FILE), JSON.stringify(next));
    return topicsOf(dir);
}
