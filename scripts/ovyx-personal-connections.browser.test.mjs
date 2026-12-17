import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const baseURL = String(process.env.OVYX_E2E_BASE_URL || '').trim();
if (!baseURL) throw new Error('OVYX_E2E_BASE_URL must point to the local or deployed OVYX Pages app.');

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
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.addInitScript(() => {
      let session = {};
      try { session = JSON.parse(localStorage.getItem('ovyx.runtime.session.v4') || '{}'); } catch (_) {}
      localStorage.setItem('ovyx.runtime.route.v18', 'personal-connections');
      localStorage.setItem('ovyx.settings.last-view.v1', 'personal-connections');
      localStorage.setItem('ovyx.runtime.session.v4', JSON.stringify({ ...session, route: 'personal-connections' }));
    });

    const response = await page.goto(baseURL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    assert.ok(response && response.status() < 400, '[' + target.name + '] OVYX app did not load.');
    await page.waitForFunction(
      () => document.readyState === 'complete' && typeof window.Router?.go === 'function',
      null,
      { timeout: 45000 },
    );
    await page.waitForFunction(
      () => typeof window.__OVYX_BOOT_ROUTE === 'string'
        && window.KernelState?.activeView === window.__OVYX_BOOT_ROUTE,
      null,
      { timeout: 45000 },
    );
    await page.evaluate(() => window.Router.go('personal-connections'));
    await page.locator('#view-personal-connections').waitFor({ state: 'visible' });

    assert.equal(await page.locator('#app-sidebar [data-nav="personal-connections"]').count(), 1,
      '[' + target.name + '] Desktop sidebar must contain exactly one Personal Connections item.');
    assert.equal(await page.locator('#mobile-drawer [data-mobile-nav="personal-connections"]').count(), 1,
      '[' + target.name + '] Mobile drawer must contain exactly one Personal Connections item.');
    const desktopNav = page.locator('#app-sidebar [data-nav="personal-connections"]');
    assert.equal(await desktopNav.getAttribute('data-nav'), 'personal-connections',
      '[' + target.name + '] Desktop navigation must expose the Personal Connections route.');
    assert.equal(await desktopNav.evaluate(el => el.classList.contains('text-white')), true,
      '[' + target.name + '] The active project page must be highlighted in the desktop sidebar.');
    const mobileNav = page.locator('#mobile-drawer [data-mobile-nav="personal-connections"]');
    assert.match(await mobileNav.textContent(), /Personal Connections/);

    const pageRoot = page.locator('#view-personal-connections');
    await pageRoot.locator('.pc-hero').waitFor({ state: 'visible', timeout: 15000 });
    assert.match(await pageRoot.innerText(), /Your connections\. One secure home\./);
    const addConnection = pageRoot.locator('[data-pc-add]');
    await addConnection.waitFor({ state: 'visible' });
    await addConnection.click();
    await page.locator('.pc-overlay .pc-dialog[aria-label="Add a Personal Connection"]').waitFor({ state: 'visible' });
    await page.locator('.pc-overlay [data-pc-cancel]').click();
    await page.locator('.pc-overlay').waitFor({ state: 'detached' });

    const personalAction = pageRoot.locator('[data-ovyx-personal-ai-manager]');
    await personalAction.waitFor({ state: 'visible', timeout: 10000 });
    await personalAction.scrollIntoViewIfNeeded();
    const bounds = await personalAction.boundingBox();
    assert.ok(bounds && bounds.width >= 40 && bounds.height >= 36,
      '[' + target.name + '] Personal AI connection action must have a usable touch target.');
    const receivesTap = await page.evaluate(({ x, y }) => {
      const top = document.elementFromPoint(x, y);
      return !!top?.closest?.('[data-ovyx-personal-ai-manager]');
    }, { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 });
    assert.equal(receivesTap, true, '[' + target.name + '] Another element must not cover the Personal AI connection action.');

    assert.equal(await page.evaluate(() => window.__OVYX_CONNECT_CONTROL_CENTER_V1__ === true), true,
      '[' + target.name + '] The Personal Connections action runtime must be loaded.');
    await personalAction.click();
    const dialog = page.locator('.ovyx-connect-overlay .ovyx-connect-dialog[aria-label="Personal AI connection"]');
    await dialog.waitFor({ state: 'visible', timeout: 10000 });
    await dialog.locator('.note').waitFor({ state: 'visible', timeout: 10000 });
    assert.match(await dialog.locator('.note').textContent(), /Sign in to manage your Personal Connections/);
    await page.keyboard.press('Escape');
    await page.locator('.ovyx-connect-overlay').waitFor({ state: 'detached' });

    // The page is no longer a Settings category; leaving it must not leave a floating connection control.
    await page.evaluate(() => window.Router.go('settings'));
    await page.locator('#view-settings').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#view-settings [data-settings-nav="connections"]').count(), 0,
      '[' + target.name + '] Personal Connections must not remain in Settings navigation.');
    assert.equal(await page.locator('.ovyx-connect-cta').count(), 0,
      '[' + target.name + '] No floating connection CTA may remain over the app.');
    assert.deepEqual(pageErrors, [], '[' + target.name + '] Personal Connections interactions must not produce browser errors.');
    await context.close();
  }
  console.log('OVYX Personal Connections browser interactions passed on desktop and mobile: dedicated routing, both navigation surfaces, secure add flow, AI setup dialog, and no floating overlay.');
} finally {
  await browser.close();
}
