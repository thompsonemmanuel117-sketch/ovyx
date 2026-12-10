'use strict';

const BASE_URL = 'https://api.paystack.co';

function text(value){return String(value ?? '').trim();}
function required(value,name){
  const v=text(value);
  if(!v||/^(?:pending|todo|tbd|fake|dummy|placeholder|changeme|change_me|replace_me|your[_ -].*|<.*>)$/i.test(v))throw Object.assign(new Error(`Missing or placeholder Paystack configuration: ${name}`),{status:503,code:'PAYSTACK_NOT_CONFIGURED'});
  return v;
}
function monthlyPlanCode(env,tier){
  const normalized=String(tier||'').trim().toLowerCase();
  if(!['pro','max'].includes(normalized))throw Object.assign(new Error('A supported OVYX monthly plan is required.'),{status:400,code:'PAYSTACK_PLAN_INVALID'});
  const value=text(env?.[`PAYSTACK_${normalized.toUpperCase()}_MONTHLY_PLAN_CODE`]);
  if(!value||/^(?:pending|todo|tbd|fake|dummy|placeholder|changeme|change_me|replace_me|your[_ -].*|<.*>)$/i.test(value))throw Object.assign(new Error(`Missing or placeholder Paystack monthly plan configuration: PAYSTACK_${normalized.toUpperCase()}_MONTHLY_PLAN_CODE`),{status:503,code:'PAYSTACK_PLAN_NOT_CONFIGURED'});
  return value;
}

function config(env){
  return {
    secretKey: required(env?.PAYSTACK_SECRET_KEY,'PAYSTACK_SECRET_KEY'),
    baseUrl:text(env?.PAYSTACK_BASE_URL||BASE_URL).replace(/\/$/,'')
  };
}
async function request(env,path,payload){
  const c=config(env);
  const response=await fetch(c.baseUrl+path,{
    method:'POST',
    headers:{
      Authorization:`Bearer ${c.secretKey}`,
      'Content-Type':'application/json',
      Accept:'application/json'
    },
    body:JSON.stringify(payload)
  });
  const data=await response.json().catch(()=>({}));
  if(!response.ok||data?.status!==true){
    throw Object.assign(new Error(data?.message||`Paystack returned HTTP ${response.status}.`),{
      status:response.status>=400&&response.status<500?502:503,
      code:'PAYSTACK_PROVIDER_ERROR',
      provider:data
    });
  }
  return data;
}
function constantTimeHexEqual(left,right){
  if(!/^[a-f0-9]{128}$/i.test(String(left||''))||!/^[a-f0-9]{128}$/i.test(String(right||'')))return false;
  let diff=0;for(let i=0;i<128;i++)diff|=left.toLowerCase().charCodeAt(i)^right.toLowerCase().charCodeAt(i);
  return diff===0;
}

async function verifyPaystackWebhookSignature(rawBody,header,secret,nowSeconds=Math.floor(Date.now()/1000)){
  const value=String(header||'').trim();
  if(!value||!secret)return false;
  let timestamp=null;
  const signatures=[];
  for(const part of value.split(',')){
    const index=part.indexOf('=');
    if(index<0)continue;
    const key=part.slice(0,index).trim();
    const item=part.slice(index+1).trim();
    if(key==='t'){
      if(timestamp!==null||!/^\d+$/.test(item))return false;
      timestamp=Number(item);
    }else if(key==='v1'){
      const separator=item.indexOf(':');
      if(separator>0)signatures.push(item.slice(separator+1));
    }
  }
  if(!Number.isSafeInteger(timestamp)||Math.abs(nowSeconds-timestamp)>300||!signatures.length)return false;
  const expected=await hmacSha512(`${timestamp}.${String(rawBody??'')}`,secret);
  for(const signature of signatures){
    if(constantTimeHexEqual(signature,expected))return true;
  }
  return false;
}

async function hmacSha512(raw,secret){
  const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-512'},false,['sign']);
  const signature=await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(raw));
  return Array.from(new Uint8Array(signature),b=>b.toString(16).padStart(2,'0')).join('');
}
async function initializePayment(env,{reference,amount,currency,email,uid,customerName,productName,description,callbackUrl,returnUrl,planCode}){
  if(String(currency).toUpperCase()!=='NGN')throw Object.assign(new Error('Paystack checkout is configured for Nigerian NGN payments.'),{status:400,code:'PAYSTACK_CURRENCY_REQUIRED'});
  const total=Math.round(Number(amount)*100);
  if(!Number.isSafeInteger(total)||total<=0)throw Object.assign(new Error('Invalid Paystack amount.'),{status:400,code:'INVALID_AMOUNT'});
  const metadata=JSON.stringify({
    ovyx:{uid:String(uid),email:String(email).toLowerCase(),reference:String(reference),product:String(productName||''),description:String(description||'')}
  });
  const result=await request(env,'/transaction/initialize',{
    email:String(email).toLowerCase(),
    amount:String(total),
    currency:'NGN',
    reference:String(reference),
    callback_url:String(returnUrl||callbackUrl||''),
    ...(planCode?{plan:String(planCode)}:{}),
    metadata
  });
  const data=result?.data||{};
  if(!data.authorization_url||!data.reference)throw Object.assign(new Error('Paystack did not return a secure hosted checkout URL.'),{status:502,code:'PAYSTACK_MISSING_CHECKOUT_URL'});
  return {
    reference:String(data.reference),
    authorizationUrl:String(data.authorization_url),
    accessCode:String(data.access_code||''),
    amount:Number(amount),
    minorUnitAmount:total,
    currency:'NGN',
    status:'pending'
  };
}
async function retrieveSubscription(env,subscriptionCode){
  const c=config(env);
  const code=encodeURIComponent(String(subscriptionCode||'').trim());
  if(!code)throw Object.assign(new Error('A Paystack subscription code is required.'),{status:400,code:'PAYSTACK_SUBSCRIPTION_REQUIRED'});
  const response=await fetch(`${c.baseUrl}/subscription/${code}`,{
    method:'GET',
    headers:{Authorization:`Bearer ${c.secretKey}`,Accept:'application/json'}
  });
  const data=await response.json().catch(()=>({}));
  if(!response.ok||data?.status!==true)throw Object.assign(new Error(data?.message||`Paystack subscription verification returned HTTP ${response.status}.`),{
    status:response.status>=400&&response.status<500?502:503,
    code:'PAYSTACK_SUBSCRIPTION_VERIFY_FAILED'
  });
  return data;
}

async function verifyPayment(env,reference){
  const c=config(env);
  const ref=encodeURIComponent(String(reference||'').trim());
  if(!ref)throw Object.assign(new Error('A Paystack reference is required.'),{status:400,code:'PAYSTACK_REFERENCE_REQUIRED'});
  const response=await fetch(`${c.baseUrl}/transaction/verify/${ref}`,{
    method:'GET',
    headers:{Authorization:`Bearer ${c.secretKey}`,Accept:'application/json'}
  });
  const data=await response.json().catch(()=>({}));
  if(!response.ok||data?.status!==true)throw Object.assign(new Error(data?.message||`Paystack verification returned HTTP ${response.status}.`),{status:response.status>=400&&response.status<500?502:503,code:'PAYSTACK_VERIFY_FAILED',provider:data});
  return data;
}

async function createRefund(env,{transaction,amount,currency='NGN',reason,reference}){
  const value=String(transaction||'').trim();
  if(!value)throw Object.assign(new Error('A Paystack transaction reference or ID is required for a refund.'),{status:400,code:'PAYSTACK_REFUND_TRANSACTION_REQUIRED'});
  const normalizedCurrency=String(currency||'').toUpperCase();
  if(!['NGN','USD'].includes(normalizedCurrency))throw Object.assign(new Error('Unsupported Paystack refund currency.'),{status:400,code:'PAYSTACK_REFUND_CURRENCY_INVALID'});
  const minorAmount=Math.round(Number(amount)*100);
  if(!Number.isSafeInteger(minorAmount)||minorAmount<=0)throw Object.assign(new Error('Invalid Paystack refund amount.'),{status:400,code:'PAYSTACK_REFUND_AMOUNT_INVALID'});
  const result=await request(env,'/refund',{
    transaction:value,
    amount:minorAmount,
    currency:normalizedCurrency,
    customer_note:String(reason||'OVYX payment refund').slice(0,200),
    merchant_note:String(reason||'OVYX payment refund').slice(0,200),
    reference:String(reference||'').slice(0,64)
  });
  const data=result?.data||{};
  if(!data.id||!data.reference||!data.status)throw Object.assign(new Error('Paystack did not return a refund reference and status.'),{status:502,code:'PAYSTACK_REFUND_RESPONSE_INVALID'});
  return {success:true,id:String(data.id),refundReference:String(data.reference),status:String(data.status).toUpperCase(),data};
}

module.exports={initializePayment,verifyPayment,retrieveSubscription,createRefund,hmacSha512,verifyPaystackWebhookSignature,monthlyPlanCode};