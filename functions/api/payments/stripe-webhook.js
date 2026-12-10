'use strict';

const { verifyWebhookSignature, retrieveSubscription } = require('../_lib/payments/stripe.js');
const { internationalProduct } = require('../_lib/payments/catalog.js');
const { claimIdempotencyKey, completeIdempotencyKey, releaseIdempotencyKey } = require('../_lib/payments/idempotency.js');
const { fulfill } = require('./paystack-webhook.js');

function text(value,max=500){return String(value??'').trim().slice(0,max);}
function json(body,status=200){return new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}});}
async function firebase(){return import('../../_lib/firebase-admin.js');}

function stripePeriodEnd(subscription,invoice){
  const invoiceEnd=Number(invoice?.lines?.data?.find(line=>line?.type==='subscription')?.period?.end||0);
  const itemEnd=Number(subscription?.items?.data?.[0]?.current_period_end||0);
  const end=invoiceEnd||itemEnd;
  return Number.isSafeInteger(end)&&end>0?new Date(end*1000).toISOString():null;
}

async function processStripeSubscriptionEvent(context,event,eventType){
  const object=event?.data?.object||{};
  const subscriptionId=text(
    eventType.startsWith('invoice.')
      ? (object.subscription||object.parent?.subscription_details?.subscription)
      : object.id,
    160
  );
  if(!subscriptionId)return json({ok:false,error:'Stripe subscription event has no subscription ID.'},400);

  const subscription=await retrieveSubscription(context.env,subscriptionId);
  const metadata=subscription.metadata||object.subscription_details?.metadata||object.metadata||{};
  const uid=text(metadata.ovyx_uid,160);
  const reference=text(metadata.ovyx_reference,160);
  const tier=text(metadata.ovyx_product_id,40).toLowerCase();
  const metadataEmail=text(metadata.ovyx_email,320).toLowerCase();
  if(!uid||!reference||metadata.ovyx_product_type!=='subscription'||!['pro','max'].includes(tier)){
    return json({ok:false,error:'Stripe subscription metadata is incomplete or invalid.'},409);
  }

  const fb=await firebase();
  const orderDoc=await fb.getFirestoreDocument(context.env,'payment_orders',reference);
  if(!orderDoc)return json({ok:false,error:'Original OVYX subscription order was not found.'},404);
  const order=fb.firestoreDocumentToJs(orderDoc);
  const email=text(order.email,320).toLowerCase();
  if(order.provider!=='stripe'||order.productType!=='subscription'||text(order.uid,160)!==uid||
    text(order.plan||order.productId,40).toLowerCase()!==tier||!email||(metadataEmail&&metadataEmail!==email)){
    return json({ok:false,error:'Stripe subscription does not match its original OVYX order.'},409);
  }

  const userDoc=await fb.getFirestoreDocument(context.env,'users',uid);
  if(!userDoc)return json({ok:false,error:'OVYX subscription account was not found.'},404);
  const profile=fb.firestoreDocumentToJs(userDoc);
  if(text(profile.stripeSubscriptionId,160)!==subscriptionId||
    text(profile.stripeCustomerId,160)!==text(subscription.customer,160)||
    text(profile.paymentReference,160)!==reference||
    text(profile.paymentProvider,40)!=='stripe'||
    Number(profile.subscriptionAmountMinor)!==Number(order.minorUnitAmount)){
    return json({ok:false,error:'Stripe subscription does not match the active OVYX account binding.'},409);
  }

  const expectedMinor=Number(order.minorUnitAmount)||Math.round(Number(order.amount)*100);
  const currency=text(order.currency,8).toUpperCase();
  if(!Number.isSafeInteger(expectedMinor)||expectedMinor<=0||currency!=='USD'){
    return json({ok:false,error:'Stored OVYX subscription billing snapshot is invalid.'},409);
  }

  let lifecycleEvent=null;
  if(eventType==='invoice.paid'){
    if(object.status!=='paid'||!['subscription_create','subscription_cycle','subscription'].includes(text(object.billing_reason))||
      Number(object.amount_paid)!==expectedMinor||text(object.currency,8).toUpperCase()!==currency){
      return json({ok:false,error:'Stripe paid invoice does not match the OVYX subscription billing snapshot.'},409);
    }
    lifecycleEvent='subscription_renewed';
  }else if(eventType==='invoice.payment_failed'){
    if(Number(object.amount_due)!==expectedMinor||text(object.currency,8).toUpperCase()!==currency){
      return json({ok:false,error:'Stripe failed invoice does not match the OVYX subscription billing snapshot.'},409);
    }
    lifecycleEvent='past_due';
  }else if(eventType==='customer.subscription.deleted'){
    lifecycleEvent='expired';
  }else if(eventType==='customer.subscription.updated'){
    if(['past_due','unpaid'].includes(text(subscription.status)))lifecycleEvent='past_due';
    else if(subscription.cancel_at_period_end===true)lifecycleEvent='canceled';
    else if(subscription.status==='active'&&['past_due','canceled'].includes(text(profile.planTierState,40).toLowerCase()))lifecycleEvent='subscription_renewed';
  }

  const eventKey=`stripe:${text(event.id,160)||subscriptionId+':'+eventType}`;
  const claim=await claimIdempotencyKey(context.env,eventKey,{
    uid,operation:'payment.webhook.stripe.subscription',requestId:text(context.request.headers.get('CF-Ray'),160)||reference
  });
  if(claim?.replay===true)return json({ok:true,alreadyProcessed:true,subscriptionId},200);
  if(claim?.inProgress===true)return json({ok:false,processing:true,subscriptionId},503);

  try{
    if(lifecycleEvent){
      const service=await import('../../_lib/subscription.js');
      await service.applySubscriptionEvent(context.env,{
        provider:'stripe',
        eventType:lifecycleEvent,
        uid,
        email,
        tier,
        transactionId:text(object.payment_intent||object.latest_invoice||object.id,160),
        reference,
        amountMinor:expectedMinor,
        currency,
        notifyId:text(event.id,160),
        occurredAt:event.created?new Date(Number(event.created)*1000).toISOString():new Date().toISOString(),
        metadata:{subscriptionId,eventType}
      });
    }

    const latest=await fb.getFirestoreDocument(context.env,'users',uid);
    const latestProfile=latest?fb.firestoreDocumentToJs(latest):{};
    const periodEnd=stripePeriodEnd(subscription,eventType.startsWith('invoice.')?object:null);
    const update={
      stripeSubscriptionId:subscriptionId,
      stripeCustomerId:text(subscription.customer,160),
      subscriptionStatus:eventType==='customer.subscription.deleted'?'canceled':
        lifecycleEvent==='past_due'?'past_due':
        lifecycleEvent==='canceled'?'canceled':
        lifecycleEvent==='subscription_renewed'?'active':text(subscription.status,40),
      subscriptionCancelAtPeriodEnd:Boolean(subscription.cancel_at_period_end),
      subscriptionUpdatedAt:new Date().toISOString(),
      ...(periodEnd?{subscriptionPeriodEnd:periodEnd}:{}),
      ...(periodEnd&&['invoice.paid','customer.subscription.updated'].includes(eventType)?{expiresAt:periodEnd}:{}),
      ...(eventType==='invoice.paid'?{lastPaymentAt:new Date().toISOString()}:{}),
      ...(eventType==='customer.subscription.deleted'?{expiresAt:new Date().toISOString()}:{}),
      updatedAt:new Date().toISOString()
    };
    await fb.setFirestoreDocumentIfCurrent(context.env,'users',uid,update,latest?.updateTime);
    await completeIdempotencyKey(context.env,eventKey,{status:200,body:{ok:true,subscriptionId}});
    return json({ok:true,processed:true,subscriptionId},200);
  }catch(error){
    await releaseIdempotencyKey(context.env,eventKey).catch(()=>{});
    throw error;
  }
}

async function onRequest(context){
  if(context.request.method!=='POST')return json({ok:false,error:'POST is required.'},405);
  const webhookSecret=text(context.env?.STRIPE_WEBHOOK_SECRET,5000);
  if(!webhookSecret)return json({ok:false,error:'Stripe webhook signing secret is not configured.'},503);

  const raw=await context.request.text();
  const signature=text(context.request.headers.get('stripe-signature'),2000);
  let signatureValid=false;
  try{signatureValid=await verifyWebhookSignature(raw,signature,webhookSecret)}catch{return json({ok:false,error:'Stripe webhook signature could not be verified.'},401);}
  if(!signatureValid)return json({ok:false,error:'Invalid or expired Stripe webhook signature.'},401);

  let event;
  try{event=JSON.parse(raw)}catch{return json({ok:false,error:'Invalid Stripe webhook JSON.'},400);}
  const eventType=text(event?.type,120);
  const subscriptionEvents=new Set(['invoice.paid','invoice.payment_failed','customer.subscription.updated','customer.subscription.deleted']);
  if(subscriptionEvents.has(eventType))return processStripeSubscriptionEvent(context,event,eventType);
  if(!['checkout.session.completed','checkout.session.async_payment_succeeded'].includes(eventType)){
    return json({ok:true,ignored:true,event:eventType},200);
  }

  const session=event?.data?.object||{};
  const reference=text(session.client_reference_id||session.metadata?.ovyx_reference,160);
  if(!reference)return json({ok:false,error:'Stripe Checkout Session has no OVYX payment reference.'},400);
  if(text(session.payment_status).toLowerCase()!=='paid'){
    return json({ok:true,ignored:true,reason:'payment_not_paid',reference},200);
  }

  const fb=await firebase();
  const paymentDoc=await fb.getFirestoreDocument(context.env,'payment_orders',reference);
  if(!paymentDoc)return json({ok:false,error:'OVYX payment order not found.'},404);
  const record=await fb.firestoreDocumentToJs(paymentDoc);
  const currency=text(record.currency,8).toUpperCase();
  const expectedAmount=Number(record.amount);
  const expectedMinor=Number(record.minorUnitAmount)||Math.round(expectedAmount*100);
  const metadata=session.metadata||{};
  if(text(record.provider)!=='stripe'||text(record.paymentMethod)!=='stripe'||currency!=='USD'){
    return json({ok:false,error:'Payment provider or currency does not match the stored OVYX order.'},409);
  }
  const expectedMode=record.productType==='subscription'?'subscription':'payment';
  if(text(session.mode)!==expectedMode||text(session.status)!=='complete'||
    text(session.client_reference_id)!==reference||text(metadata.ovyx_reference)!==reference||
    text(metadata.ovyx_uid)!==text(record.uid,160)||
    text(metadata.ovyx_product_type)!==text(record.productType,40)||
    text(metadata.ovyx_product_id)!==text(record.productId,80)||
    text(metadata.ovyx_tokens)!==String(Math.max(0,Number(record.tokens)||0))||
    text(session.currency,8).toUpperCase()!==currency||
    !Number.isFinite(expectedAmount)||expectedAmount<=0||!Number.isSafeInteger(expectedMinor)||expectedMinor<=0||
    Number(session.amount_total)!==expectedMinor){
    return json({ok:false,error:'Stripe Checkout Session does not match the stored OVYX order snapshot.'},409);
  }
  if(record.fulfillmentStatus==='fulfilled')return json({ok:true,alreadyFulfilled:true,reference},200);

  const verifiedEmail=text(record.email,320).toLowerCase();
  if(!verifiedEmail)return json({ok:false,error:'Payment order has no verified account email.'},409);
  const metadataEmail=text(session.customer_details?.email||session.customer_email,320).toLowerCase();
  if(metadataEmail&&metadataEmail!==verifiedEmail)return json({ok:false,error:'Stripe customer email does not match the OVYX account.'},409);

  const eventKey=`stripe:${reference}:${text(event.id,160)||text(session.id,160)||'checkout-completed'}`;
  const claim=await claimIdempotencyKey(context.env,eventKey,{
    uid:record.uid,
    operation:'payment.webhook.stripe',
    requestId:text(context.request.headers.get('CF-Ray'),160)||reference
  });
  if(claim?.replay===true)return json({ok:true,alreadyFulfilled:true,reference},200);
  if(claim?.inProgress===true)return json({ok:false,processing:true,reference},503);

  const userQuery=await (await import('../_lib/firebase-query.js')).findUserByExactEmail(context.env,verifiedEmail);
  if(text(userQuery?.data?.email).toLowerCase()!==verifiedEmail||text(userQuery?.uid,160)!==text(record.uid,160)){
    await releaseIdempotencyKey(context.env,eventKey).catch(()=>{});
    return json({ok:false,error:'Verified OVYX account does not match the Stripe payment order.'},409);
  }

  let product;
  if(record.productType==='subscription'){
    product={kind:'subscription',id:record.productId,tier:record.plan||record.productId,name:`OVYX ${String(record.plan||record.productId).toUpperCase()} Plan`,amount:expectedAmount,minorUnitAmount:expectedMinor,currency};
  }else{
    try{
      const catalogProduct=internationalProduct(record.productType,record.productId);
      product={...catalogProduct,amount:expectedAmount,minorUnitAmount:expectedMinor,currency};
      if(Number.isFinite(Number(record.tokens))&&Number(record.tokens)>0)product.tokens=Number(record.tokens);
    }catch(_){await releaseIdempotencyKey(context.env,eventKey).catch(()=>{});return json({ok:false,error:'Stored OVYX order product is invalid.'},409);}
  }

  const providerDetails={...session,id:text(session.payment_intent||session.id,160)};
  try{
    await fulfill(context.env,record,{uid:userQuery.uid},product,providerDetails);
    const latest=await fb.getFirestoreDocument(context.env,'payment_orders',reference);
    await fb.setFirestoreDocumentIfCurrent(context.env,'payment_orders',reference,{
      status:'success',
      fulfillmentStatus:'fulfilled',
      providerTransactionId:text(session.payment_intent||session.id,160),
      providerOrderNo:text(session.id,160),
      verifiedEmail,
      verifiedProvider:'stripe',
      fulfilledAt:new Date().toISOString(),
      updatedAt:new Date().toISOString()
    },latest?.updateTime);
    await completeIdempotencyKey(context.env,eventKey,{status:200,body:{ok:true,fulfilled:true,reference}});
    return json({ok:true,fulfilled:true,reference},200);
  }catch(error){
    await releaseIdempotencyKey(context.env,eventKey).catch(()=>{});
    const latest=await fb.getFirestoreDocument(context.env,'payment_orders',reference).catch(()=>null);
    await fb.setFirestoreDocumentIfCurrent(context.env,'payment_orders',reference,{
      fulfillmentStatus:'unfulfilled',
      fulfillmentError:text(error?.message||'Stripe fulfillment failed.',500),
      updatedAt:new Date().toISOString()
    },latest?.updateTime).catch(()=>{});
    throw error;
  }
}

module.exports={onRequest};
