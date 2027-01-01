/* THE TERMINAL BRIDGE: browser <-> WebSocket <-> PTY <-> tmux <-> the tool.
 *
 * It carries bytes and reads none of them. What the tool prints is never
 * parsed here: that is the rule the whole product stands on. (The one
 * exception is not here: see answerer.mjs, which the owner turns on.)
 *
 * On the wire:
 *   browser -> server   binary frame   keystrokes
 *                       text frame     {"type":"resize","cols":n,"rows":n}
 *   server -> browser   binary frame   terminal output
 *                       text frame     {"type":"ready"}  the terminal is attached
 *                                      {"type":"status","text":...,"progress":...}  e.g. waking
                                        (either may be missing: see conversations.mjs, progress)
 *                                      {"type":"error","text":...,"retry":bool}   then close 1011
 *                                        (retry: it may work in a moment by itself,
 *                                        e.g. a machine that is starting: the page tries again)
 *   close 1000  the tool exited, the session is over
 *   close 4001  taken over: never sent since 16-12 (several screens at once: seats.mjs);
 *               the code is kept, and a page that still knows it does no harm
 */
import { WebSocketServer } from 'ws';
import { isConversationName } from './names.mjs';
import { Viewers } from './seats.mjs';
import { makeOriginCheck } from './gate.mjs';
import { keysOf } from './typeturn.mjs';

export const PATH = '/terminal';
export const CLOSE_ENDED = 1000;
export const CLOSE_TAKEN = 4001;
/* A screen whose right on this terminal was taken back (a member's, an account disabled): put out at once. */
export const CLOSE_REVOKED = 4003;
/* A page that came back by itself (a dropped connection, this server restarted) to a machine put to sleep or
   stopped: not woken -- only a person opening it wakes it (16-11: a tab left open woke a sleeper at each update). */
export const CLOSE_ASLEEP = 4004;
/* A channel that dropped is reopened after a moment, a few times a minute at most. */
export const REOPEN_AFTER_MS = 1000;
/* THE SCREENS OF A CHANNEL CLOSED (16-12, found on the owner's tablet): a channel is closed and opened again -- a
   repair asked by one screen, a channel reopened while another screen came, the newest of two openings kept. Its
   screens were dropped without a word: still connected, they never had a byte again, and after a while their page
   asked for a repair (refused to a member: "This is for administrators"). Now they are carried to the next
   opening of that terminal (told ready, redrawn); none within CARRY_MS, they are closed with CLOSE_AGAIN and their
   page comes back by itself. */
export const CARRY_MS = 15_000;
/* A SCREEN GONE WITHOUT A WORD (16-12: a tablet on a lossy network): asked every PING_MS whether it is there (a
   WebSocket ping, answered by the browser itself); no answer by the next ask, it is let go -- only itself: the
   other screens of that terminal go on, and the terminal answers the one still there. */
export const PING_MS = 20_000;
export const CLOSE_AGAIN = 4012;
export const REDRAW_AFTER_MS = 250;
export const REOPEN_MAX = 5;
/* tmux's prefix key, and how long after a screen pressed it nothing of this
   server is typed down that screen's channel. */
const PREFIX = '\x02';
export const PREFIX_QUIET_MS = 60_000;
const COLS = [2, 500];
const ROWS = [2, 300];

const within = (n, [low, high]) => Number.isInteger(n) && n >= low && n <= high;

/* A TERMINAL OPENED BEFORE ANY SCREEN (`warm`) IS ASKED WHAT IT IS, AND
   SOMEBODY MUST ANSWER. When tmux starts, it asks the terminal who it is
   (the "device attributes" questions) and waits for an answer. With no
   screen nobody answers; tmux then waits five seconds and redraws the whole
   screen -- in front of the person who has come meanwhile: a selection being
   made is wiped, a long press on a tablet lost, at a moment that depends on
   how fast the machine was (measured: the browser tests failed a different
   one each run). So while no screen is there, the bridge answers as the
   page's terminal (xterm.js) would; tmux settles at once, when nobody looks.
   Only these two questions, only while there is no screen.
   What tmux says back to a terminal at that moment is lost with nobody
   there, and one thing of it matters: "report your focus" (tmux is told to
   pass focus on: see tmux.mjs; a tool asked for it). A screen that takes a
   terminal already open is therefore told it in tmux's place
   (FOCUS_REPORTS), as tmux tells a terminal it starts with. */
const ASKED_PRIMARY = /\x1b\[0?c/;
const ASKED_SECONDARY = /\x1b\[>0?c/;
export const FOCUS_REPORTS = '\x1b[?1004h';
export function answerForAbsentScreen(output) {
    const text = String(output);
    return `${ASKED_PRIMARY.test(text) ? '\x1b[?1;2c' : ''}${ASKED_SECONDARY.test(text) ? '\x1b[>0;276;0c' : ''}`;
}

/* A page from another site, open in the same browser, must not be able to
   attach: a WebSocket is not covered by the same-origin policy, so the Origin
   header is compared by hand. Kept under this name for the callers that have
   no declared public address. */
export const sameOrigin = makeOriginCheck();

/* `spawn(name, cols, rows, say)` returns a PTY-like object (write, resize,
   kill, onData, onExit), or a promise of one; `say(text, progress)` tells the
   screen what is taking time. Injected, so tests need neither tmux nor a real PTY.
   `onLeft(name)` is called when a screen goes away; `onEnded(name)` when the
   terminal ended by itself, and answers (a promise of) whether the tool is
   still running, in which case only the channel dropped; `onRejoin(name)`
   when a screen takes a terminal that was already open. `originOk` and
   `gate` decide who may attach at all: see gate.mjs. */
/* WHAT A TERMINAL SAYS BY ITSELF, shown on a screen: the focus coming and going, its answers to the
   program asking what it is, where its cursor is, which colours it has. Sent like keys, they are no
   one typing: never "used just now" (a conversation nobody touched rose in Recent with them). */
const BY_ITSELF = /\x1b\[[IO]|\x1b\[\??[>=]?[\d;]*c|\x1b\[\d+;\d+R|\x1b\][\d;]*(?:rgb:[0-9a-fA-F/]+)?(?:\x07|\x1b\\)|\x1bP[^\x1b]*\x1b\\/g;
export const byHand = (typed) => String(typed ?? '').replace(BY_ITSELF, '').length > 0;

export function attachBridge(server, { spawn, onLeft = () => {}, onEnded = () => {}, originOk = sameOrigin, gate = () => 'local', decide = () => true, memberName = () => undefined, onRejoin = () => {}, onTyped = () => {}, asleep = () => false, carryMs = CARRY_MS, pingMs = PING_MS, onCut = () => {} }) {
    const sockets = new WebSocketServer({ noServer: true });
    /* Every screen at a conversation's terminal, open or still waiting for it (seats.mjs). */
    const viewers = new Viewers();
    /* THE MEMBERS AT A TERMINAL, each with what lets it stay: asked again when what they were given
       changes (recheck), and before anything they type is typed. A right taken
       back used to end only at the next connection -- an open terminal went on (found 19-10). */
    const heldSeats = new Map();      /* viewer -> () => still allowed */
    const revoked = new WeakSet();
    /* Who a screen is, for What happened: a member (#419), else the page of an administrator. */
    const fromMember = new WeakSet();
    const allowed = (viewer) => {
        if (revoked.has(viewer)) return false;
        const still = heldSeats.get(viewer);
        if (!still || still()) return true;
        revoked.add(viewer); heldSeats.delete(viewer);
        viewer.close(CLOSE_REVOKED, 'not given any more');
        /* A screen that does not answer the close is not waited for. */
        setTimeout(() => viewer.terminate(), 2000).unref?.();
        return false;
    };

    server.on('upgrade', (request, socket, head) => {
        const url = new URL(request.url ?? '/', 'http://local');
        let name;
        let still;
        let member = false;
        if (url.pathname === PATH) {
            name = url.searchParams.get('c') ?? '';
            if (!isConversationName(name) || !originOk(request.headers)) { socket.destroy(); return; }
            if (gate(request.headers) !== undefined) {
                /* Its terminal: the one decision (ownership.mjs, decide) -- an administrator made a member, or an account
                   disabled: its open terminals end too (#419). */
                still = () => { const who = gate(request.headers); return who !== undefined && decide(who, `conversation:${name}`, 'x'); };
                if (!still()) { socket.destroy(); return; }
            } else {
                /* A member (#431): the terminal of a conversation it was given, only; ends when that right goes. */
                const ask = () => memberName(request.headers, name) ?? '';
                if (ask() !== name) { socket.destroy(); return; }
                still = () => ask() === name;
                member = true;
            }
        } else return;
        const cols = Number(url.searchParams.get('cols'));
        const rows = Number(url.searchParams.get('rows'));
        /* `resume=1`: the page comes back by itself, nobody asked to open it. */
        const resume = url.searchParams.get('resume') === '1';
        sockets.handleUpgrade(request, socket, head, (viewer) => {
            if (still) { heldSeats.set(viewer, still); viewer.on('close', () => heldSeats.delete(viewer)); }
            if (member) fromMember.add(viewer);
            seat(viewer, name, within(cols, COLS) ? cols : 80, within(rows, ROWS) ? rows : 24, resume);
        });
    });

    /* THE TERMINAL OF A RUNNING MACHINE STAYS OPEN, screen or no screen.
     *
     * Opening a terminal into a VM costs one to three seconds (measured: the
     * VM manager is asked for the machine's state, then opens a channel into
     * it). Paid at every page load, the owner felt it at once. So the channel
     * is opened when the machine is known to run and KEPT: a screen that
     * arrives takes it as it is and asks the tool to redraw, at once. A
     * screen that takes the conversation from another gets it the same way.
     *
     * If the channel drops while the tool is still running, it is reopened by
     * itself. It is closed on purpose only when the machine is put to sleep,
     * stopped or deleted (`drop`), or when this server stops.
     */
    /* name -> { terminal, sinks, active, cols, rows, prefixAt }: `sinks`, every screen that receives
       its output, with its own size (viewer -> { cols, rows }); `active`, the one that answers the
       terminal's questions (the latest to type, else the latest to come); `cols`/`rows`, its size now. */
    const live = new Map();
    const reopened = new Map();      /* name -> times of recent automatic reopenings */
    const opening = new Map();       /* name -> the opening under way */
    const carried = new Map();       /* name -> { sinks, timer }: the screens of a channel closed, waiting for the next */
    /* name -> when its terminal was last closed for its machine's sake (put
       to sleep, stopped, deleted) or ended by itself: what was known of its
       machine before that is not known any more (talk.mjs). */
    const dropped = new Map();

    /* A terminal that has just closed refuses a new size with an error that
       would take the whole server down: a size nobody will see is not worth that. */
    const resize = (kept, cols, rows) => { try { kept.terminal.resize(cols, rows); } catch { /* closed meanwhile */ } };
    /* The size is set a line short, then right: that makes the tool draw its whole screen again.
       The two sizes are sent APART. Sent together, they reached the
       machine as one change to the size it already had: nothing was
       redrawn, and the page waited for an output that never came
       (measured on the live site: a reload stayed blank). */
    const redraw = (name, kept) => {
        resize(kept, kept.cols, Math.max(2, kept.rows - 1));
        setTimeout(() => { if (live.get(name) === kept) resize(kept, kept.cols, kept.rows); }, REDRAW_AFTER_MS);
    };
    /* SEVERAL SCREENS, ONE SIZE (16-12): the terminal takes the size of the screen that typed or
       resized last, with a full redraw when that changes its size. */
    const follow = (name, kept, viewer) => {
        kept.active = viewer;
        const size = kept.sinks.get(viewer);
        if (!size || (size.cols === kept.cols && size.rows === kept.rows)) return;
        kept.cols = size.cols; kept.rows = size.rows;
        redraw(name, kept);
    };
    /* A screen leaves its terminal: only itself. The size stays until another one types. */
    const detach = (kept, viewer) => {
        kept.sinks.delete(viewer);
        if (kept.active === viewer) kept.active = [...kept.sinks.keys()].pop() ?? null;
    };
    const tell = (kept, frame, binary = false) => { for (const sink of kept.sinks.keys()) if (sink.readyState === 1) sink.send(frame, { binary }); };

    function close(name) {
        const kept = live.get(name);
        if (!kept) return;
        live.delete(name);
        carry(name, kept.sinks);
        kept.sinks = new Map(); kept.active = null;
        /* A terminal whose program is already gone refuses to be killed
           again, loudly: there is nothing left to do about it. */
        try { kept.terminal.kill(); } catch { /* already gone */ }
    }

    /* Its screens kept for the next opening of `name` (see CARRY_MS); closed if none comes in time. */
    function carry(name, sinks) {
        const open = [...sinks].filter(([sink]) => sink.readyState === 1);
        if (!open.length) return;
        const was = carried.get(name);
        if (was) clearTimeout(was.timer);
        const all = new Map([...(was?.sinks ?? []), ...open]);
        const timer = setTimeout(() => {
            if (carried.get(name)?.sinks !== all) return;
            carried.delete(name);
            for (const sink of all.keys()) if (sink.readyState === 1) sink.close(CLOSE_AGAIN, 'open it again');
        }, carryMs);
        timer.unref?.();
        carried.set(name, { sinks: all, timer, typed: was?.typed ?? [] });
    }
    /* The screens carried, taken by the terminal just opened: told it is there, redrawn for them. */
    function takeCarried(name, kept) {
        const was = carried.get(name);
        if (!was) return;
        carried.delete(name); clearTimeout(was.timer);
        let more = false;
        for (const [sink, size] of was.sinks) {
            if (sink.readyState !== 1 || kept.sinks.has(sink)) continue;
            kept.sinks.set(sink, size); more = true;
            sink.send(JSON.stringify({ type: 'ready' }));
        }
        if (!kept.active || !kept.sinks.has(kept.active)) kept.active = [...kept.sinks.keys()].pop() ?? null;
        /* What they typed meanwhile, in its order. */
        for (const keys of was.typed) { try { kept.terminal.write(keys); } catch { /* closed meanwhile */ } }
        if (more) redraw(name, kept);
    }

    /* Opens the terminal of `name` and keeps it; `sinks` are the screens that
       receive its output (none: a Map left empty), `active` the one it opens for. */
    /* ONE OPENING AT A TIME. Opening takes seconds (into the machine, then
       tmux); a second one asked meanwhile -- the server's own `warm` after a
       restart, a line to type, a screen -- used to open another terminal,
       and the newest closed the first: a line typed into the first lost its
       Enter, and was typed again (seen on a real deployment). The one being
       opened is waited for instead (`opening`). */
    function open(name, cols, rows, sinks = new Map(), active = null) {
        const run = openNow(name, cols, rows, sinks, active);
        opening.set(name, run);
        const done = () => { if (opening.get(name) === run) opening.delete(name); };
        run.then(done, done);
        return run;
    }
    async function openNow(name, cols, rows, sinks, active) {
        /* Who opens it, for What happened when it wakes a sleeper: a screen, or this server (warm). */
        const who = active ? (fromMember.has(active) ? 'a member' : 'a page') : undefined;
        /* `progress`: where a start is, step by step (conversations.mjs); every screen there draws it. */
        const say = (text, progress) => {
            const frame = JSON.stringify({ type: 'status', ...(text ? { text } : {}), ...(progress ? { progress } : {}) });
            for (const viewer of viewers.of(name)) if (viewer.readyState === 1) viewer.send(frame);
        };
        const terminal = await spawn(name, cols, rows, say, who);
        /* While it was being opened another one may have been: the newest wins. */
        if (live.has(name)) close(name);
        const kept = { terminal, sinks, active, cols, rows, openedAt: Date.now(), outputAt: Date.now() };
        live.set(name, kept);
        takeCarried(name, kept);
        terminal.onData((bytes) => {
            kept.outputAt = Date.now();
            if (kept.sinks.size > 0) { tell(kept, bytes, true); return; }
            const answer = answerForAbsentScreen(bytes); if (answer) terminal.write(answer);
        });
        terminal.onExit(async () => {
            if (live.get(name) !== kept) return;              /* we closed it ourselves */
            live.delete(name);
            /* Asked, not guessed: is the tool still running in there? */
            const stillRunning = await onEnded(name);
            const recent = (reopened.get(name) ?? []).filter((at) => Date.now() - at < 60_000);
            if (!stillRunning) dropped.set(name, Date.now());
            if (stillRunning && recent.length < REOPEN_MAX && !live.has(name)) {
                /* Only the channel dropped: it is reopened, for whoever is there or will come. */
                reopened.set(name, [...recent, Date.now()]);
                setTimeout(() => {
                    if (live.has(name)) return;
                    /* The same screens, carried over: their keys go to the new one (see `seat`). */
                    open(name, kept.cols, kept.rows, kept.sinks, kept.active).then(() => { if (kept.sinks.size === 0) onLeft(name); }, () => { for (const sink of kept.sinks.keys()) sink.close(1011, 'cannot reopen'); });
                }, REOPEN_AFTER_MS).unref?.();
                return;
            }
            for (const sink of kept.sinks.keys()) sink.close(CLOSE_ENDED, 'ended');
        });
        return kept;
    }

    /* SEVERAL SCREENS AT ONE TERMINAL (16-12): no take-over. Its output goes to every screen there,
       what any of them types goes in, one leaving takes only itself away; `onLeft` is said when the
       last one leaves (and `onRejoin` when the first comes to a terminal already open: they pair). */
    async function seat(viewer, name, cols, rows, resume = false) {
        const first = viewers.join(name, viewer);
        viewer.alive = true;
        viewer.on('pong', () => { viewer.alive = true; });
        let gone = false;
        viewer.on('close', () => {
            gone = true;
            const kept = live.get(name);
            if (kept?.sinks.has(viewer)) detach(kept, viewer);     /* the terminal stays open */
            carried.get(name)?.sinks.delete(viewer);
            if (viewers.leave(name, viewer)) onLeft(name);
        });
        const size = { cols, rows };

        let kept = live.get(name);
        /* Being opened already (by the server, or for another screen): that one is taken. */
        if (!kept && opening.has(name)) {
            kept = await opening.get(name).then(() => live.get(name), () => undefined);
            if (gone) return;
        }
        if (kept) {
            /* Taken as it is, with a full redraw for the newcomer. Alone there, the terminal takes
               its size; with others, it keeps the size of the one that typed last. */
            const alone = kept.sinks.size === 0;
            kept.sinks.set(viewer, size);
            if (first) onRejoin(name);
            if (viewer.readyState === 1) viewer.send(Buffer.from(FOCUS_REPORTS), { binary: true });
            if (alone) { kept.active = viewer; kept.cols = cols; kept.rows = rows; }
            redraw(name, kept);
        } else {
            /* Asleep or stopped, and nobody asked: left so; the page offers to wake it. */
            if (resume && (() => { try { return asleep(name) === true; } catch { return false; } })()) { viewer.close(CLOSE_ASLEEP, 'asleep'); return; }
            try { kept = await open(name, cols, rows, new Map([[viewer, size]]), viewer); }
            catch (error) {
                /* Only a message written for the person is passed on. */
                const text = typeof error?.status === 'number' ? error.message : 'The terminal could not be opened.';
                if (viewer.readyState === 1) { viewer.send(JSON.stringify({ type: 'error', text, gone: error?.status === 410, retry: error?.retry === true })); viewer.close(1011, 'cannot open'); }
                return;
            }
            if (gone) detach(kept, viewer);
        }
        /* Said in so many words: the page must not have to guess, from an
           output that may not come, that its terminal is there. */
        if (viewer.readyState === 1) viewer.send(JSON.stringify({ type: 'ready' }));
        viewer.on('message', (data, binary) => {
            /* The terminal open NOW (it may have been reopened since), if this screen is at it. */
            const now = live.get(name);
            /* Carried, its terminal being opened again: what it types by hand waits for it (a few lines at most). */
            const waiting = carried.get(name);
            if (!now?.sinks.has(viewer) && binary && waiting?.sinks.has(viewer) && allowed(viewer)) {
                const typed = data.toString();
                if (byHand(typed) && waiting.typed.reduce((n, x) => n + x.length, 0) + typed.length <= 4096) waiting.typed.push(typed);
                return;
            }
            if (!now?.sinks.has(viewer) || !allowed(viewer)) return;
            /* `onTyped`: told THAT something came from a screen (the owner is there), which is not reading what the tool prints. */
            if (binary) {
                const typed = data.toString();
                if (byHand(typed)) follow(name, now, viewer);
                /* What a terminal says by itself (its answers, its focus) is taken from one screen
                   only: the others' answers would reach the tool twice. */
                else if (now.active !== viewer) return;
                /* tmux's prefix key (Ctrl-B): what comes next may be read as
                   a tmux command, not by the tool. A line of this server is
                   then not typed through this channel for a while (`type`). */
                if (typed.includes(PREFIX)) now.prefixAt = Date.now();
                keysOf(name, () => { now.terminal.write(typed); if (byHand(typed)) onTyped(name, typed); }); return;
            }
            let message;
            try { message = JSON.parse(data.toString()); } catch { return; }
            if (message?.type === 'resize' && within(message.cols, COLS) && within(message.rows, ROWS)) {
                /* The same size said again (a page says it when told ready, and again a moment later) is no
                   gesture: another screen keeps the terminal. Taken, it drew the size of the one that did not
                   type -- a phone's 51 rows on a desk's 38, what the desk typed scrolled out of its sight (19-12). */
                const again = size.cols === message.cols && size.rows === message.rows;
                if (again && now.active !== viewer && now.sinks.has(now.active)) return;
                size.cols = message.cols; size.rows = message.rows;
                now.active = viewer; now.cols = message.cols; now.rows = message.rows;
                resize(now, message.cols, message.rows);
            }
        });
    }

    /* Opens the terminal of a machine known to run, before anybody asks: the
       first screen then shows it at once. Does nothing if it is open already. */
    async function warm(name) {
        if (live.has(name)) return;
        if (opening.has(name)) { await opening.get(name).catch(() => {}); return; }
        try { await open(name, 120, 40); onLeft(name); } catch { /* it will be opened when a screen asks */ }
    }

    /* A LINE OF THIS SERVER, TYPED DOWN THE CHANNEL ALREADY OPEN (talk.mjs):
       the terminal kept here is attached to the tool's own tmux pane, so
       writing to it is typing there -- with no command sent into the machine.
       The line, then Enter `enterAfterMs` later (apart: see ENTER_AFTER_MS in
       talk.mjs). Resolves false when there is no such channel, or when a
       screen pressed tmux's prefix key lately; the caller then uses its
       other way; 'enter' when the line went but its Enter could not. Nothing
       of it is told to `onTyped`: nobody typed. */
    async function type(name, line, enterAfterMs = 0) {
        const kept = live.get(name);
        if (!kept || Date.now() - (kept.prefixAt ?? -Infinity) < PREFIX_QUIET_MS) return false;
        try { kept.terminal.write(String(line)); } catch { return false; }
        if (enterAfterMs > 0) await new Promise((r) => { setTimeout(r, enterAfterMs).unref?.(); });
        /* The line is in the tool's input now: its Enter goes down whichever
           terminal is open on the same pane by then. None: 'enter', the
           caller sends the Enter alone -- never the line again. */
        const now = live.get(name);
        try { if (now) { now.terminal.write('\r'); return true; } } catch { /* closed meanwhile */ }
        return 'enter';
    }

    /* Each screen asked whether it is there (see PING_MS). */
    const pinging = setInterval(() => {
        for (const name of new Set([...live.keys(), ...carried.keys(), ...opening.keys()])) for (const viewer of viewers.of(name)) {
            if (viewer.readyState !== 1 || typeof viewer.ping !== 'function') continue;
            if (viewer.alive === false) { try { onCut(name); } catch { /* told, nothing more */ } viewer.terminate?.(); continue; }
            viewer.alive = false;
            try { viewer.ping(); } catch { /* closing */ }
        }
    }, pingMs);
    pinging.unref?.();
    server.on('close', () => { clearInterval(pinging); for (const name of [...live.keys()]) close(name); });

    /* `drop(name)` closes a kept terminal at once: the machine is being put
       to sleep, stopped or deleted, and a channel into it would hang.
       `open(name)`: whether a terminal of it is kept open now. */
    /* `type(name, line, ms)`: see above. `droppedAt(name)`: when it was last
       closed for its machine's sake, or undefined. */
    const drop = (name) => { dropped.set(name, Date.now()); close(name); };
    /* `settled(name)`: how long its terminal has been open, and how long
       since anything came out of it -- THAT something came, never what: a
       tool still drawing its first screen is not reading its keyboard yet. */
    const settled = (name) => { const kept = live.get(name); return kept ? { openFor: Date.now() - kept.openedAt, quietFor: Date.now() - kept.outputAt } : null; };
    /* What people were given changed: each screen at a terminal is asked again. */
    const recheck = () => { for (const viewer of [...heldSeats.keys()]) allowed(viewer); };
    return { viewers, drop, warm, type, settled, recheck, open: (name) => live.has(name), droppedAt: (name) => dropped.get(name) };
}
