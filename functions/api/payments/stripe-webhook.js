'use strict';

const { verifyWebhookSignature } = require('../_lib/payments/stripe.js');
const { internationalProduct } = require('../_lib/payments/catalog.js');
const { claimIdempotencyKey, completeIdempotencyKey, releaseIdempotencyKey } = require('../_lib/payments/idempotency.js');
const { fulfill } = require('./paystack-webhook.js');

function text(value,max=500){return String(value??'').trim().slice(0,max);}
function json(body,status=200){return new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}});}
async function firebase(){return import('../../_lib/firebase-admin.js');}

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
  if(claim?.inProgress===true)return json({ok:true,alreadyProcessing:true,reference},200);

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
