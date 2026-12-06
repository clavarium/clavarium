/* A PAGE'S VERSION NUMBER (06-12, #453, the owner's choice « C »): written in the page itself, a tag nobody sees,
 *
 *     <meta name="version" content="7">
 *
 * so that it goes with the file wherever it is copied or downloaded. Annotepage files a request to the AI as
 * « corrected in version 7 », and moves it to the history once the page is at 7 or more.
 *
 *   - its AI raises it when it corrects a request (it says so in what it is told), and says that number;
 *   - this server raises it when a PERSON saves the page (Page mode, its blocks, a box copied or moved): one more than
 *     the page had, unless the person wrote a higher one themselves. It never rewrites a page after its AI wrote it:
 *     an AI that forgot is caught up at the next save of a person.
 *
 * A page without the tag is at version 0; its first save by a person writes it, at 1. */
const META = /<meta\b(?=[^>]*\bname\s*=\s*["']?version["']?[\s/>])[^>]*>/i;
const CONTENT = /\bcontent\s*=\s*(["']?)(\d{1,9})\1/i;

/* The page's number: 0 when it has none, or one that is not a whole number. */
export function pageVersion(html) {
    const tag = META.exec(String(html ?? ''));
    const n = tag ? CONTENT.exec(tag[0]) : null;
    return n ? Number(n[2]) : 0;
}

/* The page with its number set to `n`: the tag changed where it is, else written first in its <head> (or after
   <html>, or its doctype, or at its very start: a fragment). Nothing else of the page is touched. */
export function withVersion(html, n) {
    const text = String(html ?? '');
    const tag = `<meta name="version" content="${n}">`;
    const found = META.exec(text);
    if (found) return text.slice(0, found.index) + tag + text.slice(found.index + found[0].length);
    const head = /<head\b[^>]*>/i.exec(text) ?? /<html\b[^>]*>/i.exec(text) ?? /<!doctype\b[^>]*>/i.exec(text);
    return head ? text.slice(0, head.index + head[0].length) + tag + text.slice(head.index + head[0].length) : tag + text;
}

/* A person saved `after` over `before`: its number one more than before's, unless they wrote a higher one. */
export function savedByPerson(before, after) {
    const was = pageVersion(before);
    return pageVersion(after) > was ? after : withVersion(after, was + 1);
}
