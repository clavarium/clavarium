/* A FILE THE PAGE ASKS FOR THAT THE PINNED TOOL DOES NOT SHIP IS A 404, NOT A HANG (26-12, beta 23 gate): the page
   imports Tether's usb-port.js (0.1.12) to know whether the tool lends its port; with Tether 0.1.11 pinned the file is
   not there, the read failed inside the request handler, nobody answered, and the page waited for ever (every e2e of the
   gate failed on it). A missing file is answered 404, so the page takes the old way at once. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startHome, FILES } from '../server/main.mjs';

test('a vendored file missing from the installed tool is answered 404, quickly', async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'clv-missing-'));
    const server = await startHome({ port: 0, host: ['true'], dataDir: dir, operators: ['owner@example.com'], publicOrigin: 'https://clav.example.com' });
    const was = FILES['/vendor/tether/usb-port.js'];
    FILES['/vendor/tether/usb-port.js'] = [join(dir, 'nowhere', 'usb-port.js'), 'text/javascript; charset=utf-8'];
    t.after(() => { if (was) FILES['/vendor/tether/usb-port.js'] = was; else delete FILES['/vendor/tether/usb-port.js']; server.close(); rmSync(dir, { recursive: true, force: true }); });
    const answer = await fetch(`http://127.0.0.1:${server.address().port}/vendor/tether/usb-port.js`, { headers: { 'x-forwarded-email': 'owner@example.com', origin: 'https://clav.example.com' }, signal: AbortSignal.timeout(3000) });
    assert.equal(answer.status, 404);
});
