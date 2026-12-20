#!/usr/bin/env node
/* THE TRIAL BOX'S FAKE MODEL (#649). An AI tool in a conversation's machine is pointed at it (OpenCode: an
   "openai-compatible" provider in its opencode.json; Claude Code: ANTHROPIC_BASE_URL), so each version is checked
   end to end -- the tool starts, a chat message reaches it, it asks its model -- with no real model, no key and
   no cost. It answers one fixed text, OpenAI-style (/v1/chat/completions) and Anthropic-style (/v1/messages),
   streamed or not, and appends each request it got to its log (one JSON line: path, model, the last words
   asked): that log is the proof the tool called it. Nothing else; it listens on 127.0.0.1 only.

     node fake-model.mjs [--port 4010] [--log FILE] */
import { createServer } from 'node:http';
import { appendFileSync } from 'node:fs';

export const ANSWER = 'Hello from the trial box fake model.';
const MODEL = 'fake-1';

function lastWords(messages) {
    const last = Array.isArray(messages) ? messages.at(-1) : undefined;
    const c = last?.content;
    const text = typeof c === 'string' ? c : Array.isArray(c) ? c.map((p) => p?.text ?? '').join(' ') : '';
    return text.slice(-200);
}
const pieces = (text) => text.match(/\S+\s*/g) ?? [text];

function openai(res, body) {
    const id = `chatcmpl-fake-${Date.now()}`; const created = Math.floor(Date.now() / 1000); const model = body.model ?? MODEL;
    const usage = { prompt_tokens: 1, completion_tokens: pieces(ANSWER).length, total_tokens: 1 + pieces(ANSWER).length };
    if (!body.stream) {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ id, object: 'chat.completion', created, model, choices: [{ index: 0, message: { role: 'assistant', content: ANSWER }, finish_reason: 'stop' }], usage }));
    }
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    const chunk = (delta, finish = null, extra = {}) => res.write(`data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model, choices: [{ index: 0, delta, finish_reason: finish }], ...extra })}\n\n`);
    chunk({ role: 'assistant', content: '' });
    for (const p of pieces(ANSWER)) chunk({ content: p });
    chunk({}, 'stop', { usage });
    res.end('data: [DONE]\n\n');
}

function anthropic(res, body) {
    const id = `msg_fake_${Date.now()}`; const model = body.model ?? MODEL; const usage = { input_tokens: 1, output_tokens: pieces(ANSWER).length };
    if (!body.stream) {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ id, type: 'message', role: 'assistant', model, content: [{ type: 'text', text: ANSWER }], stop_reason: 'end_turn', stop_sequence: null, usage }));
    }
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    const ev = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    ev('message_start', { message: { id, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 0 } } });
    ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
    for (const p of pieces(ANSWER)) ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: p } });
    ev('content_block_stop', { index: 0 });
    ev('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: usage.output_tokens } });
    ev('message_stop', {});
    res.end();
}

export function startFakeModel({ port = 4010, host = '127.0.0.1', log } = {}) {
    const server = createServer((req, res) => {
        const path = (req.url ?? '').split('?')[0];
        if (req.method === 'GET' && path === '/v1/models') {
            res.writeHead(200, { 'content-type': 'application/json' });
            return res.end(JSON.stringify({ object: 'list', data: [{ id: MODEL, object: 'model', owned_by: 'trial-box', type: 'model', display_name: 'Fake 1' }] }));
        }
        const handler = req.method === 'POST' && { '/v1/chat/completions': openai, '/chat/completions': openai, '/v1/messages': anthropic }[path];
        if (!handler) { res.writeHead(404, { 'content-type': 'application/json' }); return res.end('{"error":"not here"}'); }
        let raw = '';
        req.setEncoding('utf8');
        req.on('data', (d) => { raw += d; });
        req.on('end', () => {
            let body = {};
            try { body = JSON.parse(raw || '{}'); } catch { /* answered all the same */ }
            if (log) appendFileSync(log, `${JSON.stringify({ at: new Date().toISOString(), path, model: body.model ?? null, stream: body.stream === true, last: lastWords(body.messages) })}\n`);
            handler(res, body);
        });
    });
    return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => resolve({ port: server.address().port, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); }) }));
    });
}

if (import.meta.url === `file://${process.argv[1]}`) {
    const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback; };
    const model = await startFakeModel({ port: Number(arg('--port', 4010)), log: arg('--log') });
    console.log(`fake model on http://127.0.0.1:${model.port}/v1`);
}
