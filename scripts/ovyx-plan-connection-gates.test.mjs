import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { QUOTA_PLANS } from '../functions/_lib/token-quota.js';
import { buildAvailableCapabilities, buildPaidCapabilities } from '../functions/api/entitlements.js';
import { resolveConnectionTier, UNIVERSAL_CONNECTION_LIMITS } from '../functions/api/settings/connections.js';

assert.deepEqual(
  Object.fromEntries(Object.entries(QUOTA_PLANS).map(([tier, row]) => [tier, { monthly: row.monthly, daily: row.daily }])),
  { free: { monthly: 50000, daily: 4 }, pro: { monthly: 500000, daily: 20 }, max: { monthly: 5000000, daily: 100 } },
  'The server quota defaults must match the published plan rules'
);
const now = Date.UTC(2026, 0, 1);
assert.equal(resolveConnectionTier({ planTier: 'pro', planTierState: 'active', expiresAt: Date.UTC(2027, 0, 1) }, 'member@example.test', now), 'pro');
assert.equal(resolveConnectionTier({ planTier: 'max', planTierState: 'trialing', expiresAt: '2027-01-01T00:00:00.000Z' }, 'member@example.test', now), 'max');
assert.equal(resolveConnectionTier({ planTier: 'pro', planTierState: 'active', expiresAt: Date.UTC(2025, 0, 1) }, 'member@example.test', now), 'free');
assert.equal(resolveConnectionTier({ planTier: 'max', planTierState: 'canceled', expiresAt: Date.UTC(2027, 0, 1) }, 'member@example.test', now), 'free');
assert.equal(resolveConnectionTier({ planTier: 'max', planTierState: '', expiresAt: Date.UTC(2027, 0, 1) }, 'member@example.test', now), 'free');
assert.equal(resolveConnectionTier({}, 'ovyxsupportteam@gmail.com', now), 'max');
assert.deepEqual(UNIVERSAL_CONNECTION_LIMITS, { free: 3, pro: 5, max: Infinity });
const expectedAvailableCapabilities = {
  webStudio: true,
  advancedWebStudio: true,
  appStudio: true,
  gameStudio: true,
  aiGeneration: true,
  github: true,
  cloudflareDeploy: true,
  teamWorkspace: true,
  templates: true
};
assert.deepEqual(buildAvailableCapabilities(), expectedAvailableCapabilities);
assert.deepEqual(buildPaidCapabilities('pro'), expectedAvailableCapabilities);
assert.deepEqual(buildPaidCapabilities('max'), expectedAvailableCapabilities);

const entitlements = readFileSync(new URL('../functions/api/entitlements.js', import.meta.url), 'utf8');
assert.match(entitlements, /const capabilities = buildAvailableCapabilities\(\)/);
assert.doesNotMatch(entitlements, /capabilities = applyPlanFeatures\(/);
assert.doesNotMatch(entitlements, /capabilities = applyGlobalGating\(/);
assert.doesNotMatch(entitlements, /capabilities = applyFeatureRules\(/);
const publicPlans = readFileSync(new URL('../functions/api/plans.js', import.meta.url), 'utf8');
assert.match(publicPlans, /free: AVAILABLE_FEATURES,[\s\S]*?pro: AVAILABLE_FEATURES,[\s\S]*?max: AVAILABLE_FEATURES/);
assert.match(publicPlans, /const gating = \{\}/);
assert.match(publicPlans, /planFeaturesManaged: false/);
const ownerControls = readFileSync(new URL('../assets/ovyx-admin-controls.js', import.meta.url), 'utf8');
const planControls = ownerControls.slice(ownerControls.indexOf('function mountPlanControls()'), ownerControls.indexOf('function mountBrainControls()'));
assert.doesNotMatch(planControls, /Included features per paid plan|Global feature gates|const gateRows|defaultGates|checkbox\.type = 'checkbox'/);
assert.match(planControls, /monthly AI token allowances and daily prompt limits/);
const planAdmin = readFileSync(new URL('../functions/api/admin/plans/update.js', import.meta.url), 'utf8');
assert.match(planAdmin, /const planFeatures=\{pro:AVAILABLE_FEATURES,max:AVAILABLE_FEATURES\}/);
assert.match(planAdmin, /const gating=\{\}/);
assert.match(planAdmin, /planFeaturesManaged:false/);
console.log('OVYX plan quota and open feature availability tests passed.');

const planBoardOrder = readFileSync(new URL('../assets/ovyx-plan-board-order.js', import.meta.url), 'utf8');
new vm.Script(planBoardOrder, { filename: 'ovyx-plan-board-order.js' });
assert.match(planBoardOrder, /const ORDER = \['free', 'pro', 'max'\]/);
assert.match(planBoardOrder, /document\.getElementById\('view-pricing'\)/);
assert.match(planBoardOrder, /ancestor\.insertBefore\(fragment, marker\)/);
assert.match(planBoardOrder, /data-plan-tier/);
console.log('OVYX pricing board order is Free, Pro, Max without changing server entitlements.');
const appHtml = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const freeCard = appHtml.indexOf('<article class="ovyx-v31-plan-card free">');
const proCard = appHtml.indexOf('<article class="ovyx-v31-plan-card pro">');
const maxCard = appHtml.indexOf('<article class="ovyx-v31-plan-card max">');
assert.ok(freeCard >= 0 && freeCard < proCard && proCard < maxCard, 'Plan markup must remain Free Trial, Pro, Max.');
assert.ok(appHtml.includes('.ovyx-v31-plan-card.free{order:0}.ovyx-v31-plan-card.pro{order:1}.ovyx-v31-plan-card.max{order:2}'), 'Mobile plan ordering must preserve Free Trial before Pro and Max.');
assert.ok(!appHtml.includes('.ovyx-v31-plan-card.pro{order:-1}'), 'Pro must never be forced ahead of Free Trial on mobile.');
assert.ok(appHtml.includes("['BILLING & USAGE',['plan','usage']]"), 'Settings Plan and AI Usage must remain grouped under Billing & Usage.');
assert.ok(appHtml.includes('data-nav="sharing"') && appHtml.includes('data-nav="token-boosters"'), 'Token Boosters must be placed directly below Sharing in project navigation.');
assert.ok(!appHtml.includes("['BILLING & USAGE',['plan','usage','boosters']]"), 'Token Boosters must not remain in the Settings Billing group.');
console.log('OVYX mobile plan order and Settings billing navigation regressions passed.');

