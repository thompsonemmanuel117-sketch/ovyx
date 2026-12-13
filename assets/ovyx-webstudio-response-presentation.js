(function(){
  'use strict';
  if(window.__OVYX_WS_RESPONSE_PRESENTATION_V1__)return;
  window.__OVYX_WS_RESPONSE_PRESENTATION_V1__=true;
  var STAGES={planning:'Preparing a plan',generating:'Generating changes',applying:'Applying project changes',checking:'Checking the project'};
  function escapeHtml(value){return String(value??'').replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
  function safeUrl(value){try{var u=new URL(value);return /^https?:$/.test(u.protocol)?u.href:''}catch(_){return ''}}
  function inline(value){
    var s=escapeHtml(value);
    s=s.replace(/`([^`\n]+)`/g,'<code class="ovyx-ws-inline-code">$1</code>');
    s=s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g,function(_,label,url){var safe=safeUrl(url);return safe?'<a href="'+escapeHtml(safe)+'" target="_blank" rel="noopener noreferrer">'+label+'</a>':label});
    s=s.replace(/\*\*([^*\n]+)\*\*/g,'<strong>$1</strong>');
    s=s.replace(/(^|[^*])\*([^*\n]+)\*/g,'$1<em>$2</em>');
    return s;
  }
  function isTableRow(line){return /^\s*\|.*\|\s*$/.test(line)}
  function renderMarkdown(source){
    var lines=String(source??'').replace(/\r\n?/g,'\n').split('\n'),out=[],i=0;
    while(i<lines.length){
      var line=lines[i],trim=line.trim();
      if(!trim){i++;continue}
      var fence=trim.match(/^```\s*([\w.+-]*)/);
      if(fence){
        var lang=fence[1]||'code',code=[];i++;
        while(i<lines.length&&!/^\s*```\s*$/.test(lines[i]))code.push(lines[i++]);
        if(i<lines.length)i++;
        out.push('<div class="ovyx-ws-code-card"><div class="ovyx-ws-code-head"><span>'+escapeHtml(lang)+'</span><button type="button" data-ovyx-copy-code>Copy code</button></div><pre><code>'+escapeHtml(code.join('\n'))+'</code></pre></div>');continue;
      }
      if(/^#{1,4}\s/.test(trim)){
        var h=trim.match(/^(#{1,4})\s+(.*)$/);out.push('<h'+h[1].length+'>'+inline(h[2])+'</h'+h[1].length+'>');i++;continue;
      }
      if(i+1<lines.length&&isTableRow(line)&&/^\s*\|?\s*:?-{3,}/.test(lines[i+1])){
        var rows=[line];i+=2;while(i<lines.length&&isTableRow(lines[i]))rows.push(lines[i++]);
        var cells=rows.map(function(r){return r.trim().replace(/^\||\|$/g,'').split('|').map(function(c){return c.trim()})});
        out.push('<div class="ovyx-ws-table-wrap"><table><thead><tr>'+cells[0].map(function(c){return '<th>'+inline(c)+'</th>'}).join('')+'</tr></thead><tbody>'+cells.slice(1).map(function(r){return '<tr>'+r.map(function(c){return '<td>'+inline(c)+'</td>'}).join('')+'</tr>'}).join('')+'</tbody></table></div>');continue;
      }
      if(/^\s*[-*+]\s+/.test(line)){
        var items=[];while(i<lines.length&&/^\s*[-*+]\s+/.test(lines[i]))items.push('<li>'+inline(lines[i++].replace(/^\s*[-*+]\s+/,''))+'</li>');
        out.push('<ul>'+items.join('')+'</ul>');continue;
      }
      if(/^\s*\d+[.)]\s+/.test(line)){
        var items=[];while(i<lines.length&&/^\s*\d+[.)]\s+/.test(lines[i]))items.push('<li>'+inline(lines[i++].replace(/^\s*\d+[.)]\s+/,''))+'</li>');
        out.push('<ol>'+items.join('')+'</ol>');continue;
      }
      if(/^>\s?/.test(line)){
        var quote=[];while(i<lines.length&&/^>\s?/.test(lines[i]))quote.push(inline(lines[i++].replace(/^>\s?/,'')));
        out.push('<blockquote>'+quote.join('<br>')+'</blockquote>');continue;
      }
      var para=[line];i++;while(i<lines.length&&lines[i].trim()&&!/^\s*(?:#{1,4}\s|[-*+]\s|\d+[.)]\s|>|\`\`\`)/.test(lines[i])&&!isTableRow(lines[i]))para.push(lines[i++]);
      out.push('<p>'+para.map(inline).join('<br>')+'</p>');
    }
    return out.join('');
  }
  function renderPresentation(W){
    var root=document.getElementById('ws-agent-thread');if(!root)return;root.querySelector('#ws-agent-live-spinner')?.remove();
    root.querySelectorAll('[data-ws-message-body]').forEach(function(node){
      var index=Number(node.getAttribute('data-ws-message-body')),m=W.thread&&W.thread[index];if(!m||m.role==='user'||node.dataset.ovyxRenderedText===String(m.text||''))return;
      node.innerHTML=renderMarkdown(m.text);node.dataset.ovyxRenderedText=String(m.text||'');
    });
    root.querySelectorAll('[data-ovyx-result-card]').forEach(function(n){n.remove()});
    (W.thread||[]).forEach(function(m,index){
      var meta=m&&m.presentation;if(!meta)return;
      var bubble=root.querySelector('[data-ws-thread-index="'+index+'"]');if(!bubble||bubble.querySelector('[data-ovyx-result-card]'))return;
      if(meta.kind==='error'){
        var errorCard=document.createElement('section');errorCard.className='ovyx-ws-error-card';errorCard.dataset.ovyxResultCard='1';
        var errorTitle=document.createElement('strong');errorTitle.textContent='This request needs attention';
        var errorText=document.createElement('p');errorText.textContent=String(meta.message||'OVYX could not complete this request. Your existing project remains available.');
        errorCard.append(errorTitle,errorText);bubble.querySelector('.ovyx-ws-msg-content')?.append(errorCard);return;
      }
      if(meta.kind!=='completion')return;
      var bubble=root.querySelector('[data-ws-thread-index="'+index+'"]');if(!bubble||bubble.querySelector('[data-ovyx-completion]'))return;
      var card=document.createElement('section');card.className='ovyx-ws-completion';card.dataset.ovyxResultCard='1';
      var title=document.createElement('strong');title.textContent=meta.verified?'Changes applied and checks passed':'Changes applied';
      var note=document.createElement('p');note.textContent=meta.verified?'OVYX updated the project and completed its available project checks.':'OVYX applied the reported project changes.';
      card.append(title,note);
      var files=Array.isArray(meta.files)?meta.files.filter(function(x){return typeof x==='string'&&x.trim()}).slice(0,12):[];
      if(files.length){var label=document.createElement('span');label.className='ovyx-ws-completion-label';label.textContent='FILES UPDATED';card.append(label);var list=document.createElement('ul');files.forEach(function(path){var li=document.createElement('li');li.textContent=path;list.append(li)});card.append(list)}
      bubble.querySelector('.ovyx-ws-msg-content')?.append(card);
    });
    var activity=root.querySelector('[data-ovyx-activity]');
    if(W.liveAiActive){
      if(!activity){activity=document.createElement('div');activity.className='ovyx-ws-live-agent ovyx-ws-activity';activity.dataset.ovyxActivity='1';activity.setAttribute('role','status');activity.setAttribute('aria-live','polite');root.append(activity)}
      activity.textContent=STAGES[W.__ovyxActivityStage]||'OVYX is working';
    }else if(activity)activity.remove();
  }
  function bind(W){
    if(!W||typeof W.renderThread!=='function')return false;
    if(!W.__ovyxResponsePresentationBound){
      var original=W.renderThread;
      W.renderThread=function(){var r=original.apply(this,arguments);try{renderPresentation(this)}catch(e){console.warn('[OVYX response presentation]',e)}return r};
      W.__ovyxResponsePresentationBound=true;
      var statusFn=W.status;
      if(typeof statusFn==='function'&&!statusFn.__ovyxStatusWrapped){
        var statusWrapped=function(text,state){if(state==='error'&&String(text||'')!=='live')this.__ovyxLastError=String(text||'The request could not be completed.');return statusFn.apply(this,arguments)};
        statusWrapped.__ovyxStatusWrapped=true;W.status=statusWrapped;
      }
      ['runBuildAgent','runFixAgent','askAgent','createPlan'].forEach(function(name){
        var fn=W[name];if(typeof fn!=='function'||fn.__ovyxLifecycleWrapped)return;
        var wrapped=function(){this.__ovyxLastError='';this.__ovyxLastVerification=null;this.__ovyxLastChangedFiles=[];return fn.apply(this,arguments)};
        wrapped.__ovyxLifecycleWrapped=true;W[name]=wrapped;
      });
      var testsFn=W.runTests;
      if(typeof testsFn==='function'&&!testsFn.__ovyxVerificationWrapped){
        var testsWrapped=function(){var result=testsFn.apply(this,arguments);if(this.pendingBuild)this.__ovyxLastVerification={ok:result?.ok===true,summary:String(result?.summary||'')};return result};
        testsWrapped.__ovyxVerificationWrapped=true;W.runTests=testsWrapped;
      }
      var diffFn=W.diffFiles;
      if(typeof diffFn==='function'&&!diffFn.__ovyxDiffWrapped){
        var diffWrapped=function(){var result=diffFn.apply(this,arguments);if(this.pendingBuild&&Array.isArray(result))this.__ovyxLastChangedFiles=result.slice(0,20);return result};
        diffWrapped.__ovyxDiffWrapped=true;W.diffFiles=diffWrapped;
      }
      function wrap(name,stage){
        var fn=W[name];if(typeof fn!=='function'||fn.__ovyxStageWrapped)return;
        var wrapped=function(){if(this.pendingBuild){this.__ovyxActivityStage=stage;this.liveAiActive=true;this.renderThread?.()}return fn.apply(this,arguments)};
        wrapped.__ovyxStageWrapped=true;W[name]=wrapped;
      }
      wrap('createPlan','planning');wrap('callAI','generating');wrap('applyAIResult','applying');wrap('runTests','checking');
      var append=W.appendMessage;
      if(typeof append==='function'&&!append.__ovyxPresentationWrapped){
        var wrappedAppend=function(role,text,extra){extra=Object.assign({},extra||{});if(role!=='user'&&this.__ovyxLastError){extra.presentation=Object.assign({},extra.presentation||{},{kind:'error',message:this.__ovyxLastError});this.__ovyxLastError=''}else if(role!=='user'&&this.__ovyxLastVerification?.ok&&this.pendingBuild){extra.presentation=Object.assign({},extra.presentation||{},{kind:'completion',verified:true,files:Array.isArray(this.__ovyxLastChangedFiles)?this.__ovyxLastChangedFiles.slice(0,12):[]});this.__ovyxLastVerification=null}return append.call(this,role,text,extra)};
        wrappedAppend.__ovyxPresentationWrapped=true;W.appendMessage=wrappedAppend;
      }
      rootBindActions();
    }
    renderPresentation(W);return true;
  }
  function rootBindActions(){
    var root=document.getElementById('ws-agent-thread');if(!root||root.dataset.ovyxCodeCopyBound)return;
    root.dataset.ovyxCodeCopyBound='1';
    root.addEventListener('click',function(event){
      var button=event.target.closest('[data-ovyx-copy-code]');if(!button||!root.contains(button))return;
      var code=button.closest('.ovyx-ws-code-card')?.querySelector('pre code')?.textContent||'';
      if(!code)return;
      var done=function(){button.textContent='Copied';setTimeout(function(){button.textContent='Copy code'},1400)};
      if(navigator.clipboard?.writeText){navigator.clipboard.writeText(code).then(done).catch(function(){button.textContent='Copy unavailable'})}
      else{var ta=document.createElement('textarea');ta.value=code;ta.style.position='fixed';ta.style.opacity='0';document.body.append(ta);ta.select();try{document.execCommand('copy');done()}catch(_){button.textContent='Copy unavailable'}ta.remove()}
      event.preventDefault();event.stopPropagation();
    });
  }
  window.OVYXWebStudioResponsePresentation={renderMarkdown:renderMarkdown,safeUrl:safeUrl};
  function boot(){if(bind(window.WebStudio))return;var n=0,t=setInterval(function(){if(bind(window.WebStudio)||++n>120)clearInterval(t)},150)}
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot,{once:true});else boot();
  window.addEventListener('ovyx:view-changed',function(){setTimeout(boot,80)});
  window.addEventListener('pageshow',function(){setTimeout(boot,100)});
})();