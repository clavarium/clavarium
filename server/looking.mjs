/* THE FILE OPEN ON THE SCREEN, told to the AI with the message (preview context).
   The browser only hints { tab, path, page? }; this decides. One short line, never the content, and only for a
   folder this conversation is already given (its kept work folder, or a folder attached to it): a mail, another
   conversation's file, an absolute path or anything not verified gives no line. The line goes to Parley as the
   message's `about`: the AI reads it with the message, the person's own bubble does not show it. */
import { WORK_TAB } from './resources.mjs';

export const LOOKING_MAX = 100; /* Parley keeps 120 characters of an `about` label: the prefix and the name fit */
const PREFIX = 'Open on screen: ';
const oneLine = (text) => String(text).replace(/[\p{C}\p{Z}]+/gu, ' ').trim();

/* { label } for Parley's `about`, or undefined. */
export function lookingAbout(hint, { conversation, resources, workKept }) {
    if (!hint || typeof hint !== 'object' || Array.isArray(hint)) return undefined;
    const { tab, path, page } = hint;
    if (typeof tab !== 'string' || typeof path !== 'string' || !path || path.length > 2000) return undefined;
    if (/^[/\\]|^[A-Za-z]:|(^|[/\\])\.\.([/\\]|$)/.test(path)) return undefined;
    const allowed = tab === WORK_TAB ? workKept === true : Boolean(resources?.of?.(conversation)?.some((r) => r.name === tab));
    if (!allowed) return undefined;
    const named = oneLine(tab === WORK_TAB ? path : `${tab}/${path}`).slice(0, LOOKING_MAX);
    if (!named) return undefined;
    const at = Number.isInteger(page) && page > 0 && page < 100000 ? `, page ${page}` : '';
    return { label: `${PREFIX}${named}${at}` };
}
