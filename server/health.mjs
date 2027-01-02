/* THE HEALTH OF A CONVERSATION'S MACHINE, said in the page instead of a
   terminal that stays silent.
 *
 * What is looked at, and how cheaply:
 *   - the state the VM manager gives (Running, Stopped, Suspended, Starting,
 *     Unknown): one question to the VM manager, which never wakes a machine;
 *   - only when it runs, ONE short command inside it (PROBE, below): does
 *     it answer at all, how much memory is left, did the kernel kill a
 *     program for lack of memory, how full is its disk, and is each folder
 *     that should be mounted really there and readable.
 *
 * A FOLDER THAT CAME LOOSE IS PUT BACK. The VM manager may believe a folder
 * is mounted while the link that served it is dead: it then answers "already
 * mounted" and does nothing. So what is missing inside the machine is looked
 * at a second time a moment later (a machine that has just started may still
 * be mounting), then unmounted and mounted again (resources.mjs, repair).
 *
 * Never on a machine that does not run: a machine asleep or stopped is left
 * as it is, and only its state is said. Looked at after a start, a wake, a
 * restart, and every few minutes while it runs (`start`).
 */

/* The command run inside the machine. Its arguments are the paths that
   should be mounted; they are passed as arguments, never parsed by the
   shell. It prints one fact per line; the server reads only these lines. */
import { SHARING_STEP } from './vm.mjs';
import { WHY } from './linkguard.mjs';
import { SOCKET } from './tmux.mjs';
import { SESSION } from './conversations.mjs';
import { SECRETS_DIR } from './secrets.mjs';
import { statfsSync } from 'node:fs';

/* A FILE OUTSIDE /work where its tool may ask to be restarted when /work itself is dead (16-11): the
   one in its chat's folder (talk.mjs, RESTART_ASKED) cannot be written then. Read by the probe. */
export const RESTART_OUTSIDE = '/var/tmp/clavarium-restart-asked';
/* The host of its tools, as pgrep -f reads it (the bracket: never the shell that asks). */
export const TOOLS_HOST_PATTERN = '/tools/launch/[t]ools-host.mjs';
/* What a folder that came loose looks like on a terminal (the kernel's words for ENOTCONN). */
const LOOSE_WORDS = 'transport endpoint is not connected|socket is not connected|ENOTCONN';
/* A WORK FOLDER THE VM MANAGER CANNOT TAKE BACK (16-11, tried on a test server): its mount program died, multipass
   cannot unmount it ("Failed to terminate SSHFS mount process") and then refuses to mount it again ("already
   mounted"). Only a restart of its machine mounts it again. */
export const STUCK_MOUNT = /already mounted|terminate SSHFS mount process/i;

/* How long installing the shared-folder helper in a machine may take (it comes from the snap store). */
export const SHARING_MS = 180_000;
/* At most this many names of its secrets are listed by the probe (their number always is). */
export const SECRETS_LISTED = 64;
export const PROBE = [
    'awk \'/^MemTotal:/{t=$2} /^MemAvailable:/{a=$2} END{print "memory", t+0, a+0}\' /proc/meminfo',
    'awk \'$1=="oom_kill"{n=$2} END{print "oom", n+0}\' /proc/vmstat',
    /* Which kind, from the kernel's own words: the whole machine short ("Out of memory"), or a program
       at the limit it was given ("Memory cgroup out of memory"). Read with sudo when it may; else not said. */
    '( sudo -n dmesg 2>/dev/null || dmesg 2>/dev/null ) | awk \'/Memory cgroup out of memory: Killed process/{l++; next} /Out of memory: Killed process/{g++} END{if (NR) print "oomkinds", g+0, l+0}\'',
    /* The kernel's pressure (PSI), when it says it: the share of the last minute some work waited for memory or CPU,
       in hundredths of a percent (#618: what a proposal for more is measured against). */
    'for k in memory cpu; do [ -r /proc/pressure/$k ] && awk -v k=$k \'$1=="some"{split($3,a,"="); printf "psi %s %d\\n", k, a[2]*100}\' /proc/pressure/$k; done',
    'df -Pm / | awk \'NR==2{print "disk /", $4, $2}\'',
    'for p in "$@"; do',
    '  if awk -v p="$p" \'$2==p{f=1} END{exit !f}\' /proc/mounts; then',
    '    if timeout 5 ls -- "$p" >/dev/null 2>&1; then echo "mount ok $p"; else echo "mount unreadable $p"; fi',
    '  else echo "mount missing $p"; fi',
    'done',
    'if [ -d /work ] && awk \'$2=="/work"{f=1} END{exit !f}\' /proc/mounts; then timeout 5 df -Pm /work 2>/dev/null | awk \'NR==2{print "disk /work", $4, $2}\'; fi',
    /* ITS TOOL STILL IN A FOLDER THAT WENT (16-11). A folder put back is a NEW mount: a program that was
       in the old one stays in it, dead ("Transport endpoint is not connected"), until it is started
       again -- the folder looks well, its tool does not. So each program of its tool's session whose
       folder is ours to read (readlink) and cannot be entered is said; the first one is enough. */
    `t=$(tmux -L ${SOCKET} list-panes -t '=${SESSION}:' -F '#{pane_pid}' 2>/dev/null | head -n 1)`,
    'case "$t" in ""|*[!0-9]*) ;; *) timeout 5 sh -c \'for p in $(ps -o pid= -s "$1" 2>/dev/null); do l=$(readlink "/proc/$p/cwd" 2>/dev/null) || continue; [ -n "$l" ] || continue; [ -d "/proc/$p/cwd/." ] || { echo "stale $p"; exit 0; }; done\' stale "$t";; esac',
    /* What its terminal shows now: a folder that is not connected, said by its tool (a symptom, not a proof). */
    /* And the host of its tools (config/launch/tools-host.mjs: Parley, Docket... for its agent), started in its own
       session from the tool's folder: left in a dead one, every tool it serves fails, the tool restarted or not. */
    `for p in $(pgrep -f '${TOOLS_HOST_PATTERN}' 2>/dev/null); do [ -d "/proc/$p/cwd/." ] || { echo "stale $p"; break; }; done`,
    `tmux -L ${SOCKET} capture-pane -p -t '=${SESSION}:' 2>/dev/null | grep -c -i -E '${LOOSE_WORDS}' | awk '{print "screen", $1+0}'`,
    `if [ -f ${RESTART_OUTSIDE} ] && [ ! -L ${RESTART_OUTSIDE} ]; then if head -c 16 ${RESTART_OUTSIDE} | grep -qE "^[[:space:]]*fresh"; then echo "restart asked fresh"; else echo "restart asked"; fi; fi`,
    /* THE NAMES IN ITS /run/secrets, for the secrets' guard (main.mjs, secrets.mjs reconcile): read
       here, in the look made anyway, not by a command of their own. How many, then the first of them. */
    `echo "secrets $(ls -1 ${SECRETS_DIR} 2>/dev/null | wc -l)"`,
    `ls -1 ${SECRETS_DIR} 2>/dev/null | head -n ${SECRETS_LISTED} | sed 's/^/secret /'`,
].join('\n');
export const PROBE_NAME = 'clavarium-health';

export const EVERY_MS = 120_000;
/* WITH A HEARTBEAT (beat.mjs), a look by command still, this often, whatever the beat says: what the agent
   wrote in its /work is believed only between two looks of our own. */
export const SPOT_MS = 30 * 60_000;
/* The looks of one tick start this far apart, one machine after another (at most a tick shared out
   between them): a burst of probes lines up at the VM manager in front of every other command. */
export const STAGGER_MS = 5_000;
const PROBE_MS = 15_000;
/* What the clock waits for one conversation's look before it goes on. */
const LOOK_MS = 60_000;
/* TWO LEVELS (19-12, the owner): its AI is told EARLY -- it cleans up, most of the time that is enough
   (healthdocket.mjs: `ai`, a first level and a second) -- and its person is called (the banner, "Needs you") only at
   a HIGHER level, the AI having not managed (`person`). No delay: a folder that fills fast would block before its
   person is told. Two readings in a row (`sustained`), then said until `rearm` points under it; a kept work folder
   FULL (WORK_FULL_MB) at once. Programs stopped for lack of memory: its AI each time, its person at `oom.person` in
   `oom.hours`. The owner's own reaction (healthreact.mjs) comes at the AI's level. */
export const ALERTS = Object.freeze({
    memory: Object.freeze({ ai: [85, 92], person: 90 }),
    disk: Object.freeze({ ai: [80, 90], person: 90 }),
    work: Object.freeze({ ai: [80, 90], person: 90 }),
    oom: Object.freeze({ person: 3, hours: 24 }),
    rearm: 5, sustained: 2,
    /* QUIET (#710, 21-12, the owner): its AI's first level alone says nothing to its person -- its AI settles it. Its person
       sees it only when it LASTS this long unsettled, or from `person` (90 %). Settled, one calm line (talk.mjs). */
    lingerMs: 3_600_000,
});
/* Below this, a disk the server keeps a work folder on is said to be almost full (noted quietly). */
const DISK_LOW_MB = 1024;
/* ITS KEPT WORK FOLDER (#509): almost full from this much used (its person), full with this little left. */
export const WORK_LOW_PERCENT = ALERTS.work.person;
export const WORK_FULL_MB = 16;
const pctUsed = (total, free) => Math.round(100 * (total - free) / total);
/* A level held across looks: `n` readings in a row at it or above, `on` once said (until `rearm` points under it),
   `since` when it came on and `peak` its highest reading since (for the calm line once settled). */
const held = (was, pct, level, now = Date.now()) => {
    const n = pct >= level ? (was?.n ?? 0) + 1 : 0;
    const on = was?.on === true ? pct >= level - ALERTS.rearm : n >= ALERTS.sustained;
    if (!on) return { n, on };
    return { n, on, since: was?.on === true && Number.isFinite(was.since) ? was.since : now, peak: was?.on === true && Number.isFinite(was.peak) ? Math.max(was.peak, pct) : pct };
};
/* Its person's, or its AI's level that lasted: one calm problem, in the reader's words. */
const lasting = (ai, now) => ai.on === true && Number.isFinite(ai.since) && now - ai.since >= ALERTS.lingerMs;
const settledOf = (was, ai, pct, kind) => (was?.on === true && !ai.on && Number.isFinite(was.peak) ? { kind, from: was.peak, to: pct } : null);
/* Its kept work folder as this server sees it (its own disk, mounted here): { sizeMb, availableMb, own: true }, or
   undefined. Read with no command: the share's own "df /work" in the machine is not trusted to say it. */
export function workDisk(path) {
    try {
        const f = statfsSync(path);
        const mb = (blocks) => Math.floor((Number(blocks) * Number(f.bsize)) / 1048576);
        return f.blocks > 0 ? { sizeMb: mb(f.blocks), availableMb: mb(f.bavail), own: true } : undefined;
    } catch { return undefined; }
}

/* WHAT THE PROBE PRINTS IS THE AGENT'S TO WRITE: it is root in its machine,
   and awk, df or sh there are whatever it put there. So only what was asked
   is read -- the disks / and /work (only when expected), a mount line only
   for a path that should be mounted, with a state of ours, numbers that are
   whole -- and no more than PROBE_BYTES of it, in PROBE_LINES lines. */
export const PROBE_BYTES = 16 * 1024;
export const PROBE_LINES = 200;
const MOUNT_STATES = new Set(['ok', 'unreadable', 'missing']);
const whole = (text) => (/^\d{1,15}$/.test(text) ? Number(text) : undefined);

/* What the probe printed, as facts. `paths`: what should be mounted (what
   the probe was given). */
export function readProbe(text, paths = []) {
    const facts = { mounts: {}, disks: {} };
    const expected = new Set(paths);
    const disks = new Set(['/', ...(expected.has('/work') ? ['/work'] : [])]);
    for (const line of String(text ?? '').slice(0, PROBE_BYTES).split('\n').slice(0, PROBE_LINES)) {
        const parts = line.trim().split(' ');
        const [a, b, c] = parts.slice(1).map(whole);
        if (parts[0] === 'memory' && parts.length === 3 && a !== undefined && b !== undefined) facts.memory = { totalMb: Math.round(a / 1024), availableMb: Math.round(b / 1024) };
        if (parts[0] === 'oom' && parts.length === 2 && a !== undefined) facts.oomKills = a;
        if (parts[0] === 'psi' && parts.length === 3 && (parts[1] === 'memory' || parts[1] === 'cpu') && b !== undefined && b <= 10000) (facts.psi ??= {})[parts[1]] = Math.round(b / 100);
        if (parts[0] === 'oomkinds' && parts.length === 3 && a !== undefined && b !== undefined) facts.oomKinds = { machine: a, limit: b };
        if (parts[0] === 'disk' && parts.length === 4 && disks.has(parts[1]) && b !== undefined && c !== undefined) facts.disks[parts[1]] = { availableMb: b, sizeMb: c };
        if (parts[0] === 'mount' && parts.length === 3 && expected.has(parts[2]) && MOUNT_STATES.has(parts[1])) facts.mounts[parts[2]] = parts[1];
        if (parts[0] === 'stale' && parts.length === 2 && a !== undefined) facts.stale = true;
        if (parts[0] === 'screen' && parts.length === 2 && a !== undefined) facts.screenLoose = a;
        if (line.trim() === 'restart asked') facts.restartAsked = true;
        if (line.trim() === 'restart asked fresh') { facts.restartAsked = true; facts.restartFresh = true; }
        /* A name that is not a plain one (the agent may put anything there) is kept as '?': it
           matches nothing that is given, so the guard writes the folder again, as it would have. */
        if (parts[0] === 'secrets' && parts.length === 2 && a !== undefined) facts.secrets = { count: a, names: [] };
        if (parts[0] === 'secret' && facts.secrets && facts.secrets.names.length < SECRETS_LISTED) facts.secrets.names.push(parts.length === 2 && /^[A-Za-z0-9_.-]{1,64}$/.test(parts[1]) ? parts[1] : '?');
    }
    return facts;
}
/* What is kept and shown for one conversation, at most. */
const PROBLEMS_MAX = 20;
/* A machine that did not answer is left alone this long, twice as long each time, up to QUIET_MAX_MS. */
export const QUIET_MS = 60_000;
export const QUIET_MAX_MS = 10 * 60_000;
const TEXT_MAX = 300;
/* ONE probe that fails (29-12: a machine busy for a moment) is not "does not answer": the look before is kept, said
   slow, and the machine asked again after this long. Two in a row: it does not answer, and it is left alone as above. */
export const SLOW_MS = 15_000;

/* The sentences the page shows, and how serious they are: 'ok', 'info',
   'warn' (something to act on), 'bad' (the machine does not serve). Each
   says what it is about (`kind`: state, answer, memory, disk, mount), and
   `key` names it whatever its numbers: the same problem seen at the next
   look has the same key (a chat says a problem once: see talk.mjs). */
/* `before`: the look before, as it was kept (its levels held, its kills counted); `now`: this look's time. */
export function judge(record, before = null, now = Date.now()) {
    const problems = [];
    const add = (level, kind, key, text, say) => problems.push({ level, kind, key, text, ...(say ? { say } : {}) });
    /* What its AI is told of (healthdocket.mjs) and its owner's own reaction acts on (healthreact.mjs): the same keys. */
    const early = [];
    const settled = [];
    const pressure = {};
    const was = before?.pressure ?? {};
    const s = record.state;
    if (s === undefined) add('bad', 'state', 'gone', 'Its machine no longer exists.');
    else if (s === 'Starting' || s === 'Restarting') add('info', 'state', 'starting', 'Its machine is starting.');
    else if (s === 'Suspended') add('info', 'state', 'asleep', 'Its machine is asleep. It wakes when you open the conversation.');
    else if (s === 'Stopped') add('info', 'state', 'stopped', 'Its machine is stopped. It starts when you open the conversation.');
    /* The VM manager did not answer: nothing is known of the machine, and nothing is said of it. */
    else if (s === 'Unknown') add('info', 'state', 'unknown', 'The VM manager does not answer just now: its machine is looked at again in a moment.');
    else if (s !== 'Running') add('bad', 'state', `state:${s}`, `The VM manager says its machine is "${s}".`);
    if (s === 'Running') {
        if (record.answering === false) add('bad', 'answer', 'silent', 'Its machine does not answer. Restarting it usually helps.');
        else if (record.slow === true) add('info', 'answer', 'slow', 'Its machine is slow to answer.');
        /* Said once a day at most, with how many: a tool that runs out of memory again and again (on purpose, sometimes) is one line, not one a look. */
        /* THE WHOLE MACHINE short of memory is said, each time it happens again; a program stopped at the
           limit it was given (on purpose, often) is only noted, quietly. When the kind cannot be told, noted. */
        const kinds = record.oomKinds;
        /* Its person: at ALERTS.oom.person in ALERTS.oom.hours (its AI, each time: healthdocket.mjs). The count is since its
           machine started: lower than the one before, it started again. */
        if (kinds && Number.isInteger(kinds.machine)) {
            const last = was.oom ?? { count: 0, at: [] };
            const added = kinds.machine < last.count ? kinds.machine : kinds.machine - last.count;
            const at = [...last.at, ...Array.from({ length: Math.min(added, 20) }, () => now)].filter((t) => now - t < ALERTS.oom.hours * 3_600_000).slice(-20);
            pressure.oom = { count: kinds.machine, at };
            if (at.length >= ALERTS.oom.person) add('warn', 'memory', 'oom-machine', `The whole machine ran out of memory ${at.length} times in ${ALERTS.oom.hours} hours: programs in it were stopped. Its files are safe.`, { k: 'health-oom-often', t: 'Programs stop for lack of memory.' });
            else if (kinds.machine > 0) add('info', 'memory', 'oom-machine-noted', `The whole machine ran out of memory${kinds.machine === 1 ? '' : ` ${kinds.machine} times`} since it started: a program in it was stopped (its AI was told). Its files are safe.`);
        }
        const limited = kinds ? kinds.limit : 0;
        if (limited > 0) add('info', 'memory', 'oom-limit', `${limited} program${limited === 1 ? ' was' : 's were'} stopped at the memory limit given to ${limited === 1 ? 'it' : 'them'}, since it started. The machine itself had room.`);
        if (!kinds && record.oomKills > 0) add('info', 'memory', 'oom', `${record.oomKills} program${record.oomKills === 1 ? ' was' : 's were'} stopped for lack of memory since it started (whether the machine or a limit of their own, it could not be told). Its files are safe.`);
        if (record.memory && record.memory.totalMb > 0) {
            const pct = pctUsed(record.memory.totalMb, record.memory.availableMb);
            const ai = held(was.memoryAi, pct, ALERTS.memory.ai[0], now); const person = held(was.memory, pct, ALERTS.memory.person, now);
            pressure.memoryAi = ai; pressure.memory = person;
            const text = `Its memory is ${pct}% full: ${record.memory.availableMb} MB free of ${record.memory.totalMb} MB.`;
            const done = settledOf(was.memoryAi, ai, pct, 'memory'); if (done) settled.push(done);
            if (ai.on) early.push({ level: 'warn', kind: 'memory', key: 'memory-low', text });
            if (person.on || lasting(ai, now)) add('warn', 'memory', 'memory-low', text, { k: 'health-memory-high', v: { pct }, t: `Memory at ${pct}%.` });
        }
        for (const [path, d] of Object.entries(record.disks ?? {})) {
            /* ITS KEPT WORK FOLDER, read on this server (#509: workDisk below): its own disk, of the size its owner
               chose. Full, a write in it fails in the machine with "Input/output error" (the share cannot say
               "no space left"): said as full, with the way out. */
            if (path === '/work' && d.own) {
                const used = pctUsed(d.sizeMb, d.availableMb);
                const ai = held(was.workAi, used, ALERTS.work.ai[0], now); const person = held(was.work, used, ALERTS.work.person, now);
                pressure.workAi = ai; pressure.work = person;
                const done = settledOf(was.workAi, ai, used, 'work'); if (done) settled.push(done);
                const text = `Its work folder is ${used}% full: ${d.availableMb} MB left of ${d.sizeMb} MB. Make it larger (Machine, Work folder) or remove files.`;
                if (ai.on || d.availableMb <= WORK_FULL_MB) early.push({ level: 'warn', kind: 'disk', key: d.availableMb <= WORK_FULL_MB ? 'work-full' : 'work-low', text });
                if (d.availableMb <= WORK_FULL_MB) add('bad', 'disk', 'work-full', `Its work folder is full (${d.sizeMb} MB): writing in it fails with « Input/output error ». Make it larger (Machine, Work folder) or remove files.`, { k: 'health-work-full', t: 'Work folder full: writing fails.' });
                else if (person.on || lasting(ai, now)) add('warn', 'disk', 'work-low', text, { k: 'health-work-high', v: { pct: used }, t: `Work folder at ${used}%.` });
                continue;
            }
            if (path === '/' && d.sizeMb > 0) {
                const used = pctUsed(d.sizeMb, d.availableMb);
                const ai = held(was.diskAi, used, ALERTS.disk.ai[0], now); const person = held(was.disk, used, ALERTS.disk.person, now);
                pressure.diskAi = ai; pressure.disk = person;
                const done = settledOf(was.diskAi, ai, used, 'disk'); if (done) settled.push(done);
                const text = `Its disk is ${used}% full: ${d.availableMb} MB left of ${d.sizeMb} MB.`;
                if (ai.on) early.push({ level: 'warn', kind: 'disk', key: 'disk:/', text });
                if (person.on || lasting(ai, now)) add('warn', 'disk', 'disk:/', text, { k: 'health-disk-high', v: { pct: used }, t: `Disk at ${used}%.` });
                continue;
            }
            if (!(d.sizeMb > 0 && d.availableMb < Math.max(DISK_LOW_MB, d.sizeMb * 0.1))) continue;
            /* A work folder kept here is on THIS SERVER's disk: short of room, every conversation that keeps
               one would say it at once. Noted quietly; the server's own gauge says it, once. */
            add('info', 'server-disk', `disk:${path}`, `Its work folder (${path}) is kept on this server, whose disk is almost full: ${d.availableMb} MB left of ${d.sizeMb} MB.`);
        }
        for (const path of record.remounted ?? []) add('info', 'mount', `remounted:${path}`, `${path} had come loose in the machine: it was mounted again.`);
        /* Several at once (11-12: a frozen machine, 20 folders "already mounted"): ONE line, the paths named
           once, each reason once -- never a wall of the same sentence. */
        const failed = record.failed ?? [];
        if (failed.length === 1) add('bad', 'mount', `failed:${failed[0].path}`, `${failed[0].path} is not reachable in the machine and could not be mounted again${failed[0].why ? `: ${failed[0].why}` : ''}.`);
        else if (failed.length > 1) {
            const whys = [...new Set(failed.map((f) => (f.why ?? '').replace(/"[^"]*"/g, '…').trim()).filter(Boolean))];
            const shown = failed.slice(0, 4).map((f) => f.path).join(', ') + (failed.length > 4 ? ` and ${failed.length - 4} more` : '');
            add('bad', 'mount', 'failed:many', `${failed.length} folders are not reachable in the machine and could not be mounted again (${shown})${whys.length ? `: ${whys.slice(0, 2).join('; ')}` : ''}.`);
        }
        for (const path of record.missing ?? []) if (!(record.failed ?? []).some((f) => f.path === path)) add('warn', 'mount', `missing:${path}`, `${path} is not reachable in the machine.`);
        if (record.stuckWork) add('bad', 'mount', 'stuck-work', 'Its work folder cannot be mounted again in its machine: its machine is restarted, its work picks up where it was.');
        if (record.stale) add('bad', 'mount', 'stale-tool', 'Its tool is still in a folder that came loose: it is restarted, its work picks up where it was.');
        /* Its terminal says so while its folders look well: said, nothing done (its tool may only be quoting it). */
        else if (record.screenLoose > 0 && !(record.missing ?? []).length) add('warn', 'mount', 'screen-loose', 'Its terminal says a folder is not connected, though its folders look well.');
    }
    /* Links its folders hold that the share cannot serve (linkguard.mjs): looked at on this server, whatever its machine does. */
    for (const l of record.links?.removed ?? []) add('info', 'link', `link-removed:${l.folder}/${l.path}`, `/resources/${l.folder}/${l.path} was a broken link (${WHY[l.kind] ?? l.kind}): it was removed on the server, what it pointed to left as it was.`);
    for (const l of record.links?.found ?? []) add('warn', 'link', `link:${l.folder}/${l.path}`, `/resources/${l.folder}/${l.path} is a link its machine cannot follow (${WHY[l.kind] ?? l.kind}): make it point inside the folder, or remove it.`);
    const order = ['ok', 'info', 'warn', 'bad'];
    const level = problems.reduce((worst, p) => (order.indexOf(p.level) > order.indexOf(worst) ? p.level : worst), 'ok');
    /* A machine not looked at inside keeps what was held (asleep, it says nothing new). */
    const kept = s === 'Running' ? pressure : (before?.pressure ?? {});
    return { level, problems: problems.slice(0, PROBLEMS_MAX).map((p) => ({ ...p, text: p.text.slice(0, TEXT_MAX) })), early, settled, pressure: kept };
}

export class Health {
    #vms; #conversations; #resources; #records = new Map(); #running = new Map(); #quiet = new Map(); #settleMs; #probeMs; #lookMs; #seen; #links; #beat; #now; #execAt = new Map(); #slowMs; #retry = new Map();
    /* Set by the server: told each judgment (the chat of a conversation says what is wrong: talk.mjs). */
    judged = () => {};
    /* Set by the server: told a conversation is forgotten (what else is kept of its machine goes too). */
    forgotten = () => {};
    /* Set by the server: told what a probe that answered found (`facts`: readProbe's), not waited for.
       The secrets' guard reads its names of /run/secrets there (main.mjs). */
    probed = () => {};

    /* `settleMs`: how long a missing folder is given before it is mounted
       again (a machine that has just started may still be mounting it).
       `lookMs`: how long the clock waits for one conversation's look. */
    /* `seen`: a store of the problems its owner marked seen ("Seen"), by conversation. */
    /* `links`: the guard of links its folders cannot serve (linkguard.mjs), or null. */
    /* `beat`: the heartbeats read from the work folders (beat.mjs), or null: every look by command. */
    constructor({ vms, conversations, resources, settleMs = 5000, probeMs = PROBE_MS, lookMs = LOOK_MS, seen = null, links = null, beat = null, now = () => Date.now(), slowMs = SLOW_MS }) {
        this.#slowMs = slowMs; this.#seen = seen; this.#links = links; this.#beat = beat; this.#now = now;
        this.#vms = vms; this.#conversations = conversations; this.#resources = resources; this.#settleMs = settleMs; this.#probeMs = probeMs; this.#lookMs = lookMs;
    }

    /* The last thing known, or null. Cheap: nothing is asked. */
    of(name) { const r = this.#records.get(name); const seen = this.#seen?.get(name); return r ? { ...r, seen: seen?.keys ?? [], ...(seen?.at ? { seenAt: seen.at } : {}) } : null; }
    /* "Seen": what it says now no longer calls its owner (Needs you); a problem of another kind, or one
       that comes back after it went away, does. */
    markSeen(name) {
        const r = this.#records.get(name);
        const keys = (r?.problems ?? []).filter((p) => p.level === 'warn' || p.level === 'bad').map((p) => p.key);
        this.#seen?.put({ name, keys, at: new Date().toISOString() });
        return this.of(name);
    }
    forget(name) { clearTimeout(this.#retry.get(name)); this.#retry.delete(name); this.#records.delete(name); this.#quiet.delete(name); this.#execAt.delete(name); this.#beat?.forget?.(name); this.#seen?.remove?.(name); try { this.forgotten(name); } catch { /* told */ } }

    /* The look under way (it may be mounting a folder again), or null. */
    busy(name) { return this.#running.get(name) ?? null; }

    /* Looks now. One look at a time per conversation: a second caller gets the same. */
    /* `asked`: by its owner, or after its machine was started: even one left alone is asked. */
    check(name, { repair = true, asked = false } = {}) {
        const going = this.#running.get(name);
        if (going) return going;
        const look = this.#look(name, repair, asked).finally(() => this.#running.delete(name));
        this.#running.set(name, look);
        return look;
    }

    async #look(name, repair, asked = false) {
        const c = this.#conversations.get(name);
        if (!c) return null;
        const at = new Date().toISOString();
        /* A machine being built, moved or restarted -- or given its new size as
           it wakes (conversations.mjs) -- is somebody else's business just now. */
        if (c.phase !== 'ready' || this.#conversations.resizing?.(name)) return this.#keep(name, { at, state: c.phase === 'restarting' || c.phase === 'ready' ? 'Restarting' : 'Starting', busy: true });
        const state = await this.#vms.state(name).catch(() => 'Unknown');
        if (state !== 'Running') return this.#keep(name, { at, state });
        const paths = this.#resources ? this.#resources.expected(name, c.work === 'kept') : (c.work === 'kept' ? ['/work'] : []);
        /* A machine that did not answer is not asked again at once: each question about it holds
           the VM manager for seconds, and every other machine waits behind it (21-10). */
        const quiet = this.#quiet.get(name);
        if (quiet && !asked && Date.now() < quiet.until) return this.#keep(name, quiet.times < 2 ? this.#slow(name, at, state) : { at, state, answering: false });
        /* Its heartbeat, when it says enough (#fromBeat): no command. Else the look by command, as always. */
        const beating = Boolean(this.#beat?.on) && c.work === 'kept';
        let facts = beating ? this.#fromBeat(name, paths, asked) : undefined;
        if (beating) this.#vms.noteBeat?.(Boolean(facts));
        if (!facts) {
            facts = await this.#probe(name, paths);
            if (!facts) {
                const times = (quiet?.times ?? 0) + 1;
                /* The first miss: the look before kept, said slow, asked again soon. The second in a row: said, then left alone. */
                if (times < 2) {
                    this.#quiet.set(name, { times, until: Date.now() + this.#slowMs });
                    this.#again(name);
                    return this.#keep(name, this.#slow(name, at, state));
                }
                this.#quiet.set(name, { times, until: Date.now() + Math.min(QUIET_MAX_MS, QUIET_MS * 2 ** (times - 2)) });
                return this.#keep(name, { at, state, answering: false });
            }
            this.#execAt.set(name, this.#now());
            /* Its beat put in its machine when it is not there or not of this version (bounded: beat.mjs, ensure). */
            if (beating) void Promise.resolve().then(() => this.#beat.ensure?.(name)).catch(() => {});
        }
        this.#quiet.delete(name); clearTimeout(this.#retry.get(name)); this.#retry.delete(name);
        /* Its kept work folder: read here, on its own disk (#509), in place of what the share says of it. */
        if (c.work === 'kept' && typeof this.#resources?.workFolder === 'function') {
            const own = workDisk(this.#resources.workFolder(name));
            if (own) facts = { ...facts, disks: { ...(facts.disks ?? {}), '/work': own } };
        }
        try { void Promise.resolve(this.probed(name, facts)).catch(() => {}); } catch { /* told, nothing more */ }
        const loose = () => paths.filter((p) => facts.mounts[p] !== 'ok');
        const remounted = []; const failed = [];
        if (loose().length > 0 && repair && this.#resources) {
            await new Promise((r) => setTimeout(r, this.#settleMs));
            facts = (await this.#probe(name, paths)) ?? facts;
            /* Looked at again just before acting: never on a machine that went to sleep meanwhile. */
            const still = loose();
            if (still.length > 0 && this.#conversations.get(name)?.phase === 'ready' && (await this.#vms.state(name).catch(() => undefined)) === 'Running') {
                /* A machine whose shared-folder helper went missing (the VM manager says to install
                   multipass-sshfs in it): installed once, as at its start, then the folder tried again. */
                let helped = false;
                for (const path of still) {
                    let why = await this.#resources.repair(name, path).catch((error) => error.message);
                    if (why && /multipass-sshfs/.test(why) && !helped) {
                        helped = true;
                        const put = await this.#vms.exec(name, [...SHARING_STEP], { timeoutMs: SHARING_MS }).catch(() => ({ code: -1 }));
                        if (put.code === 0) why = await this.#resources.repair(name, path).catch((error) => error.message);
                    }
                    if (why) failed.push({ path, why });
                }
                facts = (await this.#probe(name, paths)) ?? facts;
                for (const path of still) {
                    if (facts.mounts[path] === 'ok') remounted.push(path);
                    else if (!failed.some((f) => f.path === path)) failed.push({ path, why: 'still not there after mounting it again' });
                }
            }
        }
        const links = await this.#lookLinks(name, asked);
        return this.#keep(name, {
            at, state, answering: true, memory: facts.memory, oomKills: facts.oomKills ?? 0, ...(facts.psi ? { psi: facts.psi } : {}), ...(facts.oomKinds ? { oomKinds: facts.oomKinds } : {}), disks: facts.disks,
            paths, missing: loose(), ...(remounted.length ? { remounted } : {}), ...(failed.length ? { failed } : {}), ...(links ? { links } : {}),
            ...(failed.some((f) => f.path === '/work' && STUCK_MOUNT.test(f.why ?? '')) ? { stuckWork: true } : {}),
            ...(facts.stale ? { stale: true } : {}), ...(facts.screenLoose ? { screenLoose: facts.screenLoose } : {}), ...(facts.restartAsked ? { restartAsked: true } : {}), ...(facts.restartFresh ? { restartFresh: true } : {}),
            /* What was put back stays said until a later look finds nothing to put back. */
        });
    }

    /* THE LOOK BEFORE, said slow, after one miss: what a good look found (memory, disks, folders) stays; with none yet, only the state. */
    #slow(name, at, state) {
        const last = this.#records.get(name);
        const good = last?.state === 'Running' && last.answering !== false;
        const { slow, problems, level, early, settled, pressure, ...facts } = good ? last : {};
        return { ...facts, at, state, slow: true };
    }

    /* Asked again by itself after the short wait: the clock's own tick is minutes away. */
    #again(name) {
        clearTimeout(this.#retry.get(name));
        const timer = setTimeout(() => { this.#retry.delete(name); void this.check(name).catch(() => {}); }, this.#slowMs + 50);
        timer.unref?.();
        this.#retry.set(name, timer);
    }

    /* Its folders' links, bounded (linkguard.mjs); never what holds up a look. */
    async #lookLinks(name, force) {
        if (!this.#links) return null;
        return this.#links.check(name, { force }).catch(() => null);
    }

    /* "CHECK SHARED FOLDERS", asked by its owner: the same looks, now -- each
       folder mounted and readable (put back when loose), each link the share
       cannot serve -- and what was found or done, one item each. A machine
       that does not run is not woken: only its folders' links are looked at. */
    async checkFolders(name) {
        const record = await this.check(name, { asked: true });
        if (!record) return null;
        let links = record.links;
        if (!links && this.#links) links = await this.#links.check(name, { force: true }).catch(() => null);
        const items = [];
        if (record.state === 'Running' && record.answering === true) {
            const failed = new Map((record.failed ?? []).map((f) => [f.path, f.why]));
            for (const path of record.paths ?? []) {
                if (failed.has(path)) items.push({ kind: 'mount-failed', path, why: failed.get(path) });
                else if ((record.remounted ?? []).includes(path)) items.push({ kind: 'mount-remounted', path });
                else if ((record.missing ?? []).includes(path)) items.push({ kind: 'mount-missing', path });
                else items.push({ kind: 'mount-ok', path });
            }
        } else items.push({ kind: 'machine-off', state: record.state ?? null });
        for (const l of links?.removed ?? []) items.push({ kind: 'link-removed', folder: l.folder, path: l.path, why: l.kind });
        for (const l of links?.found ?? []) items.push({ kind: 'link-found', folder: l.folder, path: l.path, why: l.kind });
        for (const c of links?.cut ?? []) items.push({ kind: 'links-cut', folder: c.folder, why: c.why });
        return { at: record.at, items, health: this.of(name) };
    }

    /* ITS HEARTBEAT AS THE PROBE'S ANSWER (beat.mjs), or undefined -- then the look is a command, as before:
       a look asked (its owner, a start, a wake), the first look of a machine or one just back (not seen
       running and answering at the last look), a spot check every SPOT_MS, a beat not newer than our own last
       look, not fresh or not what it should be, or one that does not say each path that should be mounted. */
    #fromBeat(name, paths, asked) {
        this.#beat.expect?.(name, paths);
        if (asked) return undefined;
        const last = this.#records.get(name);
        if (last?.state !== 'Running' || last.answering !== true) return undefined;
        const ours = this.#execAt.get(name);
        if (ours === undefined || this.#now() - ours >= SPOT_MS) return undefined;
        const beat = this.#beat.read(name);
        if (!beat.ok || !(beat.at > ours)) return undefined;
        const facts = readProbe(beat.text, paths);
        if (!facts.memory || paths.some((p) => facts.mounts[p] === undefined)) return undefined;
        return facts;
    }

    async #probe(name, paths) {
        /* Its output is the agent's: not more than a few pages of it are even taken in. */
        const r = await this.#vms.exec(name, ['sh', '-c', PROBE, PROBE_NAME, ...paths], { timeoutMs: this.#probeMs, maxBytes: PROBE_BYTES * 4 }).catch(() => ({ code: 1, stdout: '' }));
        const facts = readProbe(r.stdout, paths);
        if (r.code !== 0 && !facts.memory) return undefined;
        return facts;
    }

    #keep(name, record) {
        const kept = { ...record, ...judge(record, this.#records.get(name) ?? null, this.#now()) };
        /* What was marked seen and is gone is forgotten: back later, it calls its owner again. */
        const seen = this.#seen?.get(name);
        if (seen && record.state === 'Running' && record.answering === true) { const still = seen.keys.filter((k) => kept.problems.some((p) => p.key === k)); if (still.length !== seen.keys.length) this.#seen.put(still.length ? { ...seen, keys: still } : { name, keys: [] }); }
        this.#records.set(name, kept);
        try { this.judged(name, kept); } catch { /* told, nothing more */ }
        /* Its measures kept day by day (#618, proposals.mjs): what a proposal for more is weighed against. */
        try { this.measured?.(name, kept); } catch { /* the next look */ }
        return kept;
    }

    /* Every so often, each conversation whose machine should run. A machine
       that does not run is not touched (its state alone is asked). */
    /* `quietMs`: no look by the clock that soon after a start of the server (main.mjs, quietStartMs). */
    start(everyMs = EVERY_MS, { quietMs = 0 } = {}) {
        if (!everyMs) return () => {};
        let going = false;
        const quietUntil = Date.now() + quietMs;
        const timer = setInterval(async () => {
            if (going || Date.now() < quietUntil) return;
            going = true;
            /* All at once, each within its own time: one machine slow to
               answer (or a mount that hangs) does not hold up the others.
               A look still going when its time is up goes on; the next tick
               joins it rather than starting another (check). */
            try {
                const names = this.#conversations.awake();
                const apart = Math.min(STAGGER_MS, Math.floor(everyMs / Math.max(1, names.length)));
                await Promise.all(names.map(async (name, i) => {
                    if (i > 0 && apart > 0) await new Promise((resolve) => { setTimeout(resolve, i * apart).unref?.(); });
                    let timer;
                    const bound = new Promise((resolve) => { timer = setTimeout(resolve, this.#lookMs); timer.unref?.(); });
                    return Promise.race([this.check(name).catch(() => {}), bound]).finally(() => clearTimeout(timer));
                }));
            } finally { going = false; }
        }, everyMs);
        timer.unref?.();
        return () => clearInterval(timer);
    }
}
