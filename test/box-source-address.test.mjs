/* The address of a box program's repository, as an administrator types it (27-12): « owner/repo », a GitHub link (with or without
   .git, with a /tree/ tail), the ssh forms (user, host, path); all end as one https address;
   the same repository typed two ways is one line; the base source (Gambeli's) can be pointed elsewhere too; and nothing that is
   not a plain https address ever reaches git (sourceAddress stays strict). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BoxSources, GAMBELI_ID } from '../server/boxsources.mjs';

class MemoryFile { #v; constructor(v) { this.#v = v; } get() { return structuredClone(this.#v); } set(v) { this.#v = structuredClone(v); } }
/* Never reaches a network: every read fails calmly. */
const offline = async () => { throw new Error('offline'); };
const make = (over = {}) => new BoxSources({ file: new MemoryFile({}), dir: '/var/tmp/box-src-address-test', channel: () => 'stable', git: offline, ...over });
const GIT = 'git' + '@';
const ONE = 'https://github.com/octo/hello.git';

test('the usual ways of writing a GitHub repository all give the same https address', async () => {
    for (const given of ['octo/hello', 'octo/hello.git', 'github.com/octo/hello', 'https://github.com/octo/hello', 'https://github.com/octo/hello/', 'https://github.com/octo/hello.git',
        'https://github.com/octo/hello/tree/next', `${GIT}github.com:octo/hello.git`, `${GIT}github.com:octo/hello`, `ssh://${GIT}github.com/octo/hello.git`, ' octo/hello ']) {
        const s = make(); await s.add(given, { confirm: true });
        assert.equal(s.list().at(-1).url, ONE, `« ${given} »`);
        await s.refresh();
    }
});

test('the same repository typed two ways is one line; another host in ssh form becomes its https address', async () => {
    const s = make(); await s.add('octo/hello', { confirm: true });
    await assert.rejects(s.add(`${GIT}github.com:octo/hello.git`, { confirm: true }), /Already/);
    await assert.rejects(s.add('https://github.com/Octo/Hello', { confirm: true }), /Already/);
    await s.add(`${GIT}git.example.org:team/prog.git`, { confirm: true });
    assert.equal(s.list().at(-1).url, 'https://git.example.org/team/prog.git');
    await s.refresh();
});

test('what is refused says the format, short; nothing odd is ever given to git', async () => {
    const s = make();
    for (const bad of ['', 'hello', 'http://github.com/octo/hello', '-oProxyCommand=x', 'ext::sh -c id', `${GIT}-evil.example.org:a/b.git`, 'ssh://-oProxyCommand=x/a', 'octo/hello world', 'a/b/c', 'file:///etc', 'https://127.0.0.1/a/b.git', `${GIT}localhost:a/b.git`]) {
        await assert.rejects(s.add(bad, { confirm: true }), (e) => e.status === 400 && /Format/.test(e.message) && e.message.length < 60, `« ${bad} »`);
    }
    assert.equal(s.list().length, 1);
    assert.equal((await s.probe('hello')).problem.startsWith('Format'), true);
});

test('the base source (Gambeli) can be pointed at another address, in any usual form; its id and its box links stay', async () => {
    const file = new MemoryFile({}); const said = [];
    const s = make({ file, said: (x) => said.push(x) });
    await s.edit(GAMBELI_ID, { url: `${GIT}github.com:octo/hello.git` }, { confirm: true, by: 'me' });
    const row = s.list()[0];
    assert.deepEqual([row.id, row.builtin, row.url], [GAMBELI_ID, true, ONE]);
    assert.equal(make({ file }).list()[0].url, ONE, 'kept');
    assert.ok(said.some((x) => /edited/.test(x) && x.includes(ONE)), said.join('|'));
    await assert.rejects(async () => s.edit(GAMBELI_ID, { url: 'nope' }, { confirm: true }), /Format/);
    await s.refresh();
});
