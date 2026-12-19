/* A FRESH START (18-12, server/freshstart.mjs): its weekly suggestion, at a quiet hour, never forced; what the new
   session is told first. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WeeklyFresh, slotOf, slotMinute, due, freshText, WEEKLY_TEXT, COMMAND } from '../server/freshstart.mjs';

const local = (y, m, d, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();
/* 20-12-2026 is a Sunday. */
const SUNDAY = local(2026, 12, 20);

test('each conversation has its own minute on Sunday between 03:00 and 05:00 of this server, the same every week', () => {
    const names = ['clavarium', 'family', 'helper', 'mail', 'a', 'b', 'c', 'd'];
    for (const name of names) {
        const at = new Date(slotOf(name, SUNDAY + 12 * 3600_000));
        assert.equal(at.getDay(), 0, name);
        assert.ok(at.getHours() >= 3 && at.getHours() < 5, `${name}: ${at}`);
        assert.equal(at.getMinutes() + (at.getHours() - 3) * 60, slotMinute(name));
        /* Any moment of the week after names the same Sunday's time, a week on. */
        assert.equal(slotOf(name, SUNDAY + 3 * 86_400_000), slotOf(name, SUNDAY + 12 * 3600_000));
        assert.equal(slotOf(name, SUNDAY + 7 * 86_400_000 + 3600_000), slotOf(name, SUNDAY) + 7 * 86_400_000);
    }
    assert.ok(new Set(names.map(slotMinute)).size > 1, 'spread, not all at once');
});

test('due within the hour after its time, once a week: before it, after the hour, or told already this week, not', () => {
    const slot = slotOf('family', SUNDAY);
    assert.equal(due('family', slot - 60_000), false, 'a minute early');
    assert.equal(due('family', slot), true);
    assert.equal(due('family', slot + 59 * 60_000), true);
    assert.equal(due('family', slot + 61 * 60_000), false, 'missed: never told late in the day');
    assert.equal(due('family', slot + 10 * 60_000, slot), false, 'told already');
    assert.equal(due('family', slot + 7 * 86_400_000, slot), true, 'a week on');
    assert.equal(due('family', local(2026, 12, 23, 3, 30)), false, 'a Wednesday');
});

test('the suggestion goes through its docket, to an awake AI that can take up its session, its owner not having turned it off; once', () => {
    const posted = [];
    let told = {};
    let clock = slotOf('family', SUNDAY) + 5 * 60_000;
    const list = [
        { name: 'family', ai: true, resumes: true },
        { name: 'off', ai: true, resumes: true, weeklyFresh: false },
        { name: 'shell', ai: false, resumes: false },
        { name: 'asleep', ai: true, resumes: true },
        { name: 'nodocket', ai: true, resumes: true },
    ];
    const weekly = new WeeklyFresh({ list: () => list, awake: () => ['family', 'off', 'shell', 'nodocket'], docketOn: (name) => name !== 'nodocket',
        post: (name, event) => posted.push([name, event]), store: { get: () => told, set: (v) => { told = v; } }, now: () => clock });
    /* Each at its own minute: every one looked at within its own hour. */
    for (let m = 0; m < 3 * 60; m += 5) { clock = local(2026, 12, 20, 3, 0) + m * 60_000; weekly.tick(); }
    assert.deepEqual(posted.map(([name]) => name), ['family']);
    assert.equal(posted[0][1].kind, 'weekly-tidy');
    assert.equal(posted[0][1].text, WEEKLY_TEXT);
    assert.ok(WEEKLY_TEXT.includes(`${COMMAND} --handoff`), 'the exact command');
    assert.match(WEEKLY_TEXT, /handoff/); assert.match(WEEKLY_TEXT, /Work in progress\? Skip it/); assert.match(WEEKLY_TEXT, /archived and cleaned by the retention settings/);
    assert.ok(WEEKLY_TEXT.length <= 500, 'one docket event keeps it whole');
    assert.equal(typeof told.family, 'number');
    /* The week after: again. */
    clock = slotOf('family', SUNDAY) + 7 * 86_400_000 + 60_000;
    assert.deepEqual(weekly.tick(), ['family']);
    /* A docket that fails: not marked told, tried again within the hour. */
    const failing = new WeeklyFresh({ list: () => list.slice(0, 1), awake: () => ['family'], docketOn: () => true, post: () => { throw new Error('full'); }, store: { get: () => ({}), set: () => assert.fail('not told') }, now: () => clock });
    assert.deepEqual(failing.tick(), []);
});

test('the new session is told first what the last one left, word for word, and where to look; whole in one docket event', () => {
    const t = freshText({ note: 'card #12 half done; ask Ann about the invoice', handoff: '/work/handoff.md' });
    assert.match(t, /^Fresh session\./, 'the words the AI checks');
    assert.ok(t.includes('Your previous session left this: "card #12 half done; ask Ann about the invoice"'));
    assert.match(t, /Read \/work\/handoff\.md first, then your memory index, parley read --last 100, docket\./);
    const none = freshText();
    assert.match(none, /^Fresh session\. The last one was not taken up\. Read your memory index, parley read --last 100, docket\.$/);
    /* Docket bounds the note (200) and the file (160): together they fit its 500 characters. */
    assert.ok(freshText({ note: 'x'.repeat(200), handoff: `/${'y'.repeat(159)}` }).length <= 500);
});
