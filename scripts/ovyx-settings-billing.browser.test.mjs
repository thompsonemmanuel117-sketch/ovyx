import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { installOwnerBrowserApiFixtures } from './ovyx-owner-browser-api-fixtures.mjs';

const baseURL = String(process.env.OVYX_E2E_BASE_URL || '').trim();
if (!baseURL) throw new Error('OVYX_E2E_BASE_URL must point to the local OVYX Pages app.');

async function waitFor(predicate, label, timeoutMs = 15000) {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('Timed out waiting for ' + label + '.');
    await new Promise(resolve => setTimeout(resolve, 50));
  }
}

async function waitForRouteRestore(page) {
  await page.waitForFunction(
    () => document.readyState === 'complete'
      && typeof window.__OVYX_BOOT_ROUTE === 'string'
      && window.KernelState?.activeView === window.__OVYX_BOOT_ROUTE,
    null,
    { timeout: 45000 },
  );
}

const browser = await chromium.launch({ headless: true });
try {
  for (const target of [
    { name: 'desktop', viewport: { width: 1280, height: 900 } },
    { name: 'mobile', viewport: { width: 390, height: 844 } },
  ]) {
    const context = await browser.newContext({ viewport: target.viewport });
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    const pageErrors = [];
    const requests = [];
    page.on('pageerror', error => {
      if (/billing|usage|Settings|quota/i.test(error.message)) pageErrors.push(error.message);
    });
    await page.addInitScript(() => {
      let session = {};
      try { session = JSON.parse(localStorage.getItem('ovyx.runtime.session.v4') || '{}'); } catch (_) {}
      localStorage.setItem('ovyx.runtime.route.v18', 'settings');
      localStorage.setItem('ovyx.settings.last-view.v1', 'settings');
      localStorage.setItem('ovyx.runtime.session.v4', JSON.stringify({ ...session, route: 'settings' }));
    });
    await installOwnerBrowserApiFixtures(page, {
      initialUser: {
        uid: 'billing-account-a',
        email: 'billing-a@example.test',
        token: 'billing-token-a',
      },
    });

    let holdBillingA = true;
    let releaseBillingA;
    const billingAGate = new Promise(resolve => { releaseBillingA = resolve; });
    let holdUsageA = false;
    let releaseUsageA;
    let usageAGate = Promise.resolve();
    const accountFrom = request => {
      const authorization = request.headers()['authorization'] || '';
      return authorization === 'Bearer billing-token-a' ? 'A'
        : authorization === 'Bearer billing-token-b' ? 'B' : 'unknown';
    };
    let pendingUsageRequests = 0;
    let lastUsageRequestAt = Date.now();
    const respond = async (route, path, hold) => {
      const request = route.request();
      const account = accountFrom(request);
      const isUsageRequest = path === '/api/tokens/balance';
      requests.push({ path, account, method: request.method() });
      if (isUsageRequest) { pendingUsageRequests += 1; lastUsageRequestAt = Date.now(); }
      try {
        if (hold) await hold();
        let body;
        if (path === '/api/payments/status') {
          body = { ok: true, subscription: { planTier: account === 'A' ? 'free' : 'pro', status: 'active' }, serverAuthoritative: true };
        } else if (path === '/api/payments/history') {
          body = { ok: true, payments: [{ reference: 'payment-account-' + account, plan: account === 'A' ? 'free' : 'pro', amount: account === 'A' ? 0 : 20, currency: 'USD', status: 'success', createdAt: '2026-12-01T12:00:00.000Z' }], checkedAt: new Date().toISOString() };
        } else {
          body = {
            ok: true,
            plan: account === 'A' ? 'free' : 'pro',
            monthlyLimit: account === 'A' ? 50000 : 2000,
            current_monthly_tokens: account === 'A' ? 0 : 1800,
            daily_prompts_allowance: account === 'A' ? 0 : 12,
            boosterTokens: account === 'A' ? 0 : 300,
            checkedAt: new Date().toISOString(),
          };
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          headers: { 'cache-control': 'no-store' },
          body: JSON.stringify(body),
        });
      } finally {
        if (isUsageRequest) { pendingUsageRequests = Math.max(0, pendingUsageRequests - 1); lastUsageRequestAt = Date.now(); }
      }
    };
    await page.route('**/api/payments/status', route => respond(route, '/api/payments/status', accountFrom(route.request()) === 'A' ? () => billingAGate : null));
    await page.route('**/api/payments/history', route => respond(route, '/api/payments/history', accountFrom(route.request()) === 'A' ? () => billingAGate : null));
    await page.route('**/api/tokens/balance', route => {
      const account = accountFrom(route.request());
      if (account === 'A' && holdBillingA) return respond(route, '/api/tokens/balance', () => billingAGate);
      if (account === 'A' && holdUsageA) return respond(route, '/api/tokens/balance', () => usageAGate);
      return respond(route, '/api/tokens/balance');
    });

    const response = await page.goto(baseURL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    assert.ok(response && response.status() < 400, '[' + target.name + '] OVYX app failed to load.');
    await page.waitForFunction(
      () => typeof window.Router?.go === 'function'
        && typeof window.OVYXSettings?.show === 'function'
        && typeof window.OVYXBilling?.refresh === 'function',
      null,
      { timeout: 45000 },
    );
    await waitForRouteRestore(page);
    await page.locator('#view-settings').waitFor({ state: 'visible', timeout: 15000 });

    // Account A starts a Billing refresh. Hold all three responses while switching
    // accounts so the older request cannot win the race.
    await page.evaluate(() => window.OVYXSettings.show('plan'));
    await page.waitForFunction(() => document.querySelector('[data-settings-panel="plan"] #ovyx-billing-live-root'), null, { timeout: 15000 });
    await page.waitForFunction(() => document.querySelector('#ovyx-billing-status')?.textContent.includes('Checking your authenticated billing records'), null, { timeout: 15000 });
    await waitFor(() => requests.filter(item => item.account === 'A').length >= 3, '[' + target.name + '] Account A Billing requests');
    assert.equal(requests.filter(item => item.account === 'A' && item.path.startsWith('/api/payments/')).length, 2,
      '[' + target.name + '] Account A must start both subscription and payment-history requests.');

    await page.evaluate(() => {
      window.__setOVYXBrowserAuthUser({
        uid: 'billing-account-b',
        email: 'billing-b@example.test',
        token: 'billing-token-b',
      });
      window.dispatchEvent(new CustomEvent('firebase-auth-state-ready',{detail:{user:window.firebase?.auth?.()?.currentUser||null}}));
    });
    await waitFor(() => requests.filter(item => item.account === 'B'
      && ['/api/payments/status', '/api/payments/history', '/api/tokens/balance'].includes(item.path)).length >= 3,
      '[' + target.name + '] Account B Billing requests');
    await page.waitForFunction(() => document.querySelector('#ovyx-billing-status')?.textContent.includes('Server data checked at'), null, { timeout: 15000 });
    let billing = await page.evaluate(() => ({
      tier: document.querySelector('[data-settings-panel="plan"] #ovyx-billing-live-root .ovyx-tier-badge')?.textContent?.trim() || '',
      history: document.querySelector('[data-settings-panel="plan"] #ovyx-billing-live-root .ovyx-billing-history')?.innerText || '',
      usage: document.querySelector('#ovyx-billing-server-used')?.textContent?.trim() || '',
      status: document.querySelector('#ovyx-billing-status')?.textContent || '',
    }));
    assert.match(billing.tier, /PRO PLAN/i, '[' + target.name + '] Billing must load Account B plan. Actual billing state: ' + JSON.stringify({ billing, state: await page.evaluate(() => window.OVYXBilling.state()) }));
    assert.match(billing.history, /payment-account-B/, '[' + target.name + '] Billing must show Account B payment history.');
    assert.equal(billing.usage, '200', '[' + target.name + '] Billing must show Account B token usage.');
    assert.doesNotMatch(billing.history, /payment-account-A/, '[' + target.name + '] Account A payment history must not appear in Account B.');

    releaseBillingA();
    holdBillingA = false;
    await page.waitForTimeout(150);
    billing = await page.evaluate(() => ({
      tier: document.querySelector('[data-settings-panel="plan"] #ovyx-billing-live-root .ovyx-tier-badge')?.textContent?.trim() || '',
      history: document.querySelector('[data-settings-panel="plan"] #ovyx-billing-live-root .ovyx-billing-history')?.innerText || '',
    }));
    assert.match(billing.tier, /PRO PLAN/i, '[' + target.name + '] Late Account A subscription response must not overwrite Account B.');
    assert.match(billing.history, /payment-account-B/, '[' + target.name + '] Late Account A history must not overwrite Account B.');
    assert.doesNotMatch(billing.history, /payment-account-A/);

    // Sign-out must clear the account-only billing values rather than leave
    // the previous user's plan or payment references visible.
    await page.evaluate(() => {
      window.__setOVYXBrowserAuthUser(null);
      window.dispatchEvent(new CustomEvent('firebase-auth-state-ready',{detail:{user:window.firebase?.auth?.()?.currentUser||null}}));
    });
    await page.waitForFunction(() => document.querySelector('#ovyx-billing-status')?.textContent.includes('Sign in to load subscription status'), null, { timeout: 10000 });
    billing = await page.evaluate(() => {
      const liveBilling = document.querySelector('[data-settings-panel="plan"] #ovyx-billing-live-root');
      return {
        tier: liveBilling?.querySelector('.ovyx-tier-badge')?.textContent?.trim() || '',
        history: liveBilling?.querySelector('.ovyx-billing-history')?.innerText || '',
      };
    });
    assert.match(billing.tier, /UNVERIFIED PLAN/i);
    assert.doesNotMatch(billing.history, /payment-account-B|payment-account-A/);

    // AI Usage has its own late-response guard. Hold Account A's quota request,
    // switch to B, then release A and confirm the visible balance remains B's.
    await page.evaluate(() => {
      window.__setOVYXBrowserAuthUser({
        uid: 'billing-account-a',
        email: 'billing-a@example.test',
        token: 'billing-token-a',
      });
      window.dispatchEvent(new CustomEvent('firebase-auth-state-ready',{detail:{user:window.firebase?.auth?.()?.currentUser||null}}));
    });
    await page.waitForFunction(() => document.querySelector('#ovyx-billing-status')?.textContent.includes('Server data checked at'), null, { timeout: 15000 });
    holdUsageA = true;
    usageAGate = new Promise(resolve => { releaseUsageA = resolve; });
    const beforeUsageRequests = requests.length;
    await page.evaluate(() => window.OVYXSettings.show('usage'));
    await waitFor(() => requests.slice(beforeUsageRequests).some(item => item.path === '/api/tokens/balance' && item.account === 'A'), '[' + target.name + '] Account A Usage request');
    await page.evaluate(() => {
      window.__setOVYXBrowserAuthUser({
        uid: 'billing-account-b',
        email: 'billing-b@example.test',
        token: 'billing-token-b',
      });
      window.dispatchEvent(new CustomEvent('firebase-auth-state-ready',{detail:{user:window.firebase?.auth?.()?.currentUser||null}}));
    });
    await waitFor(() => requests.slice(beforeUsageRequests).some(item => item.path === '/api/tokens/balance' && item.account === 'B'), '[' + target.name + '] Account B Usage request');
    const usageMeter = page.locator('[data-settings-panel="usage"]:visible #set-token-meter').first();
    try {
      await page.waitForFunction(() => {
        const visibleUsageText = () => {
          const meters = Array.from(document.querySelectorAll('[data-settings-panel="usage"] #set-token-meter'));
          const meter = meters.find(node => {
            for (let current = node; current && current.nodeType === 1; current = current.parentElement) {
              const style = getComputedStyle(current);
              if (current.hidden || current.getAttribute('aria-hidden') === 'true' || style.display === 'none' || style.visibility === 'hidden') return false;
            }
            return node.getClientRects().length > 0;
          });
          return meter?.textContent || '';
        };
        const text = visibleUsageText();
        return /200 used \/ 2,000|1,800\s*\/\s*2,000\s*left/i.test(text);
      }, null, { timeout: 15000 });
    } catch (error) {
      const diagnostic = await page.evaluate(() => ({
        settingsCurrent: window.OVYXSettings?.current || '',
        currentUid: window.firebase?.auth?.()?.currentUser?.uid || '',
        meterText: document.getElementById('set-token-meter')?.textContent || '',
        meterTitle: document.getElementById('set-token-meter')?.title || '',
        usagePanelCount: document.querySelectorAll('[data-settings-panel="usage"]').length,
        usagePanelVisible: !!document.querySelector('[data-settings-panel="usage"]')?.getClientRects().length,
        usagePanelText: document.querySelector('[data-settings-panel="usage"]')?.innerText?.slice(0, 700) || '',
      }));
      throw new Error('Account B Usage did not render its verified quota: ' + JSON.stringify({ diagnostic, recentRequests: requests.slice(beforeUsageRequests) }) + '; ' + error.message);
    }
    if (releaseUsageA) releaseUsageA();
    holdUsageA = false;
    // Wait until every Account A/B quota response has actually completed and
    // no delayed auth-refresh request is still entering the fixture. Otherwise
    // the test can read the brief Loading state between two valid Account B
    // refreshes and mistake that transient state for a stale Account A write.
    await waitFor(() => pendingUsageRequests === 0 && Date.now() - lastUsageRequestAt >= 200,
      '[' + target.name + '] all account quota responses to settle', 15000);
    const finalUsageText = await page.evaluate(() => {
      const meters = Array.from(document.querySelectorAll('[data-settings-panel="usage"] #set-token-meter'));
      const meter = meters.find(node => {
        for (let current = node; current && current.nodeType === 1; current = current.parentElement) {
          const style = getComputedStyle(current);
          if (current.hidden || current.getAttribute('aria-hidden') === 'true' || style.display === 'none' || style.visibility === 'hidden') return false;
        }
        return node.getClientRects().length > 0;
      });
      return meter?.textContent || '';
    });
    // The Usage panel may present the same server balance as either used
    // tokens (200 / 2,000) or remaining tokens (1,800 / 2,000 left).
    // Both represent Account B's fixture balance; Account A's 50,000-token
    // allowance must never reappear after its delayed response is released.
    assert.ok(
      /200 used \/ 2,000|1,800\s*\/\s*2,000\s*left/i.test(finalUsageText),
      '[' + target.name + '] Late Account A quota response must not overwrite Account B usage. Actual: ' + finalUsageText
    );

    await page.evaluate(() => {
      window.__setOVYXBrowserAuthUser(null);
      window.dispatchEvent(new CustomEvent('firebase-auth-state-ready',{detail:{user:window.firebase?.auth?.()?.currentUser||null}}));
    });
    await page.waitForFunction(() => document.getElementById('set-token-meter')?.textContent.includes('Sign in to load usage'), null, { timeout: 10000 });
    // The Token Boosters panel uses its own balance reader. Verify it also
    // ignores a delayed response after an account switch and clears on sign-out.
    holdUsageA = false;
    let holdBoosterA = true;
    let releaseBoosterA;
    const boosterAGate = new Promise(resolve => { releaseBoosterA = resolve; });
    await page.route('**/api/tokens/balance', async route => {
      const account = accountFrom(route.request());
      if (account === 'A' && holdBoosterA) {
        requests.push({ path: '/api/tokens/balance', account, method: route.request().method(), source: 'booster' });
        await boosterAGate;
        return route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          headers: { 'cache-control': 'no-store' },
          body: JSON.stringify({ ok: true, boosterTokens: 111, baseRemaining: 1000 }),
        });
      }
      if (account === 'B') {
        requests.push({ path: '/api/tokens/balance', account, method: route.request().method(), source: 'booster' });
        return route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          headers: { 'cache-control': 'no-store' },
          body: JSON.stringify({ ok: true, boosterTokens: 333, baseRemaining: 1800 }),
        });
      }
      return route.fallback();
    });
    await page.evaluate(() => {
      window.__setOVYXBrowserAuthUser({
        uid: 'billing-account-a',
        email: 'billing-a@example.test',
        token: 'billing-token-a',
      });
      window.dispatchEvent(new CustomEvent('firebase-auth-state-ready',{detail:{user:window.firebase?.auth?.()?.currentUser||null}}));
    });
    await page.evaluate(() => window.Router.go('token-boosters'));
    const boosterPage = page.locator('#view-token-boosters');
    await boosterPage.waitFor({ state: 'visible' });
    assert.equal(await page.locator('#view-settings [data-settings-panel="boosters"]').count(), 0,
      '[' + target.name + '] Token Boosters must no longer exist inside Settings.');
    assert.equal(await page.locator('#view-settings [data-settings-nav="boosters"]').count(), 0,
      '[' + target.name + '] Token Boosters must no longer appear in Settings navigation.');
    const compactBuyBar = boosterPage.locator('[data-ovyx-v86-booster-buybar]');
    await compactBuyBar.waitFor({ state: 'visible' });
    assert.equal(await compactBuyBar.locator('button').innerText(), 'Buy Token Booster',
      '[' + target.name + '] the dedicated Token Boosters page must retain its compact purchase action.');
    await compactBuyBar.locator('button').click();
    const boosterModal = page.locator('#ovyx-v65-booster-modal');
    await boosterModal.waitFor({ state: 'visible' });
    assert.equal(await boosterModal.locator('[data-pack]').count(), 3,
      '[' + target.name + '] Starter, Builder and Studio options must remain available in the secure checkout modal.');
    await boosterModal.locator('[data-currency]').selectOption('NGN');
    assert.equal(await boosterModal.locator('[data-provider]').inputValue(), 'paystack',
      '[' + target.name + '] Nigerian checkout must route to Paystack.');
    await boosterModal.locator('[data-currency]').selectOption('USD');
    assert.equal(await boosterModal.locator('[data-provider]').inputValue(), 'stripe',
      '[' + target.name + '] international checkout must route to Stripe.');
    await boosterModal.locator('[data-close]').click();
    await boosterModal.waitFor({ state: 'hidden' });
    const boosterBalance = page.locator('#ovyx-v65-booster-balance');
    await boosterBalance.waitFor({ state: 'visible' });
    await waitFor(() => requests.some(item => item.source === 'booster' && item.account === 'A'),
      '[' + target.name + '] Account A Booster balance request');
    await page.evaluate(() => {
      window.__setOVYXBrowserAuthUser({
        uid: 'billing-account-b',
        email: 'billing-b@example.test',
        token: 'billing-token-b',
      });
      window.dispatchEvent(new CustomEvent('firebase-auth-state-ready',{detail:{user:window.firebase?.auth?.()?.currentUser||null}}));
    });
    await waitFor(() => requests.some(item => item.source === 'booster' && item.account === 'B'),
      '[' + target.name + '] Account B Booster balance request');
    await page.waitForFunction(() => document.getElementById('ovyx-v65-booster-balance')?.textContent.includes('333 extra tokens'), null, { timeout: 15000 });
    releaseBoosterA();
    holdBoosterA = false;
    await page.waitForTimeout(150);
    assert.match(await boosterBalance.innerText(), /333 extra tokens/,
      '[' + target.name + '] Late Account A Booster response must not overwrite Account B.');

    await page.evaluate(() => {
      window.__setOVYXBrowserAuthUser(null);
      window.dispatchEvent(new CustomEvent('firebase-auth-state-ready',{detail:{user:window.firebase?.auth?.()?.currentUser||null}}));
    });
    await page.waitForFunction(() => document.getElementById('ovyx-v65-booster-balance')?.textContent.includes('Sign in to see your balance'), null, { timeout: 10000 });
    assert.deepEqual(pageErrors, [], '[' + target.name + '] Billing, Usage and Token Booster account switching must not throw browser errors.');
    await context.close();
  }
  console.log('OVYX Billing and Usage account-isolation browser tests passed on desktop and mobile: late responses cannot cross Firebase accounts, auth changes refresh on the correct event target, and sign-out clears private billing/usage values.');
} finally {
  await browser.close();
}
