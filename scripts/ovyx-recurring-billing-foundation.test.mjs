import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = path => fs.readFileSync(new URL(path, import.meta.url), 'utf8');
const stripe = read('../functions/api/_lib/payments/stripe.js');
const paystack = read('../functions/api/_lib/payments/paystack.js');
const create = read('../functions/api/payments/create.js');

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

console.log('OVYX recurring billing foundation tests passed.');
