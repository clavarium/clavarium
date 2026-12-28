/* SETTINGS IN FOUR TABS (19-12, first-glance audit, simplification 3): General, This device, Sharing & access,
   Advanced. Moved, never removed: every chapter of before is still there, in one of the four; what led to one (a
   feature's « set it here », the line at hand, a tab kept on a device) still lands on it. The gauges, the version,
   the Wi-Fi and « Restart… » are one discreet line atop Advanced, no longer above the tabs. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { REGISTRY } from '../server/features.mjs';
import { SETTINGS_WORDS_FR } from '../server/settingswords.mjs';

const web = (name) => readFileSync(new URL(`../web/${name}`, import.meta.url), 'utf8');
const html = web('index.html');
const settings = html.slice(html.indexOf('<div id="settings" class="sheet"'), html.indexOf('<form id="newconv"'));

/* Each section of Settings, its tab and its chapters, in the page's order. */
const sections = [...settings.matchAll(/<section class="settings-group" id="([^"]+)" data-group="([^"]+)"[^>]*>([\s\S]*?)(?=<section class="settings-group"|$)/g)]
    .map(([, id, group, body]) => ({ id, group, chapters: [...body.matchAll(/<details class="chapter" id="[^"]+" data-chapter="([^"]+)"/g)].map((m) => m[1]) }));
const where = Object.fromEntries(sections.flatMap((s) => s.chapters.map((c) => [c, s.group])));

/* Every chapter of Settings before the four (0.3.2-next.156), by its key. */
const BEFORE = ['s-features', 's-boxes', 's-general', 's-about', 's-screen', 's-alerts', 's-wake', 's-resources', 's-machines',
    's-operators', 's-apikeys', 's-network', 's-remote-screen', 's-words', 's-dictation', 's-shortcuts', 's-thread',
    's-updates', 's-binders', 's-events', 's-jobs', 's-load', 's-logs', 's-usage', 's-backup', 's-advanced'];

test('four tabs, in this order, said in French too', () => {
    const tabs = [...settings.matchAll(/<button type="button" role="tab" data-group="([^"]+)" data-said="([^"]+)">([^<]+)</g)].map((m) => [m[1], m[3], SETTINGS_WORDS_FR[m[2]]]);
    assert.deepEqual(tabs, [['general', 'General', 'Général'], ['device', 'This device', 'Cet appareil'], ['access', 'Sharing &amp; access', 'Partage et accès'], ['advanced', 'Advanced', 'Avancé']]);
    assert.deepEqual([...new Set(sections.map((s) => s.group))].sort(), ['access', 'advanced', 'device', 'general']);
});

test('no chapter removed: each one of before is in one of the four, once', () => {
    const all = sections.flatMap((s) => s.chapters);
    assert.deepEqual([...all].sort(), [...BEFORE].sort());
    assert.equal(new Set(all).size, all.length);
    assert.deepEqual(Object.fromEntries(BEFORE.map((c) => [c, where[c]])), {
        's-features': 'general', 's-general': 'general', 's-words': 'general', 's-dictation': 'general', 's-shortcuts': 'general', 's-thread': 'general',
        's-screen': 'device', 's-alerts': 'device', 's-wake': 'device',
        's-operators': 'access', 's-apikeys': 'access', 's-remote-screen': 'access', 's-binders': 'access',
        's-about': 'advanced', 's-resources': 'advanced', 's-machines': 'advanced', 's-network': 'advanced', 's-updates': 'advanced',
        's-events': 'advanced', 's-jobs': 'advanced', 's-load': 'advanced', 's-logs': 'advanced', 's-usage': 'advanced',
        's-backup': 'advanced', 's-advanced': 'advanced', 's-boxes': 'advanced',
    });
});

test('the line at hand (gauges, version, Wi-Fi, Restart…) is atop Advanced, not above the tabs', () => {
    const hand = settings.indexOf('id="settings-hand"');
    assert.ok(hand > settings.indexOf('id="settings-nav"'), 'below the tabs');
    const first = sections.find((s) => s.group === 'advanced');
    assert.ok(hand > settings.indexOf(`id="${first.id}"`) && hand < settings.indexOf('data-chapter="s-about"'), 'first thing of Advanced');
    for (const id of ['settings-tiles', 'settings-facts', 'hand-check', 'hand-activity', 'hand-restart']) assert.match(settings, new RegExp(`id="${id}"`), id);
});

test('what leads to a chapter still lands on it: features, the server\'s links, the page\'s own, a tab kept from before', async () => {
    const keys = new Set(sections.flatMap((s) => s.chapters));
    for (const r of REGISTRY) if (r.chapter?.startsWith('s-')) assert.ok(keys.has(r.chapter), `${r.id} → ${r.chapter}`);
    /* The server's links (an alert, a mail): ?open=settings&at=KEY opens the chapter s-KEY. */
    const { readdirSync } = await import('node:fs');
    const server = new URL('../server/', import.meta.url);
    for (const f of readdirSync(server).filter((n) => n.endsWith('.mjs'))) {
        for (const [, at] of readFileSync(new URL(f, server), 'utf8').matchAll(/open=settings&at=([a-z]+)/g)) assert.ok(keys.has(`s-${at}`), `${f}: at=${at}`);
    }
    const app = web('app.js');
    for (const [, key] of app.matchAll(/openChapter\('(s-[a-z-]+)'/g)) assert.ok(keys.has(key), key);
    assert.match(app, /const was = \{ resources: 'advanced', automatic: 'advanced', diagnostics: 'advanced', chat: 'general' \}/);
    /* A tab switched to by name: only one of the four. */
    for (const [, key] of app.matchAll(/showTab\?\.\('([a-z]+)'\)/g)) assert.ok(['general', 'device', 'access', 'advanced'].includes(key), key);
});
