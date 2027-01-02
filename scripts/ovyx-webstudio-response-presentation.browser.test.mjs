import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { installOwnerBrowserApiFixtures } from './ovyx-owner-browser-api-fixtures.mjs';

const baseURL = String(process.env.OVYX_E2E_BASE_URL || '').trim();
if (!baseURL) throw new Error('OVYX_E2E_BASE_URL must point to the local OVYX Pages app.');

const browser = await chromium.launch({ headless: true });
try {
  for (const target of [
    { name: 'desktop', viewport: { width: 1280, height: 900 } },
    { name: 'mobile', viewport: { width: 390, height: 844 } }
  ]) {
    const page = await browser.newPage({ viewport: target.viewport });
    await installOwnerBrowserApiFixtures(page, {
      initialUser: { uid: 'ovyx-response-presentation-user', email: 'builder@example.test', token: 'ovyx-response-presentation-token' }
    });

    const response = await page.goto(baseURL, { waitUntil: 'commit', timeout: 60000 });
    assert.ok(response && response.status() < 400, '[' + target.name + '] OVYX shell returned an HTTP error.');

    await page.waitForFunction(() =>
      document.readyState !== 'loading' &&
      typeof window.OVYXRouteAuthority?.go === 'function' &&
      window.__OVYX_WEBSTUDIO_PULSE_COMPOSER_V1__ === true &&
      typeof window.OVYXWebStudioResponsePresentation?.renderMarkdown === 'function',
      null,
      { timeout: 45000, polling: 250 }
    );
    await page.waitForSelector('#ws-chat-composer #ws-chat-input', { state: 'attached', timeout: 45000 });
    await page.evaluate(() => {
      // Navigate through the same public shell entry point used by the app.
      // The lower-level route authority can update the route model without
      // completing the mobile shell's active-view/layout transition.
      const navigate = window.switchView || window.Router?.go;
      if (typeof navigate === 'function') navigate('webstudio');
      else {
        const route = window.OVYXRouteAuthority?.go;
        if (typeof route !== 'function') throw new Error('OVYX Web Studio navigation is unavailable.');
        route('webstudio', { force: true });
      }
      document.body.classList.add('ovyx-webstudio-active');
    });
    // The response-presentation hook binds when the Web Studio view is
    // activated. Wait for the real public navigation transition first; waiting
    // for the hook before activation creates a mobile-only readiness deadlock.
    await page.waitForFunction(() =>
      String(window.KernelState?.activeView || '').replace(/^view-/, '') === 'webstudio' &&
      !document.getElementById('view-webstudio')?.classList.contains('hidden') &&
      !!document.getElementById('ws-agent-thread') &&
      document.getElementById('ws-chat-composer')?.dataset.ovyxPulseComposer === '1',
      null,
      { timeout: 45000, polling: 100 }
    );
    await page.waitForFunction(() =>
      window.WebStudio?.__ovyxResponsePresentationBound === true,
      null,
      { timeout: 45000, polling: 100 }
    );

    // Seed a disposable browser-only project before applying edits. The real
    // project graph synchronizes through the active project's file state, so
    // calling applyAIResult from the shell's no-project state is not a valid
    // representation of a user's editing session.
    await page.evaluate(() => {
      const K = window.KernelState;
      const W = window.WebStudio;
      if (!K || !W) throw new Error('Web Studio project state is unavailable for response presentation testing.');
      let project = K.activeProject;
      if (!project) {
        project = { id: 'response-presentation-browser-project', name: 'Response Presentation Browser Project', pages: [{ name: 'Home', sections: [] }] };
        K.activeProject = project;
      }
      if (!project.id) project.id = 'response-presentation-browser-project';
      if (!Array.isArray(project.pages) || project.pages.length === 0) project.pages = [{ name: 'Home', sections: [] }];
      // Retain the disposable fixture reference in case the shell's route
      // reconciliation clears activeProject while the browser test is running.
      window.__ovyxResponsePresentationProject = project;
      W.graph = null;
      W.ensureProjectGraph();
      if (!Object.keys(W.graph?.files || {}).length) throw new Error('The response presentation project fixture did not produce source files.');
    });

    // Exercise the actual lifecycle wrapper around the AI request boundary.
    await page.evaluate(() => {
      const W = window.WebStudio;
      if (!W || typeof W.callAI !== 'function') throw new Error('Web Studio AI request handler is unavailable.');
      W.thread = [];
      W.pendingBuild = true;
      W.liveAiActive = false;
      W.aiFrozen = false;
      window.__ovyxResolvePresentationRequest = null;
      window.OVYXAIService.generate = () => new Promise(resolve => {
        window.__ovyxResolvePresentationRequest = resolve;
      });
    });
    // Start callAI only after the service stub is installed so no live AI request
    // can leave the browser or consume the project's Cloudflare Workers AI quota.
    await page.evaluate(() => {
      const W = window.WebStudio;
      W.abortActiveAi?.();
      W.requestEpoch += 1;
      W.pendingBuild = true;
      W.liveAiActive = false;
      window.__ovyxPresentationRequest = W.callAI({ mode: 'ask', prompt: 'Check response activity.' }, W.requestEpoch).catch(error => { if (error?.name === 'AbortError') return { aborted: true }; throw error; });
    });
    try {
      await page.waitForFunction(() => {
        const W = window.WebStudio;
        return W?.__ovyxActivityStage === 'generating' && typeof window.__ovyxResolvePresentationRequest === 'function';
      }, null, { timeout: 10000 });
    } catch (error) {
      const state = await page.evaluate(() => {
        const W = window.WebStudio;
        const activity = document.querySelector('#ws-agent-thread [data-ovyx-activity]');
        return {
          activeView: window.KernelState?.activeView,
          bound: W?.__ovyxResponsePresentationBound,
          stageWrapper: W?.callAI?.__ovyxStageWrapped,
          liveAiActive: W?.liveAiActive,
          activityStage: W?.__ovyxActivityStage,
          pendingBuild: W?.pendingBuild,
          activityText: activity?.textContent || null,
          activityDisplay: activity ? getComputedStyle(activity).display : null,
          requestStarted: typeof window.__ovyxResolvePresentationRequest === 'function'
        };
      });
      throw new Error('Web Studio did not enter its generating lifecycle stage: ' + JSON.stringify(state) + ' (' + error.message + ')');
    }
    const activity = page.locator('#ws-agent-thread [data-ovyx-activity]');
    await activity.waitFor({ state: 'attached', timeout: 10000 });
    assert.equal(await activity.textContent(), 'Generating changes',
      '[' + target.name + '] the internal activity state must retain the accurate generating stage even though activity is hidden from the customer transcript.');
    await page.evaluate(() => window.__ovyxResolvePresentationRequest?.({ message: 'The request completed.' }));
    await page.evaluate(async () => { await window.__ovyxPresentationRequest; });
    await page.evaluate(() => {
      window.WebStudio.pendingBuild = false;
      window.WebStudio.liveAiActive = false;
      window.WebStudio.renderThread();
    });
    assert.equal(await page.locator('#ws-agent-thread [data-ovyx-activity]').count(), 0,
      '[' + target.name + '] completed AI requests must remove the live activity indicator.');

    // Verify the real apply and local-check wrappers publish their current stage.
    await page.evaluate(() => {
      const W = window.WebStudio;
      const K = window.KernelState;
      // The route shell can clear the active project after the earlier request
      // lifecycle exercise. Restore the disposable fixture before applying the
      // result so this tests a real editing session, not the no-project state.
      if (!K.activeProject && window.__ovyxResponsePresentationProject) {
        K.activeProject = window.__ovyxResponsePresentationProject;
      }
      W.graph = null;
      W.ensureProjectGraph();
      W.pendingBuild = true;
      W.liveAiActive = false;
      W.applyAIResult({ files: { 'index.html': '<!doctype html><html><body><main>OVYX test page</main></body></html>' } });
    });
    await page.waitForFunction(() =>
      document.querySelector('#ws-agent-thread [data-ovyx-activity]')?.textContent === 'Applying project changes',
      null,
      { timeout: 10000 }
    );

    const verification = await page.evaluate(() => {
      const W = window.WebStudio;
      const K = window.KernelState;
      if (!K.activeProject && window.__ovyxResponsePresentationProject) {
        K.activeProject = window.__ovyxResponsePresentationProject;
      }
      W.graph = null;
      const graph = W.ensureProjectGraph();
      if (!graph?.files || !Object.keys(graph.files).length) {
        throw new Error('The response presentation verification fixture lost its active project source graph.');
      }
      return W.runTests(false);
    });
    assert.equal(verification.ok, true, '[' + target.name + '] valid fixture source should pass local project checks.');
    await page.waitForFunction(() =>
      document.querySelector('#ws-agent-thread [data-ovyx-activity]')?.textContent === 'Checking the project',
      null,
      { timeout: 10000 }
    );

    await page.evaluate(() => {
      const W = window.WebStudio;
      W.__ovyxLastVerification = { ok: true, summary: 'All local source checks passed.' };
      W.__ovyxLastChangedFiles = ['index.html'];
      W.appendMessage('agent', 'The website update is complete.');
      W.pendingBuild = false;
      W.liveAiActive = false;
      W.renderThread();
    });
    assert.equal(await page.locator('#ws-agent-thread .ovyx-ws-completion').count(), 0,
      '[' + target.name + '] the retired oversized completion card must stay removed.');
    assert.equal(await page.evaluate(() => window.WebStudio.__ovyxLastVerification?.ok), true,
      '[' + target.name + '] the underlying verification result must remain available.');
    assert.deepEqual(await page.evaluate(() => window.WebStudio.__ovyxLastChangedFiles), ['index.html'],
      '[' + target.name + '] changed-file metadata must remain available.');
    assert.equal(await page.locator('#ws-agent-thread [data-ws-thread-index="-1"]').count(), 0,
      '[' + target.name + '] duplicate onboarding content must not return after a response render.');
    const completedMessage = page.locator('#ws-agent-thread .ovyx-ws-msg.agent').filter({ hasText: 'The website update is complete.' }).last();
    assert.equal(await completedMessage.locator('.ovyx-ws-message-time').count(), 0,
      '[' + target.name + '] legacy message timestamps must stay removed.');
    assert.equal(await completedMessage.locator('.ovyx-ws-msg-actions').isVisible().catch(() => false), false,
      '[' + target.name + '] legacy message action rows must stay hidden.');
    await page.evaluate(() => {
      const W = window.WebStudio;
      W.thread = [];
      const message = W.appendMessage('agent', '', { streaming: true });
      window.__ovyxStreamPaintMessageId = message.id;
      W.updateMessage(message.id, 'OVYX is progressively streaming this answer.', { streaming: true });
    });
    await page.waitForFunction(() => document.querySelector('#ws-agent-thread .ovyx-ws-msg.agent [data-ws-message-body]')?.textContent.includes('progressively streaming'),
      null, { timeout: 10000 });
    await page.evaluate(() => window.WebStudio.updateMessage(window.__ovyxStreamPaintMessageId, 'OVYX finished streaming this answer.', { streaming: false }));
    assert.match(await page.locator('#ws-agent-thread .ovyx-ws-msg.agent [data-ws-message-body]').last().innerText(), /finished streaming/,
      '[' + target.name + '] the final non-streaming answer must replace the live text cleanly.');


    // Failures must be explicit and must never be styled as verified success.
    await page.evaluate(() => {
      const W = window.WebStudio;
      W.pendingBuild = true;
      W.appendMessage('user', 'Please preserve this request so I can recover after the failure.');
      W.status('Simulated verification failure.', 'error');
      W.appendMessage('agent', 'The requested change could not be completed.');
      W.pendingBuild = false;
      W.liveAiActive = false;
      W.renderThread();
    });
    assert.equal(await page.locator('#ws-agent-thread .ovyx-ws-error-card').count(), 0,
      '[' + target.name + '] the retired oversized error card must stay removed.');
    assert.equal(await page.locator('#ws-agent-thread .ovyx-ws-completion').count(), 0,
      '[' + target.name + '] an error response must never produce a success card.');
    const failedPrompt = page.locator('#ws-agent-thread .ovyx-ws-msg.user').last();
    assert.match(await failedPrompt.innerText(), /Please preserve this request/,
      '[' + target.name + '] the original failed prompt must remain in conversation history.');
    assert.equal(await failedPrompt.locator('[data-ws-edit-msg]').count(), 0,
      '[' + target.name + '] the retired Edit Prompt control must stay removed.');

    // Confirm formatted code remains safe and useful in the real message DOM.
    await page.evaluate(() => {
      const W = window.WebStudio;
      W.appendMessage('agent', '## Safe response\n\n```js\nconst ready = true;\n```\n\n<img src=x onerror=alert(1)>');
      // Flush the public renderer before observing the newly appended row.
      W.renderThread();
    });
    const lastMessage = page.locator('#ws-agent-thread .ovyx-ws-msg.agent').last();
    await page.waitForFunction(() => {
      // Activity/status elements may follow the newest message in the thread,
      // so :last-of-type is not a reliable way to select the last agent message.
      const rows = document.querySelectorAll('#ws-agent-thread .ovyx-ws-msg.agent');
      const row = rows[rows.length - 1];
      return !!row?.querySelector('.ovyx-ws-code-card pre') &&
        row.querySelector('[data-ws-message-body]')?.textContent.includes('Safe response');
    }, null, { polling: 100, timeout: 10000 });
    assert.equal(await lastMessage.locator('.ovyx-ws-code-card pre').evaluate(node => node.textContent.trim()), 'const ready = true;',
      '[' + target.name + '] formatted code must remain present in the visible code block.');
    assert.equal(await lastMessage.locator('img').count(), 0,
      '[' + target.name + '] model-provided HTML must remain text, never become an executable DOM node.');
    assert.match(await lastMessage.innerText(), /<img src=x onerror=alert\\(1\\)>/);

    // Exercise Ask-mode incremental rendering without making a live AI request.
    await page.evaluate(() => {
      const W = window.WebStudio;
      W.thread = [];
      W.pendingBuild = false;
      W.liveAiActive = false;
      W.aiFrozen = false;
      W.activeMessageIndex = null;
      W.requestEpoch = (Number(W.requestEpoch) || 0) + 1;
      const streamRequestEpoch = W.requestEpoch;
      if (!W.isRequestCurrent(streamRequestEpoch)) throw new Error('Ask streaming browser fixture did not establish a current request epoch.');
      window.__ovyxStreamedAskCall = null;
      window.__ovyxReleaseStreamedAsk = null;
      window.OVYXAIService.generate = (payload, options) => new Promise(resolve => {
        window.__ovyxStreamedAskCall = {
          stream: payload.stream === true,
          onTokenType: typeof options.onToken,
          requestEpoch: W.requestEpoch,
          requestToken: streamRequestEpoch,
          isCurrent: W.isRequestCurrent(streamRequestEpoch),
          aiFrozen: W.aiFrozen,
        };
        if (payload.stream !== true) throw new Error('Ask mode did not request token streaming.');
        const originalOnToken = options.onToken;
        options.onToken = value => {
          window.__ovyxAskCallbackProbe = {
            value: String(value || ''),
            requestEpoch: W.requestEpoch,
            isCurrent: W.isRequestCurrent(streamRequestEpoch),
            threadBefore: W.thread.length,
          };
          try {
            return originalOnToken?.(value);
          } catch (error) {
            window.__ovyxAskCallbackProbe.error = String(error?.stack || error);
            throw error;
          }
        };
        window.__ovyxAskAppendMessageType = typeof W.appendMessage;
        options.onToken?.('First token ');
        window.__ovyxReleaseStreamedAsk = () => {
          options.onToken?.('second token');
          resolve({ ok: true, text: 'First token second token', answer: 'First token second token' });
        };
      });
      window.__ovyxStreamedAskPromise = W.askAgent('Show me the token stream.', streamRequestEpoch, []);
    });
    const streamedAskCall = await page.evaluate(() => window.__ovyxStreamedAskCall);
    assert.ok(streamedAskCall, '[' + target.name + '] Ask did not reach the AI service stub.');
    assert.equal(streamedAskCall.stream, true, '[' + target.name + '] Ask did not enable streaming.');
    assert.equal(streamedAskCall.onTokenType, 'function', '[' + target.name + '] Ask did not pass an incremental token callback.');
    try {
      await page.waitForFunction(() =>
        window.WebStudio?.thread?.some(message => message.role === 'agent' && String(message.text || '').startsWith('First token') && message.streaming === true),
        null,
        { timeout: 10000 }
      );
    } catch (error) {
      const state = await page.evaluate(() => ({
        thread: (window.WebStudio?.thread || []).map(message => ({ role: message.role, text: message.text, streaming: message.streaming })),
        requestEpoch: window.WebStudio?.requestEpoch,
        aiFrozen: window.WebStudio?.aiFrozen,
        pendingBuild: window.WebStudio?.pendingBuild,
        streamedAskCall: window.__ovyxStreamedAskCall,
        callbackProbe: window.__ovyxAskCallbackProbe || null,
        runtimeProbe: window.__ovyxAskTokenRuntimeProbe || null,
        appendMessageType: window.__ovyxAskAppendMessageType || null,
        expectedToken: window.__ovyxStreamedAskPromise ? 'promise-started' : 'promise-missing',
      }));
      throw new Error('Ask streaming token did not reach the conversation thread: ' + JSON.stringify(state) + ' (' + error.message + ')');
    }
    await page.evaluate(() => window.__ovyxReleaseStreamedAsk?.());
    await page.evaluate(async () => { await window.__ovyxStreamedAskPromise; });
    assert.equal(await page.evaluate(() => {
      const message = window.WebStudio.thread.find(item => item.role === 'agent' && item.text === 'First token second token');
      return message ? message.streaming : null;
    }), false, '[' + target.name + '] the final Ask message must replace its streaming state after completion.');
    assert.equal(await page.locator('#ws-agent-thread [data-ws-message-body]').last().innerText(), 'First token second token',
      '[' + target.name + '] streamed tokens must render in order in the existing conversation thread.');

    console.log('[' + target.name + '] response presentation browser checks passed: request activity, apply/check stages, verified completion, error state and safe formatted output.');
    await page.close();
  }
  console.log('OVYX Web Studio response presentation browser checks passed on desktop and mobile.');
} finally {
  await browser.close();
}
