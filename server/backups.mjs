/* BACKUPS, AS SETTINGS SHOWS THEM (#609): where they go, how they went, what is not in them. The backups themselves
 * run as root (deploy/backups.mjs, its systemd units); this server only READS what that writes (status.json, readable
 * by all, without a secret) and ASKS through the host program, whose verbs check every word again:
 *
 *   backup test | set | change | connect    JSON on standard input (a place's secrets, a recovery key: never arguments)
 *   backup ssh-key | rekey | status | programs   (programs: restic and rclone fetched when missing)
 *   backup snapshots <local|remote>         backup now <local|remote>
 *
 * The keys never stay here: the recovery key passes through this server once, in the answer to the set-up (or to a
 * new key), and is kept nowhere. There is no route that deletes a backup: old ones go by the fixed rule only.
 *
 * What this server adds: each conversation's home mirrored into its kept work folder (conversations.mirrorHome),
 * every 6 hours and before the day's remote pass; the conversations whose work is on their machine's disk (not in a
 * backup: "Keep it here"); and the alerts -- a failed pass, none for too long, backups gone, the rule refused --
 * each told once. */
import { readFileSync } from 'node:fs';
import { Refusal } from './conversations.mjs';

export const STATUS_FILE = '/var/lib/clavarium/backup/status.json';
export const TIERS = ['local', 'remote'];
export const EVERY = ['day', '6h'];
/* How late before it is said: the hour's tier after 3 hours, the day's after 26 (or 7 when it runs every 6 hours). */
export const LATE_MS = { local: 3 * 3600_000, day: 26 * 3600_000, '6h': 7 * 3600_000 };
/* The homes mirrored this often, and once more just before the day's pass (01:30, deploy/backups.mjs). */
export const MIRROR_EVERY_MS = 6 * 3600_000;
const LOOK_EVERY_MS = 10 * 60_000;

const firstLine = (text) => String(text ?? '').trim().split('\n').filter(Boolean).pop()?.replace(/^(backups: )?REFUSED: /, '').replace(/^backups: /, '').slice(0, 300) ?? '';

/* WHAT IS WORTH TELLING, from what the root side wrote: [{ key, title, body }], each key told once. */
export function alertsOf(status, now = Date.now()) {
    const out = [];
    if (!status?.configured) return out;
    for (const tier of TIERS) {
        const t = status[tier] ?? {};
        const name = tier === 'local' ? 'on this server' : 'off-site';
        if (t.ok === false && t.lastAt) out.push({ key: `fail:${tier}:${t.lastAt}`, title: `Backup ${name} failed`, body: t.why ?? '' });
        const late = tier === 'local' ? LATE_MS.local : LATE_MS[status.every] ?? LATE_MS.day;
        const since = Date.parse(t.lastOkAt ?? status.setAt ?? '');
        /* Days once it is two days or more: "80 hours" makes a person count. */
        const hours = Math.round((now - since) / 3600_000);
        const span = hours >= 48 ? `${Math.round(hours / 24)} days` : `${hours} hours`;
        if (Number.isFinite(since) && now - since > late && !t.running) out.push({ key: `late:${tier}:${t.lastOkAt ?? 'never'}`, title: `No backup ${name} for ${span}`, body: t.why ?? '' });
        if (t.goneAt) out.push({ key: `gone:${tier}:${t.goneAt}`, title: 'Backups have disappeared', body: `${t.gone} backups ${name} are gone, not removed by this server.` });
        /* This server's disk nearly full (the root side says it after a pass here): told before the passes stop at 10 %. */
        if (tier === 'local' && t.spaceLow && t.ok !== false) out.push({ key: `space:${tier}:${String(t.lastOkAt ?? '').slice(0, 10)}`, title: 'This server\'s disk is nearly full', body: `${t.spaceLow} % free: backups here stop under 10 %.` });
        if (t.pruneRefused?.at) out.push({ key: `prune:${tier}:${t.pruneRefused.at}`, title: 'Old backups were not cleaned', body: `The rule would remove ${t.pruneRefused.removed} of ${t.pruneRefused.before}: more than half. Nothing removed.` });
    }
    /* The checks (3.11): a failure is an alert -- the backups may not read back. */
    const v = status.verify ?? {};
    if (v.checkOk === false && v.checkedAt) out.push({ key: `check:${v.checkedAt}`, title: 'The backup check failed', body: v.checkWhy ?? '' });
    if (v.trialOk === false && v.triedAt) out.push({ key: `trial:${v.triedAt}`, title: 'The test restore failed', body: v.trialWhy ?? '' });
    return out;
}

/* ONE WORD for the closed chapter: the worse of the two. */
export function summaryOf(status, now = Date.now()) {
    if (!status?.configured) return 'off';
    if (TIERS.some((t) => status[t]?.ok === false)) return 'failed';
    if (TIERS.some((t) => status[t]?.running)) return 'running';
    if (alertsOf(status, now).some((a) => a.key.startsWith('late:'))) return 'late';
    /* "OK" only once both copies were made: until then, the first is to come. */
    if (!status.remote?.lastOkAt || !status.local?.lastOkAt) return 'waiting';
    return 'ok';
}

export class Backups {
    #host; #file; #conversations; #alert; #said; #store; #now; #qr; #timer = null; #mirroring = null; #rebuilding = null;
    /* `host(argv, {input, timeoutMs})`: the host program; `conversations`: list() and mirrorHome(name); `alert(payload)`:
       a push to the owner's devices; `said(text)`: What happened; `store`: what was told already, and the settings
       kept on this side (the homes whole, caches too); `qr(text)`: an SVG of the recovery key for its sheet, made here
       and sent with it, never kept. */
    constructor({ host, conversations = null, alert = () => {}, said = () => {}, store = null, statusFile = STATUS_FILE, now = () => Date.now(), qr = async () => '' }) {
        this.#qr = qr; this.#host = host; this.#conversations = conversations; this.#alert = alert; this.#said = said; this.#store = store; this.#file = statusFile; this.#now = now;
    }
    #status() { try { return JSON.parse(readFileSync(this.#file, 'utf8')); } catch { return {}; } }
    async #ask(argv, { input, timeoutMs = 120_000, what = 'Not done' } = {}) {
        const r = await this.#host(['backup', ...argv], { ...(input === undefined ? {} : { input: JSON.stringify(input) }), timeoutMs });
        if (r.code !== 0) throw new Refusal(r.code === 78 ? 409 : 502, `${what}: ${firstLine(r.stderr) || `exit ${r.code}`}`);
        try { return JSON.parse(String(r.stdout ?? '').trim().split('\n').pop() || '{}'); } catch { return {}; }
    }
    #kept() { return this.#store?.get('settings') ?? {}; }

    /* SETTINGS, BACKUPS: what happened (no secret), and what is not in a backup. */
    about() {
        const s = this.#status();
        const list = this.#conversations?.list?.() ?? [];
        const homes = new Map((s.homes ?? []).map((h) => [h.name, h.bytes]));
        return {
            configured: Boolean(s.configured),
            where: s.where ?? null, kind: s.kind ?? null, every: s.every ?? 'day', secrets: s.secrets !== false,
            local: s.local ?? null, remote: s.remote ?? null, recoveryAt: s.recoveryAt ?? null,
            /* Could the copies off-site be erased from here: on (versions kept), off, unknown; null before it was asked. */
            protection: s.protection?.state ?? null,
            summary: summaryOf(s, this.#now()),
            /* `kind`: what the page says to do about it (fail, late, gone, prune, check, trial). */
            alerts: alertsOf(s, this.#now()).map(({ key, title, body }) => ({ kind: key.split(':')[0], title, body })),
            /* Not in a backup: its work is on its machine's own disk (one click keeps it here). */
            notSaved: list.filter((c) => c.work !== 'kept').map((c) => ({ name: c.name, title: c.title ?? null, moved: /^Not moved/.test(c.moved ?? '') ? c.moved : null })),
            homes: list.filter((c) => c.work === 'kept').map((c) => ({ name: c.name, title: c.title ?? null, bytes: homes.get(c.name) ?? null })),
            homesWhole: this.#kept().homesWhole === true,
            mirroredAt: this.#store?.get('mirrored')?.at ?? null,
            /* A whole restore: asked, under way (its step), done, or undone (and why). */
            restore: s.restore ?? null,
            /* restic and rclone, as the updater (or "Try again") left them: { ok, why, at }; null before it looked. */
            programs: s.programs ? { ok: s.programs.ok !== false, why: s.programs.why ?? null, at: s.programs.at ?? null } : null,
            /* The weekly check and the monthly test restore: when, and how they went. */
            verify: s.verify ?? null,
            /* After a restore: the machines built again one by one, their homes put back. */
            rebuild: this.#store?.get('rebuild') ?? null,
        };
    }
    /* The place tried before it is set: empty, a backup already there, or not reached (and why). */
    async test(place) { return this.#ask(['test'], { input: place, what: 'Not tried', timeoutMs: 90_000 }); }
    /* This box's public SSH key, to put on the SFTP server (made once, on the root side). */
    async sshKey() { return this.#ask(['ssh-key'], { what: 'No key' }); }
    /* SET UP: the recovery key comes back in this answer only. */
    async setup({ place, every = 'day', secrets = true } = {}) {
        if (!EVERY.includes(every)) throw new Refusal(400, 'Every day, or every 6 hours.');
        if (typeof secrets !== 'boolean') throw new Refusal(400, 'Secrets in or not: yes or no.');
        const out = await this.#ask(['set'], { input: { place, every, secrets }, what: 'Not set up', timeoutMs: 180_000 });
        this.#said(`Backups: set up to ${out.where ?? 'a place'}${out.recovery ? ', a recovery key made' : ''}`);
        return { ...this.about(), recovery: out.recovery ?? null, qr: out.recovery ? await this.#qr(out.recovery).catch(() => '') : '', kept: out.kept === true };
    }
    async change({ every, secrets, homesWhole } = {}) {
        if (every !== undefined && !EVERY.includes(every)) throw new Refusal(400, 'Every day, or every 6 hours.');
        if (secrets !== undefined && typeof secrets !== 'boolean') throw new Refusal(400, 'Secrets in or not: yes or no.');
        if (homesWhole !== undefined) {
            if (typeof homesWhole !== 'boolean') throw new Refusal(400, 'The homes whole: yes or no.');
            this.#store?.put({ name: 'settings', ...this.#kept(), homesWhole });
        }
        if (every !== undefined || secrets !== undefined) await this.#ask(['change'], { input: { ...(every === undefined ? {} : { every }), ...(secrets === undefined ? {} : { secrets }) }, what: 'Not changed' });
        return this.about();
    }
    /* restic and rclone fetched again (Settings, Backups, "Try again"): the root side writes the outcome in the status. */
    async programs() {
        await this.#ask(['programs'], { what: 'Not installed', timeoutMs: 600_000 }).catch(() => null);
        return this.about();
    }
    async rekey() {
        const out = await this.#ask(['rekey'], { what: 'No new key' });
        this.#said('Backups: a new recovery key made, the old one no longer opens them');
        return { ...this.about(), recovery: out.recovery ?? null, qr: out.recovery ? await this.#qr(out.recovery).catch(() => '') : '' };
    }
    async now(tier) {
        if (!TIERS.includes(tier) && tier !== 'check' && tier !== 'trial') throw new Refusal(400, 'Here or elsewhere.');
        /* Elsewhere: the homes mirrored first, then the pass -- in the background (a home takes minutes, a machine may
           be slow to answer): the answer comes at once, the pass is seen in the status. Its failure to start is said. */
        if (tier === 'remote') {
            void this.mirrorHomes().catch(() => {}).then(() => this.#ask(['now', tier], { what: 'Not started' })).catch((error) => this.#said(`Backups: ${error.message}`));
            return { ...this.about(), started: true };
        }
        await this.#ask(['now', tier], { what: 'Not started' });
        return this.about();
    }
    async snapshots(tier) {
        if (!TIERS.includes(tier)) throw new Refusal(400, 'Here or elsewhere.');
        return this.#ask(['snapshots', tier], { what: 'Not listed', timeoutMs: 120_000 });
    }
    /* A FRESH INSTALL READS A BACKUP: the place and the recovery key; the list of its backups comes back. */
    async connect({ place, recovery } = {}) {
        if (typeof recovery !== 'string' || !recovery.trim()) throw new Refusal(400, 'The recovery key is needed.');
        return this.#ask(['connect'], { input: { place, recovery }, what: 'Not opened', timeoutMs: 180_000 });
    }

    /* A WHOLE RESTORE: this server put back as that backup holds it. It stops this server: the answer goes first,
       the rest is run by its own unit on the root side; the page follows it in the status. */
    async restore({ tier, id } = {}) {
        if (!TIERS.includes(tier)) throw new Refusal(400, 'Here or elsewhere.');
        if (!/^[0-9a-f]{8,64}$/.test(String(id ?? ''))) throw new Refusal(400, 'Which backup?');
        if (this.#status().restore?.state === 'running' || this.#status().restore?.state === 'asked') throw new Refusal(409, 'A restore is under way.');
        await this.#ask(['restore', tier, id], { what: 'Not started' });
        this.#said(`Backups: whole restore asked (${tier}, ${id.slice(0, 8)})`);
        return { started: true };
    }

    /* EACH HOME MIRRORED, one machine at a time (a small host); a machine asleep is never woken for it. */
    async mirrorHomes() {
        if (this.#mirroring) return this.#mirroring;
        /* Never while machines are built again: a new, empty home must not take the place of the mirror to put back. */
        if (this.#rebuilding) return { mirrored: [], skipped: [], failed: [] };
        this.#mirroring = (async () => {
            const done = { mirrored: [], skipped: [], failed: [] };
            for (const c of this.#conversations?.list?.() ?? []) {
                if (c.work !== 'kept') continue;
                const r = await this.#conversations.mirrorHome(c.name, { whole: this.#kept().homesWhole === true }).catch((error) => ({ failed: error.message }));
                if (r.mirrored) done.mirrored.push(c.name); else if (r.failed) done.failed.push({ name: c.name, why: r.failed }); else done.skipped.push(c.name);
            }
            this.#store?.put({ name: 'mirrored', at: new Date(this.#now()).toISOString(), failed: done.failed });
            for (const f of done.failed) this.#said(`Backups: the home of ${f.name} was not mirrored: ${f.why}`);
            return done;
        })().finally(() => { this.#mirroring = null; });
        return this.#mirroring;
    }
    /* « RECONSTRUIRE » (3.16): after a whole restore, each conversation whose machine is gone gets it built again --
       ONE AT A TIME (a small host's memory) -- then its home put back from its mirror, its tool started again. What
       cannot come back by itself is listed, with why: to reconnect. Followed in Settings, Backups; said at the end. */
    async rebuildAll({ forRestore = null } = {}) {
        if (this.#rebuilding) return this.#store?.get('rebuild') ?? null;
        const conv = this.#conversations;
        if (!conv?.machineMissing) throw new Refusal(404, 'No machines here.');
        const items = [];
        for (const c of conv.list()) if (await conv.machineMissing(c.name).catch(() => false)) items.push({ name: c.name, title: c.title ?? null, state: 'waiting' });
        const state = { startedAt: new Date(this.#now()).toISOString(), endedAt: null, forRestore, total: items.length, done: 0, current: null, items };
        const save = () => this.#store?.put({ name: 'rebuild', ...state, items: state.items.map((x) => ({ ...x })) });
        save();
        this.#rebuilding = (async () => {
            for (const item of state.items) {
                state.current = item.name; item.state = 'building'; save();
                try {
                    await conv.rebuild(item.name);
                    await conv.built;
                    const c = conv.list().find((x) => x.name === item.name);
                    if (c?.phase !== 'ready') throw new Error(c?.error ?? 'its machine could not be built');
                    item.state = 'home'; save();
                    const h = await conv.restoreHome(item.name);
                    if (h.restored) item.state = 'ready';
                    else { item.state = 'reconnect'; item.why = h.skipped === 'disk' ? 'its work was on its machine: nothing kept here' : h.skipped === 'none' ? 'no home in the backup' : h.failed ? `its home could not be put back: ${h.failed}` : 'its machine is not running'; }
                } catch (error) { item.state = 'failed'; item.why = String(error?.message ?? error).slice(0, 200); }
                state.done += 1; save();
            }
            state.current = null; state.endedAt = new Date(this.#now()).toISOString(); save();
            const ready = state.items.filter((x) => x.state === 'ready').length;
            const other = state.items.length - ready;
            if (state.items.length) this.#said(`Backups: machines built again, ${ready} conversations ready${other ? `, ${other} to reconnect or build again` : ''}`);
        })().finally(() => { this.#rebuilding = null; });
        return this.#store?.get('rebuild') ?? state;
    }
    /* ONE MACHINE LEFT, built again on its own (its owner freed memory): the same steps, its line in the list updated. */
    async rebuildOne(name) {
        if (this.#rebuilding) throw new Refusal(409, 'Machines are being built: wait for the end.');
        const was = this.#store?.get('rebuild');
        const item = was?.items?.find((x) => x.name === name);
        if (!item || item.state !== 'failed') throw new Refusal(409, 'This machine is not one to build again.');
        const conv = this.#conversations;
        const state = { ...was, items: was.items.map((x) => (x.name === name ? { ...x, state: 'building', why: undefined } : { ...x })), current: name, endedAt: null };
        const save = () => this.#store?.put({ name: 'rebuild', ...state, items: state.items.map((x) => ({ ...x })) });
        save();
        const mine = state.items.find((x) => x.name === name);
        this.#rebuilding = (async () => {
            try {
                /* Its machine there and ready (what failed was putting its home back): only that is done again. */
                const ready = conv.list().find((x) => x.name === name)?.phase === 'ready' && !(await conv.machineMissing?.(name).catch(() => true));
                if (!ready) { await conv.rebuild(name); await conv.built; }
                const c = conv.list().find((x) => x.name === name);
                if (c?.phase !== 'ready') throw new Error(c?.error ?? 'its machine could not be built');
                mine.state = 'home'; save();
                const h = await conv.restoreHome(name);
                if (h.restored) mine.state = 'ready'; else { mine.state = 'reconnect'; mine.why = h.skipped === 'disk' ? 'its work was on its machine: nothing kept here' : 'no home in the backup'; }
            } catch (error) { mine.state = 'failed'; mine.why = String(error?.message ?? error).slice(0, 200); }
            state.current = null; state.endedAt = new Date(this.#now()).toISOString(); save();
        })().finally(() => { this.#rebuilding = null; });
        return this.#store?.get('rebuild');
    }
    /* Due: 6 hours since the last, or the hour before the day's pass. */
    mirrorDue(now = this.#now()) {
        const last = Date.parse(this.#store?.get('mirrored')?.at ?? '');
        if (!Number.isFinite(last) || now - last >= MIRROR_EVERY_MS) return true;
        const d = new Date(now);
        return d.getHours() === 1 && d.getMinutes() < 30 && now - last > 3600_000;
    }
    /* Looked at now and then: alerts told once each, homes mirrored when due. */
    async look() {
        const s = this.#status();
        if (!s.configured) return;
        const told = new Set(this.#store?.get('told')?.keys ?? []);
        const fresh = alertsOf(s, this.#now()).filter((a) => !told.has(a.key));
        for (const a of fresh) {
            told.add(a.key);
            this.#said(`${a.title}${a.body ? `: ${a.body}` : ''}`);
            try { void this.#alert({ title: a.title, body: a.body, url: '/?open=settings&at=backup' })?.catch?.(() => {}); } catch { /* told in What happened */ }
        }
        if (fresh.length) this.#store?.put({ name: 'told', keys: [...told].slice(-200) });
        /* A whole restore just done: its machines built again, once. */
        if (s.restore?.state === 'done' && s.restore.endedAt && this.#store?.get('rebuild')?.forRestore !== s.restore.endedAt && !this.#rebuilding) void this.rebuildAll({ forRestore: s.restore.endedAt }).catch(() => {});
        if (this.mirrorDue()) await this.mirrorHomes().catch(() => {});
    }
    watch(everyMs = LOOK_EVERY_MS) {
        const tick = () => { void this.look().catch(() => {}); };
        this.#timer = setInterval(tick, everyMs); this.#timer.unref?.();
        return () => clearInterval(this.#timer);
    }
}

/* THE ROUTES, an administrator's only (access.mjs refuses them to members: this server's own settings):
 *   GET  /api/backup                      what happened, where, what is not in it
 *   POST /api/backup/test {place}         the place tried
 *   GET  /api/backup/ssh-key              this box's public key for an SFTP place
 *   POST /api/backup/setup {place, every, secrets}   set up: the recovery key in this answer only
 *   POST /api/backup/change {every?, secrets?, homesWhole?}
 *   POST /api/backup/rekey                a new recovery key, the old one no longer opens anything
 *   POST /api/backup/now {tier}           a pass now
 *   GET  /api/backup/snapshots?tier=      the backups kept
 *   POST /api/backup/connect {place, recovery}   a fresh install reads a backup
 *   POST /api/backup/restore {tier, id}   this whole server put back as a backup holds it
 *   POST /api/backup/rebuild              the machines gone built again, one by one, their homes put back
 * No route deletes a backup (test/backups-api.test.mjs keeps it so). */
export async function handleBackup(request, response, backups, originOk, headers = {}) {
    const { pathname, searchParams } = new URL(request.url ?? '/', 'http://local');
    if (pathname !== '/api/backup' && !pathname.startsWith('/api/backup/')) return false;
    /* Never cached: a recovery key passes in an answer. */
    const send = (status, body) => { response.writeHead(status, { ...headers, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }).end(JSON.stringify(body)); return true; };
    if (!backups) return send(404, { error: 'Backups are made on a server installed with install.sh.' });
    try {
        if (request.method === 'GET') {
            if (pathname === '/api/backup') return send(200, backups.about());
            if (pathname === '/api/backup/ssh-key') return send(200, await backups.sshKey());
            if (pathname === '/api/backup/snapshots') return send(200, await backups.snapshots(searchParams.get('tier') ?? 'remote'));
            if (pathname === '/api/backup/restore') return send(200, backups.about().restore ?? {});
            return send(404, { error: 'Not found.' });
        }
        if (request.method !== 'POST') return send(405, { error: 'Not this way.' });
        if (!originOk(request.headers) || !String(request.headers['content-type'] ?? '').startsWith('application/json')) return send(403, { error: 'This request does not come from this site.' });
        let text = '';
        for await (const piece of request) { text += piece; if (text.length > 16_384) return send(413, { error: 'Too long.' }); }
        let body;
        try { body = text ? JSON.parse(text) : {}; } catch { return send(400, { error: 'The request is not JSON.' }); }
        if (!body || typeof body !== 'object') body = {};
        if (request.stillAllowed && !request.stillAllowed()) return send(403, { error: 'Your account changed: sign in again.' });
        switch (pathname) {
            case '/api/backup/test': return send(200, await backups.test(body.place));
            case '/api/backup/setup': return send(200, await backups.setup(body));
            case '/api/backup/change': return send(200, await backups.change(body));
            case '/api/backup/rekey': return send(200, await backups.rekey());
            case '/api/backup/programs': return send(200, await backups.programs());
            case '/api/backup/now': return send(202, await backups.now(body.tier));
            case '/api/backup/connect': return send(200, await backups.connect(body));
            case '/api/backup/restore': return send(202, await backups.restore(body));
            case '/api/backup/rebuild': return send(202, typeof body.name === 'string' ? await backups.rebuildOne(body.name) : await backups.rebuildAll());
            default: return send(404, { error: 'Not found.' });
        }
    } catch (error) {
        return send(error.status ?? 500, { error: error.status ? error.message : 'Something went wrong.' });
    }
}
