'use strict';

const BASE_URL='https://api.stripe.com/v1';

function text(value,max=1000){return String(value??'').trim().slice(0,max);}
function required(value,name){
  const result=text(value);
  if(!result||/^(?:pending|todo|tbd|fake|dummy|placeholder|changeme|change_me|replace_me|your[_ -].*|<.*>)$/i.test(result)){
    throw Object.assign(new Error(`Missing or placeholder Stripe configuration: ${name}`),{status:503,code:'STRIPE_NOT_CONFIGURED'});
  }
  return result;
}
function config(env){
  return {
    secretKey:required(env?.STRIPE_SECRET_KEY,'STRIPE_SECRET_KEY'),
    webhookSecret:required(env?.STRIPE_WEBHOOK_SECRET,'STRIPE_WEBHOOK_SECRET'),
    baseUrl:text(env?.STRIPE_API_BASE_URL||BASE_URL).replace(/\/$/,'')
  };
}
async function stripeRequest(env,path,{method='POST',params,idempotencyKey}={}){
  const c=config(env);
  const headers={Authorization:`Bearer ${c.secretKey}`,Accept:'application/json'};
  let body;
  if(params){headers['Content-Type']='application/x-www-form-urlencoded';body=new URLSearchParams(params).toString();}
  if(idempotencyKey)headers['Idempotency-Key']=text(idempotencyKey,255);
  const response=await fetch(c.baseUrl+path,{method,headers,body});
  const data=await response.json().catch(()=>({}));
  if(!response.ok||data?.error){
    throw Object.assign(new Error(data?.error?.message||`Stripe returned HTTP ${response.status}.`),{
      status:response.status>=400&&response.status<500?502:503,
      code:'STRIPE_PROVIDER_ERROR',
      providerCode:text(data?.error?.code,100)
    });
  }
  return data;
}
async function createCheckoutSession(env,{
  reference,amount,currency='USD',email,uid,productName,description,productType,productId,tokens,
  successUrl,cancelUrl,idempotencyKey
}){
  const normalizedCurrency=text(currency).toLowerCase();
  if(normalizedCurrency!=='usd')throw Object.assign(new Error('Stripe checkout is configured for USD international payments.'),{status:400,code:'STRIPE_CURRENCY_REQUIRED'});
  const minorUnitAmount=Math.round(Number(amount)*100);
  if(!Number.isSafeInteger(minorUnitAmount)||minorUnitAmount<=0)throw Object.assign(new Error('Invalid Stripe checkout amount.'),{status:400,code:'INVALID_AMOUNT'});
  const ref=text(reference,160),userId=text(uid,160);
  if(!ref||!userId)throw Object.assign(new Error('A payment reference and authenticated user are required.'),{status:400,code:'STRIPE_METADATA_REQUIRED'});
  const metadata={
    ovyx_reference:ref,
    ovyx_uid:userId,
    ovyx_email:text(email).toLowerCase(),
    ovyx_product_type:text(productType,40),
    ovyx_product_id:text(productId,80),
    ovyx_tokens:String(Math.max(0,Number(tokens)||0))
  };
  const params={
    mode:text(productType,40)==='subscription'?'subscription':'payment',
    success_url:text(successUrl),
    cancel_url:text(cancelUrl),
    client_reference_id:ref,
    customer_email:text(email).toLowerCase(),
    'line_items[0][quantity]':'1',
    'line_items[0][price_data][currency]':'usd',
    'line_items[0][price_data][unit_amount]':String(minorUnitAmount),
    'line_items[0][price_data][product_data][name]':text(productName||'OVYX purchase',120),
    'line_items[0][price_data][product_data][description]':text(description||'OVYX digital service',500),
    ...(text(productType,40)==='subscription'?{'line_items[0][price_data][recurring][interval]':'month'}:{}),
    ...Object.fromEntries(Object.entries(metadata).map(([key,value])=>[`metadata[${key}]`,value])),
    ...(text(productType,40)==='subscription'
      ? Object.fromEntries(Object.entries(metadata).map(([key,value])=>[`subscription_data[metadata][${key}]`,value]))
      : Object.fromEntries(Object.entries(metadata).map(([key,value])=>[`payment_intent_data[metadata][${key}]`,value])))
  };
  const session=await stripeRequest(env,'/checkout/sessions',{params,idempotencyKey:idempotencyKey||`ovyx-${ref}`});
  if(!session?.id||!session?.url)throw Object.assign(new Error('Stripe did not return a hosted Checkout URL.'),{status:502,code:'STRIPE_MISSING_CHECKOUT_URL'});
  return {id:String(session.id),url:String(session.url),amount:Number(amount),minorUnitAmount,currency:'USD',status:String(session.payment_status||'unpaid')};
}
async function retrieveCheckoutSession(env,sessionId){
  const id=encodeURIComponent(text(sessionId,255));
  if(!id)throw Object.assign(new Error('A Stripe Checkout Session ID is required.'),{status:400,code:'STRIPE_SESSION_REQUIRED'});
  return stripeRequest(env,`/checkout/sessions/${id}`,{method:'GET'});
}
async function retrieveSubscription(env,subscriptionId){
  const id=encodeURIComponent(text(subscriptionId,255));
  if(!id)throw Object.assign(new Error('A Stripe subscription ID is required.'),{status:400,code:'STRIPE_SUBSCRIPTION_REQUIRED'});
  return stripeRequest(env,`/subscriptions/${id}`,{method:'GET'});
}
function hexBytes(value){
  const input=text(value).toLowerCase();
  if(!/^[a-f0-9]{64}$/.test(input))return null;
  const bytes=new Uint8Array(32);
  for(let i=0;i<32;i++)bytes[i]=parseInt(input.slice(i*2,i*2+2),16);
  return bytes;
}
function constantTimeEqual(a,b){
  if(!a||!b||a.length!==b.length)return false;
  let diff=0;for(let i=0;i<a.length;i++)diff|=a[i]^b[i];
  return diff===0;
}
async function verifyWebhookSignature(rawBody,signatureHeader,secret,nowSeconds=Math.floor(Date.now()/1000),toleranceSeconds=300){
  const signingSecret=required(secret,'STRIPE_WEBHOOK_SECRET');
  const parts=text(signatureHeader,2000).split(',').map(item=>item.trim());
  const timestampPart=parts.find(item=>item.startsWith('t='));
  const timestamp=Number(timestampPart?.slice(2));
  if(!Number.isSafeInteger(timestamp)||Math.abs(nowSeconds-timestamp)>toleranceSeconds)return false;
  const signatures=parts.filter(item=>item.startsWith('v1=')).map(item=>hexBytes(item.slice(3))).filter(Boolean);
  if(!signatures.length)return false;
  const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(signingSecret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const digest=await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(`${timestamp}.${String(rawBody??'')}`));
  const expected=new Uint8Array(digest);
  return signatures.some(signature=>constantTimeEqual(signature,expected));
}

async function createRefund(env,{paymentIntent,amount,currency='USD',reason,reference,idempotencyKey}){
  const intent=text(paymentIntent,255);
  if(!intent)throw Object.assign(new Error('A Stripe PaymentIntent is required for a refund.'),{status:400,code:'STRIPE_REFUND_PAYMENT_INTENT_REQUIRED'});
  const normalizedCurrency=text(currency,8).toLowerCase();
  if(normalizedCurrency!=='usd')throw Object.assign(new Error('Stripe refunds are configured for USD payments.'),{status:400,code:'STRIPE_REFUND_CURRENCY_INVALID'});
  const minorAmount=Math.round(Number(amount)*100);
  if(!Number.isSafeInteger(minorAmount)||minorAmount<=0)throw Object.assign(new Error('Invalid Stripe refund amount.'),{status:400,code:'STRIPE_REFUND_AMOUNT_INVALID'});
  const params={
    payment_intent:intent,
    amount:String(minorAmount),
    currency:normalizedCurrency,
    reason:'requested_by_customer',
    'metadata[ovyx_reference]':text(reference,160),
    'metadata[ovyx_reason]':text(reason,200)
  };
  const refund=await stripeRequest(env,'/refunds',{params,idempotencyKey:idempotencyKey||`ovyx-refund-${text(reference,160)}`});
  if(!refund?.id||!refund?.status)throw Object.assign(new Error('Stripe did not return a refund reference and status.'),{status:502,code:'STRIPE_REFUND_RESPONSE_INVALID'});
  return {success:true,id:String(refund.id),refundReference:String(refund.id),status:String(refund.status).toUpperCase(),data:refund};
}

module.exports={createCheckoutSession,retrieveCheckoutSession,retrieveSubscription,createRefund,verifyWebhookSignature,stripeRequest};
