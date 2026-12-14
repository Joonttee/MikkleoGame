<?php
declare(strict_types=1);

/** Корень репозитория / хостинга (там лежат data/, covers/, index.html). */
define('APP_ROOT', dirname(__DIR__, 2));

/**
 * Конфиг с секретами. Файл server/config/config.php не попадает в git.
 * Путь можно переопределить переменной окружения STRIMPOLKA_CONFIG.
 */
function app_config(): array
{
    static $config = null;
    if ($config === null) {
        $path = getenv('STRIMPOLKA_CONFIG') ?: dirname(__DIR__) . '/config/config.php';
        if (!is_file($path)) {
            throw new RuntimeException('Config not found: ' . $path);
        }
        $config = require $path;
        if (!is_array($config)) {
            throw new RuntimeException('Config must return an array');
        }
    }
    return $config;
}

function json_out($data, int $code = 200): void
{
    http_response_code($code);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function json_error(string $message, int $code): void
{
    json_out(['error' => $message], $code);
}

/** Тело запроса как JSON-объект. */
function request_json(): array
{
    $raw = file_get_contents('php://input') ?: '';
    $data = json_decode($raw === '' ? '{}' : $raw, true);
    if (!is_array($data)) {
        json_error('Invalid JSON body', 400);
    }
    return $data;
}

function require_method(string $method): void
{
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== $method) {
        header('Allow: ' . $method);
        json_error('Method not allowed', 405);
    }
}

/** Хост текущего запроса без порта, в нижнем регистре. */
function request_host(): string
{
    $host = strtolower((string)($_SERVER['HTTP_HOST'] ?? ''));
    return preg_replace('/:\d+$/', '', $host) ?? '';
}

function now_iso(): string
{
    return gmdate('Y-m-d\TH:i:s\Z');
}
