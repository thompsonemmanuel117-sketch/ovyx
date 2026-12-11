/* OVYX official payment-provider branding. Presentation only: no payment routing or checkout behavior changes. */
(function(){
  'use strict';
  const PAYSTACK_LOGO='https://upload.wikimedia.org/wikipedia/commons/f/f9/Paystack_Logo.svg';
  const STRIPE_BADGE='https://images.stripeassets.com/fzn2n1nzq965/4M6d6BSWzlgsrJx8rdZb0I/733f37ef69b5ca1d3d33e127184f4ce4/Powered_by_Stripe.svg?q=80&w=1082';
  const addLogo=(host,provider)=>{
    if(!host||host.querySelector('.ovyx-provider-brand-image'))return;
    const img=document.createElement('img');
    img.className='ovyx-provider-brand-image ovyx-provider-brand-image--'+provider;
    img.alt=provider==='paystack'?'Paystack':'Powered by Stripe';
    img.decoding='async';img.loading='eager';img.referrerPolicy='no-referrer';
    img.src=provider==='paystack'?PAYSTACK_LOGO:STRIPE_BADGE;
    if(host.classList.contains('ovyx-provider-logo'))host.textContent='';
    img.addEventListener('error',()=>{img.remove();host.classList.add('ovyx-provider-brand-fallback')},{once:true});
    host.prepend(img);
  };
  const enhance=()=>{
    const modal=document.getElementById('checkout-elements-modal');if(!modal)return;
    const payTab=modal.querySelector('#payment-method-opay');
    const stripeTab=modal.querySelector('#payment-method-international');
    if(payTab){addLogo(payTab,'paystack');}
    if(stripeTab){addLogo(stripeTab,'stripe');const label=stripeTab.querySelector('span:last-child');if(label&&label.textContent!=='Stripe · Card')label.textContent='Stripe · Card';}
    const payPanel=modal.querySelector('#payment-panel-opay .ovyx-provider-logo.paystack');
    const stripePanel=modal.querySelector('#payment-panel-international .ovyx-provider-logo.stripe');
    if(payPanel)addLogo(payPanel,'paystack');
    if(stripePanel)addLogo(stripePanel,'stripe');
  };
  const style=document.createElement('style');style.id='ovyx-official-payment-provider-branding';
  style.textContent=`
    #checkout-elements-modal .ovyx-provider-brand-image{display:block;object-fit:contain;max-width:100%;height:25px;width:auto;flex:0 0 auto}
    #checkout-elements-modal .ovyx-provider-brand-image--paystack{width:116px;height:26px;padding:4px 7px;border-radius:6px;background:#fff}
    #checkout-elements-modal .ovyx-provider-brand-image--stripe{width:104px;height:27px;object-fit:contain}
    #checkout-elements-modal #payment-method-opay,#checkout-elements-modal #payment-method-international{display:flex;flex-direction:column;align-items:flex-start;justify-content:center;gap:5px;min-height:76px}
    #checkout-elements-modal .ovyx-provider-logo{min-width:0;width:auto;height:auto;padding:0;border:0;background:transparent;box-shadow:none}
    #checkout-elements-modal .ovyx-provider-logo .ovyx-provider-brand-image--paystack{height:25px}
    #checkout-elements-modal .ovyx-provider-logo .ovyx-provider-brand-image--stripe{height:25px}
    #checkout-elements-modal .ovyx-provider-brand-fallback:after{content:'Paystack';font:800 12px Inter,system-ui,sans-serif;color:#00c3f7}
    #checkout-elements-modal .ovyx-provider-brand-fallback.ovyx-provider-logo.stripe:after{content:'Stripe';color:#fff}
    @media(max-width:420px){#checkout-elements-modal .ovyx-provider-brand-image--paystack{width:102px}#checkout-elements-modal .ovyx-provider-brand-image--stripe{width:94px}}
  `;
  (document.head||document.documentElement).appendChild(style);
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',enhance,{once:true});else enhance();
  const observer=new MutationObserver(enhance);observer.observe(document.documentElement,{childList:true,subtree:true});
  setTimeout(()=>observer.disconnect(),15000);
})();