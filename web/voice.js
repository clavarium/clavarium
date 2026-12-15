/* DICTATION IN THE PAGE: the microphone stays open, each spoken phrase is
   transcribed and handed to whoever listens. The page types it into the
   terminal. See voice-core.js for how a phrase is found. */
import { RATE, BLOCK, hearing, levelOf, levelBars, toWav, inOrder } from './voice-core.js';
import { WakeListener, detector, endWordsOf, endPhrases, END_SILENCE_MS } from './wake-core.js';

/* The operator's pages ask /api; a paired device asks /c/api/<its pairing>,
   known once it has signed in (the page writes it on the document). */
const api = () => (document.documentElement.dataset.door === 'device' ? `/c/api/${document.documentElement.dataset.pairing ?? ''}` : '/api');

/* The language this device speaks, sent with each phrase: the server asks the
   engine for it unless another is chosen in Settings (server/voice.mjs). */
const withLanguage = (to) => {
    const lang = navigator.languages?.[0] || navigator.language || '';
    /* The conversation it is said in (#510): a member dictates into one it may write in, and the server checks it. */
    /* Or the room (#515): there, the room it is said in. */
    const d = document.documentElement.dataset; const device = d.door === 'device';
    const room = device ? '' : d.room ?? ''; const c = device || room ? '' : d.conversation ?? '';
    const add = (url, k, v) => (v ? `${url}${url.includes('?') ? '&' : '?'}${k}=${encodeURIComponent(v)}` : url);
    return add(add(add(to, 'room', room), 'c', c), 'lang', lang);
};

/* Dictations open now (the terminal's, a chat's, Settings' "Try it"): the wake word is not listened for meanwhile. */
let opened = 0;
const dictating = (n) => { opened = Math.max(0, opened + n); wake?.set({ dictating: opened > 0 }); };

/* Opens the microphone; resolves with a function that closes it.
   `on.phrase(text)`, `on.state(word)`: calibrating, listening, hearing,
   transcribing; `on.error(message)`; `on.level(n)`, if given: how loud the
   microphone is, 0 to 1, each block (about 30 times a second), measured on
   the same stream (no second microphone) for a few bars to follow. `to`: where phrases go, if not the
   usual engine (Settings' "Try it" sends them to the one in its form). */
async function listen(on, options = {}) {
    dictating(1);
    let close;
    try { close = await listenNow(on, options); } catch (error) { dictating(-1); throw error; }
    let closed = false;
    return () => { if (closed) return; closed = true; try { close(); } finally { dictating(-1); } };
}
async function listenNow(on, { to } = {}) {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false } });
    const context = new (window.AudioContext ?? window.webkitAudioContext)({ sampleRate: RATE });
    /* Opened after the tap's await, a phone may give it suspended: no block at all until resumed. */
    if (context.state === 'suspended') void context.resume().catch(() => {});
    const source = context.createMediaStreamSource(stream);
    const node = context.createScriptProcessor(BLOCK, 1, 1);
    let pending = 0;
    let closed = false;
    const order = inOrder();
    const tell = () => { if (!closed) on.state(pending > 0 ? 'transcribing' : segmenter.speaking ? 'hearing' : detector.ready() ? 'listening' : 'calibrating'); };
    const { detector, segmenter, feed } = hearing({
        onStart: () => { on.speech?.(); tell(); },
        onPhrase: async (blocks) => {
            pending++; tell();
            const place = order();
            try {
                const r = await fetch(withLanguage(to ?? `${api()}/voice`), { method: 'POST', headers: { 'content-type': 'audio/wav' }, body: toWav(blocks) });
                const j = await r.json().catch(() => ({}));
                if (!r.ok) throw new Error(j.error || 'The phrase could not be transcribed.');
                place(j.text ? () => { if (!closed) on.phrase(j.text); } : null);
            } catch (error) { place(null); if (!closed) on.error(error.message); }
            pending--; tell();
        },
    });
    node.onaudioprocess = (event) => {
        const samples = Float32Array.from(event.inputBuffer.getChannelData(0));
        const was = segmenter.speaking; const wasReady = detector.ready();
        const rms = feed(samples);
        if (!closed) { try { on.level?.(levelOf(rms)); } catch { /* a drawing never stops the dictation */ } }
        if (was !== segmenter.speaking || wasReady !== detector.ready()) tell();
    };
    source.connect(node); node.connect(context.destination);
    tell();
    return () => {
        closed = true;
        node.onaudioprocess = null; node.disconnect(); source.disconnect();
        for (const track of stream.getTracks()) track.stop();
        void context.close();
    };
}

/* THE WAKE WORD ("Mésange", Settings > This device): its own microphone, the box's detector in the page
   (wake-core.js), loaded the first time it is turned on -- never before. Paused while a dictation runs and while
   the page is out of sight (a phone's locked screen: it stops there). */
let wake = null;
async function loadWake() {
    const { default: createMww } = await import('./wake/mww.js');
    const [module, model] = await Promise.all([createMww(), fetch(new URL('./wake/wake.tflite', import.meta.url)).then((r) => {
        if (!r.ok) throw new Error('The wake word model could not be read.');
        return r.arrayBuffer();
    })]);
    return detector(module, new Uint8Array(model));
}
async function openWakeMic(onSamples) {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false } });
    let context;
    try { context = new (window.AudioContext ?? window.webkitAudioContext)({ sampleRate: RATE }); } catch (error) { for (const track of stream.getTracks()) track.stop(); throw error; }
    /* Opened without a tap (the page loading), it may wait for one before it hears anything. */
    const wakeUp = () => { if (context.state === 'suspended') void context.resume().catch(() => {}); };
    wakeUp();
    for (const e of ['pointerdown', 'keydown']) document.addEventListener(e, wakeUp, true);
    const source = context.createMediaStreamSource(stream);
    const node = context.createScriptProcessor(BLOCK, 1, 1);
    node.onaudioprocess = (event) => onSamples(event.inputBuffer.getChannelData(0));
    source.connect(node); node.connect(context.destination);
    return () => {
        for (const e of ['pointerdown', 'keydown']) document.removeEventListener(e, wakeUp, true);
        node.onaudioprocess = null; node.disconnect(); source.disconnect();
        for (const track of stream.getTracks()) track.stop();
        void context.close();
    };
}
/* `onWake()`: start a dictation as its button does (true when one started); `onFail(kind)`: 'mic' or 'load'. */
function wakeWord({ onWake, onFail }) {
    if (!wake) {
        wake = new WakeListener({ load: loadWake, open: openWakeMic, onWake: () => wake.onWakeNow?.(), onFail: (kind, error) => wake.onFailNow?.(kind, error) });
        const seen = () => wake.set({ visible: document.visibilityState === 'visible' });
        document.addEventListener('visibilitychange', seen);
        wake.set({ visible: document.visibilityState === 'visible', dictating: opened > 0 });
    }
    wake.onWakeNow = onWake; wake.onFailNow = onFail;
    return { set: (on) => wake.set({ on }), get listening() { return wake.listening; } };
}

window.clavariumVoice = {
    available: async () => { try { const r = await fetch(`${api()}/voice`); return r.ok && (await r.json()).available === true; } catch { return false; } },
    listen,
    /* The heights of the bars that show how loud it is (Settings' "Try it" draws them). */
    levelBars,
    wakeWord,
    /* What ends a dictation the wake word started (wake-core.js): the setting read, the phrases, the quiet. */
    wakeEnd: { endWordsOf, endPhrases, END_SILENCE_MS },
};
window.dispatchEvent(new Event('clavarium-voice-ready'));
