/* How a series of switches is judged (switch-speed.e2e.mjs), apart from the browser so its own test runs anywhere.
   A switch is quick when most are (median and 90th percentile under strict limits); one frame lost to a loaded machine
   is allowed up to PEAK_MS (3x the limit), no more. Blank and wrong chats are judged apart, never relaxed. */
export const MEDIAN_MS = 75;
export const P90_MS = 100;
export const PEAK_MS = 300;

const percentile = (sorted, p) => {
    const at = (sorted.length - 1) * p; const lo = Math.floor(at); const hi = Math.ceil(at);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (at - lo);
};

/* '' when the series is quick enough, else what is wrong. */
export function judgeSwitches(runs) {
    const ms = runs.map((r) => r.ms).sort((a, b) => a - b);
    if (!ms.length) return 'no switch measured';
    const median = percentile(ms, 0.5); const p90 = percentile(ms, 0.9); const peak = ms.at(-1);
    if (median >= MEDIAN_MS) return `median ${Math.round(median)} ms, not under ${MEDIAN_MS} ms`;
    if (p90 >= P90_MS) return `90th percentile ${Math.round(p90)} ms, not under ${P90_MS} ms`;
    if (peak >= PEAK_MS) return `peak ${peak} ms, not under ${PEAK_MS} ms`;
    return '';
}
