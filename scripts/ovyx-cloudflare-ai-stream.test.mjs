import assert from 'node:assert/strict';
import { consumeCloudflareAIStream } from '../functions/_lib/cloudflare-free-ai.js';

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
const abortStream = streamFrom(
  ['data: {"response":"partial"}\n\n'],
  () => { cancelled = true; },
);
const abortPromise = consumeCloudflareAIStream(abortStream, () => {}, controller.signal);
controller.abort('user stopped');
await assert.rejects(abortPromise, error => error?.name === 'AbortError');
assert.equal(cancelled, true, 'aborting the consumer must cancel the upstream readable stream');

console.log('OVYX Cloudflare AI token stream tests passed.');
