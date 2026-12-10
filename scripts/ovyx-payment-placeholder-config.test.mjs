import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function loadCommonJs(path, fetchImpl) {
  const module = { exports: {} };
  const source = fs.readFileSync(new URL(path, import.meta.url), 'utf8');
  vm.runInNewContext(source, {
    module,
    exports: module.exports,
    fetch: fetchImpl,
    crypto: globalThis.crypto,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    Array,
    Math,
    Number,
    String,
    Object,
    JSON,
    Error,
    Promise,
    encodeURIComponent,
    URLSearchParams,
  }, { filename: path });
  return module.exports;
}

let opayCalls = 0;
let opayRequest = null;
const opay = loadCommonJs('../functions/api/_lib/payments/opay-cashier.js', async (url, options) => {
  opayCalls += 1;
  opayRequest = { url, options };
  return { ok: true, status: 200, json: async () => ({ code: '00000', data: { cashierUrl: 'https://checkout.example.invalid/session', orderNo: 'order-1' } }) };
});

await assert.rejects(
  () => opay.createCashierPayment({
    OPAY_MERCHANT_ID: 'PENDING',
    OPAY_CASHIER_PUBLIC_KEY: 'PENDING',
    OPAY_CASHIER_SECRET_KEY: 'PENDING',
  }, { reference: 'ref-1', amount: 100, returnUrl: 'https://ovyx.example.invalid/return', callbackUrl: 'https://ovyx.example.invalid/callback', cancelUrl: 'https://ovyx.example.invalid/cancel', email: 'customer@example.invalid', uid: 'uid-1', customerName: 'Customer', productName: 'Plan', description: 'Test' }),
  error => error.code === 'OPAY_NOT_CONFIGURED',
  'OPay placeholder credentials must fail before any provider request.',
);
assert.equal(opayCalls, 0);

const checkout = await opay.createCashierPayment({
  OPAY_MERCHANT_ID: 'merchant-fixture',
  OPAY_PUBLIC_KEY: 'public-fixture',
  OPAY_SECRET_KEY: 'private-fixture',
}, { reference: 'ref-2', amount: 100, returnUrl: 'https://ovyx.example.invalid/return', callbackUrl: 'https://ovyx.example.invalid/callback', cancelUrl: 'https://ovyx.example.invalid/cancel', email: 'customer@example.invalid', uid: 'uid-2', customerName: 'Customer', productName: 'Plan', description: 'Test' });
assert.equal(checkout.cashierUrl, 'https://checkout.example.invalid/session');
assert.equal(opayCalls, 1, 'Legacy OPay aliases must remain usable.');
assert.equal(opayRequest.options.headers.MerchantId, 'merchant-fixture');

let paystackCalls = 0;
let paystackRequest = null;
const paystack = loadCommonJs('../functions/api/_lib/payments/paystack.js', async (url, options) => {
  paystackCalls += 1;
  paystackRequest = { url, options };
  return { ok: true, status: 200, json: async () => ({ status: true, data: { authorization_url: 'https://checkout.example.invalid/paystack', reference: 'ref-3' } }) };
});
await assert.rejects(
  () => paystack.initializePayment({ PAYSTACK_SECRET_KEY: 'CHANGE_ME' }, { reference: 'ref-3', amount: 3500, currency: 'NGN', email: 'customer@example.invalid', uid: 'uid-3' }),
  error => error.code === 'PAYSTACK_NOT_CONFIGURED',
  'Paystack placeholder credentials must fail before any provider request.',
);
assert.equal(paystackCalls, 0);
assert.throws(() => paystack.monthlyPlanCode({}, 'pro'), error => error.code === 'PAYSTACK_PLAN_NOT_CONFIGURED', 'Paystack subscriptions must fail closed when the monthly plan code is missing.');
assert.equal(paystack.monthlyPlanCode({ PAYSTACK_PRO_MONTHLY_PLAN_CODE: 'PLN_test_pro' }, 'pro'), 'PLN_test_pro');
const paystackCheckout = await paystack.initializePayment({ PAYSTACK_SECRET_KEY: 'sk_test_valid-fixture' }, { reference: 'ref-4', amount: 3500, currency: 'NGN', email: 'customer@example.invalid', uid: 'uid-4', planCode: 'PLN_test_pro' });
assert.equal(paystackCalls, 1, 'A syntactically valid test-mode key must not be mistaken for a placeholder.');
assert.equal(paystackCheckout.currency, 'NGN');
assert.equal(JSON.parse(paystackRequest.options.body).currency, 'NGN', 'Nigerian Paystack checkout must be initialized in NGN.');
assert.equal(JSON.parse(paystackRequest.options.body).plan, 'PLN_test_pro', 'Paystack subscription checkout must attach its configured monthly plan code.');
assert.equal('channels' in JSON.parse(paystackRequest.options.body), false, 'Paystack must use the merchant-enabled local payment methods instead of forcing cards only.');

let stripeCalls = 0;
let stripeRequest = null;
const stripe = loadCommonJs('../functions/api/_lib/payments/stripe.js', async (url, options) => {
  stripeCalls += 1;
  stripeRequest = { url, options };
  return { ok: true, status: 200, json: async () => ({ id: 'cs_test_ovyx', url: 'https://checkout.stripe.com/c/pay/cs_test_ovyx' }) };
});
await assert.rejects(
  () => stripe.createCheckoutSession({ STRIPE_SECRET_KEY: 'PENDING', STRIPE_WEBHOOK_SECRET: 'whsec_fixture' }, { reference: 'ref-5', amount: 2.99, currency: 'USD', email: 'customer@example.invalid', uid: 'uid-5', productType: 'token_booster', productId: 'starter' }),
  error => error.code === 'STRIPE_NOT_CONFIGURED',
  'Stripe placeholder credentials must fail before any provider request.',
);
assert.equal(stripeCalls, 0);
const stripeCheckout = await stripe.createCheckoutSession({ STRIPE_SECRET_KEY: 'sk_test_valid-fixture', STRIPE_WEBHOOK_SECRET: 'whsec_test_fixture' }, { reference: 'ref-6', amount: 2.99, currency: 'USD', email: 'customer@example.invalid', uid: 'uid-6', productName: 'Starter Booster', productType: 'token_booster', productId: 'starter', tokens: 100000, successUrl: 'https://ovyx.example.invalid/success', cancelUrl: 'https://ovyx.example.invalid/cancel' });
assert.equal(stripeCalls, 1);
assert.equal(stripeCheckout.id, 'cs_test_ovyx');
assert.equal(stripeCheckout.currency, 'USD');
const stripeParams = new URLSearchParams(stripeRequest.options.body);
assert.equal(stripeParams.get('line_items[0][price_data][unit_amount]'), '299');
assert.equal(stripeParams.get('metadata[ovyx_reference]'), 'ref-6');
assert.equal(stripeParams.get('payment_intent_data[metadata][ovyx_uid]'), 'uid-6');

const stripeSubscriptionCheckout = await stripe.createCheckoutSession({ STRIPE_SECRET_KEY: 'sk_test_valid-fixture', STRIPE_WEBHOOK_SECRET: 'whsec_test_fixture' }, { reference: 'ref-monthly', amount: 20, currency: 'USD', email: 'monthly@example.invalid', uid: 'uid-monthly', productName: 'OVYX Pro', description: 'Monthly OVYX Pro subscription', productType: 'subscription', productId: 'pro', successUrl: 'https://ovyx.example.invalid/success', cancelUrl: 'https://ovyx.example.invalid/cancel' });
assert.equal(stripeSubscriptionCheckout.id, 'cs_test_ovyx');
const stripeSubscriptionParams = new URLSearchParams(stripeRequest.options.body);
assert.equal(stripeSubscriptionParams.get('mode'), 'subscription', 'OVYX monthly plans must use Stripe recurring Checkout, not one-time payment mode.');
assert.equal(stripeSubscriptionParams.get('line_items[0][price_data][recurring][interval]'), 'month', 'OVYX subscriptions must renew every month.');
assert.equal(stripeSubscriptionParams.get('subscription_data[metadata][ovyx_uid]'), 'uid-monthly', 'Stripe subscription metadata must preserve the authenticated OVYX account.');
assert.equal(stripeSubscriptionParams.get('subscription_data[metadata][ovyx_product_id]'), 'pro');
assert.equal(stripeSubscriptionParams.has('payment_intent_data[metadata][ovyx_uid]'), false, 'Subscription Checkout must not attach one-time PaymentIntent metadata.');

console.log('OVYX payment configuration tests passed: placeholders fail closed, legacy OPay adapter remains available for old orders, Paystack initializes NGN and Stripe creates secure USD Checkout Sessions.');
