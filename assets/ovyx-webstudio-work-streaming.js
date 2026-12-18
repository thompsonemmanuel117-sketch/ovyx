(function () {
  'use strict';
  if (window.__OVYX_WEBSTUDIO_WORK_STREAMING_V1__) return;
  window.__OVYX_WEBSTUDIO_WORK_STREAMING_V1__ = true;

  function installServiceStreaming() {
    var service = window.OVYXAIService;
    if (!service || typeof service.generate !== 'function') return false;
    if (service.generate.__ovyxWorkStreaming) return true;
    var originalGenerate = service.generate;
    function generateWithWorkStreaming(payload, options) {
      var request = payload && typeof payload === 'object' ? payload : {};
      var context = request.context && typeof request.context === 'object' ? request.context : {};
      var mode = String(request.mode || '').toLowerCase();
      var isWebStudioWork = context.activeView === 'webstudio' && ['build', 'fix', 'plan'].indexOf(mode) >= 0;
      if (isWebStudioWork && request.stream !== true) {
        request = Object.assign({}, request, { stream: true });
      }
      return originalGenerate.call(this, request, options || {});
    }
    generateWithWorkStreaming.__ovyxWorkStreaming = true;
    service.generate = generateWithWorkStreaming;
    return true;
  }

  function installPlanMode() {
    var studio = window.WebStudio;
    if (!studio || typeof studio.createPlan !== 'function') return false;

    if (!studio.createPlan.__ovyxAIPlanMode) {
    async function createAIPlan(prompt, attachments) {
      var text = String(prompt || '').trim();
      if (!text) return false;
      var requestAttachments = Array.isArray(attachments) ? attachments.slice() : [];
      this.ensureProjectGraph && this.ensureProjectGraph();
      this.analyzeImpact && this.analyzeImpact(text);
      this.pendingPlanAttachments = requestAttachments;
      var token = this.requestEpoch;
      this.pendingBuild = true;
      this.status('live');
      try {
        var result = await this.callAI({
          mode: 'plan',
          prompt: text,
          project: this.compactProject(),
          files: this.serializeGraphForAI(),
          attachments: requestAttachments
        }, token);
        if (typeof this.isRequestCurrent === 'function' && !this.isRequestCurrent(token)) return false;
        var plan = result && (result.plan || result.data && (result.data.plan || result.data));
        if (!plan || typeof plan.goal !== 'string' || !Array.isArray(plan.tasks) || plan.tasks.length < 2) {
          throw new Error('OVYX could not prepare a complete plan. Please try again with a little more detail.');
        }
        this.openPlan({
          goal: String(plan.goal).slice(0, 1200),
          tasks: plan.tasks.slice(0, 12).map(function (item) { return String(item || '').trim(); }).filter(Boolean),
          files: Array.isArray(plan.files) ? plan.files.slice(0, 16) : [],
          dependencies: Array.isArray(plan.dependencies) ? plan.dependencies.join(', ') : String(plan.dependencies || ''),
          impact: Array.isArray(plan.impact) ? plan.impact.slice(0, 8) : [],
          summary: String(plan.summary || '').slice(0, 700),
          status: 'review'
        });
        return this.plan;
      } catch (error) {
        if (error && error.name === 'AbortError') return false;
        throw error;
      } finally {
        if (typeof this.isRequestCurrent !== 'function' || this.isRequestCurrent(token)) {
          this.pendingBuild = false;
          this.liveAiActive = false;
          this.renderThread && this.renderThread();
        }
      }
    }
    createAIPlan.__ovyxAIPlanMode = true;
    studio.createPlan = createAIPlan;
    }

    if (typeof studio.runPlan === 'function' && !studio.runPlan.__ovyxPlanBuildProgress) {
      var originalRunPlan = studio.runPlan;
      async function runPlanWithProgress() {
        var startedAt = Date.now();
        try {
          var result = await originalRunPlan.apply(this, arguments);
          var project = window.KernelState && window.KernelState.activeProject || {};
          var verifiedAt = Date.parse(String(project.ovyxBuildVerifiedAt || ''));
          var verified = project.ovyxBuildState === 'verified' && Number.isFinite(verifiedAt) && verifiedAt >= startedAt;
          window.dispatchEvent(new CustomEvent('ovyx:webstudio-build-stage', {
            detail: {
              stage: verified ? 'build-verified' : 'build-failed',
              status: verified ? 'success' : 'warning',
              message: verified
                ? 'The approved plan was implemented and the project checks passed.'
                : 'The plan was submitted, but a verified build was not recorded. Review the latest Web Studio result before treating it as complete.'
            }
          }));
          return result;
        } catch (error) {
          window.dispatchEvent(new CustomEvent('ovyx:webstudio-build-stage', {
            detail: { stage: 'build-failed', status: 'error', message: 'The approved plan could not be completed.' }
          }));
          throw error;
        }
      }
      runPlanWithProgress.__ovyxPlanBuildProgress = true;
      studio.runPlan = runPlanWithProgress;
    }
    return true;
  }

  function boot() {
    var serviceReady = installServiceStreaming();
    var planReady = installPlanMode();
    if (serviceReady && planReady) return true;
    return false;
  }

  if (boot()) return;
  var attempts = 0;
  var timer = window.setInterval(function () {
    attempts += 1;
    if (boot() || attempts >= 120) window.clearInterval(timer);
  }, 150);
  window.addEventListener('ovyx:view-changed', function () { boot(); });
  window.addEventListener('pageshow', function () { boot(); });
})();
