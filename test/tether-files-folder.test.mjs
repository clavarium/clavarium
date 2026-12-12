import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { webdav } from 'clavarium-tether/connectors/webdav';
import { Vault } from '../server/vault.mjs';
import { Secrets } from '../server/secrets.mjs';
import { Store } from '../server/store.mjs';
import { Grants } from '../server/grants.mjs';
import { Vms } from '../server/vm.mjs';
import { Accounts } from '../server/accounts.mjs';
import { Tethers } from '../server/tethers.mjs';

/* ONE FOLDER, NOT THE WHOLE DRIVE (#521), host side through Tether's real webdav connector against a mocked WebDAV
   server: the probe lists the folder typed (not the drive's top, which is outside it), a folder not there is refused
   plainly and nothing is kept, and the target made keeps files.* inside it. */
test('a WebDAV folder given alone: the probe lists that folder, a wrong one is said, files.* stay inside it', async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'clv-fold-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const vms = new Vms(async () => ({ code: 0, stdout: '', stderr: '' }), ['vmm']);
    const secrets = new Secrets({ store: new Store(join(dir, 'secrets.json')), vault: new Vault(join(dir, 'vault.key')), vms, grants: new Grants() });
    const asked = [];
    const multi = (...items) => `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">${items.map(([href, isDir]) => `<d:response><d:href>${href}</d:href><d:propstat><d:prop><d:resourcetype>${isDir ? '<d:collection/>' : ''}</d:resourcetype></d:prop></d:propstat></d:response>`).join('')}</d:multistatus>`;
    const fetch = async (url, init = {}) => {
        const path = decodeURIComponent(new URL(String(url)).pathname);
        asked.push(`${init.method} ${path}`);
        if (init.method === 'PROPFIND' && /^\/dav\/Shared\/Clients\/?$/.test(path)) return new Response(multi(['/dav/Shared/Clients/', true], ['/dav/Shared/Clients/Quote.pdf', false]), { status: 207 });
        return new Response('', { status: 404 });
    };
    const work = join(dir, 'work'); mkdirSync(work);
    const tethers = new Tethers({ dataDir: dir, resources: { workFolder: (name) => { const f = join(work, name); mkdirSync(f, { recursive: true }); return f; } }, conversations: () => ['alpha'], secrets, connectors: { webdav: webdav({ fetch }) } });
    const accounts = new Accounts({ secrets, targets: { put: (spec) => tethers.store().putTarget(spec), all: () => tethers.store().targets() }, fetch, probe: (target, password) => tethers.probe(target, password) });

    const before = tethers.store().targets().length;
    await assert.rejects(accounts.classic({ user: 'drive-user', password: 'Pw-8', kinds: ['files'], webdav: 'https://drive.example.net/dav', folder: '/Shared/Nope' }), /^.*No such folder: \/Shared\/Nope$/);
    assert.equal(tethers.store().targets().length, before, 'nothing kept');
    const made = await accounts.classic({ user: 'drive-user', password: 'Pw-8', kinds: ['files'], webdav: 'https://drive.example.net/dav', folder: 'Shared/Clients/' });
    assert.ok(asked.includes('PROPFIND /dav/Shared/Clients'), asked.join(', '));
    assert.ok(!asked.includes('PROPFIND /dav'), 'the top of the drive is never listed');
    const target = tethers.store().target(made.targets[0].id);
    assert.equal(target.config.root, '/Shared/Clients');
    const conn = webdav({ fetch });
    const ctx = { agent: 'person:owner', secret: async () => 'Pw-8' };
    const listed = await conn.run('files.list', target, { path: '~' }, ctx);
    assert.match(JSON.stringify(listed), /Quote\.pdf/);
    await assert.rejects(conn.run('files.list', target, { path: '/' }, ctx), /outside the folder/);
    await assert.rejects(conn.run('files.list', target, { path: '~/..' }, ctx), /climbs above|outside/);
});
