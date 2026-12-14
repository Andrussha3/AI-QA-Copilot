chrome.devtools.panels.create(
  'AI QA Copilot',
  'icons/icon48.png',
  'panel.html',
  (panel) => {
    if (chrome.runtime.lastError) {
      console.error('[AI QA Copilot] Failed to create DevTools panel:', chrome.runtime.lastError.message);
    }
  }
);
