import {
  DEFAULT_SETTINGS,
  OPENROUTER_SUGGESTED_MODELS,
  PROVIDER_DEFAULTS,
  fetchOpenRouterModels,
  normalizeApiKey,
  sendChatCompletion,
  testConnection
} from './llm.js';
import {
  SUPPORTED_LANGUAGES,
  applyTranslations,
  detectDefaultLanguage,
  t
} from './i18n.js';
import {
  buildCurlCommand,
  buildFetchSnippet,
  clearConsoleErrorsOnPage,
  clearPageStorage,
  clearPickedElement,
  collectPageStructureForTestCases,
  drainRecordedStepsFromPage,
  evalInInspectedWindow,
  extractReplayHeaders,
  fillTargetInputOnPage,
  highlightElementOnPage,
  installConsoleErrorHook,
  readConsoleErrors,
  readElementPickerState,
  readPageStorage,
  removePageStorageItem,
  replayRequestDirect,
  replayRequestInPage,
  runPageAudit,
  setPageStorageItem,
  startElementPicker,
  startPageRecorder,
  stopElementPicker,
  stopPageRecorder
} from './page_tools.js';
import {
  BOUNDARY_PAYLOADS,
  SECURITY_PAYLOADS,
  generateRealisticTestData,
  tableToCsv,
  tableToMarkdown
} from './qa_data.js';

const STORAGE_KEYS = {
  LEGACY_SETTINGS: 'ai_qa_copilot_settings',
  PROFILES: 'ai_qa_copilot_profiles',
  ACTIVE_PROFILE_ID: 'ai_qa_copilot_active_profile',
  CHAT_HISTORY: 'ai_qa_copilot_chat_history',
  SNIPPETS: 'ai_qa_copilot_snippets',
  LANGUAGE: 'ai_qa_copilot_language'
};

const MAX_NETWORK_ENTRIES = 300;
const MAX_CHAT_HISTORY = 24;

const state = {
  activeTab: 'chat',
  language: detectDefaultLanguage(),
  profiles: [],
  activeProfileId: '',
  settings: { ...DEFAULT_SETTINGS },
  snippets: [],
  chatMessages: [], // { role: 'user'|'assistant'|'error', displayContent, metaTags, llmContent? }
  networkEntries: [], // { id, method, status, statusText, url, timeMs, isError, harEntry }
  consoleErrors: [],
  recordedSteps: [],
  isRecording: false,
  isPickingElement: false,
  pickerPollTimer: null,
  lastAuditResult: null,
  lastReplayResult: null,
  storageType: 'localStorage',
  storageOrigin: '',
  storageEntries: [],
  storageClearPending: false,
  qaRealisticData: [],
  openRouterModels: [...OPENROUTER_SUGGESTED_MODELS],
  isRequestInFlight: false,
  abortController: null,
  lastElementCtx: null,
  lastFormsCtx: null,
  nextNetworkId: 1
};

// DOM References
const dom = {
  tabButtons: Array.from(document.querySelectorAll('.tab-btn')),
  langButtons: Array.from(document.querySelectorAll('.lang-btn')),
  tabPanels: {
    chat: document.getElementById('tab-chat'),
    network: document.getElementById('tab-network'),
    recorder: document.getElementById('tab-recorder'),
    audit: document.getElementById('tab-audit'),
    storage: document.getElementById('tab-storage'),
    snippets: document.getElementById('tab-snippets'),
    settings: document.getElementById('tab-settings')
  },
  quickProfileSelect: document.getElementById('quick-profile-select'),
  modelStatusPill: document.getElementById('model-status-pill'),
  networkErrorBadge: document.getElementById('network-error-badge'),
  recorderStepsBadge: document.getElementById('recorder-steps-badge'),
  auditIssuesBadge: document.getElementById('audit-issues-badge'),
  snippetsCountBadge: document.getElementById('snippets-count-badge'),

  // Chat
  presetButtons: Array.from(document.querySelectorAll('[data-preset]')),
  btnClearChat: document.getElementById('btn-clear-chat'),
  chkAttachEl: document.getElementById('chk-attach-el'),
  pickElButtons: Array.from(document.querySelectorAll('.btn-pick-trigger')),
  ctxElPreview: document.getElementById('ctx-el-preview'),
  btnRefreshEl: document.getElementById('btn-refresh-el'),
  chkAttachForms: document.getElementById('chk-attach-forms'),
  ctxFormsPreview: document.getElementById('ctx-forms-preview'),
  btnRefreshForms: document.getElementById('btn-refresh-forms'),
  chkAttachConsole: document.getElementById('chk-attach-console'),
  ctxConsolePreview: document.getElementById('ctx-console-preview'),
  btnClearConsole: document.getElementById('btn-clear-console'),
  chatMessages: document.getElementById('chat-messages'),
  chatEmptyState: document.getElementById('chat-empty-state'),
  chatForm: document.getElementById('chat-form'),
  chatInput: document.getElementById('chat-input'),
  btnSendChat: document.getElementById('btn-send-chat'),
  btnStopChat: document.getElementById('btn-stop-chat'),

  // Network & Replay
  netShowAll: document.getElementById('net-show-all'),
  netFilter: document.getElementById('net-filter'),
  netStats: document.getElementById('net-stats'),
  btnClearNetwork: document.getElementById('btn-clear-network'),
  networkTbody: document.getElementById('network-tbody'),
  networkEmpty: document.getElementById('network-empty'),
  replayDrawer: document.getElementById('network-replay-drawer'),
  btnCloseReplay: document.getElementById('btn-close-replay'),
  replayForm: document.getElementById('replay-form'),
  replayMethod: document.getElementById('replay-method'),
  replayUrl: document.getElementById('replay-url'),
  replayHeaders: document.getElementById('replay-headers'),
  replayBody: document.getElementById('replay-body'),
  replayInPage: document.getElementById('replay-in-page'),
  btnSendReplay: document.getElementById('btn-send-replay'),
  btnAnalyzeReplay: document.getElementById('btn-analyze-replay'),
  replayOutput: document.getElementById('replay-output'),

  // Recorder
  btnToggleRecord: document.getElementById('btn-toggle-record'),
  recLiveIndicator: document.getElementById('rec-live-indicator'),
  recStepsSummary: document.getElementById('rec-steps-summary'),
  recFramework: document.getElementById('rec-framework'),
  btnGenerateTest: document.getElementById('btn-generate-test'),
  btnClearRecorder: document.getElementById('btn-clear-recorder'),
  recorderStepsList: document.getElementById('recorder-steps-list'),
  recorderEmpty: document.getElementById('recorder-empty'),

  // Audit
  btnRunAudit: document.getElementById('btn-run-audit'),
  auditSummaryText: document.getElementById('audit-summary-text'),
  btnAnalyzeAudit: document.getElementById('btn-analyze-audit'),
  auditMetricsBar: document.getElementById('audit-metrics-bar'),
  auditResults: document.getElementById('audit-results'),
  auditEmpty: document.getElementById('audit-empty'),

  // Storage & QA Data
  storageSubViewBtns: Array.from(document.querySelectorAll('[data-storage-view]')),
  storageViewInspector: document.getElementById('storage-view-inspector'),
  storageViewTestdata: document.getElementById('storage-view-testdata'),
  storageOriginLabel: document.getElementById('storage-origin-label'),
  storageTypeSelect: document.getElementById('storage-type-select'),
  storageFilter: document.getElementById('storage-filter'),
  storageCount: document.getElementById('storage-count'),
  btnStorageRefresh: document.getElementById('btn-storage-refresh'),
  btnStorageAdd: document.getElementById('btn-storage-add'),
  btnStorageAnalyze: document.getElementById('btn-storage-analyze'),
  btnStorageClear: document.getElementById('btn-storage-clear'),
  storageEditForm: document.getElementById('storage-edit-form'),
  storageKeyInput: document.getElementById('storage-key-input'),
  storageValueInput: document.getElementById('storage-value-input'),
  btnStorageCancel: document.getElementById('btn-storage-cancel'),
  storageTbody: document.getElementById('storage-tbody'),
  storageEmpty: document.getElementById('storage-empty'),
  btnQaRegen: document.getElementById('btn-qa-regen'),
  qaDataContainer: document.getElementById('qa-data-container'),

  // Snippets
  snippetsSummary: document.getElementById('snippets-summary'),
  btnToggleNewSnippet: document.getElementById('btn-toggle-new-snippet'),
  newSnippetForm: document.getElementById('new-snippet-form'),
  snippetTitleInput: document.getElementById('snippet-title-input'),
  snippetCodeInput: document.getElementById('snippet-code-input'),
  btnCancelNewSnippet: document.getElementById('btn-cancel-new-snippet'),
  snippetsList: document.getElementById('snippets-list'),

  // Settings & Profiles
  settingsForm: document.getElementById('settings-form'),
  settingLanguage: document.getElementById('setting-language'),
  settingProfileSelect: document.getElementById('setting-profile-select'),
  btnNewProfile: document.getElementById('btn-new-profile'),
  btnDeleteProfile: document.getElementById('btn-delete-profile'),
  settingProfileName: document.getElementById('setting-profile-name'),
  settingProvider: document.getElementById('setting-provider'),
  settingBaseUrl: document.getElementById('setting-base-url'),
  settingModel: document.getElementById('setting-model'),
  openRouterModelsList: document.getElementById('openrouter-models-list'),
  btnFetchOpenRouterModels: document.getElementById('btn-fetch-openrouter-models'),
  settingApiKey: document.getElementById('setting-api-key'),
  hintBaseUrl: document.getElementById('hint-base-url'),
  hintModel: document.getElementById('hint-model'),
  btnToggleKey: document.getElementById('btn-toggle-key'),
  btnSaveSettings: document.getElementById('btn-save-settings'),
  btnTestConnection: document.getElementById('btn-test-connection'),
  btnResetSettings: document.getElementById('btn-reset-settings'),
  settingsStatus: document.getElementById('settings-status')
};

function tr(key, params = null) {
  return t(state.language, key, params);
}

// ============================================================
// Storage Helpers
// ============================================================

async function storageGet(key, fallback) {
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    return new Promise((resolve) => {
      chrome.storage.local.get([key], (result) => {
        if (chrome.runtime?.lastError) {
          resolve(fallback);
          return;
        }
        resolve(result[key] !== undefined ? result[key] : fallback);
      });
    });
  }
  return fallback;
}

async function storageSet(key, value) {
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    return new Promise((resolve, reject) => {
      chrome.storage.local.set({ [key]: value }, () => {
        if (chrome.runtime?.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        resolve();
      });
    });
  }
}

// ============================================================
// Localization & Language Switching
// ============================================================

function syncLanguageControls() {
  document.documentElement.lang = state.language;
  for (const btn of dom.langButtons) {
    const active = btn.dataset.lang === state.language;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  }
  if (dom.settingLanguage) {
    dom.settingLanguage.value = state.language;
  }
}

function updateToggleKeyButtonLabel() {
  const isPassword = dom.settingApiKey.type === 'password';
  dom.btnToggleKey.textContent = tr(isPassword ? 'set.showKey' : 'set.hideKey');
}

function refreshLocalizedUI() {
  syncLanguageControls();
  applyTranslations(document, state.language);
  updateToggleKeyButtonLabel();
  updateProviderHints(dom.settingProvider.value);
  updateModelStatusPill();
  renderConsoleErrorsPreview();
  renderNetworkTable();
  renderRecorderSteps();
  if (state.lastAuditResult) {
    renderAuditResults(state.lastAuditResult);
  }
  renderStorageTable();
  state.qaRealisticData = generateRealisticTestData(state.language);
  renderQaDataPanel();
  renderSnippets();
  if (dom.chkAttachEl.checked) {
    renderElementPreviewFromState();
  }
  if (dom.chkAttachForms.checked) {
    renderFormsPreviewFromState();
  }
  updateRecordButtonState();
  updatePickButtonsState();
}

async function setLanguage(lang, persist = true) {
  const normalized = SUPPORTED_LANGUAGES.includes(lang) ? lang : 'en';
  state.language = normalized;
  refreshLocalizedUI();
  if (persist) {
    try {
      await storageSet(STORAGE_KEYS.LANGUAGE, normalized);
    } catch {
      // Ignore outside extension context
    }
  }
}

async function loadLanguage() {
  const saved = await storageGet(STORAGE_KEYS.LANGUAGE, null);
  state.language = SUPPORTED_LANGUAGES.includes(saved) ? saved : detectDefaultLanguage();
}

// ============================================================
// Tab Navigation
// ============================================================

function switchTab(tabName) {
  if (!dom.tabPanels[tabName]) return;
  state.activeTab = tabName;

  for (const btn of dom.tabButtons) {
    const isActive = btn.dataset.tab === tabName;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-selected', String(isActive));
  }

  for (const [name, panelEl] of Object.entries(dom.tabPanels)) {
    panelEl.classList.toggle('active', name === tabName);
  }

  if (tabName === 'storage') {
    refreshPageStorage();
  }
}

// ============================================================
// Inspected Window Helpers ($0, Forms, Code Runner, Console)
// ============================================================

async function runCodeInInspectedPage(rawCode) {
  const code = (rawCode || '').trim();
  if (!code) {
    return { ok: false, output: tr('code.emptyBlock') };
  }

  const hasLexicalDecl = /(^|[;\n])\s*(const|let|class)\s+/.test(code);
  const initialExpr = hasLexicalDecl ? `{\n${code}\n}` : code;

  let { result, isException } = await evalInInspectedWindow(initialExpr);

  if (isException) {
    const errMsg = String(isException.value || isException.description || '');
    if (/await is only valid in async/i.test(errMsg)) {
      ({ result, isException } = await evalInInspectedWindow(`(async () => {\n${code}\n})()`));
    } else if (/Illegal return statement/i.test(errMsg)) {
      ({ result, isException } = await evalInInspectedWindow(`(() => {\n${code}\n})()`));
    } else if (/has already been declared/i.test(errMsg) && !hasLexicalDecl) {
      ({ result, isException } = await evalInInspectedWindow(`{\n${code}\n}`));
    }
  }

  if (isException) {
    if (isException.isException) {
      return {
        ok: false,
        output: String(isException.value || isException.description || 'Unknown runtime exception')
      };
    }
    const desc = String(isException.description || isException.code || 'Evaluation error');
    if (isException.code === 'E_PROTOCOLERROR' || /reference chain|serialize|Object/i.test(desc)) {
      return { ok: true, output: tr('code.nonSerializable') };
    }
    return { ok: false, output: desc };
  }

  if (result === undefined) {
    return { ok: true, output: tr('code.undefinedResult') };
  }

  if (typeof result === 'string') {
    return { ok: true, output: result };
  }

  try {
    return { ok: true, output: JSON.stringify(result, null, 2) };
  } catch {
    return { ok: true, output: String(result) };
  }
}

async function fetchInspectedElementContext() {
  const expr = `(() => {
    const picked = (window.__aiQaPickedElement && window.__aiQaPickedElement.isConnected)
      ? window.__aiQaPickedElement
      : null;
    const el = picked || ((typeof $0 !== 'undefined') ? $0 : null);
    if (!el) return { found: false };
    const target = el.nodeType === 1 ? el : el.parentElement;
    if (!target) return { found: false };
    const raw = target.outerHTML || '';
    const maxLen = 3000;
    return {
      found: true,
      tag: target.tagName.toLowerCase(),
      id: target.id || '',
      className: typeof target.className === 'string' ? target.className.trim().slice(0, 80) : '',
      totalLength: raw.length,
      truncated: raw.length > maxLen,
      outerHTML: raw.slice(0, maxLen)
    };
  })()`;

  const { result, isException } = await evalInInspectedWindow(expr);
  if (isException || !result || !result.found) {
    state.lastElementCtx = null;
    return null;
  }
  state.lastElementCtx = result;
  return result;
}

function updatePickButtonsState() {
  for (const btn of dom.pickElButtons) {
    btn.classList.toggle('picking', state.isPickingElement);
    btn.textContent = tr(state.isPickingElement ? 'ctx.pickElActive' : 'ctx.pickEl');
  }
}

function stopPickerPolling() {
  if (state.pickerPollTimer) {
    clearInterval(state.pickerPollTimer);
    state.pickerPollTimer = null;
  }
}

async function toggleElementPicker() {
  if (state.isPickingElement) {
    state.isPickingElement = false;
    stopPickerPolling();
    await stopElementPicker();
    updatePickButtonsState();
    return;
  }

  const started = await startElementPicker();
  if (!started) return;

  state.isPickingElement = true;
  updatePickButtonsState();

  stopPickerPolling();
  state.pickerPollTimer = setInterval(async () => {
    try {
      const pickerState = await readElementPickerState();
      if (pickerState.status === 'picked') {
        state.isPickingElement = false;
        stopPickerPolling();
        await stopElementPicker();
        updatePickButtonsState();
        dom.chkAttachEl.checked = true;
        await updateElementPreview();
      } else if (pickerState.status === 'cancelled' || pickerState.status === 'idle') {
        state.isPickingElement = false;
        stopPickerPolling();
        updatePickButtonsState();
      }
    } catch {
      state.isPickingElement = false;
      stopPickerPolling();
      updatePickButtonsState();
    }
  }, 250);
}

async function fetchPageFormsContext() {
  const expr = `(() => {
    const nodes = Array.from(document.querySelectorAll('input, textarea, select'));
    const limit = 150;
    const fields = nodes.slice(0, limit).map((el) => ({
      tag: el.tagName.toLowerCase(),
      name: el.getAttribute('name') || '',
      id: el.id || '',
      type: el.tagName.toLowerCase() === 'input'
        ? (el.getAttribute('type') || 'text')
        : el.tagName.toLowerCase(),
      placeholder: el.getAttribute('placeholder') || ''
    }));
    return {
      url: location.href,
      totalCount: nodes.length,
      truncated: nodes.length > limit,
      fields
    };
  })()`;

  const { result, isException } = await evalInInspectedWindow(expr);
  if (isException || !result) {
    state.lastFormsCtx = null;
    return null;
  }
  state.lastFormsCtx = result;
  return result;
}

function renderElementPreviewFromState() {
  if (!dom.chkAttachEl.checked) {
    dom.ctxElPreview.classList.add('hidden');
    return;
  }
  const ctx = state.lastElementCtx;
  dom.ctxElPreview.classList.remove('hidden');
  if (!ctx) {
    dom.ctxElPreview.textContent = tr('ctx.noEl');
    dom.ctxElPreview.classList.add('warn');
    dom.ctxElPreview.title = tr('ctx.noElTitle');
    return;
  }
  const idPart = ctx.id ? `#${ctx.id}` : '';
  const charsText = tr('ctx.elChars', {
    count: ctx.outerHTML.length,
    plus: ctx.truncated ? '+' : ''
  });
  dom.ctxElPreview.textContent = `<${ctx.tag}${idPart}> (${charsText})`;
  dom.ctxElPreview.classList.remove('warn');
  dom.ctxElPreview.title = ctx.outerHTML.slice(0, 300);
}

function renderFormsPreviewFromState() {
  if (!dom.chkAttachForms.checked) {
    dom.ctxFormsPreview.classList.add('hidden');
    return;
  }
  const ctx = state.lastFormsCtx;
  dom.ctxFormsPreview.classList.remove('hidden');
  if (!ctx || ctx.totalCount === 0) {
    dom.ctxFormsPreview.textContent = tr('ctx.noForms');
    dom.ctxFormsPreview.classList.add('warn');
    dom.ctxFormsPreview.title = tr('ctx.noFormsTitle');
    return;
  }
  dom.ctxFormsPreview.textContent =
    ctx.totalCount === 1
      ? tr('ctx.formsCountOne')
      : tr('ctx.formsCount', { count: ctx.totalCount });
  dom.ctxFormsPreview.classList.remove('warn');
  dom.ctxFormsPreview.title = tr('ctx.formsTooltip', {
    shown: ctx.fields.length,
    total: ctx.totalCount
  });
}

function renderConsoleErrorsPreview() {
  const count = state.consoleErrors.length;
  dom.ctxConsolePreview.classList.remove('warn', 'err');
  if (count === 0) {
    dom.ctxConsolePreview.textContent = tr('ctx.consoleNone');
    dom.ctxConsolePreview.title = tr('ctx.attachConsoleTitle');
  } else {
    dom.ctxConsolePreview.textContent =
      count === 1 ? tr('ctx.consoleCountOne') : tr('ctx.consoleCount', { count });
    dom.ctxConsolePreview.classList.add('err');
    const latest = state.consoleErrors[count - 1];
    dom.ctxConsolePreview.title = `${latest.type}: ${latest.message}`.slice(0, 260);
  }
}

async function syncConsoleErrors() {
  await installConsoleErrorHook();
  state.consoleErrors = await readConsoleErrors();
  renderConsoleErrorsPreview();
}

async function updateElementPreview() {
  if (!dom.chkAttachEl.checked) {
    dom.ctxElPreview.classList.add('hidden');
    return;
  }
  await fetchInspectedElementContext();
  renderElementPreviewFromState();
}

async function updateFormsPreview() {
  if (!dom.chkAttachForms.checked) {
    dom.ctxFormsPreview.classList.add('hidden');
    return;
  }
  await fetchPageFormsContext();
  renderFormsPreviewFromState();
}

// ============================================================
// Safe Markdown & Code Block Renderer (Strict CSP, No innerHTML)
// ============================================================

function appendInlineFormattedText(container, text) {
  const pattern = /(`[^`\n]+`|\*\*[^*\n]+\*\*)/g;
  let lastIndex = 0;
  let match;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      container.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
    }
    const token = match[0];
    if (token.startsWith('`') && token.endsWith('`')) {
      const codeEl = document.createElement('code');
      codeEl.className = 'inline-code';
      codeEl.textContent = token.slice(1, -1);
      container.appendChild(codeEl);
    } else if (token.startsWith('**') && token.endsWith('**')) {
      const strongEl = document.createElement('strong');
      strongEl.textContent = token.slice(2, -2);
      container.appendChild(strongEl);
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    container.appendChild(document.createTextNode(text.slice(lastIndex)));
  }
}

function parseMarkdownTableRow(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  return s.split('|').map((c) => c.trim());
}

function isMarkdownTableSeparator(line) {
  const cells = parseMarkdownTableRow(line);
  return cells.length >= 2 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function downloadTextFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function createMarkdownTableElement(headers, rows) {
  const wrap = document.createElement('div');
  wrap.className = 'md-table-wrap';

  const headerBar = document.createElement('div');
  headerBar.className = 'md-table-header';

  const lbl = document.createElement('span');
  lbl.className = 'code-lang';
  lbl.textContent = tr('table.label', { rows: rows.length });
  headerBar.appendChild(lbl);

  const actions = document.createElement('div');
  actions.className = 'code-actions';

  const btnMd = document.createElement('button');
  btnMd.type = 'button';
  btnMd.className = 'btn btn-ghost btn-xs';
  btnMd.textContent = tr('table.copyMd');
  btnMd.addEventListener('click', () => {
    copyWithFlash(btnMd, tableToMarkdown(headers, rows), 'table.copyMd');
  });
  actions.appendChild(btnMd);

  const btnCsv = document.createElement('button');
  btnCsv.type = 'button';
  btnCsv.className = 'btn btn-secondary btn-xs';
  btnCsv.textContent = tr('table.exportCsv');
  btnCsv.addEventListener('click', () => {
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    downloadTextFile(`qa-test-cases-${stamp}.csv`, tableToCsv(headers, rows), 'text/csv;charset=utf-8');
    btnCsv.textContent = tr('table.exported');
    setTimeout(() => {
      btnCsv.textContent = tr('table.exportCsv');
    }, 1500);
  });
  actions.appendChild(btnCsv);

  headerBar.appendChild(actions);
  wrap.appendChild(headerBar);

  const scroll = document.createElement('div');
  scroll.className = 'md-table-scroll';

  const table = document.createElement('table');
  table.className = 'md-table';

  const thead = document.createElement('thead');
  const headTr = document.createElement('tr');
  for (const h of headers) {
    const th = document.createElement('th');
    appendInlineFormattedText(th, h);
    headTr.appendChild(th);
  }
  thead.appendChild(headTr);
  table.appendChild(thead);

  const tbody = document.createElement('tbody');
  for (const row of rows) {
    const trEl = document.createElement('tr');
    for (let c = 0; c < headers.length; c++) {
      const td = document.createElement('td');
      appendInlineFormattedText(td, row[c] || '');
      trEl.appendChild(td);
    }
    tbody.appendChild(trEl);
  }
  table.appendChild(tbody);

  scroll.appendChild(table);
  wrap.appendChild(scroll);
  return wrap;
}

function renderTextSegment(container, rawText) {
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  let listEl = null;
  let listType = null;

  const flushList = () => {
    if (listEl) {
      container.appendChild(listEl);
      listEl = null;
      listType = null;
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) {
      flushList();
      continue;
    }

    // Markdown table detection
    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      isMarkdownTableSeparator(lines[i + 1])
    ) {
      flushList();
      const headers = parseMarkdownTableRow(trimmed);
      const rows = [];
      i += 2; // Skip header + separator
      while (i < lines.length) {
        const rowTrimmed = lines[i].trim();
        if (!rowTrimmed || !rowTrimmed.includes('|')) {
          i -= 1;
          break;
        }
        rows.push(parseMarkdownTableRow(rowTrimmed));
        i += 1;
      }
      if (headers.length >= 2) {
        container.appendChild(createMarkdownTableElement(headers, rows));
        continue;
      }
    }

    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      flushList();
      const h = document.createElement(headingMatch[1].length <= 2 ? 'h3' : 'h4');
      appendInlineFormattedText(h, headingMatch[2]);
      container.appendChild(h);
      continue;
    }

    const ulMatch = trimmed.match(/^[-*]\s+(.+)$/);
    if (ulMatch) {
      if (listType !== 'ul') {
        flushList();
        listEl = document.createElement('ul');
        listType = 'ul';
      }
      const li = document.createElement('li');
      appendInlineFormattedText(li, ulMatch[1]);
      listEl.appendChild(li);
      continue;
    }

    const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
    if (olMatch) {
      if (listType !== 'ol') {
        flushList();
        listEl = document.createElement('ol');
        listType = 'ol';
      }
      const li = document.createElement('li');
      appendInlineFormattedText(li, olMatch[1]);
      listEl.appendChild(li);
      continue;
    }

    flushList();
    const p = document.createElement('p');
    appendInlineFormattedText(p, trimmed);
    container.appendChild(p);
  }

  flushList();
}

function suggestSnippetTitle(code) {
  const firstLine = code.split('\n').map((l) => l.trim()).find(Boolean) || '';
  if (firstLine.startsWith('//')) {
    const cleaned = firstLine.replace(/^\/\/\s*/, '').trim();
    if (cleaned) return cleaned.slice(0, 60);
  }
  return tr('snip.defaultTitle', { num: state.snippets.length + 1 });
}

function createCodeBlockElement(lang, code) {
  const normalizedLang = (lang || '').trim().toLowerCase();
  const isJs = normalizedLang === 'js' || normalizedLang === 'javascript';

  const wrap = document.createElement('div');
  wrap.className = 'code-block-wrap';

  const header = document.createElement('div');
  header.className = 'code-block-header';

  const langLabel = document.createElement('span');
  langLabel.className = 'code-lang';
  langLabel.textContent = normalizedLang || 'code';
  header.appendChild(langLabel);

  const actions = document.createElement('div');
  actions.className = 'code-actions';

  let outputEl = null;
  let saveBarEl = null;

  if (isJs) {
    const btnRun = document.createElement('button');
    btnRun.type = 'button';
    btnRun.className = 'btn btn-primary btn-xs';
    btnRun.setAttribute('data-i18n', 'code.run');
    btnRun.textContent = tr('code.run');
    btnRun.addEventListener('click', async () => {
      btnRun.disabled = true;
      btnRun.textContent = tr('code.running');
      const execResult = await runCodeInInspectedPage(code);
      btnRun.disabled = false;
      btnRun.textContent = tr('code.run');

      if (!outputEl) {
        outputEl = document.createElement('div');
        wrap.appendChild(outputEl);
      }
      outputEl.className = `exec-output ${execResult.ok ? 'ok' : 'err'}`;
      outputEl.textContent = '';

      const label = document.createElement('span');
      label.className = 'exec-output-label';
      label.textContent = tr(execResult.ok ? 'code.consoleResult' : 'code.consoleError');
      outputEl.appendChild(label);
      outputEl.appendChild(document.createTextNode(execResult.output));
    });
    actions.appendChild(btnRun);

    const btnSave = document.createElement('button');
    btnSave.type = 'button';
    btnSave.className = 'btn btn-secondary btn-xs';
    btnSave.setAttribute('data-i18n', 'code.saveSnippet');
    btnSave.textContent = tr('code.saveSnippet');
    btnSave.addEventListener('click', () => {
      if (saveBarEl) {
        saveBarEl.remove();
        saveBarEl = null;
        return;
      }
      saveBarEl = document.createElement('div');
      saveBarEl.className = 'save-snippet-bar';

      const input = document.createElement('input');
      input.type = 'text';
      input.value = suggestSnippetTitle(code);
      input.placeholder = tr('code.snippetNamePlaceholder');

      const confirmBtn = document.createElement('button');
      confirmBtn.type = 'button';
      confirmBtn.className = 'btn btn-primary btn-xs';
      confirmBtn.textContent = tr('code.save');

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn btn-ghost btn-xs';
      cancelBtn.textContent = tr('code.cancel');

      const performSave = async () => {
        const title = input.value.trim() || suggestSnippetTitle(code);
        await addSnippet(title, code);
        if (saveBarEl) {
          saveBarEl.remove();
          saveBarEl = null;
        }
        btnSave.textContent = tr('code.saved');
        setTimeout(() => {
          btnSave.textContent = tr('code.saveSnippet');
        }, 1600);
      };

      confirmBtn.addEventListener('click', performSave);
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          performSave();
        } else if (e.key === 'Escape') {
          if (saveBarEl) {
            saveBarEl.remove();
            saveBarEl = null;
          }
        }
      });
      cancelBtn.addEventListener('click', () => {
        if (saveBarEl) {
          saveBarEl.remove();
          saveBarEl = null;
        }
      });

      saveBarEl.appendChild(input);
      saveBarEl.appendChild(confirmBtn);
      saveBarEl.appendChild(cancelBtn);
      wrap.appendChild(saveBarEl);
      input.focus();
      input.select();
    });
    actions.appendChild(btnSave);
  }

  const btnCopy = document.createElement('button');
  btnCopy.type = 'button';
  btnCopy.className = 'btn btn-ghost btn-xs';
  btnCopy.setAttribute('data-i18n', 'code.copy');
  btnCopy.textContent = tr('code.copy');
  btnCopy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(code);
      btnCopy.textContent = tr('code.copied');
      setTimeout(() => {
        btnCopy.textContent = tr('code.copy');
      }, 1400);
    } catch {
      btnCopy.textContent = tr('code.copyFailed');
    }
  });
  actions.appendChild(btnCopy);

  header.appendChild(actions);
  wrap.appendChild(header);

  const pre = document.createElement('pre');
  const codeEl = document.createElement('code');
  codeEl.textContent = code;
  pre.appendChild(codeEl);
  wrap.appendChild(pre);

  return wrap;
}

function renderMessageBody(container, markdownText) {
  const fenceRegex = /```([a-zA-Z0-9_-]*)[ \t]*\r?\n([\s\S]*?)```/g;
  let lastIndex = 0;
  let match;

  while ((match = fenceRegex.exec(markdownText)) !== null) {
    if (match.index > lastIndex) {
      renderTextSegment(container, markdownText.slice(lastIndex, match.index));
    }
    const lang = match[1] || '';
    const code = match[2].replace(/\n$/, '');
    container.appendChild(createCodeBlockElement(lang, code));
    lastIndex = fenceRegex.lastIndex;
  }

  if (lastIndex < markdownText.length) {
    renderTextSegment(container, markdownText.slice(lastIndex));
  }
}

// ============================================================
// Chat UI, Persistence & Messaging
// ============================================================

async function persistChatHistory() {
  const toSave = state.chatMessages
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .slice(-MAX_CHAT_HISTORY);
  try {
    await storageSet(STORAGE_KEYS.CHAT_HISTORY, toSave);
  } catch {
    // Ignore storage quota errors
  }
}

async function loadChatHistory() {
  const saved = await storageGet(STORAGE_KEYS.CHAT_HISTORY, []);
  if (!Array.isArray(saved) || saved.length === 0) return;
  state.chatMessages = saved.slice(-MAX_CHAT_HISTORY);
  dom.chatMessages.textContent = '';
  for (const msg of state.chatMessages) {
    appendChatMessageElement({
      role: msg.role,
      displayContent: msg.displayContent || '',
      metaTags: Array.isArray(msg.metaTags) ? msg.metaTags : []
    });
  }
}

function getLlmMessagesFromState() {
  return state.chatMessages
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .slice(-MAX_CHAT_HISTORY)
    .map((m) => ({
      role: m.role,
      content: m.llmContent || m.displayContent || ''
    }));
}

function appendChatMessageElement({ role, displayContent, metaTags = [], isLoading = false }) {
  dom.chatEmptyState.classList.add('hidden');

  const msgEl = document.createElement('article');
  msgEl.className = `msg msg-${role}`;

  const header = document.createElement('div');
  header.className = 'msg-header';

  const roleSpan = document.createElement('span');
  roleSpan.className = 'msg-role';
  const roleKey =
    role === 'user'
      ? 'msg.role.user'
      : role === 'assistant'
        ? 'msg.role.assistant'
        : 'msg.role.error';
  roleSpan.setAttribute('data-i18n', roleKey);
  roleSpan.textContent = tr(roleKey);
  header.appendChild(roleSpan);

  if (metaTags.length > 0) {
    const tagsWrap = document.createElement('div');
    tagsWrap.className = 'msg-meta-tags';
    for (const tag of metaTags) {
      const tagEl = document.createElement('span');
      tagEl.className = 'meta-tag';
      tagEl.textContent = tag;
      tagsWrap.appendChild(tagEl);
    }
    header.appendChild(tagsWrap);
  }

  msgEl.appendChild(header);

  const body = document.createElement('div');
  body.className = 'msg-body';

  if (isLoading) {
    const loadingEl = document.createElement('span');
    loadingEl.className = 'loading-dots';
    loadingEl.textContent = tr('msg.thinking', {
      model: state.settings.model || state.settings.provider
    });
    body.appendChild(loadingEl);
  } else if (role === 'assistant') {
    renderMessageBody(body, displayContent);
  } else {
    renderTextSegment(body, displayContent);
  }

  msgEl.appendChild(body);
  dom.chatMessages.appendChild(msgEl);
  dom.chatMessages.scrollTop = dom.chatMessages.scrollHeight;

  return { msgEl, body };
}

function setSendingState(sending) {
  state.isRequestInFlight = sending;
  dom.btnSendChat.disabled = sending;
  dom.btnStopChat.classList.toggle('hidden', !sending);
  for (const btn of dom.presetButtons) {
    btn.disabled = sending;
  }
}

async function sendPromptToAI({
  displayPrompt,
  extraContextBlocks = [],
  metaTags = [],
  includeCheckboxes = true
}) {
  if (state.isRequestInFlight) return;
  const trimmed = (displayPrompt || '').trim();
  if (!trimmed) return;

  const contextSections = [...extraContextBlocks];
  const tags = [...metaTags];

  if (includeCheckboxes) {
    if (dom.chkAttachEl.checked) {
      const elCtx = await fetchInspectedElementContext();
      renderElementPreviewFromState();
      if (elCtx) {
        tags.push(`$0: <${elCtx.tag}${elCtx.id ? '#' + elCtx.id : ''}>`);
        contextSections.push(
          `[Inspected Element $0 outerHTML${elCtx.truncated ? ' (truncated to 3000 chars)' : ''}]\n\`\`\`html\n${elCtx.outerHTML}\n\`\`\``
        );
      } else {
        tags.push('$0: none');
      }
    }

    if (dom.chkAttachForms.checked) {
      const formsCtx = await fetchPageFormsContext();
      renderFormsPreviewFromState();
      if (formsCtx && formsCtx.fields.length > 0) {
        tags.push(`Forms: ${formsCtx.totalCount}`);
        contextSections.push(
          `[Page Form Controls JSON (${formsCtx.fields.length}/${formsCtx.totalCount} fields on ${formsCtx.url})]\n\`\`\`json\n${JSON.stringify(formsCtx.fields, null, 2)}\n\`\`\``
        );
      } else {
        tags.push('Forms: 0');
      }
    }

    if (dom.chkAttachConsole.checked) {
      await syncConsoleErrors();
      if (state.consoleErrors.length > 0) {
        const recent = state.consoleErrors.slice(-20);
        tags.push(`Console: ${recent.length} err`);
        contextSections.push(
          `[Captured Console Errors (${recent.length})]\n\`\`\`json\n${JSON.stringify(recent, null, 2)}\n\`\`\``
        );
      } else {
        tags.push('Console: 0');
      }
    }
  }

  const fullUserContent =
    contextSections.length > 0
      ? `${trimmed}\n\n---\nPage Context:\n${contextSections.join('\n\n')}`
      : trimmed;

  appendChatMessageElement({
    role: 'user',
    displayContent: trimmed,
    metaTags: tags
  });

  state.chatMessages.push({
    role: 'user',
    displayContent: trimmed,
    metaTags: tags,
    llmContent: fullUserContent
  });
  if (state.chatMessages.length > MAX_CHAT_HISTORY) {
    state.chatMessages = state.chatMessages.slice(-MAX_CHAT_HISTORY);
  }

  const pendingMsg = appendChatMessageElement({
    role: 'assistant',
    displayContent: '',
    isLoading: true
  });

  state.abortController = new AbortController();
  setSendingState(true);

  try {
    const reply = await sendChatCompletion({
      settings: state.settings,
      messages: getLlmMessagesFromState(),
      signal: state.abortController.signal,
      language: state.language
    });

    state.chatMessages.push({
      role: 'assistant',
      displayContent: reply,
      metaTags: [state.settings.model || state.settings.provider],
      llmContent: reply
    });
    await persistChatHistory();

    pendingMsg.body.textContent = '';
    renderMessageBody(pendingMsg.body, reply);
  } catch (err) {
    state.chatMessages.pop();
    pendingMsg.msgEl.className = 'msg msg-error';
    const roleEl = pendingMsg.msgEl.querySelector('.msg-role');
    if (roleEl) {
      roleEl.setAttribute('data-i18n', 'msg.role.error');
      roleEl.textContent = tr('msg.role.error');
    }
    pendingMsg.body.textContent = '';

    const message =
      err?.name === 'AbortError'
        ? tr('msg.cancelled')
        : err?.message || tr('msg.unknownError');
    renderTextSegment(pendingMsg.body, message);
  } finally {
    state.abortController = null;
    setSendingState(false);
    dom.chatMessages.scrollTop = dom.chatMessages.scrollHeight;
  }
}

async function handlePresetClick(presetName) {
  if (state.isRequestInFlight) return;

  if (presetName === 'locator') {
    dom.chkAttachEl.checked = true;
    const elCtx = await fetchInspectedElementContext();
    renderElementPreviewFromState();
    if (!elCtx) {
      appendChatMessageElement({ role: 'error', displayContent: tr('preset.errNoEl') });
      return;
    }
    await sendPromptToAI({
      displayPrompt: tr('preset.prompt.locator'),
      includeCheckboxes: true
    });
    return;
  }

  if (presetName === 'fill-form') {
    dom.chkAttachForms.checked = true;
    const formsCtx = await fetchPageFormsContext();
    renderFormsPreviewFromState();
    if (!formsCtx || formsCtx.totalCount === 0) {
      appendChatMessageElement({ role: 'error', displayContent: tr('preset.errNoForms') });
      return;
    }
    await sendPromptToAI({
      displayPrompt: tr('preset.prompt.fillForm'),
      includeCheckboxes: true
    });
    return;
  }

  if (presetName === 'broken-links') {
    await sendPromptToAI({
      displayPrompt: tr('preset.prompt.brokenLinks'),
      includeCheckboxes: true
    });
    return;
  }

  if (presetName === 'explain-console') {
    dom.chkAttachConsole.checked = true;
    await syncConsoleErrors();
    if (state.consoleErrors.length === 0) {
      appendChatMessageElement({ role: 'error', displayContent: tr('preset.errNoConsole') });
      return;
    }
    await sendPromptToAI({
      displayPrompt: tr('preset.prompt.explainConsole'),
      includeCheckboxes: true
    });
    return;
  }

  if (presetName === 'test-cases') {
    try {
      const pageStructure = await collectPageStructureForTestCases();
      await sendPromptToAI({
        displayPrompt: tr('preset.prompt.testCases'),
        extraContextBlocks: [
          `[Inspected Page Structure]\n\`\`\`json\n${JSON.stringify(pageStructure, null, 2).slice(0, 6000)}\n\`\`\``
        ],
        metaTags: [
          `Fields: ${pageStructure.formFieldsCount}`,
          `Buttons: ${pageStructure.buttons.length}`
        ],
        includeCheckboxes: false
      });
    } catch (err) {
      appendChatMessageElement({ role: 'error', displayContent: err.message });
    }
  }
}

// ============================================================
// Network Tab + Copy cURL / fetch + Replay Drawer
// ============================================================

function isXhrOrFetch(harEntry) {
  const resourceType = (harEntry._resourceType || '').toLowerCase();
  if (resourceType === 'xhr' || resourceType === 'fetch') return true;
  if (resourceType) return false;

  const reqHeaders = harEntry.request?.headers || [];
  const hasXhrHeader = reqHeaders.some((h) => {
    const name = (h.name || '').toLowerCase();
    const val = (h.value || '').toLowerCase();
    return (
      (name === 'x-requested-with' && val.includes('xmlhttprequest')) ||
      (name === 'sec-fetch-mode' && val === 'cors') ||
      (name === 'accept' && val.includes('application/json'))
    );
  });
  const mime = (harEntry.response?.content?.mimeType || '').toLowerCase();
  return hasXhrHeader || mime.includes('application/json') || mime.includes('problem+json');
}

function getStatusClass(status) {
  if (status >= 200 && status < 300) return 'status-2xx';
  if (status >= 300 && status < 400) return 'status-3xx';
  if (status >= 400 && status < 500) return 'status-4xx';
  return 'status-5xx';
}

function readHarContent(harEntry) {
  return new Promise((resolve) => {
    if (!harEntry || typeof harEntry.getContent !== 'function') {
      resolve({ content: '', encoding: '' });
      return;
    }
    try {
      harEntry.getContent((content, encoding) => {
        resolve({ content: content || '', encoding: encoding || '' });
      });
    } catch {
      resolve({ content: '', encoding: '' });
    }
  });
}

function sanitizeHeaders(headers = []) {
  const sensitive = new Set([
    'authorization',
    'cookie',
    'set-cookie',
    'x-api-key',
    'proxy-authorization'
  ]);
  const interesting = new Set([
    'content-type',
    'accept',
    'x-request-id',
    'x-correlation-id',
    'cache-control',
    'authorization',
    'x-api-key'
  ]);
  const result = {};
  for (const h of headers) {
    const name = (h.name || '').toLowerCase();
    if (!interesting.has(name)) continue;
    result[h.name] = sensitive.has(name) ? '[REDACTED]' : h.value;
  }
  return result;
}

async function analyzeNetworkEntryWithAI(item) {
  const { content, encoding } = await readHarContent(item.harEntry);
  const req = item.harEntry.request || {};
  const res = item.harEntry.response || {};

  let responsePreview = '(empty response body)';
  if (content) {
    if (encoding === 'base64') {
      responsePreview = `[base64 encoded body, ${content.length} chars]`;
    } else {
      responsePreview =
        content.length > 4000 ? `${content.slice(0, 4000)}\n... [truncated]` : content;
    }
  }

  let requestBody = '';
  if (req.postData?.text) {
    const rawReq = req.postData.text;
    requestBody = rawReq.length > 2000 ? `${rawReq.slice(0, 2000)}\n... [truncated]` : rawReq;
  }

  const networkDump = [
    `Method: ${item.method}`,
    `URL: ${item.url}`,
    `Status: ${item.status || 'FAILED (0)'} ${item.statusText || ''}`.trim(),
    `Duration: ${Math.round(item.timeMs)} ms`,
    `Request Headers: ${JSON.stringify(sanitizeHeaders(req.headers))}`,
    `Response Headers: ${JSON.stringify(sanitizeHeaders(res.headers))}`,
    requestBody ? `Request Body:\n\`\`\`\n${requestBody}\n\`\`\`` : null,
    `Response Body:\n\`\`\`\n${responsePreview}\n\`\`\``
  ]
    .filter(Boolean)
    .join('\n');

  switchTab('chat');

  const displayPrompt = tr('net.analyzePrompt', {
    method: item.method,
    status: item.status || 'ERR',
    url: item.url
  });

  await sendPromptToAI({
    displayPrompt,
    extraContextBlocks: [`[Captured Network Request]\n${networkDump}`],
    metaTags: [`${item.method} ${item.status || 'ERR'}`],
    includeCheckboxes: false
  });
}

function openReplayDrawer(item) {
  const req = item.harEntry?.request || {};
  dom.replayMethod.value = item.method || 'GET';
  dom.replayUrl.value = item.url || '';
  dom.replayHeaders.value = JSON.stringify(extractReplayHeaders(req.headers || []), null, 2);
  dom.replayBody.value = req.postData?.text || '';
  dom.replayOutput.classList.add('hidden');
  dom.replayOutput.textContent = '';
  dom.btnAnalyzeReplay.classList.add('hidden');
  state.lastReplayResult = null;
  dom.replayDrawer.classList.remove('hidden');
}

function renderReplayResult(reqInfo, resInfo, errorText = null) {
  dom.replayOutput.classList.remove('hidden');
  dom.replayOutput.textContent = '';

  if (errorText) {
    const errSpan = document.createElement('div');
    errSpan.style.color = 'var(--red)';
    errSpan.textContent = errorText;
    dom.replayOutput.appendChild(errSpan);
    dom.btnAnalyzeReplay.classList.add('hidden');
    return;
  }

  const meta = document.createElement('div');
  meta.className = 'replay-output-meta';

  const statusPill = document.createElement('span');
  statusPill.className = `status-pill ${getStatusClass(resInfo.status)}`;
  statusPill.textContent = `${resInfo.status} ${resInfo.statusText || ''}`.trim();
  meta.appendChild(statusPill);

  const timeEl = document.createElement('span');
  timeEl.className = 'muted-text';
  timeEl.textContent = `${resInfo.timeMs} ms`;
  meta.appendChild(timeEl);

  dom.replayOutput.appendChild(meta);

  const bodyPre = document.createElement('div');
  bodyPre.textContent = resInfo.body || '(empty response body)';
  dom.replayOutput.appendChild(bodyPre);

  state.lastReplayResult = { reqInfo, resInfo };
  dom.btnAnalyzeReplay.classList.remove('hidden');
}

async function copyWithFlash(btn, text, originalKey) {
  try {
    await navigator.clipboard.writeText(text);
    btn.textContent = tr('code.copied');
    setTimeout(() => {
      btn.textContent = tr(originalKey);
    }, 1200);
  } catch {
    btn.textContent = tr('code.copyFailed');
  }
}

function renderNetworkTable() {
  const showAll = dom.netShowAll.checked;
  const query = dom.netFilter.value.trim().toLowerCase();

  const errorCount = state.networkEntries.filter((e) => e.isError).length;
  const totalCount = state.networkEntries.length;

  dom.netStats.textContent =
    errorCount === 1
      ? tr('net.statsOne', { total: totalCount })
      : tr('net.stats', { errors: errorCount, total: totalCount });

  dom.networkErrorBadge.textContent = String(errorCount);
  dom.networkErrorBadge.classList.toggle('hidden', errorCount === 0);

  const visible = state.networkEntries.filter((item) => {
    if (!showAll && !item.isError) return false;
    if (!query) return true;
    return (
      item.url.toLowerCase().includes(query) ||
      item.method.toLowerCase().includes(query) ||
      String(item.status).includes(query)
    );
  });

  dom.networkTbody.textContent = '';
  dom.networkEmpty.classList.toggle('hidden', visible.length > 0);

  for (const item of visible) {
    const trEl = document.createElement('tr');
    if (item.isError) trEl.className = 'row-error';

    // Method
    const tdMethod = document.createElement('td');
    const methodBadge = document.createElement('span');
    methodBadge.className = 'method-pill';
    methodBadge.textContent = item.method;
    tdMethod.appendChild(methodBadge);
    trEl.appendChild(tdMethod);

    // Status
    const tdStatus = document.createElement('td');
    const statusBadge = document.createElement('span');
    statusBadge.className = `status-pill ${getStatusClass(item.status)}`;
    statusBadge.textContent = item.status === 0 ? 'ERR' : String(item.status);
    statusBadge.title = item.statusText || (item.status === 0 ? tr('net.statusFailedTitle') : '');
    tdStatus.appendChild(statusBadge);
    trEl.appendChild(tdStatus);

    // URL
    const tdUrl = document.createElement('td');
    tdUrl.className = 'url-cell';
    tdUrl.textContent = item.url;
    tdUrl.title = item.url;
    trEl.appendChild(tdUrl);

    // Time
    const tdTime = document.createElement('td');
    tdTime.className = 'col-time';
    tdTime.textContent = `${Math.round(item.timeMs)} ms`;
    trEl.appendChild(tdTime);

    // Actions: cURL, fetch, Replay, AI
    const tdAction = document.createElement('td');
    tdAction.className = 'col-action-wide';
    const grp = document.createElement('div');
    grp.className = 'net-actions-group';

    const btnCurl = document.createElement('button');
    btnCurl.type = 'button';
    btnCurl.className = 'btn btn-ghost btn-xs';
    btnCurl.textContent = tr('net.copyCurl');
    btnCurl.title = tr('net.copyCurlTitle');
    btnCurl.addEventListener('click', () => {
      copyWithFlash(btnCurl, buildCurlCommand(item.harEntry), 'net.copyCurl');
    });
    grp.appendChild(btnCurl);

    const btnFetch = document.createElement('button');
    btnFetch.type = 'button';
    btnFetch.className = 'btn btn-ghost btn-xs';
    btnFetch.textContent = tr('net.copyFetch');
    btnFetch.title = tr('net.copyFetchTitle');
    btnFetch.addEventListener('click', () => {
      copyWithFlash(btnFetch, buildFetchSnippet(item.harEntry), 'net.copyFetch');
    });
    grp.appendChild(btnFetch);

    const btnReplay = document.createElement('button');
    btnReplay.type = 'button';
    btnReplay.className = 'btn btn-xs';
    btnReplay.textContent = tr('net.replay');
    btnReplay.title = tr('net.replayTitle');
    btnReplay.addEventListener('click', () => openReplayDrawer(item));
    grp.appendChild(btnReplay);

    const btnAnalyze = document.createElement('button');
    btnAnalyze.type = 'button';
    btnAnalyze.className = 'btn btn-secondary btn-xs';
    btnAnalyze.textContent = tr('net.analyzeBtn');
    btnAnalyze.title = tr('net.analyzeBtnTitle');
    btnAnalyze.addEventListener('click', () => analyzeNetworkEntryWithAI(item));
    grp.appendChild(btnAnalyze);

    tdAction.appendChild(grp);
    trEl.appendChild(tdAction);

    dom.networkTbody.appendChild(trEl);
  }
}

function setupNetworkListener() {
  if (typeof chrome === 'undefined' || !chrome.devtools?.network?.onRequestFinished) {
    return;
  }
  chrome.devtools.network.onRequestFinished.addListener((harEntry) => {
    if (!isXhrOrFetch(harEntry)) return;

    const status = Number(harEntry.response?.status ?? 0);
    const entry = {
      id: state.nextNetworkId++,
      method: (harEntry.request?.method || 'GET').toUpperCase(),
      status,
      statusText: harEntry.response?.statusText || '',
      url: harEntry.request?.url || '',
      timeMs: Number(harEntry.time || 0),
      isError: status >= 400 || status === 0,
      harEntry
    };

    state.networkEntries.unshift(entry);
    if (state.networkEntries.length > MAX_NETWORK_ENTRIES) {
      state.networkEntries.length = MAX_NETWORK_ENTRIES;
    }

    renderNetworkTable();
  });

  if (chrome.devtools.network.onNavigated) {
    chrome.devtools.network.onNavigated.addListener(async (url) => {
      // Re-install console hook after navigation
      setTimeout(() => {
        syncConsoleErrors();
      }, 300);

      if (state.isRecording) {
        state.recordedSteps.push({
          id: `${Date.now()}-nav`,
          action: 'navigate',
          tag: 'page',
          selector: '',
          value: url,
          url,
          time: new Date().toISOString()
        });
        renderRecorderSteps();
        setTimeout(() => {
          if (state.isRecording) startPageRecorder();
        }, 350);
      }
    });
  }
}

// ============================================================
// Recorder Tab (Playwright / Cypress / Selenium)
// ============================================================

function updateRecordButtonState() {
  dom.btnToggleRecord.textContent = tr(state.isRecording ? 'rec.stop' : 'rec.start');
  dom.recLiveIndicator.classList.toggle('hidden', !state.isRecording);
}

function mergeRecordedSteps(newSteps) {
  if (!Array.isArray(newSteps) || newSteps.length === 0) return false;
  for (const step of newSteps) {
    const last = state.recordedSteps[state.recordedSteps.length - 1];
    if (step.action === 'fill' && last && last.action === 'fill' && last.selector === step.selector) {
      last.value = step.value;
      last.time = step.time;
    } else {
      state.recordedSteps.push(step);
    }
  }
  if (state.recordedSteps.length > 150) {
    state.recordedSteps = state.recordedSteps.slice(-150);
  }
  return true;
}

function renderRecorderSteps() {
  const count = state.recordedSteps.length;
  dom.recStepsSummary.textContent =
    count === 1 ? tr('rec.stepsCountOne') : tr('rec.stepsCount', { count });
  dom.recorderStepsBadge.textContent = String(count);
  dom.recorderStepsBadge.classList.toggle('hidden', count === 0);

  dom.recorderStepsList.textContent = '';

  if (count === 0) {
    dom.recorderEmpty.classList.remove('hidden');
    dom.recorderStepsList.appendChild(dom.recorderEmpty);
    return;
  }

  state.recordedSteps.forEach((step, idx) => {
    const row = document.createElement('div');
    row.className = 'rec-step-row';

    const num = document.createElement('span');
    num.className = 'rec-step-index';
    num.textContent = `${idx + 1}.`;
    row.appendChild(num);

    const badge = document.createElement('span');
    badge.className = `rec-action-badge act-${step.action}`;
    badge.textContent = step.action;
    row.appendChild(badge);

    const detail = document.createElement('div');
    detail.className = 'rec-step-detail';

    if (step.action === 'navigate') {
      detail.textContent = step.value || step.url || '';
      detail.title = detail.textContent;
    } else {
      const selPart = step.selector || step.tag || '';
      detail.appendChild(document.createTextNode(selPart));
      if (step.value !== undefined && step.value !== '') {
        detail.appendChild(document.createTextNode(' = '));
        const valSpan = document.createElement('span');
        valSpan.className = 'rec-step-val';
        valSpan.textContent = JSON.stringify(step.value);
        detail.appendChild(valSpan);
      } else if (step.text) {
        detail.appendChild(document.createTextNode(` ("${step.text}")`));
      }
      detail.title = `${step.action} ${selPart} ${step.value || step.text || ''}`;
    }
    row.appendChild(detail);

    const btnDel = document.createElement('button');
    btnDel.type = 'button';
    btnDel.className = 'btn btn-ghost btn-xs';
    btnDel.textContent = tr('rec.deleteStep');
    btnDel.addEventListener('click', () => {
      state.recordedSteps.splice(idx, 1);
      renderRecorderSteps();
    });
    row.appendChild(btnDel);

    dom.recorderStepsList.appendChild(row);
  });
}

async function toggleRecording() {
  if (!state.isRecording) {
    state.isRecording = true;
    updateRecordButtonState();
    const res = await startPageRecorder();
    if (state.recordedSteps.length === 0 && res.url) {
      state.recordedSteps.push({
        id: `${Date.now()}-start`,
        action: 'navigate',
        tag: 'page',
        selector: '',
        value: res.url,
        url: res.url,
        time: new Date().toISOString()
      });
      renderRecorderSteps();
    }
  } else {
    state.isRecording = false;
    const drained = await drainRecordedStepsFromPage();
    mergeRecordedSteps(drained);
    await stopPageRecorder();
    updateRecordButtonState();
    renderRecorderSteps();
  }
}

async function generateTestFromRecording() {
  if (state.isRecording) {
    const drained = await drainRecordedStepsFromPage();
    mergeRecordedSteps(drained);
    renderRecorderSteps();
  }

  if (state.recordedSteps.length === 0) {
    switchTab('chat');
    appendChatMessageElement({ role: 'error', displayContent: tr('rec.errNoSteps') });
    return;
  }

  const framework = dom.recFramework.value;
  const recentXhr = state.networkEntries.slice(0, 8).map((e) => ({
    method: e.method,
    status: e.status,
    url: e.url
  }));

  const contextJson = JSON.stringify(
    {
      framework,
      steps: state.recordedSteps.map(({ action, selector, value, text, url }) => ({
        action,
        selector: selector || undefined,
        value: value || undefined,
        text: text || undefined,
        url: url || undefined
      })),
      recentApiRequests: recentXhr
    },
    null,
    2
  );

  switchTab('chat');
  await sendPromptToAI({
    displayPrompt: tr('rec.promptTemplate', { framework }),
    extraContextBlocks: [`[Recorded User Journey]\n\`\`\`json\n${contextJson}\n\`\`\``],
    metaTags: [framework, `${state.recordedSteps.length} steps`],
    includeCheckboxes: false
  });
}

// ============================================================
// Audit Tab (Accessibility, SEO, Performance + Slow XHR)
// ============================================================

function formatAuditIssueText(issue) {
  if (issue.code && issue.code !== 'slow_xhr') {
    const key = `aud.issue.${issue.code}`;
    const translated = tr(key, issue.params || null);
    if (translated !== key) {
      return translated;
    }
  }
  return issue.detail || '';
}

function renderAuditResults(audit) {
  const issues = audit.issues || [];
  const errorsCount = issues.filter((i) => i.severity === 'error').length;
  const warningsCount = issues.filter((i) => i.severity === 'warning').length;
  const totalIssues = errorsCount + warningsCount;

  dom.auditSummaryText.textContent = tr('aud.summary', {
    errors: errorsCount,
    warnings: warningsCount
  });
  dom.auditIssuesBadge.textContent = String(totalIssues);
  dom.auditIssuesBadge.classList.toggle('hidden', totalIssues === 0);
  dom.btnAnalyzeAudit.classList.remove('hidden');

  // Metrics strip
  const m = audit.metrics || {};
  dom.auditMetricsBar.classList.remove('hidden');
  dom.auditMetricsBar.textContent = '';

  const metricItems = [
    { label: tr('aud.metric.dom'), value: m.domNodes ?? '-', warn: (m.domNodes || 0) > 1500 },
    { label: tr('aud.metric.ttfb'), value: m.ttfbMs !== null && m.ttfbMs !== undefined ? `${m.ttfbMs} ms` : '-', warn: (m.ttfbMs || 0) > 800 },
    { label: tr('aud.metric.load'), value: m.loadMs !== null && m.loadMs !== undefined ? `${m.loadMs} ms` : '-', warn: (m.loadMs || 0) > 3000 },
    { label: tr('aud.metric.slowXhr'), value: String(m.slowXhrCount || 0), warn: (m.slowXhrCount || 0) > 0 }
  ];

  for (const item of metricItems) {
    const chip = document.createElement('div');
    chip.className = 'metric-chip';
    const lbl = document.createElement('span');
    lbl.className = 'metric-label';
    lbl.textContent = `${item.label}:`;
    const val = document.createElement('span');
    val.className = `metric-value${item.warn ? ' warn' : ''}`;
    val.textContent = String(item.value);
    chip.appendChild(lbl);
    chip.appendChild(val);
    dom.auditMetricsBar.appendChild(chip);
  }

  // Categorized findings (collapsible sections)
  dom.auditResults.textContent = '';
  const categories = [
    { id: 'a11y', title: tr('aud.cat.a11y') },
    { id: 'seo', title: tr('aud.cat.seo') },
    { id: 'perf', title: tr('aud.cat.perf') }
  ];

  for (const cat of categories) {
    const catIssues = issues.filter((i) => i.category === cat.id);
    const section = document.createElement('div');
    section.className = 'audit-section';

    const header = document.createElement('button');
    header.type = 'button';
    header.className = 'audit-section-header';

    const headerLeft = document.createElement('span');
    headerLeft.className = 'audit-header-left';

    const chevron = document.createElement('span');
    chevron.className = 'audit-chevron';
    chevron.textContent = '▾';
    headerLeft.appendChild(chevron);

    const titleSpan = document.createElement('span');
    titleSpan.textContent = cat.title;
    headerLeft.appendChild(titleSpan);

    const countSpan = document.createElement('span');
    countSpan.className = 'muted-text';
    countSpan.textContent = String(catIssues.length);

    header.appendChild(headerLeft);
    header.appendChild(countSpan);
    header.addEventListener('click', () => {
      const collapsed = section.classList.toggle('collapsed');
      chevron.textContent = collapsed ? '▸' : '▾';
    });
    section.appendChild(header);

    const list = document.createElement('div');
    list.className = 'audit-issue-list';

    if (catIssues.length === 0) {
      const okRow = document.createElement('div');
      okRow.className = 'audit-ok-row';
      okRow.textContent = tr('aud.noIssues');
      list.appendChild(okRow);
    } else {
      for (const issue of catIssues) {
        const row = document.createElement('div');
        row.className = 'audit-issue-row';

        const left = document.createElement('div');
        left.className = 'audit-issue-left';

        const sev = document.createElement('span');
        sev.className = `sev-pill sev-${issue.severity}`;
        sev.textContent = issue.severity;
        left.appendChild(sev);

        const contentCol = document.createElement('div');
        contentCol.className = 'audit-issue-content';

        const text = document.createElement('span');
        text.className = 'audit-issue-text';
        text.textContent = formatAuditIssueText(issue);
        contentCol.appendChild(text);

        if (issue.selector && issue.selector !== 'html') {
          const selEl = document.createElement('span');
          selEl.className = 'audit-issue-selector';
          selEl.textContent = issue.selector;
          contentCol.appendChild(selEl);
        }

        left.appendChild(contentCol);
        row.appendChild(left);

        if (issue.selector || (typeof issue.elementIndex === 'number' && issue.elementIndex >= 0)) {
          const btnHi = document.createElement('button');
          btnHi.type = 'button';
          btnHi.className = 'btn btn-ghost btn-xs';
          btnHi.textContent = tr('aud.highlight');
          btnHi.title = issue.selector || '';
          btnHi.addEventListener('click', async () => {
            const res = await highlightElementOnPage(issue.selector, issue.elementIndex);
            if (!res.ok) {
              btnHi.textContent = tr('aud.notFound');
            } else if (res.hidden) {
              btnHi.textContent = tr('aud.hiddenInDom');
            } else {
              btnHi.textContent = tr('aud.highlighted');
            }
            setTimeout(() => {
              btnHi.textContent = tr('aud.highlight');
            }, 1800);
          });
          row.appendChild(btnHi);
        }

        list.appendChild(row);
      }
    }

    section.appendChild(list);
    dom.auditResults.appendChild(section);
  }
}

async function executePageAudit() {
  dom.btnRunAudit.disabled = true;
  dom.btnRunAudit.textContent = tr('aud.running');
  try {
    const audit = await runPageAudit();

    // Merge slow XHR requests (> 1000 ms) captured in Network tab
    const slowXhr = state.networkEntries.filter((e) => e.timeMs > 1000).slice(0, 15);
    audit.metrics.slowXhrCount = slowXhr.length;
    for (const req of slowXhr) {
      audit.issues.push({
        category: 'perf',
        severity: 'warning',
        code: 'slow_xhr',
        detail: tr('aud.slowXhrDetail', {
          ms: Math.round(req.timeMs),
          method: req.method,
          url: req.url.slice(0, 120)
        }),
        selector: ''
      });
    }

    state.lastAuditResult = audit;
    renderAuditResults(audit);
  } catch (err) {
    dom.auditSummaryText.textContent = err.message;
  } finally {
    dom.btnRunAudit.disabled = false;
    dom.btnRunAudit.textContent = tr('aud.runBtn');
  }
}

async function analyzeAuditWithAI() {
  if (!state.lastAuditResult) return;
  switchTab('chat');
  await sendPromptToAI({
    displayPrompt: tr('aud.analyzePrompt'),
    extraContextBlocks: [
      `[Page Audit Report]\n\`\`\`json\n${JSON.stringify(state.lastAuditResult, null, 2).slice(0, 6000)}\n\`\`\``
    ],
    metaTags: [`Audit: ${state.lastAuditResult.issues.length} findings`],
    includeCheckboxes: false
  });
}

// ============================================================
// Storage Inspector & QA Test Data Tab
// ============================================================

function switchStorageSubView(viewName) {
  for (const btn of dom.storageSubViewBtns) {
    btn.classList.toggle('active', btn.dataset.storageView === viewName);
  }
  dom.storageViewInspector.classList.toggle('active', viewName === 'inspector');
  dom.storageViewTestdata.classList.toggle('active', viewName === 'testdata');
  if (viewName === 'inspector') {
    refreshPageStorage();
  }
}

function resetStorageClearConfirmation() {
  state.storageClearPending = false;
  dom.btnStorageClear.textContent = tr('st.clearAll');
}

function maskSensitiveStorageValue(key, value) {
  const sensitivePattern = /(token|jwt|auth|secret|password|passwd|session|cookie|apikey|api_key|bearer|refresh)/i;
  if (sensitivePattern.test(key) || /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/.test(value)) {
    return `[REDACTED (${value.length} chars)]`;
  }
  return value.length > 300 ? `${value.slice(0, 300)}... [truncated]` : value;
}

async function refreshPageStorage() {
  resetStorageClearConfirmation();
  const res = await readPageStorage(state.storageType);
  if (res.ok) {
    state.storageEntries = res.entries || [];
    state.storageOrigin = res.origin || '';
  } else {
    state.storageEntries = [];
  }
  dom.storageOriginLabel.textContent = state.storageOrigin;
  renderStorageTable();
}

function renderStorageTable() {
  const query = dom.storageFilter.value.trim().toLowerCase();
  const visible = state.storageEntries.filter((e) => {
    if (!query) return true;
    return e.key.toLowerCase().includes(query) || e.value.toLowerCase().includes(query);
  });

  const total = state.storageEntries.length;
  dom.storageCount.textContent =
    total === 1 ? tr('st.itemsCountOne') : tr('st.itemsCount', { count: total });

  dom.storageTbody.textContent = '';
  dom.storageEmpty.classList.toggle('hidden', visible.length > 0);

  for (const item of visible) {
    const trEl = document.createElement('tr');

    const tdKey = document.createElement('td');
    tdKey.className = 'url-cell';
    tdKey.textContent = item.key;
    tdKey.title = item.key;
    trEl.appendChild(tdKey);

    const tdVal = document.createElement('td');
    tdVal.className = 'url-cell';
    tdVal.textContent = item.value;
    tdVal.title = item.value.slice(0, 500);
    trEl.appendChild(tdVal);

    const tdAct = document.createElement('td');
    tdAct.className = 'col-st-action';
    const grp = document.createElement('div');
    grp.className = 'net-actions-group';

    const btnEdit = document.createElement('button');
    btnEdit.type = 'button';
    btnEdit.className = 'btn btn-ghost btn-xs';
    btnEdit.textContent = tr('st.edit');
    btnEdit.addEventListener('click', () => {
      dom.storageKeyInput.value = item.key;
      dom.storageValueInput.value = item.value;
      dom.storageEditForm.classList.remove('hidden');
      dom.storageValueInput.focus();
    });
    grp.appendChild(btnEdit);

    const btnCopy = document.createElement('button');
    btnCopy.type = 'button';
    btnCopy.className = 'btn btn-ghost btn-xs';
    btnCopy.textContent = tr('code.copy');
    btnCopy.addEventListener('click', () => copyWithFlash(btnCopy, item.value, 'code.copy'));
    grp.appendChild(btnCopy);

    const btnDel = document.createElement('button');
    btnDel.type = 'button';
    btnDel.className = 'btn btn-danger btn-xs';
    btnDel.textContent = tr('st.delete');
    btnDel.addEventListener('click', async () => {
      await removePageStorageItem(state.storageType, item.key);
      await refreshPageStorage();
    });
    grp.appendChild(btnDel);

    tdAct.appendChild(grp);
    trEl.appendChild(tdAct);
    dom.storageTbody.appendChild(trEl);
  }
}

async function analyzeStorageWithAI() {
  await refreshPageStorage();
  const masked = state.storageEntries.slice(0, 60).map((e) => ({
    key: e.key,
    value: maskSensitiveStorageValue(e.key, e.value),
    length: e.length
  }));
  switchTab('chat');
  await sendPromptToAI({
    displayPrompt: tr('st.analyzePrompt'),
    extraContextBlocks: [
      `[${state.storageType} on ${state.storageOrigin || 'current page'} (${masked.length}/${state.storageEntries.length} keys)]\n\`\`\`json\n${JSON.stringify(masked, null, 2)}\n\`\`\``
    ],
    metaTags: [`${state.storageType}: ${state.storageEntries.length}`],
    includeCheckboxes: false
  });
}

function renderQaDataPanel() {
  if (!state.qaRealisticData.length) {
    state.qaRealisticData = generateRealisticTestData(state.language);
  }

  const sections = [
    { title: tr('qa.cat.realistic'), items: state.qaRealisticData },
    { title: tr('qa.cat.boundary'), items: BOUNDARY_PAYLOADS },
    { title: tr('qa.cat.security'), items: SECURITY_PAYLOADS }
  ];

  dom.qaDataContainer.textContent = '';

  for (const sec of sections) {
    const sectionEl = document.createElement('div');
    sectionEl.className = 'audit-section';

    const header = document.createElement('button');
    header.type = 'button';
    header.className = 'audit-section-header';

    const headerLeft = document.createElement('span');
    headerLeft.className = 'audit-header-left';
    const chevron = document.createElement('span');
    chevron.className = 'audit-chevron';
    chevron.textContent = '▾';
    headerLeft.appendChild(chevron);

    const titleSpan = document.createElement('span');
    titleSpan.textContent = sec.title;
    headerLeft.appendChild(titleSpan);

    const countSpan = document.createElement('span');
    countSpan.className = 'muted-text';
    countSpan.textContent = String(sec.items.length);

    header.appendChild(headerLeft);
    header.appendChild(countSpan);
    header.addEventListener('click', () => {
      const collapsed = sectionEl.classList.toggle('collapsed');
      chevron.textContent = collapsed ? '▸' : '▾';
    });
    sectionEl.appendChild(header);

    const listEl = document.createElement('div');
    listEl.className = 'audit-issue-list';

    for (const item of sec.items) {
      const row = document.createElement('div');
      row.className = 'qa-data-row';

      const info = document.createElement('div');
      info.className = 'qa-data-info';

      const labelEl = document.createElement('span');
      labelEl.className = 'qa-data-label';
      labelEl.textContent = tr(item.labelKey);
      info.appendChild(labelEl);

      const valEl = document.createElement('span');
      valEl.className = 'qa-data-value';
      valEl.textContent = item.value.length > 90 ? `${item.value.slice(0, 90)}… (${item.value.length} chars)` : item.value;
      valEl.title = item.value.slice(0, 300);
      info.appendChild(valEl);

      row.appendChild(info);

      const actions = document.createElement('div');
      actions.className = 'code-actions';

      const btnFill = document.createElement('button');
      btnFill.type = 'button';
      btnFill.className = 'btn btn-primary btn-xs';
      btnFill.textContent = tr('qa.fillBtn');
      btnFill.addEventListener('click', async () => {
        const res = await fillTargetInputOnPage(item.value);
        btnFill.textContent = tr(res.ok ? 'qa.filled' : 'qa.noTarget');
        setTimeout(() => {
          btnFill.textContent = tr('qa.fillBtn');
        }, 1400);
      });
      actions.appendChild(btnFill);

      const btnCopy = document.createElement('button');
      btnCopy.type = 'button';
      btnCopy.className = 'btn btn-ghost btn-xs';
      btnCopy.textContent = tr('code.copy');
      btnCopy.addEventListener('click', () => copyWithFlash(btnCopy, item.value, 'code.copy'));
      actions.appendChild(btnCopy);

      row.appendChild(actions);
      listEl.appendChild(row);
    }

    sectionEl.appendChild(listEl);
    dom.qaDataContainer.appendChild(sectionEl);
  }
}

// ============================================================
// Snippets Tab (chrome.storage.local)
// ============================================================

async function loadSnippets() {
  const saved = await storageGet(STORAGE_KEYS.SNIPPETS, []);
  state.snippets = Array.isArray(saved) ? saved : [];
  renderSnippets();
}

async function saveSnippetsToStorage() {
  await storageSet(STORAGE_KEYS.SNIPPETS, state.snippets);
  renderSnippets();
}

async function addSnippet(title, code) {
  const snippet = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title: title.trim() || tr('snip.untitled'),
    code: code.trim(),
    createdAt: new Date().toISOString()
  };
  state.snippets.unshift(snippet);
  await saveSnippetsToStorage();
}

async function deleteSnippet(id) {
  state.snippets = state.snippets.filter((s) => s.id !== id);
  await saveSnippetsToStorage();
}

function formatShortDate(iso) {
  try {
    const d = new Date(iso);
    const locale = state.language === 'ru' ? 'ru-RU' : 'en-US';
    return d.toLocaleString(locale, {
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return '';
  }
}

function renderSnippets() {
  const count = state.snippets.length;
  dom.snippetsSummary.textContent =
    count === 1 ? tr('snip.summaryOne') : tr('snip.summary', { count });
  dom.snippetsCountBadge.textContent = String(count);
  dom.snippetsCountBadge.classList.toggle('hidden', count === 0);

  dom.snippetsList.textContent = '';

  if (count === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    const title = document.createElement('div');
    title.className = 'empty-title';
    title.textContent = tr('snip.emptyTitle');
    const desc = document.createElement('p');
    desc.className = 'empty-desc';
    desc.textContent = tr('snip.emptyDesc');
    empty.appendChild(title);
    empty.appendChild(desc);
    dom.snippetsList.appendChild(empty);
    return;
  }

  for (const snippet of state.snippets) {
    const card = document.createElement('article');
    card.className = 'snippet-card';

    const header = document.createElement('div');
    header.className = 'snippet-card-header';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'snippet-title-wrap';

    const titleEl = document.createElement('span');
    titleEl.className = 'snippet-title';
    titleEl.textContent = snippet.title;
    titleEl.title = snippet.title;
    titleWrap.appendChild(titleEl);

    if (snippet.createdAt) {
      const dateEl = document.createElement('span');
      dateEl.className = 'snippet-date';
      dateEl.textContent = formatShortDate(snippet.createdAt);
      titleWrap.appendChild(dateEl);
    }

    header.appendChild(titleWrap);

    const actions = document.createElement('div');
    actions.className = 'code-actions';

    let outputEl = null;

    const btnRun = document.createElement('button');
    btnRun.type = 'button';
    btnRun.className = 'btn btn-primary btn-xs';
    btnRun.textContent = tr('snip.run');
    btnRun.addEventListener('click', async () => {
      btnRun.disabled = true;
      btnRun.textContent = tr('code.running');
      const execResult = await runCodeInInspectedPage(snippet.code);
      btnRun.disabled = false;
      btnRun.textContent = tr('snip.run');

      if (!outputEl) {
        outputEl = document.createElement('div');
        card.appendChild(outputEl);
      }
      outputEl.className = `exec-output ${execResult.ok ? 'ok' : 'err'}`;
      outputEl.textContent = '';

      const label = document.createElement('span');
      label.className = 'exec-output-label';
      label.textContent = tr(execResult.ok ? 'code.consoleResult' : 'code.consoleError');
      outputEl.appendChild(label);
      outputEl.appendChild(document.createTextNode(execResult.output));
    });
    actions.appendChild(btnRun);

    const btnCopy = document.createElement('button');
    btnCopy.type = 'button';
    btnCopy.className = 'btn btn-ghost btn-xs';
    btnCopy.textContent = tr('code.copy');
    btnCopy.addEventListener('click', async () => {
      copyWithFlash(btnCopy, snippet.code, 'code.copy');
    });
    actions.appendChild(btnCopy);

    const btnDelete = document.createElement('button');
    btnDelete.type = 'button';
    btnDelete.className = 'btn btn-danger btn-xs';
    btnDelete.textContent = tr('snip.delete');
    btnDelete.addEventListener('click', () => deleteSnippet(snippet.id));
    actions.appendChild(btnDelete);

    header.appendChild(actions);
    card.appendChild(header);

    const pre = document.createElement('pre');
    const codeEl = document.createElement('code');
    codeEl.textContent = snippet.code;
    pre.appendChild(codeEl);
    card.appendChild(pre);

    dom.snippetsList.appendChild(card);
  }
}

// ============================================================
// Settings & Multi-Profile LLM Management
// ============================================================

function populateOpenRouterDatalist(models) {
  dom.openRouterModelsList.textContent = '';
  for (const modelId of models) {
    const opt = document.createElement('option');
    opt.value = modelId;
    dom.openRouterModelsList.appendChild(opt);
  }
}

function updateProviderHints(provider) {
  const safeProvider = PROVIDER_DEFAULTS[provider] ? provider : 'openai';
  const def = PROVIDER_DEFAULTS[safeProvider];

  dom.hintBaseUrl.textContent = tr(`hint.${safeProvider}.baseUrl`);
  dom.hintModel.textContent = tr(`hint.${safeProvider}.model`);
  dom.settingBaseUrl.placeholder = def.baseUrl;
  dom.settingModel.placeholder = def.model;

  if (safeProvider === 'openrouter') {
    dom.settingApiKey.placeholder = tr('set.apiKeyPlaceholderOpenRouter');
    dom.settingModel.setAttribute('list', 'openrouter-models-list');
    dom.btnFetchOpenRouterModels.classList.remove('hidden');
    populateOpenRouterDatalist(state.openRouterModels);
  } else {
    dom.settingApiKey.placeholder = def.requiresKey
      ? tr('set.apiKeyPlaceholderReq')
      : tr('set.apiKeyPlaceholderOpt');
    dom.settingModel.removeAttribute('list');
    dom.btnFetchOpenRouterModels.classList.add('hidden');
  }
}

function updateModelStatusPill() {
  const { provider, model, apiKey, baseUrl } = state.settings;
  const def = PROVIDER_DEFAULTS[provider] || PROVIDER_DEFAULTS.openai;
  const hasKeyOrLocal =
    !def.requiresKey ||
    Boolean(apiKey && apiKey.trim()) ||
    (provider === 'openai' && /localhost|127\.0\.0\.1/i.test(baseUrl || ''));

  if (model && baseUrl && hasKeyOrLocal) {
    dom.modelStatusPill.textContent = `${provider}: ${model}`;
    dom.modelStatusPill.classList.add('configured');
  } else if (provider) {
    dom.modelStatusPill.textContent = tr('header.keyNeeded', { provider });
    dom.modelStatusPill.classList.remove('configured');
  } else {
    dom.modelStatusPill.textContent = tr('header.notConfigured');
    dom.modelStatusPill.classList.remove('configured');
  }
}

function showSettingsStatus(message, type = 'info') {
  dom.settingsStatus.textContent = message;
  dom.settingsStatus.className = `status-banner ${type}`;
}

function renderProfileSelectors() {
  for (const selectEl of [dom.quickProfileSelect, dom.settingProfileSelect]) {
    selectEl.textContent = '';
    for (const p of state.profiles) {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.name || `${p.provider}: ${p.model}`;
      selectEl.appendChild(opt);
    }
    selectEl.value = state.activeProfileId;
  }
  dom.btnDeleteProfile.disabled = state.profiles.length <= 1;
}

function populateSettingsForm(profile) {
  dom.settingProfileName.value = profile.name || '';
  dom.settingProvider.value = PROVIDER_DEFAULTS[profile.provider]
    ? profile.provider
    : DEFAULT_SETTINGS.provider;
  dom.settingBaseUrl.value = profile.baseUrl || '';
  dom.settingModel.value = profile.model || '';
  dom.settingApiKey.value = profile.apiKey || '';
  updateProviderHints(dom.settingProvider.value);
}

function getActiveProfile() {
  return (
    state.profiles.find((p) => p.id === state.activeProfileId) ||
    state.profiles[0]
  );
}

async function persistProfiles() {
  await storageSet(STORAGE_KEYS.PROFILES, state.profiles);
  await storageSet(STORAGE_KEYS.ACTIVE_PROFILE_ID, state.activeProfileId);
}

async function selectActiveProfile(profileId, persist = true) {
  const found = state.profiles.find((p) => p.id === profileId) || state.profiles[0];
  if (!found) return;
  state.activeProfileId = found.id;
  state.settings = {
    provider: found.provider,
    baseUrl: found.baseUrl,
    model: found.model,
    apiKey: found.apiKey
  };
  renderProfileSelectors();
  populateSettingsForm(found);
  updateModelStatusPill();
  if (persist) {
    await persistProfiles();
  }
}

async function loadProfilesAndSettings() {
  let savedProfiles = await storageGet(STORAGE_KEYS.PROFILES, null);
  let savedActiveId = await storageGet(STORAGE_KEYS.ACTIVE_PROFILE_ID, '');

  if (!Array.isArray(savedProfiles) || savedProfiles.length === 0) {
    // Seamless migration from single-profile legacy settings
    const legacy = await storageGet(STORAGE_KEYS.LEGACY_SETTINGS, null);
    const base = legacy ? { ...DEFAULT_SETTINGS, ...legacy } : { ...DEFAULT_SETTINGS };
    const defaultProfile = {
      id: `prof_${Date.now()}`,
      name: legacy?.provider
        ? `${PROVIDER_DEFAULTS[legacy.provider]?.label || legacy.provider} (${legacy.model || 'default'})`
        : tr('set.defaultProfileName'),
      provider: base.provider,
      baseUrl: base.baseUrl,
      model: base.model,
      apiKey: normalizeApiKey(base.apiKey)
    };
    savedProfiles = [defaultProfile];
    savedActiveId = defaultProfile.id;
    state.profiles = savedProfiles;
    state.activeProfileId = savedActiveId;
    await persistProfiles();
  } else {
    state.profiles = savedProfiles;
    state.activeProfileId = savedActiveId || savedProfiles[0].id;
  }

  await selectActiveProfile(state.activeProfileId, false);
}

function readProfileForm() {
  const provider = dom.settingProvider.value;
  const model = dom.settingModel.value.trim();
  const rawName = dom.settingProfileName.value.trim();
  return {
    id: state.activeProfileId,
    name: rawName || `${provider}: ${model || 'LLM'}`,
    provider,
    baseUrl: dom.settingBaseUrl.value.trim(),
    model,
    apiKey: normalizeApiKey(dom.settingApiKey.value)
  };
}

async function saveProfileFromForm(profileData) {
  const idx = state.profiles.findIndex((p) => p.id === profileData.id);
  if (idx >= 0) {
    state.profiles[idx] = profileData;
  } else {
    state.profiles.push(profileData);
  }
  state.activeProfileId = profileData.id;
  state.settings = {
    provider: profileData.provider,
    baseUrl: profileData.baseUrl,
    model: profileData.model,
    apiKey: profileData.apiKey
  };
  await persistProfiles();
  renderProfileSelectors();
  updateModelStatusPill();
}

// ============================================================
// Background Polling (Console Errors + Active Recorder)
// ============================================================

function startPollingLoop() {
  setInterval(async () => {
    try {
      const errs = await readConsoleErrors();
      if (errs.length !== state.consoleErrors.length) {
        state.consoleErrors = errs;
        renderConsoleErrorsPreview();
      }
      if (state.isRecording) {
        const steps = await drainRecordedStepsFromPage();
        if (mergeRecordedSteps(steps)) {
          renderRecorderSteps();
        }
      }
    } catch {
      // Ignore transient eval errors during page reload
    }
  }, 1500);
}

// ============================================================
// Event Wiring & Bootstrap
// ============================================================

function wireEvents() {
  // Tabs
  for (const btn of dom.tabButtons) {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  }
  dom.modelStatusPill.addEventListener('click', () => switchTab('settings'));

  // Quick Profile Switcher in top bar
  dom.quickProfileSelect.addEventListener('change', () => {
    selectActiveProfile(dom.quickProfileSelect.value, true);
  });

  // Language switchers
  for (const btn of dom.langButtons) {
    btn.addEventListener('click', () => setLanguage(btn.dataset.lang, true));
  }
  dom.settingLanguage.addEventListener('change', () => {
    setLanguage(dom.settingLanguage.value, true);
  });

  // Chat presets & controls
  for (const btn of dom.presetButtons) {
    btn.addEventListener('click', () => handlePresetClick(btn.dataset.preset));
  }

  dom.btnClearChat.addEventListener('click', async () => {
    if (state.abortController) state.abortController.abort();
    state.chatMessages = [];
    await persistChatHistory();
    dom.chatMessages.textContent = '';
    dom.chatEmptyState.classList.remove('hidden');
    dom.chatMessages.appendChild(dom.chatEmptyState);
  });

  dom.chkAttachEl.addEventListener('change', updateElementPreview);
  for (const btn of dom.pickElButtons) {
    btn.addEventListener('click', toggleElementPicker);
  }
  dom.btnRefreshEl.addEventListener('click', async () => {
    dom.chkAttachEl.checked = true;
    await updateElementPreview();
  });

  dom.chkAttachForms.addEventListener('change', updateFormsPreview);
  dom.btnRefreshForms.addEventListener('click', async () => {
    dom.chkAttachForms.checked = true;
    await updateFormsPreview();
  });

  dom.chkAttachConsole.addEventListener('change', () => {
    if (dom.chkAttachConsole.checked) syncConsoleErrors();
  });
  dom.btnClearConsole.addEventListener('click', async () => {
    await clearConsoleErrorsOnPage();
    state.consoleErrors = [];
    renderConsoleErrorsPreview();
  });

  if (typeof chrome !== 'undefined' && chrome.devtools?.panels?.elements?.onSelectionChanged) {
    chrome.devtools.panels.elements.onSelectionChanged.addListener(async () => {
      await clearPickedElement();
      if (dom.chkAttachEl.checked) updateElementPreview();
    });
  }

  dom.chatForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const prompt = dom.chatInput.value.trim();
    if (!prompt || state.isRequestInFlight) return;
    dom.chatInput.value = '';
    await sendPromptToAI({ displayPrompt: prompt, includeCheckboxes: true });
  });

  dom.chatInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      dom.chatForm.requestSubmit();
    }
  });

  dom.btnStopChat.addEventListener('click', () => {
    if (state.abortController) state.abortController.abort();
  });

  // Network & Replay controls
  dom.netShowAll.addEventListener('change', renderNetworkTable);
  dom.netFilter.addEventListener('input', renderNetworkTable);
  dom.btnClearNetwork.addEventListener('click', () => {
    state.networkEntries = [];
    renderNetworkTable();
  });

  dom.btnCloseReplay.addEventListener('click', () => {
    dom.replayDrawer.classList.add('hidden');
  });

  dom.replayForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const method = dom.replayMethod.value;
    const url = dom.replayUrl.value.trim();
    const body = dom.replayBody.value;
    let headers = {};
    const rawHeaders = dom.replayHeaders.value.trim();
    if (rawHeaders) {
      try {
        headers = JSON.parse(rawHeaders);
      } catch {
        renderReplayResult(null, null, tr('net.replayInvalidHeaders'));
        return;
      }
    }

    dom.btnSendReplay.disabled = true;
    dom.btnSendReplay.textContent = tr('net.replaySending');
    try {
      const reqInfo = { method, url, headers, body };
      const resInfo = dom.replayInPage.checked
        ? await replayRequestInPage(reqInfo)
        : await replayRequestDirect(reqInfo);
      renderReplayResult(reqInfo, resInfo);
    } catch (err) {
      renderReplayResult(null, null, err.message);
    } finally {
      dom.btnSendReplay.disabled = false;
      dom.btnSendReplay.textContent = tr('net.replaySend');
    }
  });

  dom.btnAnalyzeReplay.addEventListener('click', async () => {
    if (!state.lastReplayResult) return;
    const { reqInfo, resInfo } = state.lastReplayResult;
    switchTab('chat');
    const dump = [
      `Method: ${reqInfo.method}`,
      `URL: ${reqInfo.url}`,
      `Status: ${resInfo.status} ${resInfo.statusText || ''}`.trim(),
      `Duration: ${resInfo.timeMs} ms`,
      reqInfo.body ? `Request Body:\n\`\`\`\n${reqInfo.body.slice(0, 2000)}\n\`\`\`` : null,
      `Response Body:\n\`\`\`\n${(resInfo.body || '(empty)').slice(0, 4000)}\n\`\`\``
    ]
      .filter(Boolean)
      .join('\n');

    await sendPromptToAI({
      displayPrompt: tr('net.analyzePrompt', {
        method: reqInfo.method,
        status: resInfo.status,
        url: reqInfo.url
      }),
      extraContextBlocks: [`[Replayed Network Request]\n${dump}`],
      metaTags: [`Replay ${reqInfo.method} ${resInfo.status}`],
      includeCheckboxes: false
    });
  });

  // Recorder controls
  dom.btnToggleRecord.addEventListener('click', toggleRecording);
  dom.btnGenerateTest.addEventListener('click', generateTestFromRecording);
  dom.btnClearRecorder.addEventListener('click', async () => {
    state.recordedSteps = [];
    await drainRecordedStepsFromPage();
    renderRecorderSteps();
  });

  // Audit controls
  dom.btnRunAudit.addEventListener('click', executePageAudit);
  dom.btnAnalyzeAudit.addEventListener('click', analyzeAuditWithAI);

  // Storage & QA Data controls
  for (const btn of dom.storageSubViewBtns) {
    btn.addEventListener('click', () => switchStorageSubView(btn.dataset.storageView));
  }
  dom.storageTypeSelect.addEventListener('change', () => {
    state.storageType = dom.storageTypeSelect.value;
    refreshPageStorage();
  });
  dom.storageFilter.addEventListener('input', renderStorageTable);
  dom.btnStorageRefresh.addEventListener('click', refreshPageStorage);
  dom.btnStorageAdd.addEventListener('click', () => {
    dom.storageEditForm.reset();
    dom.storageEditForm.classList.toggle('hidden');
    if (!dom.storageEditForm.classList.contains('hidden')) {
      dom.storageKeyInput.focus();
    }
  });
  dom.btnStorageCancel.addEventListener('click', () => {
    dom.storageEditForm.reset();
    dom.storageEditForm.classList.add('hidden');
  });
  dom.storageEditForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const key = dom.storageKeyInput.value.trim();
    const val = dom.storageValueInput.value;
    if (!key) return;
    await setPageStorageItem(state.storageType, key, val);
    dom.storageEditForm.reset();
    dom.storageEditForm.classList.add('hidden');
    await refreshPageStorage();
  });
  dom.btnStorageClear.addEventListener('click', async () => {
    if (!state.storageClearPending) {
      state.storageClearPending = true;
      dom.btnStorageClear.textContent = tr('st.confirmClear');
      setTimeout(() => {
        if (state.storageClearPending) resetStorageClearConfirmation();
      }, 4000);
      return;
    }
    resetStorageClearConfirmation();
    await clearPageStorage(state.storageType);
    await refreshPageStorage();
  });
  dom.btnStorageAnalyze.addEventListener('click', analyzeStorageWithAI);
  dom.btnQaRegen.addEventListener('click', () => {
    state.qaRealisticData = generateRealisticTestData(state.language);
    renderQaDataPanel();
  });

  // Snippets controls
  dom.btnToggleNewSnippet.addEventListener('click', () => {
    dom.newSnippetForm.classList.toggle('hidden');
    if (!dom.newSnippetForm.classList.contains('hidden')) {
      dom.snippetTitleInput.focus();
    }
  });

  dom.btnCancelNewSnippet.addEventListener('click', () => {
    dom.newSnippetForm.reset();
    dom.newSnippetForm.classList.add('hidden');
  });

  dom.newSnippetForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = dom.snippetTitleInput.value.trim();
    const code = dom.snippetCodeInput.value.trim();
    if (!title || !code) return;
    await addSnippet(title, code);
    dom.newSnippetForm.reset();
    dom.newSnippetForm.classList.add('hidden');
  });

  // Settings & Profiles controls
  dom.settingProfileSelect.addEventListener('change', () => {
    selectActiveProfile(dom.settingProfileSelect.value, true);
    dom.settingsStatus.classList.add('hidden');
  });

  dom.btnNewProfile.addEventListener('click', async () => {
    const newProfile = {
      id: `prof_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      name: tr('set.newProfileName', { num: state.profiles.length + 1 }),
      provider: 'openrouter',
      baseUrl: PROVIDER_DEFAULTS.openrouter.baseUrl,
      model: PROVIDER_DEFAULTS.openrouter.model,
      apiKey: ''
    };
    state.profiles.push(newProfile);
    await selectActiveProfile(newProfile.id, true);
    dom.settingProfileName.focus();
    dom.settingProfileName.select();
  });

  dom.btnDeleteProfile.addEventListener('click', async () => {
    if (state.profiles.length <= 1) {
      showSettingsStatus(tr('set.cannotDeleteLast'), 'err');
      return;
    }
    state.profiles = state.profiles.filter((p) => p.id !== state.activeProfileId);
    await selectActiveProfile(state.profiles[0].id, true);
    showSettingsStatus(tr('set.profileDeleted'), 'info');
  });

  dom.settingProvider.addEventListener('change', () => {
    const newProvider = dom.settingProvider.value;
    const def = PROVIDER_DEFAULTS[newProvider] || PROVIDER_DEFAULTS.openai;

    const currentUrl = dom.settingBaseUrl.value.trim();
    const currentModel = dom.settingModel.value.trim();
    const knownUrls = Object.values(PROVIDER_DEFAULTS).map((p) => p.baseUrl);
    const knownModels = [...Object.values(PROVIDER_DEFAULTS).map((p) => p.model), 'gemini-2.5-flash'];

    if (!currentUrl || knownUrls.includes(currentUrl)) {
      dom.settingBaseUrl.value = def.baseUrl;
    }
    if (!currentModel || knownModels.includes(currentModel)) {
      dom.settingModel.value = def.model;
    }
    updateProviderHints(newProvider);
    dom.settingsStatus.classList.add('hidden');
  });

  dom.btnFetchOpenRouterModels.addEventListener('click', async () => {
    const baseUrl = dom.settingBaseUrl.value.trim() || PROVIDER_DEFAULTS.openrouter.baseUrl;
    const apiKey = normalizeApiKey(dom.settingApiKey.value);
    dom.btnFetchOpenRouterModels.disabled = true;
    dom.btnFetchOpenRouterModels.textContent = tr('set.loadingModels');
    try {
      const models = await fetchOpenRouterModels(baseUrl, apiKey);
      if (models.length > 0) {
        state.openRouterModels = models;
        populateOpenRouterDatalist(models);
      }
      showSettingsStatus(tr('set.modelsLoaded', { count: models.length }), 'ok');
      dom.settingModel.focus();
    } catch (err) {
      showSettingsStatus(tr('set.modelsLoadFailed', { error: err.message }), 'err');
    } finally {
      dom.btnFetchOpenRouterModels.disabled = false;
      dom.btnFetchOpenRouterModels.textContent = tr('set.fetchModels');
    }
  });

  dom.btnToggleKey.addEventListener('click', () => {
    const isPassword = dom.settingApiKey.type === 'password';
    dom.settingApiKey.type = isPassword ? 'text' : 'password';
    updateToggleKeyButtonLabel();
  });

  dom.btnResetSettings.addEventListener('click', () => {
    const provider = dom.settingProvider.value;
    const def = PROVIDER_DEFAULTS[provider] || PROVIDER_DEFAULTS.openai;
    dom.settingBaseUrl.value = def.baseUrl;
    dom.settingModel.value = def.model;
    updateProviderHints(provider);
    showSettingsStatus(tr('set.resetInfo', { provider: def.label }), 'info');
  });

  dom.settingsForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const nextProfile = readProfileForm();
    dom.settingApiKey.value = nextProfile.apiKey;
    try {
      await saveProfileFromForm(nextProfile);
      showSettingsStatus(tr('set.savedOk'), 'ok');
    } catch (err) {
      showSettingsStatus(tr('set.savedErr', { error: err.message }), 'err');
    }
  });

  dom.btnTestConnection.addEventListener('click', async () => {
    const candidate = readProfileForm();
    dom.settingApiKey.value = candidate.apiKey;
    dom.btnTestConnection.disabled = true;
    showSettingsStatus(
      tr('set.testing', { provider: candidate.provider, model: candidate.model }),
      'info'
    );
    try {
      const reply = await testConnection(candidate, state.language);
      await saveProfileFromForm(candidate);
      showSettingsStatus(tr('set.testOk', { reply }), 'ok');
    } catch (err) {
      showSettingsStatus(tr('set.testErr', { error: err.message }), 'err');
    } finally {
      dom.btnTestConnection.disabled = false;
    }
  });
}

async function init() {
  wireEvents();
  setupNetworkListener();
  await loadLanguage();
  state.qaRealisticData = generateRealisticTestData(state.language);
  await Promise.all([loadProfilesAndSettings(), loadSnippets(), loadChatHistory()]);
  await syncConsoleErrors();
  refreshLocalizedUI();
  startPollingLoop();
}

init();
