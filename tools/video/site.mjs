/* THE SITE, OFFLINE, IN A FILMED BROWSER (18-12): the install tutorials film the site's own install page. The
 * browser filmed is given docs/ under its real address (clavarium.org), and a small stand-in image under the image's
 * address, so that the download, its checksum and the settings written into it are the page's own; anything else
 * stays off (no CDN, no remarks tool). Used by scenarios/install-*.mjs. */
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, normalize } from 'node:path';
import { REPO } from './stage.mjs';

export const SITE = 'https://clavarium.org/';
const IMAGES = 'https://clavarium.github.io/install-image/';

/* The stand-in image: two parts, its settings slot (4096 bytes starting with "{") where the real one has it. */
function standIn() {
    const part = 3 * 1024 * 1024; const size = 2 * part; const offset = 1024 * 1024;
    const img = Buffer.alloc(size, 0x5a);
    img.fill(0x20, offset, offset + 4096); img.write('{}', offset);
    const sha256 = createHash('sha256').update(img).digest('hex');
    return { img, part, manifest: { size, sha256, settings_offset: offset, parts: [{ name: 'part-0.bin', size: part }, { name: 'part-1.bin', size: part }] } };
}

const TYPES = { html: 'text/html', css: 'text/css', js: 'text/javascript', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', json: 'application/json', woff2: 'font/woff2', ico: 'image/x-icon' };

/* The site and the image, served to the filmed browser only; anything else stays off (no CDN, no remarks tool). */
/* `more`: other made-up origins this film needs ({ 'https://terminal.example': (url) => ({ contentType, body }) }). */
export async function offline(context, more = {}) {
    const docs = join(REPO, 'docs');
    const { img, part, manifest } = standIn();
    await context.route('**/*', async (route) => {
        const url = new URL(route.request().url());
        if (url.origin === new URL(SITE).origin) {
            const file = normalize(join(docs, decodeURIComponent(url.pathname)));
            if (!file.startsWith(docs) || !existsSync(file)) return route.fulfill({ status: 404, body: '' });
            return route.fulfill({ status: 200, contentType: TYPES[file.split('.').pop()] ?? 'application/octet-stream', body: readFileSync(file) });
        }
        if (url.href.startsWith(IMAGES)) {
            const name = url.pathname.split('/').pop();
            if (name === 'manifest.json') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(manifest) });
            const i = manifest.parts.findIndex((p) => p.name === name);
            if (i >= 0) return route.fulfill({ status: 200, contentType: 'application/octet-stream', body: img.subarray(i * part, (i + 1) * part) });
            return route.fulfill({ status: 404, body: '' });
        }
        if (more[url.origin]) { const r = await more[url.origin](url); return r ? route.fulfill({ status: 200, ...r }) : route.fulfill({ status: 404, body: '' }); }
        if (url.hostname === '127.0.0.1' || url.hostname === 'localhost') return route.continue();
        return route.abort();
    });
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: SITE.slice(0, -1) }).catch(() => {});
}
