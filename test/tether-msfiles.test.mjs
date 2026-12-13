import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { graph } from 'clavarium-tether/connectors/graph';
import { Vault } from '../server/vault.mjs';
import { Secrets } from '../server/secrets.mjs';
import { Store } from '../server/store.mjs';
import { Grants } from '../server/grants.mjs';
import { Vms } from '../server/vm.mjs';
import { Accounts } from '../server/accounts.mjs';
import { Tethers } from '../server/tethers.mjs';

/* END TO END, HOST SIDE (#521): a Microsoft account signed in with files, its OneDrive picked, given to a
   conversation, listed by it through Tether's real graph connector -- against a mocked Microsoft: the access token
   is minted from the host-only refresh token, again once it nears its end, and reaches no file of the agent's. */
test('a Microsoft drive picked runs files.list for a conversation, its token minted host-side and again past its end', async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'clv-msf-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const vms = new Vms(async () => ({ code: 0, stdout: '', stderr: '' }), ['vmm']);
    const secrets = new Secrets({ store: new Store(join(dir, 'secrets.json')), vault: new Vault(join(dir, 'vault.key')), vms, grants: new Grants() });
    let minted = 0; const bearers = [];
    const json = (status, body) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body });
    const fetch = async (url, init = {}) => {
        const u = String(url);
        if (u.includes('/oauth2/v2.0/token')) {
            minted += 1;
            const first = String(init.body).includes('grant_type=authorization_code');
            /* Short-lived: every use past the first needs a new one. */
            return json(200, { access_token: `graph-access-${minted}`, refresh_token: first ? 'the-refresh-token' : undefined, expires_in: 60, scope: 'https://graph.microsoft.com/Files.ReadWrite.All https://graph.microsoft.com/Sites.ReadWrite.All offline_access' });
        }
        bearers.push(init.headers?.Authorization);
        if (u.includes('/me/drive?')) return json(200, { id: 'b!own', name: 'OneDrive' });
        if (u.includes('/sites?search=') || u.includes('/me/followedSites')) return json(400, {});
        if (u.includes('/drives/b!own/root/children')) return json(200, { value: [{ name: 'Reports', folder: { childCount: 1 } }, { name: 'notes.txt', size: 12, file: {} }] });
        return json(404, {});
    };
    const work = join(dir, 'work'); mkdirSync(work);
    const resources = { workFolder: (name) => { const f = join(work, name); mkdirSync(f, { recursive: true }); return f; } };
    const tethers = new Tethers({ dataDir: dir, resources, conversations: () => ['alpha'], secrets, connectors: { graph: graph({ fetch }) } });
    const accounts = new Accounts({ secrets, targets: { put: (spec) => tethers.store().putTarget(spec), all: () => tethers.store().targets() }, fetch, probe: (target, token) => tethers.probe(target, token) });
    tethers.msGraph = (name, opts) => accounts.graphAccess(name, opts);

    const { url } = accounts.consent({ provider: 'microsoft', user: 'alice@example.com', kinds: ['files'] });
    const state = new URL(url).searchParams.get('state');
    const signed = await accounts.connect({ redirected: `http://127.0.0.1:47813/?code=c&state=${state}` });
    const { drives } = await accounts.drives({ pick: signed.files });
    assert.deepEqual(drives.map((d) => d.title), ['OneDrive — alice@example.com'], 'a personal account: its OneDrive only');
    const { targets } = await accounts.pickDrives({ pick: signed.files, drives: ['b!own'] });
    const targetId = targets[0].id;
    assert.equal(tethers.store().target(targetId).connector, 'graph');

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
    assert.equal(bearers.at(-1), `Bearer graph-access-${minted}`, 'the newest token is the one sent');
    /* No token in any file of the agent's, nor in the keeper's store and journal. */
    const files = [side, join(dir, 'tether')].flatMap((d) => readdirSync(d, { recursive: true }).map((f) => join(d, f))).filter((f) => statSync(f).isFile());
    for (const f of files) { const text = readFileSync(f, 'utf8'); assert.ok(!/graph-access-|the-refresh-token/.test(text), `${f}: no token`); }
});
