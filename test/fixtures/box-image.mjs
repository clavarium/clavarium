/* A whole voice box image, made up (the merged one a cable writes at 0x0): bootloader header (0xE9, the chip), the
   partition table at 0x8000 as Gambeli's, the program's description at 0x20000. Tests only. */
export const FULL_SIZE = 0x820000;
const entry = (buf, at, type, sub, offset, size, name) => {
    buf[at] = 0xaa; buf[at + 1] = 0x50; buf[at + 2] = type; buf[at + 3] = sub;
    buf.writeUInt32LE(offset, at + 4); buf.writeUInt32LE(size, at + 8); buf.write(name, at + 12, 'latin1');
};
/* version '': the program says none (its description is absent). */
export function fullImage({ version = '0.1.60', chip = 9, size = FULL_SIZE, magic = 0xe9, table = true, nvsAt = 0x820000, appAt = 0x20000, fill = 0 } = {}) {
    const b = Buffer.alloc(size, fill);
    b[0] = magic; b[1] = 4; b[2] = 2; b[3] = 0x4f; b.writeUInt16LE(chip, 12);
    if (table) {
        let at = 0x8000;
        for (const e of [[1, 0, 0xf000, 0x2000, 'otadata'], [1, 1, 0x11000, 0x1000, 'phy_init'], [0, 0x10, appAt, 0x300000, 'ota_0'], [0, 0x11, 0x320000, 0x300000, 'ota_1'], [1, 0x82, 0x620000, 0x200000, 'model'], [1, 2, nvsAt, 0x6000, 'nvs']]) { entry(b, at, ...e); at += 32; }
        b[at] = 0xeb; b[at + 1] = 0xeb;
    }
    if (version && size > 0x20060) { b.writeUInt32LE(0xabcd5432, 0x20000 + 32); b.write(version, 0x20000 + 48, 'latin1'); }
    return b;
}
