/* ONE LINE AT A TIME INTO A CONVERSATION'S TERMINAL, WHOEVER TYPES IT (#665, 19-12).
   Three parts of this server type into a tool's terminal: talk.mjs (its chat's lines: the invitation, the
   line that wakes it -- the line, then its Enter 200 ms later), wakeups.mjs (wake-ups, Docket's line, the
   guide's -- the line and its Enter at once) and answerer.mjs (an answer: the text, then Enter). Each kept
   its own lines apart, not the others': Docket's line fell between the invitation and its Enter, the two
   were sent as one line, and the invitation's Enter came later, into what came next (a command being typed).
   Each now types inside its conversation's turn: the line and its Enter, then the next one. Only the typing
   waits here -- never the waits before it (a person typing, a machine warming). */
const turns = new Map();

/* Runs `fn` once every line typed before into `name`'s terminal is done; resolves with what `fn` gives. */
export function inTurn(name, fn) {
    const before = turns.get(name) ?? Promise.resolve();
    const mine = before.then(() => holding(name, fn));
    const done = mine.then(() => {}, () => {});
    turns.set(name, done);
    void done.then(() => { if (turns.get(name) === done) turns.delete(name); });
    return mine;
}

/* WHILE A LINE OF THIS SERVER GOES (24-12): the keys a person types are kept, and let through once it is sent. The
   server looks that the line is free, then its key travels (a process to start, a channel to cross -- long on a loaded
   machine); the person's first keys fell in that moment, and the line of the server in the middle of theirs ("echo arYou
   have something...med"). Kept, they come after it, whole. */
const held = new Map();
async function holding(name, fn) {
    const mine = { keys: [] };
    held.set(name, mine);
    try { return await fn(); } finally { held.delete(name); for (const write of mine.keys) write(); }
}
/* `write()` now, or once the line being typed is sent. */
export function keysOf(name, write) {
    const mine = held.get(name);
    if (mine) mine.keys.push(write); else write();
}
