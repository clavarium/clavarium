/* THE TUTORIALS OF THE SITE (docs/tutorials, made by tools/video/make.mjs): each one's slides can be opened and
   downloaded, from its page and from the index of tutorials, and the slides file stands alone -- nothing loaded
   from elsewhere (pictures inside, no stylesheet or script from a server); its only links lead to the site itself
   (the index of tutorials behind the QR code, the related pages). Plain text reading, no browser. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'tutorials');
const SITE = `https://${readFileSync(join(DIR, '..', 'CNAME'), 'utf8').trim()}/`;
const read = (f) => readFileSync(join(DIR, f), 'utf8');
const names = readdirSync(DIR).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(read(f)).name);
const both = (html, name) => {
    assert.match(html, new RegExp(`<a href="${name}-slides\\.html">Open the slides</a>`), `${name}: open the slides`);
    assert.match(html, new RegExp(`<a href="${name}-slides\\.html" download="clavarium-tutorial-${name}-slides\\.html">Download the slides`), `${name}: download the slides`);
};

test('there is at least one tutorial, and an index of them', () => {
    assert.ok(names.length > 0);
    assert.match(read('index.html'), /class="exp-banner"/);
});

test('each tutorial page and the index offer its slides, to open and to download', () => {
    const index = read('index.html');
    for (const name of names) { both(read(`${name}.html`), name); both(index, name); }
});

test('each slides file stands alone: nothing loaded from elsewhere, links only to the site', () => {
    for (const name of names) {
        const html = read(`${name}-slides.html`).replace(/<!--[\s\S]*?-->/g, '');
        for (const m of html.matchAll(/\ssrc="([^"]*)"/g)) assert.match(m[1], /^data:/, `${name}: a picture from ${m[1].slice(0, 60)}`);
        assert.doesNotMatch(html, /<link\b|<script\b[^>]*\bsrc=|@import|url\((?!data:)/i, `${name}: something loaded from elsewhere`);
        const links = [...html.matchAll(/\shref="([^"]*)"/g)].map((m) => m[1]);
        for (const l of links) assert.ok(l.startsWith(SITE), `${name}: a link to ${l}`);
        assert.ok(links.includes(`${SITE}tutorials/`), `${name}: the QR code's link to the index`);
    }
});
