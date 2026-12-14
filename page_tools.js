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
    function quickSelector(el) {
      if (!el || el.nodeType !== 1) return '';
      if (el.id) return '#' + el.id.replace(/[^a-zA-Z0-9_-]/g, '\\\\$&');
      const testId = el.getAttribute('data-testid');
      if (testId) return '[data-testid="' + testId.replace(/"/g, '\\\\"') + '"]';
      const tag = el.tagName.toLowerCase();
      const cls = typeof el.className === 'string'
        ? el.className.trim().split(/\\s+/).filter(Boolean).slice(0, 2).map((c) => '.' + c.replace(/[^a-zA-Z0-9_-]/g, '\\\\$&')).join('')
        : '';
      return tag + cls;
    }

    const issues = [];
    const addIssue = (category, severity, code, detail, selector = '') => {
      issues.push({ category, severity, code, detail, selector });
    };

    // --- A11Y ---
    const htmlLang = (document.documentElement.getAttribute('lang') || '').trim();
    if (!htmlLang) {
      addIssue('a11y', 'warning', 'missing_html_lang', '<html> is missing a lang attribute', 'html');
    }

    const imgs = Array.from(document.querySelectorAll('img'));
    const imgsNoAlt = imgs.filter((img) => !img.hasAttribute('alt'));
    for (const img of imgsNoAlt.slice(0, 15)) {
      addIssue('a11y', 'error', 'img_missing_alt', '<img> missing alt: ' + (img.getAttribute('src') || '(no src)').slice(0, 90), quickSelector(img));
    }
    const brokenImgs = imgs.filter((img) => img.complete && img.naturalWidth === 0 && img.getAttribute('src'));
    for (const img of brokenImgs.slice(0, 15)) {
      addIssue('a11y', 'error', 'img_broken', 'Broken image (naturalWidth=0): ' + (img.getAttribute('src') || '').slice(0, 90), quickSelector(img));
    }

    const buttons = Array.from(document.querySelectorAll('button, [role="button"]'));
    const unnamedButtons = buttons.filter((b) => {
      const txt = (b.innerText || b.textContent || '').trim();
      const aria = (b.getAttribute('aria-label') || b.getAttribute('aria-labelledby') || b.getAttribute('title') || '').trim();
      return !txt && !aria;
    });
    for (const b of unnamedButtons.slice(0, 15)) {
      addIssue('a11y', 'error', 'button_no_name', 'Button without text or aria-label', quickSelector(b));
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
      addIssue('a11y', 'warning', 'input_no_label', 'Form control without <label> or aria-label (' + (el.getAttribute('name') || el.getAttribute('placeholder') || el.tagName.toLowerCase()) + ')', quickSelector(el));
    }

    // Duplicate IDs
    const idCounts = new Map();
    for (const el of document.querySelectorAll('[id]')) {
      const id = el.id;
      if (!id) continue;
      idCounts.set(id, (idCounts.get(id) || 0) + 1);
    }
    const dupIds = Array.from(idCounts.entries()).filter(([, c]) => c > 1);
    for (const [id, c] of dupIds.slice(0, 15)) {
      addIssue('a11y', 'error', 'duplicate_id', 'Duplicate id="' + id + '" (' + c + ' elements)', '#' + id.replace(/[^a-zA-Z0-9_-]/g, '\\\\$&'));
    }

    // --- SEO ---
    const title = (document.title || '').trim();
    if (!title) {
      addIssue('seo', 'error', 'missing_title', 'Missing <title> tag');
    } else if (title.length < 10 || title.length > 70) {
      addIssue('seo', 'warning', 'title_length', '<title> length is ' + title.length + ' chars (recommended 10-70)');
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
      addIssue('seo', 'warning', 'multiple_h1', 'Multiple <h1> headings found (' + h1s.length + ')');
    }

    const links = Array.from(document.querySelectorAll('a'));
    const badLinks = links.filter((a) => {
      const href = (a.getAttribute('href') || '').trim();
      return !href || href === '#' || href.toLowerCase().startsWith('javascript:');
    });
    if (badLinks.length > 0) {
      addIssue('seo', 'warning', 'invalid_links', badLinks.length + ' link(s) have empty, "#", or javascript: href', quickSelector(badLinks[0]));
    }

    // --- PERFORMANCE ---
    const nav = performance.getEntriesByType('navigation')[0];
    const domNodes = document.querySelectorAll('*').length;
    const ttfbMs = nav ? Math.round(nav.responseStart - nav.requestStart) : null;
    const dclMs = nav ? Math.round(nav.domContentLoadedEventEnd) : null;
    const loadMs = nav ? Math.round(nav.loadEventEnd) : null;

    if (domNodes > 1500) {
      addIssue('perf', 'warning', 'large_dom', 'Large DOM tree: ' + domNodes + ' nodes (recommended < 1500)');
    }
    if (ttfbMs !== null && ttfbMs > 800) {
      addIssue('perf', 'warning', 'slow_ttfb', 'Slow TTFB: ' + ttfbMs + ' ms (recommended < 800 ms)');
    }
    if (loadMs !== null && loadMs > 3000) {
      addIssue('perf', 'warning', 'slow_load', 'Slow page load: ' + loadMs + ' ms (recommended < 3000 ms)');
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

export async function highlightElementOnPage(selector) {
  if (!selector) return false;
  const serialized = JSON.stringify(selector);
  const expr = `(() => {
    try {
      const el = document.querySelector(${serialized});
      if (!el) return false;
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      const prevOutline = el.style.outline;
      const prevOffset = el.style.outlineOffset;
      el.style.outline = '3px solid #f28b82';
      el.style.outlineOffset = '2px';
      setTimeout(() => {
        el.style.outline = prevOutline;
        el.style.outlineOffset = prevOffset;
      }, 2500);
      return true;
    } catch {
      return false;
    }
  })()`;
  const { result } = await evalInInspectedWindow(expr);
  return Boolean(result);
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
