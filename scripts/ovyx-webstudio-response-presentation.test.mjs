// Re-run note: validate ordinary Ask follow-up visibility on the current combined PR base.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const runtime=fs.readFileSync('assets/ovyx-webstudio-response-presentation.js','utf8');
const styles=fs.readFileSync('assets/ovyx-webstudio-response-presentation.css','utf8');
const chatStyles=fs.readFileSync('assets/ovyx-webstudio-chat-preview-experience.css','utf8');
const html=fs.readFileSync('index.html','utf8');
const packageJson=JSON.parse(fs.readFileSync('package.json','utf8'));

assert.doesNotThrow(()=>new vm.Script(runtime,{filename:'ovyx-webstudio-response-presentation.js'}),'The response presentation runtime must parse.');
const browser={window:{addEventListener(){},WebStudio:null},document:{readyState:'complete',getElementById(){return null},addEventListener(){}},URL,console,setInterval(){return 1},clearInterval(){}};
vm.runInNewContext(runtime,browser,{filename:'ovyx-webstudio-response-presentation.js'});
const markdown=browser.window.OVYXWebStudioResponsePresentation.renderMarkdown;
assert.equal(typeof markdown,'function','The safe Markdown renderer must be testable.');
const formatted=markdown('## Welcome\n\nA **bold** answer with `inline()`.\n\n- First\n- Second\n\n```js\nconst ready = true;\n```');
assert.match(formatted,/<h2>Welcome<\/h2>/);
assert.match(formatted,/<strong>bold<\/strong>/);
assert.match(formatted,/<ul>[\s\S]*<li>First<\/li>[\s\S]*<li>Second<\/li>[\s\S]*<\/ul>/);
assert.match(formatted,/data-ovyx-copy-code/);
assert.match(formatted,/const ready = true;/);
assert.match(markdown('<img src=x onerror=alert(1)>'),/&lt;img src=x onerror=alert\(1\)&gt;/,'Raw HTML must be escaped, not executed.');
assert.doesNotMatch(markdown('[unsafe](javascript:alert(1))'),/<a\s+href=/,'Non-HTTP links must not become clickable.');
assert.match(markdown('[safe](https://example.com)'),/href="https:\/\/example\.com\/?"/,'HTTPS links should remain available.');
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
assert.doesNotMatch(runtime,/\b\d+%/,'The activity UI must not invent percentage progress.');
assert.match(styles,/ovyx-ws-code-card/,'Code blocks must have dedicated presentation styles.');
assert.doesNotMatch(runtime,/className='ovyx-ws-error-card'/,'The retired error card must not be rendered.');
assert.doesNotMatch(runtime,/className='ovyx-ws-completion'/,'The retired completion card must not be rendered.');
assert.match(styles,/prefers-reduced-motion/,'Activity motion must respect reduced-motion preferences.');
assert.match(styles,/\.ovyx-ws-activity[\s\S]*display:none/,'Internal Web Studio build activity must not render inside the conversation.');
assert.match(chatStyles,/\.ovyx-ws-suggested-followups\{\s*display:flex(?:!important)?;/,'Ordinary Ask conversations must retain contextual follow-up pills.');

assert.ok(packageJson.scripts.test.includes('ovyx-webstudio-response-presentation.test.mjs'),'The new response presentation contract must run in the main test suite.');

console.log('OVYX Web Studio response presentation contract passed.');
