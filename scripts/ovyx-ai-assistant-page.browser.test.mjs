import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { installOwnerBrowserApiFixtures } from './ovyx-owner-browser-api-fixtures.mjs';

const baseURL = String(process.env.OVYX_E2E_BASE_URL || '').trim();
if (!baseURL) throw new Error('OVYX_E2E_BASE_URL must point to the local OVYX Pages app.');

async function waitForRouteRestore(page) {
  await page.waitForFunction(
    () => document.readyState === 'complete'
      && typeof window.__OVYX_BOOT_ROUTE === 'string'
      && String(window.KernelState?.activeView || '').replace(/^view-/, '') === String(window.__OVYX_BOOT_ROUTE || '').replace(/^view-/, ''),
    null,
    { timeout: 45000 },
  );
  await page.waitForTimeout(120);
  await page.waitForFunction(
    () => typeof window.__OVYX_BOOT_ROUTE === 'string'
      && String(window.KernelState?.activeView || '').replace(/^view-/, '') === String(window.__OVYX_BOOT_ROUTE || '').replace(/^view-/, ''),
    null,
    { timeout: 10000 },
  );
}

const browser = await chromium.launch({ headless: true, args: ['--disable-dev-shm-usage'] });
try {
  for (const target of [
    { name: 'desktop', viewport: { width: 1280, height: 900 } },
    { name: 'mobile', viewport: { width: 390, height: 844 } },
  ]) {
    const page = await browser.newPage({ viewport: target.viewport });
    page.setDefaultTimeout(20000);
    await installOwnerBrowserApiFixtures(page, {
      initialUser: {
        uid: 'ovyx-ai-assistant-page-user',
        email: 'assistant-page@example.test',
        token: 'ovyx-ai-assistant-page-token',
      },
    });

    const errors = [];
    page.on('pageerror', error => {
      if (/ovyx-ai-assistant-page|WorkspaceBrainBot|view-ai-assistant/i.test(error.message + ' ' + (error.stack || ''))) errors.push(error.message);
    });

    const response = await page.goto(baseURL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    assert.ok(response && response.status() < 400, `[${target.name}] OVYX shell did not load.`);

    await page.waitForFunction(() =>
      window.WorkspaceBrainBot?.__ovyxNativeOpen === true &&
      window.WorkspaceBrainBot?.__OVYX_AI_ASSISTANT_PAGE_WRAPPED === true &&
      document.getElementById('view-ai-assistant'),
      null,
      { timeout: 60000 },
    );

    await waitForRouteRestore(page);
    if (target.name === 'desktop') {
      await page.evaluate(() => (window.OVYXRouteAuthority?.go || window.Router.go)('projects'));
      await page.waitForFunction(
        () => String(window.KernelState?.activeView || '').replace(/^view-/, '') === 'projects',
        null,
        { timeout: 60000, polling: 250 },
      );
      await page.locator('#desktop-ai-assistant').click();
    } else {
      // The mobile account-drawer entry is exercised by the Assistant
      // navigation regression. Here, enter through the routed public shell
      // API so this test isolates full-page mobile layout and composer geometry.
      await page.evaluate(() => (window.OVYXRouteAuthority?.go || window.Router.go)('ai-assistant'));
    }

    await page.waitForFunction(
      () => String(window.KernelState?.activeView || '').replace(/^view-/, '') === 'ai-assistant',
      null,
      { timeout: 30000, polling: 250 },
    );
    await page.waitForFunction(() =>
      document.getElementById('kernel-brain-bot-panel')?.parentElement?.id === 'view-ai-assistant',
      null,
      { timeout: 30000 },
    );
    const surface = page.locator('#view-ai-assistant');
    const panel = page.locator('#kernel-brain-bot-panel');
    await surface.waitFor({ state: 'visible' });
    await panel.waitFor({ state: 'visible' });

    const geometry = await page.evaluate(() => {
      const surface = document.getElementById('view-ai-assistant');
      const panel = document.getElementById('kernel-brain-bot-panel');
      const s = surface.getBoundingClientRect();
      const p = panel.getBoundingClientRect();
      const routerViewport = document.getElementById('view-router-viewport');
      const v = routerViewport.getBoundingClientRect();
      const footer = panel.lastElementChild?.getBoundingClientRect();
      const dock = document.getElementById('ovyx-v52-bottom-bar');
      return {
        route: window.KernelState?.activeView,
        panelParent: panel.parentElement?.id,
        panelPosition: getComputedStyle(panel).position,
        routerDisplay: getComputedStyle(routerViewport).display,
        router: { y: Math.round(v.y), height: Math.round(v.height), bottom: Math.round(v.bottom) },
        surface: { x: Math.round(s.x), y: Math.round(s.y), width: Math.round(s.width), height: Math.round(s.height), bottom: Math.round(s.bottom) },
        panel: { x: Math.round(p.x), y: Math.round(p.y), width: Math.round(p.width), height: Math.round(p.height), bottom: Math.round(p.bottom) },
        footer: footer ? { y: Math.round(footer.y), height: Math.round(footer.height), bottom: Math.round(footer.bottom) } : null,
        dockDisplay: dock ? getComputedStyle(dock).display : 'missing',
        bodyPageActive: document.body.classList.contains('ovyx-ai-assistant-page-active'),
      };
    });

    console.log(`[${target.name}] Assistant geometry: ${JSON.stringify(geometry)}`);
    assert.equal(geometry.route, 'ai-assistant', `[${target.name}] Assistant entry did not navigate to its own route.`);
    assert.equal(geometry.panelParent, 'view-ai-assistant', `[${target.name}] existing panel was not mounted inside the dedicated page.`);
    assert.equal(geometry.panelPosition, 'relative', `[${target.name}] Assistant is still behaving like a floating overlay.`);
    assert.ok(Math.abs(geometry.panel.x - geometry.surface.x) <= 1, `[${target.name}] Assistant does not begin at the page's left edge (allowing one CSS pixel for fractional mobile viewport rounding).`);
    assert.ok(Math.abs(geometry.panel.y - geometry.surface.y) <= 1, `[${target.name}] Assistant does not begin at the page's top edge (allowing one CSS pixel for fractional mobile viewport rounding).`);
    assert.equal(geometry.panel.width, geometry.surface.width, `[${target.name}] Assistant does not fill the page width.`);
    assert.equal(geometry.panel.height, geometry.surface.height, `[${target.name}] Assistant does not fill the page height.`);
    assert.equal(geometry.bodyPageActive, true, `[${target.name}] page state was not synchronized with the shell.`);
    if (target.name === 'mobile') {
      assert.equal(geometry.routerDisplay, 'flex', '[mobile] the routed viewport must become a flex column while Assistant is active.');
      assert.ok(geometry.surface.height > 500, '[mobile] Assistant surface must fill the available phone viewport instead of collapsing to its content: ' + JSON.stringify(geometry));
      assert.ok(Math.abs(geometry.surface.bottom - geometry.router.bottom) <= 2, '[mobile] Assistant surface must reach the bottom of the routed viewport: ' + JSON.stringify(geometry));
      assert.ok(geometry.footer && Math.abs(geometry.footer.bottom - geometry.panel.bottom) <= 2, '[mobile] composer footer must remain attached to the bottom of the full-height Assistant panel: ' + JSON.stringify(geometry));
      assert.equal(geometry.dockDisplay, 'none', '[mobile] dashboard bottom navigation must remain hidden on the Assistant page.');
      const mic = panel.locator('[data-ovyx-native-mic]');
      await mic.waitFor({ state: 'visible' });
      assert.equal(await mic.getAttribute('aria-label'), 'Start voice input',
        '[mobile] the Assistant composer must expose an accessible microphone control.');
      await page.evaluate(() => {
        class FakeRecognition {
          start() { window.__ovyxFakeRecognition = this; }
          stop() { this.onend?.(); }
        }
        window.SpeechRecognition = FakeRecognition;
        document.querySelector('#kernel-brain-bot-panel [data-ovyx-native-mic]').click();
      });
      await page.waitForFunction(() => window.__ovyxFakeRecognition);
      await page.evaluate(() => {
        const recognition = window.__ovyxFakeRecognition;
        recognition.onresult({
          resultIndex: 0,
          results: Object.assign([{ 0: { transcript: 'Hello OVYX' }, isFinal: true }], { length: 1 }),
        });
      });
      assert.match(await page.locator('#bot-chat-input').inputValue(), /Hello OVYX/,
        '[mobile] recognised speech must populate the normal Assistant message composer.');
      await page.evaluate(() => window.__ovyxFakeRecognition?.onend?.());
    }

    await panel.locator('.ovyx-ai-assistant-close').click();
    const expectedReturn = target.name === 'desktop' ? 'projects' : 'home';
    await page.waitForFunction(route => window.KernelState?.activeView === route, expectedReturn);
    await panel.waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#view-ai-assistant').evaluate(node => node.classList.contains('hidden')), true,
      `[${target.name}] closing the Assistant must leave the dedicated page.`);

    if (target.name === 'mobile') {
      await page.waitForFunction(() => {
        const dock = document.getElementById('ovyx-v52-bottom-bar');
        return dock && getComputedStyle(dock).display === 'grid';
      }, null, { timeout: 8000 });
    }

    assert.deepEqual(errors, [], `[${target.name}] Assistant page browser errors: ${errors.join('; ')}`);
    console.log(`PASS ${target.name}: Assistant opens as a full routed page, fills its content viewport, and closes back to the prior route.`);
    await page.close();
  }
} finally {
  await browser.close();
}
console.log('OVYX AI Assistant full-page browser regressions passed.');
