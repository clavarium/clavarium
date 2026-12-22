/* THE SENTENCES THIS SERVER PUTS IN A THREAD (#717, 21-12): the lines about its machine, its tool, its folders.
 * Each is a word of the reader's dictionary ({ k, v, t }, talk.mjs lineWords): the screen says it in the person's
 * language (French in server/settingswords.mjs, English here as `t` for an older screen). Short: a title or a button
 * 48 characters at most. A value that is data (a folder, a reason a refusal gave) stays as given.
 *
 *   say(k, v)    the line as talk.event takes it
 *   plain(x)     its English, for a docket or a journal (a text, or such a word)
 * Test: test/line-words.test.mjs (French for each, the same {fills}, the length). */
export const LINES = Object.freeze({
    /* Its tool or machine restarted. */
    'line-restarted': 'Tool restarted: its work goes on.',
    'line-restarted-loose': 'Work folder came loose: tool restarted.',
    'line-restarted-stuck': 'Work folder stuck: machine restarted.',
    'line-restart-failed': 'Tool not restarted: type exit in terminal.',
    'line-fresh': 'Started fresh: a new session.',
    'line-tools-updated': 'Tools updated: restart to use them.',
    'line-rebuilt': 'Machine built again: its own disk is new.',
    'line-remounted': '{path} came loose: mounted again.',
    'line-link-removed': 'Broken link removed: {folder}/{path}.',
    'line-link-node': 'Broken node_modules removed: {folder}.',
    'line-oom': 'Tool stopped: out of memory{size}.',
    'line-wake-kept': 'Machine not changed as it woke: {why}',
    'line-wake-changed': 'Machine restarted as it woke: {size}.',
    'line-settled-ok': 'Restarted: the tool started again.',
    'line-settled-no': 'Not restarted: {why}',
    'line-settled-size': 'Restarted with {size}: tool started again.',
    'line-settled-size-no': 'Not changed: {why}',
    'line-move-to': 'Moved to the shared machine {machine}.',
    'line-move-to-afresh': 'Moved to {machine}: {tool} starts afresh.',
    'line-move-to-no': 'Not moved to {machine}: {why}',
    'line-move-out': 'Moved to a machine of its own.',
    'line-move-out-afresh': 'Moved out: {tool} starts afresh.',
    'line-move-out-no': 'Not moved out of {machine}: {why}',
    'line-ai-stays': 'Its AI stays {tool}: {why}',
    'line-ai-now': 'Its AI is now {tool}.',
    /* What an owner did to a machine, and the way on. */
    'line-action-ok': '{what} in {s} s.',
    'line-action-freed': '{what} in {s} s, {gb} GB freed.',
    'line-action-no': '{what} after {s} s. {more}',
    'line-advice-force': 'Use Force stop.',
    'line-advice-manager': 'Restart the VM manager.',
    'line-advice-again': 'Try again in a moment.',
    'line-advice-look': 'Look at its state.',
    /* Its machine short (healthreact.mjs): what was said to its AI, or run. */
    'line-react-said': 'Said to its agent: {line}',
    'line-react-not': 'Not said (its tool is off): {line}',
    'line-react-ran': 'Ran: {command} (exit {code})',
    'line-react-ran-out': 'Ran: {command} (exit {code}): {out}',
    /* Its machine, as it goes (talk.mjs): the line that follows a problem. */
    'health-fixed-disk': 'Disk {from} % → {to} %: settled.',
    'health-fixed-work': 'Work folder {from} % → {to} %: settled.',
    'health-fixed-memory': 'Memory {from} % → {to} %: settled.',
    /* Its docket and its sign-in. */
    'line-handled-signin': 'Handled: a sign-in for another chat.',
    'line-reminder': 'Reminder: {text} ({when})',
    'line-reminder-key': 'Reminder from key « {by} »: {text} ({when})',
    'line-more-unhandled': '{count} more not handled meanwhile.',
    'line-signin-via': 'Signing in through « {name} »…',
    'line-signin-done': 'Signed in through « {name} ».',
    'line-signin-notyped': 'Code not typed: here is the link.',
    'line-signin-slow': '« {name} » did not answer: here is the link.',
    'line-signin-failed': '« {name} » failed: here is the link.',
    'line-signin-nocode': '« {name} » gave no code: here is the link.',
    'line-signin-link': 'Here is the sign-in link.',
    'line-hops-limit': '{from} → {to}: not passed on (limit).',
    'line-refused': 'Refused: {what}. Undo within {minutes} min.',
    /* The titles above them. */
    'line-topic-restarted': 'Restarted',
    'line-topic-tools': 'Tools',
    'line-topic-signin': 'Sign-in',
    'line-topic-reminder': 'Reminder',
    'line-topic-handled': 'Handled',
    'line-topic-unhandled': 'Not handled',
    'line-topic-hops': 'Room',
    'line-brief-oom': 'Out of memory',
    'line-brief-disk': 'Disk almost full',
    'line-brief-folder': 'Shared folder',
    'line-brief-machine': 'Machine problem',
    'line-brief-fixed': 'Fixed',
    'line-brief-action': 'Machine action failed',
    'line-brief-code-sent': 'Code sent',
    'line-brief-code-refused': 'Code refused',
    'line-brief-code-paste': 'Paste the code',
    'line-brief-signed-in': 'Signed in',
});

const fill = (text, v = {}) => text.replace(/\{(\w+)\}/g, (all, k) => (k in v ? String(typeof v[k] === 'object' && v[k] ? plain(v[k]) : v[k]) : all));

/* The line as talk.event takes it: the word, its values, its English. */
export function say(k, v) {
    if (!Object.hasOwn(LINES, k)) throw new RangeError(`No such line: ${k}`);
    const kept = v && Object.keys(v).length ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined && x !== null && x !== '')) : null;
    return { k, ...(kept && Object.keys(kept).length ? { v: kept } : {}), t: fill(LINES[k], kept ?? {}) };
}

/* Its English: a plain text as it is, or a word with its values filled. */
export function plain(x) {
    if (typeof x === 'string') return x;
    if (x && typeof x === 'object' && typeof x.t === 'string') return x.t;
    return '';
}
