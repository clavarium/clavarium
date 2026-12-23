/* Preloaded (node --import) by tools/test-coverage.mjs in every process a test starts: notes the files of the repository
 * the process reads (pages served to a browser, scripts, fixtures), which V8 coverage cannot see. Written at exit into
 * $CLAVARIUM_READ_LOG/reads-<pid>.json. Nothing happens without that variable. */
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';

const dir = process.env.CLAVARIUM_READ_LOG;
if (dir) {
    const seen = new Set();
    const note = (p) => {
        try {
            if (p instanceof URL) p = fileURLToPath(p);
            if (typeof p === 'string') seen.add(resolve(p));
        } catch { /* not a path */ }
    };
    const wrap = (obj, name) => {
        const original = obj[name];
        if (typeof original !== 'function') return;
        obj[name] = function (p, ...rest) { note(p); return original.call(this, p, ...rest); };
    };
    for (const n of ['readFileSync', 'readFile', 'createReadStream']) wrap(fs, n);
    wrap(fs.promises, 'readFile');
    syncBuiltinESMExports();
    const write = fs.writeFileSync;
    process.on('exit', () => { try { write(join(dir, `reads-${process.pid}.json`), JSON.stringify([...seen])); } catch { /* the folder is gone */ } });
}
