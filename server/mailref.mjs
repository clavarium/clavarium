/* A MAIL CITED BY ITS REFERENCE (06-11), opened in the page's mail viewer -- the one .eml files open in
 * (web/mail-view.js, showMail in app.js): one reader, never a second one.
 *
 *   mail:TARGET/MESSAGE-ID[?in=FOLDER&uid=N]      Tether's reference (clavarium-tether/verbs): the
 *                                                 mailbox target, the mail's own Message-ID, hints
 *
 *   GET .../mail/open?ref=     the mail's bytes (message/rfc822), read through Tether (mail.open) at the
 *                              moment it is opened: never before, never kept here, on disk or elsewhere
 *   GET .../mail/page?ref=     the same mail as a page with its remote pictures (files.mjs mailPage, the
 *                              .eml's own code and headers), only when the reader asks for them
 *
 * WHO MAY OPEN IT: whoever may read that mailbox -- the owner always; a member with the Read right on it
 * (asked of the one decision, access.mjs). Anyone else is told it is not theirs
 * to open, and nothing is read. The read is that person's in Tether's journal, never an agent's, and is
 * never asked of anyone.
 *
 * An OLD REFERENCE (a bare uid a card kept before references existed) opens only where it can be read
 * without guessing: the one mailbox its conversation was given, its inbox. Else (16-12) it is looked for by its
 * subject -- the chip's text -- in the inboxes this person may read, its conversation's first: opened when ONE mail
 * has that very subject (or, of several, one has its uid too). Else it says so, and the page offers to ask the AI. */
import { readMailRef } from 'clavarium-tether/verbs';
import { Refusal } from './conversations.mjs';
import { mailPage, mailName, MAIL_MAX } from './files.mjs';

const refused = (status, kind, message) => Object.assign(new Refusal(status, message), { kind });
const OLD_REF = /^[A-Za-z0-9_=+/-]{1,1024}$/;
export const isMailRef = (text) => readMailRef(text) !== null;

/* The mail of a reference, read now: { bytes, box, folder, ref, cut }. `may(target)`: this person reads that
   mailbox. `who`: { id, name }, said in Tether's journal. `of`: the conversation an old reference was kept by. */
export async function openMail(tethers, given, { who, may, of = '', subject = '' }) {
    if (!tethers) throw refused(503, 'unreachable', 'Mailboxes are not reached from this server.');
    const text = String(given ?? '').trim();
    const ref = readMailRef(text);
    if (!ref) return oldRef(tethers, text, { who, may, of, subject });
    const target = tethers.store().target(ref.target);
    if (!target || target.kind !== 'mail') throw refused(404, 'gone', 'This mailbox is no longer here.');
    if (!may(target)) throw refused(403, 'not-yours', 'This mailbox is not yours to open.');
    const got = await tethers.read('mail.open', { ref: text }, who);
    if (!got.ok) {
        if (got.code === 'gone') throw refused(410, 'gone', 'This mail is no longer in the mailbox.');
        throw refused(502, 'unreachable', `${target.title} cannot be reached: ${got.text}`);
    }
    return { bytes: got.data.raw, box: target.title, folder: got.data.folder ?? '', ref: got.data.ref || text, cut: got.data.cut === true };
}
const OLD_SEARCHED = 6;
const sameSubject = (a, b) => String(a ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase() === String(b ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
async function oldRef(tethers, text, { who, may, of, subject }) {
    const old = () => refused(409, 'old-ref', 'Cited before mails had a fixed address. It is no longer found on its own.');
    if (!OLD_REF.test(text)) throw old();
    const all = tethers.store().targets().filter((t) => t.kind === 'mail');
    const its = of ? all.filter((t) => t.grants?.[`conversation:${of}`]) : [];
    if (its.length === 1) {
        const [target] = its;
        if (!may(target)) throw refused(403, 'not-yours', 'This mailbox is not yours to open.');
        const got = await tethers.read('mail.source', { target: target.id, uid: text }, who);
        /* Its uid there, and (when the chip says it) its subject too: else another mail of that number. */
        if (got.ok) {
            const raw = String(got.text).replace(/\n\n\(Large message — [^)]*\)$/, '');
            const said = /^Subject:[ \t]*(.*(?:\r?\n[ \t].*)*)/im.exec(raw.split(/\r?\n\r?\n/)[0])?.[1]?.replace(/\r?\n[ \t]+/g, ' ');
            if (!subject || said === undefined || sameSubject(said, subject) || /=\?/.test(said)) return { bytes: Buffer.from(raw, 'utf8'), box: target.title, folder: '', ref: text, cut: raw.length !== String(got.text).length };
        }
    }
    /* By its subject, in the inboxes this person may read: its conversation's first; never one it may not. */
    const wanted = String(subject ?? '').replace(/\s+/g, ' ').trim().slice(0, 400);
    if (!wanted) throw old();
    const readable = [...its, ...all.filter((t) => !its.includes(t))].filter((t) => may(t)).slice(0, OLD_SEARCHED);
    for (const group of [readable.filter((t) => its.includes(t)), readable.filter((t) => !its.includes(t))]) {
        const found = [];
        for (const target of group) {
            const got = await tethers.read('mail.search', { target: target.id, text: wanted }, who);
            if (!got.ok) continue;
            for (const m of got.data?.data?.messages ?? got.data?.messages ?? [])   /* (the connector's data, under the read's) */
                if (m?.ref && sameSubject(m.subject, wanted)) found.push(m);
        }
        const one = found.length === 1 ? found[0] : found.filter((m) => String(m.id) === text).length === 1 ? found.find((m) => String(m.id) === text) : null;
        if (one) return openMail(tethers, one.ref, { who, may });
        if (found.length) throw old();
    }
    throw old();
}

/* The two routes (api.mjs). `route`:
   '/mail/open' or '/mail/page'. `offline`: the conversation shown is cut off (no remote pictures, as for an
   .eml). Returns true when answered. */
export async function mailRoute(route, query, response, { tethers, headers, who, may, offline = false, of = '' }) {
    /* (An old reference: the chip's text, its subject, to find it by.) */
    const subject = String(query.get('s') ?? '').slice(0, 400);
    if (route !== '/mail/open' && route !== '/mail/page') return false;
    if (route === '/mail/page' && offline) throw new Refusal(403, 'This conversation is offline: remote pictures stay blocked.');
    const opened = await openMail(tethers, query.get('ref'), { who, may, of, subject });
    if (opened.bytes.length > MAIL_MAX) throw refused(413, 'too-large', 'This mail is too large to be shown here.');
    const bytes = new Uint8Array(opened.bytes.buffer, opened.bytes.byteOffset, opened.bytes.byteLength);
    if (route === '/mail/page') {
        const shown = mailPage(bytes);
        response.writeHead(200, shown.headers);
        response.end(shown.body);
        return true;
    }
    /* Its bytes, as a file to download too; where it was found, said beside them. */
    response.writeHead(200, {
        ...headers, 'content-type': 'message/rfc822', 'content-length': opened.bytes.length,
        'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(mailName(bytes))}`,
        'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
        'x-mail-box': encodeURIComponent(opened.box), 'x-mail-folder': encodeURIComponent(opened.folder),
        'x-mail-ref': encodeURIComponent(opened.ref), ...(opened.cut ? { 'x-mail-cut': '1' } : {}),
    });
    response.end(opened.bytes);
    return true;
}
