(function(){
  'use strict';
  if(window.__OVYX_WS_CHAT_PREVIEW_EXPERIENCE_V1__)return;
  window.__OVYX_WS_CHAT_PREVIEW_EXPERIENCE_V1__=true;
  var raf=window.requestAnimationFrame?window.requestAnimationFrame.bind(window):function(fn){return setTimeout(fn,16)};
  var pendingFrames=new WeakSet();
  var placeholders={
    build:'Describe what you want to build or change…',
    plan:'What would you like to plan or understand first?',
    ask:'Ask OVYX anything…',
    fix:'Describe the problem you want OVYX to investigate…'
  };
  function clock(value){
    var date=value instanceof Date?value:new Date(Number(value)||Date.now());
    if(!Number.isFinite(date.getTime()))return '';
    try{return new Intl.DateTimeFormat(undefined,{hour:'numeric',minute:'2-digit'}).format(date)}
    catch(_){return date.toLocaleTimeString()}
  }
  function enhanceThread(W){
    var root=document.getElementById('ws-agent-thread');
    if(!root)return;
    var messages=Array.isArray(W.thread)?W.thread.filter(function(m){return m&&m.kind!=='status'}):[];
    var ask=String(W.mode||'').toLowerCase()==='ask';
    var welcome=root.querySelector('.ovyx-ws-msg[data-ws-thread-index="-1"]');
    if(welcome)welcome.remove();
    root.querySelectorAll('.ovyx-ws-msg').forEach(function(node){
      var index=Number(node.dataset.wsThreadIndex);
      var message=messages[index];
      if(!message)return;
      var body=node.querySelector('.ovyx-ws-msg-body');
      var content=node.querySelector('.ovyx-ws-msg-content');
      if(!body||!content)return;
      if(ask)node.querySelectorAll('[data-ws-edit-msg]').forEach(function(control){control.remove()});
      var role=message.role==='user'?'user':'agent';
      node.classList.toggle('ovyx-ws-ask-message',ask);
      var time=content.querySelector('.ovyx-ws-message-time');
      if(ask){
        if(!time){time=document.createElement('time');time.className='ovyx-ws-message-time';content.appendChild(time)}
        time.dateTime=new Date(Number(message.at)||Date.now()).toISOString();
        time.textContent=clock(message.at);
        if(role==='user')time.classList.add('ovyx-ws-user-time');
        else time.classList.remove('ovyx-ws-user-time');
      }else if(time){time.remove()}
      if(role==='agent'&&ask){
        var actions=content.querySelector('.ovyx-ws-msg-actions');
        if(!actions){actions=document.createElement('div');actions.className='ovyx-ws-msg-actions';content.appendChild(actions)}
        actions.replaceChildren();
        if(message.streaming){
          var cursor=document.createElement('span');cursor.className='ovyx-ws-stream-cursor';cursor.setAttribute('aria-label','Response streaming');cursor.textContent='▍';body.appendChild(cursor);
        }else{
          [['copy','Copy response'],['like','Helpful'],['dislike','Not helpful'],['retry','Regenerate'],['share','Share']].forEach(function(item){
            var button=document.createElement('button');button.type='button';button.className='ovyx-ws-msg-action';button.dataset.ovyxMessageAction=item[0];button.dataset.messageIndex=String(index);button.setAttribute('aria-label',item[1]);button.title=item[1];
            var icons={copy:'copy',like:'thumbs-up',dislike:'thumbs-down',retry:'refresh-cw',share:'share-2'};
            button.innerHTML='<i class="fa-solid fa-'+icons[item[0]]+'" aria-hidden="true"></i>';
            actions.appendChild(button);
          });
          var suggestions=content.querySelector('.ovyx-ws-suggested-followups');
          if(!suggestions){
            suggestions=document.createElement('div');suggestions.className='ovyx-ws-suggested-followups';suggestions.setAttribute('aria-label','Suggested follow-up questions');
            ['Add food recommendations','Add a budget estimate','Make it shorter'].forEach(function(label){var b=document.createElement('button');b.type='button';b.className='ovyx-ws-followup';b.textContent=label;b.dataset.ovyxFollowup=label;suggestions.appendChild(b)});
            content.appendChild(suggestions);
          }
        }
      }
    });
    var live=root.querySelector('#ws-agent-live-spinner');
    if(live&&ask)live.remove();
    if(!root.dataset.ovyxConversationActions){
      root.dataset.ovyxConversationActions='1';
      root.addEventListener('click',function(event){
        var follow=event.target.closest('[data-ovyx-followup]');
        if(follow&&root.contains(follow)){var input=document.getElementById('ws-chat-input');if(input){input.value=follow.dataset.ovyxFollowup;input.dispatchEvent(new Event('input',{bubbles:true}));W.submitPrompt?.()}return}
        var action=event.target.closest('[data-ovyx-message-action]');
        if(!action||!root.contains(action))return;
        var currentMessages=Array.isArray(W.thread)?W.thread.filter(function(m){return m&&m.kind!=='status'}):[];var message=currentMessages[Number(action.dataset.messageIndex)];if(!message)return;
        if(action.dataset.ovyxMessageAction==='copy')W.copyMessageText?.(String(message.text||''));
        if(action.dataset.ovyxMessageAction==='like'||action.dataset.ovyxMessageAction==='dislike'){action.setAttribute('aria-pressed','true');action.closest('.ovyx-ws-msg-actions')?.querySelectorAll('[data-ovyx-message-action="like"],[data-ovyx-message-action="dislike"]').forEach(function(b){if(b!==action)b.setAttribute('aria-pressed','false')})}
        if(action.dataset.ovyxMessageAction==='retry'){var user=currentMessages.slice(0,Number(action.dataset.messageIndex)).reverse().find(function(m){return m.role==='user'});if(user){var input=document.getElementById('ws-chat-input');if(input){input.value=user.text;input.dispatchEvent(new Event('input',{bubbles:true}));W.submitPrompt?.()}}}
        if(action.dataset.ovyxMessageAction==='share'&&navigator.share){navigator.share({text:String(message.text||'')}).catch(function(){})}
      });
    }
  }
  function syncPlaceholder(W){
    var input=document.getElementById('ws-chat-input');
    if(!input)return;
    var mode=String(W&&W.mode||'build').toLowerCase();
    input.placeholder=placeholders[mode]||placeholders.build;
    input.setAttribute('aria-label',mode==='ask'?'Ask OVYX a question':'Web Studio prompt');
  }
  function bind(W){
    if(!W||typeof W.renderThread!=='function')return false;
    if(!W.__ovyxChatPreviewExperienceBound){
      var originalRender=W.renderThread;
      W.renderThread=function(){
        var result=originalRender.apply(this,arguments);
        try{enhanceThread(this)}catch(error){console.warn('[OVYX chat presentation]',error)}
        return result;
      };
      var originalUpdate=W.updateMessage;
      if(typeof originalUpdate==='function'){
        W.updateMessage=function(id,text,extra){
          if(extra&&extra.streaming===true){
            var message=(this.thread||[]).find(function(item){return item&&item.id===id});
            if(!message)return;
            message.text=String(text??'');
            Object.assign(message,extra);
            // Coalesce provider token callbacks into one DOM paint per frame.
            // The full answer and cancellation semantics remain owned by the
            // existing WebStudio request lifecycle.
            if(!pendingFrames.has(this)){
              pendingFrames.add(this);
              var workspace=this;
              raf(function(){pendingFrames.delete(workspace);if(typeof workspace.renderThread==='function')workspace.renderThread()});
            }
            return message;
          }
          return originalUpdate.apply(this,arguments);
        };
      }
      if(typeof W.setMode==='function'&&!W.setMode.__ovyxChatPlaceholderWrapped){
        var originalSetMode=W.setMode;
        var wrappedSetMode=function(){var result=originalSetMode.apply(this,arguments);syncPlaceholder(this);return result};
        wrappedSetMode.__ovyxChatPlaceholderWrapped=true;
        W.setMode=wrappedSetMode;
      }
      W.__ovyxChatPreviewExperienceBound=true;
    }
    syncPlaceholder(W);
    enhanceThread(W);
    return true;
  }
  function boot(){
    if(bind(window.WebStudio))return;
    var tries=0,timer=setInterval(function(){if(bind(window.WebStudio)||++tries>120)clearInterval(timer)},150);
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot,{once:true});else boot();
  window.addEventListener('ovyx:view-changed',function(){setTimeout(boot,80)});
  window.addEventListener('pageshow',function(){setTimeout(boot,100)});
  window.OVYXWebStudioChatExperience={clock:clock,placeholders:placeholders};
})();