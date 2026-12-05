import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const baseURL = String(process.env.OVYX_E2E_BASE_URL || '').trim();
if (!baseURL) throw new Error('OVYX_E2E_BASE_URL must point to the local OVYX Pages app.');

async function waitForRouteRestore(page) {
  // The late V25 controller reapplies the stored route at load/pageshow. Do not
  // issue a test navigation until that boot restoration has finished.
  await page.waitForFunction(
    () => document.readyState === 'complete'
      && typeof window.__OVYX_BOOT_ROUTE === 'string'
      && window.KernelState?.activeView === window.__OVYX_BOOT_ROUTE,
    null,
    { timeout: 45000 },
  );
  await page.waitForTimeout(120);
  await page.waitForFunction(
    () => typeof window.__OVYX_BOOT_ROUTE === 'string'
      && window.KernelState?.activeView === window.__OVYX_BOOT_ROUTE,
    null,
    { timeout: 10000 },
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
    page.setDefaultTimeout(12000);
    const pageErrors = [];
    page.on('pageerror', error => {
      if (/Settings|profile|notification|OVYXSettings/i.test(error.message)) pageErrors.push(error.message);
    });

    await page.addInitScript(() => {
      // Keep the shell's persisted route aligned with this Settings-only test.
      // Late V25/session restoration otherwise can legitimately reapply Home
      // after Router.go('settings'), leaving the page hidden on mobile.
      let session = {};
      try { session = JSON.parse(localStorage.getItem('ovyx.runtime.session.v4') || '{}'); } catch (_) {}
      localStorage.setItem('ovyx.runtime.route.v18', 'settings');
      localStorage.setItem('ovyx.settings.last-view.v1', 'settings');
      localStorage.setItem('ovyx.runtime.session.v4', JSON.stringify({ ...session, route: 'settings' }));
    });

    console.log('[settings-account] ' + target.name + ': loading app');
    const response = await page.goto(baseURL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    console.log('[settings-account] ' + target.name + ': app loaded');
    assert.ok(response && response.status() < 400, '[' + target.name + '] OVYX app failed to load.');
    await page.waitForFunction(
      () => typeof window.Router?.go === 'function' && typeof window.OVYXSettings?.show === 'function',
      null,
      { timeout: 45000 },
    );
    await waitForRouteRestore(page);
    console.log('[settings-account] ' + target.name + ': route restored');
    await page.evaluate(() => window.Router.go('settings'));
    // On mobile the shell can finish applying the route after the router call
    // returns. Wait for the actual Settings surface, then assert route state.
    await page.locator('#view-settings').waitFor({ state: 'visible', timeout: 30000 });
    await page.waitForFunction(
      () => String(window.KernelState?.activeView || '').replace(/^view-/, '') === 'settings',
      null,
      { timeout: 30000 },
    );

    const identity = await page.evaluate(() => {
      const user = {
        uid: 'settings-browser-test-user',
        email: 'settings-browser-test@example.test',
        displayName: 'Initial Display Name',
        updateProfileCalls: 0,
        async getIdToken() { return 'settings-browser-test-token'; },
        async updateProfile(patch) {
          this.updateProfileCalls += 1;
          if (patch?.displayName) this.displayName = patch.displayName;
        },
      };
      window.__settingsBrowserTestState = { currentUser: user };
      const firebaseStub = window.firebase || {};
      const fakeAuth = () => ({
        get currentUser() { return window.__settingsBrowserTestState.currentUser; },
      });
      try {
        Object.defineProperty(firebaseStub, 'auth', {
          configurable: true, enumerable: true, writable: true, value: fakeAuth,
        });
      } catch (_) {
        firebaseStub.auth = fakeAuth;
      }
      try {
        Object.defineProperty(window, 'firebase', {
          configurable: true, enumerable: true, writable: true, value: firebaseStub,
        });
      } catch (_) {
        window.firebase = firebaseStub;
      }
      window.__settingsBrowserTestUser = user;
      return window.firebase?.auth?.().currentUser?.uid || '';
    });
    assert.equal(identity, 'settings-browser-test-user',
      '[' + target.name + '] test fixture must install an authenticated identity before the Settings checks.');

    // Profile API is mocked. Test one failed save followed by one successful retry.
    let failNextProfileSave = true;
    let holdNextProfileSave = false;
    let releaseHeldProfileSave = null;
    let profileSaveArrivedResolve = null;
    const profileSaveArrived = new Promise(resolve => { profileSaveArrivedResolve = resolve; });
    const profilePuts = [];
    let profileSaveAttempts = 0;
    await page.route('**/api/settings/profile', async route => {
      const request = route.request();
      if (request.method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true,
            profile: { displayName: 'Server Initial Name', workspaceName: 'Server Initial Workspace' },
            updatedAt: '2026-10-15T00:00:00.000Z',
          }),
        });
        return;
      }
      const requestHeaders = await request.allHeaders();
      const body = request.postDataJSON();
      profileSaveAttempts += 1;
      profilePuts.push({ method: request.method(), headers: requestHeaders, body });
      if (holdNextProfileSave) {
        holdNextProfileSave = false;
        profileSaveArrivedResolve();
        await new Promise(resolve => { releaseHeldProfileSave = resolve; });
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true, profile: body.profile, updatedAt: '2026-10-15T22:02:00.000Z',
            authority: 'SERVER', scope: 'account',
          }),
        });
        return;
      }
      if (failNextProfileSave) {
        failNextProfileSave = false;
        await route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ ok: false, message: 'Simulated profile service failure.' }),
        });
      } else if (profileSaveAttempts === 2) {
        // A successful HTTP status without the endpoint's explicit account
        // authority contract must not be treated as a confirmed profile save.
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ok: true, profile: body.profile, updatedAt: '2026-10-15T22:00:00.000Z' }),
        });
      } else {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true, profile: body.profile, updatedAt: '2026-10-15T22:00:00.000Z',
            authority: 'SERVER', scope: 'account',
          }),
        });
      }
    });

    const profileGet = page.waitForResponse(r =>
      r.url().includes('/api/settings/profile') && r.request().method() === 'GET');
    await page.evaluate(() => window.OVYXSettings.show('profile'));
    await profileGet;
    const profilePanel = page.locator('[data-settings-panel="profile"]');
    const displayName = profilePanel.locator('#set-profile-name, #set-profile-name-legacy').first();
    const workspaceName = profilePanel.locator('#set-workspace-name, #set-workspace-name-legacy').first();
    await displayName.waitFor({ state: 'visible' });
    await workspaceName.waitFor({ state: 'visible' });
    const profileSave = profilePanel.locator('#profile-save-action, [data-save-profile]').first();
    await profileSave.waitFor({ state: 'visible' });

    await displayName.fill('Stage Two Browser Name');
    await workspaceName.fill('Stage Two Browser Workspace');
    await profileSave.click({ noWaitAfter: true });
    console.log('[settings-account] ' + target.name + ': first profile save clicked');
    await page.waitForFunction(
      () => document.getElementById('ovyx-profile-server-status')?.textContent
        ?.includes('Your profile was not saved. Please try again.'),
      null,
      { timeout: 12000 },
    );
    assert.equal(profilePuts.length, 1, '[' + target.name + '] failed Profile Save must send exactly one PUT.');
    assert.equal(profilePuts[0].method, 'PUT');
    assert.equal(profilePuts[0].headers.authorization, 'Bearer settings-browser-test-token');
    assert.deepEqual(profilePuts[0].body.profile, {
      displayName: 'Stage Two Browser Name',
      workspaceName: 'Stage Two Browser Workspace',
    });
    assert.equal(await page.evaluate(() => window.__settingsBrowserTestUser.updateProfileCalls), 0,
      '[' + target.name + '] Firebase displayName must not change before server success.');
    await page.waitForFunction(
      () => !document.querySelector('#profile-save-action, [data-settings-panel="profile"] [data-save-profile]')?.disabled,
    );

    await profileSave.click({ noWaitAfter: true });
    console.log('[settings-account] ' + target.name + ': unconfirmed profile save clicked');
    await page.waitForFunction(
      () => document.getElementById('ovyx-profile-server-status')?.textContent
        ?.includes('Your profile was not saved. Please try again.'),
      null,
      { timeout: 12000 },
    );
    assert.equal(profilePuts.length, 2);
    assert.equal(await page.evaluate(() => window.__settingsBrowserTestUser.updateProfileCalls), 0,
      '[' + target.name + '] an unconfirmed HTTP 200 must not update Firebase profile.');
    await page.waitForFunction(
      () => !document.querySelector('#profile-save-action, [data-settings-panel="profile"] [data-save-profile]')?.disabled,
    );

    await profileSave.click({ noWaitAfter: true });
    console.log('[settings-account] ' + target.name + ': confirmed profile retry clicked');
    await page.waitForFunction(
      () => document.getElementById('ovyx-profile-server-status')?.textContent
        ?.includes('Profile saved to your OVYX account. Last updated'),
      null,
      { timeout: 12000 },
    );
    await page.waitForFunction(
      () => !document.querySelector('#profile-save-action, [data-settings-panel="profile"] [data-save-profile]')?.disabled,
    );
    assert.equal(profilePuts.length, 3, '[' + target.name + '] one account PUT is allowed per Profile Save click.');
    assert.equal(await page.evaluate(() => window.__settingsBrowserTestUser.updateProfileCalls), 1,
      '[' + target.name + '] older local-only Profile listener must not fire alongside server-backed save.');
    const profileMirror = await page.evaluate(
      () => JSON.parse(localStorage.getItem('ovyx.profile.v2.user.settings-browser-test-user') || '{}'),
    );
    assert.equal(profileMirror.name, 'Stage Two Browser Name');
    assert.equal(profileMirror.workspace, 'Stage Two Browser Workspace');

    // A profile save that finishes after an account switch must remain scoped
    // to the account that initiated it. Hold the server response to reproduce
    // the auth-transition race deterministically on desktop and mobile.
    await displayName.fill('Previous Account Saved Name');
    await workspaceName.fill('Previous Account Saved Workspace');
    await page.evaluate(() => {
      const heading = document.getElementById('profile-name-heading');
      if (heading) heading.textContent = 'Active Account B';
      const active = {
        uid: 'settings-browser-test-user-b',
        email: 'settings-browser-test-b@example.test',
        displayName: 'Active Account B',
        updateProfileCalls: 0,
        async getIdToken() { return 'settings-browser-test-token-b'; },
        async updateProfile() { this.updateProfileCalls += 1; },
      };
      window.__settingsBrowserTestState.currentUser = active;
      window.__settingsBrowserTestUserB = active;
    });
    // Restore account A just long enough to initiate its save, then switch to B
    // while the account-A response is deliberately held.
    await page.evaluate(() => { window.__settingsBrowserTestState.currentUser = window.__settingsBrowserTestUser; });
    holdNextProfileSave = true;
    await profileSave.click({ noWaitAfter: true });
    await profileSaveArrived;
    assert.equal(profilePuts.length, 4, '[' + target.name + '] delayed profile save must issue one request.');
    assert.equal(profilePuts[3].headers.authorization, 'Bearer settings-browser-test-token',
      '[' + target.name + '] delayed save must use the initiating account token.');
    await page.evaluate(() => {
      window.__settingsBrowserTestState.currentUser = window.__settingsBrowserTestUserB;
      const heading = document.getElementById('profile-name-heading');
      if (heading) heading.textContent = 'Active Account B';
    });
    releaseHeldProfileSave();
    await page.waitForFunction(
      () => document.getElementById('ovyx-profile-server-status')?.textContent
        ?.includes('Profile was saved to the previous account. The active account was not changed.'),
      null,
      { timeout: 12000 },
    );
    const profileIsolation = await page.evaluate(() => ({
      previousAccountCache: JSON.parse(localStorage.getItem('ovyx.profile.v2.user.settings-browser-test-user') || '{}'),
      activeAccountCache: localStorage.getItem('ovyx.profile.v2.user.settings-browser-test-user-b'),
      previousUpdateCalls: window.__settingsBrowserTestUser.updateProfileCalls,
      activeDisplayName: window.__settingsBrowserTestUserB.displayName,
      activeUpdateCalls: window.__settingsBrowserTestUserB.updateProfileCalls,
      heading: document.getElementById('profile-name-heading')?.textContent || '',
    }));
    assert.equal(profileIsolation.previousAccountCache.name, 'Previous Account Saved Name',
      '[' + target.name + '] completed save must update only the initiating account cache.');
    assert.equal(profileIsolation.previousAccountCache.workspace, 'Previous Account Saved Workspace');
    assert.equal(profileIsolation.activeAccountCache, null,
      '[' + target.name + '] previous account response must not create the active account cache.');
    assert.equal(profileIsolation.previousUpdateCalls, 1,
      '[' + target.name + '] delayed save must not perform a second Firebase displayName update after the account switch.');
    assert.equal(profileIsolation.activeDisplayName, 'Active Account B',
      '[' + target.name + '] previous account response must not update the active Firebase profile.');
    assert.equal(profileIsolation.activeUpdateCalls, 0);
    console.log('[settings-account] ' + target.name + ': delayed Profile response stayed isolated to its initiating account.');
    assert.equal(profileIsolation.heading, 'Active Account B',
      '[' + target.name + '] previous account response must not repaint the active account UI.');

    // Return to the fixture account for the notification account-persistence checks.
    await page.evaluate(() => { window.__settingsBrowserTestState.currentUser = window.__settingsBrowserTestUser; });

    // Notification switches must be drafts until Save; failed Save must not update local mirror.
    const notificationDefaults = {
      projectActivity: true,
      generationCompleted: true,
      deploymentStatus: true,
      connectionFailures: true,
      aiUsageWarnings: true,
      billing: true,
      emailProductUpdates: true,
      emailSecurityAlerts: true,
    };
    let failNextNotificationSave = true;
    let notificationSaveAttempts = 0;
    const notificationPuts = [];
    await page.route('**/api/settings/preferences', async route => {
      const request = route.request();
      if (request.method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true, notifications: notificationDefaults, updatedAt: '2026-10-15T00:00:00.000Z',
          }),
        });
        return;
      }
      const requestHeaders = await request.allHeaders();
      const body = request.postDataJSON();
      notificationSaveAttempts += 1;
      notificationPuts.push({ method: request.method(), headers: requestHeaders, body });
      if (failNextNotificationSave) {
        failNextNotificationSave = false;
        await route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ ok: false, message: 'Simulated notification service failure.' }),
        });
      } else if (notificationSaveAttempts === 2) {
        // HTTP 200 alone is not the account-persistence confirmation contract.
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ok: true, notifications: body.notifications, updatedAt: '2026-10-15T22:01:00.000Z' }),
        });
      } else {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true, notifications: body.notifications, updatedAt: '2026-10-15T22:01:00.000Z',
            authority: 'SERVER', scope: 'account',
          }),
        });
      }
    });

    const preferencesGet = page.waitForResponse(r =>
      r.url().includes('/api/settings/preferences') && r.request().method() === 'GET');
    await page.evaluate(() => window.OVYXSettings.show('notifications'));
    await preferencesGet;
    const notificationsPanel = page.locator('[data-settings-panel="notifications"]');
    const activityToggle = notificationsPanel.locator('[data-notify="projectActivity"]');
    await activityToggle.waitFor({ state: 'visible' });
    assert.equal(await activityToggle.getAttribute('aria-checked'), 'true');

    const preferencesKey = 'ovyx.notifications.v1.user.settings-browser-test-user';
    await activityToggle.click();
    assert.equal(await activityToggle.getAttribute('aria-checked'), 'false');
    assert.equal(notificationPuts.length, 0,
      '[' + target.name + '] toggling a preference must not issue a PUT before Save.');
    const savedBeforeFail = await page.evaluate(key => JSON.parse(localStorage.getItem(key) || '{}'), preferencesKey);
    assert.equal(savedBeforeFail.projectActivity, true);

    const savePreferences = notificationsPanel.locator('#notify-save');
    await savePreferences.click({ noWaitAfter: true });
    console.log('[settings-account] ' + target.name + ': notification save clicked');
    await page.waitForFunction(
      () => {
        const visiblePanel = Array.from(document.querySelectorAll('[data-settings-panel="notifications"]')).find(node => node.getClientRects().length > 0
          && getComputedStyle(node).visibility !== 'hidden' && getComputedStyle(node).display !== 'none');
        return visiblePanel?.querySelector('#ovyx-notification-server-status')?.textContent
          ?.includes('Your notification preferences could not be saved. Please try again.');
      },
      null,
      { timeout: 12000 },
    );
    assert.equal(notificationPuts.length, 1, '[' + target.name + '] failed Notification Save must issue one PUT.');
    assert.equal(notificationPuts[0].headers.authorization, 'Bearer settings-browser-test-token');
    assert.equal(notificationPuts[0].body.notifications.projectActivity, false);
    const savedAfterFail = await page.evaluate(key => JSON.parse(localStorage.getItem(key) || '{}'), preferencesKey);
    assert.equal(savedAfterFail.projectActivity, true,
      '[' + target.name + '] failed Save must not persist an unsaved draft.');
    await page.waitForFunction(() => !document.getElementById('notify-save')?.disabled);

    await savePreferences.click({ noWaitAfter: true });
    console.log('[settings-account] ' + target.name + ': unconfirmed notification save clicked');
    await page.waitForFunction(
      () => {
        const visiblePanel = Array.from(document.querySelectorAll('[data-settings-panel="notifications"]')).find(node => node.getClientRects().length > 0
          && getComputedStyle(node).visibility !== 'hidden' && getComputedStyle(node).display !== 'none');
        return visiblePanel?.querySelector('#ovyx-notification-server-status')?.textContent
          ?.includes('Your notification preferences could not be saved. Please try again.');
      },
      null,
      { timeout: 12000 },
    );
    assert.equal(notificationPuts.length, 2);
    const savedAfterUnconfirmed = await page.evaluate(key => JSON.parse(localStorage.getItem(key) || '{}'), preferencesKey);
    assert.equal(savedAfterUnconfirmed.projectActivity, true,
      '[' + target.name + '] unconfirmed HTTP 200 must not update the local notification mirror.');
    await page.waitForFunction(() => !document.getElementById('notify-save')?.disabled);

    await savePreferences.click({ noWaitAfter: true });
    console.log('[settings-account] ' + target.name + ': notification retry clicked');
    await page.waitForFunction(
      () => {
        const visiblePanel = Array.from(document.querySelectorAll('[data-settings-panel="notifications"]')).find(node => node.getClientRects().length > 0
          && getComputedStyle(node).visibility !== 'hidden' && getComputedStyle(node).display !== 'none');
        return visiblePanel?.querySelector('#ovyx-notification-server-status')?.textContent
          ?.includes('Your notification preferences have been saved. Email notifications will be available when delivery is enabled.');
      },
      null,
      { timeout: 12000 },
    );
    await page.waitForFunction(() => !document.getElementById('notify-save')?.disabled);
    assert.equal(notificationPuts.length, 3, '[' + target.name + '] confirmed retry must add one PUT.');
    assert.equal(notificationPuts[2].body.notifications.projectActivity, false);
    const savedAfterSuccess = await page.evaluate(key => JSON.parse(localStorage.getItem(key) || '{}'), preferencesKey);
    assert.equal(savedAfterSuccess.projectActivity, false);

    const resetPreferences = notificationsPanel.locator('#notify-reset');
    const resetResponse = page.waitForResponse(response => {
      const request = response.request();
      if (!response.url().includes('/api/settings/preferences') || request.method() !== 'PUT') return false;
      try { return request.postDataJSON()?.notifications?.projectActivity === true; }
      catch (_) { return false; }
    }, { timeout: 12000 });
    // Reset is a server-backed button, not a navigation control. Do not make
    // Playwright wait for an unrelated scheduled navigation after the click;
    // wait for the actual authenticated PUT and its confirmed UI result.
    await resetPreferences.click({ noWaitAfter: true });
    await resetResponse;
    console.log('[settings-account] ' + target.name + ': reset response received');
    // The authenticated PUT is the server-side completion signal. Verify
    // the resulting status through Playwright's locator polling instead of
    // evaluating a diagnostic snapshot during the async click handler; this
    // keeps the browser test focused on user-visible behavior and avoids
    // blocking the account regression shard on a nonessential page.evaluate.
    try {
      await page.locator('[data-settings-panel="notifications"]:visible #ovyx-notification-server-status').waitFor({ state: 'visible', timeout: 12000 });
    } catch (error) {
      const diagnostic = await page.evaluate(() => ({
        url: location.href,
        readyState: document.readyState,
        activeView: window.KernelState?.activeView || null,
        panels: Array.from(document.querySelectorAll('[data-settings-panel="notifications"]')).map((node, index) => ({
          index,
          connected: node.isConnected,
          rects: node.getClientRects().length,
          display: getComputedStyle(node).display,
          visibility: getComputedStyle(node).visibility,
          opacity: getComputedStyle(node).opacity,
          save: node.querySelector('#notify-save')?.outerHTML || null,
          reset: node.querySelector('#notify-reset')?.outerHTML || null,
          status: node.querySelector('#ovyx-notification-server-status')?.outerHTML || null,
          html: node.outerHTML.slice(0, 5000),
        })),
        statusNodes: Array.from(document.querySelectorAll('#ovyx-notification-server-status')).map(node => ({
          parentPanel: !!node.closest('[data-settings-panel="notifications"]'),
          connected: node.isConnected,
          rects: node.getClientRects().length,
          display: getComputedStyle(node).display,
          visibility: getComputedStyle(node).visibility,
          text: node.textContent,
        })),
      })).catch(e => ({ diagnosticError: String(e) }));
      console.log('[settings-account] ' + target.name + ': reset status diagnostic ' + JSON.stringify(diagnostic));
      throw error;
    }
    await page.waitForFunction(
      () => {
        const visiblePanel = Array.from(document.querySelectorAll('[data-settings-panel="notifications"]')).find(node => node.getClientRects().length > 0
          && getComputedStyle(node).visibility !== 'hidden' && getComputedStyle(node).display !== 'none');
        return visiblePanel?.querySelector('#ovyx-notification-server-status')?.textContent
          ?.includes('Your notification preferences have been saved. Email notifications will be available when delivery is enabled.');
      },
      null,
      { timeout: 12000 },
    );
    await page.waitForFunction(
      () => !document.querySelector('[data-settings-panel="notifications"] #notify-reset')?.disabled,
    );
    assert.equal(notificationPuts.length, 4, '[' + target.name + '] Reset must issue one PUT.');
    assert.deepEqual(notificationPuts[3].body.notifications, notificationDefaults);
    const savedAfterReset = await page.evaluate(key => JSON.parse(localStorage.getItem(key) || '{}'), preferencesKey);
    assert.deepEqual(savedAfterReset, notificationDefaults);
    assert.match(await page.locator('[data-settings-panel="notifications"]:visible #ovyx-notification-server-status').innerText(),
      /Email notifications will be available when delivery is enabled/i);

    assert.deepEqual(pageErrors, [], '[' + target.name + '] Profile and Notifications must not throw Settings errors.');
    await context.close();
    console.log('[settings-account] ' + target.name + ': context closed');
  }
  console.log('OVYX Profile and Notifications browser tests passed on desktop and mobile: authenticated single-write Profile saves, failed-save retry, draft-only notification switches, failed-save preservation, server-confirmed retry, Reset defaults, and truthful email-delivery copy.');
} finally {
  await browser.close();
}
