import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gdrive } from 'clavarium-tether/connectors/gdrive';
import { Vault } from '../server/vault.mjs';
import { Secrets } from '../server/secrets.mjs';
import { Store } from '../server/store.mjs';
import { Grants } from '../server/grants.mjs';
import { Vms } from '../server/vm.mjs';
import { Accounts } from '../server/accounts.mjs';
import { Tethers } from '../server/tethers.mjs';

/* END TO END, HOST SIDE (#521): a Google account signed in with files, its My Drive picked, given to a
   conversation, listed by it through Tether's real gdrive connector -- against a mocked Google: the access token
   is minted from the host-only refresh token, again once it nears its end, and reaches no file of the agent's. */
test('a Google Drive picked runs files.list for a conversation, its token minted host-side and again past its end', async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'clv-gdf-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const vms = new Vms(async () => ({ code: 0, stdout: '', stderr: '' }), ['vmm']);
    const secrets = new Secrets({ store: new Store(join(dir, 'secrets.json')), vault: new Vault(join(dir, 'vault.key')), vms, grants: new Grants() });
    let minted = 0; const bearers = [];
    const json = (status, body) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body });
    const fetch = async (url, init = {}) => {
        const u = String(url);
        if (u === 'https://oauth2.googleapis.com/token') {
            minted += 1;
            const first = String(init.body).includes('grant_type=authorization_code');
            /* Short-lived: every use past the first needs a new one. */
            return json(200, { access_token: `gdrive-access-${minted}`, refresh_token: first ? 'the-refresh-token' : undefined, expires_in: 60, scope: 'https://www.googleapis.com/auth/drive' });
        }
        bearers.push(init.headers?.Authorization);
        if (u.includes('/drive/v3/about?')) return json(200, { user: {} });
        if (u.includes('/drive/v3/drives?')) return json(200, { drives: [] });
        if (u.includes('/drive/v3/files?') && new URL(u).searchParams.get('q')?.startsWith("'root' in parents")) return json(200, { files: [{ id: 'f1', name: 'Reports', mimeType: 'application/vnd.google-apps.folder' }, { id: 'f2', name: 'notes.txt', mimeType: 'text/plain', size: '12' }] });
        return json(404, {});
    };
    const work = join(dir, 'work'); mkdirSync(work);
    const resources = { workFolder: (name) => { const f = join(work, name); mkdirSync(f, { recursive: true }); return f; } };
    const tethers = new Tethers({ dataDir: dir, resources, conversations: () => ['alpha'], secrets, connectors: { gdrive: gdrive({ fetch }) } });
    const accounts = new Accounts({ secrets, targets: { put: (spec) => tethers.store().putTarget(spec), all: () => tethers.store().targets() }, fetch, probe: (target, token) => tethers.probe(target, token) });
    tethers.msGraph = (name, opts) => accounts.filesAccess(name, opts);

    const { url } = accounts.consent({ provider: 'google', user: 'alice@example.com', kinds: ['files'] });
    const state = new URL(url).searchParams.get('state');
    const signed = await accounts.connect({ redirected: `http://127.0.0.1:47813/?code=c&state=${state}` });
    const { drives } = await accounts.drives({ pick: signed.files });
    assert.deepEqual(drives.map((d) => d.title), ['Google Drive — alice@example.com'], 'no shared drive: My Drive only');
    const { targets } = await accounts.pickDrives({ pick: signed.files, drives: ['mydrive'] });
    const targetId = targets[0].id;
    assert.equal(tethers.store().target(targetId).connector, 'gdrive');

    const grant = await tethers.act('level', { target: targetId, agent: 'conversation:alpha', level: 'watch' }, 'owner');
    assert.equal(grant.ok, true, grant.text);
    const side = join(work, 'alpha', '.tether');
    mkdirSync(side, { recursive: true });
    const ask = async (id) => {
        writeFileSync(join(side, 'asks.jsonl'), `${JSON.stringify({ id, op: 'files.list', args: { target: targetId, path: '~', why: 'what is there' }, at: new Date().toISOString() })}\n`, { flag: 'a' });
        tethers.pump();
        const file = join(side, 'answers.jsonl');
        for (let i = 0; i < 200; i++) { // eslint-disable-line no-await-in-loop
            if (existsSync(file)) { const got = readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((x) => x.ask === id && x.held !== true); if (got) return got; }
            await new Promise((r) => setTimeout(r, 5)); // eslint-disable-line no-await-in-loop
        }
        throw new Error(`${id} not answered`);
    };
    const before = minted;
    const one = await ask('q1');
    assert.equal(one.ok, true, one.text);
    assert.match(one.text, /Reports\//);
    const two = await ask('q2');
    assert.equal(two.ok, true, two.text);
    assert.equal(minted, before + 2, 'a token near its end is minted again at the next use');
    assert.equal(bearers.at(-1), `Bearer gdrive-access-${minted}`, 'the newest token is the one sent');
    /* No token in any file of the agent's, nor in the keeper's store and journal. */
    const files = [side, join(dir, 'tether')].flatMap((d) => readdirSync(d, { recursive: true }).map((f) => join(d, f))).filter((f) => statSync(f).isFile());
    for (const f of files) { const text = readFileSync(f, 'utf8'); assert.ok(!/gdrive-access-|the-refresh-token/.test(text), `${f}: no token`); }
});
