import { Refusal, DISK_GB, WORK_MB } from './conversations.mjs';
import { identifierFrom } from './names.mjs';
import { growOver, roomRefusal } from './people.mjs';

/* A MEMBER MAKES A CONVERSATION OF ITS OWN (29-11), from the application's route (#431, api.mjs): a
   name and a tool, under the memory, disk and cores an administrator gave it for all of them together. It signs
   in to its own AI account there; nothing else is set here (no folder, no key, no shared machine). */
export async function memberCreate({ conversations, talk, person, body, kept = () => false }) {
    if (!person.still()) throw new Refusal(403, 'This account may not use this page now.');
    /* Checked here: while the file of who owns what cannot be
       read its room could not be counted, nor the new one made its own (ownership.mjs). */
    if (person.registryDamaged?.()) throw new Refusal(503, 'Conversations cannot be made just now: the file of who owns what must be repaired first.');
    /* A name still holding what an archived conversation was given (accesses, lists, rights): never taken. */
    const held = (id) => Boolean(kept(id) || person.kept?.(id) || conversations.leaving?.has(id));
    const quota = person.quota();
    if (!(quota.mb > 0)) throw new Refusal(403, 'An administrator has not let you make conversations.');
    const tool = conversations.tools().find((t) => t.id === body.tool);
    if (!tool) throw new Refusal(400, 'Choose an AI.');
    const want = { mb: body.memoryMb === undefined ? tool.memoryMb : Number(body.memoryMb), diskGb: body.diskGb === undefined ? DISK_GB : Number(body.diskGb), cpus: body.cpus === undefined ? 1 : Number(body.cpus) };
    /* Its disk in its room: its machine's and its kept work folder's whole size (#509). */
    const work = (conversations.workDefaultMb ?? WORK_MB) / 1024;
    /* Its own room said first (the server's memory after): what the member can act on. Counted again after
       the wait, just before it is made: two at once never go past it together. */
    const room = () => {
        const over = growOver(quota, person.used(), { mb: 0, diskGb: 0, cpus: 0 }, { ...want, diskGb: want.diskGb + work });
        if (over?.none) throw new Refusal(403, 'An administrator has not let you make conversations.');
        if (over?.past) throw new Refusal(409, roomRefusal(over));
        if (over) { const u = over.unit ? ` ${over.unit}` : ''; throw new Refusal(409, `Not enough ${over.what} left: ${over.left}${u} of your ${over.of}${u}, this one needs ${over.want}${u}.`); }
    };
    room();
    await conversations.admit?.({ title: body.title, tool: tool.id, memoryMb: want.mb });
    room();
    /* Its name: never one that an archived conversation's accesses, lists or shares are still kept under -- it would
       inherit them (audit 29-11): the next free one instead ("homework-2"). */
    const title = String(body.title ?? '').trim() || undefined;
    const name = identifierFrom(title ?? tool.label, (id) => conversations.list().some((c) => c.name === id) || held(id) || Boolean(conversations.machineNames?.().includes(id)));
    const made = conversations.create({ name, title, tool: tool.id, memoryMb: want.mb, diskGb: want.diskGb, cpus: want.cpus, owner: person.email });
    person.own(made.name);
    /* Its chat on once it is built, as for one an administrator makes. */
    if (talk) {
        const until = Date.now() + 30 * 60_000;
        const on = async () => {
            const c = conversations.list().find((x) => x.name === made.name);
            if (!c || Date.now() > until) return;
            if (c.phase === 'ready') { try { await talk.set(made.name, true); } catch { /* turned on from its settings */ } return; }
            setTimeout(() => { void on(); }, 2000).unref?.();
        };
        void on();
    }
    return { name: made.name, title: made.title, tool: made.tool, memoryMb: made.memoryMb };
}
