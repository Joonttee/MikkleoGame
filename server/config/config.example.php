<?php
/**
 * Шаблон конфигурации. Скопируй в server/config/config.php и заполни.
 * config.php НЕ попадает в git (см. .gitignore). Секреты не храни в репозитории.
 */
return [
    // Длинная случайная строка, минимум 32 символа. Подписывает cookie и state входа.
    // Генерация: php -r "echo bin2hex(random_bytes(32));"
    'secret' => 'CHANGE_ME_to_random_hex_at_least_32_chars',

    // Один фиксированный адрес для Twitch (wildcard-адреса Twitch не принимает).
    // Должен совпадать с Redirect URL в настройках приложения на dev.twitch.tv.
    'main_callback_url' => 'https://strimpolka.ru/api/auth_callback.php',

    'twitch' => [
        'client_id' => '',
        'client_secret' => '',
    ],

    // Абсолютный путь к JSON ключу сервисного аккаунта Google.
    // Положи файл ВНЕ public_html, например в ~/private/.
    'google_service_account' => '/home/USER/private/google-service-account.json',
];
