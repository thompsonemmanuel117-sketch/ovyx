import assert from 'node:assert/strict';
import { consumeCloudflareAIStream } from '../functions/_lib/cloudflare-free-ai.js';
import { sseResponse } from '../functions/_lib/http.js';

function streamFrom(chunks, onCancel = () => {}) {
  let index = 0;
  return new ReadableStream({
    pull(controller) {
      if (index >= chunks.length) {
        controller.close();
        return;
      }
      controller.enqueue(new TextEncoder().encode(chunks[index++]));
    },
    cancel(reason) {
      onCancel(reason);
    },
  });
}

const received = [];
const parsed = await consumeCloudflareAIStream(
  streamFrom([
    'data: {"response":"Hello "',
    '}\n\ndata: {"choices":[{"delta":{"content":"from "}}]}\n\n',
    'data: {"response":"OVYX","usage":{"prompt_tokens":4,"completion_tokens":3}}\n\n',
    'data: [DONE]\n\n',
  ]),
  token => received.push(token),
);
assert.equal(parsed.text, 'Hello from OVYX');
assert.deepEqual(received, ['Hello ', 'from ', 'OVYX']);
assert.deepEqual(parsed.usage, { prompt_tokens: 4, completion_tokens: 3 });

const crlfTokens = [];
const crlf = await consumeCloudflareAIStream(
  streamFrom([
    'data: {"response":"Line one"}\r\n\r\n',
    'data: {"response":" and line two"}\r\n\r\n',
  ]),
  token => crlfTokens.push(token),
);
assert.equal(crlf.text, 'Line one and line two');
assert.deepEqual(crlfTokens, ['Line one', ' and line two']);

await assert.rejects(
  consumeCloudflareAIStream(null),
  error => error?.code === 'OVYX_AI_CLOUDFLARE_STREAM_UNAVAILABLE',
);

let cancelled = false;
const controller = new AbortController();
controller.abort('user stopped');
const abortStream = streamFrom([], () => { cancelled = true; });
await assert.rejects(
  consumeCloudflareAIStream(abortStream, () => {}, controller.signal),
  error => error?.name === 'AbortError',
);
assert.equal(cancelled, true, 'an already-aborted consumer must cancel the upstream readable stream');

let serverAborted = false;
const response = sseResponse(async (_send, signal) => {
  await new Promise(resolve => signal.addEventListener('abort', () => {
    serverAborted = true;
    resolve();
  }, { once: true }));
});
assert.match(response.headers.get('content-type'), /text\/event-stream/);
const responseReader = response.body.getReader();
await responseReader.read();
await responseReader.cancel('browser stopped');
assert.equal(serverAborted, true, 'cancelling the browser response must abort the server-side SSE task');

console.log('OVYX Cloudflare AI token stream tests passed.');
