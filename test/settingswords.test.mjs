/* The words of the settings pages in French (server/settingswords.mjs): every key the page asks for has its French,
   one short line each; English is the page's own. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SETTINGS_WORDS_FR, settingsWords } from '../server/settingswords.mjs';

const web = (name) => readFileSync(new URL(`../web/${name}`, import.meta.url), 'utf8');

test('every settings word the page asks for has its French; English is the page\'s own', () => {
    const asked = new Set([
        ...[...web('index.html').matchAll(/data-said="(set-[a-z0-9-]+)"/g)].map((m) => m[1]),
        ...[...web('app.js').matchAll(/uiSaid\('(set-[a-z0-9-]+)'/g)].map((m) => m[1]),
        ...[...web('app.js').matchAll(/\? '(set-[a-z0-9-]+)' : '(set-[a-z0-9-]+)'/g)].flatMap((m) => [m[1], m[2]]),
        /* The top bar's way back (kit.js TopBar): its label's key, and its sign's (data-said-label). */
        ...[...web('app.js').matchAll(/(?:said|saidLabel|Back|Conversations)\s*[:=]\s*'(set-[a-z0-9-]+)'/g)].map((m) => m[1]),
    ]);
    assert.ok(asked.size > 40, `${asked.size} keys`);
    const missing = [...asked].filter((k) => !(k in SETTINGS_WORDS_FR));
    assert.deepEqual(missing, []);
    assert.deepEqual(settingsWords('en-GB'), {});
    assert.equal(settingsWords('fr-FR')['set-tab-chat'], 'Chat et voix');
});

test('one short line each, the same {fills} as in English', () => {
    for (const [key, fr] of Object.entries(SETTINGS_WORDS_FR)) {
        assert.ok(fr.length <= 48 && !fr.includes('\n'), `${key}: ${fr}`);
        const en = web('app.js').match(new RegExp(`uiSaid\\('${key}', '((?:[^'\\\\]|\\\\.)*)'`))?.[1];
        if (en) assert.deepEqual([...fr.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort(), [...en.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort(), key);
    }
});

test('the top bar\'s way back is said in French: one word, its English the page\'s', () => {
    const app = web('app.js');
    for (const key of ['set-back', 'set-back-convs']) assert.ok(app.includes(`'${key}'`), key);
    assert.equal(SETTINGS_WORDS_FR['set-back'], 'Retour');
    assert.equal(SETTINGS_WORDS_FR['set-back-convs'], 'Conversations');
});

test('the voice box wizard: everyday words, French and English, one idea a line (20-12)', () => {
    const app = web('app.js');
    const html = web('index.html');
    const fr = SETTINGS_WORDS_FR;
    assert.equal(fr['bx-install'], 'Installer le logiciel du boîtier');
    assert.equal(fr['set-na-step-program'], 'Installer');
    assert.equal(fr['bx-plug-title'], 'Branchez le boîtier à cet appareil.');
    assert.equal(fr['bx-where-q'], 'Dans quelle conversation parlera-t-il ?');
    assert.equal(fr['bx-room-q'], 'Dans quelle pièce est-il ?');
    assert.equal(fr['bx-save'], 'Terminer');
    assert.equal(fr['bx-no-cable-go'], 'Continuer sans câble');
    for (const key of ['bx-pair-3', 'bx-install', 'bx-plug-title', 'bx-where-q', 'bx-room-q', 'bx-no-cable-go', 'bx-pair-title', 'bx-pair-done', 'bx-wifi-title', 'bx-usb-no', 'bx-usb-give']) {
        assert.ok(key in fr, `${key} has its French`);
        assert.ok(app.includes(`'${key}'`) || html.includes(`data-said="${key}"`), `${key} is asked for by the page`);
    }
    /* The words that made it hard are gone: « programmer », « son IA », « clé »/« code » up front. */
    for (const key of ['bx-no-image', 'bx-installed', 'bx-to-wifi', 'bx-programming', 'bx-download']) assert.doesNotMatch(fr[key] ?? '', /programm|\bIA\b|propre Wi-Fi|Sans câble :/, key);
    assert.doesNotMatch(app, /uiSaid\('bx-program',/);
});

test('the Wi-Fi step says each case in its own line (21-12): password, silence, silence at the join, 2.4 GHz', () => {
    const fr = SETTINGS_WORDS_FR;
    assert.equal(fr['bw-err-connect'], 'Mot de passe refusé : vérifiez-le et réessayez');
    assert.equal(fr['bw-err-silent'], 'Le boîtier ne répond plus : branché, à portée ?');
    assert.equal(fr['bw-err-silent-join'], 'Rien reçu : réessayez ou revoyez le mot de passe');
    assert.equal(fr['bw-24ghz'], 'Le boîtier ne voit que les Wi-Fi 2,4 GHz');
    const app = web('app.js');
    for (const key of ['bw-err-connect', 'bw-err-silent', 'bw-err-silent-join', 'bw-24ghz', 'bw-err-pairing']) assert.ok(app.includes(`'${key}'`), key);
    assert.match(app, /uiSaid\('bw-err-connect', 'Password refused: check it and try again'\)/);
    assert.match(app, /uiSaid\('bw-24ghz', 'The box only sees 2.4 GHz Wi-Fi'\)/);
});

test('the machine short, said calmly in French (#710): the numbers filled, one short line, a calm title', () => {
    const fr = SETTINGS_WORDS_FR;
    assert.equal(fr['health-title'], 'Machine');
    assert.equal(fr['health-disk-high'], 'Disque à {pct} %.');
    assert.equal(fr['health-done-disk'], 'Fait : disque libéré ({from} % → {to} %).');
    for (const k of ['health-memory-high', 'health-work-high', 'health-done-work', 'health-done-memory', 'health-gone-disk', 'health-gone-memory', 'health-gone']) assert.ok(fr[k], k);
    for (const [k, v] of Object.entries(fr)) if (k.startsWith('health-')) assert.ok(v.length <= 48, `${k}: ${v.length}`);
});
