import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');
const browser = read('index.html');
const assistant = read('functions/api/ai/assistant.js');
const provider = read('functions/_lib/providers.js');
const inference = read('functions/_lib/cloudflare-free-ai.js');
const http = read('functions/_lib/http.js');

assert.match(browser, /activeView:'webstudio'/,
  'the server must receive an explicit Web Studio view marker so generic Ask prompts are correctly scoped.');
assert.match(browser, /stream:payload\.mode==='ask'/,
  'Web Studio must request streaming only for Ask mode.');
assert.match(browser, /window\.OVYXAIService\.generate\(full,\{signal:controller\.signal,onToken\}\)/,
  'Web Studio must pass its incremental token callback to the secure AI client.');
assert.match(browser, /Accept:payload\.stream===true\?'text\/event-stream':'application\/json'/,
  'the browser must explicitly negotiate SSE only for streaming requests.');
assert.match(browser, /name==='token'.*options\.onToken/,
  'the browser must forward token events to the active Ask response.');
assert.match(browser, /name==='complete'.*completed=eventData/,
  'the browser must wait for the complete structured result before resolving Ask.');

assert.match(assistant, /payload\.stream === true && isWebStudio && mode === 'ask'/,
  'the authenticated server must restrict SSE to explicit Web Studio Ask requests.');
assert.match(assistant, /createJsonTextFieldDecoder/);
assert.match(assistant, /visibleTextDecoder\.push\(token\)/,
  'the server must decode the structured text field before forwarding visible tokens.');
assert.match(assistant, /ASK STREAM OUTPUT CONTRACT/,
  'Ask streaming must request a single text-first JSON shape so raw JSON is never shown in the chat.');
assert.match(assistant, /send\('complete',\s*\{/,
  'the server must send the existing final response shape after accounting and history save.');
assert.match(assistant, /finalizeAIQuota\([\s\S]*?providerError\.partialUsage/,
  'partial streamed usage must be finalized instead of refunded after interruption.');

assert.match(provider, /stream: options\.stream === true/);
assert.match(provider, /onToken: typeof options\.onToken === 'function'/);
assert.match(provider, /signal: options\.signal \|\| null/);
assert.match(inference, /stream: stream === true/,
  'non-streaming inference must remain the default unless the caller explicitly opts in.');
assert.match(inference, /consumeCloudflareAIStream\(modelOutput, onToken, controller\.signal\)/);
assert.match(inference, /safe\.partialUsage = tokenCounts/);
assert.match(http, /await run\(send, abortController\.signal\)/);
assert.match(http, /abortController\.abort\(reason \|\| 'Client disconnected'\)/,
  'disconnecting the SSE response must abort its upstream inference request.');

console.log('OVYX Web Studio Ask token streaming contracts passed.');
