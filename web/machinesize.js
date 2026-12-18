/* A MACHINE'S SIZES, ONE SOURCE (Lots #618, 18-12): the steps of memory, cores, disk and work folder that Settings ›
 * Machine offers, their labels, and what a size proposed in the chat becomes -- read by the page (Settings fills its
 * lists from here; the chat's card says its before -> after with these words) and by the server (server/proposals.mjs
 * snaps what an AI or the server proposes to these very steps). One file, no second copy of the rule.
 *
 * Pure (test/machinesize.test.mjs, the server: loaded with node:vm):
 *   sizeWords(mb)                 '512 MB', '4 GB', '1.5 GB'
 *   readSize(text, unit)          '20G', '4096M', '2' -> megabytes ('mb') or gigabytes ('gb'); null when it is none
 *   sizeOptions(here)             { memory, cpus, disk }: [{ value, label }], as Settings › Machine lists them
 *   workOptions(d, said?)         its work folder's: [{ value, label, disabled }] (d: GET .../work-size)
 *   snap(options, want)           the smallest step at or above `want` that may be chosen, else the largest; null if none
 *   proposed(here, work, asked)   { memoryMb?, cpus?, diskGb?, workMb? }: only what changes, each on a step of Settings
 *   nextWork(work)                the next work folder step up, or null
 *   changes(here, work, p)        [{ key, before, after }]: one line per size that changes, in Settings' words
 *   restarts(p)                   whether applying it restarts the machine (memory, cores, disk; not the work folder) */
((root) => {
    const MEMORY_CHOICES = [768, 1024, 1536, 2048, 3072, 4096, 6144, 8192, 12288, 16384];
    const DISK_CHOICES = [8, 10, 16, 20, 32, 48, 64, 96, 128, 192, 256];
    const WORK_CHOICES_GB = [1, 2, 5, 10, 20, 50, 100, 200];
    const DISK_DEFAULT_GB = 8;
    const english = (key, t, v) => String(t).replace(/\{(\w+)\}/g, (all, k) => (v && v[k] !== undefined ? String(v[k]) : all));

    const sizeWords = (mb) => (mb >= 1024 ? `${Number.isInteger(mb / 1024) ? mb / 1024 : (mb / 1024).toFixed(1)} GB` : `${mb} MB`);

    /* '20G', '20 GB', '4096M', '1.5g', '2': a size in `unit` ('mb' or 'gb'), whole. A bare number is in `bare` (the unit
       its field speaks: GB for a disk or a work folder; for memory, GB up to 64 and MB beyond). */
    function readSize(text, unit = 'mb') {
        const m = /^\s*(\d+(?:\.\d+)?)\s*(t|tb|tib|g|gb|gib|m|mb|mib)?\s*$/i.exec(String(text ?? ''));
        if (!m) return null;
        const n = Number(m[1]);
        const u = (m[2] ?? '').toLowerCase()[0] ?? '';
        const mb = u === 't' ? n * 1024 * 1024 : u === 'g' ? n * 1024 : u === 'm' ? n : unit === 'gb' || n <= 64 ? n * 1024 : n;
        if (!Number.isFinite(mb) || mb <= 0) return null;
        return unit === 'gb' ? Math.ceil(mb / 1024) : Math.round(mb);
    }

    /* As Settings › Machine lists them: memory from what its tool needs (within its shared machine's), cores up to the
       server's, a disk only larger. */
    function sizeOptions(here) {
        const most = Math.max(here.hostCpus ?? 1, here.cpus ?? 1);
        const cpus = Array.from({ length: most }, (_, i) => i + 1).map((n) => ({ value: n, label: `${n}${n === (here.cpus ?? 1) ? ' (now)' : ''}${n === most && n > 1 ? ' (all of this server)' : ''}` }));
        const least = here.memoryMinMb ?? 512;
        const memory = [...new Set([...MEMORY_CHOICES.filter((m) => m >= least && (!here.sharedMachine || m <= (here.machineMb ?? m))), here.memoryMb])]
            .sort((a, b) => a - b).map((m) => ({ value: m, label: `${sizeWords(m)}${m === here.memoryMb ? ' (now)' : ''}${m === least ? ' (least for its tool)' : ''}` }));
        const now = here.diskGb ?? DISK_DEFAULT_GB;
        const disk = [...new Set([now, ...DISK_CHOICES.filter((d) => d > now)])].sort((a, b) => a - b).map((d) => ({ value: d, label: `${d} GB${d === now ? ' (now)' : ''}` }));
        return { memory, cpus, disk };
    }

    /* Its kept work folder: larger at once; smaller once its machine is stopped, never below what it holds with the
       margin the host keeps (64 MB and a tenth). `said(key, english, values)`: the page's words. */
    function workOptions(d, said = english) {
        if (!d) return [];
        const least = d.usedMb === null || d.usedMb === undefined ? d.sizeMb : d.usedMb + 64 + Math.floor(d.usedMb / 10);
        const sizes = [...new Set([d.sizeMb, ...WORK_CHOICES_GB.map((g) => g * 1024)])].filter((m) => m >= d.minMb && m <= d.maxMb).sort((a, b) => a - b);
        return sizes.map((m) => {
            const why = m === d.sizeMb ? said('set-work-now', '(now)') : m < least ? said('set-work-too-small', '(too small)') : m < d.sizeMb && d.running ? said('set-work-stop-first', '(stop it first)') : '';
            return { value: m, label: why ? `${sizeWords(m)} ${why}` : sizeWords(m), disabled: m !== d.sizeMb && (m < least || (m < d.sizeMb && d.running)) };
        });
    }

    function snap(options, want) {
        const open = options.filter((o) => !o.disabled).map((o) => o.value);
        if (!open.length || !Number.isFinite(want)) return null;
        return open.find((v) => v >= want) ?? open[open.length - 1];
    }

    /* What a proposal becomes: each size asked put on the step Settings would offer (the next one up, never past the
       largest), kept only when it changes something. In a shared machine only its memory limit is its own. */
    function proposed(here, work, asked = {}) {
        const o = sizeOptions(here); const out = {};
        const memory = asked.memoryMb !== undefined ? snap(o.memory, Number(asked.memoryMb)) : null;
        if (memory !== null && memory !== here.memoryMb) out.memoryMb = memory;
        if (!here.sharedMachine) {
            const cpus = asked.cpus !== undefined ? snap(o.cpus, Number(asked.cpus)) : null;
            if (cpus !== null && cpus !== (here.cpus ?? 1)) out.cpus = cpus;
            const disk = asked.diskGb !== undefined ? snap(o.disk, Number(asked.diskGb)) : null;
            if (disk !== null && disk !== (here.diskGb ?? DISK_DEFAULT_GB)) out.diskGb = disk;
        }
        if (work && asked.workMb !== undefined) {
            const w = snap(workOptions(work), Number(asked.workMb));
            if (w !== null && w !== work.sizeMb) out.workMb = w;
        }
        return out;
    }

    function nextWork(work) {
        if (!work) return null;
        return workOptions(work).find((o) => !o.disabled && o.value > work.sizeMb)?.value ?? null;
    }

    function changes(here, work, p) {
        const lines = [];
        if (p.memoryMb !== undefined) lines.push({ key: 'memory', before: sizeWords(here.memoryMb), after: sizeWords(p.memoryMb) });
        if (p.cpus !== undefined) lines.push({ key: 'cpus', before: String(here.cpus ?? 1), after: String(p.cpus) });
        if (p.diskGb !== undefined) lines.push({ key: 'disk', before: `${here.diskGb ?? DISK_DEFAULT_GB} GB`, after: `${p.diskGb} GB` });
        if (p.workMb !== undefined && work) lines.push({ key: 'work', before: sizeWords(work.sizeMb), after: sizeWords(p.workMb) });
        return lines;
    }

    const restarts = (p, here) => !here?.sharedMachine && (p.memoryMb !== undefined || p.cpus !== undefined || p.diskGb !== undefined);

    root.clavariumMachineSize = { MEMORY_CHOICES, DISK_CHOICES, WORK_CHOICES_GB, DISK_DEFAULT_GB, sizeWords, readSize, sizeOptions, workOptions, snap, proposed, nextWork, changes, restarts };
})(typeof window !== 'undefined' ? window : globalThis);
