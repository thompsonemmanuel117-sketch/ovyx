import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { normalizeNotificationPreferences, NOTIFICATION_DEFAULTS } from '../functions/api/settings/preferences.js';
import { normalizeAIPreferences, AI_PREFERENCE_DEFAULTS } from '../functions/api/settings/ai.js';

const read = path => fs.readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const runtime = read('assets/ovyx-settings-reliability.js');
const cancelSafetyRuntime = read('assets/ovyx-webstudio-cancel-safety.js');
const qualityRuntime = read('assets/ovyx-webstudio-quality.js');
const html = read('index.html');
const coreBrowser = read('scripts/ovyx-settings-core.browser.test.mjs');
const profileApi = read('functions/api/settings/profile.js');
const preferencesApi = read('functions/api/settings/preferences.js');
const aiPreferencesApi = read('functions/api/settings/ai.js');
const paymentHistoryApi = read('functions/api/payments/history.js');
const firebaseQuery = read('functions/api/_lib/firebase-query.js');
const billingRuntime = read('assets/ovyx-settings-billing-live.js');
const middleware = read('functions/_middleware.js');
const headers = read('_headers');
const deletionApi = read('functions/api/account/delete.js');
const brandProfileApi = read('functions/api/settings/brand-profile.js');
const connectionsApi = read('functions/api/settings/connections.js');
const adminControlApi = read('functions/api/admin/control.js');
const revokeSessionsApi = read('functions/api/api/auth/revoke-sessions.js');
const providers = read('functions/_lib/providers.js');
const assistant = read('functions/api/ai/assistant.js');
const gateway = read('functions/api/ai/gateway.js');
const agentGenerate = read('functions/api/generate.js');
const multipage = read('functions/_lib/studio-multipage.js');
const packageJson = JSON.parse(read('package.json'));

for (const path of [
  'assets/ovyx-settings-reliability.js',
  'assets/ovyx-webstudio-quality.js',
  'functions/api/settings/profile.js',
  'functions/api/settings/preferences.js',
  'functions/api/settings/ai.js',
  'functions/api/payments/history.js',
  'functions/api/_lib/firebase-query.js',
  'assets/ovyx-settings-billing-live.js',
  'scripts/ovyx-settings-ai.browser.test.mjs',
  'scripts/ovyx-settings.browser.test.mjs',
  'functions/api/account/delete.js',
  'functions/api/settings/brand-profile.js',
  'functions/api/settings/connections.js',
  'functions/api/api/auth/revoke-sessions.js',
  'functions/_lib/providers.js',
  'functions/_lib/studio-multipage.js',
  'functions/api/ai/assistant.js',
  'functions/api/ai/gateway.js',
  'functions/api/generate.js'
]) {
  execFileSync(process.execPath, ['--check', fileURLToPath(new URL('../' + path, import.meta.url))], { stdio: 'pipe' });
}

assert.ok(brandProfileApi.includes("['users', identity.email, 'brand_profile', 'config']"), 'Brand Identity settings must use the canonical Firestore profile document.');

const phase1AdminStart = html.indexOf('<script id="ovyx-phase1-admin-payment-authority">');
const phase1AdminEnd = html.indexOf('</script>', phase1AdminStart);
assert.ok(phase1AdminStart >= 0 && phase1AdminEnd > phase1AdminStart, 'The production/admin authority runtime must exist.');
const phase1AdminRuntime = html.slice(phase1AdminStart, phase1AdminEnd);
assert.ok(phase1AdminRuntime.includes("fetch('/api/admin/control'"), 'Production state reads/writes must use the authenticated server-side admin control endpoint.');
assert.ok(phase1AdminRuntime.includes("const data=await adminControlRequest('GET')"), 'The production switch must read authoritative state through the server endpoint.');
assert.ok(phase1AdminRuntime.includes("action:'setProductionState'"), 'The production switch must save state through the server-side action.');
assert.ok(phase1AdminRuntime.includes("action:'setAdminOverride'"), 'Legacy admin override writes must also use the server-side control endpoint.');
assert.ok(!phase1AdminRuntime.includes("firestore.collection('system')")
  && !phase1AdminRuntime.includes('firestore.collection("system")'),
  'The browser must never read or write protected global system documents directly.');

assert.ok(phase1AdminRuntime.includes("if(!authorized || !auth()?.currentUser)return null;")
  && phase1AdminRuntime.includes('firebaseAuth.onAuthStateChanged'),
  'The legacy owner status loader must wait for restored Firebase auth and retry after authentication resolves.');
assert.ok(phase1AdminRuntime.includes("window.OVYXServerOwner?.active!==true || !auth()?.currentUser")
  && phase1AdminRuntime.includes("e?.code==='OVYX_OWNER_AUTH_PENDING'"),
  'Pending or absent authentication must not show the owner-only integration failure toast; genuine authenticated failures remain visible.');

assert.ok(adminControlApi.includes("const user = context.data?.user || await authenticateRequest(context.request, context.env);")
  && adminControlApi.includes('if (!isRootAdmin(user))'), 'The server endpoint must authenticate the caller and require the canonical root account.');
assert.ok(adminControlApi.includes("const environment = live ? 'live' : 'sandbox';")
  && adminControlApi.includes('environment,')
  && adminControlApi.includes('updatedAt'),
  'The production switch must persist a consistent live/sandbox environment.');

const connectionGuardStart = html.indexOf('<script id="ovyx-settings-connections-visibility-guard-v2">');
const connectionGuardEnd = html.indexOf('</script>', connectionGuardStart);
const connectionVisibilityGuard = connectionGuardStart >= 0 && connectionGuardEnd > connectionGuardStart
  ? html.slice(connectionGuardStart, connectionGuardEnd) : '';
assert.ok(connectionVisibilityGuard, 'Settings must have the V2 connection visibility lifecycle guard.');
assert.ok(!connectionVisibilityGuard.includes("settings.current='connections'"), 'Opening Settings or changing a category must never force the current category to Connections.');
assert.ok(!connectionVisibilityGuard.includes("root.querySelectorAll('[data-settings-panel]').forEach"), 'The Connections guard must not hide every other Settings panel.');
assert.ok(connectionVisibilityGuard.includes("panel.classList.toggle('is-v91-active',active)"), 'The special Connections surface must be visible only for its selected category.');
assert.ok(connectionVisibilityGuard.includes("panel.style.removeProperty(property)"), 'Sticky inline visibility overrides must be removed on category changes.');
assert.ok(!html.includes('id="ovyx-settings-connections-visibility-guard-v1"'), 'The forced Connections visibility guard must not remain in the application shell.');
assert.ok(!html.includes("x.hidden=x.dataset.settingsPanel!==id;"), 'The Brand Identity/Connections wrappers must not leave ordinary Settings categories hidden after a switch.');
assert.ok(!html.slice(0, connectionGuardStart).includes("panel.hidden=!active;"), 'Earlier connection renderers must not hide every non-connection panel through persistent hidden attributes.');
assert.ok(agentGenerate.includes("['users', userEmail, 'brand_profile', 'config']"), 'The Engineering Agent must load the same canonical saved brand profile document.');
assert.ok(gateway.includes("['users', userEmail, 'brand_profile', 'config']"), 'Web Studio fresh builds must automatically load saved branding when the request omits an in-session profile.');
assert.ok(gateway.includes('logoConfigured: Boolean(brandProfile.logoDataUrl)'), 'Web Studio must receive compact brand metadata without embedding a large base64 logo into its text prompt.');
assert.ok(gateway.includes('layoutRules: Array.isArray(brandProfile.layoutRules) ? brandProfile.layoutRules.slice(0, 50) : []'), 'Saved brand layout rules must reach the Web Studio build context within a bound.');
assert.deepEqual(normalizeNotificationPreferences({}), NOTIFICATION_DEFAULTS);
assert.deepEqual(
  normalizeNotificationPreferences({ projectActivity: false, billing: 'false', unexpected: false }),
  { ...NOTIFICATION_DEFAULTS, projectActivity: false },
  'Notification preference parsing must accept only known boolean fields.'
);
assert.ok(html.includes('/assets/ovyx-settings-reliability.js?v=20261211-1'), 'The audited Settings runtime must load in the application shell with its current cache version.');
assert.ok(html.includes('autosaveRecoveryEnabled'), 'Turning autosave off must remove saved recovery snapshots rather than merely change the toggle label.');
assert.ok(html.includes("layer.innerHTML=`"), 'The Data Layer renderer must append to its own container instead of replacing the Workspace panel.');
assert.ok(!html.includes("if(!p)return;const c=dbCfg();p.innerHTML=`"), 'The Data Layer renderer must not erase normal Workspace preferences.');
assert.ok(html.includes("window.OVYXDataLayerSettings={projectSyncEnabled()"), 'The Data Layer must expose the real project-sync preference to the sync runtime.');
assert.ok(html.includes("if(window.OVYXDataLayerSettings?.projectSyncEnabled?.()===false)return false;"), 'Paused project sync must block background project writes.');
assert.ok(html.includes("if(window.OVYXDataLayerSettings?.projectSyncEnabled?.()===false){"), 'Paused project sync must not load cloud projects over local state.');
assert.ok(html.includes("Date.now()/1000-authTime>240"), 'The legacy Profile deletion action must match the server four-minute recent-authentication limit.');
assert.ok(html.includes("does not create a database"), 'The custom data endpoint must not be presented as if it were the active project-sync backend.');
assert.ok(html.includes("if(el.matches('[data-theme-delete]')){\n      e.preventDefault();e.stopImmediatePropagation();"), 'Theme Lab delete must have one event owner.');
const themeLabDuplicateOwnerStart=html.indexOf("if(el.matches('[data-theme-duplicate]')){");
const themeLabDuplicateOwnerEnd=html.indexOf("if(el.matches('[data-theme-import]'))",themeLabDuplicateOwnerStart);
const themeLabDuplicateOwner=html.slice(themeLabDuplicateOwnerStart,themeLabDuplicateOwnerEnd);
assert.ok(themeLabDuplicateOwner.includes("const copy={...themeToLab(current(),name),name};") && themeLabDuplicateOwner.includes("localStorage.setItem(LAB_KEY,JSON.stringify(lab.state))") && !themeLabDuplicateOwner.includes('lab.duplicate('), 'Theme Lab Duplicate must create and persist one custom entry without invoking the overlapping legacy side-effect chain.');
assert.ok(html.includes('<script id="ovyx-theme-lab-reset-owner">') && html.includes("window.addEventListener('click',function(e){\n    const button=e.target?.closest?.('[data-theme-reset]');"), 'Theme Lab Reset must have an independent priority window-capture owner outside the guarded Appearance bridge.');
assert.ok(!html.includes("const el=e.target?.closest?.('[data-theme-reset]');\\n    if(!el)return;\\n    const panel=el.closest?.('[data-settings-panel=\"appearance\"]');\\n    if(!panel)return;"), 'Theme Lab Reset must not silently skip its action based on panel ancestry.');
assert.ok(html.includes("this.search('');\n      },\n      hide() {"), 'Command Palette show must leave the palette open after populating its actions.');
assert.ok(html.includes("function save(options){") && html.includes("if(!options?.silent)window.showToast?.('Appearance saved','success');"), 'Canonical appearance save must allow destructive Theme Lab actions to persist without a blocking success toast.');
assert.ok(html.includes("saveCanonical({silent:true});lab.renderState?.();window.OVYXSettings?.renderThemeCards?.();"), 'Theme Lab Delete must save quietly and report success inline.');
assert.ok(html.includes("context.preview(baselineAppearance);") && html.includes("appearanceSaved=context.save({silent:true})!==false;"), 'Theme Lab Reset must save the canonical Appearance baseline quietly and report success inline.');
assert.ok(html.includes("const resetState={active:'obsidian',custom:{...baselineLab},customThemes:{}};\n    lab.state=resetState;\n    try{localStorage.setItem(KEY,JSON.stringify(resetState));}"), 'Theme Lab Reset must persist the empty custom-theme list before applying the canonical baseline.');
assert.ok(html.includes("lab.state=resetState;\n    try{localStorage.setItem(KEY,JSON.stringify(resetState));}") && html.includes("grid?.querySelectorAll('.ovyx-theme-card[data-theme^=\"custom_\"]').forEach(card=>card.remove());"), 'Theme Lab Reset must make the empty custom list authoritative and remove stale Custom cards.');
assert.ok(!html.includes("window.showToast?.('Deleted '+name+'.','success')") && !html.includes("window.showToast?.('OVYX Theme Lab reset to the industrial dark baseline.','success')"), 'Theme Lab Delete/Reset success must avoid synchronous global toast rendering.');
assert.ok(!html.includes("this.root.querySelector('[data-theme-reset]')?.addEventListener('click',()=>ThemeLab.reset())"), 'Theme Lab Reset must not retain the stale legacy panel-level handler.');
assert.ok(html.includes('CommandPalette.init();'), 'Command Palette keyboard shortcuts must actually be registered during startup.');
assert.ok(html.includes("!event.shiftKey && event.key.toLowerCase() === 'z'"), 'Shift+Z must trigger Redo without also triggering Undo.');
assert.ok(!html.includes("this.search('');\n        this.hide();\n      },\n      hide() {"), 'Command Palette show must not immediately close the palette it just opened.');
assert.ok(coreBrowser.includes('active !== previousId') && coreBrowser.includes('previousId: duplicateId'), 'Theme Lab Import must wait for a newly created custom ID instead of accepting the existing duplicate with the same name.');
assert.ok(html.includes("preferredProvider:payload.preferredProvider||''"), 'The final AI request body must forward the saved preferred provider.');
assert.ok(html.includes("providerRouting:payload.providerRouting||'automatic'"), 'The final AI request body must forward the saved routing strategy.');
assert.ok(html.includes("maxTokens:payload.maxTokens||4096"), 'The assistant request must forward the saved generation budget.');
assert.ok(html.includes("maxTokens:payload.maxTokens||4096") && html.includes("preferredProvider:payload.preferredProvider||''"), 'AI preference fields must reach the authenticated API payload, not remain only in localStorage.');
assert.ok(html.includes('Service status check') && html.includes('This check confirms only that the service responds. It does not verify data storage or app data operations.'), 'The Data Layer must describe its service check and limits in plain language.');
assert.ok(html.includes('Download SQL schema creates a starter file on this device.'), 'The schema download must be described as a starter file, not a live database migration.');
assert.ok(html.includes('Database setup') && html.includes('Not set up'), 'The Data Layer must not imply OVYX automatically provisions a database.');
assert.ok(!html.includes('Production-ready relational storage'), 'The Data Layer must not claim production-ready PostgreSQL before a connection is provisioned and verified.');
assert.ok(html.includes("credentials:'omit',cache:'no-store'"), 'External Data Layer health checks must omit third-party cookies and avoid cached results.');
assert.ok(html.includes('This check confirms only that the service responds. It does not verify data storage or app data operations.'), 'A health response must not be represented as proof of database connectivity or data operations.');
assert.ok(html.includes("'Not verified'") && html.includes("state==='connected'") && html.includes("connected?'Ready'"), 'Publishing readiness must require an explicit successful status, not just a status object.');
assert.ok(html.includes("EMAIL (PREFERENCES ONLY)") && html.includes('this panel does not send email.'), 'Notification email switches must be visibly described as saved preferences only.');
assert.ok(!html.includes('future booster products'), 'Token Boosters must not be labelled as future products while checkout controls exist.');
assert.ok(html.includes('Sign in to purchase. Checkout is available when a payment provider is configured; tokens are credited only after server verification.'), 'Token Booster checkout requirements must be visible before purchase.');
assert.ok(html.includes('Available payment methods depend on your activated Paystack merchant account;') && html.includes('Stripe when your merchant account is enabled.'), 'Token Booster provider availability must not be implied before merchant setup is confirmed.');
assert.match(html, /if\(panel\.dataset\.v65Rendered==='1'\)\{if\(window\.KernelState\?\.activeView==='token-boosters'\)syncBoosterBalance\(\);return;\}/, 'Opening an already-rendered Token Boosters page must re-fetch the authenticated balance.');
assert.match(html, /addEventListener\('click',syncBoosterBalance\);\s*if\(window\.KernelState\?\.activeView==='token-boosters'\)syncBoosterBalance\(\);/, 'Booster Refresh must stay wired while page re-entry also refreshes its balance.');
assert.ok(html.includes("function refreshBillingMeter(){"), 'Billing quota updates must be implemented as an in-place meter refresh.');
assert.ok(html.includes("if(window.OVYXSettings?.current==='plan')refreshBillingMeter();"), 'Refreshing usage while the Billing panel is open must not rebuild the entire panel and detach controls.');
assert.ok(html.includes("${u?'● Signed in':'○ Not signed in'}"), 'Security must not label a merely signed-in user as fully protected.');
assert.ok(html.includes('data?.ok!==true||data?.revoked!==true'), 'Log Out All Devices must require explicit server confirmation of successful revocation.');
assert.ok(html.includes("function toast(message,type='info'){") && html.includes("node.className='ovyx-toast ovyx-toast--'+kind"), 'The Security and Billing runtime must own a scoped toast fallback so failures remain visible even without a shared toast global.');
assert.ok(html.includes("await firebase.auth().signOut();") && html.includes("toast('All devices have been logged out.','success');"), 'Security success feedback must be attached to the confirmed session-revocation path.');
assert.ok(html.includes("p.querySelector('#ovyx-signout-current')?.addEventListener('click',async()=>") && html.includes("toast('Signed out of OVYX.','success');Router.go('home')"), 'Sign out current session must call Firebase sign-out, show success, and return to Home.');
assert.ok(html.includes("${u?'No active authenticated session':'No authenticated session is active'}") === false || html.includes("${u?'Active in this browser':'No active authenticated session'}"), 'Security session status must reflect whether a user is signed in.');
assert.ok(html.includes("${u?'CURRENT':'INACTIVE'}"), 'The current-session badge must not appear active when signed out.');

assert.equal((html.match(/ovyx-settings-reliability\.js/g) || []).length, 1, 'Settings reliability runtime must only be injected once.');
assert.ok(runtime.includes('studio.__ovyxShouldPauseLivePreviewV1 = shouldPause'), 'Settings must publish a live-preview pause gate instead of wrapping the quality wrapper.');
const previewEffect = runtime.slice(runtime.indexOf('function applySettingEffects'), runtime.indexOf('function syncToggleControls'));
const workspaceToggleEffect = runtime.slice(runtime.indexOf('function installWorkspaceToggleActions'), runtime.indexOf('const MODELS_BY_PROVIDER'));
assert.ok(workspaceToggleEffect.includes("const status = $('settings-save-status')"), 'Workspace switches must confirm the saved state in Settings.');
assert.ok(!workspaceToggleEffect.includes('notify('), 'Workspace toggle clicks must not synchronously render global toast UI.');

assert.ok(previewEffect.includes("frame.dataset.ovyxLivePreviewPaused = state.livePreview === false ? 'true' : 'false'"), 'The Live Preview switch must update the pause state immediately.');
assert.ok(!previewEffect.includes('window.WebStudio.renderPreview()'), 'Settings toggles must never force a synchronous Web Studio render from inside the click handler.');
assert.ok(previewEffect.includes('previous.autosave !== state.autosave'), 'Only autosave changes may synchronously snapshot the whole project session; other Settings toggles must stay responsive.');
assert.ok(previewEffect.includes("typeof window.WebStudio?.__ovyxShouldPauseLivePreviewV1 !== 'function'"), 'The live-preview pause gate must be reused rather than reinstalled on every toggle.');
assert.ok(qualityRuntime.includes('studio.__ovyxRawRenderPreviewV1 ||'), 'Web Studio quality must reuse a stable raw preview renderer.');
assert.ok(qualityRuntime.includes("typeof shouldPause === 'function' && shouldPause()"), 'Web Studio quality must honor the Settings pause gate while preserving the quality gate.');
assert.ok(qualityRuntime.includes('studio.renderPreview.__ovyxRawRenderPreviewV1'), 'Quality must not capture another live-preview wrapper as its base renderer.');

for (const section of ['general','profile','appearance','workspace','notifications','editor','shortcuts','ai','privacy','security','plan','usage']) {
  assert.ok(html.includes("['" + section + "'"), 'Settings navigation must retain the ' + section + ' section.');
}
assert.ok(html.includes('id="view-token-boosters"') && html.includes('data-nav="token-boosters"'),
  'Token Boosters must remain available as a dedicated project navigation page, not a Settings category.');
assert.doesNotMatch(html, /data-settings-nav="boosters"|data-settings-panel="boosters"/,
  'Token Boosters must not remain in Settings navigation or panels.');
assert.match(html, /id="set-editor-mode"/, 'Default editor mode select must have the same ID the handler reads.');
for (const id of ['set-ai-context-limit','set-ai-budget']) {
  assert.ok(html.includes('id="' + id + '"'), 'Advanced context/budget preference must have a stable id: ' + id);
}
for (const id of ['set-provider','set-ai-model','set-ai-routing','set-ai-fallback']) {
  assert.equal(html.includes('id="' + id + '"'), false, 'Stage 8 must remove the confusing provider/model/routing selector: ' + id);
}
assert.ok(html.includes('OVYX Everyday') && html.includes('OVYX Quick') && html.includes('OVYX Deep'),
  'The user-facing AI settings must use clearly named OVYX modes.');
assert.ok(html.includes('id="v59-ai-mode-select"'), 'The home composer must select an OVYX response mode.');
assert.equal(html.includes('id="v59-model-select"'), false, 'The home composer must not expose a third-party provider selector.');
assert.ok(html.includes("const requested='automatic'") && html.includes("W.brain='automatic'"),
  'Home builds and Web Studio handoff must remain on server-managed provider routing.');
assert.ok(html.includes('window.OVYXAITrust?.syncModeSelector?.()'),
  'The home mode selector must follow the saved OVYX preference instead of restoring a legacy provider choice.');

for (const requirement of [
  "api(PROFILE_ENDPOINT, jsonOptions('PUT'",
  "api(NOTIFICATIONS_ENDPOINT, jsonOptions('PUT'",
  "api(QUOTA_ENDPOINT, null, requestedUser)",
  "fetch('/api/account/delete'",
  "X-OVYX-Account-Deletion': 'CONFIRM'",
  "closest('#profile-save-action, [data-save-profile]')",
  'installGlobalProjectShortcuts',
  'installWorkspaceOpenBehaviorActions',
  'store.createPromptModal',
  'store.save',
  'Project saved on this device.',
  'New project created and saved on this device.',
  "set-profile-name-legacy",
  "set-workspace-name-legacy",
  "ovyx.brand.v1.",
  'stopImmediatePropagation()',
  'installLivePreviewBridge',
  '#ws-select-inspector',
  '__ovyxShouldPauseLivePreviewV1',
  '__ovyxRawRenderPreviewV1',
  'delete payload.provider',
  'delete payload.preferredProvider',
  "payload.model = 'automatic'",
  "payload.fallback = 'stop'",
  'canonicalAIPreferences',
  'payload.providerRouting',
  "if (prefs.mode === 'fast') instructions.push('Generation preference: prioritize concise, low-latency iterations.')",
  "if (prefs.mode === 'quality') instructions.push('Generation preference: prioritize thoroughness, completeness and careful validation.')",
  'limitContextFiles',
  'set-editor-mode'
]) assert.ok(runtime.includes(requirement), 'Settings runtime must have real behavior for: ' + requirement);

assert.match(profileApi, /request\.method === 'GET'/);
assert.match(profileApi, /request\.method !== 'PUT'/);
assert.match(profileApi, /setFirestoreDocumentAtPath/);
assert.match(profileApi, /PROFILE_WRITE_UNCONFIRMED/);
assert.match(profileApi, /enforceSameOrigin/);
assert.match(preferencesApi, /request\.method === 'GET'/);
assert.match(preferencesApi, /request\.method !== 'PUT'/);
assert.match(preferencesApi, /PREFERENCES_WRITE_UNCONFIRMED/);
assert.match(preferencesApi, /enforceSameOrigin/);
assert.match(deletionApi, /deleteFirestoreDocumentTree/);
assert.ok(deletionApi.includes("deleteFirestoreDocumentTree(context.env, 'users', email)"), 'Deletion removes email-keyed Settings data for brand identity and Universal Connections.');
assert.match(deletionApi, /emailScopedDocumentsDeleted/);
assert.match(deletionApi, /deleteStoragePrefix\(context\.env, `users\/\$\{uid\}\/`\)/);
assert.match(deletionApi, /deleteStoragePrefix\(context\.env, `profile\/\$\{uid\}\/`\)/, 'Account deletion must remove profile avatars saved by Settings.');
assert.match(deletionApi, /assertFreshAuth/);
assert.ok(deletionApi.includes('const RECENT_AUTH_SECONDS = 4 * 60'), 'Server account deletion must use a conservative recent-auth window.');
assert.ok(runtime.includes('Date.now() / 1000 - authTime > 240'), 'Client account deletion must enforce the same recent-auth window before erasing cloud data.');
assert.ok(runtime.includes("if (!confirmed) return;"), 'Cancelling the Delete Account confirmation must not send a request or erase account state.');
assert.ok(runtime.includes("closest('#ovyx-security-delete')"), 'The visible Security Delete Account button must be connected to the guarded deletion action.');
assert.ok(html.includes("if(!r.ok||d?.ok!==true||d?.deleted!==true)"), 'Profile account deletion must require explicit server confirmation before deleting the Firebase identity.');
assert.match(deletionApi, /X-OVYX-Account-Deletion/);
assert.match(brandProfileApi, /setFirestoreDocumentAtPath/);
assert.match(brandProfileApi, /deleteFirestoreDocumentAtPath/);
assert.ok(brandProfileApi.includes("['users', identity.email, 'brand_profile', 'config']"));
assert.match(connectionsApi, /testUserConnection/);
assert.match(connectionsApi, /setFirestoreDocumentAtPath/);
assert.ok(connectionsApi.includes("['users', auth.email, 'universal_connections']"));
assert.match(revokeSessionsApi, /enforceSameOrigin/);
assert.match(revokeSessionsApi, /revokeFirebaseRefreshTokens/);

// The shared model adapter is now the security boundary for Cloudflare-only routing.
assert.match(providers, /withCloudflareAIOnly\(env\)/);
assert.match(providers, /callCloudflareWorkersAI\(secureEnv/);
assert.match(providers, /OVYX_CLOUDFLARE_FREE_MODEL/);
assert.doesNotMatch(providers, /providerOrder\(|callGemini|callClaude|callDeepSeek|callOpenAI|callGroq|callOpenRouter/);
assert.doesNotMatch(providers, /preferredProvider|providerRouting|fallback/,
  'Removed multi-provider priority/fallback controls must not be reintroduced into the shared router.');
// The shared Cloudflare router remains first; only an exhausted OVYX quota may
// activate the separately encrypted personal Brain connection in these routes.
assert.match(assistant, /const routeCallModel = async/);
assert.match(gateway, /const routeCallModel = async/);
assert.match(assistant, /return callModel\(env, \{/);
assert.match(gateway, /return callModel\(env, \{/);
assert.match(assistant, /personalAIConnectionActive/);
assert.match(gateway, /personalAIConnectionActive/);
assert.match(assistant, /DAILY_RATION_EXHAUSTED/);
assert.match(gateway, /DAILY_RATION_EXHAUSTED/);
assert.match(multipage, /callModel\(/);

assert.ok(packageJson.scripts.test.includes('scripts/ovyx-settings-actions.test.mjs'), 'Settings action regressions must run in the npm test chain.');
assert.doesNotMatch(runtime, /Bearer\s+[A-Za-z0-9._~+/=-]{20,}/i, 'The Settings runtime must not contain a literal access token.');
assert.doesNotMatch(runtime, /(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9_]{20,}|AIza[0-9A-Za-z_-]{30,})/, 'The Settings runtime must not contain provider credentials.');


// Account AI preferences are validated, persisted and read back by the authenticated server API.
assert.deepEqual(normalizeAIPreferences({}), AI_PREFERENCE_DEFAULTS);
assert.deepEqual(
  normalizeAIPreferences({ provider: 'not-a-provider', model: 'unknown-model', contextFiles: 'false' }),
  AI_PREFERENCE_DEFAULTS,
  'Unknown AI preference enums and non-boolean toggles must fall back to safe defaults.'
);
assert.deepEqual(
  normalizeAIPreferences({ provider: 'openai', model: 'gpt-6.1-sol', routing: 'preferred-first', fallback: 'next', explain: false, contextFiles: false }),
  { ...AI_PREFERENCE_DEFAULTS, explain: false, contextFiles: false },
  'Stage 8 must migrate legacy provider/model/routing/fallback selections to OVYX-managed routing while preserving actual user safety/context preferences.'
);
assert.ok(aiPreferencesApi.includes('verifyFirebaseIdToken'), 'AI preference reads and writes must authenticate a Firebase identity.');
assert.ok(aiPreferencesApi.includes('enforceSameOrigin'), 'AI preference writes must reject cross-origin requests.');
assert.ok(aiPreferencesApi.includes("request.method === 'GET'"), 'AI preferences must support authenticated server reads.');
assert.ok(aiPreferencesApi.includes("request.method !== 'PUT'"), 'AI preferences must use explicit PUT writes.');
assert.ok(aiPreferencesApi.includes('AI_PREFERENCES_WRITE_UNCONFIRMED'), 'AI preference saves must fail closed when read-back verification fails.');
assert.ok(aiPreferencesApi.includes("['users', uid, 'settings', 'ai_preferences']"), 'AI preferences must be scoped to the authenticated account.');
assert.ok(runtime.includes("const AI_PREFERENCES_ENDPOINT = '/api/settings/ai'"), 'Settings must connect AI preferences to the authenticated endpoint.');
assert.ok(runtime.includes('async function loadAIPreferencesFromServer()'), 'Settings must restore and migrate account AI preferences on load.');
assert.ok(runtime.includes('Preferences saved to your OVYX account and verified by the server.'), 'AI Save must distinguish a server-confirmed save from local-only storage.');
assert.ok(runtime.includes('AI preferences reset to defaults and verified by the server.'), 'AI Reset must persist defaults and verify them on the server.');
assert.ok(runtime.includes('Account AI preferences could not be verified.'), 'AI preference sync failures must be visible and keep the existing local copy.');
assert.ok(runtime.includes("const name = $('set-profile-name') || $('set-profile-name-legacy')"), 'Profile hydration must target both modern and legacy display-name controls.');
assert.ok(runtime.includes("const workspace = $('set-workspace-name') || $('set-workspace-name-legacy')"), 'Profile hydration must target both modern and legacy workspace-name controls.');
assert.ok(runtime.includes('installDestructiveConfirmationPreference();'), 'The project-delete confirmation setting must be wired to the real project deletion action.');
assert.ok(middleware.includes('/assets/ovyx-settings-billing-live.js?v=20261019-1'), 'The server-backed Billing runtime must load through the application shell.');
assert.ok(headers.includes('/assets/ovyx-settings-billing-live.js'), 'Billing runtime responses must not be cached.');
assert.ok(billingRuntime.includes("getJson('/api/payments/status', requestedUser)"), 'Billing must use authenticated server subscription status.');
assert.ok(billingRuntime.includes("getJson('/api/tokens/balance', requestedUser)"), 'Billing must use the authenticated server token balance.');
assert.ok(billingRuntime.includes("getJson('/api/payments/history', requestedUser)"), 'Billing must display payment history fetched from the server.');
assert.ok(billingRuntime.includes('data-ovyx-legacy-quota-compat'), 'The server-backed Billing panel must satisfy legacy meter selectors without exposing local quota data.');
assert.ok(billingRuntime.includes("'<span id=\"ovyx-bill-used\">0</span><span class=\"ovyx-billing-limit\">Legacy quota compatibility only</span>'"), 'Legacy usage-refresh compatibility nodes must stay hidden and must not overwrite visible server-backed usage.');
assert.ok(billingRuntime.includes('No local browser history was substituted') || billingRuntime.includes('No browser-only balance or payment history is being presented as verified.'), 'Billing must not present local browser data as verified payment history.');
assert.ok(paymentHistoryApi.includes('verifyFirebaseIdToken'), 'Payment history must authenticate the user.');
assert.ok(paymentHistoryApi.includes('identity.user.uid'), 'Payment history identity must come from the verified token, never a query UID.');
assert.ok(paymentHistoryApi.includes('findRecentPaymentsForUid(env, identity.user.uid, 8)'), 'Payment history must query only the authenticated user and bound results.');
assert.ok(paymentHistoryApi.includes('Cache-Control'), 'Payment history responses must disable caching.');
assert.ok(firebaseQuery.includes("collectionId: 'payment_orders'"), 'Payment history must read existing payment order records.');
assert.ok(firebaseQuery.includes("field: { fieldPath: 'uid' }"), 'Payment history queries must be scoped to a user ID.');
assert.ok(firebaseQuery.includes('limit: maxResults'), 'Payment history queries must remain bounded.');
assert.ok(runtime.includes("const EXTERNAL_DATA_LAYER_CONFIG_KEY = 'ovyx.data.layer.external.v1'"), 'External metadata sync must use its own preference key instead of toggling built-in cloud sync.');
assert.ok(runtime.includes('async function syncExternalProjectMetadata()'), 'External metadata sync must perform a real authenticated HTTP write.');
assert.ok(runtime.includes("if (!data || data.ok !== true)"), 'External metadata sync must require explicit server confirmation of a successful write.');
assert.ok(runtime.includes("window.confirm('Enable external metadata sync for '"), 'Sending a Firebase ID token to a third-party endpoint must require explicit destination-specific consent.');
assert.ok(runtime.includes("credentials: 'omit'") && runtime.includes("cache: 'no-store'"), 'External Data API writes must omit ambient cookies and bypass caches.');
assert.ok(runtime.includes('consentedOrigin !== endpointUrl.origin'), 'Sync must fail closed if the stored consent does not match the active endpoint origin.');
assert.ok(runtime.includes('Only the bounded project metadata was sent.'), 'External sync status must accurately describe that only project metadata was sent.');
assert.ok(runtime.includes("pageCount: Array.isArray(project.pages) ? Math.min(project.pages.length, 1000) : 0"), 'External sync must bound the project page count it sends.');

// The Cloudflare Pages route table must be at the Pages build-output root. A similarly named file
// inside functions/ is not the deployed routing contract and previously allowed these tests to pass
// while the production router ignored the intended route list.
assert.ok(fs.existsSync(new URL('../_routes.json', import.meta.url)),
  'Cloudflare Pages routing rules must exist at the repository/build-output root.');
const pagesRoutes = JSON.parse(read('_routes.json'));
assert.ok(pagesRoutes.include.includes('/*'),
  'The Pages function middleware must run for the shell, nested HTML routes, favicon fallback and canonical tab-icon URL.');
assert.ok(pagesRoutes.exclude.includes('/assets/*') && pagesRoutes.exclude.includes('/manifest.json'),
  'Static asset files must bypass the middleware to avoid unnecessary Function invocations.');
assert.equal(fs.existsSync(new URL('../functions/_routes.json', import.meta.url)), false,
  'Do not leave the route configuration under functions/ where Pages does not read it.');
assert.ok(!pagesRoutes.exclude.includes('/favicon.ico') && !pagesRoutes.exclude.includes('/ovyx-tab-v6.svg'),
  'The browser favicon endpoints must not be excluded from the middleware.');

// Regression contracts for the Settings/Profile split-brain and scoped Studio cancellation fixes.
assert.ok(runtime.includes('function syncLocalProfileCache(profile, updatedAt, user)')
  && runtime.includes('syncLocalProfileCache(profile, data.updatedAt, requestedUser)')
  && runtime.includes('String(currentUser().uid) !== String(requestedUser.uid)'),
  'Server-backed Profile hydration must keep the renderer cache user-scoped and reject stale responses after account switching.');
assert.ok(html.includes("if(id==='appearance'){this.syncAppearance()}},")
  && !html.includes("this.syncAppearance();ThemeLab.apply()}"),
  'Opening Appearance must not overwrite canonical saved colours with a legacy Theme Lab preset.');
assert.ok(middleware.includes('/assets/ovyx-webstudio-cancel-safety.js?v=20261022-2'),
  'The app shell must load the shared Web Studio task-cancellation module.');
assert.ok(cancelSafetyRuntime.includes("button.id = 'ws-task-cancel'"),
  'The shared cancellation module must create one touch-friendly Cancel control.');
assert.ok(cancelSafetyRuntime.includes('const cancelActiveTask = function ()')
  && cancelSafetyRuntime.includes('restoreProjectOnly(activeStudio, snapshot, taskProjectWasActive)'),
  'Cancel must restore only the affected task project through the currently active Studio instance.');
assert.ok(cancelSafetyRuntime.includes('__OVYX_WEBSTUDIO_TASK_SESSION_V2__')
  && cancelSafetyRuntime.includes('taskSession.snapshot'),
  'Rollback ownership must survive WebStudio object replacement during hydration or rendering.');
assert.ok(cancelSafetyRuntime.includes('ovyx.webstudio.rollback.snapshot.v3.')
  && cancelSafetyRuntime.includes('persistRollbackSnapshot(snapshot)')
  && cancelSafetyRuntime.includes('readPersistedRollbackSnapshot(activeProjectId)'),
  'The last-good project snapshot must be persisted in browser storage and recoverable even if the in-memory Studio session is lost.');
assert.ok(cancelSafetyRuntime.includes('installBrowserRollbackCapture()')
  && cancelSafetyRuntime.includes("document.addEventListener('pointerdown', armBeforeBrowserSubmit, true)")
  && cancelSafetyRuntime.includes('installBrowserFetchCancellation()'),
  'Mobile submission must snapshot in capture phase and connect the browser Cancel control to the active API request.');
assert.ok(cancelSafetyRuntime.includes('window.setInterval(function ()')
  && cancelSafetyRuntime.includes('install(studio)'),
  'The cancellation guard must rebind after the app replaces its WebStudio controller or agent methods.');
assert.ok(cancelSafetyRuntime.includes('function taskIsRunning(studio)')
  && cancelSafetyRuntime.includes('Number(taskSession.inFlightCount || 0) > 0'),
  'Cancel visibility must follow the tracked async task even if a mobile handler clears pendingBuild early.');
assert.ok(cancelSafetyRuntime.includes('taskSession.generation = Number(taskSession.generation || 0) + 1')
  && cancelSafetyRuntime.includes('controllers.forEach(function (controller)')
  && cancelSafetyRuntime.includes("candidate.abortActiveAi && candidate.abortActiveAi()"),
  'Cancel must invalidate stale callbacks and abort every captured request controller, including when Studio was replaced.');
assert.ok(cancelSafetyRuntime.includes('releaseComposerBusyState()')
  && cancelSafetyRuntime.includes("send.removeAttribute('aria-busy')"),
  'Cancel must release composer busy indicators instead of leaving the mobile UI stuck.');
assert.ok(cancelSafetyRuntime.includes('coordinator.cancel()')
  && cancelSafetyRuntime.includes("safeAssign(studio, 'project', finalProject)"),
  'The touch Cancel control must call the shared coordinator and restore both the project graph and the active Studio project reference.');
assert.ok(html.includes('rollbackAgentChanges(baseGraph,appliedGraph,originalProject)')
  && html.includes("this.rollbackAgentChanges(rollbackGraph,appliedGraph,rollbackProject)")
  && !html.includes("const restoredProjects=JSON.parse(JSON.stringify(rollbackState?.projects||[]))"),
  'Failed Build/Fix runs must restore only agent-touched files rather than replacing the entire project list.');

assert.ok(html.includes('let boosterBalanceRevision = 0')
  && html.includes('const t=await u.getIdToken(true)')
  && html.includes('revision!==boosterBalanceRevision')
  && html.includes("window.addEventListener('firebase-auth-state-ready'"),
  'Token Booster balance must pin its token to the initiating Firebase user and ignore stale account responses.');

// Billing and Usage must never render an authenticated account's late response
// after Firebase has switched to a different account.
assert.ok(billingRuntime.includes('billingState.uid') && billingRuntime.includes('clearBillingState(requestedUid)')
  && billingRuntime.includes('billingRequest.uid === requestedUid')
  && billingRuntime.includes('generation !== billingGeneration')
  && billingRuntime.includes("window.addEventListener('firebase-auth-state-ready'"),
  'Billing must invalidate in-flight account data and refresh from the window auth event.');
assert.ok(billingRuntime.includes("getJson('/api/payments/status', requestedUser)")
  && billingRuntime.includes("getJson('/api/tokens/balance', requestedUser)")
  && billingRuntime.includes("getJson('/api/payments/history', requestedUser)"),
  'All Billing requests must use the Firebase account captured when refresh began.');
assert.ok(runtime.includes('let usageLoadRevision = 0')
  && runtime.includes('api(QUOTA_ENDPOINT, null, requestedUser)')
  && runtime.includes('revision !== usageLoadRevision')
  && runtime.includes("meter.textContent = 'Sign in to load usage'"),
  'AI Usage must ignore late responses from a previous account and clear account-only values on sign-out.');

console.log('OVYX Settings actions tests passed: server-backed profile and notifications, account and email-scoped cleanup, Brand Identity, live Universal Connection tests, session revocation, usage, workspace toggles, editor mode and AI routing.');

assert.match(runtime, /const SETTINGS_REQUEST_TIMEOUT_MS = 15000/, 'Settings network operations must have a bounded timeout.');
assert.match(runtime, /withSettingsTimeout\(user\.getIdToken\(false\), 'Account verification'\)/, 'Firebase token refresh must not leave Settings actions waiting forever.');
assert.match(runtime, /const controller = new AbortController\(\)/, 'Settings fetches must be abortable when the request deadline is reached.');
assert.match(runtime, /signal: controller\.signal/, 'The request deadline must cancel the underlying fetch.');
assert.match(runtime, /code: 'SETTINGS_TIMEOUT'/, 'Timed-out Settings operations must expose a stable recoverable error code.');
assert.match(runtime, /finally \{\s*clearTimeout\(timeout\);\s*\}/, 'Fetch timeout handles must always be cleared.');

assert.match(runtime, /ovyx-settings-navigation-quality-v1/, 'The Settings runtime must install the dedicated navigation quality layer.');
assert.ok(runtime.includes('min-height: 44px'), 'Settings category controls must meet comfortable touch-target height.');
assert.ok(runtime.includes('overflow-x: auto'), 'Mobile Settings categories must remain horizontally reachable without clipping.');
assert.ok(runtime.includes('-webkit-overflow-scrolling: touch'), 'Mobile Settings category navigation must support native momentum scrolling.');
assert.ok(runtime.includes('.ovyx-settings-main {\n        min-height: 62svh;\n        height: auto;\n        overflow: visible !important;'), 'Settings content must not be clipped by the main panel wrapper.');

// Notification reads and writes must remain bound to the Firebase account
// that initiated the request, even if the user switches accounts mid-flight.
const notificationLoad = runtime.slice(
  runtime.indexOf('async function loadNotifications()'),
  runtime.indexOf('async function saveNotifications(button, reset)')
);
const notificationSave = runtime.slice(
  runtime.indexOf('async function saveNotifications(button, reset)'),
  runtime.indexOf('async function loadUsage()')
);
assert.ok(notificationLoad.includes('const requestedUser = currentUser()')
  && notificationLoad.includes('const requestedUid = String(requestedUser && requestedUser.uid || \'\')')
  && notificationLoad.includes('const storageKey = notificationStorageKey(requestedUser)'),
  'Notification hydration must capture the initiating account and its dedicated local cache key.');
assert.ok(notificationLoad.includes('String(activeUser.uid) !== requestedUid')
  && notificationLoad.includes('localStorage.getItem(storageKey)'),
  'Late notification responses and fallback reads must not hydrate another account.');
assert.ok(runtime.includes('function notificationStorageKey(user)')
  && runtime.includes('notificationStorageKey(requestedUser)'),
  'Notification cache keys must accept an explicit account identity.');
assert.ok(notificationSave.includes('const requestedUser = currentUser()')
  && notificationSave.includes('String(activeUser.uid) !== requestedUid')
  && notificationSave.includes('localStorage.setItem(storageKey, JSON.stringify(savedNotifications))'),
  'Notification writes must cache under the initiating account and avoid applying stale responses to a newly active account.');
assert.ok(runtime.includes('let notificationDraftUid = \'\'')
  && runtime.includes('notificationDraftUid = requestedUid')
  && runtime.includes('Never reuse a draft created under another Firebase identity')
  && runtime.includes('Switch the in-memory draft to this account before awaiting the server'),
  'Notification drafts must switch to the active Firebase account before async hydration and must never save a previous account draft.');

