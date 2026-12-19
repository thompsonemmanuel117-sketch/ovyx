// Home dashboard now links its compact website preview directly to the main Projects library.
const BRAND_FAVICON_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" role="img" aria-labelledby="title"><title id="title">OVYX</title><defs><linearGradient id="ovyxBrandGold" x1="0" y1="1" x2="1" y2="0"><stop offset="0%" stop-color="#6d4309"/><stop offset="22%" stop-color="#c58c28"/><stop offset="48%" stop-color="#fff1b2"/><stop offset="70%" stop-color="#e8b64f"/><stop offset="100%" stop-color="#7a490c"/></linearGradient></defs><rect width="128" height="128" rx="29" fill="#0b1020"/><g transform="translate(4.8 4.8) scale(1.85)"><path d="M32 5L55 18.5V45.5L32 59L9 45.5V18.5L32 5Z" fill="none" stroke="url(#ovyxBrandGold)" stroke-linejoin="round" stroke-width="6.5"/><path d="M32 18L44 25V39L32 46L20 39V25L32 18Z" fill="none" stroke="url(#ovyxBrandGold)" stroke-linejoin="round" stroke-width="6.5"/></g></svg>';

const LAUNCH_SCRIPT = '<script defer src="/assets/ovyx-project-workspace-picker.js?v=20261110-20"></script><script defer src="/assets/ovyx-sidebar-account-sync.js?v=20261114-4"></script><script defer src="/assets/ovyx-projects-unified-flow.js?v=20261114-6"></script><script defer src="/assets/ovyx-account-notifications.js?v=20261114-1"></script><script defer src="/assets/ovyx-inbox-experience.js?v=20261118-1"></script><script defer src="/assets/ovyx-launch-polish.js?v=20261110-1"></script><script defer src="/assets/ovyx-assistant-workspace.js?v=20261219-2"></script><script defer src="/assets/ovyx-ai-trust.js?v=20261114-1"></script><script defer src="/assets/ovyx-studio-trace.js?v=20261018-3"></script><script defer src="/assets/ovyx-sentinel.js?v=20261018-4"></script><script defer src="/assets/ovyx-sentinel-avatar-3d.js?v=20261018-1"></script><script defer src="/assets/ovyx-provider-availability.js?v=20261030-1"></script><script defer src="/assets/ovyx-webstudio-reliability.js?v=20261019-2"></script><script defer src="/assets/ovyx-webstudio-research.js?v=20261019-1"></script><script defer src="/assets/ovyx-image-generation.js?v=20261031-1"></script><script defer src="/assets/ovyx-webstudio-asset-optimizer.js?v=20261031-1"></script><script defer src="/assets/ovyx-webstudio-project-branding.js?v=20261021-11"></script><script defer src="/assets/ovyx-webstudio-navigation-polish.js?v=20261021-4"></script><script defer src="/assets/ovyx-webstudio-fullstack-upgrade.js?v=20261021-2"></script><script defer src="/assets/ovyx-webstudio-project-export.js?v=20261104-1"></script><script defer src="/assets/ovyx-webstudio-code-search.js?v=20261113-2"></script><script defer src="/assets/ovyx-webstudio-apply-suggestions.js?v=20261019-1"></script><script defer src="/assets/ovyx-settings-billing-live.js?v=20261019-1"></script><script defer src="/assets/ovyx-webstudio-quality.js?v=20261027-1"></script><script defer src="/assets/ovyx-additional-ai-provider-diagnostics.js?v=20261030-1"></script><script defer src="/assets/ovyx-admin-workspace.js?v=20261018-2"></script><script defer src="/assets/ovyx-admin-controls.js?v=20261030-1"></script><script defer src="/assets/ovyx-app-studio-brand-dna.js?v=20261115-1"></script><script defer src="/assets/ovyx-app-studio-url-analyzer.js?v=20261115-1"></script><script defer src="/assets/ovyx-app-studio-link-builder.js?v=20261116-4"></script><script defer src="/assets/ovyx-app-studio-project-brain.js?v=20261018-4"></script><script defer src="/assets/ovyx-app-studio-visual-refresh.js?v=20261116-1"></script><script defer src="/assets/ovyx-app-studio-premium-polish.js?v=20261117-4"></script><script defer src="/assets/ovyx-app-studio-workspace.js?v=20261115-3"></script><script defer src="/assets/ovyx-webstudio-cancel-safety.js?v=20261022-2"></script><script defer src="/assets/ovyx-scoped-rollback.js?v=20261022-13"></script><script defer src="/assets/ovyx-webstudio-visual-editor.js?v=20261101-1"></script><script defer src="/assets/ovyx-publishing-center.js?v=20261104-1"></script><script defer src="/assets/ovyx-website-management.js?v=20261211-1"></script><script defer src="/assets/ovyx-live-site-updater.js?v=20261105-1"></script><script defer src="/assets/ovyx-connect-brand-icons.js?v=20261105-1"></script><script defer src="/assets/ovyx-connect-ai-fallback.js?v=20261105-2"></script><script defer src="/assets/ovyx-provider-brand-icons.js?v=20261210-4"></script><script defer src="/assets/ovyx-personal-connections-center.js?v=20261209-1"></script><script defer src="/assets/ovyx-personal-connections-catalogue.js?v=20261209-1"></script><script defer src="/assets/ovyx-platform-motion.js?v=20261106-1"></script><script defer src="/assets/ovyx-command-centre.js?v=20261107-1"></script><script defer src="/assets/ovyx-dashboard-navigation.js?v=20261110-6"></script><script defer src="/assets/ovyx-app-shell-polish.js?v=20261110-1"></script><script defer src="/assets/ovyx-home-dashboard-behavior.js?v=20261114-1"></script><script defer src="/assets/ovyx-home-recent-website-gallery.js?v=20261114-2"></script><script defer src="/assets/ovyx-home-recent-page.js?v=20261117-1"></script><script defer src="/assets/ovyx-project-sharing.js?v=20261114-7"></script><script defer src="/assets/ovyx-template-library.js?v=20261121-1"></script><script defer src="/assets/ovyx-sidebar-navigation-repair.js?v=20261117-1"></script><script defer src="/assets/ovyx-mobile-drawer-navigation.js?v=20261208-2"></script><script defer src="/assets/ovyx-navigation-reliability.js?v=20261208-3"></script><script defer src="/assets/ovyx-assistant-composer-reliability.js?v=20261121-4"></script><script defer src="/assets/ovyx-help-support.js?v=20261120-1"></script><script defer src="/assets/ovyx-ai-assistant-page.js?v=20261120-1"></script><script defer src="/assets/ovyx-plan-board-order.js?v=20261120-1"></script><script defer src="/assets/ovyx-webstudio-work-streaming.js?v=20261218-1"></script>';

export async function onRequest(context) {
  const url = new URL(context.request.url);

  // Browser engines often fall back to /favicon.ico, including on reloads and
  // nested SPA paths. Never let an obsolete static file or cached default icon
  // answer that request: serve the same canonical OVYX mark directly.
  if ((url.pathname.toLowerCase().endsWith('/favicon.ico') || (url.pathname === '/ovyx-tab-v6.svg' || url.pathname === '/ovyx-tab-v7.svg'))) {
    return new Response(BRAND_FAVICON_SVG, {
      status: 200,
      headers: {
        'Content-Type': 'image/svg+xml; charset=utf-8',
        'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
        'Pragma': 'no-cache',
        'Expires': '0',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  const response = await context.next();
  const contentType = String(response.headers.get('content-type') || '').toLowerCase();

  // Route-based early returns let a nested URL or refresh bypass the brand
  // fix. Rewrite every HTML response, and leave API/binary assets untouched.
  if (!contentType.includes('text/html')) return response;

  const rewritten = new HTMLRewriter()
    // Replace every pre-existing icon declaration so browsers cannot keep
    // choosing a stale project favicon or an implicit /favicon.ico fallback.
    .on('link[rel]', {
      element(element) {
        const rel = String(element.getAttribute('rel') || '').toLowerCase().split(/\s+/).filter(Boolean);
        if (rel.includes('icon')) element.remove();
      },
    })
    .on('head', {
      element(element) {
        // Put the real logo first and install the enforcement script before
        // application scripts can reintroduce an old favicon during boot.
        element.prepend('<link rel="icon" type="image/svg+xml" href="/ovyx-tab-v7.svg?v=20261022-7"><script defer src="/assets/ovyx-shell-favicon-lock.js?v=20261021-3"></script>', { html: true });
        element.append('<link rel="stylesheet" href="/assets/css/ovyx-platform-design-system.css?v=20261110-3">', { html: true });
        element.append('<link rel="stylesheet" href="/assets/css/ovyx-platform-motion.css?v=20261106-1"><link rel="stylesheet" href="/assets/css/ovyx-ai-assistant-page.css?v=20261126-2">', { html: true });
        element.append('<link rel="stylesheet" href="/assets/css/ovyx-command-centre.css?v=20261107-1">', { html: true });
        element.append('<link rel="manifest" href="/manifest.json"><meta name="theme-color" content="#111827"><link rel="apple-touch-icon" href="/assets/ovyx-brand-mark.png">', { html: true });
      },
    })
    .on('body', {
      element(element) {
        element.append(LAUNCH_SCRIPT + '<link rel="stylesheet" href="/assets/css/ovyx-mobile-shell-quality.css?v=20261112-20"><link rel="stylesheet" href="/assets/css/ovyx-home-recent-website-gallery.css?v=20261114-2"><link rel="stylesheet" href="/assets/css/ovyx-project-sharing.css?v=20261114-7">', { html: true });
      },
    })
    .transform(response);

  // Keep the HTMLRewriter response streaming. Buffering the full app shell here
  // delays document parsing until every inline script and asset reference has
  // been collected, which can stall Chromium's DOMContentLoaded and prevent
  // deferred shell startup scripts from running in local Pages browser tests.
  const headers = new Headers(rewritten.headers);
  headers.set('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
  headers.set('Pragma', 'no-cache');
  headers.set('Expires', '0');
  headers.delete('content-length');
  return new Response(rewritten.body, {
    status: rewritten.status,
    statusText: rewritten.statusText,
    headers,
  });
}
