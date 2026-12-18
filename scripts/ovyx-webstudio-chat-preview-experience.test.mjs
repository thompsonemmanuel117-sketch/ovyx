import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const runtime=fs.readFileSync('assets/ovyx-webstudio-chat-preview-experience.js','utf8');
const styles=fs.readFileSync('assets/ovyx-webstudio-chat-preview-experience.css','utf8');
const html=fs.readFileSync('index.html','utf8');

assert.doesNotThrow(()=>new vm.Script(runtime,{filename:'ovyx-webstudio-chat-preview-experience.js'}));
const listeners={};
const browser={
  window:{WebStudio:null,addEventListener(name,fn){listeners[name]=fn},requestAnimationFrame(fn){fn();return 1}},
  document:{readyState:'complete',getElementById(){return null},addEventListener(){}},
  console,setInterval(){return 1},clearInterval(){},Intl,Date,WeakSet
};
vm.runInNewContext(runtime,browser);
assert.equal(typeof browser.window.OVYXWebStudioChatExperience.clock,'function');
assert.equal(browser.window.OVYXWebStudioChatExperience.placeholders.ask,'Ask OVYX anything…');
assert.equal(browser.window.OVYXWebStudioChatExperience.placeholders.build,'Describe what you want to build or change…');

assert.match(runtime,/data-ws-thread-index="-1"/,'The duplicate Web Studio onboarding bubble must be removed from the conversation.');
assert.match(runtime,/message\.text=String\(text\?\?''\)/,'Streaming updates must update the existing message, not create duplicate bubbles.');
assert.match(runtime,/Coalesce provider token callbacks into one DOM paint per frame/,'Token updates must be batched to avoid excessive full-thread redraws.');
assert.match(runtime,/originalUpdate\.apply\(this,arguments\)/,'Non-streaming message updates must retain the existing update lifecycle.');
assert.match(runtime,/originalSetMode\.apply\(this,arguments\)/,'Mode changes must preserve existing behavior.');
assert.match(runtime,/this\.thread\|\|\[\]/,'Message rendering must use the existing conversation state.');
assert.match(runtime,/data-ovyx-message-action/,'Ask replies must expose accessible message actions.');
assert.match(runtime,/data-ovyx-followup/,'Completed Ask replies must offer useful follow-up prompts.');
assert.match(runtime,/currentMessages=Array\.isArray\(W\.thread\)/,'Message actions must always use the latest conversation state.');
assert.match(styles,/ovyx-ws-stream-cursor/,'The streaming response cursor must be styled.');
assert.match(styles,/ovyx-ws-suggested-followups/,'Suggested follow-ups must be styled as compact pills.');
assert.match(styles,/\.ovyx-ws-msg\.ovyx-ws-ask-message\.user/,'Ask user messages must use a distinct right-aligned bubble.');
assert.match(styles,/\.ovyx-ws-msg\.ovyx-ws-ask-message\.agent/,'Ask assistant messages must use a clean unboxed reading layout.');


assert.match(html,/assets\/ovyx-webstudio-chat-preview-experience\.css/,'The experience stylesheet must load in the application shell.');
assert.match(html,/assets\/ovyx-webstudio-chat-preview-experience\.js/,'The experience runtime must load after the existing response presentation runtime.');
assert.ok(html.indexOf('ovyx-webstudio-response-presentation.js')<html.indexOf('ovyx-webstudio-chat-preview-experience.js'),'The new chat wrapper must load after the response presentation runtime.');

assert.match(styles,/\.ovyx-ws-agent-thread/,'Conversation width and spacing must be intentionally constrained.');
assert.match(styles,/\.ovyx-ws-composer/,'The composer must receive the refreshed design.');
assert.match(styles,/\.ovyx-ws-inline-preview/,'The live preview must receive the refreshed design.');
assert.match(styles,/body\.ovyx-webstudio-active \.ovyx-ws-mobile-preview/,'The full-screen mobile preview, which sits outside the Web Studio route node, must also be styled.');
assert.match(styles,/@media\(max-width:767px\)/,'The layout must have dedicated mobile behavior.');
assert.match(styles,/prefers-reduced-motion/,'Motion must respect reduced-motion preferences.');
assert.match(styles,/env\(safe-area-inset-bottom\)/,'The sticky composer must respect mobile safe-area insets.');
assert.match(styles,/\.ws-chat-welcome-message\{\s*display:none!important/,'The duplicate welcome cards must not appear in the chat area.');

console.log('OVYX Web Studio chat and preview experience contract passed.');
