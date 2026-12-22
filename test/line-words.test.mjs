/* THE SENTENCES A THREAD SHOWS, in the person's language (#717, 21-12): « Its work folder had come loose... » and
   « See what takes room » came in English in a French screen. Every line this server puts in a thread about its machine
   is a word of the dictionary (server/linewords.mjs), with its French, its fills, short; none is written out in English
   where the line is made. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { LINES, say, plain } from '../server/linewords.mjs';
import { SETTINGS_WORDS_FR } from '../server/settingswords.mjs';
import { removedLine } from '../server/linkguard.mjs';

const server = (name) => readFileSync(new URL(`../server/${name}`, import.meta.url), 'utf8');
const web = (name) => readFileSync(new URL(`../web/${name}`, import.meta.url), 'utf8');
const fillsOf = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

test('each line of a thread has its French, the same fills, and is short (48 characters at most)', () => {
    assert.ok(Object.keys(LINES).length > 40);
    for (const [key, en] of Object.entries(LINES)) {
        const fr = SETTINGS_WORDS_FR[key];
        assert.equal(typeof fr, 'string', `${key} has no French`);
        assert.deepEqual(fillsOf(fr), fillsOf(en), `${key}: the fills`);
        assert.ok(en.length <= 48, `${key}: English ${en.length} characters: ${en}`);
        assert.ok(fr.length <= 48, `${key}: French ${fr.length} characters: ${fr}`);
    }
    /* Every health word the server says in the thread (k: 'health-...' anywhere) too. */
    const keys = new Set(readdirSync(new URL('../server/', import.meta.url)).filter((f) => f.endsWith('.mjs')).flatMap((f) => [...server(f).matchAll(/\bk: '((?:health|line)-[a-z0-9-]+)'/g)].map((m) => m[1])));
    for (const k of keys) assert.ok(k in SETTINGS_WORDS_FR || k in LINES || /^line-(topic-request|topic-notice|topic-docket|docket|re-sent|open-mail|lease)/.test(k), `${k}: no French`);
});

test('a line is made with its English alongside, values filled; the plain text of a word is its English', () => {
    assert.deepEqual(say('line-remounted', { path: 'notes' }), { k: 'line-remounted', v: { path: 'notes' }, t: 'notes came loose: mounted again.' });
    assert.deepEqual(say('line-restarted'), { k: 'line-restarted', t: 'Tool restarted: its work goes on.' });
    assert.equal(plain(say('line-restarted-loose')), 'Work folder came loose: tool restarted.');
    assert.equal(plain('as it is'), 'as it is');
    assert.throws(() => say('line-nothing'), /No such line/);
});

test('a folder\'s broken link removed is said as a word, no longer in French only', () => {
    assert.deepEqual(removedLine({ folder: 'site', path: 'notes' }), say('line-link-removed', { folder: 'site', path: 'notes' }));
    assert.deepEqual(removedLine({ folder: 'site', path: 'a/node_modules' }), say('line-link-node', { folder: 'site' }));
});

/* THE AUDIT: no English sentence written out where a thread line is made (text, topic or brief of an event). The modules
   below say their lines otherwise (their own words, or data an AI or a person wrote); each gets its turn (#717). */
const STILL_ENGLISH = new Set(['gitkeeper.mjs', 'boxes.mjs', 'tethers.mjs', 'apikeys.mjs', 'api.mjs', 'rooms.mjs', 'wakeups.mjs']);
/* The journal (events) and the ownership journal are not a thread; an AI's docket is read by an AI, in English. */
const NOT_A_THREAD = new Set(['events.mjs', 'ownership.mjs']);
test('audit: the server writes no English sentence in a thread line (text, topic, brief); the words come from linewords.mjs', () => {
    const found = [];
    for (const file of readdirSync(new URL('../server/', import.meta.url)).filter((f) => f.endsWith('.mjs') && !STILL_ENGLISH.has(f) && !NOT_A_THREAD.has(f))) {
        server(file).split('\n').forEach((line, i) => {
            if (!/\b(?:talk\.event|#event|#line|this\.event|\.say\?\.)\(/.test(line) && !/\{ kind: ('[a-z-]+'|KIND)/.test(line)) return;
            if (/\bevents\.add\(|dockets\.post\(|\.post\(|#post\(|alerts\.tell\(|#alert\(/.test(line) && !/talk\.event\(/.test(line)) return;
            /* `text: 'x'`, text: `x ${y}`, topic: 'X' other than Machine/Timer/Wake-up, brief: 'X'. */
            for (const m of line.matchAll(/\b(text|topic|brief): (['`])((?:(?!\2).)*)\2/g)) {
                const [, field, , said] = m;
                if (field === 'topic' && /^(Machine|Timer|Wake-up)$/.test(said)) continue;
                if (/^\$\{[^}]*\}$/.test(said)) continue;
                found.push(`${file}:${i + 1} ${field}: ${said.slice(0, 50)}`);
            }
        });
    }
    assert.deepEqual(found, []);
});

test('the actions of a thread line are said by the screen\'s words, none in English where the label is made (app.js)', () => {
    const app = web('app.js');
    const labels = /const ACTIONS = \{([^\n]*)\};/.exec(app)?.[1] ?? '';
    assert.ok(labels.includes('uiSaid('), 'ACTIONS go through uiSaid');
    assert.doesNotMatch(labels, /: '(?:More memory|Give it more disk|See what takes room|Restart|See the terminal|Open the review|Show me the link|Accept|Refuse|Plug it in)/);
    assert.doesNotMatch(app, /gauge-more'; more\.textContent = 'See what takes room/);
    for (const key of ['set-act-memory', 'set-act-disk', 'set-act-room', 'set-act-restart', 'set-act-terminal', 'set-act-review', 'set-act-signinlink', 'set-act-seen', 'set-act-allow', 'set-act-deny', 'set-act-flash', 'set-act-commit', 'set-act-commits']) {
        assert.ok(app.includes(`'${key}'`), `${key} in app.js`);
        assert.equal(typeof SETTINGS_WORDS_FR[key], 'string', `${key} in French`);
        assert.ok(SETTINGS_WORDS_FR[key].length <= 30, `${key}: short`);
    }
    assert.equal(SETTINGS_WORDS_FR['set-act-room'], 'Voir ce qui prend de la place');
    assert.equal(SETTINGS_WORDS_FR['set-act-disk'], 'Plus de disque…');
});
