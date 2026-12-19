(function(){
'use strict';
if(window.__OVYX_ASK_WORD_STREAM_QUEUE_V1__)return;
window.__OVYX_ASK_WORD_STREAM_QUEUE_V1__=true;
function install(W){
 if(!W||!W.initialized||W.__ovyxAskWordQueueV1)return false;
 W.__ovyxAskWordQueueV1=true;W.askQueue=[];W.askQueueRunning=false;W.askWordQueue=[];W.askWordTimer=0;W.askWordWaiters=[];
 const storageKey=()=>{let uid='guest';try{uid=window.firebase?.auth?.().currentUser?.uid||uid}catch(_){}return 'ovyx.ws.ask.history.v1:'+uid+':'+String(window.KernelState?.activeProject?.id||'default')};
 const save=()=>{try{localStorage.setItem(storageKey(),JSON.stringify((W.thread||[]).filter(m=>m&&m.kind!=='status').map(m=>({id:m.id,role:m.role,text:String(m.text||''),at:Number(m.at)||Date.now(),streaming:false,interrupted:!!m.interrupted,attachments:Array.isArray(m.attachments)?m.attachments.map(a=>({name:String(a.name||''),size:Number(a.size)||0,type:String(a.type||'')})):[]}))))}catch(_){}};
 const baseRender=W.renderThread;W.renderThread=function(){const result=baseRender.apply(this,arguments);save();return result};
 try{const saved=JSON.parse(localStorage.getItem(storageKey())||'null');if(Array.isArray(saved)&&!W.thread.length&&saved.length){W.thread=saved.slice(-160);W.renderThread()}}catch(_){}
 const settle=()=>{if(!W.askWordQueue.length&&!W.askWordTimer)W.askWordWaiters.splice(0).forEach(fn=>fn())};
 const stopWords=()=>{if(W.askWordTimer)clearTimeout(W.askWordTimer);W.askWordTimer=0;W.askWordQueue.length=0;settle()};
 const baseAbort=W.abortActiveAi;W.abortActiveAi=function(){stopWords();return baseAbort.apply(this,arguments)};
 const baseCall=W.callAI;
 W.callAI=async function(payload,token,onToken){
  if(payload?.mode!=='ask'||typeof onToken!=='function')return baseCall.apply(this,arguments);
  let cancelled=false;
  const pump=()=>{if(cancelled||!W.askWordQueue.length){W.askWordTimer=0;settle();return}const part=W.askWordQueue.shift();try{onToken(part)}catch(_){cancelled=true;stopWords();return}W.askWordTimer=setTimeout(()=>{W.askWordTimer=0;pump()},/^\s+$/.test(part)?0:25)};
  const paced=delta=>{W.askWordQueue.push(...(String(delta||'').match(/\s+|[^\s]+/g)||[]));if(!W.askWordTimer)pump()};
  let result;try{result=await baseCall.call(this,payload,token,paced)}catch(error){cancelled=true;stopWords();throw error}
  if(W.askWordQueue.length||W.askWordTimer)await new Promise(resolve=>W.askWordWaiters.push(resolve));
  return result;
 };
 const baseSubmit=W.submitPrompt;
 W.submitPrompt=async function(){
  const input=document.getElementById('ws-chat-input'),text=String(input?.value||'').trim();
  if(this.mode==='ask'&&this.pendingBuild&&!Number.isInteger(this.editingMessageIndex)&&text){
   this.askQueue.push({text:text,attachments:[]});this.appendMessage('user',text,{queued:true});
   input.value='';input.style.height='82px';input.dispatchEvent(new Event('input',{bubbles:true}));
   const send=document.getElementById('ws-chat-send');if(send)send.disabled=true;save();return;
  }
  const result=await baseSubmit.apply(this,arguments);
  if(this.mode==='ask'&&!this.pendingBuild)this.drainAskQueue();
  return result;
 };
 const baseAsk=W.askAgent;
 W.drainAskQueue=async function(){
  if(this.askQueueRunning||this.pendingBuild||this.mode!=='ask')return;
  this.askQueueRunning=true;
  try{while(this.askQueue.length&&this.mode==='ask'&&!this.aiFrozen){const item=this.askQueue.shift();const token=++this.requestEpoch;this.aiFrozen=false;await this.askAgent(item.text,token,item.attachments);if(this.aiFrozen){this.askQueue.length=0;break}}}
  finally{this.askQueueRunning=false;save()}
 };
 W.askAgent=async function(text,token,attachments){
  if(this.mode==='ask'&&this.isRequestCurrent(token)){
   const thinking=this.appendMessage('agent','✦ Thinking...',{streaming:true,thinking:true});
   await new Promise(resolve=>setTimeout(resolve,800));
   const index=this.thread.indexOf(thinking);if(index>=0)this.thread.splice(index,1);
   this.renderThread();
   if(!this.isRequestCurrent(token))return;
  }
  const result=await baseAsk.call(this,text,token,attachments);
  if(this.mode==='ask'&&!this.aiFrozen)this.drainAskQueue();
  return result;
 };
 const root=document.getElementById('ws-agent-thread'),scroll=document.getElementById('ws-chat-scroll');
 if(root&&scroll&&!root.dataset.ovyxAskQueueScroll){
  root.dataset.ovyxAskQueueScroll='1';let userPaused=false;
  scroll.addEventListener('scroll',()=>{userPaused=scroll.scrollHeight-scroll.scrollTop-scroll.clientHeight>72},{passive:true});
  new MutationObserver(()=>{if(!userPaused)scroll.scrollTo({top:scroll.scrollHeight,behavior:'auto'})}).observe(root,{childList:true,subtree:true,characterData:true});
 }
 return true;
}
function boot(){let attempts=0;const tick=()=>{if(install(window.WebStudio))return;if(++attempts<120)setTimeout(tick,150)};tick()}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot,{once:true});else boot();
window.addEventListener('ovyx:view-changed',()=>setTimeout(boot,80));window.addEventListener('pageshow',()=>setTimeout(boot,100));
})();