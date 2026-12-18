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
    // The dashboard already offers the four onboarding actions. Keep Web Studio
    // focused on the actual conversation instead of repeating that dashboard.
    var welcome=root.querySelector('.ovyx-ws-msg[data-ws-thread-index="-1"]');
    if(welcome)welcome.remove();
    (Array.isArray(W.thread)?W.thread:[]).forEach(function(message,index){
      var bubble=root.querySelector('.ovyx-ws-msg[data-ws-thread-index="'+index+'"]');
      if(!bubble)return;
      var content=bubble.querySelector('.ovyx-ws-msg-content');
      if(!content)return;
      var body=content.querySelector('.ovyx-ws-msg-body');
      if(!body)return;
      var stamp=content.querySelector('.ovyx-ws-message-time');
      if(!stamp){
        stamp=document.createElement('time');
        stamp.className='ovyx-ws-message-time';
        stamp.dateTime=new Date(Number(message.at)||Date.now()).toISOString();
        stamp.textContent=clock(message.at);
        content.appendChild(stamp);
      }
      if(message.role!=='user'&&!message.streaming){
        var actions=content.querySelector('.ovyx-ws-msg-actions');
        if(actions){
          actions.hidden=false;
          if(!actions.querySelector('[data-ovyx-chat-feedback]')){
            [['up','Like'],['down','Not helpful'],['share','Share']].forEach(function(item){
              var button=document.createElement('button');
              button.type='button';button.className='ovyx-ws-msg-action';
              button.dataset.ovyxChatFeedback=item[0];
              button.setAttribute('aria-label',item[1]);
              button.title=item[1];
              button.textContent=item[0]==='up'?'👍':item[0]==='down'?'👎':'↗';
              if(message.feedback===item[0])button.setAttribute('aria-pressed','true');
              actions.appendChild(button);
            });
          }
        }
      }
    });
    if(!root.dataset.ovyxChatFeedbackBound){
      root.dataset.ovyxChatFeedbackBound='1';
      root.addEventListener('click',function(event){
        var button=event.target&&event.target.closest?event.target.closest('[data-ovyx-chat-feedback]'):null;
        if(!button||!root.contains(button))return;
        var bubble=button.closest('.ovyx-ws-msg');
        var index=Number(bubble&&bubble.dataset.wsThreadIndex);
        var message=Number.isInteger(index)?W.thread&&W.thread[index]:null;
        if(!message)return;
        event.preventDefault();event.stopPropagation();
        var action=button.dataset.ovyxChatFeedback;
        if(action==='share'){
          var shareText=String(message.text||'');
          if(navigator.share){
            navigator.share({title:'OVYX AI response',text:shareText}).catch(function(){});
          }else if(navigator.clipboard&&navigator.clipboard.writeText){
            navigator.clipboard.writeText(shareText).then(function(){window.showToast&&window.showToast('Response copied to share.','success')}).catch(function(){});
          }else if(typeof W.copyMessageText==='function')W.copyMessageText(shareText);
          return;
        }
        message.feedback=message.feedback===action?'':action;
        var controls=bubble.querySelector('.ovyx-ws-msg-actions');
        controls&&controls.querySelectorAll('[data-ovyx-chat-feedback="up"],[data-ovyx-chat-feedback="down"]').forEach(function(control){
          var selected=control.dataset.ovyxChatFeedback===message.feedback;
          control.setAttribute('aria-pressed',String(selected));
        });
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