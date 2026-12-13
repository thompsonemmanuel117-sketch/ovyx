import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const runtime=fs.readFileSync('assets/ovyx-webstudio-response-presentation.js','utf8');
const styles=fs.readFileSync('assets/ovyx-webstudio-response-presentation.css','utf8');
const html=fs.readFileSync('index.html','utf8');
const packageJson=JSON.parse(fs.readFileSync('package.json','utf8'));

assert.doesNotThrow(()=>new vm.Script(runtime,{filename:'ovyx-webstudio-response-presentation.js'}),'The response presentation runtime must parse.');
assert.match(html,/assets\/ovyx-webstudio-response-presentation\.css/,'The response styles must be loaded.');
assert.match(html,/assets\/ovyx-webstudio-response-presentation\.js/,'The response runtime must be loaded after Web Studio.');
assert.match(runtime,/function renderMarkdown\(source\)/,'AI replies must use the safe Markdown renderer.');
assert.match(runtime,/function escapeHtml\(value\)/,'All generated message markup must escape source text.');
assert.ok(runtime.includes('return /^https?:$/.test'),'External links must be restricted to HTTP(S).');
assert.match(runtime,/data-ovyx-copy-code/,'Code blocks must expose a copy action.');
assert.match(runtime,/data-ovyx-activity/,'The real request lifecycle must be presented as activity.');
assert.match(runtime,/wrap\('callAI','generating'\)/,'Generation activity must begin at the AI request boundary.');
assert.match(runtime,/wrap\('applyAIResult','applying'\)/,'Applying activity must begin at the project-application boundary.');
assert.match(runtime,/wrap\('runTests','checking'\)/,'Verification activity must begin at the project-test boundary.');
assert.match(runtime,/this\.__ovyxLastVerification=\{ok:result\?\.ok===true/,'Completion status must be based on actual project test results.');
assert.match(runtime,/kind:'completion',verified:true/,'Only verified results may receive the verified completion treatment.');
assert.match(runtime,/kind:'error'/,'Failures must be presented distinctly from successful completion.');
assert.doesNotMatch(runtime,/\b\d+%/,'The activity UI must not invent percentage progress.');
assert.match(styles,/ovyx-ws-code-card/,'Code blocks must have dedicated presentation styles.');
assert.match(styles,/ovyx-ws-error-card/,'Errors must have a distinct actionable presentation.');
assert.match(styles,/prefers-reduced-motion/,'Activity motion must respect reduced-motion preferences.');
assert.ok(packageJson.scripts.test.includes('ovyx-webstudio-response-presentation.test.mjs'),'The new response presentation contract must run in the main test suite.');

console.log('OVYX Web Studio response presentation contract passed.');
