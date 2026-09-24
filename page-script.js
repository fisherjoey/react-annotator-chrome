/**
 * React Annotator - Page Script
 *
 * Runs in the page's own JavaScript world so it can read React fiber data
 * (content scripts live in an isolated world and cannot see the expando
 * properties React adds to DOM nodes).
 *
 * Chrome (MV3) loads this file as a content script with "world": "MAIN".
 * Firefox (MV2) loads it through a <script src> pointing at the
 * web-accessible extension URL. Either way it never runs as inline script,
 * so page Content Security Policies do not block it.
 *
 * Talks to the isolated content script through a hidden #__ra_data__
 * element and two window events (__RA_GET_COMPONENT__ / __RA_COMPONENT_RESULT__).
 */
(function () {
  if (window.__RA_PAGE_SCRIPT_LOADED__) return;
  window.__RA_PAGE_SCRIPT_LOADED__ = true;

  function findFiberKey(el) {
    if (!el) return null;
    return Object.keys(el).find(function (k) {
      return k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$');
    }) || null;
  }

  var SKIP_NAMES = ['motion', 'Suspense', 'Fragment', 'Provider', 'Consumer', 'ForwardRef', 'Context', 'Portal'];

  function shouldSkipName(name) {
    if (!name || name.length < 2) return true;
    if (name === 'Anonymous') return true;
    if (name.startsWith('_')) return true;
    if (name.startsWith('motion.')) return true;
    for (var i = 0; i < SKIP_NAMES.length; i++) {
      if (name === SKIP_NAMES[i] || name.startsWith(SKIP_NAMES[i] + '.')) return true;
    }
    return false;
  }

  /** Component function / displayName for a fiber, or null for host nodes and wrappers. */
  function getTypeNameFromFiber(fiber) {
    if (!fiber || !fiber.type) return null;
    var type = fiber.type;
    var name = null;
    if (typeof type === 'function') {
      name = type.displayName || type.name;
    } else if (typeof type === 'object') {
      name = type.displayName;
      if (!name && type.render) {
        // forwardRef
        name = type.render.displayName || type.render.name;
      }
      if (!name && type.type && typeof type.type === 'function') {
        // memo
        name = type.type.displayName || type.type.name;
      }
    }
    if (shouldSkipName(name)) return null;
    return name;
  }

  /** A meaningful (non-index) React key, used only when no component name is found. */
  function getKeyFromFiber(fiber) {
    if (!fiber) return null;
    var key = fiber.key;
    if (key && typeof key === 'string' && key.length > 1 && !key.startsWith('.')) return key;
    return null;
  }

  function getSourceFromDevTools(fiber) {
    var hook = window.__REACT_DEVTOOLS_GLOBAL_HOOK__;
    if (!hook || !hook.renderers) return null;
    try {
      var renderers = Array.from(hook.renderers.values());
      for (var i = 0; i < renderers.length; i++) {
        var renderer = renderers[i];
        if (renderer.findFiberByHostInstance && renderer.getSourceForFiber) {
          var source = renderer.getSourceForFiber(fiber);
          if (source) return source;
        }
      }
    } catch (e) {
      console.log('[RA] DevTools error:', e);
    }
    return null;
  }

  /**
   * Real source file for a fiber, when React exposes one.
   * React <= 18 dev builds set fiber._debugSource. React 19 removed it
   * (only _debugStack remains, which points at the JSX call site, not the
   * component definition), so for React 19 this returns null and the caller
   * falls back to a guessed path marked for verification.
   */
  function getSourcePath(fiber) {
    if (!fiber) return null;
    var devToolsSource = getSourceFromDevTools(fiber);
    if (devToolsSource) return devToolsSource;
    if (fiber._debugSource && fiber._debugSource.fileName) return fiber._debugSource.fileName;
    if (fiber.type) {
      if (fiber.type._source && fiber.type._source.fileName) return fiber.type._source.fileName;
      if (fiber.type.__source && fiber.type.__source.fileName) return fiber.type.__source.fileName;
    }
    if (fiber.memoizedProps && fiber.memoizedProps.__source) return fiber.memoizedProps.__source.fileName;
    if (fiber.pendingProps && fiber.pendingProps.__source) return fiber.pendingProps.__source.fileName;
    return null;
  }

  function toKebabCase(str) {
    return str
      .replace(/([a-z])([A-Z])/g, '$1-$2')
      .replace(/[\s_]+/g, '-')
      .replace(/[^a-zA-Z0-9-]/g, '')
      .toLowerCase();
  }

  function guessPath(componentName) {
    if (!componentName) return null;
    var kebab = toKebabCase(componentName);
    if (!kebab || kebab.length < 2) return null;
    return 'components/' + kebab + '.tsx';
  }

  function getReactComponentAt(x, y) {
    var result = { name: null, path: null, pathGuessed: false };
    var el = document.elementFromPoint(x, y);
    if (!el) return result;

    var fallbackKey = null;
    var current = el;
    for (var i = 0; i < 15 && current; i++) {
      var fiberKey = findFiberKey(current);
      if (fiberKey) {
        var fiber = current[fiberKey];
        for (var j = 0; j < 30 && fiber; j++) {
          if (!result.path) {
            var path = getSourcePath(fiber);
            if (path) result.path = path;
          }
          if (!fallbackKey) fallbackKey = getKeyFromFiber(fiber);
          if (!result.name) {
            var name = getTypeNameFromFiber(fiber);
            if (name) result.name = name;
          }
          if (result.name && result.path) return result;
          fiber = fiber.return;
        }
      }
      current = current.parentElement;
    }

    if (!result.name && fallbackKey) result.name = fallbackKey;

    if (result.name && !result.path) {
      result.path = guessPath(result.name);
      result.pathGuessed = !!result.path;
    }
    return result;
  }

  window.addEventListener('__RA_GET_COMPONENT__', function () {
    var dataEl = document.getElementById('__ra_data__');
    if (!dataEl) return;
    var x = parseFloat(dataEl.getAttribute('data-x'));
    var y = parseFloat(dataEl.getAttribute('data-y'));
    var requestId = dataEl.getAttribute('data-request-id');
    var info = getReactComponentAt(x, y);
    dataEl.setAttribute('data-result', info.name || '');
    dataEl.setAttribute('data-result-path', info.path || '');
    dataEl.setAttribute('data-result-path-guessed', info.pathGuessed ? 'true' : '');
    dataEl.setAttribute('data-result-id', requestId);
    window.dispatchEvent(new Event('__RA_COMPONENT_RESULT__'));
  });

  console.log('[React Annotator] Page script loaded');
})();
