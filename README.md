# Mikkleo Games — Коллекция игр MikkleoVT

Сайт-каталог стримов, прохождений и игровых проектов MikkleoVT.  
Оптимизированная, модульная версия (2026).

🔗 **Live:** `https://Joonttee.github.io/MikkleoGame/` (GitHub Pages)

---

## ✨ Что было улучшено (рефакторинг 2026)

### Проблемы до рефакторинга
- Всё в одном файле `index.html` ~380КБ (CSS+JS+данные)
- Дублирование шаблона в `build_index.py` (~85КБ) → рассинхрон
- `GAMES` массив внутри HTML — тяжело поддерживать, медленная загрузка
- `loadOverrides()` парсил `localStorage` на каждую карточку (O(n²))
- Статистика считалась 3× `filter()` на каждый рендер
- Twitch-фолбэк делал CORS-запрос на `twitch.tv` (всегда fail)
- CSS дублировал `@media` блоки, нет `content-visibility`
- Нет разделения на модули, нет `data/games.json`

### Что стало

**Структура репозитория:**

```
/ (root)
├── index.html              # 14KB, лёгкий скелет, подключает модули
├── data/
│   ├── games.json          # 830 игр, отдельный файл (342KB)
│   ├── overrides.json      # снапшот статусов из Google Таблицы (пишет sync_sheet.py)
│   └── remote.json         # sheetUrl — ссылка на опубликованную таблицу статусов
├── assets/
│   ├── css/
│   │   └── style.css       # оптимизированный, дедуплицированные медиа-запросы
│   ├── js/
│   │   ├── app.js          # главный модуль (ESM)
│   │   ├── config.js       # константы STATUS_MAP, SEARCH_MAP, GENRE_GROUPS, ключи
│   │   ├── utils.js        # esc, expandQuery, debounce, hashPin
│   │   ├── storage.js      # кэшированный loadOverrides, PIN
│   │   ├── theme.js        # переключение тем
│   │   ├── genres.js       # канонические жанровые группы, алиасы для поиска (RU/EN)
│   │   ├── filters.js      # filterGames + sortGames (чистые функции)
│   │   ├── render.js       # рендер с DocumentFragment + single-pass stats
│   │   ├── modal.js        # модалка игры
│   │   ├── twitch.js       # проверка стрима без CORS fallback
│   │   ├── sheet.js        # Google Таблица статусов → оверрайды (CSV-парсер, матчинг)
│   │   ├── admin.js        # PIN-админка: черновик статусов + перенос в таблицу
│   │   └── data.js         # ESM fallback (автогенерация из JSON)
│   └── img/
│       ├── hero.jpg
│       ├── mikkleo-avatar.jpg
│       └── favicons
├── covers/                 # 827 обложек (246MB)
├── scripts/
│   ├── build_index.py      # валидация + генерация data.js
│   ├── sync_covers.py      # матчинг обложек → JSON
│   └── sync_sheet.py       # снапшот статусов из таблицы + новые игры → games.json
├── build_index.py          # wrapper для совместимости
├── sync_covers.py          # wrapper
└── README.md
```

**Оптимизации кода:**

- ✅ **Кэширование overrides:** `storage.js` мемоизирует `localStorage` парсинг, инвалидация только на `save`
- ✅ **Single-pass stats:** раньше 3× `GAMES.filter()` → теперь 1 проход
- ✅ **DocumentFragment:** рендер 72+ карточек без thrashing
- ✅ **Debounce 120ms** на поиск + `scrollbar-gutter: stable`
- ✅ **Поиск по жанрам:** алиасы RU/EN («шутер» → Shooter, «рпг» → Ролевые (RPG), «гонки» → Racing),
  смешанные жанры каталога (Playnite RU + Steam EN) сведены в канонические группы (`genres.js`);
  фильтр жанров строится динамически из данных с количеством игр («Экшены (468)»)
- ✅ **Убран CORS fallback** на `twitch.tv`, оставлены только `api.ivr.fi` + `decapi.me`
- ✅ **CSS:** `contain: content; will-change: transform` на карточках, объединены медиа-запросы, сокращён с 37КБ до 31КБ
- ✅ **ES Modules:** `type="module"` → браузер кэширует отдельно CSS/JS/JSON
- ✅ **Async data loading:** `fetch('./data/games.json')` + fallback `data.js`
- ✅ **Чистые функции:** `filterGames`, `sortGames` легко тестировать
- ✅ **Python:** валидация, дедупликация ID, проверка year range, отчёт о missing covers

---

## 🚀 Локальный запуск

Просто откройте `index.html` через HTTP-сервер (из-за ESM и fetch нужен сервер, не `file://`):

```bash
# Python
python -m http.server 8000

# Node
npx serve .
```

Откройте `http://localhost:8000`

---

## 🛠 Скрипты

### `python scripts/build_index.py`
Валидирует `data/games.json`:
- Проверяет обязательные поля (`id`, `title`, `year`)
- Нормализует булевы флаги, статус
- Дедуплицирует `id`
- Сортирует по названию для детерминизма
- Генерирует `assets/js/data.js` (ESM fallback)

### `python scripts/sync_covers.py`
Сканирует `covers/` и сопоставляет файлы с играми по нормализованному названию:
- Учитывает `title` и `altTitle`
- Фаззи-матч по подстроке (≥4 символа)
- Обновляет `image` поле в JSON
- Вызывает `build_index.py` для регенерации `data.js`

```bash
python scripts/sync_covers.py
```

### `python scripts/sync_sheet.py`
Снимает снапшот статусов из Google Таблицы (`data/remote.json` → `sheetUrl`) в
`data/overrides.json` — запасной источник для сайта, если Google недоступен, и
git-история статусов. Строки таблицы с названиями, которых нет в каталоге,
аддитивно добавляет в `data/games.json` (ничего не удаляет и не перезаписывает).
`--dry-run` — только показать. `--url <ссылка>` — взять другую таблицу.

### `python scripts/apply_youtube_playlists.py`
Проставляет `youtubePlaylistId` в `data/games.json` из курируемого
`data/youtube_playlists.json` (см. раздел про YouTube ниже). `--dry-run` —
только показать.

### `python scripts/sync_youtube_playlists.py`
Находит для игр без плейлиста high-confidence совпадения среди плейлистов
канала и дописывает их в `data/youtube_playlists.json` (не трогая ручные
записи), затем применяет их. **Ключей и аккаунтов не требует** — парсит
публичную страницу `https://www.youtube.com/@mikkleostream/playlists` (то же,
что видит любой посетитель без входа). Если страница недоступна/сменила
разметку — шаг просто ничего не находит и не падает, остальная
синхронизация продолжается. Опционально: если задать `YOUTUBE_API_KEY`
(переменная окружения), скрипт предпочтёт официальный YouTube Data API v3 —
но заводить его не обязательно.

Все эти скрипты объединены в `.github/workflows/sync-catalog.yml` —
см. раздел **🤖 Автоматическая синхронизация** ниже.

---

## 🎮 Добавление игры

1. Отредактируйте `data/games.json`:
```json
{
  "id": "my-game-2026",
  "title": "My New Game",
  "genre": "Инди, Приключения",
  "platform": "Steam/Epic",
  "year": 2026,
  "image": "covers/My New Game.jpg",
  "status": null,
  "isGacha": false,
  "isMultiplayer": false,
  "isCoop": false
}
```

2. Закиньте обложку в `covers/My New Game.jpg`

3. Запустите:
```bash
python scripts/sync_covers.py
```

Либо — без доступа к репе — просто добавьте строку с названием игры в Google Таблицу статусов
(см. `STREAMER_NO_REPO.md`): игра появится на сайте сразу (без обложки), а ночной Action
перенесёт её в `data/games.json`.

---

## 🕹️🤝 Мультиплеер и кооп флаги

Вкладки **🕹️ MP** и **🤝 Coop** заполняются флагами `isMultiplayer` / `isCoop`:

- **Каталог размечен заранее:** `data/mp_coop.json` — курируемый список (149 MP + 100 Coop + 26 оба),
  применяется скриптом `python scripts/apply_multiplayer_flags.py` (идемпотентно, только включает флаги).
- **Авто-детект при импорте:** `import_playnite.py` и клиентский конвертер смотрят на Playnite `Features`
  («Online Multiplayer» → MP, «Online Co-op» → только Coop, «PvP» → MP, MMO-жанры → MP).
- Семантика вкладок: **MP** — соревновательный/PvP/социальный/ММО; **Coop** — совместное прохождение против ИИ.
  Игры с обоими режимами (Destiny 2, Elden Ring…) показаны в обеих вкладках.
- Бейджи 🕹️ MP / 🤝 Coop видны на карточках и в модалке игры.
- Стример/модер может исправить любой флаг колонками `MP`/`Coop` в Google Таблице (или кнопками 🕹️/🤝 в админке с последующим переносом в таблицу) — оверрайд имеет приоритет над дефолтом каталога.

---

## 🎬 Ссылка «Прохождение на YouTube»

Кнопка в карточке игры ведёт на **конкретный плейлист** канала [Mikkleo: Stream](https://www.youtube.com/@mikkleostream)
с прохождением этой игры, а не на общий поиск/список плейлистов:

- **Курируемое сопоставление:** `data/youtube_playlists.json` — список `{ "Название игры": "playlistId" }`
  (ID берётся из URL плейлиста `https://www.youtube.com/playlist?list=<ID>`), применяется скриптом
  `python scripts/apply_youtube_playlists.py`, который проставляет `youtubePlaylistId` в `data/games.json`.
- Если у игры есть `youtubePlaylistId` → кнопка ведёт на `https://www.youtube.com/playlist?list=<id>`.
- Если сопоставления ещё нет (игра не проходилась на канале / входит в сборный плейлист без отдельного
  тайтла) → фолбэк на поиск по каналу `https://www.youtube.com/@mikkleostream/search?query=<Название>`.
- Чтобы добавить новую игру: найти её плейлист на канале, дописать `"Название": "playlistId"` в
  `data/youtube_playlists.json` и запустить скрипт (пересоберёт заодно `assets/js/data.js`).
- Это сопоставление также подбирается **автоматически** — см. раздел ниже.

---

## 🤖 Автоматическая синхронизация (GitHub Actions)

> ⚠️ Готовый workflow временно лежит в `ops/github-workflows/sync-catalog.yml`
> вместо `.github/workflows/` — GitHub API не разрешает автоматизации создавать
> файлы workflow без отдельного разрешения `workflows`. Один раз скопируй его
> в `.github/workflows/sync-catalog.yml` через веб-интерфейс GitHub (инструкция
> в `ops/github-workflows/README.md`), после чего можно удалить эту папку.

`sync-catalog.yml` раз в сутки (06:00 UTC) и по кнопке
**Actions → Sync catalog → Run workflow** прогоняет всю цепочку и
коммитит изменения прямо в текущую ветку:

1. **`sync_sheet.py`** — снапшот статусов из Google Таблицы (`data/remote.json`
   → `sheetUrl`) в `data/overrides.json` + аддитивный перенос новых игр из
   таблицы в `data/games.json`.
2. **`apply_multiplayer_flags.py`** — проставляет курируемые флаги 🕹️/🤝 из
   `data/mp_coop.json` (если добавили туда новый тайтл вручную).
3. **`sync_youtube_playlists.py`** — парсит публичную страницу плейлистов
   канала (без ключей и логина) и ищет для игр без `youtubePlaylistId`
   плейлисты с точно совпадающим названием; дописывает high-confidence
   совпадения в `data/youtube_playlists.json` + применяет их к `data/games.json`.
   Если YouTube изменил вёрстку/заблокировал запрос — шаг просто ничего не
   находит и не роняет workflow.
4. **`sync_covers.py`** — досинковывает обложки по имени файла в `covers/`.
5. Если что-то реально изменилось — коммит `chore: auto-sync catalog (sheet statuses + games + youtube playlists)`
   и `git push` в ту же ветку.

### Настройка (один раз)

1. **`data/remote.json`** — пропиши `sheetUrl` опубликованной Google Таблицы
   (пошагово в `STREAMER_NO_REPO.md`, ~5 минут).
2. Ничего дополнительно ставить/заводить не нужно — все скрипты на stdlib
   Python, ключи/аккаунты не требуются. `permissions: contents: write` уже
   прописаны в workflow (нужно для `git push` от `GITHUB_TOKEN`).
3. *(Опционально, необязательно)* Если скраппинг начнёт давать сбои (YouTube
   меняет вёрстку время от времени) — можно завести бесплатный API-ключ
   (Google Cloud Console → включить **YouTube Data API v3** → Credentials →
   Create API key) и положить его в `Settings → Secrets and variables →
   Actions` под именем `YOUTUBE_API_KEY` — скрипт автоматически предпочтёт
   официальный API, если переменная задана.

### Ручной запуск и проверка перед мержем

- **Actions → Sync catalog → Run workflow** с галочкой `dry_run` — покажет,
  что изменилось бы, но ничего не закоммитит (см. вкладку Summary запуска —
  туда пишутся списки новых игр и найденных плейлистов).
- Локально то же самое: `python scripts/sync_sheet.py --dry-run`,
  `python scripts/sync_youtube_playlists.py --dry-run`.
- Если хочется ревью перед мержем вместо прямого пуша — замените последний шаг
  workflow на `peter-evans/create-pull-request` вместо `git push` (оставил
  прямой пуш по умолчанию для простоты, т.к. изменения — только данные, не код).

---

## 🔐 Админ-панель и статусы прохождений

**Кто и как выставляет статусы (без доступа к репе):** статусы для зрителей живут в
**Google Таблице**, править которую могут только люди с доступом «Редактор» (по e-mail) —
стример и модеры. Сайт читает опубликованный CSV при каждой загрузке. Подробно —
`STREAMER_NO_REPO.md`.

- Открыть админку: `Ctrl+Shift+A` или клик по шестерёнке (когда залогинен)
- PIN: 4–6 цифр, хранится только в браузере (hash `djb2`) — это защита от случайного клика,
  а не авторизация: реальное право менять статусы даёт доступ к таблице
- Правки в админке — **черновик в `localStorage`** (`mikkleo_streamer_overrides_v1`), виден только тебе
- **📋 Скопировать для таблицы** → Ctrl+V в таблицу — статусы увидят все (через ~5 минут)
- **🔄 Обновить из таблицы** — перечитать без перезагрузки; **📊 Открыть таблицу** — ссылка редактора
- 🙈 — скрыть игру от зрителей (колонка «Скрыть» в таблице); у админа остаётся «призраком»
- Приоритет источников: черновик → таблица → `overridesUrl` (опц.) → `data/overrides.json` → каталог

---

## 🎨 Темы

7 тем: `cyan`, `pink`, `oled`, `amber`, `emerald`, `lavender`, `arctic`  
Переключение через `theme.js` → `localStorage` + `data-theme` атрибут.

---

## 📦 Деплой

Сайт — статика, деплоится через GitHub Pages из ветки `main` / `gh-pages`:
- `index.html` — entry
- `assets/`, `data/`, `covers/` — раздаются как статика
- `.nojekyll` оставлен чтобы GitHub не игнорировал папки с `_`

---

## 📝 Лицензия

Контент и обложки — собственность их правообладателей.  
Код — MIT (если не указано иное).

---

## 👤 Автор

MikkleoVT — стример & контент-мейкер  
- Twitch: https://twitch.tv/mikkleovt
- Telegram: https://telegram.me/mikkleo
- YouTube: https://www.youtube.com/@mikkleostream

Рефакторинг 2026 — модульная архитектура, оптимизация производительности, исправление багов.
