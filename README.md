# AI QA Copilot

![Manifest V3](https://img.shields.io/badge/Chrome%20Extension-Manifest%20V3-4285F4?logo=googlechrome&logoColor=white)
![Zero Dependencies](https://img.shields.io/badge/Build-Zero%20Bundlers-34d399)
![Language](https://img.shields.io/badge/UI-EN%20%7C%20RU-8ab4f8)
![License](https://img.shields.io/badge/License-MIT-9aa0a6)

**AI QA Copilot** — расширение для Google Chrome (Manifest V3), которое добавляет отдельную вкладку с ИИ-ассистентом для тестировщиков прямо внутрь **Chrome DevTools**.

Работает без сборщиков и фреймворков — только чистый HTML, CSS и Vanilla JS (ES Modules) со строгим соблюдением CSP Manifest V3. Готово к загрузке в Chrome сразу из папки репозитория.

---

## Возможности

### 1. Чат и скрипты (`Chat & Scripts`)
- **Контекст страницы в 1 клик:**
  - `Attach $0` — прикрепляет `outerHTML` (до 3000 символов) элемента, выбранного во вкладке **Elements**, с автообновлением при смене выбора.
  - `Attach Forms` — собирает краткий JSON всех полей формы (`input`, `textarea`, `select`: `name`, `id`, `type`, `placeholder`).
  - `Attach Console` — перехватывает `console.error`, `window.onerror` (включая ошибки загрузки ресурсов) и `unhandledrejection`.
- **Быстрые QA-пресеты:**
  - **Локатор для `$0`** — подбор устойчивых CSS, XPath и Playwright-локаторов + JS-проверка уникальности.
  - **Заполнить форму** — генерация JS-скрипта заполнения полей с поддержкой React/Vue/Angular (`input`/`change` + нативный setter).
  - **Найти битые ссылки** — скрипт для поиска пустых, `#`, `javascript:` и недоступных ссылок.
  - **Ошибки консоли** — разбор перехваченных JS-ошибок и черновик баг-репорта.
- **Запуск кода прямо из ответа ИИ:** блоки ` ```js ` / ` ```javascript ` рендерятся с кнопками **Запустить в консоли** (`chrome.devtools.inspectedWindow.eval` с выводом результата или стека ошибки прямо под блоком), **В сниппеты** и **Копировать**.
- **Сохранение истории чата** в `chrome.storage.local`.

### 2. Сеть (`Network`)
- Перехват XHR/Fetch-запросов через `chrome.devtools.network.onRequestFinished`.
- По умолчанию отображаются ошибки (`status >= 400` и сетевые сбои) + переключатель **Показать все** (`Show All`) и фильтр по URL/методу/статусу.
- Действия для каждого запроса:
  - **cURL** — копировать готовую команду `curl`.
  - **fetch** — копировать готовый JS-сниппет `fetch(...)`.
  - **Повтор (`Replay`)** — встроенный редактор метода, URL, заголовков (JSON) и payload с выполнением в контексте страницы (с cookies сессии) или напрямую из расширения + отправка ответа на разбор ИИ.
  - **ИИ (`Analyze with AI`)** — забирает тело ответа через `request.getContent()`, маскирует чувствительные заголовки (`Authorization`, `Cookie`, `x-api-key`) и формирует объяснение причины + черновик баг-репорта (**Шаги / ФР / ОР**).

### 3. Запись действий и генерация автотестов (`Recorder`)
- Записывает действия пользователя на странице (`click`, `fill` с маскировкой паролей, `select`, `check`/`uncheck`, `submit`, `navigate`) и автоматически подбирает селекторы (`data-testid`, `#id`, `name`, `aria-label`, `placeholder`, CSS-путь).
- Генерирует готовые автотесты под **Playwright (TypeScript)**, **Cypress (JavaScript)** или **Selenium (Python)** с проверками (`expect`/`assert`).

### 4. Аудит страницы (`Audit`)
- Мгновенная проверка открытой страницы:
  - **Доступность (a11y):** `<img>` без `alt`, битые изображения, кнопки без текста/`aria-label`, поля без `<label>`, дублирующиеся `id`, отсутствие `<html lang>`.
  - **SEO и ссылки:** `<title>`, `<meta name="description">`, `viewport`, заголовки `<h1>`, невалидные ссылки.
  - **Производительность:** размер DOM, `TTFB`, время загрузки и медленные XHR-запросы (`> 1000 мс`).
- Подсветка проблемного элемента прямо на странице кнопкой **Подсветить** и отправка всего отчета на **Разбор с ИИ**.

### 5. Сниппеты (`Snippets`)
- Локальная библиотека JS-скриптов в `chrome.storage.local` с созданием, запуском (`Run`), копированием и удалением (`Delete`).

### 6. Настройки, профили LLM и локализация (`Settings`)
- Поддержка нескольких именованных **профилей LLM** и быстрый переключатель профиля в шапке панели.
- Переключатель языка интерфейса **EN / RU** в верхней панели и настройках.
- Провайдеры: **OpenRouter**, **Gemini API**, **OpenAI-compatible**, **Local Ollama**.

---

## Структура проекта

```text
AI QA Copilot/
├── manifest.json      # Конфигурация Chrome Extension (Manifest V3, строгий CSP)
├── devtools.html      # Точка входа DevTools-страницы
├── devtools.js        # Регистрация вкладки "AI QA Copilot" в Chrome DevTools
├── panel.html         # Разметка интерфейса (6 вкладок, без inline JS)
├── panel.css          # Темная тема в стиле нативного Chrome DevTools
├── panel.js           # Логика UI, профилей, чата, сети, записи, аудита и сниппетов
├── page_tools.js      # Инструменты inspectedWindow (консоль, рекордер, аудит, cURL/Replay)
├── llm.js             # API-клиент для OpenAI-compatible, OpenRouter, Gemini и Ollama
├── i18n.js            # Словарь и движок локализации (EN / RU)
├── icons/             # Иконки расширения (16/48/128px PNG + исходник SVG)
├── LICENSE            # Лицензия MIT
└── README.md
```

---

## Установка в Google Chrome

1. Клонируйте репозиторий или скачайте архив и распакуйте его:
   ```bash
   git clone https://github.com/Andrussha3/AI-QA-Copilot.git
   ```
2. Откройте в Chrome страницу `chrome://extensions/`.
3. Включите **Режим разработчика** (Developer mode) в правом верхнем углу.
4. Нажмите **Загрузить распакованное расширение** (Load unpacked) и выберите папку проекта.
5. Откройте любой сайт, нажмите `F12` (`Ctrl+Shift+I`) и выберите вкладку **AI QA Copilot** в Chrome DevTools.

---

## Подключение нейросети

Откройте вкладку **Настройки** (**Settings**), выберите провайдера, укажите API-ключ и нажмите **Проверить подключение** (при успехе настройки сохраняются автоматически):

| Провайдер | Base URL по умолчанию | Примеры моделей | API-ключ |
| --- | --- | --- | --- |
| **OpenRouter** | `https://openrouter.ai/api/v1` | `openai/gpt-4o-mini`, `anthropic/claude-sonnet-4`, `google/gemini-2.5-flash`, `meta-llama/llama-3.3-70b-instruct:free` *(доступна кнопка «Загрузить модели»)* | `sk-or-v1-...` ([openrouter.ai/keys](https://openrouter.ai/keys)) |
| **Gemini API** | `https://generativelanguage.googleapis.com/v1beta` | `gemini-3.8-flash`, `gemini-3.5-flash-lite` | Ключ из [Google AI Studio](https://aistudio.google.com/apikey) |
| **OpenAI-compatible** | `https://api.openai.com/v1` | `gpt-4o-mini`, `deepseek-chat`, `llama-3.3-70b-versatile` *(OpenAI, Groq, DeepSeek, LM Studio и др.)* | `sk-...` *(для `localhost` необязателен)* |
| **Local Ollama** | `http://localhost:11434` | `llama3.1`, `qwen2.5-coder`, `mistral` | Не требуется |

> **Примечание для Ollama:** если Ollama возвращает `HTTP 403`, запустите ее с переменной окружения `OLLAMA_ORIGINS="*"` (или `OLLAMA_ORIGINS="chrome-extension://*"`).

---

## Безопасность и приватность

- **Нет бэкенда и телеметрии:** расширение обращается напрямую к выбранному вами API-провайдеру.
- **Локальное хранение:** профили, API-ключи, сниппеты и история чата хранятся только локально в `chrome.storage.local`.
- **Строгий CSP Manifest V3:** `script-src 'self'; object-src 'self';`, без inline JS, без `innerHTML` и `new Function`.
- **Редакция чувствительных данных:** при анализе сетевых запросов заголовки `Authorization`, `Cookie`, `Set-Cookie` и `x-api-key` заменяются на `[REDACTED]`, а при записи действий значения полей `type="password"` маскируются как `***`.

---

## Лицензия

Распространяется под лицензией [MIT](LICENSE).
