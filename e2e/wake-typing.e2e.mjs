/* #644 (19-12): the server's docket line (« You have something to handle: run "docket". ») typed into a terminal
   while a person types there landed in the middle of the line ("cd ../resouYou have...rces/site"). The line was
   free when the server looked, then its terminal was opened and the person began a line meanwhile. Here that moment
   is held on purpose (`beforeWarm`): the server has found the line free, the person types half a line, then the
   terminal is ready. The person's line must run whole, and the server's line come after it, whole too. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bench, SKIP } from './bench.mjs';

const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });
const WAKE = 'You have something to handle: run "docket".';
const LINE = 'echo slow-typed-644-done-while-the-server-waits';
const OUT = 'slow-typed-644-done-while-the-server-waits';

test('a docket line due while a person starts typing: the person\'s line stays whole, the server\'s line comes after', { skip: SKIP }, async (t) => {
    /* Armed below: the next opening of a terminal for a line of the server waits until it is let go. */
    let armed = false; let reached; let letGo;
    const atWarm = new Promise((r) => { reached = r; });
    const released = new Promise((r) => { letGo = r; });
    const b = await bench(t, { beforeWarm: async () => { if (!armed) return; armed = false; reached(); await released; } });
    const me = await b.person();
    /* Its chat on (the default): a call goes to its docket, and the docket types its line into the terminal. */
    await me.create('typist');
    const made = await me.api('/api/conversations/typist/wakeups', { kind: 'call', message: 'look at the queue' });
    assert.equal(made.status, 201);
    const address = `${b.origin}${made.body.address}`;
    const tab = me.page.locator('#view-terminal');
    if (await tab.isVisible() && (await tab.getAttribute('aria-pressed')) !== 'true') await tab.click();
    /* Focused without a click: a click is a mouse report, which the old server took for a line begun (now it is not:
       see TypingWatch); the race is what this test is about. */
    await me.page.locator('#terminal .xterm-helper-textarea').focus();
    /* Quiet first, and what its setup may have told already counted: only the call's line is waited for. */
    await pause(4000);
    const count = (screen) => screen.split(WAKE).length - 1;
    const before = count(await me.screen());
    armed = true;
    const outside = await b.browser.newContext();
    t.after(() => outside.close());
    const called = await outside.request.post(address, { data: 'order 644' });
    assert.equal(called.status(), 202);
    /* The server found the line free and opens the terminal: meanwhile the person types half a line, slowly. */
    await Promise.race([atWarm, new Promise((r, no) => { setTimeout(() => no(new Error('the server never came to type its line')), 30_000).unref(); /* a guard only: it does not keep the process 30 s after the test */ })]);
    await me.page.keyboard.type(LINE.slice(0, 20), { delay: 150 });
    await me.until('the half line is in the terminal', async () => (await me.screen()).includes(LINE.slice(0, 20)), 15_000);
    letGo();
    await me.page.keyboard.type(LINE.slice(20), { delay: 150 });
    await me.page.keyboard.press('Enter');
    const mixed = (screen) => screen.split('\n').some((row) => row.includes('slow-typ') && row.includes('You have'));
    /* Its output, alone on its row: nothing fell into the line. */
    await me.until('the line ran whole', async () => {
        const screen = await me.screen();
        assert.ok(!mixed(screen), `the server's line fell into the person's:\n${screen}`);
        return screen.split('\n').some((row) => row.trimEnd() === OUT);
    }, 30_000);
    /* Then the server's line, whole, after it. */
    await me.until('the docket line of the call was typed', async () => count(await me.screen()) > before, 60_000);
    const screen = await me.screen();
    assert.ok(!mixed(screen), `no row mixes both:\n${screen}`);
    assert.ok(screen.lastIndexOf(`${OUT}\n`) < screen.lastIndexOf(WAKE), `the server waited for the person:\n${screen}`);
    assert.deepEqual(me.errors, []);
});

test('a docket line sent as a person begins a line, the last look having found it free: the person\'s line stays whole', { skip: SKIP }, async (t) => {
    /* The server looked, the line was free, and its key is on the way (a machine under load: a process to start, a
       channel to cross): that moment is held here on purpose. The person's first keys fall in it (seen at night, 24-12:
       a command typed at the start of a conversation never ran, the server's line was in its middle). */
    let armed = false; let reached; let letGo;
    const atSend = new Promise((r) => { reached = r; });
    const released = new Promise((r) => { letGo = r; });
    const b = await bench(t, { beforeSend: async () => { if (!armed) return; armed = false; reached(); await released; } });
    const me = await b.person();
    await me.create('hasty');
    const made = await me.api('/api/conversations/hasty/wakeups', { kind: 'call', message: 'look at the queue' });
    assert.equal(made.status, 201);
    const address = `${b.origin}${made.body.address}`;
    const tab = me.page.locator('#view-terminal');
    if (await tab.isVisible() && (await tab.getAttribute('aria-pressed')) !== 'true') await tab.click();
    await me.page.locator('#terminal .xterm-helper-textarea').focus();
    await pause(4000);
    const count = (screen) => screen.split(WAKE).length - 1;
    const before = count(await me.screen());
    armed = true;
    const outside = await b.browser.newContext();
    t.after(() => outside.close());
    assert.equal((await outside.request.post(address, { data: 'order 644' })).status(), 202);
    await Promise.race([atSend, pause(30_000).then(() => { throw new Error('the server never came to send its line'); })]);
    /* The person starts a line, then the server's key goes. */
    await me.page.keyboard.type(LINE.slice(0, 20), { delay: 50 });
    await pause(500);
    letGo();
    await me.page.keyboard.type(LINE.slice(20), { delay: 50 });
    await me.page.keyboard.press('Enter');
    const mixed = (screen) => screen.split('\n').some((row) => row.includes('slow-typ') && row.includes('You have'));
    await me.until('the line ran whole', async () => {
        const screen = await me.screen();
        assert.ok(!mixed(screen), `the server's line fell into the person's:\n${screen}`);
        return screen.split('\n').some((row) => row.trimEnd() === OUT);
    }, 30_000);
    await me.until('the docket line of the call was typed', async () => count(await me.screen()) > before, 60_000);
    assert.ok(!mixed(await me.screen()), 'no row mixes both');
    assert.deepEqual(me.errors, []);
});
