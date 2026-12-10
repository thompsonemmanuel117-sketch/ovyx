'use strict';

const { timingSafeEqual } = require('node:crypto');
const { hmacSha512, verifyPaystackWebhookSignature, verifyPayment, retrieveSubscription, monthlyPlanCode } = require('../_lib/payments/paystack.js');
const { claimIdempotencyKey, completeIdempotencyKey, releaseIdempotencyKey } = require('../_lib/payments/idempotency.js');
const { ngnProduct, internationalProduct } = require('../_lib/payments/catalog.js');

function text(v,max=500){return String(v??'').trim().slice(0,max);}
function json(body,status=200){return new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});}
async function firebase(){
  return import('../../_lib/firebase-admin.js');
}
async function quota(){
  return import('../../../_lib/token-quota.js');
}
async function fulfill(env,record,user,product,provider){
  const fb=await firebase();
  const doc=await fb.getFirestoreDocument(env,'users',user.uid);
  const profile=doc?(await fb.getFirestoreData(env,'users',user.uid)||{}):{};
  if(String(profile.lastPaymentReference||'')===String(record.orderNo||''))return;
  const nowDate=new Date();
  const now=nowDate.toISOString();
  if(product.kind==='subscription'){
    const existingExpiry=Date.parse(String(profile.expiresAt||''));
    const base=Number.isFinite(existingExpiry)&&existingExpiry>nowDate.getTime()?existingExpiry:nowDate.getTime();
    const providerPeriodEnd=Date.parse(String(provider.periodEnd||''));
    const expiresAt=Number.isFinite(providerPeriodEnd)&&providerPeriodEnd>nowDate.getTime()?new Date(providerPeriodEnd).toISOString():new Date(base+30*24*60*60*1000).toISOString();
    await fb.setFirestoreDocumentIfCurrent(env,'users',user.uid,{
      paymentFulfillment:{reference:record.orderNo,providerTransactionId:provider.id?String(provider.id):'',fulfilledAt:now},
      planTier:product.tier,
      planTierState:'active',
      subscriptionStatus:'active',
      paymentStatus:'paid',
      paymentProvider:text(record.provider||'paystack',40),
      paymentReference:record.orderNo,
      paymentOrderNo:record.orderNo,
      paymentTransactionId:String(provider.id||''),
      paymentCurrency:text(record.currency||'NGN',8).toUpperCase(),
      paymentAmount:record.amount,
      paidAt:now,
      expiresAt,
      subscriptionActivatedAt:profile.subscriptionActivatedAt||now,
      ...(text(record.provider,40)==='stripe'?{stripeSubscriptionId:text(provider.subscription,160),stripeCustomerId:text(provider.customer,160),subscriptionAmountMinor:Number(record.minorUnitAmount)||Math.round(Number(record.amount)*100)}:{}),
      ...(text(record.provider,40)==='paystack'?{subscriptionAmountMinor:Number(record.minorUnitAmount)||Math.round(Number(record.amount)*100),...(provider.subscription?.subscription_code?{paystackSubscriptionCode:text(provider.subscription.subscription_code,160)}:{}),...(provider.customer?.customer_code?{paystackCustomerCode:text(provider.customer.customer_code,160)}:{}),...(provider.plan?.plan_code?{paystackPlanCode:text(provider.plan.plan_code,160)}:{})}:{}),
      lastPaymentAt:now,
      lastPaymentReference:record.orderNo,
      updatedAt:now
    },doc?.updateTime);
    const tq=await quota();
    await tq.initializeQuotaProfile(env,user.uid,product.tier);
  }else{
    for(let attempt=0;attempt<6;attempt++){
      const currentDoc=await fb.getFirestoreDocument(env,'users',user.uid);
      const current=currentDoc?(await fb.getFirestoreData(env,'users',user.uid)||{}):{};
      const currentTokens=Math.max(0,Number(current.booster_tokens)||0);
      const nextTokens=currentTokens+Number(product.tokens||0);
      try{
        await fb.setFirestoreDocumentIfCurrent(env,'users',user.uid,{
          paymentFulfillment:{reference:record.orderNo,providerTransactionId:provider.id?String(provider.id):'',fulfilledAt:now},
          booster_tokens:nextTokens,
          is_monthly_exhausted:Boolean(current.is_monthly_exhausted),
          lastTokenBoosterId:product.id,
          lastTokenBoosterTokens:product.tokens,
          lastPaymentReference:record.orderNo,
          lastPaymentAmount:record.amount,
          lastPaymentCurrency:text(record.currency||'NGN',8).toUpperCase(),
          updatedAt:now
        },currentDoc?.updateTime);
        return;
      }catch(e){
        if(e?.status===409||e?.code==='FIRESTORE_PRECONDITION_FAILED')continue;
        throw e;
      }
    }
    throw Object.assign(new Error('Unable to credit the token booster safely.'),{status:503,code:'TOKEN_CREDIT_CONFLICT'});
  }
}
async function findPaystackUser(context,email){
  const query=await (await import('../_lib/firebase-query.js')).findUserByExactEmail(context.env,email);
  if(text(query?.data?.email,320).toLowerCase()!==email||!text(query?.uid,160))return null;
  const fb=await firebase();
  const doc=await fb.getFirestoreDocument(context.env,'users',query.uid);
  if(!doc)return null;
  return {fb,uid:query.uid,doc,profile:fb.firestoreDocumentToJs(doc)};
}

function paystackTierForPlan(env,planCode){
  for(const tier of ['pro','max']){
    try{if(monthlyPlanCode(env,tier)===planCode)return tier}catch(_){}
  }
  return null;
}

async function processPaystackSubscriptionCreated(context,data,eventId){
  const code=text(data?.subscription_code||data?.subscription?.subscription_code,160);
  if(!code)return json({ok:false,error:'Paystack subscription creation event has no subscription code.'},400);
  const verified=await retrieveSubscription(context.env,code);
  const subscription=verified?.data||{};
  const email=text(subscription.customer?.email||data.customer?.email,320).toLowerCase();
  const planCode=text(subscription.plan?.plan_code||data.plan?.plan_code,160);
  const tier=paystackTierForPlan(context.env,planCode);
  if(!email||!tier||text(subscription.subscription_code,160)!==code||
    text(subscription.plan?.interval,40).toLowerCase()!=='monthly'||
    text(subscription.plan?.currency,8).toUpperCase()!=='NGN'){
    return json({ok:false,error:'Paystack subscription does not match a configured OVYX monthly plan.'},409);
  }
  const account=await findPaystackUser(context,email);
  if(!account)return json({ok:false,error:'Paystack subscription email does not match a verified OVYX account.'},409);
  const profile=account.profile;
  const nextPayment=Date.parse(String(subscription.next_payment_date||''));
  if(text(profile.paymentProvider,40)!=='paystack'||text(profile.paymentCurrency,8).toUpperCase()!=='NGN'||
    text(profile.planTier,40).toLowerCase()!==tier||
    Number(profile.subscriptionAmountMinor)!==Number(subscription.amount)){
    return json({ok:false,error:'Paystack subscription is waiting for its verified initial OVYX payment.'},503);
  }
  if(!Number.isFinite(nextPayment)||nextPayment<=Date.now()){
    return json({ok:false,error:'Paystack did not provide a valid next billing date for the subscription.'},503);
  }
  if(profile.paystackSubscriptionCode&&text(profile.paystackSubscriptionCode,160)!==code){
    return json({ok:false,error:'A different Paystack subscription is already bound to this OVYX account.'},409);
  }
  const customerCode=text(subscription.customer?.customer_code,160);
  if(account.profile.paystackCustomerCode&&customerCode&&text(account.profile.paystackCustomerCode,160)!==customerCode){
    return json({ok:false,error:'Paystack customer does not match the existing OVYX account binding.'},409);
  }

  const eventKey=`paystack:subscription.create:${code}`;
  const claim=await claimIdempotencyKey(context.env,eventKey,{uid:account.uid,operation:'payment.webhook.paystack.subscription.create',requestId:text(context.request.headers.get('CF-Ray'),160)||code});
  if(claim?.replay===true)return json({ok:true,alreadyProcessed:true,subscriptionCode:code},200);
  if(claim?.inProgress===true)return json({ok:true,alreadyProcessing:true,subscriptionCode:code},200);
  try{
    const latest=await account.fb.getFirestoreDocument(context.env,'users',account.uid);
    const current=latest?account.fb.firestoreDocumentToJs(latest):{};
    if(current.paystackSubscriptionCode&&text(current.paystackSubscriptionCode,160)!==code){
      await releaseIdempotencyKey(context.env,eventKey).catch(()=>{});
      return json({ok:false,error:'Paystack subscription binding changed during processing.'},409);
    }
    await account.fb.setFirestoreDocumentIfCurrent(context.env,'users',account.uid,{
      paystackSubscriptionCode:code,
      paystackCustomerCode:customerCode,
      paystackPlanCode:planCode,
      paystackSubscriptionStatus:text(subscription.status,40),
      paystackNextPaymentDate:text(subscription.next_payment_date,80),
      paystackSubscriptionCreatedAt:text(subscription.createdAt,80),
      expiresAt:new Date(nextPayment).toISOString(),
      subscriptionStatus:'active',
      updatedAt:new Date().toISOString()
    },latest?.updateTime);
    await completeIdempotencyKey(context.env,eventKey,{status:200,body:{ok:true,subscriptionCode:code}});
    return json({ok:true,subscriptionBound:true,subscriptionCode:code},200);
  }catch(error){
    await releaseIdempotencyKey(context.env,eventKey).catch(()=>{});
    throw error;
  }
}

async function processPaystackLifecycleEvent(context,eventType,data,eventId){
  const code=text(data?.subscription?.subscription_code||data?.subscription_code,160);
  if(!code)return json({ok:false,error:'Paystack subscription event has no subscription code.'},400);
  const verified=await retrieveSubscription(context.env,code);
  const subscription=verified?.data||{};
  const email=text(subscription.customer?.email||data.customer?.email,320).toLowerCase();
  const planCode=text(subscription.plan?.plan_code,160);
  const tier=paystackTierForPlan(context.env,planCode);
  if(!email||!tier||text(subscription.subscription_code,160)!==code||
    text(subscription.plan?.interval,40).toLowerCase()!=='monthly'||
    text(subscription.plan?.currency,8).toUpperCase()!=='NGN'){
    return json({ok:false,error:'Paystack subscription could not be verified against an OVYX monthly plan.'},409);
  }
  const account=await findPaystackUser(context,email);
  if(!account)return json({ok:false,error:'Paystack subscription customer is not a verified OVYX account.'},409);
  const profile=account.profile;
  const expectedMinor=Number(profile.subscriptionAmountMinor);
  if(text(profile.paystackSubscriptionCode,160)!==code||
    text(profile.paystackCustomerCode,160)!==text(subscription.customer?.customer_code,160)||
    text(profile.paystackPlanCode,160)!==planCode||
    (text(transaction.plan?.plan_code||data.plan?.plan_code,160)!==planCode)||
    (text(transaction.customer?.customer_code||data.customer?.customer_code,160)!==text(profile.paystackCustomerCode,160))||
    text(profile.paymentProvider,40)!=='paystack'||
    text(profile.paymentCurrency,8).toUpperCase()!=='NGN'||
    text(profile.planTier,40).toLowerCase()!==tier||
    !Number.isSafeInteger(expectedMinor)||expectedMinor<=0||
    Number(subscription.amount)!==expectedMinor){
    return json({ok:false,error:'Paystack subscription does not match the active OVYX account and billing snapshot.'},409);
  }

  let lifecycleEvent=null;
  if(eventType==='invoice.payment_failed'){
    if(!['attention','active'].includes(text(subscription.status).toLowerCase())){
      return json({ok:false,error:'Paystack subscription is not in a recognized failed-payment state.'},409);
    }
    lifecycleEvent='past_due';
  }else if(eventType==='subscription.not_renew'){
    if(text(subscription.status).toLowerCase()!=='non-renewing')return json({ok:false,error:'Paystack did not confirm non-renewing status.'},409);
    lifecycleEvent='canceled';
  }else if(eventType==='subscription.disable'){
    if(!['cancelled','completed'].includes(text(subscription.status).toLowerCase()))return json({ok:false,error:'Paystack did not confirm subscription disablement.'},409);
    lifecycleEvent='expired';
  }

  const eventKey=`paystack:${text(eventId,160)||eventType+':'+code+':'+text(data?.invoice_code,100)}`;
  const claim=await claimIdempotencyKey(context.env,eventKey,{uid:account.uid,operation:`payment.webhook.paystack.${eventType}`,requestId:text(context.request.headers.get('CF-Ray'),160)||code});
  if(claim?.replay===true)return json({ok:true,alreadyProcessed:true,subscriptionCode:code},200);
  if(claim?.inProgress===true)return json({ok:true,alreadyProcessing:true,subscriptionCode:code},200);
  try{
    const service=await import('../../_lib/subscription.js');
    await service.applySubscriptionEvent(context.env,{
      provider:'paystack',eventType:lifecycleEvent,uid:account.uid,email,tier,
      transactionId:text(data?.transaction?.reference||data?.invoice_code||data?.id,160),
      reference:text(data?.invoice_code||code,160),
      amountMinor:expectedMinor,currency:'NGN',notifyId:text(eventId,160),
      occurredAt:text(data?.created_at||data?.paid_at,80)||new Date().toISOString(),
      metadata:{subscriptionCode:code,eventType}
    });
    const latest=await account.fb.getFirestoreDocument(context.env,'users',account.uid);
    const nextPayment=Date.parse(String(subscription.next_payment_date||''));
    const update={
      paystackSubscriptionStatus:text(subscription.status,40),
      paystackNextPaymentDate:text(subscription.next_payment_date,80),
      subscriptionStatus:eventType==='subscription.disable'?'canceled':
        lifecycleEvent==='past_due'?'past_due':
        lifecycleEvent==='canceled'?'canceled':'active',
      subscriptionCancelAtPeriodEnd:eventType==='subscription.not_renew',
      subscriptionUpdatedAt:new Date().toISOString(),
      ...(eventType==='subscription.disable'?{expiresAt:new Date().toISOString()}:{}),
      ...(Number.isFinite(nextPayment)&&nextPayment>Date.now()&&['invoice.payment_failed','subscription.not_renew'].includes(eventType)?{expiresAt:new Date(nextPayment).toISOString()}:{}),
      updatedAt:new Date().toISOString()
    };
    await account.fb.setFirestoreDocumentIfCurrent(context.env,'users',account.uid,update,latest?.updateTime);
    await completeIdempotencyKey(context.env,eventKey,{status:200,body:{ok:true,subscriptionCode:code}});
    return json({ok:true,processed:true,subscriptionCode:code},200);
  }catch(error){
    await releaseIdempotencyKey(context.env,eventKey).catch(()=>{});
    throw error;
  }
}

async function processPaystackRecurringCharge(context,data,transaction,reference){
  const email=text(transaction.customer?.email||data.customer?.email,320).toLowerCase();
  if(!email)return json({ok:false,error:'Recurring Paystack transaction has no customer email.'},409);
  const account=await findPaystackUser(context,email);
  if(!account)return json({ok:false,error:'Recurring Paystack customer is not a verified OVYX account.'},409);
  const profile=account.profile;
  const code=text(profile.paystackSubscriptionCode,160);
  if(!code)return json({ok:false,error:'Recurring Paystack charge has no previously verified subscription binding.'},409);
  const verified=await retrieveSubscription(context.env,code);
  const subscription=verified?.data||{};
  const tier=paystackTierForPlan(context.env,text(subscription.plan?.plan_code,160));
  const expectedMinor=Number(profile.subscriptionAmountMinor);
  if(!tier||text(subscription.customer?.email,320).toLowerCase()!==email||
    text(subscription.customer?.customer_code,160)!==text(profile.paystackCustomerCode,160)||
    text(subscription.plan?.plan_code,160)!==text(profile.paystackPlanCode,160)||
    !['active','non-renewing'].includes(text(subscription.status).toLowerCase())||
    (text(data.subscription?.subscription_code||transaction.subscription?.subscription_code,160)&&
      text(data.subscription?.subscription_code||transaction.subscription?.subscription_code,160)!==code)||
    !text(transaction.authorization?.signature,160)||
    text(transaction.authorization?.signature,160)!==text(subscription.authorization?.signature,160)||
    text(transaction.customer?.customer_code||data.customer?.customer_code,160)!==text(profile.paystackCustomerCode,160)||
    text(profile.paymentProvider,40)!=='paystack'||text(profile.planTier,40).toLowerCase()!==tier||
    Number(transaction.amount)!==expectedMinor||text(transaction.currency,8).toUpperCase()!=='NGN'||
    Number(subscription.amount)!==expectedMinor){
    return json({ok:false,error:'Recurring Paystack charge does not match the verified OVYX subscription.'},409);
  }
  const nextPayment=Date.parse(String(subscription.next_payment_date||''));
  if(!Number.isFinite(nextPayment)||nextPayment<=Date.now())return json({ok:false,error:'Paystack did not provide a valid next billing date.'},503);
  const eventKey=`paystack:renewal:${reference}:${text(transaction.id,160)}`;
  const claim=await claimIdempotencyKey(context.env,eventKey,{uid:account.uid,operation:'payment.webhook.paystack.renewal',requestId:text(context.request.headers.get('CF-Ray'),160)||reference});
  if(claim?.replay===true)return json({ok:true,alreadyProcessed:true,reference},200);
  if(claim?.inProgress===true)return json({ok:true,alreadyProcessing:true,reference},200);
  try{
    const service=await import('../../_lib/subscription.js');
    await service.applySubscriptionEvent(context.env,{
      provider:'paystack',eventType:'subscription_renewed',uid:account.uid,email,tier,
      transactionId:text(transaction.id,160),reference,
      amountMinor:expectedMinor,currency:'NGN',notifyId:text(data.id||reference,160),
      occurredAt:text(transaction.paid_at||transaction.created_at,80)||new Date().toISOString(),
      metadata:{subscriptionCode:code,renewal:true}
    });
    const latest=await account.fb.getFirestoreDocument(context.env,'users',account.uid);
    await account.fb.setFirestoreDocumentIfCurrent(context.env,'users',account.uid,{
      expiresAt:new Date(nextPayment).toISOString(),
      subscriptionStatus:'active',
      paystackSubscriptionStatus:text(subscription.status,40),
      paystackNextPaymentDate:text(subscription.next_payment_date,80),
      lastPaymentAt:new Date().toISOString(),
      lastPaymentReference:reference,
      paymentTransactionId:text(transaction.id,160),
      paymentAmount:Number(transaction.amount)/100,
      paymentCurrency:'NGN',
      updatedAt:new Date().toISOString()
    },latest?.updateTime);
    await completeIdempotencyKey(context.env,eventKey,{status:200,body:{ok:true,reference}});
    return json({ok:true,renewed:true,reference},200);
  }catch(error){
    await releaseIdempotencyKey(context.env,eventKey).catch(()=>{});
    throw error;
  }
}

async function onRequest(context){
  if(context.request.method!=='POST')return json({ok:false,error:'POST is required.'},405);
  const secret=text(context.env?.PAYSTACK_SECRET_KEY,5000);
  if(!secret)return json({ok:false,error:'Paystack secret key is not configured.'},503);

  const raw=await context.request.text();
  const modernSignature=text(context.request.headers.get('paystack-signature'),2000);
  if(modernSignature){
    const webhookSecret=text(context.env?.PAYSTACK_WEBHOOK_SECRET,5000);
    if(!webhookSecret)return json({ok:false,error:'PAYSTACK_WEBHOOK_SECRET is required for timestamped Paystack signatures.'},503);
    const valid=await verifyPaystackWebhookSignature(raw,modernSignature,webhookSecret);
    if(!valid)return json({ok:false,error:'Invalid or expired Paystack webhook signature.'},401);
  }else{
    const signature=text(context.request.headers.get('x-paystack-signature'),200).toLowerCase();
    if(!signature)return json({ok:false,error:'Paystack signature is required.'},401);
    const expected=await hmacSha512(raw,secret);
    if(!/^[a-f0-9]{128}$/.test(signature))return json({ok:false,error:'Invalid Paystack webhook signature.'},401);
    const actualBytes=Buffer.from(signature,'hex');
    const expectedBytes=Buffer.from(expected,'hex');
    if(actualBytes.length!==expectedBytes.length||!timingSafeEqual(actualBytes,expectedBytes))return json({ok:false,error:'Invalid Paystack webhook signature.'},401);
  }

  let body;try{body=JSON.parse(raw)}catch{return json({ok:false,error:'Invalid webhook JSON.'},400);}
  const eventType=text(body?.event,80);
  const data=body?.data||{};
  const eventId=text(body?.id||data?.id||data?.invoice_code,160);
  if(eventType==='subscription.create')return processPaystackSubscriptionCreated(context,data,eventId);
  if(['invoice.payment_failed','subscription.not_renew','subscription.disable'].includes(eventType)){
    return processPaystackLifecycleEvent(context,eventType,data,eventId);
  }
  if(eventType!=='charge.success')return json({ok:true,ignored:true,event:eventType},200);

  const reference=text(data.reference,160);
  if(!reference)return json({ok:false,error:'Paystack reference is required.'},400);

  let verified;
  try{verified=await verifyPayment(context.env,reference)}catch{return json({ok:false,error:'Paystack server verification failed.'},503);}
  const transaction=verified?.data||{};
  if(text(transaction.status).toLowerCase()!=='success'||text(transaction.reference)!==reference||!['NGN','USD'].includes(text(transaction.currency).toUpperCase())||Number(transaction.amount)!==Number(data.amount))return json({ok:false,error:'Paystack verification did not match the webhook transaction.'},409);

  const fb=await firebase();
  const paymentDoc=await fb.getFirestoreDocument(context.env,'payment_orders',reference);
  if(!paymentDoc)return processPaystackRecurringCharge(context,data,transaction,reference);
  const record=await fb.firestoreDocumentToJs(paymentDoc);
  const orderCurrency=text(record.currency,8).toUpperCase();
  const orderMethod=text(record.paymentMethod).toLowerCase();
  if(text(record.provider)!=='paystack'||!['NGN','USD'].includes(orderCurrency)||orderCurrency!==text(transaction.currency).toUpperCase()||!['paystack','international'].includes(orderMethod))return json({ok:false,error:'Payment provider, method or currency mismatch.'},409);

  let rawMetadata=transaction.metadata;
  if(typeof rawMetadata==='string'){try{rawMetadata=JSON.parse(rawMetadata)}catch{rawMetadata=null}}
  const metadata=rawMetadata?.ovyx||rawMetadata?.ovyx_metadata||null;
  const verifiedEmail=text(record.email,320).toLowerCase();
  if(metadata&&(text(metadata.reference)!==reference||text(metadata.uid,160)!==text(record.uid,160)||text(metadata.email,320).toLowerCase()!==verifiedEmail))return json({ok:false,error:'Paystack account or reference metadata mismatch.'},409);
  if(!verifiedEmail)return json({ok:false,error:'Payment order has no verified account email.'},409);

  if(record.fulfillmentStatus==='fulfilled')return json({ok:true,alreadyFulfilled:true},200);

  const eventKey=`paystack:${reference}:${text(transaction.id,160)||'charge-success'}`;
  const claim=await claimIdempotencyKey(context.env,eventKey,{uid:record.uid,operation:'payment.webhook.paystack',requestId:text(context.request.headers.get('CF-Ray'),160)||reference});
  if(claim?.replay===true)return json({ok:true,alreadyFulfilled:true},200);
  if(claim?.inProgress===true)return json({ok:true,alreadyProcessing:true},200);

  const userQuery=await (await import('../_lib/firebase-query.js')).findUserByExactEmail(context.env,verifiedEmail);
  if(text(userQuery?.data?.email).toLowerCase()!==verifiedEmail||text(userQuery?.uid,160)!==text(record.uid,160)){await releaseIdempotencyKey(context.env,eventKey).catch(()=>{});return json({ok:false,error:'Verified account email or UID mismatch.'},409);}

  const expectedAmount=Number(record.amount);
  const expectedMinor=Number(record.minorUnitAmount)||Math.round(expectedAmount*100);
  const expectedCurrency=text(record.currency,8).toUpperCase();
  if(!Number.isFinite(expectedAmount)||expectedAmount<=0||!Number.isSafeInteger(expectedMinor)||expectedMinor<=0||
    Number(data.amount)!==expectedMinor||!['NGN','USD'].includes(expectedCurrency)||text(data.currency,8).toUpperCase()!==expectedCurrency){
    await releaseIdempotencyKey(context.env,eventKey).catch(()=>{});
    return json({ok:false,error:'Paystack amount or currency does not match the stored OVYX order snapshot.'},409);
  }
  let product;
  if(record.productType==='subscription'){
    product={kind:'subscription',id:record.productId,tier:record.plan||record.productId,name:`OVYX ${String(record.plan||record.productId).toUpperCase()} Plan`,amount:expectedAmount,minorUnitAmount:expectedMinor,currency:expectedCurrency};
  }else{
    try{
      const catalogProduct=expectedCurrency==='NGN'?ngnProduct(record.productType,record.productId):internationalProduct(record.productType,record.productId);
      product={...catalogProduct,amount:expectedAmount,minorUnitAmount:expectedMinor,currency:expectedCurrency};
      if(Number.isFinite(Number(record.tokens))&&Number(record.tokens)>0)product.tokens=Number(record.tokens);
    }catch(_){
      await releaseIdempotencyKey(context.env,eventKey).catch(()=>{});
      return json({ok:false,error:'Stored OVYX order product is invalid.'},409);
    }
  }

  try{
    await fulfill(context.env,record,{uid:userQuery.uid},product,transaction);
    const latest=await fb.getFirestoreDocument(context.env,'payment_orders',reference);
    await fb.setFirestoreDocumentIfCurrent(context.env,'payment_orders',reference,{
      status:'success',
      fulfillmentStatus:'fulfilled',
      providerTransactionId:String(transaction.id||''),
      providerOrderNo:String(transaction.reference||reference),
      verifiedEmail,
      verifiedProvider:'paystack',
      fulfilledAt:new Date().toISOString(),
      updatedAt:new Date().toISOString()
    },latest?.updateTime);
    await completeIdempotencyKey(context.env,eventKey,{status:200,body:{ok:true,fulfilled:true,reference}});
    return json({ok:true,fulfilled:true,reference},200);
  }catch(error){
    await releaseIdempotencyKey(context.env,eventKey).catch(()=>{});
    const latest=await fb.getFirestoreDocument(context.env,'payment_orders',reference).catch(()=>null);
    await fb.setFirestoreDocumentIfCurrent(context.env,'payment_orders',reference,{fulfillmentStatus:'unfulfilled',fulfillmentError:text(error?.message||'Paystack fulfillment failed.',500),updatedAt:new Date().toISOString()},latest?.updateTime).catch(()=>{});
    throw error;
  }
}
module.exports={onRequest,fulfill};