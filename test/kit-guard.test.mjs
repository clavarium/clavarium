/* ONE STANDARD PER PIECE (15-12): the kit (web/kit.js) draws the small pieces every screen shares. This guard
   fails when a screen draws one of them again BY HAND, outside the kit: a switch, a status point, a confirmation,
   a chip, a spinner, a hand-drawn icon.

   What is there today is listed in ALLOWED, a count per rule and file: the test passes with it, and fails on
   any NEW one. A count may only go down: once a place moves to the kit, lower its number here (the test says
   which); never raise one -- use the kit function the message names. Comment lines are not read.
   Inventory and the plan: composants-inventaire-1512.md (the operator's notes). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const WEB = new URL('../web/', import.meta.url);
const FILES = [...readdirSync(WEB).filter((f) => f.endsWith('.js') && f !== 'kit.js').sort(), 'index.html', 'style.css'];
const kindOf = (file) => (file.endsWith('.css') ? 'css' : 'code');

/* A rule: `where` the kind of file it reads; `rx` matched on each line (not a comment line); `names`: count the
   distinct names its first group catches (a family of CSS classes) instead of the lines; `use`: what to do instead. */
const RULES = {
    'switch-role': {
        where: 'code', rx: /role['"]?\s*[,=:]\s*['"]switch['"]/,
        use: 'a yes/no is KIT.Switch({ on, label, onChange }) -- never a role=switch button of its own',
    },
    'switch-knob-css': {
        where: 'css', rx: /\[aria-(?:checked|pressed)="true"\]::after\s*\{[^}]*(?:translateX|left:)/,
        use: 'a switch is drawn once, by Parley\'s kit (.parley-switch, parley-ui.css) through KIT.Switch: no knob in style.css',
    },
    'on-off-buttons': {
        where: 'code', rx: /<button[^>]*data-on="(?:true|false)"[^>]*>(?:On|Off)<\/button>|\[\['on', ?'On'\], ?\['off', ?'Off'\]\]/,
        use: 'On | Off as two buttons is a yes/no: KIT.Switch (a choice between two NAMED things stays KIT.Segmented)',
    },
    'checkbox-setting': {
        where: 'code', rx: /set-row.*type="checkbox"|type="checkbox".*set-row/,
        use: 'a yes/no setting on a .set-row is KIT.Switch, not a tick box (a tick in a list of many stays a checkbox)',
    },
    'dot-class': {
        where: 'code', rx: /(?:class(?:Name)?\s*[=:]\s*|el\('[a-z]+',\s*)['"][^'"]*(?<![\w-])((?!(?:parley-)?state-dot\b)[a-z]+(?:-[a-z]+)*-dot)\b/, names: true,
        use: 'a status point is KIT.StatusDot({ state, label }) (Parley\'s point, class state-dot, data-state: problem|wait|work|busy|warn|ok|sleep)',
    },
    'dot-css': {
        where: 'css', rx: /^(?!.*(?:state-dot|kit-))([^{]*?)\{[^}]*\bwidth:\s*(?:[0-9]px|1[0-2]px|\.[0-7]\d*em)[^}]*border-radius:\s*50%/, names: true,
        use: 'a small round mark is .state-dot (KIT.StatusDot, Parley\'s point; its colour a --state-* token) for a state, KIT.loading / KIT.Bone while it loads',
    },
    'confirm-by-hand': {
        where: 'code', rx: /alertdialog|(?:className\s*=\s*|class="|el\('[a-z]+',\s*|classList\.add\()['"]?[^'"]*(?<![\w-])confirm(?![\w-])/,
        use: 'confirm in place with KIT.InlineConfirm(button, { question, yes, onYes }) (Parley\'s; or { element } for a holder of the page): Cancel first and focused, the action last, Escape cancels',
    },
    'native-confirm': {
        where: 'code', rx: /\b(?:window\.)?(?:confirm|alert|prompt)\(\s*['"`]/,
        use: 'no browser box: KIT.InlineConfirm for a question, a status line for a message',
    },
    'segmented-class': {
        where: 'code', rx: /(?:className\s*=\s*|class="|el\('[a-z]+',\s*|class:\s*)['"]?[^'"]*(?<![\w-])(levels|choices|seg|md-switch|lk-seg|views|as-view)(?![\w-])/,
        use: 'one of a few is KIT.Segmented({ options, value, label, onChange }) -- it sets aria-pressed itself',
    },
    'pressed-loop': {
        where: 'code', rx: /for \(const (\w+) of .*?\) \{? ?\1\.setAttribute\('aria-pressed'|\.forEach\(\(?(\w+)\)? => \{? ?\2\.setAttribute\('aria-pressed'/,
        use: 'a loop that presses one button of a group is KIT.Segmented (its .set(value))',
    },
    'chip-css': {
        where: 'css', rx: /(?<![\w-])\.((?!kit-|hljs-|d2h-)[a-z0-9-]*(?:chip|badge|pill)s?)(?![\w-])/, names: true,
        use: 'a chip or a badge is KIT.Chips([{ text, tone, icon }]) (.kit-chip): no new chip family in style.css',
    },
    'loading-css': {
        where: 'css', rx: /@keyframes ((?!kit-)[\w-]*(?:spin|shimmer|turn)[\w-]*)/, names: true,
        use: 'while it loads: KIT.loading(box) and KIT.Bone() (kit-shimmer, kit-settle) -- no spinner of its own',
    },
    'loading-words': {
        where: 'code', rx: /['"`>](?:Loading|Reading|Looking)(?:\.\.\.|…)/,
        use: 'while it loads: KIT.loading(box) with KIT.Bone() in place of what comes -- not a "Loading..." line',
    },
    'svg-by-hand': {
        where: 'code', rx: /<svg class="ic"[^>]*>\s*<(?:path|rect|circle)/,
        use: 'an icon comes from the set: window.clavariumIcons.icon(name) (Lucide, ui/parley-icons.js)',
    },
};

/* TODAY'S HAND-MADE PIECES (15-12), rule -> file -> count. Only ever LOWER these. */
const ALLOWED = {
    'switch-role': {},
    'switch-knob-css': {},
    'on-off-buttons': {},
    'checkbox-setting': {},
    'dot-class': { 'app.js': 1, 'features.js': 1 },
    'dot-css': { 'style.css': 18 },
    'confirm-by-hand': { 'app.js': 3, 'index.html': 1 },
    'native-confirm': {},
    'segmented-class': {},
    'pressed-loop': {},
    /* 20 (18-12): .parley-refchip, Parley's own chip of a list, dressed as a card (app.js dressListChips): no new family. */
    'chip-css': { 'style.css': 20 },
    'loading-css': { 'style.css': 5 },
    'loading-words': { 'app.js': 14 },
    'svg-by-hand': { 'app.js': 4, 'index.html': 7 },
};

const COMMENT = /^\s*(?:\/\*|\*|\/\/|<!--)/;
const source = Object.fromEntries(FILES.map((f) => [f, readFileSync(new URL(f, WEB), 'utf8').split('\n')]));

/* What a rule finds in a file: the lines (file:line), and the count the allowlist is kept in. */
function found(rule, file) {
    const lines = []; const names = new Set();
    source[file].forEach((text, i) => {
        if (COMMENT.test(text)) return;
        const m = rule.rx.exec(text);
        if (!m) return;
        lines.push(`${file}:${i + 1}`);
        if (rule.names) names.add((m[1] ?? m[0]).trim());
    });
    return { lines, count: rule.names ? names.size : lines.length, names: [...names] };
}

test('every rule names a kit function to use instead, and the allowlist names only known rules', () => {
    for (const [id, rule] of Object.entries(RULES)) assert.match(rule.use, /KIT\.|kit-|clavariumIcons/, id);
    for (const id of Object.keys(ALLOWED)) assert.ok(RULES[id], `ALLOWED names an unknown rule: ${id}`);
    const kit = readFileSync(new URL('kit.js', WEB), 'utf8');
    for (const fn of ['StatusDot', 'Switch', 'Segmented', 'InlineConfirm', 'Chips', 'Bone', 'loading']) assert.match(kit, new RegExp(`\\b${fn},|\\b${fn}\\s*\\}`), `the kit still exports ${fn}`);
});

for (const [id, rule] of Object.entries(RULES)) {
    test(`no new hand-made piece: ${id}`, () => {
        for (const file of FILES.filter((f) => kindOf(f) === rule.where)) {
            const { lines, count, names } = found(rule, file);
            const allowed = ALLOWED[id]?.[file] ?? 0;
            assert.ok(count <= allowed, [
                `${file}: ${count} hand-made "${id}" where ${allowed} ${allowed === 1 ? 'is' : 'are'} allowed.`,
                `Instead: ${rule.use}.`,
                `Found at: ${lines.join(' ')}${names.length ? ` (${names.join(', ')})` : ''}`,
            ].join('\n'));
            /* One moved to the kit: the allowance goes down with it, so it cannot come back unseen. */
            assert.ok(count >= allowed, `${file}: "${id}" is down to ${count} (good): lower ALLOWED['${id}']['${file}'] from ${allowed} to ${count} in test/kit-guard.test.mjs.`);
        }
    });
}

test('the guard sees a new hand-made piece (its own patterns, checked on samples)', () => {
    const hits = (id, line) => RULES[id].rx.test(line);
    assert.ok(hits('switch-role', "b.setAttribute('role', 'switch');"));
    assert.ok(hits('switch-role', '<button role="switch" aria-checked="false">'));
    assert.ok(hits('on-off-buttons', '<div class="levels" id="x"><button type="button" data-on="true">On</button>'));
    assert.ok(hits('checkbox-setting', '<div class="set-row"><input type="checkbox" id="y"></div>'));
    assert.ok(hits('dot-class', "const d = el('span', 'busy-dot');"));
    assert.ok(!hits('dot-class', "const d = el('span', 'state-dot');"));
    assert.ok(!hits('dot-class', '<span class="state-dot parley-state-dot" data-state="ok"></span>'), 'Parley\'s point, written in a page');
    assert.ok(hits('dot-css', '.foo-mark { width: 8px; height: 8px; border-radius: 50%; }'));
    assert.ok(!hits('dot-css', '.state-dot { width: 9px; height: 9px; border-radius: 50%; }'));
    assert.ok(!hits('dot-css', '.avatar { width: 32px; height: 32px; border-radius: 50%; }'));
    assert.ok(hits('confirm-by-hand', "ask.setAttribute('role', 'alertdialog');"));
    assert.ok(hits('confirm-by-hand', "acts.classList.add('confirm');"));
    assert.ok(!hits('confirm-by-hand', "if (error.kind === 'confirm-shared') {"));
    assert.ok(hits('native-confirm', "if (!confirm('Delete it?')) return;"));
    assert.ok(hits('segmented-class', "const g = el('div', 'levels');"));
    assert.ok(!hits('segmented-class', "const levels = KIT.rightsFor(type, 'device');"));
    assert.ok(hits('pressed-loop', "for (const b of $('theme').children) b.setAttribute('aria-pressed', String(on));"));
    assert.ok(hits('chip-css', '.new-chip { border-radius: 999px; }'));
    assert.ok(!hits('chip-css', '.kit-chip { border-radius: 999px; }'));
    assert.ok(hits('loading-css', '@keyframes my-spin { to { transform: rotate(360deg); } }'));
    assert.ok(!hits('loading-css', '@keyframes kit-shimmer { }'));
    assert.ok(hits('loading-words', "note.textContent = 'Loading...';"));
    assert.ok(hits('svg-by-hand', 'icon.innerHTML = \'<svg class="ic" viewBox="0 0 24 24"><path d="M1 1"/></svg>\';'));
});
