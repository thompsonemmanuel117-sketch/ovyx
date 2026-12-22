import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { installOwnerBrowserApiFixtures } from './ovyx-owner-browser-api-fixtures.mjs';

const baseURL = String(process.env.OVYX_E2E_BASE_URL || 'http://127.0.0.1:8789').trim();
const browser = await chromium.launch({ headless: true });
let lastCheckpoint = 'browser launch';
const bounded = (promise, label, timeoutMs = 15000) => {
  let timer = 0;
  return Promise.race([
    Promise.resolve(promise),
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Timed out while ' + label + ' after ' + timeoutMs + ' ms.')), timeoutMs); })
  ]).finally(() => { if (timer) clearTimeout(timer); });
};
const testWatchdog = setTimeout(() => {
  console.error('[pulse-composer] hard timeout after 5 minutes; last checkpoint: ' + lastCheckpoint);
  process.exit(1);
}, 5 * 60 * 1000);
try {
  for (const target of [
    { name: 'desktop', viewport: { width: 1440, height: 900 } },
    { name: 'mobile', viewport: { width: 390, height: 844 } },
  ]) {
    lastCheckpoint = target.name + ': viewport started';
    console.log('[' + target.name + '] checkpoint: viewport started');
    const context = await bounded(browser.newContext({ viewport: target.viewport }), target.name + ': create browser context', 20000);
    lastCheckpoint = target.name + ': browser context ready';
    console.log('[' + target.name + '] checkpoint: browser context ready');
    const page = await bounded(context.newPage(), target.name + ': create browser page', 20000);
    lastCheckpoint = target.name + ': page ready';
    console.log('[' + target.name + '] checkpoint: page ready');
    page.on('console', message => console.log('[' + target.name + '] browser console: ' + message.type() + ' ' + message.text()));
    page.on('pageerror', error => console.error('[' + target.name + '] page JavaScript error: ' + String(error?.stack || error)));
    page.on('requestfailed', request => console.error('[' + target.name + '] request failed: ' + request.url() + ' ' + (request.failure()?.errorText || '')));
    page.on('response', response => {
      if (response.status() >= 400) console.error('[' + target.name + '] HTTP ' + response.status() + ' ' + response.url());
    });
    page.on('crash', () => console.error('[' + target.name + '] Chromium page crashed'));
    page.on('close', () => console.error('[' + target.name + '] Chromium page closed unexpectedly'));
    page.setDefaultTimeout(20000);
    await bounded(installOwnerBrowserApiFixtures(page, {
      initialUser: { uid: 'ovyx-webstudio-browser-user', email: 'webstudio@example.test', token: 'ovyx-webstudio-browser-token' }
    }), target.name + ': install browser API fixtures', 20000);
    lastCheckpoint = target.name + ': browser fixtures ready';
    console.log('[' + target.name + '] checkpoint: browser fixtures ready');
    // The production shell executes large inline boot scripts before
    // DOMContentLoaded. Assert the Web Studio controls directly after commit.
    lastCheckpoint = target.name + ': navigating to local Pages shell';
    console.log('[' + target.name + '] checkpoint: navigating to local Pages shell');
    const response = await bounded(page.goto(baseURL, { waitUntil: 'commit', timeout: 60000 }), target.name + ': load local Pages shell', 65000);
    lastCheckpoint = target.name + ': Pages shell response received';
    console.log('[' + target.name + '] checkpoint: Pages shell response received');
    assert.ok(response && response.status() < 400, '[' + target.name + '] OVYX shell failed to load.');
    console.log('[' + target.name + '] Pages response headers: ' + JSON.stringify(response.headers()));
    // Capture the renderer state before waiting. If the page stops servicing
    // evaluations, the Node-side fallback still records that distinction.
    const bootstrapDiagnostic = await Promise.race([
      page.evaluate(() => ({
        readyState: document.readyState,
        pulseMarker: window.__OVYX_WEBSTUDIO_PULSE_COMPOSER_V1__ === true,
        routeAuthority: typeof window.OVYXRouteAuthority?.go,
        composerPresent: !!document.querySelector('#ws-chat-composer'),
        bodyChildren: document.body?.children?.length || 0,
        bodyTextLength: document.body?.innerText?.length || 0,
        scripts: Array.from(document.scripts).filter(script => script.src).map(script => ({
          src: script.src,
          readyState: script.readyState || null,
        })),
      })),
      new Promise(resolve => setTimeout(() => resolve({ diagnostic: 'Browser page did not answer the bootstrap probe within 5 seconds.' }), 5000)),
    ]).catch(error => ({ diagnosticError: String(error?.stack || error) }));
    console.log('[' + target.name + '] bootstrap diagnostic: ' + JSON.stringify(bootstrapDiagnostic));
    // Poll on a timer rather than requestAnimationFrame so the readiness gate
    // still progresses if the shell has a paused animation frame queue.
    const waitForComposerBootstrap = () => page.waitForFunction(
      () => document.readyState !== 'loading'
        && typeof window.OVYXRouteAuthority?.go === 'function'
        && window.__OVYX_WEBSTUDIO_PULSE_COMPOSER_V1__ === true,
      null,
      { timeout: 45000, polling: 250 },
    );
    try {
      await waitForComposerBootstrap();
    } catch (firstError) {
      // A single mobile navigation can receive the HTML response while the
      // document parser remains stalled before body creation (for example, a
      // transient local Pages asset/bootstrap interruption). Retry the shell
      // once only for that observable incomplete-document state; real
      // application/bootstrap failures still fail the second readiness gate.
      const stalledDocument = await page.evaluate(() => ({
        readyState: document.readyState,
        bodyChildren: document.body?.children?.length || 0,
        routeAuthority: typeof window.OVYXRouteAuthority?.go,
        composerReady: window.__OVYX_WEBSTUDIO_PULSE_COMPOSER_V1__ === true,
      })).catch(() => null);
      const parserStillBlocked = stalledDocument?.readyState === 'loading' &&
        stalledDocument.composerReady !== true &&
        stalledDocument.routeAuthority !== 'function';
      if (!parserStillBlocked) throw firstError;
      console.warn('[' + target.name + '] shell parser/bootstrap remained incomplete after response; retrying one clean navigation: ' + JSON.stringify(stalledDocument));
      await page.reload({ waitUntil: 'commit', timeout: 60000 });
      await waitForComposerBootstrap();
    }
    await page.waitForSelector('#ws-chat-composer #ws-chat-input', { state: 'attached', timeout: 45000 });
    await page.evaluate(() => {
      // Use the stable public navigation entry point used by the app shell.
      // The private route authority is a lower-level guard, not the view switch.
      const navigate = window.switchView || window.Router?.go;
      if (typeof navigate !== 'function') throw new Error('OVYX workspace navigation is unavailable.');
      navigate('webstudio');
      document.body.classList.add('ovyx-webstudio-active');
    });
    await page.waitForFunction(
      () => String(window.KernelState?.activeView || '').replace(/^view-/, '') === 'webstudio'
        && !document.getElementById('view-webstudio')?.classList.contains('hidden')
        && document.getElementById('ws-chat-composer')?.dataset.ovyxPulseComposer === '1',
      null,
      { timeout: 45000 },
    );
    await page.waitForSelector('#ws-pulse-trigger', { state: 'attached', timeout: 15000 });
    await page.waitForFunction(() => window.WebStudio?.__ovyxChatPreviewExperienceBound === true, null, { timeout: 10000 });
    assert.equal(await page.locator('#ws-agent-thread [data-ws-thread-index="-1"]').count(), 0,
      '[' + target.name + '] the duplicate dashboard onboarding bubble must not appear in Web Studio chat.');
    assert.equal(await page.locator('#ws-agent-thread [data-ws-welcome-prompt]').count(), 0,
      '[' + target.name + '] duplicated dashboard starter cards must be removed from the chat.');
    const initialBuildPlaceholder = await page.locator('#ws-chat-input').getAttribute('placeholder') || '';
    assert.match(initialBuildPlaceholder, /build|change/i,
      '[' + target.name + '] the Build composer must use concise, task-focused guidance; received: ' + initialBuildPlaceholder);
    assert.equal(await page.locator('#ws-chat-send').isDisabled(), true,
      '[' + target.name + '] the send control must remain disabled for an empty prompt.');
    // The current composer intentionally hides the legacy mode header and
    // places all four modes inside the compact Pulse (+) menu.
    const modeMenuTrigger = page.locator('#ws-pulse-trigger');
    await modeMenuTrigger.click();
    await page.locator('#ws-mode-menu [data-ws-mode="ask"]').click();
    const askPlaceholder = await page.locator('#ws-chat-input').getAttribute('placeholder');
    assert.match(askPlaceholder || '', /^Ask\b.*(?:OVYX|anything|project|code)/i,
      '[' + target.name + '] Ask mode must retain a concise, recognisable Ask prompt; received: ' + String(askPlaceholder));
    await modeMenuTrigger.click();
    await page.locator('#ws-mode-menu [data-ws-mode="build"]').click();

    const pulse = page.locator('#ws-pulse-trigger');
    const mic = page.locator('#ws-composer-mic');
    const send = page.locator('#ws-chat-send');
    const popover = page.locator('#ws-pulse-popover');
    const input = page.locator('#ws-chat-input');
    assert.equal(await pulse.isVisible(), true, '[' + target.name + '] pulse button should be visible.');
    assert.equal(await mic.isVisible(), true, '[' + target.name + '] microphone should be visible.');
    assert.equal(await send.isVisible(), true, '[' + target.name + '] send arrow should be visible.');
    assert.equal(await page.locator('#ws-brain-label').innerText(), 'AI settings',
      '[' + target.name + '] the composer must not advertise a selectable external AI Brain.');
    assert.match(await page.locator('#ws-brain-btn').getAttribute('title') || '', /Cloudflare Workers AI only/,
      '[' + target.name + '] Agent Settings must identify the exclusive platform model engine.');
    assert.match(await pulse.locator('i').getAttribute('class') || '', /fa-plus/, '[' + target.name + '] Pulse must use a separate plus icon.');
    const pulseBox = await pulse.boundingBox();
    const micBox = await mic.boundingBox();
    assert.ok(pulseBox && pulseBox.width <= 35 && pulseBox.height <= 35,
      '[' + target.name + '] the pulse control must stay compact instead of being enlarged by runtime styles.');
    assert.ok(micBox && micBox.width <= 35 && micBox.height <= 35,
      '[' + target.name + '] microphone remains a separate, compact control.');
    assert.notEqual(pulseBox.x, micBox.x,
      '[' + target.name + '] pulse and microphone must remain two distinct controls.');
    assert.ok(await page.locator('#ws-mode-menu [data-ws-mode]').count() === 4, '[' + target.name + '] all four modes must remain available.');

    const compactHeight = await input.evaluate(el => el.getBoundingClientRect().height);
    assert.ok(compactHeight <= 40, '[' + target.name + '] prompt should start on one compact line, got ' + compactHeight + 'px.');
    const composer = page.locator('#ws-chat-composer');
    const composerBox = await composer.boundingBox();
    assert.ok(composerBox && composerBox.height <= 100, '[' + target.name + '] composer must not retain the old tall blank panel, got ' + (composerBox && composerBox.height) + 'px.');

    await input.fill('Hi OVYX');
    const shortPromptHeight = await input.evaluate(el => el.getBoundingClientRect().height);
    assert.ok(shortPromptHeight <= 40,
      '[' + target.name + '] a short typed prompt must remain compact; legacy input handlers must not force a tall minimum, got ' + shortPromptHeight + 'px.');

    await pulse.click();
    await popover.waitFor({ state: 'visible' });
    const popoverBox = await popover.boundingBox();
    const maxPopoverWidth = 224;
    const maxPopoverHeight = target.name === 'mobile' ? 256 : 291;
    assert.ok(popoverBox && popoverBox.width <= maxPopoverWidth,
      '[' + target.name + '] pulse menu should be narrow and compact, got ' + (popoverBox && popoverBox.width) + 'px.');
    assert.ok(popoverBox && popoverBox.height <= maxPopoverHeight,
      '[' + target.name + '] pulse menu should respect the compact height limit, got ' + (popoverBox && popoverBox.height) + 'px.');
    assert.ok(popoverBox && popoverBox.x >= 0 && popoverBox.x + popoverBox.width <= target.viewport.width + 1,
      '[' + target.name + '] pulse menu must stay fully inside the viewport.');
    const currentComposerBox = await composer.boundingBox();
    assert.ok(currentComposerBox && popoverBox && popoverBox.y + popoverBox.height <= currentComposerBox.y + 2,
      '[' + target.name + '] Pulse menu must open above the complete composer, not cover the text field or toolbar.');
    const modeColor = await popover.locator('[data-ws-mode="build"] b').evaluate(el => getComputedStyle(el).color);
    assert.notEqual(modeColor, 'rgb(32, 32, 32)', '[' + target.name + '] mode name must not inherit the old nearly-black text color.');
    assert.equal(await popover.locator('[data-ws-mode="build"]').isVisible(), true, '[' + target.name + '] Build mode must be inside the pulse menu.');
    assert.equal(await popover.locator('[data-ws-mode="plan"]').isVisible(), true, '[' + target.name + '] Plan mode must be inside the pulse menu.');
    assert.equal(await popover.locator('[data-ws-mode="ask"]').isVisible(), true, '[' + target.name + '] Ask mode must be inside the pulse menu.');
    assert.equal(await popover.locator('[data-ws-mode="fix"]').isVisible(), true, '[' + target.name + '] Fix mode must be inside the pulse menu.');
    assert.equal(await popover.locator('#ws-attach-btn').isVisible(), true, '[' + target.name + '] upload control must be inside the pulse menu.');
    assert.equal(await popover.locator('#ws-brain-btn').isVisible(), true, '[' + target.name + '] AI brain selector must be inside the pulse menu.');
    assert.equal(await popover.locator('#ws-context-btn').isVisible(), true, '[' + target.name + '] project context control must be inside the pulse menu.');
    assert.equal(await popover.locator('[data-ws-pulse-action="live-update"]').isVisible(), true, '[' + target.name + '] Update live website must be accessible inside Pulse.');
    assert.equal(await popover.locator('[data-ws-pulse-action="code"]').count(), 0, '[' + target.name + '] Code Editor must not be duplicated inside Pulse.');
    assert.equal(await popover.locator('[data-ws-pulse-action="selection"]').count(), 0, '[' + target.name + '] Select Element must not be duplicated inside Pulse.');
    assert.equal(await popover.locator('[data-ws-pulse-action="clear"]').isVisible(), true, '[' + target.name + '] clear-draft action must remain accessible inside Pulse.');
    assert.equal(await page.locator('#ovyx-live-site-updater-launcher').count(), 0, '[' + target.name + '] the old header launcher must be removed.');
    await popover.locator('[data-ws-pulse-action="live-update"]').click();
    const liveUpdater = page.locator('#ovyx-live-site-updater-modal');
    await liveUpdater.waitFor({ state: 'visible' });
    assert.match(await liveUpdater.locator('#ovyx-live-title').innerText(), /Update an existing live website/);
    await liveUpdater.locator('[data-live-close]').click();
    await liveUpdater.waitFor({ state: 'hidden' });
    await pulse.click();
    await popover.waitFor({ state: 'visible' });
    assert.equal(await popover.locator('[data-ws-pulse-action="clear"]').isVisible(), true, '[' + target.name + '] clear-draft action must remain accessible inside Pulse.');

    lastCheckpoint = target.name + ': mode selection';
    console.log('[' + target.name + '] checkpoint: mode selection');
    // Trace each mode through the real handler, not just the presence of the button.
    for (const expectedMode of ['build', 'plan', 'ask', 'fix']) {
      if (await popover.isHidden()) await pulse.click();
      await popover.locator('[data-ws-mode="' + expectedMode + '"]').click();
      await page.waitForFunction(expected => window.WebStudio?.mode === expected, expectedMode);
      assert.equal(await page.evaluate(() => window.WebStudio.mode), expectedMode,
        '[' + target.name + '] selecting ' + expectedMode + ' must change the real Web Studio mode.');
      const modePlaceholder = await input.getAttribute('placeholder') || '';
      const modeGuidance = {
        build: /build|change/i,
        plan: /plan|understand/i,
        ask: /ask|question|anything|about/i,
        fix: /fix|problem|issue|inspect/i,
      };
      assert.match(modePlaceholder, modeGuidance[expectedMode],
        '[' + target.name + '] selecting ' + expectedMode + ' must update concise, mode-aware prompt guidance.');
      if (expectedMode === 'build') {
        assert.equal(modePlaceholder, 'Describe what you want to build or change…',
          '[' + target.name + '] Build mode must retain its own default prompt guidance.');
      } else {
        assert.notEqual(modePlaceholder, 'Describe what you want to build or change…',
          '[' + target.name + '] switching away from Build must replace the default Build prompt guidance.');
      }
      await page.waitForFunction(() => document.getElementById('ws-pulse-popover')?.hidden === true);
    }

    lastCheckpoint = target.name + ': agent settings';
    console.log('[' + target.name + '] checkpoint: agent settings');
    // The AI settings control must open its own popover, close Pulse, persist a
    // useful response-depth value, and apply a real provider selection.
    await pulse.click();
    await popover.locator('#ws-brain-btn').click();
    const brainSettings = page.locator('#ws-brain-settings-popover');
    await brainSettings.waitFor({state:'visible'});
    assert.equal(await popover.isHidden(), true,
      '[' + target.name + '] Pulse should close before Agent Settings opens.');
    await page.locator('#ws-brain-depth').evaluate(el => {
      el.value = '3';
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    assert.equal(await page.evaluate(() => window.WebStudio.responseDepth), 3,
      '[' + target.name + '] response depth slider must update the live AI settings.');
    assert.match(await page.locator('#ws-brain-depth-label').innerText(), /Detailed/,
      '[' + target.name + '] response depth must display an understandable current value.');
    assert.equal(await page.evaluate(() => localStorage.getItem('ovyx.ws.responseDepth.v1')), '3',
      '[' + target.name + '] response depth must persist across reloads.');
    assert.equal(await brainSettings.locator('[data-brain-choice]').count(), 0,
      '[' + target.name + '] the workspace must not expose third-party model-provider choices.');
    assert.equal(await brainSettings.locator('#ws-brain-engine-label').innerText(), 'Cloudflare Workers AI',
      '[' + target.name + '] the only model engine must be stated clearly in Agent Settings.');
    assert.equal(await page.evaluate(() => window.WebStudio.brain), 'automatic',
      '[' + target.name + '] stale saved provider choices must be normalized to managed routing.');
    assert.equal(await page.locator('#ws-brain-label').innerText(), 'AI settings',
      '[' + target.name + '] the composer must identify the actual managed Cloudflare engine.');

    lastCheckpoint = target.name + ': project fixture and context';
    console.log('[' + target.name + '] checkpoint: project fixture and context');
    // Seed a disposable browser-only project when the shell is in its no-project
    // state. This validates that the map lists real source paths, not just an empty UI.
    await page.evaluate(() => {
      const K = window.KernelState;
      const W = window.WebStudio;
      if (!K || !W) throw new Error('Web Studio project state is unavailable for Pulse context testing.');
      let project = K.activeProject;
      if (!project) {
        project = { id: 'pulse-menu-browser-project', name: 'Pulse Menu Browser Project', pages: [{ name: 'Home', sections: [] }] };
        K.activeProject = project;
      }
      if (!project.id) project.id = 'pulse-menu-browser-project';
      if (!Array.isArray(project.pages) || project.pages.length === 0) project.pages = [{ name: 'Home', sections: [] }];
      W.graph = null;
      W.ensureProjectGraph();
      if (!Object.keys(W.graph?.files || {}).length) throw new Error('The project fixture did not produce source files.');
    });

    // Project context must open the live node map and allow a listed file to
    // open the real embedded Code editor, then return cleanly to the chat.
    await pulse.click();
    await popover.locator('#ws-context-btn').click();
    const contextMap = page.locator('#ws-context-map-popover');
    await contextMap.waitFor({state:'visible'});
    assert.equal(await popover.isHidden(), true,
      '[' + target.name + '] Pulse should close before the project node map opens.');
    const contextFile = contextMap.locator('[data-context-file]').first();
    await contextFile.waitFor({state:'visible'});
    const contextPath = await contextFile.getAttribute('data-context-file');
    assert.ok(contextPath, '[' + target.name + '] project node map should expose a real project file.');
    await contextFile.click();
    await page.waitForFunction(() => {
      const code = document.getElementById('ws-code-workspace');
      return code && !code.hidden && document.getElementById('ovyx-code-back');
    });
    // The editor mounts asynchronously (Monaco may fall back to the safe
    // editable surface), so wait for the requested path rather than asserting
    // before the project file has finished loading.
    await page.waitForFunction(expected => window.WebStudio?.activeCodeFile === expected, contextPath);
    assert.equal(await page.evaluate(() => window.WebStudio.activeCodeFile), contextPath,
      '[' + target.name + '] choosing a project node must open that exact file in Code.');
    await page.locator('#ovyx-code-back').click();
    await page.waitForFunction(() => document.getElementById('ws-code-workspace')?.hidden === true);

    lastCheckpoint = target.name + ': image and clear actions';
    console.log('[' + target.name + '] checkpoint: image and clear actions');
    // Menu actions close Pulse when selected, so reopen it before testing
    // the next action just as a real user would.
    await pulse.click();
    await popover.waitFor({ state: 'visible' });
    // Exercise menu actions, not only their visibility.
    await popover.locator('[data-ws-pulse-action="image"]').click();
    assert.equal(await input.inputValue(), 'Create an image of ',
      '[' + target.name + '] Create image must prepare a usable image prompt in the composer.');
    assert.equal(await page.locator('#ws-mode-menu [data-ws-mode="build"]').getAttribute('class').then(v => (v || '').includes('active')), true,
      '[' + target.name + '] Create image must select Build mode.');

    await input.fill('draft to clear');
    lastCheckpoint = target.name + ': clear-draft reopening menu';
    console.log('[' + target.name + '] clear-draft: reopening menu');
    await pulse.click();
    lastCheckpoint = target.name + ': clear-draft menu reopened';
    console.log('[' + target.name + '] clear-draft: menu reopened');
    await popover.locator('[data-ws-pulse-action="clear"]').click();
    lastCheckpoint = target.name + ': clear-draft clear action clicked';
    console.log('[' + target.name + '] clear-draft: clear action clicked');
    assert.equal(await input.inputValue(), '',
      '[' + target.name + '] Clear draft must clear the prompt without touching the project.');

    lastCheckpoint = target.name + ': PDF upload';
    console.log('[' + target.name + '] checkpoint: PDF upload');
    // OVYX protects project attachments behind the same signed-in session gate as generation.
    // Establish the test identity before exercising the real file-picker/change handler.
    await page.evaluate(() => {
      window.firebase = {
        auth() {
          return { currentUser: { getIdToken: async () => 'pulse-browser-test-token' } };
        }
      };
    });
    await pulse.click();
    await popover.waitFor({ state: 'visible' });
    const [fileChooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: 10000 }), popover.locator('#ws-attach-btn').click()]);
    await fileChooser.setFiles({name:'reference.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\\nOVYX reference\\n%%EOF')});
    await page.waitForFunction(() => !document.getElementById('ws-attachment-strip')?.hidden && /reference\.pdf/.test(document.getElementById('ws-attachment-strip')?.innerText || ''));
    assert.match(await page.locator('#ws-attachment-strip').innerText(), /reference\.pdf/, '[' + target.name + '] Pulse must attach a non-image document through the visible upload button.');
    assert.equal(await popover.isVisible(), false, '[' + target.name + '] Pulse should close after a file has been selected.');
    // Keep the PDF staged so we can verify that removing the image leaves other files untouched.

    lastCheckpoint = target.name + ': image upload and preview';
    console.log('[' + target.name + '] checkpoint: image upload and preview');
    // Any supported attachment should get a large staged preview, not only a tiny chip.
    await pulse.click();
    const [imageChooser] = await Promise.all([
      page.waitForEvent('filechooser', { timeout: 10000 }),
      popover.locator('#ws-attach-btn').click()
    ]);
    const svgFixture = '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360"><rect width="640" height="360" fill="#101522"/><circle cx="320" cy="180" r="110" fill="#e8b64f"/></svg>';
    await imageChooser.setFiles({name:'reference-image.svg',mimeType:'image/svg+xml',buffer:Buffer.from(svgFixture)});
    const stagedImage = page.locator('#ws-attachment-preview-gallery .ws-attachment-preview-image');
    await stagedImage.waitFor({state:'visible'});
    const stagedImageBox = await stagedImage.boundingBox();
    assert.ok(stagedImageBox && stagedImageBox.width > 90 && stagedImageBox.height > 60,
      '[' + target.name + '] uploaded image should be previewed at a useful size before sending.');
    const imageCard = page.locator('#ws-attachment-preview-gallery .ws-attachment-preview-card').filter({hasText:'reference-image.svg'});
    await imageCard.locator('.ws-attachment-preview-actions button').filter({hasText:'Preview'}).click();
    const fullImagePreview = page.locator('#ws-file-preview-overlay:not([hidden]) .ws-file-preview-full-image');
    await fullImagePreview.waitFor({state:'visible'});
    const fullImageBox = await fullImagePreview.boundingBox();
    assert.ok(fullImageBox && fullImageBox.width > 120,
      '[' + target.name + '] image preview should open in a large full-view surface.');
    await page.locator('#ws-file-preview-overlay [data-ws-file-preview-close]').click();
    await imageCard.locator('.ws-attachment-preview-remove').click();
    assert.equal(await page.locator('#ws-attachment-preview-gallery .ws-attachment-preview-card').filter({hasText:'reference-image.svg'}).count(), 0,
      '[' + target.name + '] removing the selected image must remove its own preview.');
    assert.match(await page.locator('#ws-attachment-preview-gallery').innerText(), /reference\.pdf/,
      '[' + target.name + '] removing one preview must preserve other staged files.');
    await page.locator('#ws-attachment-preview-gallery .ws-attachment-preview-card').filter({hasText:'reference.pdf'}).locator('.ws-attachment-preview-remove').click();
    assert.equal(await page.locator('#ws-attachment-preview-gallery .ws-attachment-preview-card').count(), 0,
      '[' + target.name + '] removing the last attachment should clear the gallery.');

    lastCheckpoint = target.name + ': clear-draft isolation';
    console.log('[' + target.name + '] checkpoint: clear-draft isolation');
    // Clear draft is deliberately scoped to the composer; project source files stay intact.
    lastCheckpoint = target.name + ': clear-draft filling draft';
    console.log('[' + target.name + '] clear-draft: filling draft');
    await input.fill('This draft should be cleared.');
    lastCheckpoint = target.name + ': clear-draft draft filled';
    console.log('[' + target.name + '] clear-draft: draft filled');
    // Stage the fixture through the real file picker. A synthetic File passed
    // directly into an awaited page.evaluate can leave Chromium's FileReader
    // promise pending in headless CI, even though the actual picker path works.
    lastCheckpoint = target.name + ': clear-draft opening pulse menu for upload';
    console.log('[' + target.name + '] clear-draft: opening pulse menu for upload');
    await pulse.click();
    lastCheckpoint = target.name + ': clear-draft pulse menu opened';
    console.log('[' + target.name + '] clear-draft: pulse menu opened');
    const [clearDraftChooser] = await Promise.all([
      page.waitForEvent('filechooser', { timeout: 10000 }),
      popover.locator('#ws-attach-btn').click()
    ]);
    lastCheckpoint = target.name + ': clear-draft chooser received';
    console.log('[' + target.name + '] clear-draft: chooser received');
    await clearDraftChooser.setFiles({ name: 'clear-me.txt', mimeType: 'text/plain', buffer: Buffer.from('temporary attachment') });
    lastCheckpoint = target.name + ': clear-draft fixture file selected';
    console.log('[' + target.name + '] clear-draft: fixture file selected');
    await page.waitForFunction(() => /clear-me\.txt/.test(document.getElementById('ws-attachment-strip')?.innerText || ''));
    lastCheckpoint = target.name + ': clear-draft fixture rendered';
    console.log('[' + target.name + '] clear-draft: fixture rendered');
    await page.evaluate(() => {
      window.__pulseProjectFileListBeforeClear = Object.keys(window.WebStudio?.graph?.files || {}).sort();
    });
    lastCheckpoint = target.name + ': clear-draft project files snapshotted';
    console.log('[' + target.name + '] clear-draft: project files snapshotted');
    await pulse.click();
    await popover.locator('[data-ws-pulse-action="clear"]').click();
    assert.equal(await input.inputValue(), '',
      '[' + target.name + '] Clear draft must empty the prompt.');
    lastCheckpoint = target.name + ': clear-draft prompt assertion passed';
    console.log('[' + target.name + '] clear-draft: prompt assertion passed');
    assert.equal(await page.evaluate(() => window.WebStudio.attachments.length), 0,
      '[' + target.name + '] Clear draft must remove staged attachments.');
    lastCheckpoint = target.name + ': clear-draft attachment assertion passed';
    console.log('[' + target.name + '] clear-draft: attachment assertion passed');
    assert.deepEqual(await page.evaluate(() => Object.keys(window.WebStudio.graph?.files || {}).sort()),
      await page.evaluate(() => window.__pulseProjectFileListBeforeClear),
      '[' + target.name + '] Clear draft must never remove or alter the project files.');
    lastCheckpoint = target.name + ': clear-draft project integrity assertion passed';
    console.log('[' + target.name + '] clear-draft: project integrity assertion passed');
    assert.equal(await page.locator('#ws-attachment-preview-gallery').isHidden(), true,
      '[' + target.name + '] Clear draft should also clear the visual preview gallery.');
    lastCheckpoint = target.name + ': clear-draft all assertions passed';
    console.log('[' + target.name + '] clear-draft: all assertions passed');

    // Camera capture is a mobile-only affordance. Exercise it only at the
    // mobile viewport; desktop runs validate the standard file picker above.
    if (target.name === 'mobile') {
      await pulse.click();
      const [cameraChooser] = await Promise.all([
        page.waitForEvent('filechooser', { timeout: 10000 }),
        popover.locator('[data-ws-pulse-action="camera"]').click()
      ]);
      const cameraSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360"><rect width="640" height="360" fill="#111827"/><circle cx="320" cy="180" r="108" fill="#e8b64f"/></svg>';
      await cameraChooser.setFiles({name:'camera-capture.svg',mimeType:'image/svg+xml',buffer:Buffer.from(cameraSvg)});
      await page.waitForFunction(() => /camera-capture\.svg/.test(document.getElementById('ws-attachment-strip')?.innerText || ''));
      assert.ok(await page.locator('#ws-attachment-preview-gallery .ws-attachment-preview-card').filter({hasText:'camera-capture.svg'}).count() === 1,
        '[' + target.name + '] Take photo must attach the selected image through the same upload pipeline.');
      await page.locator('#ws-attachment-preview-gallery .ws-attachment-preview-card').filter({hasText:'camera-capture.svg'}).locator('.ws-attachment-preview-remove').click();
      assert.equal(await page.locator('#ws-attachment-preview-gallery .ws-attachment-preview-card').count(), 0,
        '[' + target.name + '] camera attachment can be removed normally.');
    }


    console.log('[' + target.name + '] voice-note diagnostic: starting microphone scenario');
    lastCheckpoint = target.name + ': voice-note setup';
    // Exercise the actual microphone UI without relying on CI hardware: a fake
    // MediaRecorder supplies the same Blob/event contract as a browser recording.
    await input.fill('');
    console.log('[' + target.name + '] voice-note diagnostic: composer cleared');
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) }
      });
      class FakeMediaRecorder {
        constructor(_stream, options = {}) { this.mimeType = options.mimeType || 'audio/webm;codecs=opus'; this.state = 'inactive'; this.handlers = {}; }
        addEventListener(type, handler) { (this.handlers[type] ||= []).push(handler); }
        emit(type, event) { for (const handler of this.handlers[type] || []) handler(event); }
        start() { this.state = 'recording'; setTimeout(() => this.emit('dataavailable', { data: new Blob(['fake recorded voice'], { type: 'audio/webm' }) }), 40); }
        stop() { this.state = 'inactive'; this.emit('stop', {}); }
        static isTypeSupported() { return true; }
      }
      window.MediaRecorder = FakeMediaRecorder;
      window.firebase = {
        auth() {
          return { currentUser: { getIdToken: async () => 'pulse-browser-test-token' } };
        }
      };
      window.OVYXAIService = window.OVYXAIService || {};
      window.__ovyxLastPulseAIRequest = null;
      window.OVYXAIService.generate = async (payload) => {
        window.__ovyxLastPulseAIRequest = payload;
        return { message: 'I received your voice note: ' + payload.prompt };
      };
      window.WebStudio.setMode('ask');
    });
    console.log('[' + target.name + '] voice-note diagnostic: fake recorder installed');
    await mic.click();
    console.log('[' + target.name + '] voice-note diagnostic: microphone clicked');
    await page.locator('#ws-voice-note-panel').waitFor({state:'visible'});
    console.log('[' + target.name + '] voice-note diagnostic: panel visible');
    await page.locator('#ws-voice-note-panel [data-ws-voice-record]').click();
    console.log('[' + target.name + '] voice-note diagnostic: record clicked');
    await page.locator('#ws-voice-note-panel [data-ws-voice-stop]').waitFor({state:'visible'});
    console.log('[' + target.name + '] voice-note diagnostic: stop control visible');
    await page.waitForTimeout(90);
    await page.locator('#ws-voice-note-panel [data-ws-voice-stop]').click();
    console.log('[' + target.name + '] voice-note diagnostic: recording stopped');
    await page.locator('#ws-voice-note-panel [data-ws-voice-player] audio').waitFor({state:'visible'});
    console.log('[' + target.name + '] voice-note diagnostic: audio preview mounted');
    await page.route('**/api/ai/transcribe', async route => {
      const request = route.request();
      const body = request.postDataJSON();
      assert.ok(body && typeof body.audio === 'string' && body.audio.startsWith('data:audio/'),
        '[' + target.name + '] voice-note recording should be sent as audio data, not just an unverified UI event.');
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, transcript: 'Explain this project from my voice note.', wordCount: 7 })
      });
    });
    await page.locator('#ws-voice-note-panel [data-ws-voice-send]').click();
    console.log('[' + target.name + '] voice-note diagnostic: send clicked');
    await page.waitForSelector('#ws-agent-thread .ws-chat-voice-note audio', {state:'visible'});
    console.log('[' + target.name + '] voice-note diagnostic: chat audio mounted');
    await page.waitForFunction(() => (document.getElementById('ws-agent-thread')?.innerText || '').includes('I received your voice note'));
    assert.match(await page.locator('#ws-agent-thread').innerText(), /Explain this project from my voice note\./,
      '[' + target.name + '] the transcript should be sent through the normal OVYX AI response flow.');
    assert.equal(await page.locator('#ws-agent-thread .ws-chat-voice-note audio').count(), 1,
      '[' + target.name + '] sent voice messages should retain a playable voice-note preview in chat.');
    assert.match(await page.evaluate(() => String(window.__ovyxLastPulseAIRequest?.system || '')), /thorough step-by-step response/i,
      '[' + target.name + '] response-depth settings must affect the real AI system instructions.');

    console.log('[' + target.name + '] voice-note diagnostic: first voice flow complete');
    // "Dictate as text" must use the microphone's speech-to-text path and fill
    // the ordinary editable prompt field instead of requiring a voice-note upload.
    lastCheckpoint = target.name + ': dictation fake install';
    console.log('[' + target.name + '] dictation diagnostic: installing fake recognition');
    await page.evaluate(() => {
      class FakeSpeechRecognition {
        constructor() { window.__ovyxDictationRecognition = this; }
        start() {}
        stop() { this.onend?.(); }
      }
      window.SpeechRecognition = FakeSpeechRecognition;
    });
    lastCheckpoint = target.name + ': dictation microphone click';
    console.log('[' + target.name + '] dictation diagnostic: fake recognition installed; clicking microphone');
    await page.locator('#ws-composer-mic').click({ timeout: 15000 });
    console.log('[' + target.name + '] dictation diagnostic: microphone opened panel');
    lastCheckpoint = target.name + ': dictation action click';
    await page.locator('#ws-voice-note-panel [data-ws-voice-dictate]').click({ timeout: 15000 });
    console.log('[' + target.name + '] dictation diagnostic: dictate action clicked');
    lastCheckpoint = target.name + ': dictation recognition wait';
    await page.waitForFunction(() => !!window.__ovyxDictationRecognition, null, { timeout: 15000 });
    console.log('[' + target.name + '] dictation diagnostic: recognition instance created');
    lastCheckpoint = target.name + ': dictation result dispatch';
    await page.evaluate(() => {
      window.__ovyxDictationRecognition.onresult({
        resultIndex: 0,
        results: [[{ transcript: 'Dictated text option works.' }]]
      });
      window.__ovyxDictationRecognition.onend();
    });
    console.log('[' + target.name + '] dictation diagnostic: result and end dispatched');
    lastCheckpoint = target.name + ': dictation input assertion';
    const dictatedValue = await input.inputValue();
    console.log('[' + target.name + '] dictation diagnostic: composer value after result = ' + JSON.stringify(dictatedValue));
    assert.equal(dictatedValue, 'Dictated text option works.',
      '[' + target.name + '] dictation must populate the normal editable prompt field.');
    lastCheckpoint = target.name + ': dictation microphone state assertion';
    const dictatedMicState = await mic.getAttribute('aria-pressed');
    console.log('[' + target.name + '] dictation diagnostic: microphone state after end = ' + JSON.stringify(dictatedMicState));
    assert.equal(dictatedMicState, 'false',
      '[' + target.name + '] microphone listening state must reset when speech recognition ends.');

    // The same composer Stop button must also cancel while a voice note is being transcribed.
    lastCheckpoint = target.name + ': voice cancellation route setup';
    console.log('[' + target.name + '] dictation diagnostic: both dictation assertions passed; preparing cancellation test');
    let stopNavigationCount = 0;
    const stopDialogs = [];
    const countStopNavigation = frame => { if (frame === page.mainFrame()) stopNavigationCount += 1; };
    const captureStopDialog = async dialog => {
      stopDialogs.push(dialog.type());
      console.log('[' + target.name + '] cancellation diagnostic: captured browser dialog ' + dialog.type());
      await dialog.dismiss();
    };
    page.on('framenavigated', countStopNavigation);
    page.on('dialog', captureStopDialog);
    await page.unroute('**/api/ai/transcribe');
    // Exercise the real transcription caller and AbortSignal contract without
    // holding a Playwright-routed network request open after Chromium cancels it.
    await page.evaluate(() => {
      const nativeFetch = window.fetch.bind(window);
      window.__ovyxTranscriptionAbortTest = { started: false, aborted: false, audioPayloadValid: false, signalProvided: false };
      window.fetch = function (input, init = {}) {
        const url = typeof input === 'string' ? input : String(input?.url || '');
        if (!url.includes('/api/ai/transcribe')) return nativeFetch(input, init);
        const state = window.__ovyxTranscriptionAbortTest;
        state.started = true;
        state.signalProvided = !!init.signal;
        try {
          const body = JSON.parse(String(init.body || '{}'));
          state.audioPayloadValid = typeof body.audio === 'string' && body.audio.startsWith('data:audio/');
        } catch {}
        return new Promise((resolve, reject) => {
          const abort = () => {
            state.aborted = true;
            reject(new DOMException('Voice transcription cancelled.', 'AbortError'));
          };
          if (init.signal?.aborted) abort();
          else init.signal?.addEventListener('abort', abort, { once: true });
          if (!init.signal) reject(new Error('OVYX transcription request did not pass an AbortSignal.'));
        });
      };
    });
    const transcriptionStarted = page.waitForFunction(() => window.__ovyxTranscriptionAbortTest?.started === true, null, { timeout: 10000 });
    lastCheckpoint = target.name + ': voice cancellation open panel';
    await mic.click();
    console.log('[' + target.name + '] cancellation diagnostic: voice panel reopened');
    await page.locator('#ws-voice-note-panel [data-ws-voice-record]').click();
    console.log('[' + target.name + '] cancellation diagnostic: recording started');
    await page.locator('#ws-voice-note-panel [data-ws-voice-stop]').waitFor({state:'visible'});
    await page.waitForTimeout(90);
    await page.locator('#ws-voice-note-panel [data-ws-voice-stop]').click();
    console.log('[' + target.name + '] cancellation diagnostic: recording stopped');
    await page.locator('#ws-voice-note-panel [data-ws-voice-send]').waitFor({state:'visible'});
    await page.locator('#ws-voice-note-panel [data-ws-voice-send]').click();
    console.log('[' + target.name + '] cancellation diagnostic: send clicked');
    await transcriptionStarted;
    const transcriptionRequestState = await page.evaluate(() => window.__ovyxTranscriptionAbortTest);
    assert.equal(transcriptionRequestState.audioPayloadValid, true,
      '[' + target.name + '] voice transcription must receive the recorded audio data URL.');
    assert.equal(transcriptionRequestState.signalProvided, true,
      '[' + target.name + '] voice transcription must receive an AbortSignal.');
    console.log('[' + target.name + '] cancellation diagnostic: abort-aware transcription request started');
    await page.waitForFunction(() => document.getElementById('ws-chat-send')?.getAttribute('aria-label') === 'Stop generating', null, {timeout:15000});
    console.log('[' + target.name + '] cancellation diagnostic: composer entered Stop state');
    lastCheckpoint = target.name + ': stop button enabled check';
    const stopEnabled = await bounded(send.isEnabled(), 'reading Stop button enabled state');
    console.log('[' + target.name + '] cancellation diagnostic: Stop button enabled = ' + stopEnabled);
    assert.equal(stopEnabled, true,
      '[' + target.name + '] Stop must remain clickable while the voice note is transcribing.');
    // Stop must be a button action, never a page navigation or browser dialog.
    const stopDialogsBeforeClick = stopDialogs.length;
    stopDialogs.length = 0;
    const initialStopNavigationCount = stopNavigationCount;
    lastCheckpoint = target.name + ': stop button click';
    console.log('[' + target.name + '] cancellation diagnostic: clicking Stop');
    await bounded(send.click({ noWaitAfter: true, timeout: 12000 }), 'clicking Stop button', 15000);
    console.log('[' + target.name + '] cancellation diagnostic: Stop click completed');
    lastCheckpoint = target.name + ': stop click settling';
    await bounded(page.waitForTimeout(100), 'waiting for Stop click handlers');
    const stopPostClickState = await bounded(page.evaluate(() => ({
      composer: window.OVYXComposerDiagnostics?.() || null,
      sendLabel: document.getElementById('ws-chat-send')?.getAttribute('aria-label') || '',
      sendDisabled: !!document.getElementById('ws-chat-send')?.disabled,
      voiceStatus: document.querySelector('#ws-voice-note-panel [data-ws-voice-status]')?.textContent || '',
      pageState: document.readyState
    })), 'reading Stop state immediately after click', 5000).catch(error => ({ diagnosticError:String(error?.message || error) }));
    console.log('[' + target.name + '] cancellation diagnostic: post-click state = ' + JSON.stringify(stopPostClickState));
    console.log('[' + target.name + '] cancellation diagnostic: page closed = ' + page.isClosed());
    page.off('framenavigated', countStopNavigation);
    page.off('dialog', captureStopDialog);
    assert.deepEqual(stopDialogs, [],
      '[' + target.name + '] the Stop control must not open a browser dialog or auth prompt.');
    assert.equal(stopNavigationCount, initialStopNavigationCount,
      '[' + target.name + '] the Stop control must not navigate or reload the page.');
    lastCheckpoint = target.name + ': composer Stop state reset';
    try {
      await bounded(
        page.waitForFunction(() => document.getElementById('ws-chat-send')?.getAttribute('aria-label') === 'Send prompt', null, { timeout: 15000 }),
        'waiting for Stop to restore the Send state', 17000
      );
      console.log('[' + target.name + '] cancellation diagnostic: composer returned to Send state');
    } catch (error) {
      const state = await bounded(page.evaluate(() => window.OVYXComposerDiagnostics?.() || null), 'reading composer state after Stop', 5000).catch(() => null);
      console.error('[' + target.name + '] voice transcription Stop diagnostic: ' + JSON.stringify(state));
      throw error;
    }
    lastCheckpoint = target.name + ': transcription cancelled status';
    await bounded(
      page.waitForFunction(() => (document.querySelector('[data-ws-voice-status]')?.textContent || '').includes('Transcription cancelled'), null, { timeout: 15000 }),
      'waiting for transcription cancellation status', 17000
    );
    console.log('[' + target.name + '] cancellation diagnostic: transcription cancellation confirmed');
    assert.doesNotMatch(await page.locator('#ws-agent-thread').innerText(), /This transcript should be cancelled/,
      '[' + target.name + '] stopping transcription must not submit a late transcript.');
    // The cancellation UX intentionally keeps the recording available for retry.
    // Close that panel before testing unrelated actions elsewhere in the thread.
    await page.locator('#ws-voice-note-panel [data-ws-voice-close]').click();
    await page.locator('#ws-voice-note-panel').waitFor({state:'hidden'});
    await page.unroute('**/api/ai/transcribe');

    lastCheckpoint = target.name + ': voice cancellation and AI stop';
    console.log('[' + target.name + '] checkpoint: voice cancellation and AI stop');
    // Stop must abort the in-flight AI response and restore the same button to Send.
    await page.evaluate(() => {
      window.__ovyxStopTest = { started: false, aborted: false };
      window.OVYXAIService = window.OVYXAIService || {};
      window.OVYXAIService.generate = (_payload, options = {}) => new Promise((_resolve, reject) => {
        const signal = options.signal;
        window.__ovyxStopTest.started = true;
        const abort = () => {
          window.__ovyxStopTest.aborted = true;
          reject(Object.assign(new Error('Request cancelled by user.'), { name: 'AbortError' }));
        };
        if (signal?.aborted) abort();
        else signal?.addEventListener('abort', abort, { once: true });
      });
      window.WebStudio.setMode('ask');
    });
    await input.fill('Please stop this request while it is running.');
    await send.click();
    await page.waitForFunction(() => window.__ovyxStopTest?.started === true && document.getElementById('ws-chat-send')?.getAttribute('aria-label') === 'Stop generating');
    assert.equal(await send.isEnabled(), true, '[' + target.name + '] stop button must remain clickable while OVYX is thinking.');
    await send.click();
    await page.waitForFunction(() => window.__ovyxStopTest?.aborted === true &&
      document.getElementById('ws-chat-send')?.getAttribute('aria-label') === 'Send prompt');
    assert.equal(await page.evaluate(() => window.WebStudio.pendingBuild), false,
      '[' + target.name + '] pressing stop must clear the active thinking state.');
    
    lastCheckpoint = target.name + ': image action and composer growth';
    console.log('[' + target.name + '] checkpoint: image action and composer growth');
    await pulse.click();
    await popover.locator('[data-ws-pulse-action="image"]').click();
    assert.match(await input.inputValue(), /^Create an image of\s*$/, '[' + target.name + '] Create image should prepare a normal chat prompt, not open a separate studio.');
    assert.equal(await popover.isVisible(), false, '[' + target.name + '] pulse menu should close after selecting Create image.');

    await input.fill('Build a premium website.\nAdd a responsive hero section.\nKeep the existing project architecture and test every visible interaction.');
    const expandedHeight = await input.evaluate(el => el.getBoundingClientRect().height);
    assert.ok(expandedHeight > shortPromptHeight, '[' + target.name + '] prompt should grow when longer text is entered.');
    assert.ok(expandedHeight <= 190, '[' + target.name + '] prompt should stop growing at its configured maximum.');

    const visibleToolButtons = await page.locator('#ws-chat-composer .ovyx-ws-tools-left > button:visible').evaluateAll(nodes => nodes.map(node => node.id));
    assert.deepEqual(visibleToolButtons, ['ws-pulse-trigger', 'ws-composer-mic'], '[' + target.name + '] only pulse and microphone should remain outside the pulse menu.');

    lastCheckpoint = target.name + ': generated image action';
    console.log('[' + target.name + '] checkpoint: generated image action');
    // Route the real chat action to the existing image endpoint with a tiny
    // fixture image; the test validates UI wiring without consuming AI quota.
    let imageGenerationRouteHit = false;
    let imageGenerationRouteResolve;
    const imageGenerationRoute = new Promise(resolve => { imageGenerationRouteResolve = resolve; });
    await page.route('**/api/ai/image-generation', async route => {
      imageGenerationRouteHit = true;
      imageGenerationRouteResolve();
      console.log('[' + target.name + '] generated-image diagnostic: image endpoint intercepted');
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'cache-control': 'no-store' },
        body: JSON.stringify({
          ok: true,
          image: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/eLkAAAAASUVORK5CYII='
        })
      });
    });
    await page.evaluate(() => {
      window.firebase = {
        auth() {
          return { currentUser: { getIdToken: async () => 'pulse-browser-test-token' } };
        }
      };
    });
    const imagePreflight = await page.evaluate(() => {
      const W = window.WebStudio;
      const submit = W?.submitPrompt;
      const imageAware = !!(submit?.__ovyxPulseImageAware || submit?.__ovyxOriginalSubmit?.__ovyxPulseImageAware ||
        submit?.__ovyxOriginalSubmit?.__ovyxOriginalSubmit?.__ovyxPulseImageAware);
      return {
        imageAwareSubmitInstalled: imageAware,
        pendingBuild: !!W?.pendingBuild,
        liveAiActive: !!W?.liveAiActive,
        aiFrozen: !!W?.aiFrozen,
        attachmentCount: Array.isArray(W?.attachments) ? W.attachments.length : -1,
        firebaseUserAvailable: !!window.firebase?.auth?.()?.currentUser,
        composer: window.OVYXComposerDiagnostics?.() || null
      };
    });
    console.log('[' + target.name + '] generated-image diagnostic: preflight = ' + JSON.stringify(imagePreflight));
    await input.fill('Create a beautiful cinematic hero image for a fintech homepage.');
    lastCheckpoint = target.name + ': generated image submit click';
    await send.click();
    console.log('[' + target.name + '] generated-image diagnostic: send click completed');
    await Promise.race([
      imageGenerationRoute,
      new Promise(resolve => setTimeout(resolve, 5000))
    ]);
    console.log('[' + target.name + '] generated-image diagnostic: route hit = ' + imageGenerationRouteHit);
    lastCheckpoint = target.name + ': generated image preview wait';
    try {
      await page.waitForSelector('#ws-agent-thread .ws-generated-image-card img', { state: 'visible', timeout: 12000 });
    } catch (error) {
      const imageFailureState = await bounded(page.evaluate(() => ({
        composer: window.OVYXComposerDiagnostics?.() || null,
        pendingBuild: !!window.WebStudio?.pendingBuild,
        liveAiActive: !!window.WebStudio?.liveAiActive,
        aiFrozen: !!window.WebStudio?.aiFrozen,
        attachmentCount: Array.isArray(window.WebStudio?.attachments) ? window.WebStudio.attachments.length : -1,
        promptValue: document.getElementById('ws-chat-input')?.value || '',
        threadText: document.getElementById('ws-agent-thread')?.innerText || ''
      })), 'reading generated-image failure state', 5000).catch(() => null);
      console.error('[' + target.name + '] generated-image diagnostic: failure state = ' + JSON.stringify(imageFailureState));
      throw error;
    }
    const generatedImageSrc = await page.locator('#ws-agent-thread .ws-generated-image-card img').getAttribute('src');
    assert.ok(generatedImageSrc && generatedImageSrc.startsWith('data:image/png;base64,'),
      '[' + target.name + '] image requests must render inside the existing chat.');

    // Use the real file picker here too; do not await a synthetic FileReader
    // created inside page.evaluate, which can remain pending in headless CI.
    await pulse.click();
    const [siteBriefChooser] = await Promise.all([
      page.waitForEvent('filechooser', { timeout: 10000 }),
      popover.locator('#ws-attach-btn').click()
    ]);
    await siteBriefChooser.setFiles({ name: 'site-brief.txt', mimeType: 'text/plain', buffer: Buffer.from('keep this existing brief') });
    await page.waitForFunction(() => /site-brief\.txt/.test(document.getElementById('ws-attachment-strip')?.innerText || ''));
    await page.waitForFunction(() => (window.WebStudio?.attachments || []).some(item => item.name === 'site-brief.txt' && item.status === 'ready'));
    assert.match(await page.locator('#ws-attachment-strip').innerText(), /site-brief\.txt/,
      '[' + target.name + '] fixture attachment must be fully read and staged before using the generated image.');

    await page.evaluate(() => {
      const W = window.WebStudio;
      if (W && typeof W.renderAttachments === 'function' && !W.renderAttachments.__ovyxDiagnosticWrapped) {
        const original = W.renderAttachments;
        const wrapped = function () {
          console.log('[OVYX generated-image diagnostic] renderAttachments entered');
          const result = original.apply(this, arguments);
          console.log('[OVYX generated-image diagnostic] renderAttachments returned');
          return result;
        };
        wrapped.__ovyxDiagnosticWrapped = true;
        W.renderAttachments = wrapped;
      }
      if (W && typeof W.setMode === 'function' && !W.setMode.__ovyxDiagnosticWrapped) {
        const original = W.setMode;
        const wrapped = function () {
          console.log('[OVYX generated-image diagnostic] setMode entered');
          const result = original.apply(this, arguments);
          console.log('[OVYX generated-image diagnostic] setMode returned');
          return result;
        };
        wrapped.__ovyxDiagnosticWrapped = true;
        W.setMode = wrapped;
      }
      const input = document.getElementById('ws-chat-input');
      input?.addEventListener('input', () => console.log('[OVYX generated-image diagnostic] composer input event completed'), { once: true });
      input?.addEventListener('focus', () => console.log('[OVYX generated-image diagnostic] composer focus event completed'), { once: true });
    });
    console.log('[' + target.name + '] generated-image action: click dispatch starting');
    // The composer is a fixed overlay over the conversation viewport. Give
    // the scroll content enough temporary bottom room to move message actions
    // completely above the composer (scrollIntoView alone cannot do that when
    // the scroll container has no room beyond its natural scrollHeight).
    await page.evaluate(() => {
      const scroll = document.getElementById('ws-chat-scroll');
      const composer = document.querySelector('#view-webstudio .ovyx-ws-composer-wrap');
      if (scroll && composer) {
        const composerHeight = Math.ceil(composer.getBoundingClientRect().height);
        scroll.style.setProperty('padding-bottom', (composerHeight + 32) + 'px', 'important');
        scroll.scrollTop = scroll.scrollHeight;
      }
    });
    const useGeneratedImage = page.locator('#ws-agent-thread [data-ovyx-use-generated-image]');
    await useGeneratedImage.scrollIntoViewIfNeeded();
    await page.waitForTimeout(100);
    try {
      await Promise.race([
        useGeneratedImage.click({ timeout: 8000, noWaitAfter: true }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Generated-image action did not return within 12 seconds; browser main-thread or click handler may be blocked.')), 12000))
      ]);
    } catch (error) {
      const diagnostic = await Promise.race([
        page.evaluate(() => ({
          buttonCount: document.querySelectorAll('#ws-agent-thread [data-ovyx-use-generated-image]').length,
          attachmentStripHidden: document.getElementById('ws-attachment-strip')?.hidden,
          attachmentNames: (window.WebStudio?.attachments || []).map(item => item.name),
          promptValue: document.getElementById('ws-chat-input')?.value,
        })).catch(e => ({ pageEvaluationError: String(e?.message || e) })),
        new Promise(resolve => setTimeout(() => resolve({ pageEvaluationError: 'Page evaluation timed out because the browser renderer is unresponsive.' }), 1500))
      ]);
      console.error('[' + target.name + '] generated-image click diagnostic: ' + JSON.stringify(diagnostic));
      throw error;
    }
    console.log('[' + target.name + '] generated-image action: click dispatch returned');
    const generatedImageDiagnostic = await page.evaluate(() => ({
      attachmentNames: (window.WebStudio?.attachments || []).map(item => item.name),
      attachmentCount: window.WebStudio?.attachments?.length || 0,
      attachmentStripHidden: document.getElementById('ws-attachment-strip')?.hidden,
      attachmentStripHtml: document.getElementById('ws-attachment-strip')?.innerHTML?.slice(0, 1800) || '',
      imageStoreKeys: Object.keys(window.__OVYXGeneratedChatImages || {}),
      generatedButtonId: document.querySelector('#ws-agent-thread [data-ovyx-use-generated-image]')?.getAttribute('data-ovyx-use-generated-image') || ''
    })).catch(error => ({ diagnosticError: String(error?.message || error) }));
    console.log('[' + target.name + '] generated-image post-click state: ' + JSON.stringify(generatedImageDiagnostic));
    await page.waitForSelector('#ws-attachment-strip:not([hidden]) .ovyx-ws-attachment-chip', { state: 'visible', timeout: 8000 });
    console.log('[' + target.name + '] generated-image action: attachment strip updated');
    const stagedAttachmentText = await page.locator('#ws-attachment-strip').innerText();
    assert.match(stagedAttachmentText, /site-brief\.txt/,
      '[' + target.name + '] using a generated image must preserve existing file attachments.');
    assert.match(stagedAttachmentText, /ovyx-generated-image\.png/,
      '[' + target.name + '] generated image must be attached as a normal website prompt attachment.');
    assert.match(await input.inputValue(), /^Use the attached generated image/,
      '[' + target.name + '] using the image must prepare a normal Web Studio build prompt.');
    assert.equal(await page.locator('#ws-mode-trigger-label').textContent(), 'Build',
      '[' + target.name + '] using the image must return the composer to Build mode.');

    await page.waitForFunction(() => document.getElementById('ws-code-workspace')?.hidden === true);
    lastCheckpoint = target.name + ': all viewport assertions passed; closing page';
    await page.close();
  }
  console.log('OVYX Web Studio pulse composer browser checks passed on desktop and mobile.');
} catch (error) {
  console.error('[pulse-composer] test failure at ' + lastCheckpoint + ': ' + String(error?.stack || error));
  throw error;
} finally {
  // A failing browser assertion must be reported even if Chromium is slow to
  // shut down after a fake media/recognition scenario.
  await Promise.race([
    browser.close().catch(error => console.error('[pulse-composer] browser shutdown failed: ' + String(error?.message || error))),
    new Promise(resolve => setTimeout(resolve, 5000))
  ]);
  clearTimeout(testWatchdog);
}
