import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const catalogue = read('assets/ovyx-personal-connections-catalogue.js');
const center = read('assets/ovyx-personal-connections-center.js');
const brandIcons = read('assets/ovyx-provider-brand-icons.js');
const middleware = read('functions/_middleware.js');
const headers = read('_headers');
const packageJson = JSON.parse(read('package.json'));

assert.match(catalogue, /const SERVICES = Object\.freeze\(\[/);
for (const service of [
  'OpenAI','Anthropic Claude','Google Gemini','DeepSeek','Groq','OpenRouter',
  'Stripe','Paystack','Flutterwave','OPay','Resend','SendGrid','Twilio',
  'WhatsApp Cloud API','Slack','Discord','Notion','Airtable','HubSpot',
  'Salesforce','Shopify','WooCommerce','Supabase','Cloudflare','Google Drive',
  'Google Sheets','Google Calendar','GitHub','Figma','Custom HTTPS API'
]) assert.ok(catalogue.includes("name:'" + service + "'"), 'Catalogue must include ' + service);

assert.match(catalogue, /OVYXProviderBrandIcons.*render/, 'Catalogue must use bundled provider marks.');
assert.doesNotMatch(catalogue, /<img[^>]+(?:src|referrerpolicy)=/i, 'Provider marks must render from bundled SVG assets without remote image requests.');
assert.match(catalogue, /OAuth:/, 'Every service card must disclose OAuth availability.');
assert.match(catalogue, /Project adapter:/, 'Every service card must disclose project-adapter readiness.');
assert.match(catalogue, /Refresh: supported|Refresh: reconnect required/, 'OAuth cards must disclose token refresh readiness.');
assert.match(catalogue, /Generic HTTPS adapter ready/, 'The generic project adapter must be identified accurately.');
assert.match(catalogue, /0 native provider adapters/, 'The catalogue must not invent provider-specific project adapters.');
assert.match(catalogue, /The separate GitHub account OAuth flow is not a project connection adapter/);
assert.match(catalogue, /OVYX platform checkout routes are separate from project adapters/);
assert.match(catalogue, /OAuth-enabled services use a real consent and callback flow/);
for (const service of ['notion','slack','discord','googledrive','googlesheets','googlecalendar']) assert.ok(catalogue.includes("oauthService:'" + service + "'"), 'OAuth service must be registered: ' + service);
assert.match(catalogue, /ovyx:connection-oauth-readiness/);
assert.match(catalogue, /__OVYX_CONNECTION_OAUTH_READINESS__/);
assert.match(center, /__OVYX_CONNECTION_OAUTH_READINESS__/);
assert.match(catalogue, /ovyx:connection-oauth-start/);
assert.match(catalogue, /enabled:false/, 'OAuth-only or unsupported signed integrations must not offer a misleading Connect action.');
assert.match(catalogue, /if \(service\.type === 'ai'\)/, 'AI providers must use their dedicated secure Personal AI flow.');
assert.match(catalogue, /data-ovyx-personal-ai-manager/, 'AI catalogue entries must reuse the existing Personal AI manager.');
assert.match(catalogue, /data-pc-add/, 'Non-AI services must reuse the existing Personal Connections setup flow.');
assert.match(catalogue, /endpoint\.value = ''/, 'The catalogue must not invent or prefill a provider endpoint.');
assert.match(catalogue, /Saving the connection does not create a native provider adapter/);
assert.match(catalogue, /new MutationObserver/, 'The catalogue must remount when the dedicated page is inserted.');
assert.match(catalogue, /#view-personal-connections/, 'The catalogue must mount only in the dedicated Personal Connections page.');
assert.doesNotMatch(catalogue, /cdn\.simpleicons\.org|google\.com\/s2\/favicons/, 'Catalogue marks must not depend on remote hosts.');
assert.match(catalogue, /setAttribute\('aria-label', 'Service catalogue'\)/);
assert.match(center, /Your connections\. One secure home\./, 'The existing Personal Connections centre must remain intact.');
assert.match(center, /OVYXProviderBrandIcons.*render/, 'Saved cards must use bundled provider marks.');
assert.match(center, /function brandIcon\(x,size=40\)\{const name=String\(x\?\.oauthProvider\|\|x\?\.provider\|\|x\?\.service\|\|x\?\.name\|\|kind\(x\?\.type\)\)/, 'Saved cards must resolve brand artwork from the OAuth/provider identity before a user-defined connection name.');
assert.match(center, /const hasMark=renderer\?\.hasMark\(name\)===true;const width=hasMark\?size:Math\.round\(size\*1\.8\)/, 'Saved cards must give full-width wordmark fallbacks enough room instead of clipping them inside square logo tiles.');
assert.doesNotMatch(center, /cdn\.simpleicons\.org|google\.com\/s2\/favicons/, 'Saved marks must not depend on remote hosts.');
for (const [brand, color] of [['discord','#5865F2'],['airtable','#18BFFF'],['hubspot','#FF7A59'],['anthropic','#D97757'],['supabase','#3ECF8E'],['cloudflare','#F38020']]) {
  assert.ok(brandIcons.includes("'" + brand + "'" ) && brandIcons.includes("'" + color + "'"), 'Saved ' + brand + ' mark must use its registered brand colour.');
}
assert.match(brandIcons, /fill=/, 'Bundled provider marks must render a local tile background.');
assert.match(brandIcons, /const EXTRA=Object\.freeze/, 'Multi-path brand SVGs must be bundled locally.');
const iconWindow = {};
vm.runInNewContext(brandIcons, { window: iconWindow });
for (const provider of ['Notion','Google Drive','Google Sheets','Google Calendar','Discord','Slack','Figma','Airtable','HubSpot','DeepSeek']) {
  assert.equal(iconWindow.OVYXProviderBrandIcons.hasMark(provider), true, provider + ' must resolve to a bundled brand mark.');
  const svg = iconWindow.OVYXProviderBrandIcons.render(provider, 44);
  assert.equal(svg.startsWith('<svg'), true, provider + ' must render an SVG brand mark.');
  assert.equal(svg.includes('<path') || svg.includes('<rect') || svg.includes('<g'), true, provider + ' SVG must contain visible vector artwork.');
}
const deepseekSvg = iconWindow.OVYXProviderBrandIcons.render('DeepSeek', 44);
assert.equal(iconWindow.OVYXProviderBrandIcons.hasMark('DeepSeek'), true, 'DeepSeek must resolve to a verified bundled brand mark.');
assert.equal(deepseekSvg.includes('fill="#4D6BFE"'), true, 'DeepSeek must render in its registered brand blue.');
assert.equal(deepseekSvg.includes('M11.58 18.168'), true, 'DeepSeek must include the complete lower whale silhouette, not a truncated path.');
assert.equal(deepseekSvg.includes('m3.11 1.596'), true, 'DeepSeek must include its complete inner eye detail.');
assert.equal(deepseekSvg.includes('wordmark'), false, 'DeepSeek must render its full vector brand mark, not a text fallback.');
const notionSvg = iconWindow.OVYXProviderBrandIcons.render('Notion', 44);
assert.equal(notionSvg.includes('fill="#000000"'), true, 'Notion must render its complete black app mark.');
assert.equal(notionSvg.includes('fill="#FFFFFF"'), true, 'Notion must include the white N glyph.');
const driveSvg = iconWindow.OVYXProviderBrandIcons.render('Google Drive', 44);
assert.equal(driveSvg.includes('linearGradient'), true, 'Google Drive must retain its full multicolour mark.');
assert.equal(driveSvg.includes('xlink:href'), false, 'Google Drive SVG references must use browser-safe href attributes.');
assert.equal(driveSvg.includes('id="ovyx-googledrive-path-1"'), true, 'Google Drive clipping path IDs must be namespaced for safe rendering.');
assert.equal(driveSvg.includes('href="#ovyx-googledrive-path-1"'), true, 'Google Drive use references must target the namespaced clipping path.');
assert.equal(driveSvg.includes('href="#path-1"'), false, 'Google Drive must not retain stale references after SVG IDs are namespaced.');
const paystackWordmark = iconWindow.OVYXProviderBrandIcons.render('Paystack', 44);
assert.match(paystackWordmark, /width="79" height="26"/, 'Fallback wordmarks must preserve the SVG viewBox aspect ratio instead of stretching or cropping.');
assert.equal(paystackWordmark.includes('fill="#00C3F7"'), true, 'Paystack fallback must use its registered brand colour.');
for (const provider of ['Paystack','Flutterwave','OPay']) assert.equal(iconWindow.OVYXProviderBrandIcons.hasMark(provider), false, provider + ' must use an intentional wordmark fallback until verified artwork is bundled.');

assert.match(brandIcons, /const ALIASES=/, 'Every catalogue provider must resolve through the explicit brand alias registry.');
assert.match(brandIcons, /function render\(/, 'Every provider must render either a bundled brand glyph or a readable wordmark.');
assert.ok(brandIcons.includes('hasMark:name=>{const n='), 'The renderer must resolve every provider to a bundled mark or wordmark fallback.');
for (const brand of ['openai','groq','twilio','slack','salesforce','figma','gemini','googlesheets','googlecalendar','sendgrid','woocommerce','googledrive']) assert.ok(brandIcons.includes('"' + brand + '"'), 'Verified bundled logo artwork must exist for ' + brand + '.');
assert.match(brandIcons, /dominant-baseline="middle"/, 'Providers without a verified bundled glyph must use a readable wordmark, not initials.');
assert.match(center, /return '<span class="pc-brand'\+\(hasMark\?'':' pc-brand-wordmark'\)/, 'Provider marks must render in a single logo tile without nested generic icon frames.');
assert.match(center, /const width=hasMark\?size:Math\.round\(size\*1\.8\)/, 'Saved provider wordmarks must have a full-width tile rather than being clipped into a square.');

assert.match(center, /function grant\(/, 'Existing project permission management must remain intact.');
assert.match(center, /async function test\(/, 'Existing connection verification must remain intact.');
assert.match(center, /function containsConnectionsPage\(node\)/, 'Late dedicated page insertion must be detected from the inserted subtree.');
assert.match(center, /#view-personal-connections/, 'Connection management must render in its dedicated page.');
assert.match(center, /for\(const node of record\.addedNodes\)/, 'The Personal Connections observer must inspect only newly added nodes.');
assert.match(center, /observer\.disconnect\(\)/, 'The one-time panel discovery observer must disconnect after mounting.');
assert.doesNotMatch(center, /new MutationObserver\(mount\)/, 'Do not run a full-document mount query for every shell mutation.');
assert.match(center, /ovyx:view-changed/, 'The connection page must react to canonical route changes.');
assert.match(middleware, /ovyx-personal-connections-catalogue\.js\?v=/, 'The catalogue runtime must be loaded by Pages middleware.');
assert.match(headers, /\/assets\/ovyx-personal-connections-catalogue\.js[\s\S]*?Cache-Control: no-store/, 'The catalogue runtime must not be served stale.');
assert.match(headers, /\/assets\/ovyx-personal-connections-center\.js[\s\S]*?Cache-Control: no-store/, 'The connection controller must not be served stale.');
assert.ok(middleware.includes('ovyx-provider-brand-icons.js?v=20261210-3'), 'Pages middleware must load the latest bundled provider marks.');
assert.match(middleware, /ovyx-personal-connections-center\.js\?v=20261209-1/);
assert.match(middleware, /ovyx-personal-connections-catalogue\.js\?v=20261209-1/);
assert.ok(packageJson.scripts.test.includes('scripts/ovyx-personal-connections-catalogue.test.mjs'), 'The catalogue regression test must run in the full test suite.');

console.log('Personal Connections catalogue tests passed: branded service discovery, honest OAuth and adapter status, safe connection handoff, and preservation of existing account controls.');
