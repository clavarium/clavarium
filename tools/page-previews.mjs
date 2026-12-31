#!/usr/bin/env node
/* The screenshot of each template of the picker (pagetemplates.mjs, KITS): the real rendering of the page, with the demo
 * frames of tools/page-demo-states.mjs (a timer, a list, a gauge), as a small JPEG, 480 px wide, in web/page-previews/.
 * Run it again after a change of a style or of a layout; a new template in the table gets its picture by itself.
 *
 *   node tools/page-previews.mjs [--base http://127.0.0.1:8097] [--out web/page-previews]
 *
 * The browser comes from the `playwright` package or from CLAVARIUM_E2E_PLAYWRIGHT (a folder holding index.mjs). */
import { mkdirSync, statSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { KITS } from '../server/pagetemplates.mjs';

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const out = opt('out') ?? fileURLToPath(new URL('../web/page-previews', import.meta.url));
const WIDTH = 480; const VIEW = [1200, 750]; const MAX_BYTES = 150 * 1024;
mkdirSync(out, { recursive: true });

let base = opt('base'); let server;
if (!base) {
    base = 'http://127.0.0.1:8097';
    server = spawn(process.execPath, [fileURLToPath(new URL('./page-fake-server.mjs', import.meta.url)), '--port', '8097'], { stdio: 'ignore' });
    await new Promise((r) => setTimeout(r, 800));
}
const pw = await (async () => {
    for (const from of [process.env.CLAVARIUM_E2E_PLAYWRIGHT && `${process.env.CLAVARIUM_E2E_PLAYWRIGHT}/index.mjs`, 'playwright']) {
        if (!from) continue;
        try { return await import(from); } catch { /* next */ }
    }
    throw new Error('no playwright: set CLAVARIUM_E2E_PLAYWRIGHT');
})();
const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
let failed = false;
try {
    for (const k of KITS) {
        const ctx = await browser.newContext({ viewport: { width: VIEW[0], height: VIEW[1] }, deviceScaleFactor: WIDTH / VIEW[0], colorScheme: 'dark' });
        const page = await ctx.newPage();
        await page.goto(`${base}/c/page/demo?template=${k.layout}&style=${k.style}`, { waitUntil: 'load' });
        await page.waitForSelector('.pg-iframe', { timeout: 8000 });
        await page.waitForTimeout(1500);
        const file = `${out}/${k.id}.jpg`;
        await page.screenshot({ path: file, type: 'jpeg', quality: 72 });
        const size = statSync(file).size;
        console.log(`${k.id}: ${size} bytes`);
        if (size > MAX_BYTES) { console.error(`${k.id} is over ${MAX_BYTES} bytes`); failed = true; }
        await ctx.close();
    }
} finally { await browser.close(); server?.kill(); }
if (failed) process.exit(1);
