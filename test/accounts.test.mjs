import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Vault } from '../server/vault.mjs';
import { Secrets } from '../server/secrets.mjs';
import { Store } from '../server/store.mjs';
import { Grants } from '../server/grants.mjs';
import { Vms } from '../server/vm.mjs';
import { Accounts, folderRoot } from '../server/accounts.mjs';

/* A real vault + secret store, a tiny in-memory Tether target store, and a fetch
   that answers the token exchange with a refresh token. */
function bench(t, { token = 'refresh-abc-123', tokenCalls } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-acc-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const vms = new Vms(async () => ({ code: 0, stdout: '', stderr: '' }), ['vmm']);
    const secrets = new Secrets({ store: new Store(join(dir, 'secrets.json')), vault: new Vault(join(dir, 'vault.key')), vms, grants: new Grants() });
    const made = new Map();
    const targets = { put: (spec) => { made.set(spec.id, structuredClone(spec)); return structuredClone(spec); }, all: () => [...made.values()] };
    const fetch = async () => {
        tokenCalls?.push(true);
        return { ok: true, status: 200, json: async () => ({ access_token: 'at', refresh_token: token === null ? undefined : token, expires_in: 3600, scope: 'x' }) };
    };
    return { dir, secrets, targets, made, accounts: new Accounts({ secrets, targets, fetch }) };
}

/* Drive a consent through to the pasted redirect: returns the connect() result. */
async function connect(accounts, { provider, user, kinds }) {
    const { url } = accounts.consent({ provider, user, kinds });
    const state = new URL(url).searchParams.get('state');
    return accounts.connect({ redirected: `http://127.0.0.1:47813/?code=the-code&state=${state}` });
}

test('consent builds the provider page with the scopes for the kinds asked, and keeps a state', (t) => {
    const b = bench(t);
    const { url } = b.accounts.consent({ provider: 'google', user: 'alice@example.com', kinds: ['mail', 'calendar', 'contacts'] });
    const u = new URL(url);
    assert.equal(u.origin + u.pathname, 'https://accounts.google.com/o/oauth2/auth');
    const scope = u.searchParams.get('scope');
    assert.ok(scope.includes('https://mail.google.com/'), 'mail scope');
    assert.ok(scope.includes('/auth/calendar'), 'calendar scope');
    assert.ok(scope.includes('/auth/carddav'), 'contacts scope');
    assert.ok(u.searchParams.get('state'), 'a state ties the consent to its reply');
    assert.equal(u.searchParams.get('login_hint'), 'alice@example.com');
    assert.equal(u.searchParams.get('access_type'), 'offline', 'offline, so a refresh token comes back');
});

test('both providers consent on the same copy-pastable loopback redirect', (t) => {
    const b = bench(t);
    const g = new URL(b.accounts.consent({ provider: 'google', user: 'a@example.com', kinds: ['mail'] }).url);
    assert.match(g.searchParams.get('redirect_uri'), /^http:\/\/127\.0\.0\.1:47813\//);
    const m = new URL(b.accounts.consent({ provider: 'microsoft', user: 'a@example.com', kinds: ['mail'] }).url);
    assert.match(m.searchParams.get('redirect_uri'), /^http:\/\/127\.0\.0\.1:47813\//);
});

test('a Google connect keeps the token host-only and makes one target per kind, all naming it', async (t) => {
    const calls = [];
    const b = bench(t, { tokenCalls: calls });
    const res = await connect(b.accounts, { provider: 'google', user: 'alice@example.com', kinds: ['mail', 'calendar', 'contacts'] });
    assert.equal(calls.length, 1, 'the code was traded once');
    assert.deepEqual(res.targets.map((x) => x.kind).sort(), ['calendar', 'contacts', 'mail']);
    /* One host-only secret, named by each target, holding the refresh token. */
    const secretRow = b.secrets.list({ held: true }).find((s) => s.hostOnly);
    assert.ok(secretRow, 'a host-only secret was created');
    assert.equal(b.secrets.reveal(secretRow.name), 'refresh-abc-123', 'the token is kept, revealed host-side');
    for (const t2 of b.made.values()) assert.equal(t2.secrets.refresh, secretRow.name, 'every target names that one secret');
    /* It can never reach a machine. */
    assert.throws(() => b.secrets.attach('alpha', secretRow.name, true), /held by the server/);
    /* The mail target carries the address; calendar does not need it. */
    const mail = [...b.made.values()].find((x) => x.kind === 'mail');
    assert.equal(mail.config.user, 'alice@example.com');
    assert.equal(mail.config.provider, 'google');
    /* The minting client is pinned on every target, so refresh uses the same one. */
    for (const t2 of b.made.values()) assert.ok(t2.config.clientId, 'the client id is pinned on the target');
    /* Calendar carries the address too now: Google CalDAV needs it in the URL. */
    assert.equal([...b.made.values()].find((x) => x.kind === 'calendar').config.user, 'alice@example.com');
});

test('a created target is given to no conversation: the person grants it afterwards', async (t) => {
    const b = bench(t);
    await connect(b.accounts, { provider: 'google', user: 'bob@example.com', kinds: ['mail'] });
    for (const target of b.made.values()) assert.deepEqual(target.grants ?? {}, {}, 'no grant at birth');
});

test('Microsoft connects mail, calendar and contacts (all over Graph)', async (t) => {
    const b = bench(t);
    const res = await connect(b.accounts, { provider: 'microsoft', user: 'carol@example.com', kinds: ['mail', 'calendar', 'contacts'] });
    assert.deepEqual(res.targets.map((x) => x.kind).sort(), ['calendar', 'contacts', 'mail']);
});

test('a partial grant makes a target only for the kinds actually allowed, and names the denied', async (t) => {
    const b = bench(t);
    /* The provider grants only the mail scope, though all three were asked. */
    const accounts = new Accounts({ secrets: b.secrets, targets: b.targets, fetch: async () => ({ ok: true, status: 200, json: async () => ({ access_token: 'at', refresh_token: 'r', expires_in: 3600, scope: 'https://mail.google.com/' }) }) });
    const res = await connect(accounts, { provider: 'google', user: 'grace@example.com', kinds: ['mail', 'calendar', 'contacts'] });
    assert.deepEqual(res.targets.map((x) => x.kind), ['mail'], 'only the mail target is made');
    assert.deepEqual(res.authorized, ['mail']);
    assert.deepEqual([...res.denied].sort(), ['calendar', 'contacts'], 'the two it did not grant are reported');
});

test('verify reads an account\'s current permissions live and records them on its targets', async (t) => {
    const b = bench(t);
    await connect(b.accounts, { provider: 'google', user: 'ivan@example.com', kinds: ['mail', 'calendar', 'contacts'] });
    const target = [...b.made.values()][0];
    /* A later check where the provider now reports only the mail scope. */
    const accounts = new Accounts({ secrets: b.secrets, targets: b.targets, fetch: async () => ({ ok: true, status: 200, json: async () => ({ access_token: 'at', refresh_token: 'r2', expires_in: 3600, scope: 'https://mail.google.com/' }) }) });
    const res = await accounts.verify({ id: target.id });
    assert.deepEqual(res.authorized, ['mail'], 'it reads what is allowed now');
    assert.deepEqual([...res.all].sort(), ['calendar', 'contacts', 'files', 'mail']);
    for (const x of b.made.values()) assert.deepEqual(x.config.authorizedKinds, ['mail'], 'every target of the account records it');
    await assert.rejects(accounts.verify({ id: 'nope' }), /No such connexion/);
});

test('when the scope cannot be read, every asked kind is trusted (no false denial)', async (t) => {
    const b = bench(t);
    /* The default bench returns scope:"x" -- unmatched; fall back to the request. */
    const res = await connect(b.accounts, { provider: 'google', user: 'heidi@example.com', kinds: ['mail', 'calendar'] });
    assert.deepEqual(res.targets.map((x) => x.kind).sort(), ['calendar', 'mail']);
    assert.deepEqual(res.denied, []);
});

test('reconnecting the same account reuses the secret name and replaces the token', async (t) => {
    const first = bench(t, { token: 'token-one' });
    await connect(first.accounts, { provider: 'google', user: 'dave@example.com', kinds: ['mail'] });
    const name = first.secrets.list({ held: true }).find((s) => s.hostOnly).name;
    /* A second connect for the same account, with a new token value. */
    const again = new Accounts({ secrets: first.secrets, targets: first.targets, fetch: async () => ({ ok: true, status: 200, json: async () => ({ access_token: 'at', refresh_token: 'token-two', expires_in: 3600 }) }) });
    await connect(again, { provider: 'google', user: 'dave@example.com', kinds: ['mail'] });
    assert.deepEqual(first.secrets.list({ held: true }).filter((s) => s.hostOnly).map((s) => s.name), [name], 'the same one host-only secret');
    assert.equal(first.secrets.reveal(name), 'token-two', 'its value is the new token');
});

test('a stray or expired reply is refused; a bad provider or address too', async (t) => {
    const b = bench(t);
    await assert.rejects(b.accounts.connect({ redirected: 'http://127.0.0.1:47813/?code=x&state=never-seen' }), /expired or was already used/);
    await assert.rejects(b.accounts.connect({ redirected: 'not a url' }), /whole address/);
    assert.throws(() => b.accounts.consent({ provider: 'yahoo', user: 'a@example.com' }), /Google or Microsoft/);
    assert.throws(() => b.accounts.consent({ provider: 'google', user: 'not-an-email' }), /email address/);
});

test('a consent used once cannot be used again', async (t) => {
    const b = bench(t);
    const { url } = b.accounts.consent({ provider: 'google', user: 'eve@example.com', kinds: ['mail'] });
    const state = new URL(url).searchParams.get('state');
    const redirected = `http://127.0.0.1:47813/?code=c&state=${state}`;
    await b.accounts.connect({ redirected });
    await assert.rejects(b.accounts.connect({ redirected }), /expired or was already used/);
});

test('a provider that returns no refresh token is a clear refusal', async (t) => {
    const b = bench(t, { token: null });
    await assert.rejects(connect(b.accounts, { provider: 'google', user: 'frank@example.com', kinds: ['mail'] }), /could not be completed|no lasting token/);
});

/* ---------- a classic account (OVH, Infomaniak...): a password, no token ---------- */
function classicBench(t, { probeFails = null, ispdb = null } = {}) {
    const b = bench(t);
    const tried = [];
    const fetch = async (url) => (url.startsWith('https://autoconfig.thunderbird.net/') && ispdb ? new Response(ispdb, { status: 200 }) : new Response('', { status: 404 }));
    const accounts = new Accounts({ secrets: b.secrets, targets: b.targets, fetch, probe: async (target, password) => { tried.push({ target, password }); if (probeFails === target.connector) throw new Error(`${target.title}: the mailbox refused the user or the password`); } });
    return { ...b, accounts, tried };
}

test('a classic account: each kind tried with the password first, then the password kept host-only and a target per kind', async (t) => {
    const { accounts, made, secrets, tried } = classicBench(t);
    const r = await accounts.classic({ user: 'artisan@example.com', password: 'Pw-123', kinds: ['mail', 'calendar', 'contacts'], imap: 'ssl0.ovh.net', smtp: 'ssl0.ovh.net', caldav: 'dav.example.com', carddav: 'https://dav.example.com/card/' });
    assert.deepEqual(r.authorized, ['mail', 'calendar', 'contacts']);
    assert.deepEqual(tried.map((x) => [x.target.connector, x.password]), [['mail', 'Pw-123'], ['calendar', 'Pw-123'], ['contacts', 'Pw-123']]);
    const mail = made.get('mail-classic-artisan-example-com');
    assert.deepEqual(mail.config, { user: 'artisan@example.com', host: 'ssl0.ovh.net', port: 993, smtpHost: 'ssl0.ovh.net', smtpPort: 587 });
    assert.equal(made.get('calendar-classic-artisan-example-com').config.caldav, 'https://dav.example.com/');
    assert.equal(made.get('contacts-classic-artisan-example-com').config.carddav, 'https://dav.example.com/card/');
    const name = mail.secrets.password;
    assert.ok([...made.values()].every((x) => x.secrets.password === name), 'one secret for the account');
    assert.equal(secrets.reveal(name), 'Pw-123');
    assert.ok(!JSON.stringify([...made.values()]).includes('Pw-123'), 'the password is in no target');
});

test('a classic mailbox without a sending server: it reads, moves and flags; it does not send (02-11)', async (t) => {
    const { accounts, made } = classicBench(t);
    await accounts.classic({ user: 'lecture@example.com', password: 'Pw-1', kinds: ['mail'], imap: 'ssl0.ovh.net', smtp: '' });
    assert.deepEqual(made.get('mail-classic-lecture-example-com').config, { user: 'lecture@example.com', host: 'ssl0.ovh.net', port: 993 });
});

test('a classic account that refuses is said, and nothing is kept', async (t) => {
    const { accounts, made } = classicBench(t, { probeFails: 'calendar' });
    await assert.rejects(accounts.classic({ user: 'a@example.com', password: 'x', kinds: ['mail', 'calendar'], imap: 'mail.example.com', smtp: 'mail.example.com', caldav: 'https://dav.example.com' }), /Agenda: .*refused the user or the password/);
    assert.equal(made.size, 0);
    await assert.rejects(accounts.classic({ user: 'a@example.com', password: 'x', kinds: ['mail'], imap: 'not a host', smtp: 'm.example.com' }), /mail \(IMAP\) server is a name/);
    await assert.rejects(accounts.classic({ user: 'a@example.com', password: 'x', kinds: ['calendar'], caldav: 'http://dav.example.com' }), /https address/);
    await assert.rejects(accounts.classic({ user: 'a@example.com', password: '', kinds: ['mail'] }), /needs its password/);
});

test('lookup asks the Thunderbird provider database for an unknown host', async (t) => {
    const { accounts } = classicBench(t, { ispdb: '<clientConfig><emailProvider><incomingServer type="imap"><hostname>imap.mail.example</hostname><port>993</port><socketType>SSL</socketType></incomingServer><outgoingServer type="smtp"><hostname>smtp.mail.example</hostname><port>465</port><socketType>SSL</socketType></outgoingServer><outgoingServer type="smtp"><hostname>smtp.mail.example</hostname><port>587</port><socketType>STARTTLS</socketType></outgoingServer></emailProvider></clientConfig>' });
    assert.deepEqual(await accounts.lookup({ user: 'me@example.org' }), { imap: 'imap.mail.example', smtp: 'smtp.mail.example', caldav: '', carddav: '' }, 'the IMAP over TLS and the SMTP with STARTTLS');
});

/* ---------- a Nextcloud account (#521): files, calendar and contacts in one sign-in ---------- */
function nextcloudBench(t, { pollAnswers = [], probeFails = null, start = null } = {}) {
    const b = bench(t);
    const tried = []; const asked = [];
    const answers = [...pollAnswers];
    const fetch = async (url, init = {}) => {
        asked.push({ url, init });
        if (url === 'https://cloud.example.com/sub/index.php/login/v2') {
            if (start) return start();
            return new Response(JSON.stringify({ poll: { token: 'poll-token-1', endpoint: 'https://cloud.example.com/sub/login/v2/poll' }, login: 'https://cloud.example.com/sub/login/v2/flow/abc' }), { status: 200 });
        }
        if (url === 'https://cloud.example.com/sub/login/v2/poll') return answers.shift() ?? new Response('', { status: 404 });
        return new Response('', { status: 404 });
    };
    const accounts = new Accounts({ secrets: b.secrets, targets: b.targets, fetch, probe: async (target, password) => { tried.push({ target, password }); if (probeFails === target.connector) throw new Error(`${target.title}: not authorized — check its password`); } });
    return { ...b, accounts, tried, asked };
}
const granted = () => new Response(JSON.stringify({ server: 'https://cloud.example.com/sub', loginName: 'alice', appPassword: 'App-Pass-xyz' }), { status: 200 });

test('Nextcloud Login Flow v2: the page gets the login page and an id, never the poll token', async (t) => {
    const { accounts, asked } = nextcloudBench(t);
    const r = await accounts.nextcloudStart({ server: 'cloud.example.com/sub/index.php/apps/files', kinds: ['files', 'calendar', 'contacts'] });
    assert.equal(r.login, 'https://cloud.example.com/sub/login/v2/flow/abc');
    assert.ok(r.id && !JSON.stringify(r).includes('poll-token-1'), 'the poll token stays on the server');
    assert.equal(asked[0].init.method, 'POST');
    assert.equal(asked[0].init.headers['User-Agent'], 'Clavarium');
});

test('Nextcloud Login Flow v2: polled until the app password comes, then one host-only secret and a target per kind', async (t) => {
    const { accounts, made, secrets, tried, asked } = nextcloudBench(t, { pollAnswers: [new Response('', { status: 404 }), granted()] });
    const { id } = await accounts.nextcloudStart({ server: 'https://cloud.example.com/sub/', kinds: ['files', 'calendar', 'contacts'] });
    assert.deepEqual(await accounts.nextcloudPoll({ id }), { state: 'waiting' });
    assert.equal(made.size, 0);
    const done = await accounts.nextcloudPoll({ id });
    assert.equal(done.state, 'done');
    assert.equal(done.provider, 'nextcloud');
    assert.deepEqual(done.authorized, ['files', 'calendar', 'contacts']);
    assert.ok(!JSON.stringify(done).includes('App-Pass-xyz'), 'the app password is not returned to the page');
    const poll = asked.filter((a) => a.url.endsWith('/login/v2/poll'));
    assert.equal(poll[0].init.body, 'token=poll-token-1');
    assert.deepEqual(tried.map((x) => [x.target.connector, x.password]), [['webdav', 'App-Pass-xyz'], ['calendar', 'App-Pass-xyz'], ['contacts', 'App-Pass-xyz']]);
    const files = made.get('files-nextcloud-alice-cloud-example-com');
    assert.equal(files.kind, 'files');
    assert.equal(files.connector, 'webdav');
    assert.deepEqual(files.config, { url: 'https://cloud.example.com/sub/remote.php/dav/files/alice', user: 'alice' });
    assert.deepEqual(made.get('calendar-nextcloud-alice-cloud-example-com').config, { user: 'alice', caldav: 'https://cloud.example.com/sub/remote.php/dav' });
    assert.deepEqual(made.get('contacts-nextcloud-alice-cloud-example-com').config, { user: 'alice', carddav: 'https://cloud.example.com/sub/remote.php/dav' });
    const name = files.secrets.password;
    assert.ok([...made.values()].every((x) => x.secrets.password === name), 'one secret for the account');
    assert.equal(secrets.reveal(name), 'App-Pass-xyz');
    assert.ok(!JSON.stringify([...made.values()]).includes('App-Pass-xyz'), 'the app password is in no target');
    await assert.rejects(accounts.nextcloudPoll({ id }), /expired/, 'the poll token is used once');
});

test('Nextcloud: only the kinds ticked; a kind that refuses keeps nothing', async (t) => {
    const one = nextcloudBench(t, { pollAnswers: [granted()] });
    const { id } = await one.accounts.nextcloudStart({ server: 'https://cloud.example.com/sub', kinds: ['files'] });
    const r = await one.accounts.nextcloudPoll({ id });
    assert.deepEqual([...one.made.keys()], ['files-nextcloud-alice-cloud-example-com']);
    assert.deepEqual(r.authorized, ['files']);
    const bad = nextcloudBench(t, { probeFails: 'contacts' });
    await assert.rejects(bad.accounts.nextcloud({ server: 'https://cloud.example.com/sub', user: 'bob', password: 'Pw-9', kinds: ['files', 'contacts'] }), /Contacts: wrong user or app password\./);
    assert.equal(bad.made.size, 0);
});

test('Nextcloud by hand: a user and an app password; wrong servers and answers are said', async (t) => {
    const { accounts, made } = nextcloudBench(t, { start: () => new Response('<html>not here</html>', { status: 200 }) });
    const r = await accounts.nextcloud({ server: 'https://cloud.example.com/sub', user: 'carol', password: 'Pw-1' });
    assert.deepEqual(r.authorized, ['files', 'calendar', 'contacts'], 'all three by default');
    assert.equal(made.get('files-nextcloud-carol-cloud-example-com').config.url, 'https://cloud.example.com/sub/remote.php/dav/files/carol');
    await assert.rejects(accounts.nextcloud({ server: 'http://cloud.example.com', user: 'carol', password: 'x' }), /https address/);
    await assert.rejects(accounts.nextcloud({ server: 'https://cloud.example.com', user: '', password: 'x' }), /user name/);
    await assert.rejects(accounts.nextcloud({ server: 'https://cloud.example.com', user: 'carol', password: '' }), /app password/);
    await assert.rejects(accounts.nextcloud({ server: 'https://cloud.example.com', user: 'carol', password: 'x', kinds: ['mail'] }), /files, calendar or contacts/);
    await assert.rejects(accounts.nextcloudStart({ server: 'https://cloud.example.com/sub' }), /No Nextcloud sign-in at https:\/\/cloud\.example\.com\/sub\. Use an app password\./);
    await assert.rejects(accounts.nextcloudPoll({ id: 'nope' }), /expired/);
    await assert.rejects(accounts.connect({ redirected: 'http://127.0.0.1:47813/?code=c&state=nextcloud:nope' }), /expired/);
});

test('a classic account with an online folder: any WebDAV server, the same password, a files target (#521)', async (t) => {
    const { accounts, made, tried } = classicBench(t);
    const r = await accounts.classic({ user: 'artisan@example.com', password: 'Pw-7', kinds: ['calendar', 'files'], caldav: 'https://dav.example.com', webdav: 'dav.example.com/files/artisan/' });
    assert.deepEqual(r.authorized, ['calendar', 'files']);
    assert.deepEqual(tried.map((x) => [x.target.connector, x.password]), [['calendar', 'Pw-7'], ['webdav', 'Pw-7']]);
    const files = made.get('files-classic-artisan-example-com');
    assert.equal(files.kind, 'files');
    assert.deepEqual(files.config, { user: 'artisan@example.com', url: 'https://dav.example.com/files/artisan' });
    assert.equal(files.secrets.password, made.get('calendar-classic-artisan-example-com').secrets.password);
});

test('a WebDAV folder alone: a user name that is not an address; refusals said, nothing kept', async (t) => {
    const { accounts, made } = classicBench(t);
    await accounts.classic({ user: 'drive-user', password: 'Pw-8', kinds: ['files'], webdav: 'https://drive.example.net/remote.php/webdav' });
    assert.deepEqual(made.get('files-classic-drive-user').config, { user: 'drive-user', url: 'https://drive.example.net/remote.php/webdav' });
    await assert.rejects(accounts.classic({ user: 'drive-user', password: 'x', kinds: ['files', 'mail'], imap: 'm.example.com' }), /email address/);
    await assert.rejects(accounts.classic({ user: 'drive-user', password: 'x', kinds: ['files'], webdav: 'http://drive.example.net' }), /files \(WebDAV\) address is an https address/);
    const bad = classicBench(t, { probeFails: 'webdav' });
    await assert.rejects(bad.accounts.classic({ user: 'a@example.com', password: 'secret-Pw', kinds: ['files'], webdav: 'https://dav.example.com' }), (e) => /^Files: /.test(e.message) && !e.message.includes('secret-Pw'));
    assert.equal(bad.made.size, 0);
});

/* MICROSOFT FILES (#521): a mocked Graph -- the token service, the person's OneDrive, two sites with libraries. */
function msBench(t, { scope = 'https://graph.microsoft.com/Mail.ReadWrite https://graph.microsoft.com/Files.ReadWrite.All https://graph.microsoft.com/Sites.ReadWrite.All offline_access', expiresIn = 3600, rotate = false, refuse = '', missing = '' } = {}) {
    const b = bench(t);
    const seen = []; let minted = 0;
    const fetch = async (url, init = {}) => {
        const u = String(url);
        seen.push({ url: u, auth: init.headers?.Authorization ?? '' });
        const json = (status, body) => ({ ok: status < 300, status, json: async () => body });
        if (u.includes('/oauth2/v2.0/token')) { minted += 1; const first = String(init.body).includes('grant_type=authorization_code'); return json(200, { access_token: `access-${minted}`, refresh_token: first ? 'refresh-abc-123' : rotate ? `refresh-${minted}` : undefined, expires_in: expiresIn, scope }); }
        if (u.endsWith('/me/drive?$select=id,name,driveType')) return json(200, { id: 'b!own', name: 'OneDrive', driveType: 'business' });
        if (u.includes('/sites?search=')) return json(200, { value: [{ id: 'host,site1,web1', displayName: 'Team' }] });
        if (u.includes('/me/followedSites')) return json(200, { value: [{ id: 'host,site1,web1', displayName: 'Team' }, { id: 'host,site2,web2', displayName: 'Sales' }] });
        if (u.includes(encodeURIComponent('host,site1,web1'))) return json(200, { value: [{ id: 'b!team-docs', name: 'Documents', driveType: 'documentLibrary' }, { id: 'b!list', name: 'A list', driveType: 'other' }] });
        if (u.includes(encodeURIComponent('host,site2,web2'))) return json(200, { value: [{ id: 'b!sales', name: 'Contracts', driveType: 'documentLibrary' }] });
        return json(404, {});
    };
    const tried = [];
    const probe = async (target, token) => { tried.push({ target, token }); if (refuse && target.config.drive === refuse) throw new Error('graph: not authorized — check its token'); if (missing && target.config.root === missing) throw new Error('no such folder'); };
    const accounts = new Accounts({ secrets: b.secrets, targets: b.targets, fetch, probe });
    return { ...b, accounts, seen, tried, minted: () => minted };
}

test('Microsoft files: the consent asks for OneDrive and SharePoint, with offline access (#521)', (t) => {
    const b = bench(t);
    const scope = new URL(b.accounts.consent({ provider: 'microsoft', user: 'erin@example.com', kinds: ['mail', 'files'] }).url).searchParams.get('scope').split(' ');
    for (const s of ['files.readwrite.all', 'sites.readwrite.all', 'offline_access', 'mail.readwrite']) assert.ok(scope.includes(s), s);
    assert.ok(b.accounts.supported().microsoft.includes('files'));
    assert.throws(() => b.accounts.consent({ provider: 'classic', user: 'erin@example.com', kinds: ['files'] }), /Choose Google or Microsoft/);
});

test('Microsoft files: the sign-in makes the other kinds at once and leaves the drives to pick', async (t) => {
    const b = msBench(t);
    const res = await connect(b.accounts, { provider: 'microsoft', user: 'erin@example.com', kinds: ['mail', 'files'] });
    assert.deepEqual(res.targets.map((x) => x.kind), ['mail'], 'no files target before a drive is picked');
    assert.deepEqual(res.authorized, ['mail', 'files']);
    assert.ok(res.files, 'a pick is open');
    const listed = await b.accounts.drives({ pick: res.files });
    assert.deepEqual(listed.drives.map((d) => d.title), ['OneDrive — erin@example.com', 'SharePoint · Team · Documents', 'SharePoint · Sales · Contracts'], 'its OneDrive, then each site\'s libraries once, no other list');
    assert.ok(!JSON.stringify(listed).includes('access-'), 'no token in what the page gets');
    assert.ok(b.seen.filter((x) => x.url.includes('graph.microsoft.com')).every((x) => x.auth === 'Bearer access-1'), 'one access token minted for the listing');
    await assert.rejects(b.accounts.drives({ pick: 'nope' }), /expired/);
});

test('Microsoft files: each drive picked is tried first, then a graph files target naming the minted token', async (t) => {
    const b = msBench(t);
    const res = await connect(b.accounts, { provider: 'microsoft', user: 'erin@example.com', kinds: ['files'] });
    assert.deepEqual(res.targets, []);
    await b.accounts.drives({ pick: res.files });
    await assert.rejects(b.accounts.pickDrives({ pick: res.files, drives: ['b!not-listed'] }), /Choose at least one/, 'only a drive of the list');
    const made = await b.accounts.pickDrives({ pick: res.files, drives: ['b!own', 'b!sales'] });
    assert.deepEqual(made.targets.map((x) => x.title), ['OneDrive — erin@example.com', 'SharePoint · Sales · Contracts']);
    assert.deepEqual(b.tried.map((x) => [x.target.config.drive, x.token]), [['b!own', 'access-1'], ['b!sales', 'access-1']], 'tried with the access token');
    const name = b.secrets.list({ held: true }).find((s) => s.hostOnly).name;
    for (const x of made.targets) {
        const target = b.made.get(x.id);
        assert.equal(target.connector, 'graph'); assert.equal(target.kind, 'files');
        assert.deepEqual(target.secrets, { token: `msgraph:${name}`, refresh: name });
        assert.equal(target.config.provider, 'microsoft'); assert.ok(target.config.clientId);
        assert.ok(!JSON.stringify(target).includes('access-') && !JSON.stringify(target).includes('refresh-abc'), 'no token in a target');
    }
    assert.match(made.targets[1].id, /^files-sharepoint-sales-contracts-[0-9a-f]{6}$/);
    await assert.rejects(b.accounts.pickDrives({ pick: res.files, drives: ['b!own'] }), /expired/, 'a pick is used once');
});

test('Microsoft files: a drive that refuses keeps nothing', async (t) => {
    const b = msBench(t, { refuse: 'b!sales' });
    const res = await connect(b.accounts, { provider: 'microsoft', user: 'erin@example.com', kinds: ['files'] });
    await b.accounts.drives({ pick: res.files });
    await assert.rejects(b.accounts.pickDrives({ pick: res.files, drives: ['b!own', 'b!sales'] }), /SharePoint · Sales · Contracts: not allowed\./);
    assert.equal([...b.made.values()].filter((x) => x.connector === 'graph').length, 0);
});

test('Microsoft files: the keeper\'s token is minted from the refresh token, again past its end, a rotated one kept', async (t) => {
    const b = msBench(t, { expiresIn: 60, rotate: true });
    const res = await connect(b.accounts, { provider: 'microsoft', user: 'erin@example.com', kinds: ['files'] });
    await b.accounts.drives({ pick: res.files });
    await b.accounts.pickDrives({ pick: res.files, drives: ['b!own'] });
    const name = b.secrets.list({ held: true }).find((s) => s.hostOnly).name;
    assert.equal(await b.accounts.graphAccess('SOME_OTHER'), undefined, 'any other name is not ours');
    const before = b.minted();
    const one = await b.accounts.graphAccess(`msgraph:${name}`);
    const two = await b.accounts.graphAccess(`msgraph:${name}`);
    assert.notEqual(one, two, 'a token near its end is minted again');
    assert.equal(b.minted(), before + 2);
    assert.equal(b.secrets.reveal(name), `refresh-${b.minted()}`, 'the rotated refresh token replaces the old');
    const lasting = msBench(t);
    const r2 = await connect(lasting.accounts, { provider: 'microsoft', user: 'erin@example.com', kinds: ['files'] });
    await lasting.accounts.drives({ pick: r2.files }); await lasting.accounts.pickDrives({ pick: r2.files, drives: ['b!own'] });
    const n2 = lasting.secrets.list({ held: true }).find((s) => s.hostOnly).name;
    const m = lasting.minted();
    assert.equal(await lasting.accounts.graphAccess(`msgraph:${n2}`), await lasting.accounts.graphAccess(`msgraph:${n2}`), 'a fresh one is reused');
    assert.equal(lasting.minted(), m, 'no refresh while it lasts');
    await lasting.accounts.graphAccess(`msgraph:${n2}`, { fresh: true });
    assert.equal(lasting.minted(), m + 1, 'asked fresh: minted at once');
    await assert.rejects(lasting.accounts.graphAccess('msgraph:OAUTH_GONE'), /no longer connected/);
});

test('Microsoft: an account connected before files says files are not allowed (#521)', async (t) => {
    const b = msBench(t, { scope: 'https://graph.microsoft.com/Mail.ReadWrite offline_access' });
    await connect(b.accounts, { provider: 'microsoft', user: 'erin@example.com', kinds: ['mail'] });
    const res = await b.accounts.verify({ id: [...b.made.values()][0].id });
    assert.deepEqual(res.authorized, ['mail']);
    assert.ok(res.all.includes('files'));
    const denied = await connect(b.accounts, { provider: 'microsoft', user: 'erin@example.com', kinds: ['mail', 'files'] });
    assert.equal(denied.files, undefined, 'no pick when files were not allowed');
    assert.deepEqual(denied.denied, ['files']);
});

/* GOOGLE DRIVE (#521): a mocked Google -- the token service, Drive's about and its shared drives. */
function gBench(t, { scope = 'https://mail.google.com/ https://www.googleapis.com/auth/drive', expiresIn = 3600, refuse = '', about = 200, aboutError = null } = {}) {
    const b = bench(t);
    const seen = []; let minted = 0;
    const fetch = async (url, init = {}) => {
        const u = String(url);
        seen.push({ url: u, auth: init.headers?.Authorization ?? '', body: String(init.body ?? '') });
        const json = (status, body) => ({ ok: status < 300, status, json: async () => body });
        if (u === 'https://oauth2.googleapis.com/token') { minted += 1; const first = String(init.body).includes('grant_type=authorization_code'); return json(200, { access_token: `g-access-${minted}`, refresh_token: first ? 'g-refresh-1' : undefined, expires_in: expiresIn, scope }); }
        if (u.startsWith('https://www.googleapis.com/drive/v3/about?')) return json(about, about === 200 ? { user: { emailAddress: 'gail@example.com' } } : { error: aboutError ?? { code: about } });
        if (u.startsWith('https://www.googleapis.com/drive/v3/drives?')) {
            if (!u.includes('pageToken=')) return json(200, { drives: [{ id: '0AAteam', name: 'Team' }], nextPageToken: 'p2' });
            return json(200, { drives: [{ id: '0ABsales', name: 'Sales' }] });
        }
        return json(404, {});
    };
    const tried = [];
    const probe = async (target, token) => { tried.push({ target, token }); if (refuse && (target.config.drive ?? 'mydrive') === refuse) throw new Error('gdrive: not authorized — check its token'); };
    const accounts = new Accounts({ secrets: b.secrets, targets: b.targets, fetch, probe });
    return { ...b, accounts, seen, tried, minted: () => minted };
}

test('Google files: the consent asks for Drive; after the sign-in My Drive and the shared drives are listed (#521)', async (t) => {
    const b = gBench(t);
    const scope = new URL(b.accounts.consent({ provider: 'google', user: 'gail@example.com', kinds: ['mail', 'files'] }).url).searchParams.get('scope').split(' ');
    assert.ok(scope.includes('https://www.googleapis.com/auth/drive'));
    assert.ok(b.accounts.supported().google.includes('files'));
    const res = await connect(b.accounts, { provider: 'google', user: 'gail@example.com', kinds: ['mail', 'files'] });
    assert.deepEqual(res.targets.map((x) => x.kind), ['mail'], 'mail at once, no files target before a pick');
    assert.ok(res.files);
    const listed = await b.accounts.drives({ pick: res.files });
    assert.deepEqual(listed.drives.map((d) => d.title), ['Google Drive — gail@example.com', 'Shared drive · Team', 'Shared drive · Sales'], 'My Drive, then each shared drive, all pages');
    assert.ok(!JSON.stringify(listed).includes('g-access'), 'no token in what the page gets');
    assert.ok(b.seen.filter((x) => x.url.includes('/drive/v3/')).every((x) => x.auth === 'Bearer g-access-1' && x.url.includes('fields=')), 'the sign-in\'s own token, lean calls');
});

test('Google files: each drive picked is tried, then a gdrive target naming the minted token; a refusal keeps nothing', async (t) => {
    const b = gBench(t);
    const res = await connect(b.accounts, { provider: 'google', user: 'gail@example.com', kinds: ['files'] });
    await b.accounts.drives({ pick: res.files });
    const made = await b.accounts.pickDrives({ pick: res.files, drives: ['mydrive', '0ABsales'] });
    assert.deepEqual(made.targets.map((x) => x.title), ['Google Drive — gail@example.com', 'Shared drive · Sales']);
    assert.equal(made.targets[0].id, 'files-google-gail-example-com');
    assert.match(made.targets[1].id, /^files-gdrive-sales-[0-9a-f]{6}$/);
    const name = b.secrets.list({ held: true }).find((s) => s.hostOnly).name;
    const mine = b.made.get(made.targets[0].id); const shared = b.made.get(made.targets[1].id);
    assert.equal(mine.connector, 'gdrive'); assert.equal(mine.config.drive, undefined, 'My Drive: no drive id');
    assert.equal(shared.config.drive, '0ABsales');
    assert.deepEqual(mine.secrets, { token: `gdrive:${name}`, refresh: name });
    assert.deepEqual(b.tried.map((x) => x.token), ['g-access-1', 'g-access-1']);
    const before = b.minted();
    assert.equal(await b.accounts.filesAccess(`gdrive:${name}`), 'g-access-1', 'the token still fresh is reused');
    await b.accounts.filesAccess(`gdrive:${name}`, { fresh: true });
    assert.equal(b.minted(), before + 1);
    assert.match(b.seen.at(-1).body, /client_id=406964657835/, 'refreshed with Thunderbird\'s client');

    const r = gBench(t, { refuse: '0AAteam' });
    const res2 = await connect(r.accounts, { provider: 'google', user: 'gail@example.com', kinds: ['files'] });
    await r.accounts.drives({ pick: res2.files });
    await assert.rejects(r.accounts.pickDrives({ pick: res2.files, drives: ['mydrive', '0AAteam'] }), /Shared drive · Team: not allowed\./);
    assert.equal([...r.made.values()].filter((x) => x.connector === 'gdrive').length, 0);
});

test('Google files: Drive refused or off in an own app is said', async (t) => {
    const b = gBench(t, { about: 403, aboutError: { status: 'PERMISSION_DENIED', errors: [{ reason: 'accessNotConfigured' }] } });
    const res = await connect(b.accounts, { provider: 'google', user: 'gail@example.com', kinds: ['files'] });
    await assert.rejects(b.accounts.drives({ pick: res.files }), /Turn on the Google Drive API/);
    const c = gBench(t, { about: 403 });
    const res2 = await connect(c.accounts, { provider: 'google', user: 'gail@example.com', kinds: ['files'] });
    await assert.rejects(c.accounts.drives({ pick: res2.files }), /not allowed for this account/);
});

test('an own Google app: its ID on the consent, its secret kept host-only and named on every target, used at each refresh (11-12)', async (t) => {
    const b = gBench(t);
    const ID = '123456789012-abcdefghijklmnop.apps.googleusercontent.com';
    const SECRET = 'GOCSPX-own-secret-value';
    assert.throws(() => b.accounts.consent({ provider: 'google', user: 'gail@example.com', kinds: ['mail'], clientId: 'not-an-id' }), /not a Google client ID/);
    assert.throws(() => b.accounts.consent({ provider: 'google', user: 'gail@example.com', kinds: ['mail'], clientId: ID }), /client secret too/);
    const { url } = b.accounts.consent({ provider: 'google', user: 'gail@example.com', kinds: ['mail', 'files'], clientId: ID, clientSecret: SECRET });
    assert.equal(new URL(url).searchParams.get('client_id'), ID);
    assert.ok(!url.includes(SECRET), 'the secret is not on the consent page');
    const state = new URL(url).searchParams.get('state');
    const res = await b.accounts.connect({ redirected: `http://127.0.0.1:47813/?code=c&state=${state}` });
    const exchange = b.seen.find((x) => x.body.includes('grant_type=authorization_code'));
    assert.match(exchange.body, /client_id=123456789012-/); assert.match(exchange.body, /client_secret=GOCSPX-own-secret-value/);
    const held = b.secrets.list({ held: true }).filter((s) => s.hostOnly).map((s) => s.name).sort();
    assert.equal(held.length, 2, 'the refresh token and the app secret, both host-only');
    const [name, app] = held;
    assert.equal(app, `${name}_APP`);
    assert.equal(b.secrets.reveal(app), SECRET);
    await b.accounts.drives({ pick: res.files });
    await b.accounts.pickDrives({ pick: res.files, drives: ['mydrive'] });
    for (const target of b.made.values()) {
        assert.equal(target.config.clientId, ID, `${target.id}: its client pinned`);
        assert.equal(target.secrets.secret, app, `${target.id}: its secret by name`);
        assert.ok(!JSON.stringify(target).includes(SECRET), 'never the value');
    }
    await b.accounts.filesAccess(`gdrive:${name}`, { fresh: true });
    assert.match(b.seen.at(-1).body, /client_secret=GOCSPX-own-secret-value/, 'a refresh uses the own app\'s secret');
    await b.accounts.verify({ id: 'mail-google-gail-example-com' });
    assert.match(b.seen.at(-1).body, /client_id=123456789012-.*client_secret=GOCSPX/s, 'so does a check');
    /* Signed in again with Thunderbird's app: the own secret goes, every target follows. */
    await connect(b.accounts, { provider: 'google', user: 'gail@example.com', kinds: ['mail'] });
    assert.equal(b.secrets.list({ held: true }).filter((s) => s.hostOnly).length, 1, 'the app secret is dropped');
    for (const target of b.made.values()) { assert.equal(target.secrets.secret, undefined, target.id); assert.match(target.config.clientId, /^406964657835-/); }
});

test('an own Microsoft app: a client ID alone (a public client), pinned on its targets', async (t) => {
    const b = msBench(t);
    const ID = '0f1e2d3c-4b5a-6978-8091-a2b3c4d5e6f7';
    assert.throws(() => b.accounts.consent({ provider: 'microsoft', user: 'erin@example.com', kinds: ['mail'], clientId: 'abc' }), /not a Microsoft client ID/);
    const { url } = b.accounts.consent({ provider: 'microsoft', user: 'erin@example.com', kinds: ['mail'], clientId: ID });
    assert.equal(new URL(url).searchParams.get('client_id'), ID);
    const state = new URL(url).searchParams.get('state');
    await b.accounts.connect({ redirected: `http://127.0.0.1:47813/?code=c&state=${state}` });
    const target = [...b.made.values()][0];
    assert.equal(target.config.clientId, ID);
    assert.equal(target.secrets.secret, undefined, 'no secret for a public client');
});

test('one folder, not the whole drive: the folder typed is normalised, a step up refused (#521)', () => {
    assert.equal(folderRoot(''), null);
    assert.equal(folderRoot('  / '), null);
    assert.equal(folderRoot(undefined), null);
    assert.equal(folderRoot('Shared/Clients/'), '/Shared/Clients');
    assert.equal(folderRoot('//Shared//Clients'), '/Shared/Clients');
    assert.equal(folderRoot('~/Shared'), '/Shared');
    assert.equal(folderRoot('\\Shared\\Clients'), '/Shared/Clients');
    assert.equal(folderRoot('/Clients 2026/Été'), '/Clients 2026/Été');
    for (const bad of ['/Shared/../..', '..', '/a/./b', '/a\u0000b', `/${'x'.repeat(401)}`]) assert.throws(() => folderRoot(bad), /a path like \/Shared\/Clients/, bad);
});

test('Nextcloud and WebDAV limited to a folder: config.root, the folder in the title, its own id; a missing folder is said', async (t) => {
    const { accounts, made, tried } = nextcloudBench(t);
    const one = await accounts.nextcloud({ server: 'https://cloud.example.com/sub', user: 'alice', password: 'Pw-1', kinds: ['files', 'calendar'], folder: 'Shared/Clients/' });
    const files = made.get(one.targets[0].id);
    assert.equal(files.config.root, '/Shared/Clients');
    assert.equal(files.title, 'Files — alice@cloud.example.com (Nextcloud) · /Shared/Clients');
    assert.match(files.id, /^files-nextcloud-alice-cloud-example-com-[0-9a-f]{6}$/);
    assert.equal(made.get('calendar-nextcloud-alice-cloud-example-com').config.root, undefined, 'the folder is for files only');
    assert.equal(tried[0].target.config.root, '/Shared/Clients', 'the folder itself is tried');
    const two = await accounts.nextcloud({ server: 'https://cloud.example.com/sub', user: 'alice', password: 'Pw-1', kinds: ['files'], folder: '/Shared/Suppliers' });
    const all = await accounts.nextcloud({ server: 'https://cloud.example.com/sub', user: 'alice', password: 'Pw-1', kinds: ['files'] });
    assert.equal(new Set([one.targets[0].id, two.targets[0].id, all.targets[0].id]).size, 3, 'the same account twice, two folders: two targets');
    assert.equal(made.get(all.targets[0].id).config.root, undefined);
    assert.equal(all.targets[0].id, 'files-nextcloud-alice-cloud-example-com', 'no folder: the id as before');
    await assert.rejects(accounts.nextcloud({ server: 'https://cloud.example.com/sub', user: 'alice', password: 'Pw-1', kinds: ['files'], folder: '../etc' }), /a path like/);
    /* Login Flow: the folder waits with the sign-in. */
    const flow = nextcloudBench(t, { pollAnswers: [granted()] });
    const { id } = await flow.accounts.nextcloudStart({ server: 'https://cloud.example.com/sub', kinds: ['files'], folder: '/Projects' });
    const done = await flow.accounts.nextcloudPoll({ id });
    assert.equal(flow.made.get(done.targets[0].id).config.root, '/Projects');
    await assert.rejects(flow.accounts.nextcloudStart({ server: 'https://cloud.example.com/sub', kinds: ['files'], folder: '/a/../b' }), /a path like/);
    /* A classic WebDAV folder; a folder that is not there: said plainly, nothing kept. */
    const c = classicBench(t);
    const r = await c.accounts.classic({ user: 'drive-user', password: 'Pw-8', kinds: ['files'], webdav: 'https://drive.example.net/remote.php/webdav', folder: 'Clients' });
    assert.deepEqual(c.made.get(r.targets[0].id).config, { user: 'drive-user', url: 'https://drive.example.net/remote.php/webdav', root: '/Clients' });
    assert.equal(r.targets[0].title, 'Files — drive-user · /Clients');
    const b = bench(t);
    const missing = new Accounts({ secrets: b.secrets, targets: b.targets, fetch: async () => new Response('', { status: 404 }), probe: async (target) => { if (target.config.root) throw new Error('no such folder'); } });
    await assert.rejects(missing.classic({ user: 'drive-user', password: 'Pw-8', kinds: ['files'], webdav: 'https://drive.example.net/dav', folder: '/Nope' }), /No such folder: \/Nope/);
    await assert.rejects(missing.nextcloud({ server: 'https://cloud.example.com', user: 'a', password: 'p', kinds: ['files'], folder: 'Nope' }), /No such folder: \/Nope/);
    assert.equal(b.made.size, 0);
});

test('a drive picked with a folder: config.root, the folder in the title, its own id; a missing folder is said (#521)', async (t) => {
    const b = msBench(t);
    const res = await connect(b.accounts, { provider: 'microsoft', user: 'erin@example.com', kinds: ['files'] });
    await b.accounts.drives({ pick: res.files });
    const made = await b.accounts.pickDrives({ pick: res.files, drives: ['b!own', 'b!sales'], folders: { 'b!own': 'Clients/', 'b!sales': '' } });
    assert.deepEqual(made.targets.map((x) => x.title), ['OneDrive — erin@example.com · /Clients', 'SharePoint · Sales · Contracts']);
    assert.equal(b.made.get(made.targets[0].id).config.root, '/Clients');
    assert.equal(b.made.get(made.targets[1].id).config.root, undefined);
    assert.match(made.targets[0].id, /^files-microsoft-erin-example-com-[0-9a-f]{6}$/);
    const g = gBench(t, { refuse: 'none' });
    const gres = await connect(g.accounts, { provider: 'google', user: 'gail@example.com', kinds: ['files'] });
    await g.accounts.drives({ pick: gres.files });
    await assert.rejects(g.accounts.pickDrives({ pick: gres.files, drives: ['mydrive'], folders: { mydrive: '/../x' } }), /a path like/);
    const gmade = await g.accounts.pickDrives({ pick: gres.files, drives: ['mydrive'], folders: { mydrive: '/Work' } });
    assert.equal(g.made.get(gmade.targets[0].id).config.root, '/Work');
    const n = msBench(t, { missing: '/Nope' });
    const nres = await connect(n.accounts, { provider: 'microsoft', user: 'erin@example.com', kinds: ['files'] });
    await n.accounts.drives({ pick: nres.files });
    await assert.rejects(n.accounts.pickDrives({ pick: nres.files, drives: ['b!own'], folders: { 'b!own': 'Nope' } }), /^Error: No such folder: \/Nope$|^No such folder: \/Nope$/);
    assert.equal(n.made.size, 0, 'nothing kept');
});

/* A FOLDER FROM AN ACCOUNT ALREADY CONNECTED (Assets > New folder): the drives of a signed-in account are listed
   again without a second sign-in; an account connected before files says to sign in again. */
test('files of a connected account: a new pick from one of its targets, Microsoft and Google', async (t) => {
    for (const [make, provider, user, drives] of [[msBench, 'microsoft', 'erin@example.com', ['OneDrive — erin@example.com', 'SharePoint · Team · Documents', 'SharePoint · Sales · Contracts']], [gBench, 'google', 'gail@example.com', ['Google Drive — gail@example.com', 'Shared drive · Team', 'Shared drive · Sales']]]) {
        const b = make(t);
        const res = await connect(b.accounts, { provider, user, kinds: ['mail', 'files'] });
        await b.accounts.drives({ pick: res.files });
        await b.accounts.pickDrives({ pick: res.files, drives: [provider === 'google' ? 'mydrive' : 'b!own'] });
        const mail = [...b.made.values()].find((x) => x.kind === 'mail');
        const again = await b.accounts.filesOf({ id: mail.id });
        assert.equal(again.provider, provider); assert.equal(again.user, user);
        assert.ok(again.files, 'a pick is open');
        assert.ok(!JSON.stringify(again).includes('access') && !JSON.stringify(again).includes('refresh'), 'no token for the page');
        const listed = await b.accounts.drives({ pick: again.files });
        assert.deepEqual(listed.drives.map((d) => d.title), drives);
        const made = await b.accounts.pickDrives({ pick: again.files, drives: [listed.drives[1].id] });
        assert.equal(made.targets.length, 1);
        assert.equal(b.made.get(made.targets[0].id).secrets.refresh, mail.secrets.refresh, 'the same account, no second secret');
        await assert.rejects(b.accounts.filesOf({ id: 'nope' }), /No such/);
    }
});

test('files of a connected account: connected before files, it says to sign in again', async (t) => {
    const b = msBench(t, { scope: 'https://graph.microsoft.com/Mail.ReadWrite offline_access' });
    await connect(b.accounts, { provider: 'microsoft', user: 'erin@example.com', kinds: ['mail'] });
    const mail = [...b.made.values()][0];
    await assert.rejects(b.accounts.filesOf({ id: mail.id }), /sign in again/);
    const c = bench(t);
    c.made.set('files-classic-x', { id: 'files-classic-x', kind: 'files', config: { user: 'x' }, secrets: { password: 'p' } });
    await assert.rejects(c.accounts.filesOf({ id: 'files-classic-x' }), /not an account/);
});
