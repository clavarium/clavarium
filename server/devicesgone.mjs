/* STANDALONE DEVICES ARE GONE (15-12): a phone or a tablet paired by a QR code, with no account, is no longer a way
 * in -- a person has an account (a member) instead. What they were given stays nowhere: at each start, the lines
 * of the one table of rights whose subject is a pairing (`pairing:<id>`) are taken out, once a copy of the table was
 * kept beside it; the devices' own file is put aside. Idempotent: with nothing left to take, nothing is done.
 *
 * Not a change of the data's format (dataformat.mjs): a release from before reads the table as it is now, with no
 * device in it -- going back stays allowed. */
import { copyFileSync, existsSync, renameSync } from 'node:fs';
import { join } from 'node:path';

export const BACKUP_SUFFIX = '.before-devices-removed';

/* `grants`: the table (grants.mjs). Returns { removed, backup, devicesFile }: the lines taken out, where the copy is. */
export function removeDevices(dataDir, grants, { log = (text) => console.log(text) } = {}) {
    const subjects = grants.subjects('pairing:');
    const removed = subjects.reduce((n, s) => n + grants.of(s).length, 0);
    const table = join(dataDir, 'grants.json');
    const backup = `${table}${BACKUP_SUFFIX}`;
    if (subjects.length) {
        if (existsSync(table) && !existsSync(backup)) copyFileSync(table, backup);
        for (const s of subjects) grants.forgetSubject(s);
        log(`devices: ${subjects.length} paired device${subjects.length === 1 ? '' : 's'} removed, ${removed} right${removed === 1 ? '' : 's'} taken out of the table (a copy: ${backup})`);
    }
    const file = join(dataDir, 'devices.json');
    const devicesFile = `${file}${BACKUP_SUFFIX}`;
    if (existsSync(file)) {
        renameSync(file, devicesFile);
        log(`devices: their file put aside (${devicesFile})`);
    }
    return { removed, backup: subjects.length ? backup : null, devicesFile: existsSync(devicesFile) ? devicesFile : null };
}
