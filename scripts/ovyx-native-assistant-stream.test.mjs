import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const nativeAI = read('../functions/_lib/ovyx-native-ai.js');
const route = read('../functions/api/ai/ovyx.js');
const runtime = read('../assets/ovyx-assistant-workspace.js');
const middleware = read('../functions/_middleware.js');

assert.match(nativeAI, /stream\s*=\s*false/);
assert.match(nativeAI, /onToken\s*=\s*null/);
assert.match(nativeAI, /signal\s*=\s*null/);
assert.match(nativeAI, /stream:\s*stream\s*===\s*true/);
assert.match(nativeAI, /onToken:\s*typeof onToken === 'function' \? onToken : null/);
assert.match(nativeAI, /signal:\s*signal\s*\|\|\s*null/);

assert.match(route, /sseResponse/);
assert.match(route, /createJsonTextFieldDecoder\('text'\)/);
assert.match(route, /payload\.stream === true && !personalAIConnectionActive/,
  'Only the native Cloudflare AI path should use SSE; personal connections retain their existing response contract.');
assert.match(route, /stream:\s*true/);
assert.match(route, /signal,/);
assert.match(route, /onToken:\s*token =>/);
assert.match(route, /send\('token',\s*\{\s*text:\s*visibleText\s*\}\)/);
assert.match(route, /send\('complete'/);
assert.match(route, /finalizeAIQuota\(context\.env, reservation, streamedResult\.rawUsage/);
assert.match(route, /saveChatTurn\(/);

assert.match(runtime, /Accept:\s*streaming \? 'text\/event-stream, application\/json'/);
assert.match(runtime, /eventName === 'token'/);
assert.match(runtime, /eventName === 'complete'/);
assert.match(runtime, /eventName === 'error'/);
assert.match(runtime, /signal:\s*activeAssistantAbortController\?\.signal/);
const nativeGenerateStart = runtime.indexOf('async function nativeGenerate(');
const tokenRead = runtime.indexOf('const token = await withCallerAbort(readToken());', nativeGenerateStart);
const abortRace = runtime.indexOf('const callerAbortPromise = callerSignal ? new Promise', nativeGenerateStart);
assert.ok(abortRace >= 0 && tokenRead > abortRace,
  'Stop cancellation must be installed before asynchronous token refresh so auth cannot strand the composer busy.');
assert.match(runtime, /function createNativeWordStream/);
assert.match(runtime, /setTimeout\(flushOne, 25\)/);
assert.match(runtime, /const MAX_ASSISTANT_QUEUE = 8/);
assert.match(runtime, /function stopAssistant\(/);
assert.match(runtime, /setTimeout\(\(\) => \{[\s\S]*activeStream\?\.cancel\('Response stopped\.'\)[\s\S]*controller\.abort\('Stopped by user'\)[\s\S]*\}, 50\)/,
  'Stop must cancel the paced renderer and defer AbortController listeners until after the click event has returned.');
assert.match(runtime, /const callerAbortPromise = callerSignal \? new Promise/);
assert.match(runtime, /Promise\.race\(\[promise, callerAbortPromise\]\)/);
assert.match(runtime, /withCallerAbort\(reader\.read\(\)\)/);
assert.match(runtime, /cancel:\s*text\s*=>\s*writer\.cancel\(text\)/);
assert.match(runtime, /activeAssistantStream = stream/);
const stopHandler = runtime.match(/function stopAssistant\(\) \{[\s\S]*?\n  \}/)?.[0] || '';
assert.match(stopHandler, /stopButton\.hidden = true/);
assert.match(stopHandler, /stopRequested = true/);
assert.doesNotMatch(stopHandler, /activeAssistantRequestId = null|busy = false|stopRequested = false/,
  'Stop must retain request ownership and the busy lock until the owning send() finally block completes.');
assert.match(runtime, /sendButton\.disabled = stopRequested \|\|/,
  'The composer may accept a draft while stopping, but must not dispatch another request before cleanup completes.');
const sendStart = runtime.indexOf('async function send(queuedItem = null) {');
const sendEnd = runtime.indexOf('\n  function askAssistantTask', sendStart);
const sendHandler = sendStart >= 0 && sendEnd > sendStart ? runtime.slice(sendStart, sendEnd) : '';
assert.match(sendHandler, /finally/);
assert.match(sendHandler, /busy\s*=\s*false/);
assert.match(sendHandler, /syncNativeComposerState/,
  'The request finally block must release the busy lock and restore the live composer after Stop cleanup.');
assert.match(stopHandler, /setTimeout\(\(\) => \{[\s\S]*activeStream\?\.cancel\('Response stopped\.'\)[\s\S]*controller\.abort\('Stopped by user'\)[\s\S]*\}, 50\)/,
  'Stop must cancel any pending word-paced transcript render and abort the network request in a later task.');
assert.ok(runtime.includes("controller?.abort('Stopped by user')"));
assert.equal((runtime.match(/await streamView\.finish\(result\.text\);\s*assertAssistantNotStopped\(requestId\);/g) || []).length, 2,
  'A stopped response must not proceed into workspace actions after its visible stream is cancelled.');
assert.equal((runtime.match(/if \(stopRequested \|\| activeAssistantRequestId !== requestId\) streamView\.cancel\('Response stopped\.'\)/g) || []).length, 2,
  'Both native Assistant streaming loops must cancel the paced renderer when the user stops or their request loses ownership.');
assert.match(runtime, /function awaitAssistantRequest\(requestId, pending\)/,
  'Stop must be able to release send() while workspace context preflight is still pending.');
const nativeSendStart = runtime.indexOf('async function send(queuedItem = null) {');
const nativeSendEnd = runtime.indexOf('\n  function askAssistantTask', nativeSendStart);
const nativeSendHandler = nativeSendStart >= 0 && nativeSendEnd > nativeSendStart ? runtime.slice(nativeSendStart, nativeSendEnd) : '';
assert.match(nativeSendHandler, /awaitAssistantRequest\(requestId, resolveWorkspaceContext\(\)\)/,
  'Workspace context preflight must race the active Stop signal.');
assert.match(nativeSendHandler, /awaitAssistantRequest\(requestId, workspaceToolRequest\(/,
  'Workspace inspection calls must race the active Stop signal.');
assert.match(runtime, /function preserveCancelledAssistantQueueRows/,
  'Cancelled queued prompts must remain visible after stream cleanup.');
assert.match(runtime, /cancelledAssistantQueueRows = Array\.from\(new Set\(/,
  'Stop must retain references to queued transcript rows until the active request unwinds.');
assert.match(runtime, /if \(wasStopped\) \{[\s\S]{0,260}preserveCancelledAssistantQueueRows\(\)/,
  'The request finally block must restore cancelled queue rows after stream cleanup.');
assert.match(runtime, /function assertAssistantNotStopped/);
assert.match(runtime, /function createNativeAssistantStream/);
assert.match(runtime, /send\(nextQueued\)/);
assert.match(runtime, /data-ovyx-native-stop/);
assert.match(middleware, /ovyx-assistant-workspace\.js\?v=20261220-7/);

console.log('OVYX native Assistant streaming route, client, queue and cancellation contracts passed.');
