/* CONNECTING AN ACCOUNT BY TOKEN: a mailbox, a calendar, an address book of a
 * Google or Microsoft account, reached live through Tether -- not copied into a
 * folder (that is the older mailbox.mjs, kept until this replaces it).
 *
 * THE TOKEN NEVER ENTERS A MACHINE. The person allows the account in their own
 * browser; the code comes back here; this server trades it for a long-lived
 * refresh token and keeps it as a HOST-ONLY secret (secrets.mjs): a secret that
 * cannot be attached to a conversation, so it is never delivered to a VM. The
 * agent is root in its machine, so a token in the machine would be a token lost;
 * instead the keeper reveals it to the connector alone, host-side, and acts on
 * the agent's behalf within the level and rules the person set.
 *
 * ONE ACCOUNT, ONE TOKEN, SEVERAL TARGETS. A consent for mail+calendar+contacts
 * yields a single refresh token; this makes one host-only secret and a Tether
 * target per kind, each naming that secret. Both providers borrow Thunderbird's
 * own open-source desktop client, verified for all three: Google over IMAP +
 * CalDAV/CardDAV, Microsoft over Microsoft Graph (mail, calendar and contacts).
 *
 * A CLASSIC ACCOUNT (OVH, Infomaniak, Nextcloud... any IMAP/SMTP + CalDAV/CardDAV + WebDAV host)
 * has no token: it signs in with its password. The password is kept the same way, a
 * host-only secret the keeper reveals to the connector alone; each kind is tried live
 * before anything is kept, so a wrong server or password is said at once.
 *
 * A CREATED TARGET IS GIVEN TO NO ONE. The person grants it per conversation, at
 * its own level, from the page (Assets > Access) -- like git: one mailbox, many
 * conversations, each its own rights.
 *
 * A NEXTCLOUD ACCOUNT (#521) is one sign-in for its files (WebDAV), calendar (CalDAV)
 * and contacts (CardDAV). Preferred: Nextcloud's Login Flow v2 -- this server asks the
 * Nextcloud for a login page and a poll token, the person signs in on that page in
 * their own browser, and this server (asked by the page every few seconds) polls with
 * the token until the Nextcloud hands it an app password. The poll token and the app
 * password never reach the browser. Fallback: the person types a user and an app
 * password. Either way the app password is kept as a classic one: host-only.
 *
 * MICROSOFT FILES (#521): OneDrive and SharePoint document libraries, on the same sign-in
 * as mail, calendar and contacts (Files.ReadWrite.All + Sites.ReadWrite.All). Which drive
 * is not known at sign-in, so the connection leaves a pick open here: the page lists what
 * the account reaches (its OneDrive, the sites' libraries), the person ticks some, and
 * each becomes a files target of Tether's graph connector, tried first. Tether's graph
 * connector takes a bearer token the host keeps fresh: its target names `msgraph:<the
 * refresh token's name>`, and the keeper's reveal (tethers.mjs) asks graphAccess() here,
 * which mints an access token from the host-only refresh token when the last one is near
 * its end. Neither token reaches the page or a log.
 *
 * GOOGLE DRIVE (#521), the same way: the Drive scope on the same sign-in as mail,
 * calendar and contacts; after it, My Drive and the shared drives the account reaches
 * are listed, each ticked one becomes a files target of Tether's gdrive connector,
 * tried first, its token minted here from the refresh token (`gdrive:<name>`).
 *
 * THE PERSON'S OWN APP (11-12): instead of Thunderbird's, a Google (or Microsoft)
 * client of their own -- its ID and secret typed in Connect. The ID is pinned on each
 * target like Thunderbird's; the secret is kept host-only beside the refresh token
 * (`<name>_APP`), named on the targets as their `secret`, so every refresh uses it.
 */
import { Refusal } from './conversations.mjs';
import { createHash } from 'node:crypto';
import { consentUrl, exchangeCode, extractCode, thunderbird, scopeFor, kindsGranted, refreshAccess, pkcePair, newState, PROVIDERS } from './oauth.mjs';

/* The loopback the provider sends the code back to; nothing listens there. The
   person's browser lands on a page that will not load, and they copy the whole
   address -- which carries the code -- back into Clavarium. The same address
   trades the code, so it must match what the borrowed client registered. Both
   borrowed Thunderbird clients (one for Google, one for Microsoft) registered the
   loopback on any 127.0.0.1 port, so one address serves both. */
const REDIRECT = 'http://127.0.0.1:47813/';
const redirectFor = () => REDIRECT;
const PENDING_MS = 10 * 60_000;
const PENDING_MAX = 20;

/* The kinds a provider can be connected for here, with the connector and the
   Tether kind each becomes, and whether the target needs the email address. */
const KIND = {
    mail: { connector: 'mail', kind: 'mail', title: 'Mail', needsUser: true },
    calendar: { connector: 'calendar', kind: 'calendar', title: 'Agenda', needsUser: true },
    contacts: { connector: 'contacts', kind: 'contacts', title: 'Contacts', needsUser: true },
    /* An online folder (#521): any WebDAV server -- ownCloud, kDrive, a host's, one's own. Classic accounts only. */
    files: { connector: 'webdav', kind: 'files', title: 'Files', needsUser: true },
};
/* What each provider's built-in (Thunderbird) client grants a refresh token for. */
const SUPPORTED = { google: ['mail', 'calendar', 'contacts', 'files'], microsoft: ['mail', 'calendar', 'contacts', 'files'] };
/* Microsoft Graph, where the drives are listed and the files read. */
const GRAPH = 'https://graph.microsoft.com/v1.0';
/* An access token is minted again this long before its end. */
const EARLY_MS = 2 * 60_000;
/* Sites looked at for their libraries, at most. */
const SITES_MAX = 60;
/* A pick of drives stays open this long after the sign-in. */
const PICK_MS = 20 * 60_000;
/* The secret name a Microsoft files target gives Tether: its access token, minted here from that refresh token. */
export const MSGRAPH = 'msgraph:';
/* The same for a Google Drive target (Tether's gdrive connector). */
export const GDRIVE = 'gdrive:';
/* Google Drive, where the drives are listed. */
const DRIVE_API = 'https://www.googleapis.com/drive/v3';
/* Shared drives listed, at most. */
const SHARED_MAX = 100;
/* An own app's client, as each provider writes its ID. */
const OWN_ID = { google: /^\d{4,}-[a-z0-9]{8,}\.apps\.googleusercontent\.com$/, microsoft: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i };
/* The client a sign-in uses: the person's own app when its ID is given, else Thunderbird's. */
function appFor(provider, { clientId, clientSecret } = {}) {
    const id = String(clientId ?? '').trim();
    if (!id) return { ...thunderbird(provider), own: false };
    if (!OWN_ID[provider]?.test(id)) throw new Refusal(400, `That is not a ${PROVIDERS[provider].label} client ID.`);
    const secret = String(clientSecret ?? '').trim();
    if (provider === 'google' && !secret) throw new Refusal(400, 'Your app needs its client secret too.');
    if (secret.length > 200 || /\s/.test(secret)) throw new Refusal(400, 'That client secret does not look right.');
    return { clientId: id, clientSecret: secret || null, own: true };
}

/* Servers of common classic hosts, by the address's domain (what ISPDB lacks: the
   calendar and contacts addresses). */
const CLASSIC = {
    'ovh.net': { imap: 'ssl0.ovh.net', smtp: 'ssl0.ovh.net' },
    'infomaniak.com': { imap: 'mail.infomaniak.com', smtp: 'mail.infomaniak.com', caldav: 'https://sync.infomaniak.com', carddav: 'https://sync.infomaniak.com' },
    'ik.me': { imap: 'mail.infomaniak.com', smtp: 'mail.infomaniak.com', caldav: 'https://sync.infomaniak.com', carddav: 'https://sync.infomaniak.com' },
    'fastmail.com': { imap: 'imap.fastmail.com', smtp: 'smtp.fastmail.com', caldav: 'https://caldav.fastmail.com', carddav: 'https://carddav.fastmail.com' },
};
/* A Nextcloud account: what each kind becomes, and where it is under the server. */
const NEXTCLOUD = {
    files: { connector: 'webdav', kind: 'files', title: 'Files', config: (base, login) => ({ url: `${base}/remote.php/dav/files/${encodeURIComponent(login)}`, user: login }) },
    calendar: { connector: 'calendar', kind: 'calendar', title: 'Agenda', config: (base, login) => ({ user: login, caldav: `${base}/remote.php/dav` }) },
    contacts: { connector: 'contacts', kind: 'contacts', title: 'Contacts', config: (base, login) => ({ user: login, carddav: `${base}/remote.php/dav` }) },
};
/* A Login Flow v2 token lives 20 minutes on the Nextcloud side. */
const FLOW_MS = 20 * 60_000;
/* What the Nextcloud shows in its list of devices and sessions. */
const FLOW_AGENT = 'Clavarium';
/* A connector's failure as a person reads it, the password never in it: no answer, refused (`refused`, when
   given), else the connector's own words. */
const plainWhy = (e, secret, refused = '') => {
    const said = String(e?.message ?? e).split(secret).join('…');
    if (/cannot reach|fetch failed|ENOTFOUND|ECONN|ETIMEDOUT|EAI_AGAIN|certificate/i.test(said)) return 'no answer from this server.';
    if (refused && /not authorized|401|403|refused the user/i.test(said)) return refused;
    return said.replace(/^.*?: /, '');
};
const emailOk = (s) => /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/.test(s);
/* A deterministic, valid secret name for an account's token: a short slug of the
   address plus a hash of it, so reconnecting the same account reuses the name
   (its value is replaced) and two different accounts never collide. */
function secretName(provider, user) {
    const slug = user.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 8).replace(/_+$/, '') || 'X';
    const hex = createHash('sha256').update(`${provider}:${user}`).digest('hex').slice(0, 6).toUpperCase();
    return `OAUTH_${provider.toUpperCase()}_${slug}_${hex}`;
}
/* A stable target id per account and kind. */
/* A Nextcloud at home (a private network, this machine) is allowed: it is the administrator who names it. What is never
   allowed, because it reaches what no server of ours should: the link-local range (where clouds keep their metadata),
   the "this host" range, an address of digits written in a disguise (a single number, hexadecimal, octal, short forms: the
   URL parser turns them into an address behind the typed text), and the names clouds give their metadata service. */
function reachable(raw, url) {
    const host = url.hostname.replace(/\.$/, '').toLowerCase();
    const octets = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
    if (octets) {
        const typed = /^[a-z][a-z0-9+.-]*:\/\/(?:[^/?#@]*@)?([^/?#:]*)/i.exec(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`)?.[1]?.replace(/\.$/, '').toLowerCase();
        if (typed !== host) return false;
        const [a, b] = [Number(octets[1]), Number(octets[2])];
        return a !== 0 && !(a === 169 && b === 254);
    }
    return !(/\.internal$/.test(host) || /(^|\.)metadata\./.test(host) || host.startsWith('metadata.'));
}
/* A Nextcloud server's address as typed (with or without https://, a sub-folder kept,
   a page of it pasted whole) down to its base: https only, no trailing slash. */
export function nextcloudBase(value) {
    const raw = String(value ?? '').trim();
    let u; try { u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`); } catch { u = null; }
    if (!u || u.protocol !== 'https:' || !u.hostname.includes('.') || u.username || u.password) throw new Refusal(400, 'The server is an https address, like https://cloud.example.com.');
    if (!reachable(raw, u)) throw new Refusal(400, 'That server address is not allowed.');
    const path = u.pathname.replace(/\/(index\.php|remote\.php|apps|login|ocs)(\/.*)?$/, '').replace(/\/+$/, '');
    return `${u.origin}${path}`;
}
/* ONE FOLDER, NOT THE WHOLE DRIVE (#521): the folder a files target may not leave (Tether's files connectors keep
   every path inside config.root), as typed -- "Shared/Clients/", "/Shared//Clients" -- down to "/Shared/Clients";
   nothing typed: the whole drive (null). A step up ("..") is refused, not resolved. */
export function folderRoot(value) {
    const raw = String(value ?? '').trim().replace(/\\/g, '/').replace(/^~(?=\/|$)/, '');
    const parts = raw.split('/').filter(Boolean);
    if (raw.length > 400 || parts.some((x) => x === '.' || x === '..' || /[\u0000-\u001f\u007f]/.test(x))) throw new Refusal(400, 'The folder is a path like /Shared/Clients.');
    return parts.length ? `/${parts.join('/')}` : null;
}
/* A target limited to a folder: its own id (the same account given twice, two folders, two targets), the folder in
   its title, config.root set. Without a folder, the target as it was. */
function inFolder(spec, root) {
    if (!root) return spec;
    return { ...spec, id: `${spec.id.slice(0, 53).replace(/-+$/, '')}-${createHash('sha256').update(root).digest('hex').slice(0, 6)}`, title: `${spec.title} · ${root}`, config: { ...spec.config, root } };
}
/* The name its person gave a folder: one line, 120 characters at most; none = the name made from the account. */
export function folderTitle(value) {
    const s = String(value ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (s.length > 120) throw new Refusal(400, 'That name is too long (120 characters at most).');
    return s;
}
/* A files probe that found no folder there, said plainly with the folder typed. */
const noFolder = (t, e) => t.config?.root && /no such folder|not a folder/i.test(String(e?.message ?? e)) ? new Refusal(400, `No such folder: ${t.config.root}`) : null;
/* A drive's target: the OneDrive by its account, a library by its title and a short hash of its id. */
const driveTargetId = (user, d) => d.kind === 'onedrive' ? targetId('files', 'microsoft', user)
    : d.kind === 'mydrive' ? targetId('files', 'google', user)
    : d.kind === 'shared' ? `${targetId('files', 'gdrive', d.title.replace(/^Shared drive · /, '')).slice(0, 52).replace(/-+$/, '')}-${createHash('sha256').update(d.id).digest('hex').slice(0, 6)}`
    : `${targetId('files', 'sharepoint', d.title.replace(/^SharePoint · /, '')).slice(0, 52).replace(/-+$/, '')}-${createHash('sha256').update(d.id).digest('hex').slice(0, 6)}`;
const targetId = (kind, provider, user) => `${kind}-${provider}-${user.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')}`.slice(0, 60);

export class Accounts {
    #secrets; #targets; #fetch; #pending = new Map(); #tokens = new Map(); #minting = new Map();

    /* `secrets`: the vault (set host-only, by name). `targets`: { put(spec) } onto
       the Tether store. `fetch`: injected for tests. */
    #probe;
    constructor({ secrets, targets, fetch = globalThis.fetch, probe = null }) {
        if (!secrets?.set) throw new Error('accounts needs the secret store');
        if (!targets?.put) throw new Error('accounts needs the Tether target store');
        this.#secrets = secrets; this.#targets = targets; this.#fetch = fetch; this.#probe = probe;
    }

    /* The servers of a classic address, as far as they can be known: a few common
       hosts, else the public Thunderbird database of mail providers (ISPDB). What
       is not known stays empty for the person to fill. */
    async lookup({ user } = {}) {
        const address = String(user ?? '').trim();
        if (!emailOk(address)) throw new Refusal(400, 'The account needs its email address.');
        const domain = address.split('@')[1].toLowerCase();
        const known = Object.entries(CLASSIC).find(([d]) => domain === d || domain.endsWith(`.${d}`))?.[1];
        const out = { imap: '', smtp: '', caldav: '', carddav: '', ...(known ?? {}) };
        if (!out.imap || !out.smtp) {
            try {
                const r = await this.#fetch(`https://autoconfig.thunderbird.net/v1.1/${encodeURIComponent(domain)}`);
                if (r.ok) {
                    const xml = await r.text();
                    const servers = (kind) => [...xml.matchAll(new RegExp(`<(incomingServer|outgoingServer) type="${kind}">([\\s\\S]*?)</\\1>`, 'g'))].map((m) => ({ host: /<hostname>([^<]+)</.exec(m[2])?.[1] ?? '', port: /<port>(\\d+)</.exec(m[2])?.[1] ?? '', socket: /<socketType>([^<]+)</.exec(m[2])?.[1] ?? '' }));
                    const imap = servers('imap').find((x) => x.socket === 'SSL') ?? null;
                    const smtp = servers('smtp').find((x) => x.socket === 'STARTTLS') ?? null;
                    if (!out.imap && imap?.host) out.imap = `${imap.host}${imap.port && imap.port !== '993' ? `:${imap.port}` : ''}`;
                    if (!out.smtp && smtp?.host) out.smtp = `${smtp.host}${smtp.port && smtp.port !== '587' ? `:${smtp.port}` : ''}`;
                }
            } catch { /* not known there: the person fills it */ }
        }
        return out;
    }

    /* Connect a classic account: its password kept host-only, a target per kind,
       each tried live first (nothing is kept if one fails). */
    async classic({ user, password, imap, smtp, caldav, carddav, webdav, folder, kinds } = {}) {
        const address = String(user ?? '').trim();
        const wanted = [...new Set((Array.isArray(kinds) && kinds.length ? kinds : ['mail']).map(String).filter((k) => KIND[k]))];
        if (!wanted.length) throw new Refusal(400, 'Choose at least mail, calendar, contacts or files.');
        /* A folder alone may sign in with a user name that is not an address (a WebDAV server's own). */
        const filesOnly = wanted.length === 1 && wanted[0] === 'files';
        if (filesOnly ? (!address || address.length > 190 || /\s/.test(address)) : !emailOk(address)) throw new Refusal(400, filesOnly ? 'The folder needs its user name.' : 'The account needs its email address.');
        const secret = String(password ?? '');
        if (!secret) throw new Refusal(400, 'The account needs its password.');
        const hostPort = (v, what, port) => {
            const m = /^([a-z0-9.-]+\.[a-z]{2,})(?::(\d{1,5}))?$/i.exec(String(v ?? '').trim());
            if (!m) throw new Refusal(400, `The ${what} server is a name like mail.example.com.`);
            return { host: m[1].toLowerCase(), port: Number(m[2] ?? port) };
        };
        const davUrl = (v, what) => {
            let u; try { u = new URL(/^https?:\/\//i.test(String(v ?? '').trim()) ? String(v).trim() : `https://${String(v ?? '').trim()}`); } catch { u = null; }
            if (!u || u.protocol !== 'https:' || !u.hostname.includes('.')) throw new Refusal(400, `The ${what} address is an https address, like https://dav.example.com.`);
            return u.href;
        };
        const name = secretName('classic', address);
        const root = wanted.includes('files') ? folderRoot(folder) : null;
        const specs = [];
        for (const k of wanted) {
            const config = { user: address };
            /* Its sending server too, unless none is given: then it reads, moves and flags, and refuses to send (02-11). */
            if (k === 'mail') { const i = hostPort(imap, 'mail (IMAP)', 993); Object.assign(config, { host: i.host, port: i.port }); if (String(smtp ?? '').trim()) { const o = hostPort(smtp, 'sending (SMTP)', 587); Object.assign(config, { smtpHost: o.host, smtpPort: o.port }); } }
            if (k === 'calendar') config.caldav = davUrl(caldav, 'calendar (CalDAV)');
            if (k === 'contacts') config.carddav = davUrl(carddav, 'contacts (CardDAV)');
            if (k === 'files') config.url = davUrl(webdav, 'files (WebDAV)').replace(/\/+$/, '');
            const spec = { id: targetId(k, 'classic', address), title: `${KIND[k].title} — ${address}`, kind: KIND[k].kind, connector: KIND[k].connector, config, secrets: { password: name } };
            specs.push(k === 'files' ? inFolder(spec, root) : spec);
        }
        if (this.#probe) for (const [i, t] of specs.entries()) {
            try { await this.#probe(t, secret); }
            catch (e) { throw noFolder(t, e) ?? new Refusal(400, `${KIND[wanted[i]].title}: ${plainWhy(e, secret)}`); }
        }
        this.#secrets.set({ name, value: secret, hostOnly: true });
        const made = specs.map((t) => { const saved = this.#targets.put(t); return { id: saved?.id ?? t.id, title: saved?.title ?? t.title, kind: t.kind }; });
        return { provider: 'classic', user: address, targets: made, authorized: wanted, denied: [] };
    }

    /* NEXTCLOUD, LOGIN FLOW V2: ask the server for its login page and a poll token. The
       page gets the login page and an id of ours; the token stays here. */
    async nextcloudStart({ server, kinds, folder, name } = {}) {
        const base = nextcloudBase(server);
        const wanted = this.#nextcloudKinds(kinds);
        const root = wanted.includes('files') ? folderRoot(folder) : null;
        this.#sweep();
        if (this.#pending.size >= PENDING_MAX) throw new Refusal(429, 'Too many connections in progress; try again shortly.');
        let r;
        try { r = await this.#fetch(`${base}/index.php/login/v2`, { method: 'POST', headers: { 'User-Agent': FLOW_AGENT, Accept: 'application/json' } }); }
        catch { throw new Refusal(502, `No server answered at ${base}.`); }
        let got = null;
        if (r.ok) { try { got = await r.json(); } catch { /* not a Nextcloud: said below */ } }
        const token = typeof got?.poll?.token === 'string' ? got.poll.token : '';
        let endpoint, login;
        try { endpoint = new URL(String(got?.poll?.endpoint ?? '')); login = new URL(String(got?.login ?? '')); } catch { endpoint = null; }
        if (!token || !endpoint || endpoint.protocol !== 'https:' || login.protocol !== 'https:') throw new Refusal(502, `No Nextcloud sign-in at ${base}. Use an app password.`);
        const id = newState();
        this.#pending.set(`nextcloud:${id}`, { nextcloud: true, base, endpoint: endpoint.href, token, kinds: wanted, root, title: folderTitle(name), at: Date.now() });
        return { id, login: login.href };
    }

    /* One poll of a Login Flow started above: { state: 'waiting' } until the person
       signed in and allowed, then the account is made as nextcloud() does. */
    async nextcloudPoll({ id } = {}) {
        this.#sweep();
        const key = `nextcloud:${String(id ?? '')}`;
        const p = this.#pending.get(key);
        if (!p) throw new Refusal(400, 'This sign-in has expired; start it again.');
        let r;
        try { r = await this.#fetch(p.endpoint, { method: 'POST', headers: { 'User-Agent': FLOW_AGENT, 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: `token=${encodeURIComponent(p.token)}` }); }
        catch { return { state: 'waiting' }; }
        if (r.status === 404) return { state: 'waiting' };
        if (!r.ok) return { state: 'waiting' };
        let got; try { got = await r.json(); } catch { got = null; }
        const login = typeof got?.loginName === 'string' ? got.loginName : '';
        const password = typeof got?.appPassword === 'string' ? got.appPassword : '';
        /* The token is used once: whatever happens next, this sign-in is over. */
        this.#pending.delete(key);
        if (!login || !password) throw new Refusal(502, 'The Nextcloud gave no app password; start again.');
        return { state: 'done', ...(await this.#nextcloudMake(p.base, login, password, p.kinds, p.root, p.title)) };
    }

    /* NEXTCLOUD, by hand: its user and an app password (Settings > Security). */
    async nextcloud({ server, user, password, kinds, folder, name } = {}) {
        const base = nextcloudBase(server);
        const login = String(user ?? '').trim();
        if (!login || login.length > 190 || /[\s/]/.test(login)) throw new Refusal(400, 'The account needs its user name.');
        const secret = String(password ?? '');
        if (!secret) throw new Refusal(400, 'The account needs its app password.');
        const wanted = this.#nextcloudKinds(kinds);
        return this.#nextcloudMake(base, login, secret, wanted, wanted.includes('files') ? folderRoot(folder) : null, folderTitle(name));
    }

    #nextcloudKinds(kinds) {
        const wanted = (Array.isArray(kinds) && kinds.length ? kinds : Object.keys(NEXTCLOUD)).map(String).filter((k) => NEXTCLOUD[k]);
        if (!wanted.length) throw new Refusal(400, 'Choose at least files, calendar or contacts.');
        return [...new Set(wanted)];
    }

    /* Each kind tried live with the app password first (nothing is kept if one fails),
       then the password kept host-only and a target per kind, all naming it. */
    async #nextcloudMake(base, login, password, kinds, root = null, title = '') {
        const account = `${login}@${new URL(base).host}`;
        const name = secretName('nextcloud', `${login}@${base}`);
        const specs = kinds.map((k) => { const spec = { id: targetId(k, 'nextcloud', account), title: `${NEXTCLOUD[k].title} — ${account} (Nextcloud)`, kind: NEXTCLOUD[k].kind, connector: NEXTCLOUD[k].connector,
            config: NEXTCLOUD[k].config(base, login), secrets: { password: name } }; return k === 'files' ? { ...inFolder(spec, root), ...(title ? { title } : {}) } : spec; });
        if (this.#probe) for (const [i, t] of specs.entries()) {
            try { await this.#probe(t, password); }
            catch (e) { throw noFolder(t, e) ?? new Refusal(400, `${NEXTCLOUD[kinds[i]].title}: ${plainWhy(e, password, 'wrong user or app password.')}`); }
        }
        this.#secrets.set({ name, value: password, hostOnly: true });
        const made = specs.map((t) => { const saved = this.#targets.put(t); return { id: saved?.id ?? t.id, title: saved?.title ?? t.title, kind: t.kind }; });
        return { provider: 'nextcloud', user: account, targets: made, authorized: kinds, denied: [] };
    }

    /* Which kinds may be connected, per provider, for the page to offer. */
    supported() { return { ...SUPPORTED }; }

    /* Start a connection: build the provider's consent page for the kinds asked,
       and keep the state and PKCE verifier until the person pastes the address. */
    consent({ provider, user, kinds, clientId, clientSecret } = {}) {
        const prov = String(provider ?? '');
        if (!PROVIDERS[prov] || !SUPPORTED[prov]) throw new Refusal(400, 'Choose Google or Microsoft.');
        const address = String(user ?? '').trim();
        if (!emailOk(address)) throw new Refusal(400, 'The account needs its email address.');
        const wanted = (Array.isArray(kinds) && kinds.length ? kinds : ['mail']).map(String);
        const chosen = SUPPORTED[prov].filter((k) => wanted.includes(k));
        if (!chosen.length) throw new Refusal(400, `${PROVIDERS[prov].label} can be connected here for: ${SUPPORTED[prov].join(', ')}.`);
        this.#sweep();
        if (this.#pending.size >= PENDING_MAX) throw new Refusal(429, 'Too many connections in progress; try again shortly.');
        const app = appFor(prov, { clientId, clientSecret });
        const state = newState();
        const { verifier, challenge } = pkcePair();
        const url = consentUrl(prov, { clientId: app.clientId, redirectUri: redirectFor(prov), scope: scopeFor(prov, chosen), state, codeChallenge: challenge, loginHint: address });
        this.#pending.set(state, { provider: prov, user: address, kinds: chosen, verifier, app, at: Date.now() });
        return { url };
    }

    /* Finish it: from the pasted address read the code, trade it for a refresh
       token, keep the token host-side, and make a Tether target per kind. */
    async connect({ redirected } = {}) {
        this.#sweep();
        let state;
        try { state = new URL(String(redirected ?? '').trim()).searchParams.get('state'); } catch { throw new Refusal(400, 'Paste the whole address from the bar, after you allow.'); }
        const p = state && this.#pending.get(state);
        if (!p || p.nextcloud || p.filesPick) throw new Refusal(400, 'This connection has expired or was already used; start it again.');
        this.#pending.delete(state);
        let code;
        try { code = extractCode(redirected, { state }); } catch (e) { throw new Refusal(400, e.message); }
        const { clientId, clientSecret, own } = p.app ?? { ...thunderbird(p.provider), own: false };
        let refreshToken, grantedScope, accessToken, expiresAt;
        try { ({ refreshToken, scope: grantedScope, accessToken, expiresAt } = await exchangeCode(p.provider, { clientId, clientSecret, redirectUri: redirectFor(p.provider), code, codeVerifier: p.verifier, fetch: this.#fetch })); }
        catch (e) { throw new Refusal(502, `The connection could not be completed: ${e.message}`); }
        if (!refreshToken) throw new Refusal(502, 'The account returned no lasting token; allow offline access and try again.');
        /* What was actually allowed. A provider may grant fewer kinds than asked
           (the person unticks one); the token's scope says so, so we make a target
           only for a kind that was really granted, and tell the caller which were
           denied -- no guessing. If the scope is unreadable (matched nothing) we
           trust what was asked, as before. */
        const matched = kindsGranted(p.provider, grantedScope);
        const useScope = matched.length > 0;
        const authorized = useScope ? p.kinds.filter((k) => matched.includes(k)) : p.kinds;
        const denied = useScope ? p.kinds.filter((k) => !matched.includes(k)) : [];
        /* The token is kept host-only: it can never be attached to a conversation,
           so it is never delivered to a machine -- the keeper reveals it by name. */
        const name = secretName(p.provider, p.user);
        this.#secrets.set({ name, value: refreshToken, hostOnly: true });
        /* An own app's secret, host-only beside the token; Thunderbird's again: the old one dropped. */
        const appSecret = own && clientSecret ? `${name}_APP` : null;
        if (appSecret) this.#secrets.set({ name: appSecret, value: clientSecret, hostOnly: true });
        else { try { this.#secrets.remove(`${name}_APP`); } catch { /* none was kept */ } }
        this.#tokens.delete(name);
        const label = PROVIDERS[p.provider].label;
        const made = [];
        for (const k of authorized) {
            /* Files: no target yet -- the drives are picked next (pickDrives). */
            if (k === 'files') continue;
            const spec = KIND[k];
            /* Pin the client that minted the token onto the target, so the keeper
               refreshes with the same one -- a refresh token is bound to its client,
               and this keeps a target working even if the built-in default later
               moves (the connector prefers config.clientId over its own default). */
            const config = { provider: p.provider, clientId, authorizedKinds: authorized };
            if (spec.needsUser) config.user = p.user;
            const target = this.#targets.put({
                id: targetId(k, p.provider, p.user),
                title: `${spec.title} — ${p.user} (${label})`,
                kind: spec.kind, connector: spec.connector, config, secrets: { refresh: name, ...(appSecret ? { secret: appSecret } : {}) },
            });
            made.push({ id: target?.id ?? targetId(k, p.provider, p.user), title: target?.title, kind: spec.kind });
        }
        /* The account's other targets (a drive picked before, a kind not asked this time) refresh with this client now. */
        for (const t of (this.#targets.all?.() ?? []).filter((x) => x.secrets?.refresh === name && !made.some((m) => m.id === x.id))) {
            const { secret: _old, ...rest } = t.secrets ?? {};
            this.#targets.put({ ...t, config: { ...t.config, clientId }, secrets: { ...rest, ...(appSecret ? { secret: appSecret } : {}) } });
        }
        let files = null;
        if (authorized.includes('files')) {
            files = newState();
            /* The access token just given lists the drives: no refresh for that. */
            if (accessToken) this.#tokens.set(name, { value: accessToken, exp: expiresAt });
            this.#pending.set(`files:${files}`, { filesPick: true, provider: p.provider, user: p.user, refresh: name, clientId, appSecret, authorized, at: Date.now() });
        }
        return { provider: p.provider, user: p.user, targets: made, authorized, denied, ...(files ? { files } : {}) };
    }

    /* THE FILES OF AN ACCOUNT ALREADY CONNECTED (Assets > New folder): a new pick, opened from one of its targets, so the
       drives are listed and ticked without a second sign-in. An account connected before files says to sign in again. */
    async filesOf({ id } = {}) {
        this.#sweep();
        const t = (this.#targets.all?.() ?? []).find((x) => x.id === String(id ?? ''));
        if (!t) throw new Refusal(404, 'No such connexion.');
        const provider = t.config?.provider;
        if (!['google', 'microsoft'].includes(provider) || !t.secrets?.refresh) throw new Refusal(400, 'This connexion is not an account.');
        const all = (this.#targets.all?.() ?? []).filter((x) => x.secrets?.refresh === t.secrets.refresh);
        const authorized = all.map((x) => x.config?.authorizedKinds).find((k) => Array.isArray(k) && k.includes('files'));
        if (!authorized) throw new Refusal(409, 'Files: sign in again to add them.');
        const user = t.config?.user ?? all.find((x) => x.config?.user)?.config.user;
        if (!user) throw new Refusal(400, 'This connexion is not an account.');
        if (this.#pending.size >= PENDING_MAX) throw new Refusal(429, 'Too many connections in progress; try again shortly.');
        const files = newState();
        this.#pending.set(`files:${files}`, { filesPick: true, provider, user, refresh: t.secrets.refresh, clientId: t.config?.clientId, appSecret: t.secrets?.secret, authorized, at: Date.now() });
        return { provider, user, files };
    }

    /* MICROSOFT FILES, after the sign-in: what the account reaches -- its OneDrive, then each SharePoint site's
       document libraries (the sites found by a search, and those it follows). The page gets titles and drive ids,
       never a token; the list is kept with the pick, and only a drive of it may be made a target. */
    async drives({ pick } = {}) {
        const p = this.#pick(pick);
        if (p.provider === 'google') return this.#googleDrives(p);
        const token = await this.#mint(p.refresh, p);
        const get = async (path) => {
            let r;
            try { r = await this.#fetch(`${GRAPH}${path}`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } }); }
            catch { throw new Refusal(502, 'No answer from Microsoft; try again.'); }
            if (r.status === 401 || r.status === 403) return { refused: true };
            if (!r.ok) return null;
            try { return await r.json(); } catch { return null; }
        };
        const out = [];
        const me = await get('/me/drive?$select=id,name,driveType');
        if (me?.refused) throw new Refusal(403, 'Files are not allowed for this account; sign in again and allow them.');
        if (me?.id) out.push({ id: String(me.id), title: `OneDrive — ${p.user}`, kind: 'onedrive' });
        /* SharePoint: a personal account has none, and an account may not search -- then only what it follows. */
        const sites = new Map();
        for (const path of ['/sites?search=*&$select=id,displayName,name&$top=50', '/me/followedSites?$select=id,displayName,name']) {
            const got = await get(path);
            for (const s of Array.isArray(got?.value) ? got.value : []) if (s?.id && sites.size < SITES_MAX && !sites.has(s.id)) sites.set(String(s.id), String(s.displayName || s.name || 'Site'));
        }
        const libs = await Promise.all([...sites].map(async ([id, site]) => {
            const got = await get(`/sites/${encodeURIComponent(id)}/drives?$select=id,name,driveType`);
            return (Array.isArray(got?.value) ? got.value : []).filter((d) => d?.id && (!d.driveType || d.driveType === 'documentLibrary'))
                .map((d) => ({ id: String(d.id), title: `SharePoint · ${site} · ${String(d.name || 'Documents')}`, kind: 'sharepoint' }));
        }));
        for (const d of libs.flat()) if (!out.some((x) => x.id === d.id)) out.push(d);
        p.drives = out;
        return { user: p.user, drives: out };
    }

    /* GOOGLE DRIVE, after the sign-in: My Drive, then the shared drives the account is a member of (drives.list,
       a few pages at most, only their ids and names). */
    async #googleDrives(p) {
        const token = await this.#mint(p.refresh, p);
        const get = async (path) => {
            let r;
            try { r = await this.#fetch(`${DRIVE_API}${path}`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } }); }
            catch { throw new Refusal(502, 'No answer from Google; try again.'); }
            if (r.status === 401 || r.status === 403) {
                let reason = ''; try { reason = JSON.stringify((await r.json())?.error ?? ''); } catch { /* none */ }
                return { refused: true, off: /accessNotConfigured|SERVICE_DISABLED/.test(reason) };
            }
            if (!r.ok) return null;
            try { return await r.json(); } catch { return null; }
        };
        const me = await get('/about?fields=user(emailAddress)');
        if (me?.off) throw new Refusal(403, 'Turn on the Google Drive API in your Google app, then try again.');
        if (me?.refused) throw new Refusal(403, 'Files are not allowed for this account; sign in again and allow them.');
        if (!me) throw new Refusal(502, 'Google Drive did not answer; try again.');
        const out = [{ id: 'mydrive', title: `Google Drive — ${p.user}`, kind: 'mydrive' }];
        let pageToken = '';
        for (let page = 0; page < 3 && out.length <= SHARED_MAX; page++) {
            const got = await get(`/drives?pageSize=100&fields=nextPageToken,drives(id,name)${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`);
            for (const d of Array.isArray(got?.drives) ? got.drives : []) if (d?.id && out.length <= SHARED_MAX && !out.some((x) => x.id === String(d.id))) out.push({ id: String(d.id), title: `Shared drive · ${String(d.name || 'Drive')}`, kind: 'shared' });
            pageToken = typeof got?.nextPageToken === 'string' ? got.nextPageToken : '';
            if (!pageToken) break;
        }
        p.drives = out;
        return { user: p.user, drives: out };
    }

    /* The drives ticked, each tried (its root listed) before anything is kept, then a files target each: Tether's
       graph (Microsoft) or gdrive (Google) connector, its token minted here at each use (filesAccess). Nothing is
       kept if one fails. */
    async pickDrives({ pick, drives, folders } = {}) {
        const p = this.#pick(pick);
        const listed = Array.isArray(p.drives) ? p.drives : [];
        const wanted = (Array.isArray(drives) ? drives : []).map(String);
        const chosen = listed.filter((d) => wanted.includes(d.id));
        if (!chosen.length) throw new Refusal(400, 'Choose at least one.');
        const google = p.provider === 'google';
        /* A folder per drive, when one is typed for it (#521): { driveId: '/Shared/Clients' }. */
        const roots = new Map(chosen.map((d) => [d.id, folderRoot(folders && typeof folders === 'object' ? folders[d.id] : '')]));
        const specs = chosen.map((d) => inFolder({
            id: driveTargetId(p.user, d),
            title: d.title, kind: 'files', connector: google ? 'gdrive' : 'graph',
            config: { provider: p.provider, clientId: p.clientId, user: p.user, ...(d.kind === 'mydrive' ? {} : { drive: d.id }), authorizedKinds: p.authorized },
            secrets: { token: `${google ? GDRIVE : MSGRAPH}${p.refresh}`, refresh: p.refresh, ...(p.appSecret ? { secret: p.appSecret } : {}) },
        }, roots.get(d.id)));
        if (this.#probe) {
            const token = await this.#mint(p.refresh, p);
            for (const t of specs) {
                try { await this.#probe(t, token); }
                catch (e) { throw noFolder(t, e) ?? new Refusal(400, `${t.title}: ${plainWhy(e, token, 'not allowed.')}`); }
            }
        }
        const made = specs.map((t) => { const saved = this.#targets.put(t); return { id: saved?.id ?? t.id, title: saved?.title ?? t.title, kind: t.kind }; });
        this.#pending.delete(`files:${String(pick)}`);
        return { provider: p.provider, user: p.user, targets: made, authorized: ['files'], denied: [] };
    }

    /* THE KEEPER'S REVEAL (tethers.mjs) for a files target of Microsoft (`msgraph:`) or Google Drive (`gdrive:`):
       an access token minted from the account's host-only refresh token, again when near its end or at once when
       asked (`fresh`); undefined for any other name (revealed as it is). */
    async filesAccess(name, { fresh = false } = {}) {
        const n = String(name);
        const provider = n.startsWith(MSGRAPH) ? 'microsoft' : n.startsWith(GDRIVE) ? 'google' : null;
        if (!provider) return undefined;
        const refresh = n.slice((provider === 'microsoft' ? MSGRAPH : GDRIVE).length);
        const t = (this.#targets.all?.() ?? []).find((x) => x.secrets?.refresh === refresh && x.config?.provider === provider);
        if (!t) throw new Error('this account is no longer connected');
        try { return await this.#mint(refresh, { provider, clientId: t.config?.clientId, appSecret: t.secrets?.secret }, { fresh }); }
        catch { throw new Error('the account must be signed in again'); }
    }
    /* The name it had for Microsoft alone (#521 step 2). */
    graphAccess(name, opts) { return this.filesAccess(name, opts); }

    #pick(pick) {
        this.#sweep();
        const p = this.#pending.get(`files:${String(pick ?? '')}`);
        if (!p) throw new Refusal(400, 'This sign-in has expired; sign in again.');
        return p;
    }

    /* An access token from a refresh token kept by name (`app`: its provider, the client pinned, an own app's secret
       by name): cached until near its end, one refresh at a time, a rotated refresh token kept in its place. */
    async #mint(refreshName, app, { fresh = false } = {}) {
        const cached = this.#tokens.get(refreshName);
        if (!fresh && cached && cached.exp - EARLY_MS > Date.now()) return cached.value;
        let running = this.#minting.get(refreshName);
        if (!running) {
            running = (async () => {
                try {
                    const refreshToken = this.#secrets.reveal(refreshName);
                    if (!refreshToken) throw new Refusal(404, 'The account token is gone; connect it again.');
                    let got;
                    const provider = app.provider ?? 'microsoft';
                    const clientId = app.clientId || thunderbird(provider).clientId;
                    const clientSecret = app.appSecret ? this.#secrets.reveal(app.appSecret) : thunderbird(provider).clientSecret;
                    try { got = await refreshAccess(provider, { clientId, clientSecret, refreshToken, fetch: this.#fetch }); }
                    catch { throw new Refusal(502, `${PROVIDERS[provider].label} refused the account; sign in again.`); }
                    if (got.refreshToken && got.refreshToken !== refreshToken) this.#secrets.set({ name: refreshName, value: got.refreshToken, hostOnly: true });
                    this.#tokens.set(refreshName, { value: got.accessToken, exp: got.expiresAt });
                    return got.accessToken;
                } finally { this.#minting.delete(refreshName); }
            })();
            this.#minting.set(refreshName, running);
        }
        return running;
    }

    /* Check, live, what a connected account is really authorized for right now --
       not only at connection. A refresh host-side (the token never leaves the
       server) reads the token's current scopes, so the page can say "mail yes,
       calendar no" at any time and reflect a permission removed since. Records the
       result on every target of the account, so it shows without another check. */
    async verify({ id } = {}) {
        const all = this.#targets.all?.() ?? [];
        const target = all.find((t) => t.id === id);
        if (!target) throw new Refusal(404, 'No such connexion.');
        const provider = target.config?.provider;
        if (!PROVIDERS[provider]) throw new Refusal(400, 'This connexion is not an account.');
        const secretRef = target.secrets?.refresh;
        const refreshToken = secretRef && this.#secrets.reveal(secretRef);
        if (!refreshToken) throw new Refusal(404, 'The account token is gone; connect it again.');
        const def = thunderbird(provider);
        const clientId = target.config?.clientId || def.clientId;
        const clientSecret = target.secrets?.secret ? this.#secrets.reveal(target.secrets.secret) : def.clientSecret;
        let scope, fresh;
        try { ({ scope, refreshToken: fresh } = await refreshAccess(provider, { clientId, clientSecret, refreshToken, fetch: this.#fetch })); }
        catch (e) { throw new Refusal(502, `The account could not be checked: ${e.message}`); }
        /* Keep the token current if the provider rotated it on the refresh. */
        if (fresh && fresh !== refreshToken) { this.#secrets.set({ name: secretRef, value: fresh, hostOnly: true }); this.#tokens.delete(secretRef); }
        const authorized = kindsGranted(provider, scope);
        for (const t of all.filter((x) => x.secrets?.refresh === secretRef)) this.#targets.put({ ...t, config: { ...t.config, authorizedKinds: authorized } });
        return { id, provider, all: SUPPORTED[provider], authorized };
    }

    #sweep() { const now = Date.now(); for (const [k, v] of this.#pending) if (now - v.at > (v.nextcloud ? FLOW_MS : v.filesPick ? PICK_MS : PENDING_MS)) this.#pending.delete(k); }
}
