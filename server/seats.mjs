/* THE SCREENS AT A CONVERSATION'S TERMINAL. Several at once (16-12): the same
   conversation on a tablet and a phone, no take-over, no button to switch.
 *
 * A terminal still has ONE size. Measured with two screens of different sizes
 * attached at once, the larger one shrank to a strip of the smaller one's
 * width. So the terminal takes the size of the screen where the person last
 * typed or resized (bridge.mjs); the other one may look cropped, or have
 * margins, until they type there. A screen that only watches never resizes it.
 *
 * (Until 16-12: one seat, the newest screen took it and the previous one was
 * told 'taken' and closed with CLOSE_TAKEN. Neither is sent any more.) */
export class Viewers {
    #by = new Map();      /* name -> Set of viewers, in the order they came */

    /* Adds `viewer` to `name`; true when it is the first one there. */
    join(name, viewer) {
        const set = this.#by.get(name) ?? new Set();
        const first = set.size === 0;
        set.add(viewer);
        this.#by.set(name, set);
        return first;
    }

    /* Removes `viewer` only; true when it was the last one there. */
    leave(name, viewer) {
        const set = this.#by.get(name);
        if (!set?.delete(viewer)) return false;
        if (set.size > 0) return false;
        this.#by.delete(name);
        return true;
    }

    of(name) { return [...(this.#by.get(name) ?? [])]; }
    count(name) { return this.#by.get(name)?.size ?? 0; }
}
