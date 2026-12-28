/* THE TRIAL BOX'S FAKE MODEL (#649): the AI tool in a conversation's machine is pointed at it, so a version is
   checked end to end (tool started, a chat message reaches it, it asks a model) with no real model, no key, no
   cost. It answers a fixed text, OpenAI-style and Anthropic-style, streamed or not, and writes each request it
   got to its log: that log is the proof the tool called it. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startFakeModel, ANSWER } from '../tools/trial-box/fake-model.mjs';

async function withModel(fn) {
    const dir = mkdtempSync(join(tmpdir(), 'fake-model-'));
    const log = join(dir, 'requests.jsonl');
    const model = await startFakeModel({ port: 0, log });
    try { await fn(`http://127.0.0.1:${model.port}`, log); } finally { await model.close(); rmSync(dir, { recursive: true, force: true }); }
}
const post = (url, body) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const events = (text) => text.split('\n').filter((l) => l.startsWith('data: ')).map((l) => l.slice(6));

test('OpenAI style, not streamed: the fixed answer, and the request in the log', async () => {
    await withModel(async (base, log) => {
        const r = await post(`${base}/v1/chat/completions`, { model: 'fake-1', messages: [{ role: 'user', content: 'hello' }] });
        assert.equal(r.status, 200);
        const j = await r.json();
        assert.equal(j.choices[0].message.content, ANSWER);
        assert.equal(j.choices[0].finish_reason, 'stop');
        const lines = readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
        assert.equal(lines.length, 1);
        assert.equal(lines[0].path, '/v1/chat/completions');
        assert.equal(lines[0].model, 'fake-1');
        assert.equal(lines[0].last, 'hello');
    });
});

test('OpenAI style, streamed: the chunks make the answer, and it ends with [DONE]', async () => {
    await withModel(async (base) => {
        const r = await post(`${base}/v1/chat/completions`, { model: 'fake-1', stream: true, messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }] });
        assert.match(r.headers.get('content-type'), /text\/event-stream/);
        const data = events(await r.text());
        assert.equal(data.at(-1), '[DONE]');
        const chunks = data.slice(0, -1).map((d) => JSON.parse(d));
        assert.equal(chunks.map((c) => c.choices[0]?.delta?.content ?? '').join(''), ANSWER);
        assert.ok(chunks.some((c) => c.choices[0]?.finish_reason === 'stop'));
    });
});

test('Anthropic style, not streamed and streamed: the same answer', async () => {
    await withModel(async (base, log) => {
        const plain = await (await post(`${base}/v1/messages`, { model: 'fake-1', max_tokens: 10, messages: [{ role: 'user', content: 'hey' }] })).json();
        assert.equal(plain.type, 'message');
        assert.equal(plain.content[0].text, ANSWER);
        assert.equal(plain.stop_reason, 'end_turn');
        const r = await post(`${base}/v1/messages`, { model: 'fake-1', max_tokens: 10, stream: true, messages: [{ role: 'user', content: 'hey' }] });
        const raw = await r.text();
        const kinds = [...raw.matchAll(/^event: (\S+)$/gm)].map((m) => m[1]);
        assert.deepEqual([kinds[0], kinds.at(-1)], ['message_start', 'message_stop']);
        const text = events(raw).map((d) => JSON.parse(d)).filter((e) => e.type === 'content_block_delta').map((e) => e.delta.text).join('');
        assert.equal(text, ANSWER);
        assert.equal(readFileSync(log, 'utf8').trim().split('\n').length, 2);
    });
});

test('its model is listed; any other path is a 404, never logged as a request', async () => {
    await withModel(async (base, log) => {
        const models = await (await fetch(`${base}/v1/models`)).json();
        assert.deepEqual(models.data.map((m) => m.id), ['fake-1']);
        assert.equal((await fetch(`${base}/nothing`)).status, 404);
        assert.throws(() => readFileSync(log, 'utf8'));
    });
});
