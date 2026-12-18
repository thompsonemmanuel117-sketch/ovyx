import assert from 'node:assert/strict';
import fs from 'node:fs';
import { runWebsiteGeneration } from '../functions/_lib/website-engine.js';
import { createJsonTextFieldDecoder } from '../functions/_lib/ai-streaming.js';

const read = path => fs.readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const assistant = read('functions/api/ai/assistant.js');
const engine = read('functions/_lib/website-engine.js');
const multiPage = read('functions/_lib/studio-multipage.js');
const research = read('assets/ovyx-webstudio-research.js');
const runtime = read('assets/ovyx-webstudio-work-streaming.js');
const middleware = read('functions/_middleware.js');
const headers = read('_headers');
const cloudflareRouting = read('functions/_lib/cloudflare-routing.js');

assert.match(assistant, /\['build', 'fix', 'plan'\]\.includes\(mode\)/,
  'Build, Fix and Plan must use the streamed work response path.');
assert.match(assistant, /OVYX_PROGRESS:/,
  'Server progress must travel through the existing incremental token callback without exposing structured JSON.');
assert.match(assistant, /onProgress: sendProgress/);
assert.match(assistant, /signal,/,
  'The SSE disconnect signal must reach the website-generation pipeline.');
assert.match(assistant, /WEB STUDIO PLAN MODE CONTRACT/);
assert.match(assistant, /WEB STUDIO FIX STREAM CONTRACT/);
assert.match(assistant, /WEB STUDIO BUILD STREAM CONTRACT/);
assert.match(assistant, /createJsonTextFieldDecoder\(visibleField\)/);
assert.match(assistant, /stream: true,[\s\S]*?onToken: token/);
assert.match(assistant, /normalizeWebStudioPlan\(structured, promptText\)/,
  'Plan mode must validate and normalize the AI-generated plan before returning it.');
assert.match(assistant, /WEBSTUDIO_PLAN_INCOMPLETE/);
assert.match(assistant, /finalizeAIQuota\([\s\S]*?providerError\.partialUsage/,
  'Interrupted generation must account for partial model usage.');
assert.match(assistant, /saveChatTurn\([\s\S]*?historySaved = true/,
  'Streamed work must keep the existing authenticated conversation-history write path.');

assert.match(engine, /onProgress = null/);
assert.match(engine, /callModelWithSignal/);
assert.match(engine, /reportProgress\('backend'/);
assert.match(engine, /reportProgress\('verifying'/);
assert.match(multiPage, /reportGenerationProgress\(options, 'planning'/);
assert.match(multiPage, /'Generating page ' \+ \(batchIndex \+ 1\)/);
assert.match(multiPage, /reportGenerationProgress\(options, 'repairing'/);
assert.match(multiPage, /reportGenerationProgress\(options, 'polishing'/);

assert.match(research, /async function researchAwareCallAI\(payload, token, onToken\)/,
  'The existing research-aware call wrapper must preserve the token callback.');
assert.match(research, /originalCallAI\.call\(this, requestPayload, token, progressAwareToken\)/);
assert.match(research, /Plan ready for review/);
assert.match(research, /status === 'success' \? 'success'/);

assert.match(runtime, /request\.stream !== true/);
assert.match(runtime, /\['build', 'fix', 'plan'\]/);
assert.match(runtime, /mode: 'plan'/);
assert.match(runtime, /this\.openPlan\(/);
assert.match(runtime, /__ovyxPlanBuildProgress/);
assert.match(middleware, /assets\/ovyx-webstudio-work-streaming\.js/);
assert.match(headers, /assets\/ovyx-webstudio-work-streaming\.js/);
assert.match(cloudflareRouting, /provider: OVYX_CLOUDFLARE_ONLY_PROVIDER/);

const signal = new AbortController().signal;
const stages = [];
const ordinary = await runWebsiteGeneration({
  shouldBuild: false,
  callModel: async (_env, options) => {
    assert.equal(options.signal, signal, 'AbortSignal must reach the guarded model call.');
    return { text: 'complete response', rawUsage: { prompt_tokens: 3, completion_tokens: 2 } };
  },
  modelOptions: { user: 'Plan this change.' },
  signal,
  onProgress: event => stages.push(event.stage),
});
assert.equal(ordinary.result.text, 'complete response');
assert.ok(stages.includes('thinking'), 'Non-build work such as Plan and Fix must emit a live thinking stage.');

const planTextDecoder = createJsonTextFieldDecoder('summary');
assert.equal(['{"summary":"Your ', 'plan is ready","tasks":['].map(chunk => planTextDecoder.push(chunk)).join(''), 'Your plan is ready');
assert.equal(planTextDecoder.complete, true, 'Plan streams only its visible summary field.');

const fixTextDecoder = createJsonTextFieldDecoder('message');
assert.equal(['{"message":"Repair ', 'is ready","files":'].map(chunk => fixTextDecoder.push(chunk)).join(''), 'Repair is ready');
assert.equal(fixTextDecoder.complete, true, 'Fix streams only its visible message field.');

const buildStages = [];
await runWebsiteGeneration({
  shouldBuild: true,
  scopedEdit: true,
  callModel: async (_env, options) => {
    assert.equal(options.signal, signal, 'The streamed single-page generation must receive the cancellation signal.');
    return { text: 'complete structured build' };
  },
  modelOptions: { user: 'Build a new website.' },
  signal,
  onProgress: event => buildStages.push(event.stage),
});
assert.ok(buildStages.includes('generating'), 'Build mode must emit a live generation stage even for a focused edit.');

console.log('OVYX Web Studio Build, Plan and Fix streaming contracts passed.');
