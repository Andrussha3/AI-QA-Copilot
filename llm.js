export const PROVIDER_DEFAULTS = {
  openai: {
    label: 'OpenAI-compatible',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    requiresKey: true
  },
  openrouter: {
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'openai/gpt-4o-mini',
    requiresKey: true
  },
  gemini: {
    label: 'Gemini API',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-3.8-flash',
    requiresKey: true
  },
  ollama: {
    label: 'Local Ollama',
    baseUrl: 'http://localhost:11434',
    model: 'llama3.1',
    requiresKey: false
  }
};

export const OPENROUTER_SUGGESTED_MODELS = [
  'openai/gpt-4o-mini',
  'openai/gpt-4.1-mini',
  'anthropic/claude-sonnet-4',
  'google/gemini-2.5-flash',
  'deepseek/deepseek-chat-v3-0324',
  'meta-llama/llama-3.3-70b-instruct:free',
  'qwen/qwen-2.5-coder-32b-instruct'
];

export const DEFAULT_SETTINGS = {
  provider: 'openai',
  baseUrl: PROVIDER_DEFAULTS.openai.baseUrl,
  model: PROVIDER_DEFAULTS.openai.model,
  apiKey: ''
};

export function buildSystemPrompt(language = 'en') {
  const bugReportSection =
    language === 'ru'
      ? `  - Шаги воспроизведения (Шаги)
  - Фактический результат (ФР)
  - Ожидаемый результат (ОР)`
      : `  - Steps to Reproduce
  - Actual Result
  - Expected Result`;

  const langRule =
    language === 'ru'
      ? 'Respond in the same language as the user message (default to Russian when ambiguous). Be concise, practical, and structured.'
      : 'Respond in the same language as the user message (default to English when ambiguous). Be concise, practical, and structured.';

  return `You are AI QA Copilot, a senior QA Automation Engineer working inside Chrome DevTools.

Guidelines:
- ${langRule}
- Whenever you provide executable JavaScript for the inspected web page, wrap it in a \`\`\`javascript code block.
- Keep scripts self-contained using pure browser DOM APIs (no external imports or require).
- Prefer returning a concise serializable result (string, number, array, or plain object) or logging clearly with console.log for async operations.
- When filling React/Vue/Angular inputs, set values using the native prototype value setter (e.g. Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set) and dispatch both 'input' and 'change' events with { bubbles: true }.
- When analyzing failed HTTP/network requests, clearly explain the root cause and produce a concise bug report with:
${bugReportSection}`;
}

export function normalizeApiKey(rawKey) {
  let key = String(rawKey || '')
    .replace(/[\u200B-\u200D\uFEFF\r\n]/g, '')
    .trim();

  // Strip accidental header or Bearer prefixes copied from curl/PowerShell
  key = key.replace(/^(authorization|x-goog-api-key)\s*[:=]\s*/i, '').trim();
  key = key.replace(/^bearer\s+/i, '').trim();

  // Strip surrounding quotes if copied from JSON/PowerShell/env files
  if (
    (key.startsWith('"') && key.endsWith('"')) ||
    (key.startsWith("'") && key.endsWith("'")) ||
    (key.startsWith('`') && key.endsWith('`'))
  ) {
    key = key.slice(1, -1).trim();
  }

  return key;
}

function trimTrailingSlashes(url) {
  return (url || '').trim().replace(/\/+$/, '');
}

function isLocalUrl(url) {
  try {
    const parsed = new URL(url);
    return (
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '::1' ||
      parsed.hostname === '0.0.0.0'
    );
  } catch {
    return false;
  }
}

function isOpenRouterEndpoint(settings) {
  return (
    settings.provider === 'openrouter' ||
    /openrouter\.ai/i.test(settings.baseUrl || '')
  );
}

async function extractErrorMessage(response) {
  const raw = await response.text().catch(() => '');
  if (!raw) {
    return `HTTP ${response.status} ${response.statusText}`.trim();
  }
  try {
    const parsed = JSON.parse(raw);
    const msg =
      parsed?.error?.message ||
      (typeof parsed?.error === 'string' ? parsed.error : null) ||
      parsed?.message ||
      parsed?.detail;
    const rawMeta = parsed?.error?.metadata?.raw;
    if (msg && rawMeta && typeof rawMeta === 'string' && rawMeta !== msg) {
      return `HTTP ${response.status}: ${msg} (${rawMeta.slice(0, 200)})`;
    }
    if (msg) {
      return `HTTP ${response.status}: ${msg}`;
    }
  } catch {
    // Plain text fallback
  }
  return `HTTP ${response.status}: ${raw.slice(0, 300)}`;
}

async function callOpenAICompatible(settings, messages, signal, language) {
  const baseUrl = trimTrailingSlashes(settings.baseUrl);
  const endpoint = baseUrl.endsWith('/chat/completions')
    ? baseUrl
    : `${baseUrl}/chat/completions`;

  const apiKey = normalizeApiKey(settings.apiKey);
  const headers = {
    'Content-Type': 'application/json'
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  // Recommended OpenRouter attribution headers
  if (isOpenRouterEndpoint(settings)) {
    headers['HTTP-Referer'] = 'https://ai-qa-copilot.local';
    headers['X-Title'] = 'AI QA Copilot';
  }

  const payload = {
    model: settings.model.trim(),
    messages: [
      { role: 'system', content: buildSystemPrompt(language) },
      ...messages.map((m) => ({ role: m.role, content: m.content }))
    ],
    temperature: 0.2
  };

  const response = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal
  });

  if (!response.ok) {
    throw new Error(await extractErrorMessage(response));
  }

  const data = await response.json();
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) {
    throw new Error('Provider returned an empty response.');
  }
  return content;
}

async function callGemini(settings, messages, signal, language) {
  const baseUrl = trimTrailingSlashes(settings.baseUrl);
  const cleanModel = settings.model.trim().replace(/^models\//, '');
  const apiKey = normalizeApiKey(settings.apiKey);

  let endpoint;
  if (baseUrl.endsWith(':generateContent')) {
    endpoint = baseUrl;
  } else if (baseUrl.endsWith('/models')) {
    endpoint = `${baseUrl}/${encodeURIComponent(cleanModel)}:generateContent`;
  } else {
    endpoint = `${baseUrl}/models/${encodeURIComponent(cleanModel)}:generateContent`;
  }

  const contents = messages.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }]
  }));

  const payload = {
    system_instruction: {
      parts: [{ text: buildSystemPrompt(language) }]
    },
    contents,
    generationConfig: {
      temperature: 0.2
    }
  };

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'x-goog-api-key': apiKey
    },
    body: JSON.stringify(payload),
    signal
  });

  if (!response.ok) {
    throw new Error(await extractErrorMessage(response));
  }

  const data = await response.json();
  const parts = data?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts) || parts.length === 0) {
    const blockReason = data?.promptFeedback?.blockReason;
    throw new Error(blockReason ? `Gemini blocked the request: ${blockReason}` : 'Gemini returned an empty response.');
  }
  const text = parts
    .map((part) => (typeof part.text === 'string' ? part.text : ''))
    .join('')
    .trim();
  if (!text) {
    throw new Error('Gemini returned no text content.');
  }
  return text;
}

async function callOllama(settings, messages, signal, language) {
  const baseUrl = trimTrailingSlashes(settings.baseUrl);
  if (baseUrl.endsWith('/v1') || baseUrl.endsWith('/chat/completions')) {
    return callOpenAICompatible(settings, messages, signal, language);
  }

  const endpoint = baseUrl.endsWith('/api/chat') ? baseUrl : `${baseUrl}/api/chat`;
  const apiKey = normalizeApiKey(settings.apiKey);
  const headers = {
    'Content-Type': 'application/json'
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const payload = {
    model: settings.model.trim(),
    messages: [
      { role: 'system', content: buildSystemPrompt(language) },
      ...messages.map((m) => ({ role: m.role, content: m.content }))
    ],
    stream: false
  };

  const response = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal
  });

  if (!response.ok) {
    const errText = await extractErrorMessage(response);
    if (response.status === 403) {
      throw new Error(
        `${errText}. Hint: Ollama blocks Chrome extension origins by default — start Ollama with OLLAMA_ORIGINS="*" (or "chrome-extension://*").`
      );
    }
    throw new Error(errText);
  }

  const data = await response.json();
  const content = data?.message?.content ?? data?.response;
  if (typeof content !== 'string' || !content.trim()) {
    throw new Error('Ollama returned an empty response.');
  }
  return content;
}

export async function fetchOpenRouterModels(baseUrl = PROVIDER_DEFAULTS.openrouter.baseUrl, apiKey = '') {
  const normalizedBase = trimTrailingSlashes(baseUrl || PROVIDER_DEFAULTS.openrouter.baseUrl);
  const endpoint = normalizedBase.endsWith('/models')
    ? normalizedBase
    : `${normalizedBase.replace(/\/chat\/completions$/, '')}/models`;

  const headers = {
    'HTTP-Referer': 'https://ai-qa-copilot.local',
    'X-Title': 'AI QA Copilot'
  };
  if (apiKey && apiKey.trim()) {
    headers.Authorization = `Bearer ${apiKey.trim()}`;
  }

  const response = await fetch(endpoint, { method: 'GET', headers });
  if (!response.ok) {
    throw new Error(await extractErrorMessage(response));
  }
  const data = await response.json();
  const list = Array.isArray(data?.data) ? data.data : [];
  return list
    .map((m) => m?.id)
    .filter((id) => typeof id === 'string' && id.trim().length > 0)
    .sort((a, b) => a.localeCompare(b));
}

export async function sendChatCompletion({ settings, messages, signal, language = 'en' }) {
  if (!settings || !settings.provider) {
    throw new Error('LLM provider is not configured. Open the Settings tab first.');
  }
  if (!settings.baseUrl || !settings.baseUrl.trim()) {
    throw new Error('Base URL is empty. Configure it in the Settings tab.');
  }
  if (!settings.model || !settings.model.trim()) {
    throw new Error('Model Name is empty. Configure it in the Settings tab.');
  }

  const needsKey =
    settings.provider === 'gemini' ||
    settings.provider === 'openrouter' ||
    (settings.provider === 'openai' && !isLocalUrl(settings.baseUrl));

  const cleanKey = normalizeApiKey(settings.apiKey);
  if (needsKey && !cleanKey) {
    throw new Error('API Key is missing. Add your API key in the Settings tab.');
  }

  switch (settings.provider) {
    case 'openai':
    case 'openrouter':
      return callOpenAICompatible(settings, messages, signal, language);
    case 'gemini':
      return callGemini(settings, messages, signal, language);
    case 'ollama':
      return callOllama(settings, messages, signal, language);
    default:
      throw new Error(`Unsupported provider: ${settings.provider}`);
  }
}

export async function testConnection(settings, language = 'en') {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  try {
    const reply = await sendChatCompletion({
      settings,
      messages: [{ role: 'user', content: 'Reply with strictly: OK' }],
      signal: controller.signal,
      language
    });
    return reply.trim().slice(0, 80);
  } finally {
    clearTimeout(timer);
  }
}
