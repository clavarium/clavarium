/* Interactive displays, the review's checks that read the sources: the name of the function has ONE source (PAGE_NAME in
   pages.mjs), the isPrivate stub is named and armed, the demo tools do not drift from the templates, the test manifest
   knows the feature. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { Pages, PAGE_NAME } from '../server/pages.mjs';
import { TEMPLATES, TEMPLATE_IDS, STYLE_IDS, SIZES, ZONES, LIMITS } from '../server/pagetemplates.mjs';
import { demoState, TEMPLATES as DEMO_TEMPLATES, STYLES as DEMO_STYLES } from '../tools/page-demo-states.mjs';
import { loadManifest } from '../tools/test-select.mjs';
import { domainOf } from '../tools/test-coverage.mjs';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

/* The words of a source that a person or an AI reads: its string literals, comments out. */
const literals = (source) => {
    const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1').replace(/<!--[\s\S]*?-->/g, '');
    return [...code.matchAll(/(['"`])((?:\\.|(?!\1)[^\\\n])*)\1/g)].map((m) => m[2]);
};
/* The word standing alone ("New page", "No pages yet"), not a name made with it (page_send, /c/page/, pages-ui, page.js). */
const WORD = /(?<![\w\-./_$])pages?(?![\w\-./_])/i;

test('the name of the function is written once: PAGE_NAME is the only source of the word in what is shown', () => {
    assert.equal(typeof PAGE_NAME, 'string');
    const files = ['web/pages-ui.js', ...readdirSync(new URL('web/page/', root)).filter((f) => f.endsWith('.js')).map((f) => `web/page/${f}`),
        'server/pagehttp.mjs', 'server/pagetools.mjs', 'server/pagetemplates.mjs'];
    const found = [];
    for (const f of files) for (const text of literals(read(f))) if (text !== 'page' && WORD.test(text)) found.push(`${f}: ${text.slice(0, 80)}`);
    assert.deepEqual(found, [], 'a literal says the name: build it from PAGE_NAME (the API gives it as `name`)');
    /* the shell's title and the chapter's title are filled, never written in the file */
    assert.match(read('web/page/index.html'), /<title><\/title>/);
    assert.doesNotMatch(read('web/page/index.html').replace(/<!--[\s\S]*?-->/g, ''), />\s*Pages?\s*</);
    /* it is an asset now: no chapter of its own in Settings, and the page's own files never write the name */
    assert.equal(read('web/index.html').includes('settings-ch-pages'), false);
    for (const f of ['web/app.js', 'web/kit.js', 'server/settingswords.mjs']) assert.equal(read(f).includes(PAGE_NAME), false, `${f} does not write the name`);
    assert.match(read('web/app.js'), /const pagesName = \(\) => PAGES\(\)\?\.state\.name/);
    /* the target Tether shows, and the bare shell, come from it */
    const tethers = read('server/tethers.mjs').split('\n').filter((l) => l.includes('PAGE_TARGET') && l.includes('putTarget'));
    assert.ok(tethers.length === 1 && /title: PAGE_NAME/.test(tethers[0]), 'the Tether target is titled by PAGE_NAME');
    assert.match(read('server/pagehttp.mjs'), /const BARE_SHELL = `[^`]*\$\{PAGE_NAME\}/);
    assert.match(read('tools/page-demo-states.mjs'), /name: PAGE_NAME/);
});

test('the isPrivate stub: no private conversation exists yet, the rule is armed by the callback', () => {
    /* with the stub, an open page is still refused a conversation without the person's confirmation */
    const pages = new Pages({ file: '', exists: () => true, isPrivate: () => false });
    const { page } = pages.create({ title: 'Hall', template: 'tabs', access: 'none' });
    assert.throws(() => pages.attach(page.id, 'kitchen'), (e) => e.status === 409);
    assert.ok(pages.attach(page.id, 'kitchen', { share: true }));
    /* and the day the callback says private, the same call is refused whatever is confirmed */
    const armed = new Pages({ file: '', exists: () => true, isPrivate: (c) => c === 'diary' });
    const open = armed.create({ title: 'Hall', template: 'tabs', access: 'code' }).page;
    assert.throws(() => armed.attach(open.id, 'diary', { share: true }), (e) => e.status === 403);
});

test('the demo tools do not drift from the templates: every template and style they draw exists, and obeys it', () => {
    assert.deepEqual([...DEMO_TEMPLATES].sort(), [...TEMPLATE_IDS].sort());
    assert.deepEqual([...DEMO_STYLES].sort(), [...STYLE_IDS].sort());
    const fake = read('tools/page-fake-server.mjs');
    const id = /const ID = \/\^\(demo\|nosocket\)-\(([^)]*)\)-\(([^)]*)\)/.exec(fake);
    assert.ok(id, 'the fake server names its templates and styles');
    assert.deepEqual(id[1].split('|').sort(), [...TEMPLATE_IDS].sort());
    assert.deepEqual(id[2].split('|').sort(), [...STYLE_IDS].sort());
    for (const template of TEMPLATE_IDS) for (const style of STYLE_IDS) {
        const state = demoState(template, style, { now: 0 });
        const d = TEMPLATES[template];
        assert.deepEqual([state.page.template, state.page.style], [template, style]);
        assert.equal(state.name, PAGE_NAME);
        const n = state.page.frames.length;
        assert.ok(n >= d.frames.min && n <= d.frames.max, `${template}/${style}: ${n} frames`);
        for (const f of state.page.frames) {
            assert.ok(f.name.length <= LIMITS.nameChars, `${template}: name "${f.name}"`);
            assert.ok(Buffer.byteLength(f.html) <= LIMITS.htmlBytes, `${template}: ${f.id} too big`);
            if (f.size !== undefined) assert.ok(template === 'boxes' && Object.hasOwn(SIZES, f.size), `${template}: size ${f.size}`);
            if (f.zone !== undefined) assert.ok(template === 'focus' && ZONES.includes(f.zone), `${template}: zone ${f.zone}`);
        }
        if (template === 'focus') {
            assert.equal(state.page.frames.filter((f) => f.zone === 'main').length, 1);
            assert.ok(state.page.frames.filter((f) => f.zone === 'rail').length <= LIMITS.railMax);
        }
    }
});

test('the test manifest knows the feature: its sources are one domain, and pageversion.mjs stays with the updates', () => {
    const manifest = loadManifest();
    for (const f of ['server/pages.mjs', 'server/pagehttp.mjs', 'server/pagetemplates.mjs', 'server/pagetools.mjs', 'web/pages-ui.js', 'web/page/page.js', 'web/page/styles/lcars.css', 'tools/page-demo-states.mjs']) assert.equal(domainOf(manifest, f), 'pages', f);
    assert.equal(domainOf(manifest, 'server/pageversion.mjs'), 'mises-a-jour', 'the pattern does not swallow the Annotepage version file');
    assert.ok(manifest.features.pages);
});
