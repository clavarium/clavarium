/* THE TOPICS OF A CONVERSATION (#751): several subjects in ONE conversation, each a short label on the messages and,
 * apart, a mission in one sentence -- Parley's own file, topics.json in the bridge folder: [{ name, mission, closed?, closedAt? }].
 * This server reads it as it is and writes it as the tool's `parley topic` does (so the tool and the page see the same);
 * nothing else is added: no process, no second copy. Who may read or write it is decided where the chat is (the one
 * check of the conversation). */
import { readFileSync, writeFileSync, appendFileSync, mkdirSync, existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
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

/* A week: the picker's « Closed » section shows the topics closed less than that long ago; the older ones stay readable
   (parley read --topic NAME, their summary in the work folder) but leave the menu. */
export const CLOSED_SHOWN_DAYS = 7;
const DAY_MS = 86_400_000;
const dateOf = (v) => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? v : undefined);

/* The list for the page: each with its mission and whether it is closed; a closed one carries the day it was closed
   (closedAt, when Parley wrote it) and `old` when that is more than CLOSED_SHOWN_DAYS before `now` (ms; injected in tests).
   A topic closed without a date is never old: nothing disappears by mistake. */
export const topicsOf = (dir, work, now = Date.now()) => declared(dir).filter((x) => TOPIC_NAME.test(x.name)).map((x) => {
    const closed = x.closed === true;
    const closedAt = closed ? dateOf(x.closedAt) : undefined;
    return { name: x.name, mission: x.mission, closed, ...(closedAt ? { closedAt } : {}), ...(closedAt && now - Date.parse(closedAt) > CLOSED_SHOWN_DAYS * DAY_MS ? { old: true } : {}), ...(work && closed ? { summary: existsSync(summaryFile(work, x.name)) } : {}) };
});

/* THE SUMMARY of a closed topic: written by its AI, asked at the closing, kept in its work folder as sujets/<name>/resume.md.
   This server files and shows it, never writes it. */
export const summaryFile = (work, name) => join(work, 'sujets', name, 'resume.md');
export const summaryAsk = (name) => `Topic ${name} is closed: write its summary, 10 lines at most, in /work/sujets/${name}/resume.md (the folder may need making).`;
export function readSummary(work, name) {
    if (!TOPIC_NAME.test(String(name))) throw new Refusal(400, 'A topic is a short name: letters, digits, . _ - (40 characters at most, no spaces).');
    try { const text = readFileSync(summaryFile(work, name), 'utf8').trim().split('\n').slice(0, 12).join('\n').slice(0, 2000); return text || null; } catch { return null; }
}

/* Is this name a closed topic? */
export const isClosed = (dir, name) => declared(dir).some((x) => x.name === name && x.closed === true);

/* The name of a message's topic: none (undefined) or a short plain one; anything else is refused. */
export function topicName(value) {
    if (value === undefined || value === null || value === '') return undefined;
    if (typeof value !== 'string' || !TOPIC_NAME.test(value)) throw new Refusal(400, 'A topic is a short name: letters, digits, . _ - (40 characters at most, no spaces).');
    return value;
}

/* Open one (its name, a mission), change its mission, close it or open it again; returns the list. */
export function changeTopic(dir, { name, mission, close = false, open = false } = {}, now = Date.now()) {
    const label = topicName(name);
    if (!label) throw new Refusal(400, 'Give the topic\'s name.');
    if (close === true && open === true) throw new Refusal(400, 'Close or open, not both.');
    const one = mission === undefined || mission === null ? undefined : String(mission).replace(/\s+/g, ' ').trim();
    if (one !== undefined && one.length > MISSION_MAX) throw new Refusal(400, `A mission is one sentence, ${MISSION_MAX} characters at most.`);
    const list = declared(dir);
    const known = list.find((x) => x.name === label);
    const closed = close === true ? true : open === true ? false : known?.closed === true;
    /* Dated when closed, as Parley's `topic --close` does; the date stays while it stays closed, and goes when it is opened again. */
    const closedAt = closed ? (known?.closed === true ? dateOf(known.closedAt) : undefined) ?? (close === true ? new Date(now).toISOString() : undefined) : undefined;
    const entry = { name: label, mission: one ?? known?.mission ?? '', ...(closed ? { closed: true } : {}), ...(closedAt ? { closedAt } : {}) };
    const next = known ? list.map((x) => (x.name === label ? entry : x)) : [...list, entry];
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, TOPICS_FILE), JSON.stringify(next));
    return topicsOf(dir, undefined, now);
}

/* FILED BY THE AI (25-12): Parley 0.17.129 and after let the AI file a message of the person under a topic (an event on
   the agent's side; the host hands the message with `topic` and `topicBy: 'ai'`, the words untouched). An older host
   reads such an event as an empty line: it is never written for it. */
export const RETAG_FROM = [0, 17, 129];
export function retagKnown(version) {
    const m = /^(\d+)\.(\d+)\.(\d+)/.exec(String(version ?? ''));
    if (!m) return false;
    for (let i = 0; i < 3; i += 1) { const d = Number(m[i + 1]) - RETAG_FROM[i]; if (d !== 0) return d > 0; }
    return true;
}
/* « Put back »: the person's own event, the last one wins: this message is in « All » again. */
export function putBack(dir, message, tags) {
    mkdirSync(dir, { recursive: true });
    /* With `tags` (26-12): the whole set it carries now ([] = none); an older reader only knows `topic`, the first. */
    const set = Array.isArray(tags) && tags.length ? { tags, topic: tags[0] } : Array.isArray(tags) ? { tags: [], topic: null } : { topic: null };
    appendFileSync(join(dir, 'from-agent.jsonl'), `${JSON.stringify({ id: randomUUID(), at: new Date().toISOString(), kind: 'retag', text: '', retag: message, ...set, by: 'person' })}\n`);
}
