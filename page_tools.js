// Modular Chrome DevTools inspectedWindow helpers:
// 1. Console error capture hook
// 2. Action recorder (Playwright / Cypress / Selenium)
// 3. Page a11y / SEO / Performance audit + element highlighter
// 4. Network cURL / fetch builders & Replay runner

export function evalInInspectedWindow(expression) {
  return new Promise((resolve) => {
    if (typeof chrome === 'undefined' || !chrome.devtools?.inspectedWindow) {
      resolve({
        result: undefined,
        isException: {
          isError: true,
          description: 'chrome.devtools.inspectedWindow API is unavailable outside Chrome DevTools.'
        }
      });
      return;
    }
    chrome.devtools.inspectedWindow.eval(expression, (result, isException) => {
      resolve({ result, isException });
    });
  });
}

// ============================================================
// 1. Console Errors Capture Hook
// ============================================================

export async function installConsoleErrorHook() {
  const expr = `(() => {
    if (window.__aiQaConsoleHookInstalled) {
      return { installed: true, count: (window.__aiQaConsoleErrors || []).length };
    }
    window.__aiQaConsoleHookInstalled = true;
    window.__aiQaConsoleErrors = window.__aiQaConsoleErrors || [];
    const MAX = 60;

    function safeStr(val) {
      if (val instanceof Error) {
        return val.stack || (val.name + ': ' + val.message);
      }
      if (typeof val === 'string') return val;
      try {
        return JSON.stringify(val);
      } catch {
        return String(val);
      }
    }

    function pushError(type, message, stack, source) {
      const list = window.__aiQaConsoleErrors;
      list.push({
        id: Date.now() + '-' + Math.random().toString(36).slice(2, 6),
        type,
        message: String(message || '').slice(0, 1200),
        stack: String(stack || '').slice(0, 1800),
        source: String(source || '').slice(0, 300),
        time: new Date().toISOString()
      });
      if (list.length > MAX) {
        list.splice(0, list.length - MAX);
      }
    }

    const origError = console.error;
    console.error = function(...args) {
      try {
        const msg = args.map(safeStr).join(' ');
        const errArg = args.find((a) => a instanceof Error);
        pushError('console.error', msg, errArg ? (errArg.stack || '') : '', location.href);
      } catch {}
      return origError.apply(this, args);
    };

    window.addEventListener('error', (event) => {
      try {
        if (event.error) {
          pushError(
            'window.onerror',
            event.message || event.error.message || 'Uncaught Error',
            event.error.stack || '',
            (event.filename || '') + (event.lineno ? ':' + event.lineno : '')
          );
        } else if (event.target && event.target !== window) {
          const t = event.target;
          const src = t.src || t.href || '';
          pushError(
            'resource.error',
            'Failed to load <' + (t.tagName || 'resource').toLowerCase() + '>: ' + src,
            '',
            location.href
          );
        } else {
          pushError(
            'window.onerror',
            event.message || 'Uncaught Error',
            '',
            (event.filename || '') + (event.lineno ? ':' + event.lineno : '')
          );
        }
      } catch {}
    }, true);

    window.addEventListener('unhandledrejection', (event) => {
      try {
        const reason = event.reason;
        const msg = reason instanceof Error
          ? (reason.name + ': ' + reason.message)
          : safeStr(reason);
        const stack = reason instanceof Error ? (reason.stack || '') : '';
        pushError('unhandledrejection', msg || 'Unhandled Promise rejection', stack, location.href);
      } catch {}
    });

    return { installed: true, count: window.__aiQaConsoleErrors.length };
  })()`;

  const { result } = await evalInInspectedWindow(expr);
  return result || { installed: false, count: 0 };
}

export async function readConsoleErrors() {
  const { result, isException } = await evalInInspectedWindow(
    `Array.isArray(window.__aiQaConsoleErrors) ? window.__aiQaConsoleErrors.slice(-60) : []`
  );
  if (isException || !Array.isArray(result)) return [];
  return result;
}

export async function clearConsoleErrorsOnPage() {
  await evalInInspectedWindow(`(() => { window.__aiQaConsoleErrors = []; return true; })()`);
}

// ============================================================
// 2. Action Recorder for Playwright / Cypress / Selenium
// ============================================================

export async function startPageRecorder() {
  const expr = `(() => {
    window.__aiQaRecordedSteps = window.__aiQaRecordedSteps || [];

    function escapeCss(str) {
      if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
        return CSS.escape(str);
      }
      return String(str).replace(/[^a-zA-Z0-9_-]/g, '\\\\$&');
    }

    function computeSelector(el) {
      if (!el || el.nodeType !== 1) return '';
      const testIdAttrs = ['data-testid', 'data-test', 'data-cy', 'data-qa'];
      for (const attr of testIdAttrs) {
        const val = el.getAttribute(attr);
        if (val) return '[' + attr + '="' + val.replace(/"/g, '\\\\"') + '"]';
      }
      if (el.id && document.querySelectorAll('#' + escapeCss(el.id)).length === 1) {
        return '#' + escapeCss(el.id);
      }
      const name = el.getAttribute('name');
      if (name) {
        const sel = el.tagName.toLowerCase() + '[name="' + name.replace(/"/g, '\\\\"') + '"]';
        if (document.querySelectorAll(sel).length === 1) return sel;
      }
      const aria = el.getAttribute('aria-label');
      if (aria) {
        const sel = el.tagName.toLowerCase() + '[aria-label="' + aria.replace(/"/g, '\\\\"') + '"]';
        if (document.querySelectorAll(sel).length === 1) return sel;
      }
      const placeholder = el.getAttribute('placeholder');
      if (placeholder) {
        const sel = el.tagName.toLowerCase() + '[placeholder="' + placeholder.replace(/"/g, '\\\\"') + '"]';
        if (document.querySelectorAll(sel).length === 1) return sel;
      }
      // Build concise unique CSS path
      const parts = [];
      let curr = el;
      let depth = 0;
      while (curr && curr.nodeType === 1 && depth < 5) {
        let part = curr.tagName.toLowerCase();
        if (curr.id) {
          part = '#' + escapeCss(curr.id);
          parts.unshift(part);
          break;
        }
        const parent = curr.parentElement;
        if (parent) {
          const siblings = Array.from(parent.children).filter((c) => c.tagName === curr.tagName);
          if (siblings.length > 1) {
            const idx = siblings.indexOf(curr) + 1;
            part += ':nth-of-type(' + idx + ')';
          }
        }
        parts.unshift(part);
        const candidate = parts.join(' > ');
        if (document.querySelectorAll(candidate).length === 1) return candidate;
        curr = parent;
        depth++;
      }
      return parts.join(' > ');
    }

    function pushStep(step) {
      if (!window.__aiQaRecorderActive) return;
      const list = window.__aiQaRecordedSteps;
      const last = list[list.length - 1];
      // Merge consecutive fill steps on the exact same selector
      if (step.action === 'fill' && last && last.action === 'fill' && last.selector === step.selector) {
        last.value = step.value;
        last.time = step.time;
        return;
      }
      list.push(step);
      if (list.length > 120) list.shift();
    }

    if (!window.__aiQaRecorderListenersBound) {
      window.__aiQaRecorderListenersBound = true;

      document.addEventListener('click', (e) => {
        if (!window.__aiQaRecorderActive) return;
        const raw = e.target;
        const target = raw && raw.closest ? (raw.closest('a,button,input,select,textarea,[role="button"],[data-testid]') || raw) : raw;
        if (!target || target.nodeType !== 1) return;
        const tag = target.tagName.toLowerCase();
        const text = (target.innerText || target.getAttribute('aria-label') || target.getAttribute('value') || '').trim().replace(/\\s+/g, ' ').slice(0, 60);
        pushStep({
          id: Date.now() + '-' + Math.random().toString(36).slice(2, 6),
          action: 'click',
          tag,
          selector: computeSelector(target),
          text,
          url: location.href,
          time: new Date().toISOString()
        });
      }, true);

      document.addEventListener('input', (e) => {
        if (!window.__aiQaRecorderActive) return;
        const target = e.target;
        if (!target || target.nodeType !== 1) return;
        const tag = target.tagName.toLowerCase();
        if (tag !== 'input' && tag !== 'textarea') return;
        const type = (target.getAttribute('type') || 'text').toLowerCase();
        if (type === 'checkbox' || type === 'radio') return;
        const val = type === 'password' ? '***' : String(target.value || '').slice(0, 120);
        pushStep({
          id: Date.now() + '-' + Math.random().toString(36).slice(2, 6),
          action: 'fill',
          tag,
          inputType: type,
          selector: computeSelector(target),
          value: val,
          url: location.href,
          time: new Date().toISOString()
        });
      }, true);

      document.addEventListener('change', (e) => {
        if (!window.__aiQaRecorderActive) return;
        const target = e.target;
        if (!target || target.nodeType !== 1) return;
        const tag = target.tagName.toLowerCase();
        const type = (target.getAttribute('type') || '').toLowerCase();
        if (tag === 'select') {
          pushStep({
            id: Date.now() + '-' + Math.random().toString(36).slice(2, 6),
            action: 'select',
            tag,
            selector: computeSelector(target),
            value: String(target.value || '').slice(0, 120),
            url: location.href,
            time: new Date().toISOString()
          });
        } else if (tag === 'input' && (type === 'checkbox' || type === 'radio')) {
          pushStep({
            id: Date.now() + '-' + Math.random().toString(36).slice(2, 6),
            action: target.checked ? 'check' : 'uncheck',
            tag,
            selector: computeSelector(target),
            value: String(Boolean(target.checked)),
            url: location.href,
            time: new Date().toISOString()
          });
        }
      }, true);

      document.addEventListener('submit', (e) => {
        if (!window.__aiQaRecorderActive) return;
        const target = e.target;
        if (!target || target.nodeType !== 1) return;
        pushStep({
          id: Date.now() + '-' + Math.random().toString(36).slice(2, 6),
          action: 'submit',
          tag: 'form',
          selector: computeSelector(target),
          url: location.href,
          time: new Date().toISOString()
        });
      }, true);
    }

    window.__aiQaRecorderActive = true;
    return { active: true, url: location.href, count: window.__aiQaRecordedSteps.length };
  })()`;

  const { result } = await evalInInspectedWindow(expr);
  return result || { active: false, url: '', count: 0 };
}

export async function stopPageRecorder() {
  await evalInInspectedWindow(`(() => { window.__aiQaRecorderActive = false; return true; })()`);
}

export async function drainRecordedStepsFromPage() {
  const { result, isException } = await evalInInspectedWindow(`(() => {
    const steps = Array.isArray(window.__aiQaRecordedSteps) ? window.__aiQaRecordedSteps.slice() : [];
    window.__aiQaRecordedSteps = [];
    return steps;
  })()`);
  if (isException || !Array.isArray(result)) return [];
  return result;
}

// ============================================================
// 3. Page Audit (Accessibility, SEO, Performance) + Highlighter
// ============================================================

export async function runPageAudit() {
  const expr = `(() => {
    window.__aiQaAuditNodes = [];

    function escapeCss(str) {
      if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
        return CSS.escape(str);
      }
      return String(str).replace(/[^a-zA-Z0-9_-]/g, '\\\\$&');
    }

    function uniqueSelector(el) {
      if (!el || el.nodeType !== 1) return '';
      if (el.id) {
        const byId = '#' + escapeCss(el.id);
        if (document.querySelectorAll(byId).length === 1) return byId;
      }
      const testId = el.getAttribute('data-testid');
      if (testId) {
        const byTest = '[data-testid="' + testId.replace(/"/g, '\\\\"') + '"]';
        if (document.querySelectorAll(byTest).length === 1) return byTest;
      }

      const parts = [];
      let curr = el;
      let depth = 0;
      while (curr && curr.nodeType === 1 && depth < 6) {
        let part = curr.tagName.toLowerCase();
        if (curr.id) {
          part = '#' + escapeCss(curr.id);
          parts.unshift(part);
          if (document.querySelectorAll(parts.join(' > ')).length === 1) {
            return parts.join(' > ');
          }
        } else {
          const cls = typeof curr.className === 'string'
            ? curr.className.trim().split(/\\s+/).filter(Boolean).slice(0, 2).map((c) => '.' + escapeCss(c)).join('')
            : '';
          const parent = curr.parentElement;
          let nth = '';
          if (parent) {
            const siblings = Array.from(parent.children).filter((c) => c.tagName === curr.tagName);
            if (siblings.length > 1) {
              nth = ':nth-of-type(' + (siblings.indexOf(curr) + 1) + ')';
            }
          }
          part = part + cls + nth;
          parts.unshift(part);
          if (document.querySelectorAll(parts.join(' > ')).length === 1) {
            return parts.join(' > ');
          }
        }
        curr = curr.parentElement;
        depth++;
      }
      return parts.join(' > ');
    }

    const issues = [];
    const addIssue = (category, severity, code, detail, el = null, params = null) => {
      let selector = '';
      let elementIndex = -1;
      if (el && el.nodeType === 1) {
        selector = uniqueSelector(el);
        elementIndex = window.__aiQaAuditNodes.push(el) - 1;
      } else if (typeof el === 'string') {
        selector = el;
      }
      issues.push({ category, severity, code, detail, selector, elementIndex, params });
    };

    // --- A11Y ---
    const htmlLang = (document.documentElement.getAttribute('lang') || '').trim();
    if (!htmlLang) {
      addIssue('a11y', 'warning', 'missing_html_lang', '<html> is missing a lang attribute', document.documentElement);
    }

    const imgs = Array.from(document.querySelectorAll('img'));
    const imgsNoAlt = imgs.filter((img) => !img.hasAttribute('alt'));
    for (const img of imgsNoAlt.slice(0, 15)) {
      const src = (img.getAttribute('src') || '').slice(0, 90);
      addIssue('a11y', 'error', 'img_missing_alt', '<img> missing alt: ' + (src || '(no src)'), img, { src: src || '(no src)' });
    }
    const brokenImgs = imgs.filter((img) => img.complete && img.naturalWidth === 0 && img.getAttribute('src'));
    for (const img of brokenImgs.slice(0, 15)) {
      const src = (img.getAttribute('src') || '').slice(0, 90);
      addIssue('a11y', 'error', 'img_broken', 'Broken image (naturalWidth=0): ' + src, img, { src });
    }

    const buttons = Array.from(document.querySelectorAll('button, [role="button"]'));
    const unnamedButtons = buttons.filter((b) => {
      const txt = (b.innerText || b.textContent || '').trim();
      const aria = (b.getAttribute('aria-label') || b.getAttribute('aria-labelledby') || b.getAttribute('title') || '').trim();
      return !txt && !aria;
    });
    for (const b of unnamedButtons.slice(0, 15)) {
      addIssue('a11y', 'error', 'button_no_name', 'Button without text or aria-label', b);
    }

    const formControls = Array.from(document.querySelectorAll('input:not([type="hidden"]):not([type="submit"]):not([type="button"]), textarea, select'));
    const unlabeledInputs = formControls.filter((el) => {
      const id = el.id;
      const hasForLabel = id && document.querySelector('label[for="' + id.replace(/"/g, '\\\\"') + '"]');
      const wrappedLabel = el.closest('label');
      const aria = (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || '').trim();
      return !hasForLabel && !wrappedLabel && !aria;
    });
    for (const el of unlabeledInputs.slice(0, 15)) {
      const field = el.getAttribute('name') || el.getAttribute('placeholder') || el.tagName.toLowerCase();
      addIssue('a11y', 'warning', 'input_no_label', 'Form control without <label> or aria-label (' + field + ')', el, { field });
    }

    // Duplicate IDs
    const idElements = new Map();
    for (const el of document.querySelectorAll('[id]')) {
      const id = el.id;
      if (!id) continue;
      if (!idElements.has(id)) idElements.set(id, []);
      idElements.get(id).push(el);
    }
    const dupIds = Array.from(idElements.entries()).filter(([, els]) => els.length > 1);
    for (const [id, els] of dupIds.slice(0, 15)) {
      addIssue('a11y', 'error', 'duplicate_id', 'Duplicate id="' + id + '" (' + els.length + ' elements)', els[0], { id, count: els.length });
    }

    // --- SEO ---
    const title = (document.title || '').trim();
    if (!title) {
      addIssue('seo', 'error', 'missing_title', 'Missing <title> tag');
    } else if (title.length < 10 || title.length > 70) {
      addIssue('seo', 'warning', 'title_length', '<title> length is ' + title.length + ' chars (recommended 10-70)', null, { length: title.length });
    }

    const metaDesc = (document.querySelector('meta[name="description"]')?.getAttribute('content') || '').trim();
    if (!metaDesc) {
      addIssue('seo', 'warning', 'missing_meta_desc', 'Missing <meta name="description">');
    }

    const viewport = document.querySelector('meta[name="viewport"]');
    if (!viewport) {
      addIssue('seo', 'warning', 'missing_viewport', 'Missing <meta name="viewport">');
    }

    const h1s = document.querySelectorAll('h1');
    if (h1s.length === 0) {
      addIssue('seo', 'warning', 'missing_h1', 'No <h1> heading found on page');
    } else if (h1s.length > 1) {
      addIssue('seo', 'warning', 'multiple_h1', 'Multiple <h1> headings found (' + h1s.length + ')', h1s[0], { count: h1s.length });
    }

    const links = Array.from(document.querySelectorAll('a'));
    const badLinks = links.filter((a) => {
      const href = (a.getAttribute('href') || '').trim();
      return !href || href === '#' || href.toLowerCase().startsWith('javascript:');
    });
    if (badLinks.length > 0) {
      addIssue('seo', 'warning', 'invalid_links', badLinks.length + ' link(s) have empty, "#", or javascript: href', badLinks[0], { count: badLinks.length });
    }

    // --- PERFORMANCE ---
    const nav = performance.getEntriesByType('navigation')[0];
    const domNodes = document.querySelectorAll('*').length;
    const ttfbMs = nav ? Math.round(nav.responseStart - nav.requestStart) : null;
    const dclMs = nav ? Math.round(nav.domContentLoadedEventEnd) : null;
    const loadMs = nav ? Math.round(nav.loadEventEnd) : null;

    if (domNodes > 1500) {
      addIssue('perf', 'warning', 'large_dom', 'Large DOM tree: ' + domNodes + ' nodes (recommended < 1500)', null, { nodes: domNodes });
    }
    if (ttfbMs !== null && ttfbMs > 800) {
      addIssue('perf', 'warning', 'slow_ttfb', 'Slow TTFB: ' + ttfbMs + ' ms (recommended < 800 ms)', null, { ms: ttfbMs });
    }
    if (loadMs !== null && loadMs > 3000) {
      addIssue('perf', 'warning', 'slow_load', 'Slow page load: ' + loadMs + ' ms (recommended < 3000 ms)', null, { ms: loadMs });
    }

    return {
      url: location.href,
      timestamp: new Date().toISOString(),
      metrics: {
        domNodes,
        imagesTotal: imgs.length,
        brokenImages: brokenImgs.length,
        missingAlt: imgsNoAlt.length,
        linksTotal: links.length,
        invalidLinks: badLinks.length,
        duplicateIds: dupIds.length,
        ttfbMs,
        dclMs,
        loadMs
      },
      issues
    };
  })()`;

  const { result, isException } = await evalInInspectedWindow(expr);
  if (isException || !result) {
    throw new Error(isException?.description || 'Failed to run page audit.');
  }
  return result;
}

export async function highlightElementOnPage(selector, elementIndex = -1) {
  if (!selector && elementIndex < 0) return { ok: false, hidden: false };
  const payload = JSON.stringify({ selector: selector || '', elementIndex });
  const expr = `(() => {
    try {
      const cfg = ${payload};
      let el = null;
      if (
        typeof cfg.elementIndex === 'number' &&
        cfg.elementIndex >= 0 &&
        Array.isArray(window.__aiQaAuditNodes) &&
        window.__aiQaAuditNodes[cfg.elementIndex] &&
        window.__aiQaAuditNodes[cfg.elementIndex].isConnected
      ) {
        el = window.__aiQaAuditNodes[cfg.elementIndex];
      }
      if (!el && cfg.selector) {
        el = document.querySelector(cfg.selector);
      }
      if (!el) return { ok: false, hidden: false };

      // Clean up any previous overlay
      if (window.__aiQaHighlightCleanup) {
        try { window.__aiQaHighlightCleanup(); } catch {}
      }

      function isVisible(node) {
        if (!node || node.nodeType !== 1) return false;
        const style = window.getComputedStyle(node);
        if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
          return false;
        }
        const rect = node.getBoundingClientRect();
        return rect.width > 0 || rect.height > 0;
      }

      const targetVisible = isVisible(el);
      let visualEl = el;
      let isHidden = !targetVisible;

      if (isHidden) {
        // Log exact hidden node to DevTools Console for quick inspection
        console.log('[AI QA Copilot] Highlighted hidden DOM element:', el);
        let parent = el.parentElement;
        while (parent && parent !== document.body && parent !== document.documentElement) {
          if (isVisible(parent)) {
            visualEl = parent;
            break;
          }
          parent = parent.parentElement;
        }
      }

      if (!isVisible(visualEl)) {
        return { ok: true, hidden: true };
      }

      // Scroll smoothly to element (both scrollIntoView and window scroll fallback)
      visualEl.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
      const initialRect = visualEl.getBoundingClientRect();
      if (initialRect.top < 0 || initialRect.bottom > window.innerHeight) {
        const targetY = Math.max(0, window.scrollY + initialRect.top - Math.round(window.innerHeight / 2) + Math.round(initialRect.height / 2));
        window.scrollTo({ top: targetY, behavior: 'smooth' });
      }

      // Floating high-z-index highlight overlay that tracks element during smooth scroll
      const overlay = document.createElement('div');
      overlay.setAttribute('data-ai-qa-highlight', '1');
      Object.assign(overlay.style, {
        position: 'fixed',
        zIndex: '2147483647',
        pointerEvents: 'none',
        border: '3px solid ' + (isHidden ? '#fdd663' : '#ff4d4f'),
        background: isHidden ? 'rgba(253, 214, 99, 0.18)' : 'rgba(255, 77, 79, 0.18)',
        borderRadius: '3px',
        boxShadow: '0 0 0 2px rgba(0, 0, 0, 0.45)',
        boxSizing: 'border-box',
        transition: 'opacity 0.25s ease'
      });

      const badge = document.createElement('div');
      Object.assign(badge.style, {
        position: 'absolute',
        top: '-22px',
        left: '0',
        background: isHidden ? '#fdd663' : '#ff4d4f',
        color: isHidden ? '#1a1b1e' : '#ffffff',
        fontFamily: 'monospace',
        fontSize: '11px',
        fontWeight: '600',
        padding: '1px 6px',
        borderRadius: '3px',
        whiteSpace: 'nowrap',
        maxWidth: '320px',
        overflow: 'hidden',
        textOverflow: 'ellipsis'
      });
      badge.textContent = (isHidden ? '(hidden child) ' : '') + (cfg.selector || el.tagName.toLowerCase());
      overlay.appendChild(badge);
      document.documentElement.appendChild(overlay);

      let rafId = 0;
      const updatePosition = () => {
        if (!visualEl.isConnected || !overlay.isConnected) return;
        const r = visualEl.getBoundingClientRect();
        const pad = 2;
        overlay.style.left = Math.max(0, r.left - pad) + 'px';
        overlay.style.top = Math.max(0, r.top - pad) + 'px';
        overlay.style.width = Math.max(12, r.width + pad * 2) + 'px';
        overlay.style.height = Math.max(12, r.height + pad * 2) + 'px';
        badge.style.top = r.top < 26 ? (Math.max(12, r.height + pad * 2) + 2) + 'px' : '-22px';
        rafId = requestAnimationFrame(updatePosition);
      };
      updatePosition();

      const timer = setTimeout(() => {
        if (window.__aiQaHighlightCleanup) window.__aiQaHighlightCleanup();
      }, 3200);

      window.__aiQaHighlightCleanup = () => {
        clearTimeout(timer);
        if (rafId) cancelAnimationFrame(rafId);
        if (overlay.isConnected) overlay.remove();
        window.__aiQaHighlightCleanup = null;
      };

      return { ok: true, hidden: isHidden };
    } catch {
      return { ok: false, hidden: false };
    }
  })()`;
  const { result } = await evalInInspectedWindow(expr);
  return result || { ok: false, hidden: false };
}

// ============================================================
// 4. Network cURL / fetch Generators & Request Replay
// ============================================================

const SKIP_COPY_HEADERS = new Set([
  'host',
  'content-length',
  'connection',
  'accept-encoding',
  ':authority',
  ':method',
  ':path',
  ':scheme'
]);

function shellQuote(str) {
  return `'${String(str).replace(/'/g, `'\\''`)}'`;
}

export function extractReplayHeaders(harHeaders = []) {
  const obj = {};
  for (const h of harHeaders) {
    const name = (h.name || '').trim();
    if (!name || name.startsWith(':')) continue;
    const lower = name.toLowerCase();
    if (SKIP_COPY_HEADERS.has(lower)) continue;
    if (lower === 'cookie' || lower === 'sec-fetch-site' || lower === 'sec-fetch-mode' || lower === 'sec-fetch-dest' || lower.startsWith('sec-ch-')) {
      continue;
    }
    obj[name] = h.value || '';
  }
  return obj;
}

export function buildCurlCommand(harEntry) {
  const req = harEntry?.request || {};
  const method = (req.method || 'GET').toUpperCase();
  const url = req.url || '';
  const parts = [`curl -X ${method} ${shellQuote(url)}`];

  for (const h of req.headers || []) {
    const name = (h.name || '').trim();
    if (!name || name.startsWith(':')) continue;
    if (SKIP_COPY_HEADERS.has(name.toLowerCase())) continue;
    parts.push(`  -H ${shellQuote(`${name}: ${h.value || ''}`)}`);
  }

  if (req.postData?.text) {
    parts.push(`  --data-raw ${shellQuote(req.postData.text)}`);
  }

  return parts.join(' \\\n');
}

export function buildFetchSnippet(harEntry) {
  const req = harEntry?.request || {};
  const method = (req.method || 'GET').toUpperCase();
  const url = req.url || '';
  const headers = extractReplayHeaders(req.headers);

  const opts = {
    method,
    headers,
    credentials: 'include'
  };
  if (req.postData?.text && method !== 'GET' && method !== 'HEAD') {
    opts.body = req.postData.text;
  }

  return `fetch(${JSON.stringify(url)}, ${JSON.stringify(opts, null, 2)})\n  .then(async (r) => ({ status: r.status, body: await r.text() }))\n  .then(console.log);`;
}

export async function replayRequestDirect({ method, url, headers, body }) {
  const start = performance.now();
  const init = {
    method: (method || 'GET').toUpperCase(),
    headers: headers || {}
  };
  if (body && init.method !== 'GET' && init.method !== 'HEAD') {
    init.body = body;
  }

  const res = await fetch(url, init);
  const text = await res.text();
  const timeMs = Math.round(performance.now() - start);
  const resHeaders = {};
  res.headers.forEach((v, k) => {
    resHeaders[k] = v;
  });

  return {
    status: res.status,
    statusText: res.statusText,
    timeMs,
    headers: resHeaders,
    body: text.slice(0, 12000),
    truncated: text.length > 12000
  };
}

export async function replayRequestInPage({ method, url, headers, body }) {
  const reqId = `rep_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const payload = JSON.stringify({
    reqId,
    method: (method || 'GET').toUpperCase(),
    url,
    headers: headers || {},
    body: body || ''
  });

  const startExpr = `(() => {
    const cfg = ${payload};
    window.__aiQaReplayMap = window.__aiQaReplayMap || {};
    window.__aiQaReplayMap[cfg.reqId] = { done: false };
    const start = performance.now();
    const init = {
      method: cfg.method,
      headers: cfg.headers,
      credentials: 'include'
    };
    if (cfg.body && cfg.method !== 'GET' && cfg.method !== 'HEAD') {
      init.body = cfg.body;
    }
    fetch(cfg.url, init)
      .then(async (res) => {
        const text = await res.text();
        const hdrs = {};
        res.headers.forEach((v, k) => { hdrs[k] = v; });
        window.__aiQaReplayMap[cfg.reqId] = {
          done: true,
          ok: true,
          status: res.status,
          statusText: res.statusText,
          timeMs: Math.round(performance.now() - start),
          headers: hdrs,
          body: text.slice(0, 12000),
          truncated: text.length > 12000
        };
      })
      .catch((err) => {
        window.__aiQaReplayMap[cfg.reqId] = {
          done: true,
          ok: false,
          error: err && err.message ? err.message : String(err),
          timeMs: Math.round(performance.now() - start)
        };
      });
    return true;
  })()`;

  const { isException } = await evalInInspectedWindow(startExpr);
  if (isException) {
    throw new Error(isException.description || isException.value || 'Failed to initiate in-page replay.');
  }

  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 150));
    const { result } = await evalInInspectedWindow(`(() => {
      const m = window.__aiQaReplayMap;
      if (!m || !m[${JSON.stringify(reqId)}]) return null;
      const entry = m[${JSON.stringify(reqId)}];
      if (entry.done) {
        delete m[${JSON.stringify(reqId)}];
      }
      return entry;
    })()`);

    if (result && result.done) {
      if (!result.ok) {
        throw new Error(result.error || 'In-page fetch failed.');
      }
      return result;
    }
  }

  throw new Error('In-page replay timed out after 20s.');
}

// ============================================================
// 5. Storage Inspector (localStorage / sessionStorage / cookies)
// ============================================================

export async function readPageStorage(storageType = 'localStorage') {
  const safeType = ['localStorage', 'sessionStorage', 'cookies'].includes(storageType)
    ? storageType
    : 'localStorage';

  const expr = `(() => {
    const kind = ${JSON.stringify(safeType)};
    const entries = [];
    try {
      if (kind === 'localStorage' || kind === 'sessionStorage') {
        const store = kind === 'localStorage' ? window.localStorage : window.sessionStorage;
        for (let i = 0; i < store.length; i++) {
          const key = store.key(i);
          if (key === null) continue;
          const value = store.getItem(key) ?? '';
          entries.push({ key, value: String(value), length: String(value).length });
        }
      } else {
        const raw = document.cookie || '';
        if (raw.trim()) {
          for (const part of raw.split(';')) {
            const idx = part.indexOf('=');
            const rawKey = idx >= 0 ? part.slice(0, idx).trim() : part.trim();
            const rawVal = idx >= 0 ? part.slice(idx + 1).trim() : '';
            if (!rawKey) continue;
            let decodedVal = rawVal;
            try { decodedVal = decodeURIComponent(rawVal); } catch {}
            entries.push({ key: rawKey, value: decodedVal, length: decodedVal.length });
          }
        }
      }
      entries.sort((a, b) => a.key.localeCompare(b.key));
      return { ok: true, origin: location.origin, kind, entries };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err), entries: [] };
    }
  })()`;

  const { result, isException } = await evalInInspectedWindow(expr);
  if (isException || !result) {
    return { ok: false, error: isException?.description || 'Failed to read storage.', entries: [] };
  }
  return result;
}

export async function setPageStorageItem(storageType, key, value) {
  const payload = JSON.stringify({ kind: storageType, key, value });
  const expr = `(() => {
    const cfg = ${payload};
    try {
      if (cfg.kind === 'localStorage') {
        window.localStorage.setItem(cfg.key, cfg.value);
      } else if (cfg.kind === 'sessionStorage') {
        window.sessionStorage.setItem(cfg.key, cfg.value);
      } else {
        document.cookie = cfg.key + '=' + encodeURIComponent(cfg.value) + '; path=/';
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }
  })()`;
  const { result } = await evalInInspectedWindow(expr);
  return result || { ok: false, error: 'Failed to save item.' };
}

export async function removePageStorageItem(storageType, key) {
  const payload = JSON.stringify({ kind: storageType, key });
  const expr = `(() => {
    const cfg = ${payload};
    try {
      if (cfg.kind === 'localStorage') {
        window.localStorage.removeItem(cfg.key);
      } else if (cfg.kind === 'sessionStorage') {
        window.sessionStorage.removeItem(cfg.key);
      } else {
        const expire = 'Thu, 01 Jan 1970 00:00:00 GMT';
        document.cookie = cfg.key + '=; expires=' + expire + '; path=/';
        const parts = location.hostname.split('.');
        if (parts.length >= 2) {
          const rootDomain = '.' + parts.slice(-2).join('.');
          document.cookie = cfg.key + '=; expires=' + expire + '; path=/; domain=' + rootDomain;
        }
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }
  })()`;
  const { result } = await evalInInspectedWindow(expr);
  return result || { ok: false, error: 'Failed to delete item.' };
}

export async function clearPageStorage(storageType) {
  const expr = `(() => {
    const kind = ${JSON.stringify(storageType)};
    try {
      if (kind === 'localStorage') {
        window.localStorage.clear();
      } else if (kind === 'sessionStorage') {
        window.sessionStorage.clear();
      } else {
        const expire = 'Thu, 01 Jan 1970 00:00:00 GMT';
        for (const part of (document.cookie || '').split(';')) {
          const idx = part.indexOf('=');
          const k = (idx >= 0 ? part.slice(0, idx) : part).trim();
          if (k) {
            document.cookie = k + '=; expires=' + expire + '; path=/';
          }
        }
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }
  })()`;
  const { result } = await evalInInspectedWindow(expr);
  return result || { ok: false, error: 'Failed to clear storage.' };
}

export async function fillTargetInputOnPage(value) {
  const serializedVal = JSON.stringify(String(value));
  const expr = `(() => {
    const val = ${serializedVal};
    const isEditable = (el) => {
      if (!el || el.nodeType !== 1) return false;
      const tag = el.tagName.toLowerCase();
      if (tag === 'textarea') return true;
      if (tag === 'input') {
        const t = (el.getAttribute('type') || 'text').toLowerCase();
        return !['hidden', 'submit', 'button', 'reset', 'file', 'image'].includes(t);
      }
      return Boolean(el.isContentEditable);
    };

    let target = (window.__aiQaPickedElement && window.__aiQaPickedElement.isConnected && isEditable(window.__aiQaPickedElement))
      ? window.__aiQaPickedElement
      : (typeof $0 !== 'undefined' && isEditable($0))
        ? $0
        : null;
    if (!target && isEditable(document.activeElement)) {
      target = document.activeElement;
    }
    if (!target) {
      return { ok: false, reason: 'no_target' };
    }

    target.focus();
    const tag = target.tagName.toLowerCase();
    if (tag === 'input' || tag === 'textarea') {
      const proto = tag === 'textarea' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) {
        setter.call(target, val);
      } else {
        target.value = val;
      }
      target.dispatchEvent(new Event('input', { bubbles: true }));
      target.dispatchEvent(new Event('change', { bubbles: true }));
    } else if (target.isContentEditable) {
      target.textContent = val;
      target.dispatchEvent(new Event('input', { bubbles: true }));
    }

    const label = target.tagName.toLowerCase() + (target.id ? '#' + target.id : target.name ? '[name=' + target.name + ']' : '');
    return { ok: true, target: label };
  })()`;

  const { result, isException } = await evalInInspectedWindow(expr);
  if (isException || !result) {
    return { ok: false, reason: 'eval_error' };
  }
  return result;
}

// ============================================================
// 6. Page Structure Collector for Test Case & Checklist Generation
// ============================================================

export async function collectPageStructureForTestCases() {
  const expr = `(() => {
    const cleanText = (s, max = 80) => String(s || '').replace(/\\s+/g, ' ').trim().slice(0, max);

    const headings = Array.from(document.querySelectorAll('h1, h2, h3'))
      .map((h) => ({ level: h.tagName.toLowerCase(), text: cleanText(h.innerText || h.textContent, 90) }))
      .filter((h) => h.text)
      .slice(0, 20);

    const getFieldLabel = (el) => {
      if (el.id) {
        const lbl = document.querySelector('label[for="' + el.id.replace(/"/g, '\\\\"') + '"]');
        if (lbl) return cleanText(lbl.innerText || lbl.textContent, 60);
      }
      const wrapped = el.closest('label');
      if (wrapped) return cleanText(wrapped.innerText || wrapped.textContent, 60);
      return cleanText(el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('name') || '', 60);
    };

    const formFields = Array.from(document.querySelectorAll('input:not([type="hidden"]), textarea, select'))
      .slice(0, 60)
      .map((el) => {
        const tag = el.tagName.toLowerCase();
        const item = {
          tag,
          type: tag === 'input' ? (el.getAttribute('type') || 'text') : tag,
          name: el.getAttribute('name') || undefined,
          id: el.id || undefined,
          label: getFieldLabel(el) || undefined,
          required: el.required || undefined,
          minLength: el.minLength > 0 ? el.minLength : undefined,
          maxLength: el.maxLength > 0 && el.maxLength < 100000 ? el.maxLength : undefined,
          pattern: el.getAttribute('pattern') || undefined
        };
        if (tag === 'select') {
          item.optionsCount = el.options ? el.options.length : 0;
        }
        return item;
      });

    const buttons = Array.from(document.querySelectorAll('button, [role="button"], input[type="submit"], input[type="button"]'))
      .map((b) => cleanText(b.innerText || b.value || b.getAttribute('aria-label') || b.getAttribute('title'), 50))
      .filter(Boolean)
      .filter((v, i, arr) => arr.indexOf(v) === i)
      .slice(0, 30);

    const links = Array.from(document.querySelectorAll('a[href]'))
      .map((a) => ({
        text: cleanText(a.innerText || a.getAttribute('aria-label'), 50),
        href: (a.getAttribute('href') || '').slice(0, 90)
      }))
      .filter((l) => l.text && !l.href.startsWith('javascript:'))
      .slice(0, 25);

    return {
      url: location.href,
      title: cleanText(document.title, 120),
      headings,
      formFieldsCount: document.querySelectorAll('input:not([type="hidden"]), textarea, select').length,
      formFields,
      buttons,
      links
    };
  })()`;

  const { result, isException } = await evalInInspectedWindow(expr);
  if (isException || !result) {
    throw new Error(isException?.description || 'Failed to collect page structure.');
  }
  return result;
}

// ============================================================
// 7. Built-in Interactive Element Picker (for $0 context & Fill)
// ============================================================

export async function startElementPicker() {
  const expr = `(() => {
    if (window.__aiQaPickerCleanup) {
      try { window.__aiQaPickerCleanup(); } catch {}
    }

    window.__aiQaPickerState = { status: 'picking' };

    const overlay = document.createElement('div');
    overlay.setAttribute('data-ai-qa-picker', '1');
    Object.assign(overlay.style, {
      position: 'fixed',
      zIndex: '2147483647',
      pointerEvents: 'none',
      border: '2px solid #8ab4f8',
      background: 'rgba(138, 180, 248, 0.22)',
      borderRadius: '2px',
      boxSizing: 'border-box',
      display: 'none'
    });

    const label = document.createElement('div');
    Object.assign(label.style, {
      position: 'absolute',
      top: '-22px',
      left: '0',
      background: '#1a73e8',
      color: '#ffffff',
      fontFamily: 'monospace',
      fontSize: '11px',
      fontWeight: '600',
      padding: '1px 6px',
      borderRadius: '3px',
      whiteSpace: 'nowrap',
      maxWidth: '340px',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      boxShadow: '0 2px 6px rgba(0,0,0,0.4)'
    });
    overlay.appendChild(label);
    document.documentElement.appendChild(overlay);

    const prevCursor = document.documentElement.style.cursor;
    document.documentElement.style.cursor = 'crosshair';

    let hoveredEl = null;

    function describeEl(el) {
      if (!el || el.nodeType !== 1) return '';
      let desc = el.tagName.toLowerCase();
      if (el.id) desc += '#' + el.id;
      if (typeof el.className === 'string' && el.className.trim()) {
        const cls = el.className.trim().split(/\\s+/).slice(0, 2).join('.');
        if (cls) desc += '.' + cls;
      }
      return desc;
    }

    function updateBox(el) {
      if (!el || el.nodeType !== 1 || el.hasAttribute('data-ai-qa-picker')) {
        overlay.style.display = 'none';
        return;
      }
      const r = el.getBoundingClientRect();
      overlay.style.display = 'block';
      overlay.style.left = r.left + 'px';
      overlay.style.top = r.top + 'px';
      overlay.style.width = Math.max(4, r.width) + 'px';
      overlay.style.height = Math.max(4, r.height) + 'px';
      label.textContent = describeEl(el) + '  (' + Math.round(r.width) + 'x' + Math.round(r.height) + ')';
      label.style.top = r.top < 26 ? (Math.max(4, r.height) + 3) + 'px' : '-22px';
    }

    function cleanup() {
      document.removeEventListener('mousemove', onMove, true);
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('keydown', onKeyDown, true);
      document.documentElement.style.cursor = prevCursor;
      if (overlay.isConnected) overlay.remove();
      window.__aiQaPickerCleanup = null;
    }

    function onMove(e) {
      const target = document.elementFromPoint(e.clientX, e.clientY);
      if (target && !target.hasAttribute('data-ai-qa-picker')) {
        hoveredEl = target;
        updateBox(target);
      }
    }

    function onClick(e) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      const chosen = hoveredEl || document.elementFromPoint(e.clientX, e.clientY);
      cleanup();
      if (chosen && chosen.nodeType === 1) {
        window.__aiQaPickedElement = chosen;
        window.__aiQaPickerState = {
          status: 'picked',
          desc: describeEl(chosen)
        };
      } else {
        window.__aiQaPickerState = { status: 'cancelled' };
      }
    }

    function onKeyDown(e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        cleanup();
        window.__aiQaPickerState = { status: 'cancelled' };
      }
    }

    document.addEventListener('mousemove', onMove, true);
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKeyDown, true);
    window.__aiQaPickerCleanup = cleanup;

    return { ok: true };
  })()`;

  const { result } = await evalInInspectedWindow(expr);
  return Boolean(result && result.ok);
}

export async function stopElementPicker() {
  await evalInInspectedWindow(`(() => {
    if (window.__aiQaPickerCleanup) {
      try { window.__aiQaPickerCleanup(); } catch {}
    }
    window.__aiQaPickerState = { status: 'idle' };
    return true;
  })()`);
}

export async function readElementPickerState() {
  const { result, isException } = await evalInInspectedWindow(
    `window.__aiQaPickerState || { status: 'idle' }`
  );
  if (isException || !result) return { status: 'idle' };
  return result;
}

export async function clearPickedElement() {
  await evalInInspectedWindow(`(() => { window.__aiQaPickedElement = null; return true; })()`);
}
