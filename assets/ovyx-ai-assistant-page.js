(function () {
  'use strict';
  if (window.__OVYX_AI_ASSISTANT_PAGE_V1__) return;
  window.__OVYX_AI_ASSISTANT_PAGE_V1__ = true;

  const PAGE_ID = 'view-ai-assistant';
  const PANEL_ID = 'kernel-brain-bot-panel';
  const ROUTE = 'ai-assistant';
  let returnRoute = 'home';
  let openingFromBot = false;
  let originalOpen = null;
  let originalClose = null;

  const normalizeRoute = value => String(value || '').replace(/^view-/i, '').trim().toLowerCase();

  function viewport() { return document.getElementById('view-router-viewport'); }
  function panel() { return document.getElementById(PANEL_ID); }
  function page() { return document.getElementById(PAGE_ID); }

  function currentRoute() {
    const stateRoute = normalizeRoute(window.KernelState?.activeView);
    if (stateRoute) return stateRoute;
    const root = viewport();
    if (!root) return 'home';
    const visible = Array.from(root.children).filter(node =>
      node instanceof HTMLElement && node.tagName === 'SECTION' &&
      /^view-[a-z0-9-]+$/i.test(node.id || '') && !node.classList.contains('hidden')
    );
    return visible.length === 1 ? normalizeRoute(visible[0].id) : 'home';
  }

  function panelIsOpen() {
    const node = panel();
    // The routed section itself is hidden during navigation. Determine whether
    // the Assistant controller is open from its own state, not its ancestor's
    // layout box, so route-away cleanup still runs after the section is hidden.
    return !!node && !node.classList.contains('hidden') && !node.hidden;
  }

  function validReturnRoute(value) {
    const route = normalizeRoute(value);
    return route && route !== ROUTE && document.getElementById('view-' + route) ? route : 'home';
  }

  function mountPage() {
    const root = viewport();
    if (!root) return false;
    const assistant = panel();

    let surface = page();
    if (!surface) {
      surface = document.createElement('section');
      surface.id = PAGE_ID;
      surface.className = 'ovyx-ai-assistant-page hidden';
      surface.setAttribute('aria-label', 'OVYX AI Assistant');
      surface.setAttribute('aria-hidden', 'true');
      surface.setAttribute('tabindex', '-1');
      surface.dataset.ovyxAiAssistantPage = '1';
      root.appendChild(surface);
    } else if (surface.parentElement !== root) {
      root.appendChild(surface);
    }

    // The legacy shell creates the panel lazily from open(). The route
    // must be mountable before that happens so the public API can be wrapped.
    // Once the panel exists, move the one production instance into this page.
    if (!assistant) return true;
    if (assistant.parentElement !== surface) surface.appendChild(assistant);

    assistant.classList.remove(
      'fixed', 'top-14', 'right-0', 'bottom-0', 'w-80', 'z-40',
      'shadow-2xl', 'animate-fade-in', 'select-none'
    );
    assistant.setAttribute('role', 'region');
    assistant.setAttribute('aria-label', 'OVYX AI Assistant workspace');

    const close = assistant.querySelector('.ovyx-ai-assistant-close');
    if (close) {
      close.setAttribute('aria-label', 'Back to previous page');
      close.title = 'Back to previous page';
    }
    const input = assistant.querySelector('#bot-chat-input');
    if (input) input.placeholder = 'Message OVYX AI…';
    return true;
  }

  function setPageState(active) {
    document.body?.classList.toggle('ovyx-ai-assistant-page-active', active);

    // On narrow screens the legacy shell can shrink #app-container to the
    // height of its current route. CSS percentage heights then resolve against
    // that short box, leaving the lower phone viewport unused. Give the shell
    // the actual space below its own top edge while Assistant owns the route.
    if (window.matchMedia?.('(max-width: 767px)').matches) {
      const shell = document.getElementById('app-container');
      const main = shell?.querySelector(':scope > main');
      const root = viewport();
      if (active && shell && main && root) {
        const top = Math.max(0, Math.round(shell.getBoundingClientRect().top));
        shell.style.setProperty('flex', '1 1 0%', 'important');
        shell.style.setProperty('height', 'calc(100dvh - ' + top + 'px)', 'important');
        shell.style.setProperty('min-height', '0', 'important');
        shell.style.setProperty('max-height', 'none', 'important');
        shell.style.setProperty('overflow', 'hidden', 'important');
        main.style.setProperty('display', 'flex', 'important');
        main.style.setProperty('flex', '1 1 0%', 'important');
        main.style.setProperty('height', '100%', 'important');
        main.style.setProperty('min-height', '0', 'important');
        main.style.setProperty('max-height', 'none', 'important');
        // Ordinary mobile routes reserve 64px for the bottom navigation.
        // Assistant suppresses that navigation, so retaining its spacer leaves
        // the entire routed workspace and composer 64px above the phone bottom.
        main.style.setProperty('padding-bottom', '0', 'important');
        main.style.setProperty('flex-direction', 'column', 'important');
        root.style.setProperty('display', 'flex', 'important');
        root.style.setProperty('flex', '1 1 0%', 'important');
        root.style.setProperty('height', '100%', 'important');
        root.style.setProperty('min-height', '0', 'important');
        root.style.setProperty('max-height', 'none', 'important');
        root.style.setProperty('flex-direction', 'column', 'important');
        root.style.setProperty('overflow', 'hidden', 'important');
      } else if (!active) {
        [shell, main, root].filter(Boolean).forEach(node => {
          ['flex','height','min-height','max-height','overflow','display','flex-direction','padding-bottom']
            .forEach(property => node.style.removeProperty(property));
        });
      }
    }

    const currentPage = page();
    if (currentPage) {
      currentPage.dataset.active = active ? 'true' : 'false';
      if (active) {
        currentPage.setAttribute('aria-label', 'OVYX AI Assistant');
        document.getElementById('mobile-current-view')?.replaceChildren(
          document.createTextNode('AI Assistant')
        );
      }
    }
  }

  function installRoute() {
    const bot = window.WorkspaceBrainBot;
    const router = window.Router;
    if (!bot || !router || typeof router.go !== 'function' ||
        typeof bot.open !== 'function' || typeof bot.close !== 'function' ||
        bot.__OVYX_AI_ASSISTANT_PAGE_WRAPPED) return false;
    if (!mountPage()) return false;

    // Wait until the native runtime has installed its public open wrapper.
    if (bot.__ovyxNativeOpen !== true) return false;

    originalOpen = bot.open.bind(bot);
    originalClose = bot.close.bind(bot);
    const baseGo = router.go;

    bot.open = function (...args) {
      mountPage();
      const current = currentRoute();
      if (current !== ROUTE) {
        returnRoute = validReturnRoute(current);
        openingFromBot = true;
        try { router.go(ROUTE); }
        finally { openingFromBot = false; }
      }
      const result = originalOpen.apply(bot, args);
      // originalOpen may create the legacy panel on first use.
      mountPage();
      setPageState(true);
      return result;
    };

    bot.close = function (...args) {
      const wasOnAssistantPage = currentRoute() === ROUTE;
      const result = originalClose.apply(bot, args);
      if (wasOnAssistantPage) {
        const destination = validReturnRoute(returnRoute);
        returnRoute = 'home';
        router.go(destination);
      }
      setPageState(false);
      return result;
    };

    router.go = function (view, ...args) {
      mountPage();
      const requested = normalizeRoute(view);
      const before = currentRoute();
      if (requested === ROUTE && before !== ROUTE && !openingFromBot) {
        returnRoute = validReturnRoute(before);
      }

      const result = baseGo.call(router, view, ...args);
      const after = currentRoute();

      if (after === ROUTE) {
        setPageState(true);
        if (!openingFromBot && !panelIsOpen()) {
          originalOpen.apply(bot, []);
          mountPage();
        }
      } else {
        setPageState(false);
        if (before === ROUTE && panelIsOpen()) originalClose.apply(bot, []);
        if (before === ROUTE) returnRoute = 'home';
      }
      return result;
    };

    if (typeof window.switchView === 'function') {
      window.switchView = function (view, ...args) {
        return router.go(view, ...args);
      };
    }

    bot.__OVYX_AI_ASSISTANT_PAGE_WRAPPED = true;
    setPageState(currentRoute() === ROUTE);
    return true;
  }

  function syncRouteState() {
    const active = currentRoute() === ROUTE && !!page() && !page().classList.contains('hidden');
    setPageState(active);
    if (!active && panelIsOpen() && originalClose && currentRoute() !== ROUTE) {
      originalClose.apply(window.WorkspaceBrainBot, []);
      returnRoute = 'home';
    }
  }

  function boot() {
    mountPage();
    let attempts = 0;
    const timer = window.setInterval(() => {
      attempts += 1;
      mountPage();
      if (installRoute() || attempts >= 480) window.clearInterval(timer);
    }, 250);

    const root = viewport();
    if (root && !root.dataset.ovyxAiAssistantRouteObserved) {
      root.dataset.ovyxAiAssistantRouteObserved = '1';
      new MutationObserver(syncRouteState).observe(root, {
        childList: false, subtree: false, attributes: true,
        attributeFilter: ['class', 'aria-hidden'],
      });
    }
    window.addEventListener('pageshow', syncRouteState, { passive: true });
    window.addEventListener('popstate', syncRouteState, { passive: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
