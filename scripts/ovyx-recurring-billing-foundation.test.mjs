import assert from 'node:assert/strict';
import fs from 'node:fs';
import { determineTierForPayment, normalizePaymentEvent } from '../functions/_lib/subscription.js';

const read = path => fs.readFileSync(new URL(path, import.meta.url), 'utf8');
const stripe = read('../functions/api/_lib/payments/stripe.js');
const paystack = read('../functions/api/_lib/payments/paystack.js');
const create = read('../functions/api/payments/create.js');
const stripeWebhook = read('../functions/api/payments/stripe-webhook.js');
const paystackWebhook = read('../functions/api/payments/paystack-webhook.js');
const subscriptionService = read('../functions/_lib/subscription.js');

assert.match(stripe, /mode:text\(productType,40\)==='subscription'\?'subscription':'payment'/,
  'Stripe plan checkout must use subscription mode while one-time purchases remain payment mode.');
assert.match(stripe, /price_data\]\[recurring\]\[interval\].*month/,
  'Stripe subscription prices must recur monthly.');
assert.match(stripe, /subscription_data\[metadata\]\[/,
  'Stripe subscriptions must retain OVYX account and plan metadata.');
assert.match(paystack, /function monthlyPlanCode\(env,tier\)/,
  'Paystack must resolve a real provider plan code for each OVYX tier.');
assert.match(paystack, /PAYSTACK_\$\{normalized\.toUpperCase\(\)\}_MONTHLY_PLAN_CODE/,
  'Paystack recurring plan configuration must be tier-specific.');
assert.match(paystack, /\.\.\.\(planCode\?\{plan:String\(planCode\)\}:\{\}\)/,
  'Paystack initialization must attach the configured plan to the first transaction.');
assert.match(create, /monthlyPlanCode\(env,product\.tier\)/,
  'The authenticated payment route must require the configured Paystack monthly plan.');
assert.match(stripe, /async function retrieveSubscription\(/, 'Stripe subscription webhooks must retrieve the canonical provider subscription.');
assert.match(stripeWebhook, /invoice\.paid/, 'Stripe must process successful recurring invoices.');
assert.match(stripeWebhook, /invoice\.payment_failed/, 'Stripe must process failed recurring invoices.');
assert.match(stripeWebhook, /customer\.subscription\.updated/, 'Stripe must process subscription state updates.');
assert.match(stripeWebhook, /customer\.subscription\.deleted/, 'Stripe must process subscription deletion and expiry.');
assert.match(stripeWebhook, /expiresAt:periodEnd/, 'Stripe access expiry must follow the verified provider billing period.');
assert.match(paystackWebhook, /subscription\.not_renew.*expiresAt/s, 'Paystack non-renewal must preserve access until the provider next billing date.');
assert.match(stripeWebhook, /applySubscriptionEvent/, 'Stripe lifecycle events must use OVYX subscription state management.');
assert.match(stripeWebhook, /stripeSubscriptionId/, 'Stripe lifecycle events must bind to the original verified subscription ID.');
assert.match(stripeWebhook, /stripeCustomerId/, 'Stripe lifecycle events must also bind the canonical Stripe customer to the OVYX account.');
assert.match(paystackWebhook, /subscription\.plan\?\.plan_code/, 'Paystack recurring charges must match the canonical verified subscription plan code.');
assert.match(paystackWebhook, /transaction\.authorization\?\.signature/, 'Paystack recurring charges must use the authorization attached to the verified subscription.');
assert.match(paystackWebhook, /transaction\.customer\?\.customer_code/, 'Paystack recurring charges must match the verified customer code.');

assert.match(paystack, /async function retrieveSubscription\(/, 'Paystack lifecycle events must retrieve the canonical provider subscription.');
assert.match(paystack, /verifyPaystackWebhookSignature/, 'Paystack must support timestamped webhook signing secrets.');
assert.match(paystackWebhook, /subscription\.create/, 'Paystack must bind newly created subscriptions to verified OVYX accounts.');
assert.match(paystackWebhook, /proCode===maxCode/, 'Paystack must reject one plan code being reused for both paid tiers.');
assert.match(paystackWebhook, /waiting for its verified initial OVYX payment/, 'Paystack subscription creation must not bind a subscription before the first OVYX payment is verified.');
assert.match(paystackWebhook, /expiresAt:new Date\(nextPayment\)/, 'Paystack initial subscription activation must use the provider next billing date.');
assert.match(paystackWebhook, /invoice\.payment_failed/, 'Paystack must process failed recurring invoices.');
assert.match(paystackWebhook, /subscription\.not_renew/, 'Paystack must preserve access while a subscription is non-renewing.');
assert.match(paystackWebhook, /subscription\.disable/, 'Paystack must expire access when a subscription is disabled.');
const paystackLifecycleSection = paystackWebhook.slice(
  paystackWebhook.indexOf('async function processPaystackLifecycleEvent'),
  paystackWebhook.indexOf('async function processPaystackRecurringCharge')
);
assert.doesNotMatch(paystackLifecycleSection, /\btransaction\./, 'Paystack subscription state events must not reference a charge transaction that is absent from their payload.');

assert.match(paystackWebhook, /processPaystackRecurringCharge/, 'Paystack recurring successful charges must renew the subscription without a one-time order.');
assert.match(stripeWebhook, /processing:true,[^}]+\},503/, 'Stripe must return a retryable response while a duplicate event is still processing.');
assert.match(paystackWebhook, /processing:true,[^}]+\},503/, 'Paystack must return a retryable response while a duplicate event is still processing.');
assert.match(paystackWebhook, /subscriptionAmountMinor/, 'Paystack subscription renewals must compare the exact stored minor-unit amount.');
assert.match(subscriptionService, /case 'subscription_renewed'/, 'Provider renewals must map through the shared OVYX subscription state machine.');
assert.match(subscriptionService, /case 'past_due'/, 'Failed provider invoices must map to the shared past-due state.');
assert.match(subscriptionService, /case 'canceled'/, 'Provider non-renewal must map to the shared canceled state.');
assert.match(subscriptionService, /case 'expired'/, 'Confirmed provider expiry must map to the shared expired state.');
assert.match(subscriptionService, /case 'refunded'/, 'Refunds must retain the existing terminal downgrade state.');
assert.equal(determineTierForPayment('PRO'), 'pro', 'The shared subscription service must normalize the paid PRO tier.');
assert.equal(determineTierForPayment('MAX'), 'max', 'The shared subscription service must normalize the paid MAX tier.');
assert.throws(() => determineTierForPayment('free'), /PRO or MAX/, 'Free must never be accepted as a paid subscription tier.');
const normalizedRenewal = normalizePaymentEvent({
  provider: 'stripe', eventType: 'subscription_renewed', uid: 'u'.repeat(28),
  email: 'billing@example.com', tier: 'pro', transactionId: 'in_test_renewal',
  reference: 'OVYX-TEST-RENEWAL', amountMinor: 1200, currency: 'USD', notifyId: 'evt_test_renewal'
});
assert.equal(normalizedRenewal.provider, 'stripe');
assert.equal(normalizedRenewal.eventType, 'subscription_renewed');
assert.equal(normalizedRenewal.tier, 'pro');
assert.equal(normalizedRenewal.amountMinor, 1200);
assert.equal(normalizedRenewal.currency, 'USD');



console.log('OVYX recurring billing foundation tests passed.');
