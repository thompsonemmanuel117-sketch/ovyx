import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = path => fs.readFileSync(new URL(path, import.meta.url), 'utf8');
const create = read('../functions/api/payments/create.js');
const paystack = read('../functions/api/_lib/payments/paystack.js');
const stripe = read('../functions/api/_lib/payments/stripe.js');
const refund = read('../functions/api/payments/refund.js');
const index = read('../index.html');
const mobileNav = read('../assets/ovyx-mobile-drawer-navigation.js');

assert.match(create, /!\['paystack','stripe'\]\.includes\(provider\)/,
  'New OVYX payment orders must only use Paystack or Stripe.');
assert.match(create, /PAYMENT_PROVIDER_RETIRED/,
  'New OPay checkouts must be explicitly rejected.');
assert.match(create, /provider==='paystack'&&currency!=='NGN'/,
  'Paystack must be restricted to Nigerian naira checkout.');
assert.match(create, /provider==='stripe'&&currency!=='USD'/,
  'Stripe must be restricted to international USD checkout.');
assert.doesNotMatch(create, /createCashierPayment/,
  'New orders must not create OPay cashier sessions.');
assert.match(create, /createStripeCheckoutSession/,
  'International payments must use server-created Stripe Checkout Sessions.');
assert.match(paystack, /currency:'NGN'/,
  'Paystack initialization must charge NGN.');
assert.match(create, /monthlyPlanCode\(env,product\.tier\)/, 'Paystack monthly subscriptions must use the configured recurring plan code.');
assert.match(stripe, /normalizedCurrency!=='usd'/,
  'Stripe Checkout must charge USD.');
assert.match(refund, /createPaystackRefund/, 'The refund workflow must support Paystack payments.');
assert.match(refund, /createStripeRefund/, 'The refund workflow must support Stripe payments.');
assert.match(refund, /paymentProvider==='stripe'/, 'Stripe refunds must be tied to the original Stripe PaymentIntent.');

assert.match(index, /id="view-token-boosters"/,
  'Token Boosters must have its own routed page.');
assert.match(index, /data-nav="token-boosters"/,
  'Desktop project navigation must expose Token Boosters.');
assert.match(index, /Paystack · Nigerian NGN/, 'Nigerian subscription checkout must identify Paystack.');
assert.match(index, /Stripe · Card/, 'International subscription checkout must identify Stripe.');
assert.match(index, /provider:paymentMethod==='opay'\?'paystack':'stripe'/, 'Subscription checkout must submit the correct provider to the server.');
assert.match(index, /provider=currency==='NGN'\?'paystack':'stripe'/, 'The hosted checkout route must map NGN to Paystack and USD to Stripe.');
assert.match(index, /data-mobile-nav="token-boosters"/,
  'Mobile project navigation must expose Token Boosters.');
assert.doesNotMatch(index, /data-settings-nav="boosters"|data-settings-panel="boosters"/,
  'Token Boosters must no longer be a Settings category or panel.');
assert.match(index, /ovyx-token-boosters-root/,
  'The dedicated Token Boosters page must mount the existing live balance surface.');
assert.match(mobileNav, /'token-boosters': 'token-boosters'/,
  'Mobile Token Boosters navigation must resolve to its page route.');

console.log('OVYX payment routing and Token Booster navigation tests passed.');
