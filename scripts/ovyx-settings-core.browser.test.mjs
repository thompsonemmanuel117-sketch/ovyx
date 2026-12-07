import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { readFile } from 'node:fs/promises';
import { installOwnerBrowserApiFixtures } from './ovyx-owner-browser-api-fixtures.mjs';

const baseURL = String(process.env.OVYX_E2E_BASE_URL || '').trim();
if (!baseURL) throw new Error('OVYX_E2E_BASE_URL must point to the local or deployed OVYX Pages app.');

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
    const context = await browser.newContext({ viewport: target.viewport, acceptDownloads: true });
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    await installOwnerBrowserApiFixtures(page);
    const pageErrors = [];

    await page.addInitScript(() => {
      // Keep every late route-restoration source consistent for this Settings-only
      // test. The shell restores runtime.session.v4 again after initial boot; if
      // it still says Home/Web Studio, that valid restoration can hide Settings
      // after the test's own Router.go('settings').
      let session = {};
      try { session = JSON.parse(localStorage.getItem('ovyx.runtime.session.v4') || '{}'); } catch (_) {}
      localStorage.setItem('ovyx.runtime.route.v18', 'settings');
      localStorage.setItem('ovyx.settings.last-view.v1', 'settings');
      localStorage.setItem('ovyx.runtime.session.v4', JSON.stringify({ ...session, route: 'settings' }));

      if (localStorage.getItem('__ovyxSettingsCoreFixtureV1') !== '1') {
        const initialTheme = {
          mode: 'dark',
          accentColor: '#F59E0B',
          backgroundColor: '#050607',
          sidebarColor: '#050607',
          cardColor: '#0B0D10',
          borderColor: '#1B222A',
          textColor: '#F8FAFC',
          mutedColor: '#94A3B8',
          density: 'balanced',
          scale: 'balanced',
          motion: 'full',
        };
        localStorage.setItem('ovyx-theme', JSON.stringify(initialTheme));
        localStorage.removeItem('ovyx.appearance.v3');
        localStorage.removeItem('ovyx.theme.lab.v1');
        localStorage.setItem('__ovyxSettingsCoreFixtureV1', '1');
      }
      window.__settingsThemeAppliedEvents = [];
      window.__settingsAppearanceCanonicalizedEvents = [];
      document.addEventListener('ovyx:theme-applied', event => {
        window.__settingsThemeAppliedEvents.push(String(event.detail?.reason || ''));
      });
      window.addEventListener('ovyx:appearance-canonicalized', event => {
        window.__settingsAppearanceCanonicalizedEvents.push(String(event.detail?.reason || ''));
      });
    });

    page.on('pageerror', error => pageErrors.push(error.message));
    const response = await page.goto(baseURL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    assert.ok(response && response.status() < 400, '[' + target.name + '] OVYX app did not load.');
    await page.waitForFunction(
      () => typeof window.Router?.go === 'function'
        && typeof window.OVYXSettings?.show === 'function'
        && typeof window.ThemeContext?.get === 'function',
      null,
      { timeout: 45000 },
    );

    await waitForRouteRestore(page);

    // Mobile Cancel must roll back only the current task's project snapshot and
    // preserve the other projects. Use temporary browser-local state and restore it
    // after the assertion so this test cannot contaminate later Settings cases.
    const cancelRun = await page.evaluate(async () => {
      const studio = window.WebStudio;
      const button = document.getElementById('ws-task-cancel');
      let state = window.KernelState;
      if (!studio || typeof studio.cancelActiveTask !== 'function' || !button || !state) return { available: false };
      const clone = value => JSON.parse(JSON.stringify(value));
      const original = {
        kernelState: window.KernelState,
        projects: state.projects,
        activeProject: state.activeProject,
        graph: studio.graph,
        pendingBuild: studio.pendingBuild,
        liveAiActive: studio.liveAiActive,
        abort: studio.activeAbortController,
        abortActiveAi: studio.abortActiveAi,
        taskGeneration: studio.__ovyxTaskGeneration,
        taskInFlightCount: studio.__ovyxTaskInFlightCount,
        snapshot: studio.__ovyxTaskRollbackSnapshot,
        method: studio.__ovyxActiveTaskMethod,
        thread: clone(studio.thread || []),
        requestEpoch: studio.requestEpoch,
        aiFrozen: studio.aiFrozen,
        activeMessageIndex: studio.activeMessageIndex,
        editingMessageIndex: studio.editingMessageIndex,
      };
      const storage = Array.from({ length: localStorage.length }, (_, i) => {
        const key = localStorage.key(i); return [key, key == null ? null : localStorage.getItem(key)];
      }).filter(pair => pair[0] != null);
      const testId = '__ovyx_cancel_safety_browser_test__';
      const otherSignature = projects => JSON.stringify((projects || [])
        .filter(project => String(project?.id || '') !== testId)
        .map(project => ({ id: project.id, name: project.name, updatedAt: project.updatedAt,
          pages: (project.pages || []).map(page => ({ id: page.id, name: page.name, slug: page.slug })) })));
      const otherBefore = otherSignature(original.projects);
      let summary = { available: true };
      try {
        const baselineHtml = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Cancel safety fixture</title></head><body><main><h1>Project before task</h1></main></body></html>';
        const baselineGraph = {
          version: 2,
          entry: 'src/pages/Home.html',
          files: {
            'src/pages/Home.html': { type: 'text/html', content: baselineHtml, updatedAt: Date.now() },
            'src/styles.css': { type: 'text/css', content: 'body{margin:0;font-family:Arial,sans-serif}', updatedAt: Date.now() },
            'src/main.js': { type: 'text/javascript', content: '// Cancel safety fixture.\\n', updatedAt: Date.now() },
            'package.json': { type: 'application/json', content: JSON.stringify({ name: 'cancel-safety-fixture', private: true, dependencies: {} }), updatedAt: Date.now() },
          },
          updatedAt: Date.now(),
        };
        let baselineProject = {
          id: testId,
          name: 'Baseline project',
          description: 'Disposable local-only cancellation regression fixture.',
          status: 'draft',
          updatedAt: Date.now(),
          pages: [{
            id: 'baseline-page',
            name: 'Home',
            slug: '/',
            sections: [{
              id: 'baseline-section',
              type: 'hero',
              content: { heading: 'Project before task', subheading: 'Cancellation fixture.', cta: 'Preview' },
              styles: { display: 'flex', minHeight: '220px', padding: '24px', color: '#ffffff', background: '#090a0d' },
            }],
          }],
          assets: [],
          revisions: [],
          ovyxGraph: clone(baselineGraph),
        };
        state.projects = [...(original.projects || []), baselineProject];
        state.activeProject = baselineProject;
        studio.graph = clone(baselineGraph);
        // Register and reopen the temporary fixture through ProjectStore. A project
        // that exists only in KernelState is not representative of a saved workspace:
        // ProjectStore.save normalizes its own persisted list and may correctly drop it.
        try { window.ProjectStore && window.ProjectStore.save && window.ProjectStore.save(); } catch (_) {}
        try { if (window.ProjectStore?.open) await window.ProjectStore.open(testId); } catch (_) {}
        state = window.KernelState || state;
        baselineProject = state.activeProject && String(state.activeProject.id || '') === testId
          ? state.activeProject
          : ((state.projects || []).find(project => String(project?.id || '') === testId) || baselineProject);
        state.projects = [...(state.projects || original.projects || []).filter(project => String(project?.id || '') !== testId), baselineProject];
        state.activeProject = baselineProject;
        studio.graph = clone(baselineGraph);
        baselineProject.ovyxGraph = clone(baselineGraph);
        studio.pendingBuild = true;
        studio.liveAiActive = true;
        studio.requestEpoch = Number(studio.requestEpoch || 0) + 1;
        let abortCalled = false;
        studio.activeAbortController = { abort() { abortCalled = true; } };
        // Simulate an app helper that clears its controller reference before the
        // caller can inspect it. The cancellation module must still abort the captured request.
        studio.abortActiveAi = function () { this.activeAbortController = null; };
        studio.__ovyxTaskRollbackSnapshot = {
          projectId: testId, project: clone(baselineProject), graph: clone(baselineGraph), startedAt: Date.now()
        };
        studio.__ovyxActiveTaskMethod = 'runBuildAgent';

        baselineProject.name = 'Partially changed project';
        baselineProject.pages.push({ id: 'temporary-page', name: 'Temporary page', slug: 'temporary' });
        studio.graph.files['src/pages/Home.html'].content = '<!doctype html><html><body>Partial AI output</body></html>';
        baselineProject.ovyxGraph = clone(studio.graph);

        studio.renderThread();
        // App-level background cloud sync may reconcile KernelState during this
        // test. Re-establish the isolated task project synchronously immediately
        // before dispatching Cancel, so the assertion tests cancellation rather
        // than a race with unrelated project synchronization.
        window.KernelState = state;
        state.projects = [...(original.projects || []), baselineProject];
        state.activeProject = baselineProject;
        studio.graph = clone(baselineProject.ovyxGraph);
        studio.__ovyxTaskRollbackSnapshot = {
          projectId: testId, project: clone({
            ...baselineProject,
            name: 'Baseline project',
            pages: [{
              id: 'baseline-page',
              name: 'Home',
              slug: '/',
              sections: [{
                id: 'baseline-section',
                type: 'hero',
                content: { heading: 'Project before task', subheading: 'Cancellation fixture.', cta: 'Preview' },
                styles: { display: 'flex', minHeight: '220px', padding: '24px', color: '#ffffff', background: '#090a0d' },
              }],
            }],
            ovyxGraph: baselineGraph
          }),
          graph: clone(baselineGraph), startedAt: Date.now()
        };
        studio.pendingBuild = true;
        studio.liveAiActive = true;
        studio.__ovyxActiveTaskMethod = 'runBuildAgent';
        summary.activeProjectIdBeforeCancel = String(state.activeProject?.id || '');
        summary.projectCollectionEntryBeforeCancel = state.projects.find(project => String(project?.id || '') === testId)?.name || null;
        summary.visibleWhileRunning = button.hidden === false;
        if (window.innerWidth <= 767 && typeof PointerEvent === 'function') {
          const pointer = { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 17, isPrimary: true };
          button.dispatchEvent(new PointerEvent('pointerdown', pointer));
          button.dispatchEvent(new PointerEvent('pointerup', pointer));
          button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
        } else {
          button.click();
        }
        summary.hiddenAfterCancel = button.hidden;
        summary.abortCalled = abortCalled;
        summary.pendingAfterCancel = Boolean(studio.pendingBuild);
        summary.taskInFlightCountAfterCancel = Number(studio.__ovyxTaskInFlightCount || 0);
        summary.composerBusyAfterCancel = !!document.getElementById('ws-chat-composer')?.hasAttribute('aria-busy')
          || !!document.getElementById('ws-chat-send')?.hasAttribute('aria-busy');
        summary.controllerClearedAfterCancel = studio.activeAbortController == null;
        summary.generationAdvanced = Number(studio.__ovyxTaskGeneration || 0) > Number(original.taskGeneration || 0);
        // Cancel/render can replace the global KernelState object. Assert the live
        // workspace state that the user actually sees, not a stale pre-render reference.
        const stateAfterCancel = window.KernelState || state;
        summary.globalStateChanged = stateAfterCancel !== state;
        summary.activeProjectIdAfterCancel = String(stateAfterCancel.activeProject?.id || '');
        summary.activeProjectNameAfterCancel = String(stateAfterCancel.activeProject?.name || '');
        summary.activePageIdsAfterCancel = (stateAfterCancel.activeProject?.pages || []).map(page => String(page?.id || ''));
        summary.graphHtmlAfterCancel = String(studio.graph?.files?.['src/pages/Home.html']?.content || '').slice(0, 220);
        summary.projectCollectionEntry = (stateAfterCancel.projects || []).find(project => String(project?.id || '') === testId)?.name || null;
        summary.restoredActiveProject = stateAfterCancel.activeProject?.name === 'Baseline project'
          && (stateAfterCancel.activeProject?.pages || []).some(page => page.id === 'baseline-page')
          && !(stateAfterCancel.activeProject?.pages || []).some(page => page.id === 'temporary-page')
          && String(studio.graph?.files?.['src/pages/Home.html']?.content || '').includes('Project before task');
        summary.otherProjectsPreserved = otherSignature(stateAfterCancel.projects) === otherBefore;
        summary.cancelMethodReturnedSafely = studio.__ovyxTaskRollbackSnapshot == null;
      } finally {
        const restoreState = original.kernelState || state;
        window.KernelState = restoreState;
        restoreState.projects = original.projects;
        restoreState.activeProject = original.activeProject;
        studio.graph = original.graph;
        studio.pendingBuild = original.pendingBuild;
        studio.liveAiActive = original.liveAiActive;
        studio.activeAbortController = original.abort;
        studio.abortActiveAi = original.abortActiveAi;
        studio.__ovyxTaskGeneration = original.taskGeneration;
        studio.__ovyxTaskInFlightCount = original.taskInFlightCount;
        studio.__ovyxTaskRollbackSnapshot = original.snapshot;
        studio.__ovyxActiveTaskMethod = original.method;
        studio.thread = original.thread;
        studio.requestEpoch = original.requestEpoch;
        studio.aiFrozen = original.aiFrozen;
        studio.activeMessageIndex = original.activeMessageIndex;
        studio.editingMessageIndex = original.editingMessageIndex;
        try { studio.renderThread(); } catch (_) {}
        localStorage.clear();
        storage.forEach(([key, value]) => localStorage.setItem(key, value));
      }
      return summary;
    });
    assert.equal(cancelRun.available, true, '[' + target.name + '] The shared project-scoped Cancel module must be wired. Details: ' + JSON.stringify(cancelRun));
    assert.equal(cancelRun.activeProjectIdBeforeCancel, '__ovyx_cancel_safety_browser_test__', '[' + target.name + '] Cancellation fixture must own the active project at click time. Details: ' + JSON.stringify(cancelRun));
    assert.equal(cancelRun.projectCollectionEntryBeforeCancel, 'Partially changed project', '[' + target.name + '] Cancellation fixture must remain in the current project list at click time. Details: ' + JSON.stringify(cancelRun));
    assert.equal(cancelRun.visibleWhileRunning, true, '[' + target.name + '] Cancel must appear during an active task.');
    assert.equal(cancelRun.hiddenAfterCancel, true, '[' + target.name + '] Cancel must hide after stopping the task.');
    assert.equal(cancelRun.abortCalled, true, '[' + target.name + '] Cancel must abort the captured AI request even if the app helper clears its reference.');
    assert.equal(cancelRun.pendingAfterCancel, false, '[' + target.name + '] Cancel must clear the active task state.');
    assert.equal(cancelRun.taskInFlightCountAfterCancel, 0, '[' + target.name + '] Cancel must release the in-flight task counter.');
    assert.equal(cancelRun.composerBusyAfterCancel, false, '[' + target.name + '] Cancel must clear stale busy indicators from the mobile composer.');
    assert.equal(cancelRun.controllerClearedAfterCancel, true, '[' + target.name + '] Cancel must release the active abort-controller reference.');
    assert.equal(cancelRun.generationAdvanced, true, '[' + target.name + '] Cancel must invalidate stale promise-finally callbacks.');
    assert.equal(cancelRun.restoredActiveProject, true, '[' + target.name + '] Cancel must restore the active project to its task-start snapshot. Details: ' + JSON.stringify(cancelRun));
    assert.equal(cancelRun.otherProjectsPreserved, true, '[' + target.name + '] Cancel must preserve every other project.');
    assert.equal(cancelRun.cancelMethodReturnedSafely, true, '[' + target.name + '] Task rollback snapshot must be cleared after cancellation.');

    await page.evaluate(() => window.Router.go('settings'));
    await page.locator('#view-settings').waitFor({ state: 'visible' });

    // The visible Settings Profile panel must have one renderer and one set of
    // identity fields. Verify first open, then a real refresh and re-hydration.
    const assertSingleProfileRenderer = async stage => {
      await page.locator('#view-settings [data-settings-panel="profile"] #set-profile-name').waitFor({ state: 'visible' });
      assert.equal(await page.locator('#view-settings [data-settings-panel="profile"]').count(), 1,
        '[' + target.name + '] ' + stage + ' must contain exactly one Profile panel.');
      assert.equal(await page.locator('[data-settings-panel="profile"]').count(), 1,
        '[' + target.name + '] ' + stage + ' must not mount another Profile panel outside Settings.');
      assert.equal(await page.locator('#view-settings [data-settings-panel="profile"] #set-profile-name').count(), 1,
        '[' + target.name + '] ' + stage + ' must expose exactly one canonical display-name field.');
      assert.equal(await page.locator('#set-profile-name-legacy').count(), 0,
        '[' + target.name + '] Retired legacy Profile fields must not compete with the current renderer.');
    };
    await page.evaluate(() => window.OVYXSettings.show('profile'));
    await assertSingleProfileRenderer('Initial Profile open');

    await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(
      () => typeof window.Router?.go === 'function'
        && typeof window.OVYXSettings?.show === 'function'
        && typeof window.ThemeContext?.get === 'function',
      null,
      { timeout: 45000 },
    );
    await waitForRouteRestore(page);
    await page.evaluate(() => window.OVYXSettings.show('profile'));
    await assertSingleProfileRenderer('Profile after refresh');
    await page.evaluate(() => window.OVYXSettings.show('general'));

    // Regression: Personal Connections must only occupy its own Settings
    // category and must release all special visibility state on every other tab.
    const settingsCategories = await page.locator('#view-settings [data-settings-nav]').evaluateAll(nodes =>
      Array.from(new Set(nodes.map(node => String(node.dataset.settingsNav || '').trim()).filter(Boolean)))
    );
    assert.ok(settingsCategories.includes('connections'), '[' + target.name + '] Personal Connections must remain available as a real Settings category.');
    for (const category of settingsCategories) {
      await page.evaluate(id => window.OVYXSettings.show(id), category);
      await page.waitForFunction(expected => {
        const root = document.getElementById('view-settings');
        const panel = root?.querySelector('[data-settings-panel="connections"]');
        const active = String(window.OVYXSettings?.current || '') === 'connections';
        return !!panel && panel.hidden === !active && panel.classList.contains('is-v91-active') === active;
      }, category, { timeout: 1500 }).catch(() => {});
      const panelState = await page.evaluate(() => {
        const root = document.getElementById('view-settings');
        const connection = root?.querySelector('[data-settings-panel="connections"]');
        const activeNav = root?.querySelector('[data-settings-nav].active');
        return {
          current: String(window.OVYXSettings?.current || ''),
          activeNav: String(activeNav?.dataset.settingsNav || ''),
          connectionHidden: !!connection?.hidden,
          connectionActiveClass: !!connection?.classList.contains('is-v91-active'),
          connectionDisplay: connection ? getComputedStyle(connection).display : 'missing',
          connectionInlineDisplayPriority: connection?.style.getPropertyPriority('display') || ''
        };
      });
      assert.equal(panelState.current, category, '[' + target.name + '] Selecting ' + category + ' must preserve that selected Settings category.');
      assert.equal(panelState.activeNav, category, '[' + target.name + '] The active Settings nav must match ' + category + '.');
      const connectionShouldShow = category === 'connections';
      assert.equal(panelState.connectionHidden, !connectionShouldShow, '[' + target.name + '] Connections hidden state must match selection of ' + category + '.');
      assert.equal(panelState.connectionActiveClass, connectionShouldShow, '[' + target.name + '] Connections must not remain active beneath ' + category + '.');
      assert.equal(panelState.connectionDisplay !== 'none', connectionShouldShow, '[' + target.name + '] Personal Connections must not remain visible outside its own category.');
      assert.equal(panelState.connectionInlineDisplayPriority, '', '[' + target.name + '] The Connections guard must not pin display with an inline !important override.');
    }

    await page.evaluate(() => window.OVYXSettings.show('appearance'));
    // Appearance: one click must have one canonical owner, one preview, and no premature storage write.
    await page.evaluate(() => window.OVYXSettings.show('appearance'));
    const appearance = page.locator('[data-settings-panel="appearance"]');
    await appearance.locator('[data-appearance-save]').waitFor({ state: 'visible' });
    // The Settings shell has delayed appearance-open synchronization. Let that
    // initial panel transition settle before counting events from a user click.
    await page.waitForFunction(
      () => window.__settingsThemeAppliedEvents?.includes('appearance-open'),
      null,
      { timeout: 10000 },
    );
    await page.waitForTimeout(350);
    const savedBefore = await page.evaluate(() => JSON.parse(localStorage.getItem('ovyx-theme') || '{}'));
    await page.evaluate(() => {
      window.__settingsThemeAppliedEvents.length = 0;
      window.__settingsAppearanceCanonicalizedEvents.length = 0;
      window.__settingsPreviewCallStacks = [];
      const context = window.ThemeContext;
      const originalPreview = context.preview.bind(context);
      context.preview = function (patch) {
        window.__settingsPreviewCallStacks.push(String(new Error('ThemeContext.preview call').stack || ''));
        return originalPreview(patch);
      };
    });
    await appearance.locator('[data-mode="light"]').click();
    await page.waitForFunction(() => window.ThemeContext?.get?.().mode === 'light', null, { timeout: 15000 });
    assert.equal(await page.evaluate(() => window.ThemeContext.isDirty()), true,
      '[' + target.name + '] choosing a mode must create an unsaved preview.');
    assert.equal((await page.evaluate(() => JSON.parse(localStorage.getItem('ovyx-theme') || '{}'))).mode, savedBefore.mode,
      '[' + target.name + '] previewing a mode must not prematurely write saved appearance.');
    let events = await page.evaluate(() => ({
      applied: [...window.__settingsThemeAppliedEvents],
      canonicalized: [...window.__settingsAppearanceCanonicalizedEvents],
    }));
    const previewTraces = await page.evaluate(() => window.__settingsPreviewCallStacks || []);
    assert.equal(events.applied.filter(reason => reason === 'preview').length, 1,
      '[' + target.name + '] a single mode click must apply exactly one preview; details=' + JSON.stringify({ events, previewTraces }));
    assert.equal(events.canonicalized.filter(reason => reason === 'mode-change').length, 1,
      '[' + target.name + '] a single mode click must have one canonical appearance action.');

    await page.evaluate(() => {
      window.__settingsThemeAppliedEvents.length = 0;
      window.__settingsAppearanceCanonicalizedEvents.length = 0;
    });
    await appearance.locator('[data-appearance-cancel]').click();
    await page.waitForFunction(() => window.ThemeContext?.isDirty?.() === false, null, { timeout: 15000 });
    assert.equal((await page.evaluate(() => JSON.parse(localStorage.getItem('ovyx-theme') || '{}'))).mode, savedBefore.mode,
      '[' + target.name + '] Cancel must leave saved appearance unchanged.');
    assert.equal((await page.evaluate(() => window.ThemeContext.get().mode)), savedBefore.mode);
    events = await page.evaluate(() => ({
      applied: [...window.__settingsThemeAppliedEvents],
      canonicalized: [...window.__settingsAppearanceCanonicalizedEvents],
    }));
    assert.equal(events.applied.filter(reason => reason === 'cancel').length, 1,
      '[' + target.name + '] Cancel must restore the preview exactly once.');

    // Cancelling a custom colour edit must also roll back the Theme Lab's
    // locally persisted draft and its visible controls, not just shell colors.
    const labBeforeCancel = await page.evaluate(() => ({
      customThemeIds: Object.keys(window.OVYXThemeLab?.state?.customThemes || {}).sort(),
      savedAccent: JSON.parse(localStorage.getItem('ovyx-theme') || '{}').accentColor,
    }));
    await page.evaluate(() => window.OVYXThemeLab.update('accent', '#AA7733'));
    await page.waitForFunction(() => window.ThemeContext?.get?.().accentColor === '#AA7733'
      && window.OVYXThemeLab?.state?.custom?.accent === '#AA7733', null, { timeout: 10000 });
    assert.equal(await page.evaluate(() => window.OVYXThemeLab?.state?.custom?.accent), '#AA7733',
      '[' + target.name + '] Theme Lab should reflect the unsaved custom colour draft before Cancel.');
    await appearance.locator('[data-appearance-cancel]').click();
    await page.waitForFunction(() => window.ThemeContext?.isDirty?.() === false
      && window.OVYXThemeLab?.state?.custom?.accent === JSON.parse(localStorage.getItem('ovyx-theme') || '{}').accentColor,
      null,
      { timeout: 15000 },
    );
    const labAfterCancel = await page.evaluate(() => ({
      customAccent: window.OVYXThemeLab?.state?.custom?.accent,
      inputAccent: document.querySelector('[data-theme-hex="accent"]')?.value?.toUpperCase(),
      customThemeIds: Object.keys(window.OVYXThemeLab?.state?.customThemes || {}).sort(),
      savedAccent: JSON.parse(localStorage.getItem('ovyx-theme') || '{}').accentColor,
    }));
    assert.equal(labAfterCancel.customAccent, labBeforeCancel.savedAccent,
      '[' + target.name + '] Cancel must restore the saved custom colour draft.');
    assert.equal(labAfterCancel.inputAccent, labBeforeCancel.savedAccent,
      '[' + target.name + '] Cancel must restore the visible Theme Lab colour control.');
    assert.deepEqual(labAfterCancel.customThemeIds, labBeforeCancel.customThemeIds,
      '[' + target.name + '] Cancel must preserve saved custom themes.');

    await page.evaluate(() => {
      window.__settingsThemeAppliedEvents.length = 0;
      window.__settingsAppearanceCanonicalizedEvents.length = 0;
    });
    await appearance.locator('[data-mode="light"]').click();
    await appearance.locator('[data-theme-hex="accent"]').fill('#12AB34');
    await appearance.locator('[data-theme-hex="accent"]').dispatchEvent('change');
    await page.waitForFunction(() => window.ThemeContext?.get?.().accentColor === '#12AB34', null, { timeout: 10000 });
    await appearance.locator('[data-appearance-save]').click();
    await page.waitForFunction(() => window.ThemeContext?.isDirty?.() === false
      && window.ThemeContext?.getSaved?.().mode === 'light'
      && window.ThemeContext?.getSaved?.().accentColor === '#12AB34', null, { timeout: 15000 });
    assert.equal((await page.evaluate(() => JSON.parse(localStorage.getItem('ovyx-theme') || '{}'))).mode, 'light',
      '[' + target.name + '] Save Appearance must persist the preview.');
    events = await page.evaluate(() => ({
      applied: [...window.__settingsThemeAppliedEvents],
      canonicalized: [...window.__settingsAppearanceCanonicalizedEvents],
    }));
    assert.equal(events.applied.filter(reason => reason === 'save').length, 1,
      '[' + target.name + '] Save Appearance must write/apply exactly once.');

    // Reopening Appearance must read the saved canonical theme instead of
    // forcing the previous Theme Lab preset over the user's custom colour.
    await page.evaluate(() => window.OVYXSettings.show('privacy'));
    await page.evaluate(() => window.OVYXSettings.show('appearance'));
    await page.waitForFunction(() => window.ThemeContext?.isDirty?.() === false
      && window.ThemeContext?.get?.().accentColor === '#12AB34', null, { timeout: 10000 });
    assert.equal((await page.evaluate(() => JSON.parse(localStorage.getItem('ovyx-theme') || '{}'))).accentColor, '#12AB34',
      '[' + target.name + '] Opening Appearance must preserve the saved custom accent.');
    await page.evaluate(() => window.OVYXSettings.show('privacy'));
    const resetButton = page.locator('[data-settings-panel="privacy"] [data-clear-appearance]');
    await resetButton.waitFor({ state: 'visible' });
    await page.evaluate(() => { window.__settingsThemeAppliedEvents.length = 0; });
    await resetButton.click();
    await page.waitForFunction(() => window.ThemeContext?.getSaved?.().mode === 'dark' && window.ThemeContext?.isDirty?.() === false, null, { timeout: 15000 });
    assert.equal((await page.evaluate(() => JSON.parse(localStorage.getItem('ovyx-theme') || '{}'))).mode, 'dark',
      '[' + target.name + '] Reset appearance must persist the default theme.');
    assert.equal(
      (await page.evaluate(() => window.__settingsThemeAppliedEvents)).filter(reason => reason === 'reset').length,
      1,
      '[' + target.name + '] Reset must apply exactly once.',
    );

    // Reset was tested from Privacy; return to Appearance before interacting with
    // the Theme Lab fields, which correctly remain hidden outside their category.
    await page.evaluate(() => window.OVYXSettings.show('appearance'));
    await appearance.locator('[data-theme-name]').waitFor({ state: 'visible' });

    // Theme Lab lifecycle: Save, Duplicate, Export, Import, Delete and Reset must
    // update persistent storage and preserve the custom theme's name and colors.
    await appearance.locator('[data-theme-name]').fill('OVYX Roundtrip QA');
    await appearance.locator('[data-theme-hex="bg"]').fill('#112233');
    await appearance.locator('[data-theme-hex="accent"]').fill('#445566');
    assert.equal(await appearance.locator('[data-theme-name]').inputValue(), 'OVYX Roundtrip QA',
      '[' + target.name + '] changing theme colors must not discard the custom theme name draft.');
    await appearance.locator('[data-theme-save]').click();
    await page.waitForFunction(() => Object.values(window.OVYXThemeLab?.state?.customThemes || {})
      .some(theme => theme.name === 'OVYX Roundtrip QA' && String(theme.bg).toUpperCase() === '#112233'), null, { timeout: 15000 });
    const savedId = await page.evaluate(() => window.OVYXThemeLab.state.active);
    assert.ok(savedId.startsWith('custom_'), '[' + target.name + '] Save Custom Theme must create a persisted Custom entry.');

    await appearance.locator('[data-theme-duplicate]').click();
    await page.waitForFunction(previousId => {
      const lab = window.OVYXThemeLab;
      return String(lab.state.active).startsWith('custom_')
        && lab.state.active !== previousId
        && lab.state.customThemes[lab.state.active]?.name === 'OVYX Roundtrip QA Copy';
    }, savedId, { timeout: 15000 });
    const duplicateId = await page.evaluate(() => window.OVYXThemeLab.state.active);
    const duplicateCount = await page.evaluate(() => Object.keys(window.OVYXThemeLab.state.customThemes || {}).length);
    assert.equal(duplicateCount, 2, '[' + target.name + '] Duplicate must create a second persisted Custom theme.');
    await page.evaluate(() => {
      window.__ovyxThemeExportText = null;
      const original = URL.createObjectURL.bind(URL);
      URL.createObjectURL = function (blob) {
        if (blob instanceof Blob && blob.type === 'application/json') blob.text().then(text => { window.__ovyxThemeExportText = text; });
        return original(blob);
      };
    });
    const downloadPromise = page.waitForEvent('download', { timeout: 15000 });
    await appearance.locator('[data-theme-export]').click();
    const download = await downloadPromise;
    assert.equal(download.suggestedFilename(), 'ovyx-theme.json', '[' + target.name + '] Export must download a JSON theme file.');
    const downloadPath = await download.path();
    assert.ok(downloadPath, '[' + target.name + '] Export should produce a readable download.');
    const exported = JSON.parse(await readFile(downloadPath, 'utf8'));
    await page.waitForFunction(() => Boolean(window.__ovyxThemeExportText), null, { timeout: 15000 });
    const interceptedExport = JSON.parse(await page.evaluate(() => window.__ovyxThemeExportText));
    assert.equal(exported.name, 'OVYX Roundtrip QA Copy', '[' + target.name + '] Export must preserve the custom theme name.');
    assert.equal(exported.backgroundColor, '#112233', '[' + target.name + '] Export must preserve canonical background color.');
    assert.equal(interceptedExport.accentColor, '#445566', '[' + target.name + '] Exported Blob must preserve canonical accent color.');

    const chooserPromise = page.waitForEvent('filechooser', { timeout: 15000 });
    await appearance.locator('[data-theme-import]').click();
    const chooser = await chooserPromise;
    await chooser.setFiles({
      name: 'ovyx-theme.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(exported)),
    });
    try {
      await page.waitForFunction(({ expectedName, previousId }) => {
        const lab = window.OVYXThemeLab;
        const active = String(lab?.state?.active || '');
        const status = document.getElementById('settings-save-status')?.textContent || '';
        return status.startsWith('Theme import failed:')
          || (active.startsWith('custom_')
            && active !== previousId
            && lab.state.customThemes?.[active]?.name === expectedName);
      }, { expectedName: exported.name, previousId: duplicateId }, { timeout: 30000 });
    } catch (error) {
      const diagnostic = await page.evaluate(() => {
        const lab = window.OVYXThemeLab;
        const status = document.getElementById('settings-save-status');
        return {
          active: lab?.state?.active ?? null,
          customThemes: lab?.state?.customThemes ?? null,
          status: status?.textContent ?? null,
          importType: typeof lab?.import,
          importButtonCount: document.querySelectorAll('[data-theme-import]').length,
          fileInputs: Array.from(document.querySelectorAll('input[type="file"]')).map(input => ({
            attached: input.isConnected, accept: input.accept, files: input.files?.length || 0,
          })),
          theme: window.ThemeContext?.get?.() ?? null,
        };
      });
      throw new Error('Theme import did not complete; diagnostic=' + JSON.stringify(diagnostic)
        + '; original=' + String(error?.message || error));
    }
    const importState = await page.evaluate(() => ({
      active: String(window.OVYXThemeLab?.state?.active || ''),
      activeTheme: window.OVYXThemeLab?.state?.customThemes?.[window.OVYXThemeLab?.state?.active] || null,
      status: document.getElementById('settings-save-status')?.textContent || '',
    }));
    assert.ok(!importState.status.startsWith('Theme import failed:'),
      '[' + target.name + '] Theme import reported failure: ' + JSON.stringify(importState));
    assert.ok(importState.active.startsWith('custom_') && importState.active !== duplicateId
      && importState.activeTheme?.name === exported.name,
      '[' + target.name + '] Import must create a newly named custom theme. Actual: ' + JSON.stringify(importState));
    const importedId = await page.evaluate(() => window.OVYXThemeLab.state.active);
    assert.notEqual(importedId, duplicateId, '[' + target.name + '] Import must create a new Custom entry.');
    const imported = await page.evaluate(() => {
      const lab = window.OVYXThemeLab;
      return { ...lab.state.customThemes[lab.state.active] };
    });
    assert.equal(String(imported.bg).toUpperCase(), '#112233', '[' + target.name + '] Import must accept canonical backgroundColor.');
    assert.equal(String(imported.accent).toUpperCase(), '#445566', '[' + target.name + '] Import must accept canonical accentColor.');

    await appearance.locator('[data-theme-delete]').click();
    await page.waitForFunction(id => !window.OVYXThemeLab.state.customThemes?.[id]
      && window.OVYXThemeLab.state.active === 'obsidian', importedId, { timeout: 15000 });
    await appearance.locator('[data-theme-reset]').click();
    // Reset is a synchronous local action; capture its immediate result so a CI
    // failure reports the actual in-memory and persisted state instead of only timing out.
    const resetAfterClick = await page.evaluate(() => {
      let persisted = {};
      try { persisted = JSON.parse(localStorage.getItem('ovyx.theme.lab.v1') || '{}'); } catch (_) {}
      return {
        active: window.OVYXThemeLab?.state?.active ?? null,
        customIds: Object.keys(window.OVYXThemeLab?.state?.customThemes || {}),
        persistedActive: persisted.active ?? null,
        persistedCustomIds: Object.keys(persisted.customThemes || {}),
        status: document.getElementById('settings-save-status')?.textContent || '',
      };
    });
    assert.equal(resetAfterClick.active, 'obsidian',
      '[' + target.name + '] Reset Lab must immediately activate obsidian. Actual: ' + JSON.stringify(resetAfterClick));
    assert.deepEqual(resetAfterClick.customIds, [],
      '[' + target.name + '] Reset Lab must immediately clear in-memory custom themes. Actual: ' + JSON.stringify(resetAfterClick));
    assert.equal(resetAfterClick.persistedActive, 'obsidian',
      '[' + target.name + '] Reset Lab must persist the obsidian baseline. Actual: ' + JSON.stringify(resetAfterClick));
    assert.deepEqual(resetAfterClick.persistedCustomIds, [],
      '[' + target.name + '] Reset Lab must persist an empty custom-theme list. Actual: ' + JSON.stringify(resetAfterClick));
    await page.waitForFunction(() => window.OVYXThemeLab.state.active === 'obsidian'
      && Object.keys(window.OVYXThemeLab.state.customThemes || {}).length === 0, null, { timeout: 15000 });
    assert.equal((await page.evaluate(() => JSON.parse(localStorage.getItem('ovyx.theme.lab.v1') || '{}')).then(x => x.active)), 'obsidian');

    const relevantErrors = pageErrors.filter(message =>
      /ThemeContext|appearance|ReferenceError/i.test(message));
    assert.deepEqual(relevantErrors, [], '[' + target.name + '] Appearance actions must not throw browser errors.');

    await context.close();
  }
  console.log('OVYX Appearance single-owner browser tests passed on desktop and mobile Chromium: one preview per click, no premature writes, one canonical Save/Cancel/Reset action, and no Settings runtime errors.');
} finally {
  await browser.close();
}
