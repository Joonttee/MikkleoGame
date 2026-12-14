<?php
declare(strict_types=1);

/**
 * Подписанные короткоживущие токены (HMAC-SHA256) без хранения состояния на сервере.
 * Используются для OAuth state, одноразового входа на поддомен и cookie сессии.
 */

function token_secret(): string
{
    $secret = (string)(app_config()['secret'] ?? '');
    if (strlen($secret) < 32) {
        throw new RuntimeException('config: secret must be at least 32 characters');
    }
    return $secret;
}

function b64url_encode(string $s): string
{
    return rtrim(strtr(base64_encode($s), '+/', '-_'), '=');
}

function b64url_decode(string $s): string|false
{
    $pad = strlen($s) % 4;
    if ($pad) {
        $s .= str_repeat('=', 4 - $pad);
    }
    return base64_decode(strtr($s, '-_', '+/'), true);
}

/** Подписывает payload; поле exp добавляется автоматически. */
function token_sign(array $payload, int $ttlSeconds, ?string $secret = null, ?int $now = null): string
{
    $now ??= time();
    $payload['exp'] = $now + $ttlSeconds;
    $body = b64url_encode(json_encode($payload, JSON_UNESCAPED_SLASHES));
    $sig = b64url_encode(hash_hmac('sha256', $body, $secret ?? token_secret(), true));
    return $body . '.' . $sig;
}

/** Проверяет подпись и срок. Возвращает payload или null. */
function token_verify(string $token, ?string $secret = null, ?int $now = null): ?array
{
    $parts = explode('.', $token);
    if (count($parts) !== 2) {
        return null;
    }
    [$body, $sig] = $parts;
    $expected = b64url_encode(hash_hmac('sha256', $body, $secret ?? token_secret(), true));
    if (!hash_equals($expected, $sig)) {
        return null;
    }
    $raw = b64url_decode($body);
    $payload = $raw === false ? null : json_decode($raw, true);
    if (!is_array($payload) || !isset($payload['exp']) || !is_int($payload['exp'])) {
        return null;
    }
    if (($now ?? time()) >= $payload['exp']) {
        return null;
    }
    return $payload;
}
