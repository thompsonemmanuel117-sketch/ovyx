import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { installOwnerBrowserApiFixtures } from './ovyx-owner-browser-api-fixtures.mjs';

const baseURL = String(process.env.OVYX_E2E_BASE_URL || '').trim();
if (!baseURL) throw new Error('OVYX_E2E_BASE_URL must point to the local OVYX Pages app.');

const templates = [
  {
    id: 'tpl-saas', title: 'Atlas SaaS', name: 'Atlas SaaS',
    description: 'A product website with a home page, feature sections and pricing.',
    category: 'SaaS', requiredTier: 'free', previewUrl: 'https://cdn.example.test/atlas.png',
    background: '#101820', accent: '#E8B64F', theme: ['#101820', '#E8B64F'],
    locked: false, published: true, updatedAt: 300,
    pages: [['Home', '/', [['hero', 'Build a better product'], ['features', 'Everything in one place']]],
      ['Pricing', '/pricing', [['pricing', 'Plans for every team']]]]
  },
  {
    id: 'tpl-commerce', title: 'Storefront', name: 'Storefront',
    description: 'A focused commerce experience for growing brands.',
    category: 'Commerce', requiredTier: 'free', previewUrl: '',
    background: '#111111', accent: '#E8B64F', theme: ['#111111', '#E8B64F'],
    locked: false, published: true, updatedAt: 200,
    pages: [['Home', '/', [['hero', 'A better way to shop']]]]
  },
  {
    id: 'tpl-portfolio', title: 'Studio Portfolio', name: 'Studio Portfolio',
    description: 'A portfolio foundation for independent creatives.',
    category: 'Portfolio', requiredTier: 'pro', previewUrl: '',
    background: '#0b0b0b', accent: '#8FD7FF', theme: ['#0b0b0b', '#8FD7FF'],
    locked: true, published: true, updatedAt: 100
  }
];

const browser = await chromium.launch({ headless: true });
try {
  for (const target of [
    { name: 'desktop', viewport: { width: 1280, height: 900 } },
    { name: 'mobile', viewport: { width: 390, height: 844 } }
  ]) {
    const page = await browser.newPage({ viewport: target.viewport });
    const projectWrites = [];
    await installOwnerBrowserApiFixtures(page, {
      initialUser: { uid: 'ovyx-template-browser-user', email: 'builder@example.test', token: 'ovyx-template-browser-token' }
    });
    await page.route('**/api/templates/published**', async route => {
      await route.fulfill({
        status: 200, contentType: 'application/json',
        headers: { 'Cache-Control': 'no-store' },
        body: JSON.stringify({
          ok: true, templates, currentTier: 'free', templatesEnabled: true,
          nextPageToken: null, scope: 'global', authority: 'SERVER'
        })
      });
    });
    await page.route('**/api/projects**', async route => {
      const request = route.request();
      if (request.method() === 'POST') {
        projectWrites.push(request.postDataJSON() || {});
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, project: request.postDataJSON()?.project || {} }) });
        return;
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, projects: [], nextPageToken: null }) });
    });
    await page.route('https://cdn.example.test/**', route => route.fulfill({
      status: 200, contentType: 'image/png',
      body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p8sAAAAASUVORK5CYII=', 'base64')
    }));

    const response = await page.goto(baseURL, { waitUntil: 'commit', timeout: 60000 });
    assert.ok(response && response.status() < 400, '[' + target.name + '] OVYX shell returned an HTTP error.');
    await page.waitForFunction(() => !!window.OVYXTemplateLibrary && typeof window.__OVYX_FIREBASE_READY__ === 'boolean', null, { timeout: 45000 });
    await page.waitForFunction(() => !!window.ProjectCloudSync, null, { timeout: 30000 });
    const authState = await page.evaluate(() => {
      const user = window.firebase?.auth?.().currentUser || null;
      window.dispatchEvent(new CustomEvent('firebase-auth-state-ready', { detail: { user } }));
      return { uid: user?.uid || null };
    });
    assert.equal(authState.uid, 'ovyx-template-browser-user', '[' + target.name + '] the Firebase browser fixture must be authenticated.');
    await page.waitForFunction(() => window.ProjectCloudSync.activeUid === 'ovyx-template-browser-user', null, { timeout: 20000 });
    const routeState = await page.evaluate(() => {
      const result = window.Router?.go?.('templates');
      const loadResult = window.OVYXTemplateLibrary?.load?.();
      const view = document.getElementById('view-templates');
      const feed = document.getElementById('templates-catalog-feed');
      return { result, loadStarted: !!loadResult, libraryState: window.OVYXTemplateLibrary?.state || null,
        activeView: window.KernelState?.activeView || null, hidden: view?.classList.contains('hidden') ?? null,
        parentIsViewport: view?.parentElement?.id === 'view-router-viewport', canonical: window.Router?.__v659Canonical === true,
        viewDisplay: view ? getComputedStyle(view).display : null, feedVisibility: feed ? getComputedStyle(feed).visibility : null,
        feedInlineVisibility: feed?.style.visibility || null, viewClasses: view?.className || null };
    });
    console.log('[' + target.name + '] Templates route diagnostics ' + JSON.stringify(routeState));
    assert.ok(routeState.result === true || routeState.result === 'templates', '[' + target.name + '] the canonical router must report a successful Templates navigation.');
    assert.equal(routeState.activeView, 'templates', '[' + target.name + '] Templates must be the active route.');
    assert.equal(routeState.hidden, false, '[' + target.name + '] the Templates section must be visible.');
    // Wait for the server catalogue state before asserting its rendered markup.
    // A legacy catalogue renderer can win the initial route frame; re-apply the
    // server-backed renderer once its authenticated data has finished loading.
    await page.waitForFunction(() => {
      const state = window.OVYXTemplateLibrary?.state;
      return state && state.loading === false && state.count === 3;
    }, null, { timeout: 20000 });
    await page.evaluate(() => {
      window.OVYXTemplateLibrary.render();
      // Reassert the destination after authenticated catalogue loading completes.
      window.Router?.go?.('templates');
    });
    await page.waitForFunction(() => {
      const view = document.getElementById('view-templates');
      const feed = document.getElementById('templates-catalog-feed');
      return window.KernelState?.activeView === 'templates'
        && view && !view.classList.contains('hidden')
        && feed && getComputedStyle(feed).visibility === 'visible';
    }, null, { timeout: 10000 });
    try {
      await page.waitForFunction(() => document.querySelectorAll('#templates-catalog-feed [data-template-card]').length === 3, null, { timeout: 20000 });
    } catch (error) {
      const libraryState = await page.evaluate(() => ({
        state: window.OVYXTemplateLibrary?.state || null,
        cards: document.querySelectorAll('#templates-catalog-feed [data-template-card]').length,
        feedText: document.getElementById('templates-catalog-feed')?.innerText?.slice(0, 500) || '',
      }));
      console.error('[' + target.name + '] Template catalogue did not render ' + JSON.stringify(libraryState));
      throw error;
    }
    try {
      await page.locator('#templates-catalog-feed').waitFor({ state: 'visible', timeout: 8000 });
    } catch (error) {
      const visibility = await page.evaluate(() => {
        const feed = document.getElementById('templates-catalog-feed');
        const chain = [];
        for (let node = feed; node && chain.length < 8; node = node.parentElement) {
          const style = getComputedStyle(node);
          const rect = node.getBoundingClientRect();
          chain.push({
            id: node.id || '',
            className: typeof node.className === 'string' ? node.className : '',
            hidden: node.hidden,
            display: style.display,
            visibility: style.visibility,
            width: rect.width,
            height: rect.height,
            clientWidth: node.clientWidth,
            clientHeight: node.clientHeight
          });
        }
        return { state: window.OVYXTemplateLibrary?.state || null, chain };
      });
      console.error('[' + target.name + '] Template feed visibility diagnostic ' + JSON.stringify(visibility));
      throw error;
    }

    assert.equal(await page.locator('#view-templates h3').first().textContent(), 'Find your next starting point',
      '[' + target.name + '] Templates page must show the upgraded library heading.');
    assert.equal(await page.locator('#templates-catalog-feed [data-template-card]').count(), 3,
      '[' + target.name + '] all published templates should appear.');

    const layout = await page.evaluate(() => {
      const feed = document.getElementById('templates-catalog-feed');
      const cards = feed?.querySelector('.ovyx-template-cards');
      const card = feed?.querySelector('[data-template-card]');
      const bounds = card?.getBoundingClientRect();
      const dock = document.getElementById('ovyx-v52-bottom-bar');
      return {
        viewport: window.innerWidth,
        feedWidth: feed?.clientWidth || 0,
        feedScrollWidth: feed?.scrollWidth || 0,
        cardWidth: bounds?.width || 0,
        columns: cards ? getComputedStyle(cards).gridTemplateColumns.split(' ').length : 0,
        dockDisplay: dock ? getComputedStyle(dock).display : 'none'
      };
    });
    assert.ok(layout.feedScrollWidth <= layout.feedWidth + 1,
      '[' + target.name + '] the template gallery must not create horizontal page overflow.');
    assert.ok(layout.cardWidth <= layout.viewport - 24,
      '[' + target.name + '] template cards must fit the viewport.');
    assert.equal(layout.columns, target.name === 'mobile' ? 1 : 3,
      '[' + target.name + '] the template grid must adapt to the viewport.');
    assert.equal(layout.dockDisplay, 'none',
      '[' + target.name + '] the dashboard-only bottom dock must stay hidden on Templates.');

    await page.evaluate(() => {
      window.ThemeContext.preview({ mode: 'light', backgroundColor: '#F8FAFC', sidebarColor: '#F8FAFC', cardColor: '#FFFFFF', borderColor: '#CBD5E1', textColor: '#111827', mutedColor: '#475569', accentColor: '#6F5428' });
      // A legacy route renderer can replace the catalogue between the theme
      // update and the style assertion. Re-render from the canonical library
      // state so this check inspects the current mobile/desktop action node.
      window.OVYXTemplateLibrary.render();
    });
    await page.waitForFunction(() => {
      const button = document.querySelector('#templates-catalog-feed [data-ovyx-template-action="use"][data-template-id="tpl-saas"]');
      const accent = getComputedStyle(document.documentElement).getPropertyValue('--ovyx-template-action-accent').trim().toLowerCase();
      return button?.isConnected && accent === '#6f5428' && getComputedStyle(button).backgroundColor === 'rgb(111, 84, 40)';
    }, null, { timeout: 8000 });
    // Read the action node and theme tokens in one browser task. The legacy
    // route observer may replace the feed between separate Playwright calls;
    // a single evaluate prevents a transient detached node from being sampled.
    const { themeDiagnostics, lightThemeColors } = await page.evaluate(() => {
      const root = document.documentElement;
      const button = document.querySelector('#templates-catalog-feed [data-ovyx-template-action="use"][data-template-id="tpl-saas"]');
      if (!button?.isConnected) throw new Error('The canonical SaaS template action is not connected during theme verification.');
      const text = getComputedStyle(button).color;
      const background = getComputedStyle(button).backgroundColor;
      const luminance = value => {
        // Canvas normalizes modern CSS Color 4 values (rgb(), oklch(), color()) to sRGB bytes.
        const canvas = document.createElement('canvas');
        canvas.width = 1; canvas.height = 1;
        const context = canvas.getContext('2d', { willReadFrequently: true });
        context.fillStyle = value;
        context.fillRect(0, 0, 1, 1);
        const channels = Array.from(context.getImageData(0, 0, 1, 1).data).slice(0, 3).map(channel => {
          const normalized = channel / 255;
          return normalized <= 0.04045 ? normalized / 12.92 : Math.pow((normalized + 0.055) / 1.055, 2.4);
        });
        return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
      };
      const foreground = luminance(text);
      const surface = luminance(background);
      return {
        themeDiagnostics: {
          theme: window.ThemeContext?.get?.(), mode: root.dataset.ovyxMode,
          platformAccent: getComputedStyle(root).getPropertyValue('--ovyx-platform-accent').trim(),
          templateActionAccent: getComputedStyle(root).getPropertyValue('--ovyx-template-action-accent').trim(),
          actionInk: getComputedStyle(root).getPropertyValue('--ovyx-template-action-ink').trim()
        },
        lightThemeColors: { text, background, contrast: (Math.max(foreground, surface) + 0.05) / (Math.min(foreground, surface) + 0.05) }
      };
    });
    console.log('[' + target.name + '] theme diagnostics ' + JSON.stringify({ ...themeDiagnostics, button: lightThemeColors }));
    assert.equal(lightThemeColors.background, 'rgb(111, 84, 40)', '[' + target.name + '] primary template actions must use the selected light-theme accent.');
    assert.ok(lightThemeColors.contrast >= 4.5, '[' + target.name + '] primary template action text must meet WCAG AA contrast in light mode; ratio=' + lightThemeColors.contrast);
    await page.evaluate(() => window.ThemeContext.cancel());

    // Simulate the old Firestore/local TemplateStore renderer racing the public gallery.
    await page.evaluate(() => { document.getElementById('templates-catalog-feed').innerHTML = '<article class="v0-template-card">legacy renderer</article>'; });
    await page.waitForFunction(() => document.querySelectorAll('#templates-catalog-feed [data-template-card]').length === 3, null, { timeout: 10000 });
    assert.equal(await page.locator('#templates-catalog-feed').getByText('legacy renderer').count(), 0,
      '[' + target.name + '] a legacy renderer must not replace the server-backed public catalogue.');
    await page.evaluate(() => window.OVYXTemplateHub?.render?.());
    await page.waitForFunction(() => document.querySelectorAll('#templates-catalog-feed [data-template-card]').length === 3, null, { timeout: 10000 });

    await page.locator('#template-filters [data-template-filter="SaaS"]').click();
    assert.equal(await page.locator('#templates-catalog-feed [data-template-card]').count(), 1,
      '[' + target.name + '] SaaS filter must return only SaaS templates.');
    assert.equal(await page.locator('#templates-catalog-feed [data-template-card]').first().getAttribute('data-template-card'), 'tpl-saas');

    await page.locator('#template-filters [data-template-filter="Commerce"]').click();
    assert.equal(await page.locator('#templates-catalog-feed [data-template-card]').count(), 1,
      '[' + target.name + '] Commerce filter must return only Commerce templates.');
    await page.locator('#template-filters [data-template-filter="All"]').click();

    await page.locator('#ovyx-template-search-input').fill('storefront');
    assert.equal(await page.locator('#templates-catalog-feed [data-template-card]').count(), 1,
      '[' + target.name + '] search must filter the published catalogue.');
    await page.locator('#ovyx-template-search-input').fill('');
    await page.locator('#template-filters [data-template-filter="All"]').click();

    await page.locator('[data-ovyx-template-action="preview"][data-template-id="tpl-saas"]').click();
    await page.locator('#ovyx-template-preview-dialog').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#ovyx-template-preview-dialog img').getAttribute('src'), 'https://cdn.example.test/atlas.png',
      '[' + target.name + '] preview must use the published preview media.');
    assert.equal(await page.locator('#ovyx-template-preview-dialog').getByText('Pricing · /pricing').count(), 1,
      '[' + target.name + '] preview must show the actual included page list.');
    await page.locator('#ovyx-template-preview-dialog [data-close-preview]').first().click();

    const saveResponse = page.waitForResponse(response =>
      new URL(response.url()).pathname === '/api/projects' && response.request().method() === 'POST', { timeout: 20000 });
    await page.locator('[data-ovyx-template-action="use"][data-template-id="tpl-saas"]').click();
    const saved = await saveResponse;
    assert.ok(saved.ok(), '[' + target.name + '] template copy must persist through the Projects API.');
    await page.waitForFunction(() => window.KernelState?.activeProject?.templateSource?.id === 'tpl-saas', null, { timeout: 10000 });
    assert.equal(projectWrites.some(entry => entry.project?.templateSource?.id === 'tpl-saas'), true,
      '[' + target.name + '] the cloud project write must contain the copied template source.');
    assert.equal(await page.evaluate(() => window.KernelState.activeProject.name), 'Atlas SaaS');

    await page.evaluate(() => window.Router?.go?.('templates'));
    await page.waitForFunction(() => document.querySelectorAll('#templates-catalog-feed [data-template-card]').length === 3, null, { timeout: 15000 });
    await page.locator('[data-ovyx-template-action="use"][data-template-id="tpl-portfolio"]').click();
    await page.waitForFunction(() => String(window.KernelState?.activeView || '').replace(/^view-/, '') === 'pricing', null, { timeout: 10000 });

    console.log('[' + target.name + '] template library passed: browse, filter, search, preview, plan lock and cloud-backed project creation.');
    await page.close();
  }
} finally {
  await browser.close();
}
