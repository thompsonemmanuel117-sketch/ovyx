import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHmac, timingSafeEqual } from 'node:crypto';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';

const opay = fs.readFileSync(new URL('../functions/api/payments/opay-webhook.js', import.meta.url), 'utf8');
const paystack = fs.readFileSync(new URL('../functions/api/payments/paystack-webhook.js', import.meta.url), 'utf8');
const stripeWebhook = fs.readFileSync(new URL('../functions/api/payments/stripe-webhook.js', import.meta.url), 'utf8');
const stripeSource = fs.readFileSync(new URL('../functions/api/_lib/payments/stripe.js', import.meta.url), 'utf8');
const paystackSource = fs.readFileSync(new URL('../functions/api/_lib/payments/paystack.js', import.meta.url), 'utf8');
const idempotencySource = fs.readFileSync(new URL('../functions/api/_lib/payments/idempotency.js', import.meta.url), 'utf8');
const stripeModule = { exports: {} };
vm.runInNewContext(stripeSource, { module: stripeModule, exports: stripeModule.exports, crypto: webcrypto, TextEncoder, Uint8Array, Date, String, Number, Math, Array, Object }, { filename: 'stripe.js' });
const stripe = stripeModule.exports;
const paystackModule = { exports: {} };
vm.runInNewContext(paystackSource, {
  module: paystackModule,
  exports: paystackModule.exports,
  require: name => { if (name === 'node:crypto') return { timingSafeEqual }; throw new Error('Unexpected module: ' + name); },
  crypto: webcrypto,
  TextEncoder,
  Uint8Array,
  Buffer,
  Date,
  String,
  Number,
  Math,
  Array,
  Object,
  URLSearchParams
}, { filename: 'paystack.js' });
const paystackProvider = paystackModule.exports;


assert.match(opay, /timingSafeEqual\(supplied,expected\)/, 'OPay HMAC signatures must be compared in constant time.');
assert.match(opay, /!\/\^\[a-f0-9\]\{128\}\$\/\.test\(actual\)/, 'OPay signatures must be validated as fixed-length SHA3-512 hex.');
const opayFulfilled = opay.indexOf("if(record.fulfillmentStatus==='fulfilled')");
const opayClaim = opay.indexOf('const claim=await setFirestoreDocumentIfCurrent');
assert.ok(opayFulfilled >= 0 && opayClaim > opayFulfilled, 'Already-fulfilled OPay orders must return before changing the order back to processing.');
assert.match(opay, /fulfillmentStatus==='processing'.*alreadyProcessing/s, 'A recent OPay processing claim must prevent concurrent duplicate fulfillment.');
assert.match(opay, /5\*60\*1000/, 'A stale OPay processing claim must be recoverable after its bounded lease.');

assert.match(paystack, /constantTimeHexEqual\(signature,expected\)/, 'Paystack HMAC signatures must be compared in constant time without Node-only crypto dependencies.');
assert.match(idempotencySource, /async function claimIdempotencyKey\(/, 'Payment webhook routes must import an implemented atomic idempotency claim helper.');
assert.match(idempotencySource, /async function completeIdempotencyKey\(/, 'Payment webhook routes must import an implemented idempotency completion helper.');
assert.match(idempotencySource, /IDEMPOTENCY_LEASE_MS = 5 \* 60 \* 1000/, 'Abandoned payment claims must expire after a bounded recovery lease.');
assert.match(idempotencySource, /currentDocument\.updateTime/, 'Payment claim recovery must use Firestore compare-and-set to prevent concurrent reclaim.');
assert.match(idempotencySource, /async function releaseIdempotencyKey\(/, 'Failed payment events must be releasable for provider retries.');
assert.match(idempotencySource, /releaseIdempotencyKey,/, 'The failed-event recovery helper must be exported.');
assert.match(paystack, /releaseIdempotencyKey\(context\.env,eventKey\)/, 'Paystack must release failed and rejected claims for safe retries.');
assert.match(stripeWebhook, /releaseIdempotencyKey\(context\.env,eventKey\)/, 'Stripe must release failed and rejected claims for safe retries.');

assert.match(idempotencySource, /claimIdempotencyKey,\s*completeIdempotencyKey/, 'The webhook idempotency helpers must be exported to both provider routes.');
const paystackChargeHandler = paystack.slice(paystack.indexOf("if(eventType!=='charge.success')"));
const paystackFulfilled = paystackChargeHandler.indexOf("if(record.fulfillmentStatus==='fulfilled')");
const paystackClaim = paystackChargeHandler.indexOf('const claim=await claimIdempotencyKey');
assert.ok(paystackFulfilled >= 0 && paystackClaim > paystackFulfilled, 'Already-fulfilled Paystack orders must return before claiming a new event key.');
assert.doesNotMatch(paystack, /createHash\('sha256'\)\.update\(signature\)/, 'Webhook signature verification must not use ordinary string digest equality.');


assert.match(stripeWebhook, /verifyWebhookSignature\(raw,signature,webhookSecret\)/, 'Stripe webhook must validate the raw-body signature.');
assert.match(stripeWebhook, /checkout\.session\.async_payment_succeeded/, 'Stripe must handle delayed payment completion events.');
assert.match(stripeWebhook, /Number\(session\.amount_total\)!==expectedMinor/, 'Stripe webhook must match the exact stored minor-unit amount.');
assert.match(stripeWebhook, /metadata\.ovyx_uid/, 'Stripe webhook must bind the payment to the original authenticated account.');
assert.match(stripeWebhook, /claimIdempotencyKey/, 'Stripe webhook fulfillment must be idempotent.');
assert.match(stripeWebhook, /fulfillmentStatus==='fulfilled'/, 'Stripe must not credit an already-fulfilled order again.');

const stripeSecret = 'whsec_ovyx_test_secret';
const stripeRaw = JSON.stringify({ id: 'evt_ovyx_test', type: 'checkout.session.completed' });
const stripeTimestamp = Math.floor(Date.now() / 1000);
const stripeDigest = createHmac('sha256', stripeSecret).update(`${stripeTimestamp}.${stripeRaw}`).digest('hex');
assert.equal(await stripe.verifyWebhookSignature(stripeRaw, `t=${stripeTimestamp},v1=${stripeDigest}`, stripeSecret, stripeTimestamp), true,
  'Stripe webhook HMAC signatures must verify against the exact raw request body.');
assert.equal(await stripe.verifyWebhookSignature(stripeRaw + ' ', `t=${stripeTimestamp},v1=${stripeDigest}`, stripeSecret, stripeTimestamp), false,
  'Stripe webhook signatures must fail when the raw request body changes.');
assert.equal(await stripe.verifyWebhookSignature(stripeRaw, `t=${stripeTimestamp - 600},v1=${stripeDigest}`, stripeSecret, stripeTimestamp), false,
  'Stripe webhook signatures outside the replay window must be rejected.');
const paystackSecret = 'whsec_ovyx_test_secret';
const paystackTimestamp = Math.floor(Date.now() / 1000);
const paystackRaw = JSON.stringify({ id: 'evt_paystack_test', event: 'subscription.create' });
const paystackDigest = createHmac('sha512', paystackSecret).update(`${paystackTimestamp}.${paystackRaw}`).digest('hex');
assert.equal(await paystackProvider.verifyPaystackWebhookSignature(paystackRaw,
  `t=${paystackTimestamp},v1=whk_test:${paystackDigest}`, paystackSecret, paystackTimestamp), true,
  'Paystack timestamped signatures must verify against the exact raw request body.');
assert.equal(await paystackProvider.verifyPaystackWebhookSignature(paystackRaw + ' ',
  `t=${paystackTimestamp},v1=whk_test:${paystackDigest}`, paystackSecret, paystackTimestamp), false,
  'Paystack signatures must fail when the raw request body changes.');
assert.equal(await paystackProvider.verifyPaystackWebhookSignature(paystackRaw,
  `t=${paystackTimestamp - 600},v1=whk_test:${paystackDigest}`, paystackSecret, paystackTimestamp), false,
  'Paystack timestamped signatures outside the replay window must be rejected.');


console.log('OVYX payment webhook safety checks passed: OPay legacy verification, Paystack HMAC safety, Stripe raw-body HMAC/replay protection, account binding and idempotent fulfillment.');
