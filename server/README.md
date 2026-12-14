# Серверная часть (reg.ru, PHP)

Один код обслуживает все поддомены стримеров. Стример определяется по имени хоста
(`mikkleo.strimpolka.ru`, `lunar1ya.strimpolka.ru`, ...) по реестру `data/streamers.json`.

## Что уже есть

- **Каталог (публичный):** `api/catalog.php` — игры стримера без скрытых.
- **Вход владельца через Twitch:** `api/auth_login.php` → Twitch → `api/auth_callback.php`
  (единый адрес, т.к. Twitch не принимает wildcard) → `api/auth_accept.php` на поддомене
  (ставит cookie сессии). Выход: `api/auth_logout.php`. Состояние: `api/me.php`.
- **Редактирование (только владелец):** `api/games_admin.php` (все игры), `api/games_save.php`
  (создать/изменить), `api/sync.php` (ручная синхронизация с таблицей).
- **Синхронизация с Google Sheets:** `server/lib/merge.php` (логика, без сети) и
  `server/lib/sync.php` (оркестрация). Запускается cron-ом: `server/cron/sync_all.php`.
- **Миграция данных:** `scripts/migrate_streamers.py` (уже запущен, см. `data/`).

Фронтенд (`index.html`, `assets/js/`) уже работает по этим API:
зритель видит каталог с фильтрами и статусами; владелец видит кнопку входа через Twitch,
может добавлять и редактировать игры, запускать синхронизацию с таблицей.
Если API недоступно (статический хостинг, предпросмотр), каталог грузится из `data/<id>/games.json`
(`index.html?streamer=mikkleo`), вход и редактирование скрыты.

Ещё не сделано: загрузка обложек из админки (сейчас обложку меняют файлом в `covers/`).

## Развёртывание на reg.ru

1. **Домен и поддомены.** Wildcard-запись DNS `*.strimpolka.ru` указывает на папку сайта.
   Нужен PHP 8.1+ с расширениями `curl`, `openssl`, `json`, `mbstring`.
2. **Права на запись.** PHP должен писать в `data/` (games.json, sync_state.json, lock-файлы).
3. **Twitch.** На dev.twitch.tv создать приложение. В OAuth Redirect URL указать
   `https://strimpolka.ru/api/auth_callback.php` (тот же адрес, что `main_callback_url`).
4. **Конфиг.** Скопировать `server/config/config.example.php` в `server/config/config.php`,
   заполнить `secret` (`php -r "echo bin2hex(random_bytes(32));"`), `client_id`, `client_secret`.
   Файл `config.php` в git не попадает.
5. **Twitch ID владельцев.** Числовой ID по логину (нужен app access token из client credentials):
   ```
   curl -H "Authorization: Bearer APP_TOKEN" -H "Client-Id: CLIENT_ID" \
     "https://api.twitch.tv/helix/users?login=lunar1ya"
   ```
   Полученный `id` записать в `twitch_id` в `data/streamers.json`.
6. **Google Sheets.** В Google Cloud создать сервисный аккаунт, включить Sheets API и Drive API,
   скачать JSON-ключ и положить вне `public_html` (например, `~/private/`). Путь прописать в
   `google_service_account`. Таблицу расшарить на `client_email` с правом редактора.
   В первой строке листа должны быть колонки:
   `id, title, genre, platform, year, status, isMultiplayer, isCoop, hidden, updatedAt`.
   ID таблицы (часть URL между `/d/` и `/edit`) записать в `sheet_id` стримера.
7. **Cron** (например, каждые 10 минут):
   ```
   */10 * * * * php /home/USER/www/strimpolka.ru/server/cron/sync_all.php >> /home/USER/sync.log 2>&1
   ```

## Синхронизация: как работает

- Для каждой игры хранится снимок полей на момент прошлой синхронизации (`sync_state.json`).
- Изменился только сайт → таблица обновляется с сайта.
- Изменилась только таблица → сайт обновляется из таблицы.
- Изменилось с обеих сторон → побеждает более поздняя правка (last-wins).
  Время правки таблицы берётся из Drive (`modifiedTime` файла), по строкам Google его не хранит.
- Игра есть в таблице, но нет на сайте → добавляется на сайт.
- Игра есть на сайте, но нет в таблице → дописывается в конец таблицы.
- Удаления не синхронизируются. Чтобы скрыть игру, используется флаг `hidden`.
- Строка без `id` получает детерминированный id (по названию и году), он записывается обратно в таблицу.
- Статусы можно писать и по-английски (`completed`), и по-русски (`Пройдено`).

## Безопасность

- Сессия — подписанный HMAC-токен в cookie (HttpOnly, Secure, SameSite=Lax), срок 30 дней.
  Привязан к стримеру и его Twitch ID. Если владелец в реестре поменяется, старые сессии перестанут работать.
- State входа и билеты короткоживущие и подписанные. Возврат на поддомен разрешён только
  зарегистрированный (защита от open redirect).
- Запись требует сессии владельца и заголовок `X-Requested-With` (кросс-сайтовый запрос его не выставит).
- Каталог `server/` закрыт через `.htaccess`. Конфиг и ключ Google не должны лежать в публичной папке.

## Тесты

```
php server/tests/run.php
```
Тесты не ходят в сеть: токены, валидация, разбор таблицы, план синхронизации (все сценарии
конфликтов), маршрутизация по хосту и защита от open redirect.
